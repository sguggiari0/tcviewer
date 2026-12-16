// TCViewer - a Total Commander lister plugin (WLX).
//
// The plugin itself is only a thin host: it creates a child window inside
// Lister / the Quick View panel, puts a WebView2 into it and tells the web app
// in app/ which file to show. All rendering (syntax highlighting, Markdown,
// CSV tables, ...) is done by the web app with off-the-shelf libraries.
//
//   https://tcv.example/app/...            -> files of the web app (<plugin dir>\app)
//   https://tcv.example/file/C:/dir/name   -> the file being viewed (and e.g. images
//   https://tcv.example/file/UNC/srv/sh/.. -> referenced by a Markdown file)
//
// Host -> page: JSON messages (PostWebMessageAsJson). Page -> host: "cmd:arg" strings.
#define NOMINMAX
#include <windows.h>
#include <shellapi.h>
#include <shlobj.h>
#include <shlwapi.h>
#include <propsys.h>
#include <propvarutil.h>
#include <wincodec.h>
#include <wrl/client.h>

#include <algorithm>
#include <atomic>
#include <cstdarg>
#include <cstdio>
#include <functional>
#include <deque>
#include <map>
#include <memory>
#include <mutex>
#include <string>
#include <vector>

#include "WebView2.h"
#include "WebView2Iids.h"
#include "listplug.h"

using Microsoft::WRL::ComPtr;

#define EXPORT extern "C" __declspec(dllexport)

namespace {

const wchar_t kOrigin[] = L"https://tcv.example/";
const wchar_t kAppUrl[] = L"https://tcv.example/app/index.html";
const wchar_t kHostClass[] = L"TCViewerHost";
// Audio and video are not served by the plugin: the browser streams them itself (with seeking,
// and without reading a file into memory) from host names that are mapped to the drives:
// c.drive.tcv.example is C:\. The mapping has to exist before the page is loaded, so it is made
// for every drive there is when a view is created; the page is told which ("drives" in init)
// and takes anything else, such as network paths, from /file/.
const wchar_t kDriveHost[] = L"?.drive.tcv.example";

// --- small helpers -----------------------------------------------------------

// COM callback object wrapping a lambda; the argument types are taken from I::Invoke.
template <class I, class Sig = decltype(&I::Invoke)>
struct Callback;
template <class I, class... A>
struct Callback<I, HRESULT (I::*)(A...)> final : I {
    explicit Callback(std::function<HRESULT(A...)> f) : fn(std::move(f)) {}
    STDMETHODIMP QueryInterface(REFIID riid, void** out) override {
        if (riid == IID_IUnknown || riid == __uuidof(I)) {
            *out = this;
            AddRef();
            return S_OK;
        }
        *out = nullptr;
        return E_NOINTERFACE;
    }
    STDMETHODIMP_(ULONG) AddRef() override { return InterlockedIncrement(&refs); }
    STDMETHODIMP_(ULONG) Release() override {
        ULONG n = InterlockedDecrement(&refs);
        if (!n) delete this;
        return n;
    }
    STDMETHODIMP Invoke(A... a) override { return fn(a...); }
    LONG refs = 0;
    std::function<HRESULT(A...)> fn;
};
template <class I, class F>
ComPtr<I> MakeCallback(F fn) {
    return ComPtr<I>(new Callback<I>(std::move(fn)));
}

std::wstring Format(const wchar_t* fmt, ...) {
    wchar_t buf[2048];
    va_list args;
    va_start(args, fmt);
    _vsnwprintf(buf, ARRAYSIZE(buf) - 1, fmt, args);
    va_end(args);
    buf[ARRAYSIZE(buf) - 1] = 0;
    return buf;
}

std::string Utf8(const std::wstring& s) {
    int n = WideCharToMultiByte(CP_UTF8, 0, s.data(), (int)s.size(), nullptr, 0, nullptr, nullptr);
    std::string out(n, '\0');
    WideCharToMultiByte(CP_UTF8, 0, s.data(), (int)s.size(), out.data(), n, nullptr, nullptr);
    return out;
}

std::wstring Wide(const char* s, UINT codepage) {
    int n = MultiByteToWideChar(codepage, 0, s, -1, nullptr, 0);
    std::wstring out(n > 0 ? n - 1 : 0, L'\0');
    if (n > 1) MultiByteToWideChar(codepage, 0, s, -1, out.data(), n);
    return out;
}

// JSON string literal (with quotes).
std::wstring Json(const std::wstring& s) {
    std::wstring out = L"\"";
    for (wchar_t c : s) {
        if (c == L'"' || c == L'\\') {
            out += L'\\';
            out += c;
        } else if (c < 0x20) {
            out += Format(L"\\u%04x", c);
        } else {
            out += c;
        }
    }
    return out + L'"';
}

// --- global state ------------------------------------------------------------

struct View;
using ViewPtr = std::shared_ptr<View>;

typedef HRESULT(STDAPICALLTYPE* CreateEnvironmentFn)(PCWSTR, PCWSTR, ICoreWebView2EnvironmentOptions*,
                                                     ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler*);
typedef HRESULT(STDAPICALLTYPE* GetVersionFn)(PCWSTR, LPWSTR*);

struct Config {
    std::wstring theme = L"monokai";
    std::wstring fontFamily = L"Consolas";
    int fontSize = 10;         // pt
    ULONGLONG maxBytes = 32ull << 20;
    ULONGLONG maxImageBytes = 256ull << 20;
    bool keepWarm = true;      // keep one WebView2 alive between files for instant previews
    bool devTools = false;
    std::wstring background = L"auto";   // auto = Total Commander's panel colour, #rrggbb, or theme
    std::wstring logFile;
};

// Never destroyed: COM objects must not be released while the process is exiting.
struct Globals {
    int initState = 0;         // 0 = not tried, 1 = ok, -1 = unavailable
    DWORD thread = 0;          // the (UI) thread all views live on
    Config cfg;
    std::wstring userData;     // WebView2 user data folder
    CreateEnvironmentFn createEnvironment = nullptr;
    ComPtr<ICoreWebView2Environment> env;
    std::map<HWND, ViewPtr> hosts;   // plugin window -> view shown in it
    std::vector<ViewPtr> spares;   // parked views, ready to be used by the next plugin windows (at most two)
    ViewPtr warming;           // a view being started ahead of need, to become a spare
    int lastFlags = 0;         // of the latest file shown (dark mode, ...), for a view started ahead
    HWND park = nullptr;       // hidden parent for parked views and views under construction
    COLORREF bg = RGB(0x27, 0x28, 0x22);
    int loadSeq = 0;
    ULONGLONG t0 = GetTickCount64();
    ULONGLONG failedAt = 0;    // when WebView2 last could not be started (0: never)
};
HINSTANCE g_inst;
std::wstring g_dir;            // plugin directory, with trailing backslash
Globals& G() {
    static Globals* g = new Globals;
    return *g;
}

// The value of an environment variable; false if there is none (or it is longer than a path).
bool Environment(const wchar_t* name, std::wstring& value) {
    wchar_t text[MAX_PATH];
    DWORD length = GetEnvironmentVariableW(name, text, ARRAYSIZE(text));
    if (!length || length >= ARRAYSIZE(text)) return false;
    value.assign(text, length);
    return true;
}

std::mutex g_logLock;   // the name of the log file is read on every thread and set on one

void Log(const wchar_t* fmt, ...) {
    // The file named in tcviewer.ini (read on first use for viewing) or in TCVIEWER_LOG (which
    // also serves the thumbnail thread, where nothing may have been read yet).
    std::wstring file;
    {
        std::lock_guard<std::mutex> guard(g_logLock);
        file = G().cfg.logFile;
    }
    if (file.empty()) Environment(L"TCVIEWER_LOG", file);
    if (file.empty()) return;
    wchar_t buf[2048];
    va_list args;
    va_start(args, fmt);
    _vsnwprintf(buf, ARRAYSIZE(buf) - 1, fmt, args);
    va_end(args);
    buf[ARRAYSIZE(buf) - 1] = 0;
    if (FILE* f = _wfopen(file.c_str(), L"ab")) {
        fprintf(f, "%8llu  %s\n", GetTickCount64() - G().t0, Utf8(buf).c_str());
        fclose(f);
    }
}

// What a watch on a file goes by (see WatchFile): its size and when it was last written.
struct Stamp {
    ULONGLONG size = 0;
    long long modified = 0;
    bool known = false;   // false: it could not be asked (the file is not there), or is not to be watched
    bool operator==(const Stamp&) const = default;
};

// One WebView2 (controller + page). It outlives the plugin window it is shown in:
// when that window closes the view is parked and reused for the next file, which
// avoids restarting the browser process every time.
struct View {
    HWND host = nullptr;       // plugin window currently showing the view, if any
    ComPtr<ICoreWebView2Environment> env;
    ComPtr<ICoreWebView2Controller> ctrl;
    ComPtr<ICoreWebView2> web;
    bool ready = false;        // the page's script is running and listening
    bool crashed = false;      // the renderer died while showing `file`
    bool retried = false;
    bool sentDark = false;     // Total Commander's dark mode as last told to the page
    std::wstring drives;       // letters of the drives that are mapped to host names for streaming
    std::wstring file;
    bool binary = false;       // `file` is of no kind the plugin knows: shown as what it is, bytes
    ULONGLONG size = 0;        // of `file`, in bytes
    Stamp stamp;               // what the page is told `file` is like: it has the file watched from then on
    // The files selected in Total Commander's list, where they are shown all at once in place of
    // `file` (see FindSelection); how many are selected in all; what the selection was like when it
    // was last taken (`chosen`) and when it was last looked at (`pending`); and whether the test
    // harness set it (then Total Commander is not asked).
    std::vector<std::wstring> selection;
    long long selected = 0;
    std::wstring chosen, pending;
    bool pinned = false;
    int caret = -1;         // the line the cursor was on when the selection became what it is (see ShowFile)
    bool resting = false;   // its window is closed for one file only, in a Quick View that stays open (see ListCloseWindow)
    int flags = 0;
    int loadId = 0;
    std::wstring error;        // why there is no WebView2; painted by the host window
    // Moves on whenever the view turns to another file; lets background work for the old one stop.
    std::shared_ptr<std::atomic<long>> epoch = std::make_shared<std::atomic<long>>(0);
    // The number of the latest search in the file's bytes: an older one still running gives up.
    std::shared_ptr<std::atomic<long>> search = std::make_shared<std::atomic<long>>(0);
    // The number of the latest watch on the file: an older one that is still waiting gives up.
    std::shared_ptr<std::atomic<long>> watch = std::make_shared<std::atomic<long>>(0);

    ~View() {
        if (ctrl) ctrl->Close();
    }
};

void PostJson(View& v, const std::wstring& json) {
    if (v.web && v.ready) v.web->PostWebMessageAsJson(json.c_str());
}

// The page lays out in CSS pixels, which the browser rounds up to whole ones; with display
// scaling that can be a device pixel more than there is. Tell it the true height.
void SendSize(View& v) {
    RECT rc;
    if (v.host && GetClientRect(v.host, &rc)) PostJson(v, Format(L"{\"type\":\"size\",\"height\":%ld}", rc.bottom));
}

void SendLoad(View& v) {
    if (v.file.empty()) return;
    if (v.crashed) {
        PostJson(v, L"{\"type\":\"error\",\"text\":\"The viewer crashed while showing this file.\"}");
        return;
    }
    const std::wstring stat = v.stamp.known ? Format(L"{\"size\":%llu,\"modified\":%lld}", v.stamp.size, v.stamp.modified) : L"null";
    PostJson(v, Format(L"{\"type\":\"load\",\"id\":%d,\"size\":%llu,\"stat\":%ls,\"binary\":%ls,\"wrap\":%ls,\"fit\":%ls,\"path\":", v.loadId, v.size,
                       stat.c_str(), v.binary ? L"true" : L"false", (v.flags & lcp_wraptext) ? L"true" : L"false",
                       (v.flags & lcp_fittowindow) ? L"true" : L"false") +
                    Json(v.file) + L"}");
}

// One of Total Commander's own colours, from the [Colors] or [ColorsDark] section of wincmd.ini,
// as #rrggbb; "" if it is not configured there (then TC uses its default).
std::wstring TcColor(bool dark, const wchar_t* key) {
    wchar_t value[32], *end;
    std::wstring ini;
    if (!Environment(L"COMMANDER_INI", ini)) return L"";
    GetPrivateProfileStringW(dark ? L"ColorsDark" : L"Colors", key, L"", value, ARRAYSIZE(value), ini.c_str());
    long color = wcstol(value, &end, 10);
    if (end == value || color < 0) return L"";
    return Format(L"#%02x%02x%02x", GetRValue(color), GetGValue(color), GetBValue(color));
}

// Tells the page how to look: the settings, and what Total Commander looks like around it
// (the background of its file panels, and in dark mode the colours of their footer).
void SendInit(View& v) {
    const Config& c = G().cfg;
    bool dark = (v.flags & lcp_darkmode) != 0;
    bool fromPanel = !_wcsicmp(c.background.c_str(), L"auto");
    v.sentDark = dark;
    wchar_t dateFormat[80] = L"yyyy-MM-dd", timeFormat[80] = L"HH:mm";   // as set in Windows, e.g. dd-MM-yyyy
    GetLocaleInfoEx(LOCALE_NAME_USER_DEFAULT, LOCALE_SSHORTDATE, dateFormat, ARRAYSIZE(dateFormat));
    GetLocaleInfoEx(LOCALE_NAME_USER_DEFAULT, LOCALE_SSHORTTIME, timeFormat, ARRAYSIZE(timeFormat));
    PostJson(v, L"{\"type\":\"init\",\"theme\":" + Json(c.theme) + L",\"fontFamily\":" + Json(c.fontFamily) +
                    L",\"dateFormat\":" + Json(dateFormat) + L",\"timeFormat\":" + Json(timeFormat) +
                    L",\"drives\":" + Json(v.drives) +
                    L",\"background\":" + Json(fromPanel ? TcColor(dark, L"BackColor") : c.background) +
                    L",\"statusBackground\":" + Json(dark ? TcColor(true, L"DarkBackground") : L"") +
                    L",\"statusForeground\":" + Json(dark ? TcColor(true, L"DarkForeground") : L"") +
                    Format(L",\"backgroundAuto\":%ls,\"dark\":%ls,\"fontSize\":%d,\"acp\":%u}",
                           fromPanel ? L"true" : L"false", dark ? L"true" : L"false", c.fontSize, GetACP()));
}

void Fail(const ViewPtr& v, const wchar_t* what, HRESULT hr) {
    v->error = Format(L"TCViewer: %ls failed (0x%08X)", what, (unsigned)hr);
    Log(L"%ls", v->error.c_str());
    if (v->host) InvalidateRect(v->host, nullptr, TRUE);
    if (G().warming == v) G().warming.reset();
    G().failedAt = GetTickCount64();
}

// --- serving files to the page -----------------------------------------------

std::wstring PercentDecode(const std::wstring& s) {
    auto hex = [](wchar_t c) { return c >= L'0' && c <= L'9' ? c - L'0' : (c | 0x20) >= L'a' && (c | 0x20) <= L'f' ? (c | 0x20) - L'a' + 10 : -1; };
    std::string bytes;
    for (size_t i = 0; i < s.size(); i++) {
        if (s[i] == L'%' && i + 2 < s.size() && hex(s[i + 1]) >= 0 && hex(s[i + 2]) >= 0) {
            bytes += (char)(hex(s[i + 1]) * 16 + hex(s[i + 2]));
            i += 2;
        } else {
            bytes += Utf8(std::wstring(1, s[i]));
        }
    }
    return Wide(bytes.c_str(), CP_UTF8);
}

// What a request URL asks for:
//   app/<file>     a file of the web app
//   file/<path>    a local file as it is
//   info/<path>    details of an image file, as JSON
//   png/<path>     an image file converted to PNG (for formats the browser cannot decode)
//   list/<path>    what is directly in a folder, as JSON
//   totals/<path>  the number and size of all files below a folder, as JSON
//                  (?by=ext: also by extension)
//   media/<path>   details of an audio or video file, as JSON
//   thumb/<path>   the picture Windows has for a file (video frame, album cover), as PNG
//   icon/<path>    the file's icon, as PNG
//   pe/<path>      what a program file says about itself, as JSON
//   archive/<path> what is in an archive, as JSON
//   head/<path>    the first 16 KB of a file
//   stat/<path>    size, dates and attributes of a file, as JSON
//   watch/<path>?size=<bytes>&modified=<ms>   answered once the file is no longer like that: what it is like then, as JSON
//   range/<path>?o=<offset>&n=<count>   a part of a file (at most 1 MB)
//   find/<path>?o=<offset>&b=<bytes in hex>[&i=1][&back=1][&end=<offset>]   where those bytes are next, as JSON
// with <path> being C:/dir/name or UNC/server/share/dir/name. An empty path: not one of ours.
struct Target {
    std::wstring route, path, query;   // query: what follows "?" in the address, as it came
};
Target ParseUrl(const std::wstring& url) {
    const size_t origin = ARRAYSIZE(kOrigin) - 1;
    if (url.compare(0, origin, kOrigin) != 0) return {};
    const size_t mark = url.find_first_of(L"?#", origin);
    const std::wstring query = mark != std::wstring::npos && url[mark] == L'?' ? url.substr(mark + 1, url.find(L'#', mark) - mark - 1) : L"";
    std::wstring p = PercentDecode(url.substr(origin, mark - origin));
    for (wchar_t& c : p)
        if (c == L'/') c = L'\\';
    if ((L"\\" + p + L"\\").find(L"\\..\\") != std::wstring::npos) return {};
    // Nothing a file name cannot contain: such a path is no file, and must not get near a command line.
    for (wchar_t c : p)
        if (c < 0x20 || wcschr(L"\"<>|*?", c)) return {};
    size_t slash = p.find(L'\\');
    if (slash == std::wstring::npos) return {};
    std::wstring route = p.substr(0, slash);
    p.erase(0, slash + 1);
    if (route == L"app") return {route, g_dir + L"app\\" + p};
    if (route != L"file" && route != L"info" && route != L"png" && route != L"list" && route != L"totals" && route != L"media" &&
        route != L"thumb" && route != L"icon" && route != L"pe" && route != L"archive" && route != L"head" && route != L"stat" &&
        route != L"range" && route != L"find" && route != L"watch")
        return {};
    if (p.compare(0, 4, L"UNC\\") == 0) {   // a share on a server; not the device namespaces (server "." or "?")
        if (p.size() < 6 || p[4] == L'\\' || (p[4] == L'.' && p[5] == L'\\')) return {};
        return {route, L"\\\\" + p.substr(4), query};
    }
    if (p.size() >= 3 && p[1] == L':' && p[2] == L'\\') return {route, p, query};   // from "C:\" on
    return {};
}

const wchar_t* MimeType(const std::wstring& path) {
    static const struct { const wchar_t* ext; const wchar_t* type; } kTypes[] = {
        {L".html", L"text/html; charset=utf-8"}, {L".js", L"text/javascript; charset=utf-8"},
        {L".css", L"text/css; charset=utf-8"},   {L".svg", L"image/svg+xml"},
        {L".png", L"image/png"},   {L".apng", L"image/apng"}, {L".jpg", L"image/jpeg"},
        {L".jpeg", L"image/jpeg"}, {L".jfif", L"image/jpeg"}, {L".gif", L"image/gif"},
        {L".webp", L"image/webp"}, {L".avif", L"image/avif"}, {L".bmp", L"image/bmp"},
        {L".ico", L"image/x-icon"},
        {L".htm", L"text/html; charset=utf-8"}, {L".xhtml", L"application/xhtml+xml"}, {L".pdf", L"application/pdf"},
        {L".json", L"application/json"}, {L".txt", L"text/plain"}, {L".wasm", L"application/wasm"}, {L".mjs", L"text/javascript; charset=utf-8"}, {L".woff", L"font/woff"}, {L".woff2", L"font/woff2"},
        {L".ttf", L"font/ttf"}, {L".otf", L"font/otf"},
        {L".mp3", L"audio/mpeg"}, {L".wav", L"audio/wav"}, {L".flac", L"audio/flac"}, {L".ogg", L"audio/ogg"},
        {L".oga", L"audio/ogg"}, {L".opus", L"audio/ogg"}, {L".m4a", L"audio/mp4"}, {L".aac", L"audio/aac"},
        {L".weba", L"audio/webm"}, {L".mp4", L"video/mp4"}, {L".m4v", L"video/mp4"}, {L".webm", L"video/webm"},
        {L".mov", L"video/quicktime"}, {L".mkv", L"video/x-matroska"}, {L".ogv", L"video/ogg"},
    };
    const wchar_t* ext = PathFindExtensionW(path.c_str());
    for (const auto& t : kTypes)
        if (!_wcsicmp(ext, t.ext)) return t.type;
    return L"application/octet-stream";
}

// --- images, by way of the Windows Imaging Component (the codecs installed in Windows) ----

// Opens an image file; false if Windows has no codec for it.
bool OpenImage(const std::wstring& path, ComPtr<IWICImagingFactory>& wic, ComPtr<IWICBitmapFrameDecode>& frame,
               UINT* frames = nullptr) {
    ComPtr<IWICBitmapDecoder> decoder;
    return SUCCEEDED(CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&wic))) &&
           SUCCEEDED(wic->CreateDecoderFromFilename(path.c_str(), nullptr, GENERIC_READ, WICDecodeMetadataCacheOnDemand, &decoder)) &&
           (!frames || SUCCEEDED(decoder->GetFrameCount(frames))) && SUCCEEDED(decoder->GetFrame(0, &frame));
}

// What Windows knows about an image file, as JSON; "" if it has no codec for it.
std::wstring ImageInfo(const std::wstring& path) {
    ComPtr<IWICImagingFactory> wic;
    ComPtr<IWICBitmapFrameDecode> frame;
    ComPtr<IWICComponentInfo> component;
    ComPtr<IWICPixelFormatInfo2> format;
    UINT frames = 1, width = 0, height = 0, bits = 0, channels = 0, length = 0;
    double dpiX = 0, dpiY = 0;
    BOOL alpha = FALSE;
    WICPixelFormatGUID pixelFormat = {};
    wchar_t name[128] = L"";
    if (!OpenImage(path, wic, frame, &frames)) return L"";
    frame->GetSize(&width, &height);
    frame->GetResolution(&dpiX, &dpiY);
    if (SUCCEEDED(frame->GetPixelFormat(&pixelFormat)) && SUCCEEDED(wic->CreateComponentInfo(pixelFormat, &component)) &&
        SUCCEEDED(component.As(&format))) {
        format->GetFriendlyName(ARRAYSIZE(name), name, &length);
        format->GetBitsPerPixel(&bits);
        format->GetChannelCount(&channels);
        format->SupportsTransparency(&alpha);
    }
    return Format(L"{\"width\":%u,\"height\":%u,\"frames\":%u,\"dpi\":%d,\"bitsPerPixel\":%u,\"channels\":%u,\"alpha\":%ls,\"pixelFormat\":",
                  width, height, frames, (int)(dpiX + 0.5), bits, channels, alpha ? L"true" : L"false") + Json(name) + L"}";
}

// Decodes the first frame of an image and encodes it as PNG.
bool ConvertToPng(const std::wstring& path, std::string& png) {
    ComPtr<IWICImagingFactory> wic;
    ComPtr<IWICBitmapFrameDecode> frame;
    ComPtr<IWICBitmapEncoder> encoder;
    ComPtr<IWICBitmapFrameEncode> out;
    ComPtr<IStream> stream;
    UINT width = 0, height = 0;
    WICPixelFormatGUID pixelFormat = {};
    HGLOBAL memory = nullptr;
    STATSTG stat = {};
    if (!OpenImage(path, wic, frame) || FAILED(frame->GetSize(&width, &height)) || FAILED(frame->GetPixelFormat(&pixelFormat)) ||
        FAILED(CreateStreamOnHGlobal(nullptr, TRUE, &stream)) ||
        FAILED(wic->CreateEncoder(GUID_ContainerFormatPng, nullptr, &encoder)) ||
        FAILED(encoder->Initialize(stream.Get(), WICBitmapEncoderNoCache)) || FAILED(encoder->CreateNewFrame(&out, nullptr)) ||
        FAILED(out->Initialize(nullptr)) || FAILED(out->SetSize(width, height)) ||
        FAILED(out->SetPixelFormat(&pixelFormat)) ||   // the encoder picks the nearest format PNG has
        FAILED(out->WriteSource(frame.Get(), nullptr)) || FAILED(out->Commit()) || FAILED(encoder->Commit()) ||
        FAILED(GetHGlobalFromStream(stream.Get(), &memory)) || FAILED(stream->Stat(&stat, STATFLAG_NONAME)))
        return false;
    const char* data = (const char*)GlobalLock(memory);
    if (!data) return false;
    png.assign(data, (size_t)stat.cbSize.QuadPart);
    GlobalUnlock(memory);
    return true;
}

// --- audio and video -----------------------------------------------------------

// What Windows knows about a media file (duration, dimensions, bit rates, tags), as JSON: the
// values of some properties of its property system, as text. "" if it knows nothing.
std::string MediaInfo(const std::wstring& path) {
    static const wchar_t* const kProperties[] = {
        L"System.Media.Duration",       L"System.Video.FrameWidth",  L"System.Video.FrameHeight",
        L"System.Video.FrameRate",      L"System.Video.TotalBitrate", L"System.Audio.EncodingBitrate",
        L"System.Audio.SampleRate",     L"System.Audio.ChannelCount", L"System.Title",
        L"System.Music.Artist",         L"System.Music.AlbumTitle",  L"System.Media.Year",
        L"System.Music.Genre",          L"System.Music.TrackNumber",
        L"System.Music.AlbumArtist",    L"System.Music.Composer",    L"System.Music.Conductor",
        L"System.Music.PartOfSet",      L"System.Music.BeatsPerMinute", L"System.Author",
        L"System.Video.Director",       L"System.Media.Writer",      L"System.Media.Producer",
        L"System.Media.Publisher",      L"System.Media.EncodedBy",   L"System.Media.EncodingSettings",
        L"System.Copyright",            L"System.Comment",           L"System.Language",
        L"System.Media.SubTitle",       L"System.Video.Compression", L"System.Audio.Format",
        L"System.Video.EncodingBitrate", L"System.Audio.SampleSize",
    };
    ComPtr<IPropertyStore> store;
    if (FAILED(SHGetPropertyStoreFromParsingName(path.c_str(), nullptr, GPS_DEFAULT, IID_PPV_ARGS(&store)))) return "";
    std::wstring json = L"{";
    for (const wchar_t* name : kProperties) {
        PROPERTYKEY key;
        PROPVARIANT value;
        PWSTR text = nullptr;
        PropVariantInit(&value);
        if (SUCCEEDED(PSGetPropertyKeyFromName(name, &key)) && SUCCEEDED(store->GetValue(key, &value)) && value.vt != VT_EMPTY &&
            SUCCEEDED(PropVariantToStringAlloc(value, &text))) {
            json += (json.size() > 1 ? L"," : L"") + Json(name) + L":" + Json(text);
            CoTaskMemFree(text);
        }
        PropVariantClear(&value);
    }
    return json.size() > 1 ? Utf8(json + L"}") : "";
}

// The picture Windows shows for a file in Explorer, if it has one of its own (a frame of a
// video, the cover stored in an audio file), as PNG.
// With `icon`, the file's icon instead (as large as there is one, with its transparency).
bool Thumbnail(const std::wstring& path, std::string& png, bool icon = false) {
    ComPtr<IShellItemImageFactory> factory;
    ComPtr<IWICImagingFactory> wic;
    ComPtr<IWICBitmap> bitmap;
    ComPtr<IWICBitmapEncoder> encoder;
    ComPtr<IWICBitmapFrameEncode> out;
    ComPtr<IStream> stream;
    HBITMAP picture = nullptr;
    HGLOBAL memory = nullptr;
    STATSTG stat = {};
    if (FAILED(SHCreateItemFromParsingName(path.c_str(), nullptr, IID_PPV_ARGS(&factory))) ||
        FAILED(icon ? factory->GetImage({256, 256}, SIIGBF_ICONONLY, &picture)
                    : factory->GetImage({1280, 1280}, SIIGBF_THUMBNAILONLY | SIIGBF_RESIZETOFIT, &picture)))
        return false;
    bool ok = SUCCEEDED(CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&wic))) &&
              SUCCEEDED(wic->CreateBitmapFromHBITMAP(picture, nullptr, icon ? WICBitmapUsePremultipliedAlpha : WICBitmapIgnoreAlpha, &bitmap)) &&
              SUCCEEDED(CreateStreamOnHGlobal(nullptr, TRUE, &stream)) &&
              SUCCEEDED(wic->CreateEncoder(GUID_ContainerFormatPng, nullptr, &encoder)) &&
              SUCCEEDED(encoder->Initialize(stream.Get(), WICBitmapEncoderNoCache)) && SUCCEEDED(encoder->CreateNewFrame(&out, nullptr)) &&
              SUCCEEDED(out->Initialize(nullptr)) && SUCCEEDED(out->WriteSource(bitmap.Get(), nullptr)) && SUCCEEDED(out->Commit()) &&
              SUCCEEDED(encoder->Commit()) && SUCCEEDED(GetHGlobalFromStream(stream.Get(), &memory)) &&
              SUCCEEDED(stream->Stat(&stat, STATFLAG_NONAME));
    DeleteObject(picture);
    const char* data = ok ? (const char*)GlobalLock(memory) : nullptr;
    if (!data) return false;
    png.assign(data, (size_t)stat.cbSize.QuadPart);
    GlobalUnlock(memory);
    return true;
}

// --- folders -------------------------------------------------------------------

// The form in which the file functions take paths of any length.
std::wstring LongPath(const std::wstring& path) {
    return path.compare(0, 2, L"\\\\") == 0 ? L"\\\\?\\UNC\\" + path.substr(2) : L"\\\\?\\" + path;
}

// A path as the file functions take it: one too long for them gets the prefix that lifts the limit.
std::wstring Openable(const std::wstring& path) {
    return path.size() >= MAX_PATH - 12 && path.compare(0, 4, L"\\\\?\\") != 0 ? LongPath(path) : path;
}

// Milliseconds since 1970, as JavaScript counts time.
long long UnixMs(const FILETIME& time) {
    return (long long)((((ULONGLONG)time.dwHighDateTime << 32) | time.dwLowDateTime) / 10000) - 11644473600000ll;
}

HANDLE FindFirstIn(const std::wstring& folder, WIN32_FIND_DATAW* item) {   // folder ends with a backslash
    return FindFirstFileExW((LongPath(folder) + L"*").c_str(), FindExInfoBasic, item, FindExSearchNameMatch, nullptr,
                            FIND_FIRST_EX_LARGE_FETCH);
}

bool IsDotEntry(const WIN32_FIND_DATAW& item) {
    return !wcscmp(item.cFileName, L".") || !wcscmp(item.cFileName, L"..");
}

// What is directly in a folder, as JSON; "" if the folder cannot be read.
std::string ListFolder(const std::wstring& folder) {
    WIN32_FILE_ATTRIBUTE_DATA self = {};
    WIN32_FIND_DATAW item;
    std::wstring plain = folder.size() > 3 ? folder.substr(0, folder.size() - 1) : folder;   // "C:\" keeps its backslash
    GetFileAttributesExW(LongPath(plain).c_str(), GetFileExInfoStandard, &self);
    HANDLE find = FindFirstIn(folder, &item);
    if (find == INVALID_HANDLE_VALUE && GetLastError() != ERROR_FILE_NOT_FOUND) return "";
    std::wstring json = Format(L"{\"created\":%lld,\"modified\":%lld,\"attributes\":%lu,\"entries\":[",
                               UnixMs(self.ftCreationTime), UnixMs(self.ftLastWriteTime), self.dwFileAttributes);
    bool first = true;
    for (BOOL more = find != INVALID_HANDLE_VALUE; more; more = FindNextFileW(find, &item)) {
        if (IsDotEntry(item)) continue;
        json += Format(L"%ls{\"size\":%llu,\"modified\":%lld,\"attributes\":%lu,\"name\":", first ? L"" : L",",
                       ((ULONGLONG)item.nFileSizeHigh << 32) | item.nFileSizeLow, UnixMs(item.ftLastWriteTime), item.dwFileAttributes) +
                Json(item.cFileName) + L"}";
        first = false;
    }
    if (find != INVALID_HANDLE_VALUE) FindClose(find);
    return Utf8(json + L"]}");
}

// Counts everything below a folder, as JSON. Links to other folders are counted but not
// followed. Gives up (complete: false) when `epoch` moves on: the view shows something else.
// byExtension: also the files and bytes of each extension (in lower case; "" for none).
std::string FolderTotals(const std::wstring& folder, const std::atomic<long>& epoch, long mine, bool byExtension = false) {
    ULONGLONG files = 0, folders = 0, bytes = 0, denied = 0;
    std::map<std::wstring, std::pair<ULONGLONG, ULONGLONG>> extensions;   // extension -> files, bytes
    std::vector<std::wstring> pending{folder};
    while (!pending.empty() && epoch.load() == mine) {
        std::wstring current = std::move(pending.back());
        pending.pop_back();
        WIN32_FIND_DATAW item;
        HANDLE find = FindFirstIn(current, &item);
        if (find == INVALID_HANDLE_VALUE) {
            if (GetLastError() != ERROR_FILE_NOT_FOUND) denied++;
            continue;
        }
        do {
            if (!(item.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY)) {
                files++;
                const ULONGLONG size = ((ULONGLONG)item.nFileSizeHigh << 32) | item.nFileSizeLow;
                bytes += size;
                if (byExtension) {
                    const wchar_t* dot = wcsrchr(item.cFileName, L'.');
                    std::wstring extension = dot && dot != item.cFileName && dot[1] ? dot + 1 : L"";
                    CharLowerBuffW(extension.data(), (DWORD)extension.size());
                    // A tree with more kinds of extension than anyone would read: the rest counts as one.
                    auto& entry = extensions.size() < 20000 || extensions.count(extension) ? extensions[extension] : extensions[L"*"];
                    entry.first++;
                    entry.second += size;
                }
            } else if (!IsDotEntry(item)) {
                folders++;
                if (!(item.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT)) pending.push_back(current + item.cFileName + L"\\");
            }
        } while (FindNextFileW(find, &item));
        FindClose(find);
    }
    std::wstring json = Format(L"{\"files\":%llu,\"folders\":%llu,\"bytes\":%llu,\"denied\":%llu,\"complete\":%ls", files, folders, bytes,
                               denied, pending.empty() ? L"true" : L"false");
    if (byExtension) {
        json += L",\"extensions\":[";
        bool first = true;
        for (const auto& [extension, count] : extensions) {
            json += Format(L"%ls{\"files\":%llu,\"bytes\":%llu,\"ext\":", first ? L"" : L",", count.first, count.second) + Json(extension) + L"}";
            first = false;
        }
        json += L"]";
    }
    return Utf8(json + L"}");
}

// --- programs (exe, dll, ...) ----------------------------------------------------

// A file opened for reading, and bounds-checked access to pieces of it: the files looked at are
// not trusted to be well-formed. (Read, not mapped into memory: a mapped file on a drive that
// goes away would take Total Commander down with it.)
struct FileBytes {
    HANDLE file = INVALID_HANDLE_VALUE;
    ULONGLONG size = 0;
    std::deque<std::vector<BYTE>> pieces;   // what has been read, kept while the object lives

    explicit FileBytes(const std::wstring& path) {
        LARGE_INTEGER length = {};
        file = CreateFileW(Openable(path).c_str(), GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING, 0, nullptr);
        if (file != INVALID_HANDLE_VALUE && GetFileSizeEx(file, &length)) size = (ULONGLONG)length.QuadPart;
    }
    ~FileBytes() {
        if (file != INVALID_HANDLE_VALUE) CloseHandle(file);
    }
    FileBytes(const FileBytes&) = delete;
    FileBytes& operator=(const FileBytes&) = delete;

    // `count` objects of type T at an offset, or null if they are not all inside the file
    // (or more than 256 MB, or unreadable).
    template <class T>
    const T* at(ULONGLONG offset, ULONGLONG count = 1) {
        LARGE_INTEGER position;
        position.QuadPart = (LONGLONG)offset;
        if (offset > size || count > (size - offset) / sizeof(T) || count * sizeof(T) > (256u << 20)) return nullptr;
        std::vector<BYTE> piece((size_t)(count * sizeof(T)));
        DWORD got = 0;
        if (!SetFilePointerEx(file, position, nullptr, FILE_BEGIN) || !ReadFile(file, piece.data(), (DWORD)piece.size(), &got, nullptr) || got != piece.size())
            return nullptr;
        pieces.push_back(std::move(piece));
        return (const T*)pieces.back().data();
    }
};

// What a program file says about itself, as JSON: its version resource (description, company,
// version, ...) and its header (processor, kind, the libraries it uses, ...). "" if it is no
// program (PE) file.
std::string ProgramInfo(const std::wstring& path) {
    std::wstring json = L"{";
    FileBytes f(path);
    const IMAGE_DOS_HEADER* dos = f.at<IMAGE_DOS_HEADER>(0);
    if (!dos || dos->e_magic != IMAGE_DOS_SIGNATURE || dos->e_lfanew < 0) return "";
    const ULONGLONG nt = (ULONGLONG)dos->e_lfanew;
    const DWORD* signature = f.at<DWORD>(nt);
    const IMAGE_FILE_HEADER* header = f.at<IMAGE_FILE_HEADER>(nt + 4);
    const WORD* magic = f.at<WORD>(nt + 4 + sizeof(IMAGE_FILE_HEADER));
    if (!signature || *signature != IMAGE_NT_SIGNATURE || !header || !magic) return "";
    const bool wide = *magic == IMAGE_NT_OPTIONAL_HDR64_MAGIC;
    if (!wide && *magic != IMAGE_NT_OPTIONAL_HDR32_MAGIC) return "";
    const ULONGLONG optional = nt + 4 + sizeof(IMAGE_FILE_HEADER);
    WORD subsystem = 0;
    DWORD directoryCount = 0;
    const IMAGE_DATA_DIRECTORY* directories = nullptr;
    if (wide) {
        if (const auto* o = f.at<IMAGE_OPTIONAL_HEADER64>(optional)) subsystem = o->Subsystem, directoryCount = o->NumberOfRvaAndSizes;
        directories = f.at<IMAGE_DATA_DIRECTORY>(optional + offsetof(IMAGE_OPTIONAL_HEADER64, DataDirectory), IMAGE_NUMBEROF_DIRECTORY_ENTRIES);
    } else {
        if (const auto* o = f.at<IMAGE_OPTIONAL_HEADER32>(optional)) subsystem = o->Subsystem, directoryCount = o->NumberOfRvaAndSizes;
        directories = f.at<IMAGE_DATA_DIRECTORY>(optional + offsetof(IMAGE_OPTIONAL_HEADER32, DataDirectory), IMAGE_NUMBEROF_DIRECTORY_ENTRIES);
    }
    directoryCount = directories ? std::min<DWORD>(directoryCount, IMAGE_NUMBEROF_DIRECTORY_ENTRIES) : 0;
    const WORD sectionCount = std::min<WORD>(header->NumberOfSections, 96);
    const IMAGE_SECTION_HEADER* sections = f.at<IMAGE_SECTION_HEADER>(optional + header->SizeOfOptionalHeader, sectionCount);

    // Where in the file an address of the loaded program (RVA) is; 0 if nowhere.
    auto offsetOf = [&](DWORD rva) -> ULONGLONG {
        for (WORD i = 0; sections && i < sectionCount; i++) {
            const DWORD start = sections[i].VirtualAddress, length = std::max(sections[i].Misc.VirtualSize, sections[i].SizeOfRawData);
            if (rva >= start && rva - start < length) return (ULONGLONG)sections[i].PointerToRawData + (rva - start);
        }
        return 0;
    };
    auto directory = [&](DWORD index) -> IMAGE_DATA_DIRECTORY {
        return index < directoryCount ? directories[index] : IMAGE_DATA_DIRECTORY{};
    };

    json += Format(L"\"machine\":%u,\"bits\":%d,\"subsystem\":%u,\"dll\":%ls,\"timestamp\":%u,\"signed\":%ls,\"managed\":%ls",
                   header->Machine, wide ? 64 : 32, subsystem, (header->Characteristics & IMAGE_FILE_DLL) ? L"true" : L"false",
                   header->TimeDateStamp, directory(IMAGE_DIRECTORY_ENTRY_SECURITY).Size ? L"true" : L"false",
                   directory(IMAGE_DIRECTORY_ENTRY_COM_DESCRIPTOR).Size ? L"true" : L"false");

    json += L",\"sections\":[";
    for (WORD i = 0; sections && i < sectionCount; i++) {
        char name[9] = {};
        memcpy(name, sections[i].Name, 8);
        json += (i ? L"," : L"") + (L"{\"name\":" + Json(Wide(name, 28591)) + Format(L",\"size\":%u}", sections[i].SizeOfRawData));
    }
    json += L"],\"imports\":[";
    if (ULONGLONG at = offsetOf(directory(IMAGE_DIRECTORY_ENTRY_IMPORT).VirtualAddress)) {
        for (int i = 0; i < 1000; i++) {
            const IMAGE_IMPORT_DESCRIPTOR* import = f.at<IMAGE_IMPORT_DESCRIPTOR>(at + (ULONGLONG)i * sizeof(IMAGE_IMPORT_DESCRIPTOR));
            if (!import || !import->Name) break;
            const ULONGLONG nameAt = offsetOf(import->Name);
            const ULONGLONG room = nameAt && nameAt < f.size ? std::min<ULONGLONG>(200, f.size - nameAt) : 0;
            const char* text = room ? f.at<char>(nameAt, room) : nullptr;
            std::string name;
            for (ULONGLONG c = 0; text && c < room && text[c] >= 0x20 && text[c] < 0x7F; c++) name += text[c];
            if (!name.empty()) json += (json.back() == L'[' ? L"" : L",") + Json(Wide(name.c_str(), 28591));
        }
    }
    json += L"]";
    if (ULONGLONG at = offsetOf(directory(IMAGE_DIRECTORY_ENTRY_EXPORT).VirtualAddress))
        if (const IMAGE_EXPORT_DIRECTORY* exports = f.at<IMAGE_EXPORT_DIRECTORY>(at)) json += Format(L",\"exports\":%u", exports->NumberOfFunctions);

    // The version resource, as Windows reads it.
    DWORD ignored = 0, length = GetFileVersionInfoSizeW(path.c_str(), &ignored);
    std::vector<BYTE> version(length);
    if (length && GetFileVersionInfoW(path.c_str(), 0, length, version.data())) {
        VS_FIXEDFILEINFO* fixed = nullptr;
        UINT size = 0;
        struct Translation { WORD language, codepage; }* translation = nullptr;
        json += L",\"version\":{";
        if (VerQueryValueW(version.data(), L"\\", (void**)&fixed, &size) && fixed && size >= sizeof(*fixed))
            json += Format(L"\"number\":\"%u.%u.%u.%u\"", HIWORD(fixed->dwFileVersionMS), LOWORD(fixed->dwFileVersionMS),
                           HIWORD(fixed->dwFileVersionLS), LOWORD(fixed->dwFileVersionLS));
        if (VerQueryValueW(version.data(), L"\\VarFileInfo\\Translation", (void**)&translation, &size) && translation && size >= sizeof(*translation))
            for (const wchar_t* name : {L"FileDescription", L"ProductName", L"CompanyName", L"FileVersion", L"ProductVersion", L"LegalCopyright",
                                        L"OriginalFilename", L"InternalName", L"Comments", L"LegalTrademarks"}) {
                wchar_t* text = nullptr;
                std::wstring key = Format(L"\\StringFileInfo\\%04x%04x\\%ls", translation->language, translation->codepage, name);
                if (VerQueryValueW(version.data(), key.c_str(), (void**)&text, &size) && text && size > 1)
                    json += (json.back() == L'{' ? L"" : L",") + Json(name) + L":" + Json(std::wstring(text, wcsnlen(text, size)));
            }
        json += L"}";
    }
    return Utf8(json + L"}");
}

// --- archives --------------------------------------------------------------------

// The date and time of a zip entry (local time, as MS-DOS wrote it) in ms since 1970.
long long DosTimeMs(WORD date, WORD time) {
    FILETIME local, utc;
    return DosDateTimeToFileTime(date, time, &local) && LocalFileTimeToFileTime(&local, &utc) ? UnixMs(utc) : 0;
}

// What is in a zip file, as JSON, read from its directory at the end of the file:
//   {"format":"zip","count":n,"comment":"...","entries":[[name, size, packed size, modified, encrypted, method], ...]}
// At most kMaxListed entries are listed. "" if the file has no zip directory.
const size_t kMaxListed = 50000;
std::string ZipListing(const std::wstring& path) {
    FileBytes f(path);
    if (f.size < 22) return "";
    auto u16 = [](const BYTE* p) { return (WORD)(p[0] | p[1] << 8); };
    auto u32 = [](const BYTE* p) { return (DWORD)p[0] | (DWORD)p[1] << 8 | (DWORD)p[2] << 16 | (DWORD)p[3] << 24; };
    auto u64 = [&](const BYTE* p) { return (ULONGLONG)u32(p) | (ULONGLONG)u32(p + 4) << 32; };
    // The "end of central directory" record is in the last 64 KB (it is followed by a comment at most that long).
    const ULONGLONG tailLength = std::min<ULONGLONG>(f.size, 22 + 65535), tailAt = f.size - tailLength;
    const BYTE* tail = f.at<BYTE>(tailAt, tailLength);
    if (!tail) return "";
    ULONGLONG end = tailLength - 22;
    while (u32(tail + end) != 0x06054b50) {
        if (!end) return "";
        end--;
    }
    end += tailAt;
    const BYTE* record = f.at<BYTE>(end, 22);
    if (!record) return "";
    ULONGLONG count = u16(record + 10), at = u32(record + 16);
    const WORD commentLength = u16(record + 20);
    const BYTE* comment = f.at<BYTE>(end + 22, commentLength);
    // Large archives (Zip64) keep the real numbers in a record of their own, pointed to from before this one.
    if (const BYTE* locator = end >= 20 ? f.at<BYTE>(end - 20, 20) : nullptr; locator && u32(locator) == 0x07064b50)
        if (const BYTE* big = f.at<BYTE>(u64(locator + 8), 56); big && u32(big) == 0x06064b50) count = u64(big + 32), at = u64(big + 48);

    std::wstring json = Format(L"{\"format\":\"zip\",\"count\":%llu,\"comment\":", count) +
                        Json(comment ? Wide(std::string((const char*)comment, commentLength).c_str(), 437) : L"") + L",\"entries\":[";
    // The directory is read in one piece (as much of it as the listed entries can need) and walked in memory.
    const ULONGLONG room = at < end ? std::min<ULONGLONG>(end - at, 128u << 20) : 0;
    const BYTE* list = room ? f.at<BYTE>(at, room) : nullptr;
    ULONGLONG pos = 0;
    for (ULONGLONG i = 0; list && i < count && i < kMaxListed; i++) {
        if (pos + 46 > room) break;
        const BYTE* e = list + pos;
        if (u32(e) != 0x02014b50) break;
        const WORD flags = u16(e + 8), nameLength = u16(e + 28), extraLength = u16(e + 30);
        ULONGLONG packed = u32(e + 20), size = u32(e + 24);
        if (pos + 46 + nameLength + extraLength > room) break;
        const BYTE* name = e + 46;
        const BYTE* extra = name + nameLength;
        for (unsigned x = 0; extra && x + 4 <= extraLength;) {   // Zip64: sizes that do not fit in 32 bits
            const WORD id = u16(extra + x), length = u16(extra + x + 2);
            if (id == 1 && x + 4 + length <= extraLength) {
                WORD used = 0;
                if (size == 0xFFFFFFFF && used + 8 <= length) size = u64(extra + x + 4 + used), used += 8;
                if (packed == 0xFFFFFFFF && used + 8 <= length) packed = u64(extra + x + 4 + used);
            }
            x += 4 + length;
        }
        json += (i ? L"," : L"") + (L"[" + Json(Wide(std::string((const char*)name, nameLength).c_str(), (flags & 0x800) ? CP_UTF8 : 437)) +
                Format(L",%llu,%llu,%lld,%d,%u]", size, packed, DosTimeMs(u16(e + 14), u16(e + 12)), flags & 1, u16(e + 10)));
        pos += 46ull + nameLength + extraLength + u16(e + 32);
    }
    return Utf8(json + L"]}");
}

// What is in an archive of another kind (7z, rar, tar, gz, cab, iso, ...): the listing that
// Windows' own tar.exe (libarchive) prints for it, as JSON {"format":"listing","text":"..."}.
// The program is only asked to list, is given 20 seconds, and is ended when the view moves on.
std::string ToolListing(const std::wstring& path, const std::atomic<long>& epoch, long mine) {
    if (path.find(L'"') != std::wstring::npos) return "";   // could not be quoted on the command line
    wchar_t system[MAX_PATH];
    if (!GetSystemDirectoryW(system, ARRAYSIZE(system))) return "";
    std::wstring tool = std::wstring(system) + L"\\tar.exe", command = L"\"" + tool + L"\" -tvf \"" + path + L"\"";
    SECURITY_ATTRIBUTES inherit = {sizeof(inherit), nullptr, TRUE};
    HANDLE read = nullptr, write = nullptr;
    if (!CreatePipe(&read, &write, &inherit, 1 << 16)) return "";
    SetHandleInformation(read, HANDLE_FLAG_INHERIT, 0);
    HANDLE nul = CreateFileW(L"NUL", GENERIC_READ | GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, &inherit, OPEN_EXISTING, 0, nullptr);
    STARTUPINFOW start = {sizeof(start)};
    start.dwFlags = STARTF_USESTDHANDLES | STARTF_USESHOWWINDOW;
    start.wShowWindow = SW_HIDE;
    start.hStdInput = start.hStdError = nul;
    start.hStdOutput = write;
    PROCESS_INFORMATION process = {};
    const bool started = CreateProcessW(tool.c_str(), command.data(), nullptr, nullptr, TRUE, CREATE_NO_WINDOW, nullptr, system, &start, &process);
    CloseHandle(write);
    if (nul != INVALID_HANDLE_VALUE) CloseHandle(nul);
    std::string output;
    if (started) {
        const ULONGLONG deadline = GetTickCount64() + 20000;
        bool ended = false, complete = true;
        for (char buffer[1 << 15];;) {
            DWORD available = 0, got = 0;
            if (!PeekNamedPipe(read, nullptr, 0, nullptr, &available, nullptr)) break;   // the program closed its end
            if (available) {
                if (!ReadFile(read, buffer, sizeof(buffer), &got, nullptr) || !got) break;
                output.append(buffer, got);
            } else if (ended) {
                break;
            } else {
                ended = WaitForSingleObject(process.hProcess, 20) == WAIT_OBJECT_0;
            }
            if (output.size() > (32u << 20) || GetTickCount64() > deadline || epoch.load() != mine) {
                complete = false;
                break;
            }
        }
        DWORD code = 1;
        if (!complete) TerminateProcess(process.hProcess, 1);
        WaitForSingleObject(process.hProcess, 2000);
        GetExitCodeProcess(process.hProcess, &code);
        CloseHandle(process.hThread);
        CloseHandle(process.hProcess);
        if (code != 0 && output.empty()) complete = false;
        if (!complete && epoch.load() != mine) output.clear();
        if (code != 0 && output.empty()) {
            CloseHandle(read);
            return "";
        }
    }
    CloseHandle(read);
    if (!started) return "";
    // The names are in UTF-8, or else in the system's code page.
    std::wstring text;
    if (int n = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, output.data(), (int)output.size(), nullptr, 0)) {
        text.resize(n);
        MultiByteToWideChar(CP_UTF8, 0, output.data(), (int)output.size(), text.data(), n);
    } else {
        text = Wide(output.c_str(), CP_ACP);
    }
    return Utf8(L"{\"format\":\"listing\",\"text\":" + Json(text) + L"}");
}

bool IsZipArchive(const wchar_t* path);

// The value of a parameter of a query ("o=16&n=4096"); "" if it is not there.
std::wstring QueryValue(const std::wstring& query, const wchar_t* name) {
    const std::wstring key = std::wstring(name) + L"=";
    for (size_t at = 0; at < query.size();) {
        size_t end = query.find(L'&', at);
        if (end == std::wstring::npos) end = query.size();
        if (query.compare(at, key.size(), key) == 0) return query.substr(at + key.size(), end - at - key.size());
        at = end + 1;
    }
    return L"";
}

// Looks for a sequence of bytes in a file, from an offset on (or, backwards, before it), up to
// `end`. With ignoreCase, the letters A-Z match in either case. Answers {"offset":n}, n = -1 if
// it is not there. Stops when the view moves on.
std::string FindBytes(const std::wstring& path, const std::wstring& query, const std::atomic<long>& epoch, long mine,
                      const std::atomic<long>& search, long searchId) {
    std::string needle;
    const std::wstring hex = QueryValue(query, L"b");
    for (size_t i = 0; i + 1 < hex.size() && needle.size() < 4096; i += 2) needle += (char)wcstoul(hex.substr(i, 2).c_str(), nullptr, 16);
    const bool ignoreCase = QueryValue(query, L"i") == L"1", backwards = QueryValue(query, L"back") == L"1";
    auto lower = [&](unsigned char c) { return ignoreCase && c >= 'A' && c <= 'Z' ? (unsigned char)(c + 32) : c; };
    for (char& c : needle) c = (char)lower((unsigned char)c);
    FileBytes f(path);
    const ULONGLONG limit = QueryValue(query, L"end").empty() ? f.size : std::min<ULONGLONG>(f.size, _wcstoui64(QueryValue(query, L"end").c_str(), nullptr, 10));
    const ULONGLONG start = std::min<ULONGLONG>(_wcstoui64(QueryValue(query, L"o").c_str(), nullptr, 10), limit);
    long long found = -1;
    const size_t length = needle.size(), chunk = 1 << 20;
    if (length && length <= limit) {
        // The file is gone through in pieces of 1 MB that overlap by the length of what is looked for.
        for (ULONGLONG at = start; found < 0 && epoch.load() == mine && search.load() == searchId;) {
            ULONGLONG from, to;   // the piece [from, to)
            if (backwards) {
                to = std::min<ULONGLONG>(at + length - 1, limit);
                from = to > chunk ? to - chunk : 0;
            } else {
                from = at;
                to = std::min<ULONGLONG>(from + chunk, limit);
            }
            if (to < from + length) break;
            const unsigned char* data = f.at<unsigned char>(from, to - from);
            if (!data) break;
            const size_t count = (size_t)(to - from) - length + 1;
            for (size_t k = 0; k < count && found < 0; k++) {
                const size_t i = backwards ? count - 1 - k : k;
                if (lower(data[i]) != (unsigned char)needle[0]) continue;
                size_t j = 1;
                while (j < length && lower(data[i + j]) == (unsigned char)needle[j]) j++;
                if (j == length) found = (long long)(from + i);
            }
            f.pieces.clear();   // read and done with
            if (backwards) {
                if (from == 0) break;
                at = from;
            } else {
                if (to >= limit) break;
                at = to - length + 1;
            }
        }
    }
    return Utf8(Format(L"{\"offset\":%lld}", found));
}

// --- a file that changes while it is shown ---------------------------------------

bool Acceptable(const wchar_t* path, ULONGLONG* fileSize, bool* binary, Stamp* stamp);

// What a file is like now (see Stamp). Asked without opening the file: a handle on it, even one
// that is opened for nothing but this, keeps other programs from replacing the file by a new
// one for as long as it is open.
Stamp FileStamp(const std::wstring& path) {
    WIN32_FILE_ATTRIBUTE_DATA info;
    if (!GetFileAttributesExW(Openable(path).c_str(), GetFileExInfoStandard, &info) || (info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY)) return {};
    return {(ULONGLONG)info.nFileSizeHigh << 32 | info.nFileSizeLow, UnixMs(info.ftLastWriteTime), true};
}

// Whether a file is the plugin's own log. That one is not watched: showing it adds to it, which
// would have it shown again, and so on.
bool IsLogFile(const std::wstring& path) {
    std::wstring log;
    {
        std::lock_guard<std::mutex> guard(g_logLock);
        log = G().cfg.logFile;
    }
    if (log.empty()) Environment(L"TCVIEWER_LOG", log);
    wchar_t one[1024], other[1024];
    const DWORD first = log.empty() ? 0 : GetFullPathNameW(log.c_str(), ARRAYSIZE(one), one, nullptr);
    const DWORD second = GetFullPathNameW(path.c_str(), ARRAYSIZE(other), other, nullptr);
    return first > 0 && first < ARRAYSIZE(one) && second > 0 && second < ARRAYSIZE(other) && !_wcsicmp(one, other);
}

// Total Commander asks for a file when the cursor comes to it, and not again when the file
// changes while it is shown: one that is still being written would stay on screen as it was at
// that first look (the beginning of a long text, say). So the page has the file watched.
//
// Waits until a file is no longer as the page was told (?size=<bytes>&modified=<ms>) and has
// been left alone for a moment (whoever writes it may not be done), and says what it is like
// then: {"size":n,"modified":ms}, with "bytes" and "binary" (how it is to be shown now: see
// Acceptable, which is asked here and not on Total Commander's thread), or "declined" if it is
// nothing the plugin shows any more. Gives up ("") when the view moves on or asks for another
// watch (`latest` is no longer `number`).
//
// The file is looked at now and then, which costs next to nothing: four times a second while
// it is new on screen (a file that is being written is often looked at just then), every
// second after that, every three once nothing has happened for five minutes. Nothing is held
// open in between, neither the file nor its folder (as waiting for the folder to report
// changes would): a watch must never be in the way of whoever deletes, renames or replaces them.
std::string WatchFile(const std::wstring& path, const std::wstring& query, const std::atomic<long>& epoch, long mine,
                      const std::atomic<long>& latest, long number) {
    const Stamp seen{_wcstoui64(QueryValue(query, L"size").c_str(), nullptr, 10), _wcstoi64(QueryValue(query, L"modified").c_str(), nullptr, 10), true};
    const ULONGLONG begun = GetTickCount64();
    auto wanted = [&] { return epoch.load() == mine && latest.load() == number; };
    for (int step = 0; wanted(); step++) {
        const ULONGLONG since = GetTickCount64() - begun;
        Stamp now;
        if (step % (since < 10000 ? 1 : since < 300000 ? 4 : 12) == 0 && (now = FileStamp(path)).known && !(now == seen)) {
            // Changed. Wait until it has stayed the same for 300 ms, for two seconds at most.
            for (const ULONGLONG until = GetTickCount64() + 2000; GetTickCount64() < until && wanted();) {
                Sleep(300);
                const Stamp next = FileStamp(path);
                if (next.known && next == now) break;
                if (next.known) now = next;
            }
            if (!wanted()) break;
            // A file that cannot be read at the moment (whoever writes it keeps it to itself) is
            // looked at again. One that can is either something to show, or it is not (any more):
            // then the page is told so, and goes on watching from what the file is like now.
            const HANDLE file = CreateFileW(Openable(path).c_str(), GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr,
                                            OPEN_EXISTING, 0, nullptr);
            if (file != INVALID_HANDLE_VALUE) {
                CloseHandle(file);
                ULONGLONG bytes = 0;
                bool binary = false;
                Stamp taken;
                const HRESULT com = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);   // Acceptable may ask one of Windows' image codecs
                const bool shown = Acceptable(Openable(path).c_str(), &bytes, &binary, &taken) && taken.known;
                if (SUCCEEDED(com)) CoUninitialize();
                return Utf8(shown ? Format(L"{\"size\":%llu,\"modified\":%lld,\"bytes\":%llu,\"binary\":%ls}", taken.size, taken.modified, bytes, binary ? L"true" : L"false")
                                  : Format(L"{\"size\":%llu,\"modified\":%lld,\"declined\":true}", now.size, now.modified));
            }
        }
        Sleep(250);   // in steps, to notice the view moving on
    }
    return "";
}

// --- answering requests ----------------------------------------------------------

void Respond(ICoreWebView2Environment* env, ICoreWebView2WebResourceRequestedEventArgs* args, IStream* body, const wchar_t* type) {
    std::wstring headers = std::wstring(L"Cache-Control: no-store\r\nContent-Type: ") + (body ? type : L"text/plain");
    ComPtr<ICoreWebView2WebResourceResponse> response;
    if (SUCCEEDED(env->CreateWebResourceResponse(body, body ? 200 : 404, body ? L"OK" : L"Not Found", headers.c_str(), &response)))
        args->put_Response(response.Get());
}

// Work that can take long (converting a large image, reading folders, possibly on a network
// drive) runs on a thread of its own while the request is deferred; the answer is then given
// on the UI thread (WM_JOB_DONE).
const UINT WM_JOB_DONE = WM_APP + 1;
struct Job {
    Target target;
    std::shared_ptr<std::atomic<long>> epoch;   // of the view that asked, and its value then
    long mine;
    std::shared_ptr<std::atomic<long>> search;  // of the view, and (searchId) the number of this search; for a watch, the same of the view's watches
    long searchId = 0;
    std::string body;                           // the answer; empty: not found
    ComPtr<ICoreWebView2Environment> env;
    ComPtr<ICoreWebView2WebResourceRequestedEventArgs> args;
    ComPtr<ICoreWebView2Deferral> deferral;
};

DWORD WINAPI JobThread(void* param) {
    Job* job = (Job*)param;
    SetThreadErrorMode(SEM_FAILCRITICALERRORS, nullptr);   // a drive without its disk is nothing to ask the user about
    const bool watch = job->target.route == L"watch";   // it waits, for hours perhaps, and asks for COM itself when it comes to that
    HRESULT com = watch ? E_FAIL : CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
    if (job->target.route == L"png") {
        // One conversion at a time, and none for a file the view has left meanwhile (holding the
        // down key over a folder of large pictures would otherwise start them all at once).
        static std::mutex one;
        std::lock_guard<std::mutex> guard(one);
        if (job->epoch->load() == job->mine) ConvertToPng(job->target.path, job->body);
    }
    else if (job->target.route == L"info")
        job->body = Utf8(ImageInfo(job->target.path));
    else if (job->target.route == L"thumb")
        Thumbnail(job->target.path, job->body);
    else if (job->target.route == L"icon")
        Thumbnail(job->target.path, job->body, true);
    else if (job->target.route == L"pe")
        job->body = ProgramInfo(job->target.path);
    else if (job->target.route == L"find")
        job->body = FindBytes(job->target.path, job->target.query, *job->epoch, job->mine, *job->search, job->searchId);
    else if (job->target.route == L"archive") {
        if (IsZipArchive(job->target.path.c_str())) job->body = ZipListing(job->target.path);
        if (job->body.empty()) job->body = ToolListing(job->target.path, *job->epoch, job->mine);
    }
    else if (job->target.route == L"media")
        job->body = MediaInfo(job->target.path);
    else if (job->target.route == L"watch")
        job->body = WatchFile(job->target.path, job->target.query, *job->epoch, job->mine, *job->search, job->searchId);
    else if (job->target.route == L"list")
        job->body = ListFolder(job->target.path);
    else
        job->body = FolderTotals(job->target.path, *job->epoch, job->mine, QueryValue(job->target.query, L"by") == L"ext");
    if (SUCCEEDED(com)) CoUninitialize();
    PostMessageW(G().park, WM_JOB_DONE, 0, (LPARAM)job);
    return 0;
}

void FinishJob(Job* job) {
    ComPtr<IStream> body;
    if (!job->body.empty()) body.Attach(SHCreateMemStream((const BYTE*)job->body.data(), (UINT)job->body.size()));
    bool png = job->target.route == L"png" || job->target.route == L"thumb" || job->target.route == L"icon";
    Respond(job->env.Get(), job->args.Get(), body.Get(), png ? L"image/png" : L"application/json");
    if (job->deferral) job->deferral->Complete();
    delete job;
}

// `direct`: answer only what can be answered at once (the thumbnail thread, which has no
// use for the rest).
// Whether a request is about one of the selected files that a view shows at once, or lists the folder they are in.
bool Chosen(const View& v, const Target& target) {
    for (const std::wstring& one : v.selection) {
        const size_t folder = one.find_last_of(L'\\');
        if (!_wcsicmp(one.c_str(), target.path.c_str())) return true;
        if (target.route == L"list" && folder != std::wstring::npos && target.path.size() == folder + 1 && !_wcsnicmp(one.c_str(), target.path.c_str(), folder + 1)) return true;
    }
    return false;
}

void Serve(View& v, ICoreWebView2WebResourceRequestedEventArgs* args, bool direct = false) {
    ComPtr<ICoreWebView2WebResourceRequest> request;
    LPWSTR uri = nullptr;
    if (!v.env || FAILED(args->get_Request(&request)) || FAILED(request->get_Uri(&uri))) return;
    Target target = ParseUrl(uri);
    CoTaskMemFree(uri);
    // A network path is only served from the share the viewed file is on: a file must not be able
    // to make this computer call on a server of its choosing (a picture in a Markdown file, say).
    if (target.route != L"app" && target.path.compare(0, 2, L"\\\\") == 0) {
        size_t share = target.path.find(L'\\', 2);
        share = share == std::wstring::npos ? share : target.path.find(L'\\', share + 1);
        if (share == std::wstring::npos || v.file.size() < share || _wcsnicmp(target.path.c_str(), v.file.c_str(), share + 1) != 0)
            return Respond(v.env.Get(), args, nullptr, L"");
    }

    // A view may ask about the file it shows and nothing else (only plain files, such as the
    // pictures of a document, are served from elsewhere): a viewed file must not be able to have
    // folders counted, archives listed or programs' icons drawn all over the disk.
    if (target.route != L"app" && target.route != L"file" && !target.path.empty()) {
        const bool below = target.route == L"totals" && !v.file.empty() && v.file.back() == L'\\' && target.path.size() > v.file.size() &&
                           _wcsnicmp(target.path.c_str(), v.file.c_str(), v.file.size()) == 0;
        // ... and the list of the folder it is in (a block file may place models of the files beside it).
        const size_t folder = v.file.find_last_of(L'\\');
        const bool beside = target.route == L"list" && folder != std::wstring::npos && folder + 1 < v.file.size() && target.path.size() == folder + 1 &&
                            _wcsnicmp(target.path.c_str(), v.file.c_str(), folder + 1) == 0;
        if (!below && !beside && _wcsicmp(target.path.c_str(), v.file.c_str()) != 0 && !Chosen(v, target)) return Respond(v.env.Get(), args, nullptr, L"");
    }
    const bool quick = target.route == L"app" || target.route == L"file" || target.route == L"head" || target.route == L"stat" ||
                       target.route == L"range";
    if (!quick && !target.path.empty()) {   // all that can take long
        if (direct) {   // the thumbnail thread: nothing of this, but the list of a folder (for a map), there and then
            ComPtr<IStream> listing;
            const std::string json = target.route == L"list" ? ListFolder(target.path) : std::string();
            if (!json.empty()) listing.Attach(SHCreateMemStream((const BYTE*)json.data(), (UINT)json.size()));
            return Respond(v.env.Get(), args, listing.Get(), L"application/json");
        }
        if (target.route == L"watch") {
            // Only the page's own script asks for a watch (with fetch, which WebView2 counts among
            // the requests of scripts, and with the number of what it shows): not a picture that a
            // file names, which could ask for any number of them.
            COREWEBVIEW2_WEB_RESOURCE_CONTEXT context = COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL;
            if (FAILED(args->get_ResourceContext(&context)) ||
                (context != COREWEBVIEW2_WEB_RESOURCE_CONTEXT_XML_HTTP_REQUEST && context != COREWEBVIEW2_WEB_RESOURCE_CONTEXT_FETCH) ||
                _wtoi(QueryValue(target.query, L"id").c_str()) != v.loadId)
                return Respond(v.env.Get(), args, nullptr, L"");
        }
        Job* job = new Job{target, v.epoch, v.epoch->load(), v.search, 0, {}, v.env, args, nullptr};
        if (target.route == L"find") {
            job->searchId = wcstol(QueryValue(target.query, L"s").c_str(), nullptr, 10);
            v.search->store(job->searchId);
        } else if (target.route == L"watch") {   // one watch per view: the latest
            job->search = v.watch;
            job->searchId = ++*v.watch;
        }
        HANDLE thread = SUCCEEDED(args->GetDeferral(&job->deferral)) ? CreateThread(nullptr, 0, JobThread, job, 0, nullptr) : nullptr;
        if (thread)
            CloseHandle(thread);
        else
            FinishJob(job);   // answers "not found"
        return;
    }
    ComPtr<IStream> body;
    const wchar_t* type = L"application/json";
    if (target.route == L"head" || target.route == L"range") {
        const bool range = target.route == L"range";
        LARGE_INTEGER offset;
        offset.QuadPart = range ? (LONGLONG)_wcstoui64(QueryValue(target.query, L"o").c_str(), nullptr, 10) : 0;
        std::string head(range ? std::clamp<size_t>((size_t)wcstoul(QueryValue(target.query, L"n").c_str(), nullptr, 10), 1, 1 << 20) : 16384, '\0');
        DWORD got = 0;
        HANDLE file = CreateFileW(Openable(target.path).c_str(), GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING, 0, nullptr);
        if (file != INVALID_HANDLE_VALUE) {
            if (SetFilePointerEx(file, offset, nullptr, FILE_BEGIN) && ReadFile(file, head.data(), (DWORD)head.size(), &got, nullptr))
                body.Attach(SHCreateMemStream((const BYTE*)head.data(), got));
            CloseHandle(file);
        }
        type = L"application/octet-stream";
    } else if (target.route == L"stat") {
        WIN32_FILE_ATTRIBUTE_DATA info;
        if (GetFileAttributesExW(Openable(target.path).c_str(), GetFileExInfoStandard, &info)) {
            std::string json = Utf8(Format(L"{\"size\":%llu,\"modified\":%lld,\"created\":%lld,\"attributes\":%lu}",
                                           (ULONGLONG)info.nFileSizeHigh << 32 | info.nFileSizeLow, UnixMs(info.ftLastWriteTime), UnixMs(info.ftCreationTime),
                                           info.dwFileAttributes));
            body.Attach(SHCreateMemStream((const BYTE*)json.data(), (UINT)json.size()));
        }
    } else if (!target.path.empty()) {
        SHCreateStreamOnFileEx(Openable(target.path).c_str(), STGM_READ | STGM_SHARE_DENY_NONE, 0, FALSE, nullptr, &body);
        type = MimeType(target.path);
    }
    Respond(v.env.Get(), args, body.Get(), type);
}

// Whether a URL is the app's, a mapped drive's, or an empty frame's.
bool IsLocalUrl(const wchar_t* uri) {
    const size_t host = ARRAYSIZE(kDriveHost) - 2;   // without the letter
    return !wcsncmp(uri, kOrigin, ARRAYSIZE(kOrigin) - 1) || !wcsncmp(uri, L"about:", 6) ||
           (!wcsncmp(uri, L"https://", 8) && uri[8] >= L'a' && uri[8] <= L'z' && !wcsncmp(uri + 9, kDriveHost + 1, host) &&
            uri[9 + host] == L'/');
}

// --- view lifecycle ----------------------------------------------------------

void CreateWebView(const ViewPtr& v);

void Attach(const ViewPtr& v, HWND host) {
    v->host = host;
    if (!v->ctrl) return;
    RECT rc;
    GetClientRect(host, &rc);
    v->ctrl->put_ParentWindow(host);
    v->ctrl->put_Bounds(rc);
    v->ctrl->put_IsVisible(TRUE);
    SendSize(*v);
    if (GetFocus() == host) v->ctrl->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
}

// Called when the view's plugin window goes away: keep one healthy view around
// for the next file, drop the others (~View closes the WebView2).
void Park(const ViewPtr& v) {
    if (G().warming == v) G().warming.reset();
    v->host = nullptr;
    ++*v->epoch;
    v->file.clear();
    v->selection.clear();
    v->chosen.clear();
    v->pending.clear();
    v->pinned = false;
    if (!v->ctrl || v->crashed || !G().cfg.keepWarm || G().spares.size() >= 2) return;
    v->ctrl->put_IsVisible(FALSE);
    v->ctrl->put_ParentWindow(G().park);
    PostJson(*v, v->resting ? L"{\"type\":\"clear\",\"keep\":true}" : L"{\"type\":\"clear\"}");   // (see ListCloseWindow)
    v->resting = false;
    G().spares.push_back(v);
}

void SetClipboardText(const std::wstring& text) {
    if (!OpenClipboard(G().park)) return;
    EmptyClipboard();
    size_t bytes = (text.size() + 1) * sizeof(wchar_t);
    if (HGLOBAL mem = GlobalAlloc(GMEM_MOVEABLE, bytes)) {
        memcpy(GlobalLock(mem), text.c_str(), bytes);
        GlobalUnlock(mem);
        if (!SetClipboardData(CF_UNICODETEXT, mem)) GlobalFree(mem);
    }
    CloseClipboard();
}

void SetBackground(View& v) {
    ComPtr<ICoreWebView2Controller2> c2;
    if (v.ctrl && SUCCEEDED(v.ctrl.As(&c2)))
        c2->put_DefaultBackgroundColor({255, GetRValue(G().bg), GetGValue(G().bg), GetBValue(G().bg)});
}

bool IsOtherVideo(const wchar_t* path);
void ShowFile(View& v, const wchar_t* file, ULONGLONG size, int flags, bool binary, const Stamp& stamp);
void SendShown(View& v);

void OnMessage(const ViewPtr& v, const std::wstring& msg) {
    size_t colon = msg.find(L':');
    std::wstring cmd = msg.substr(0, colon), arg = colon == std::wstring::npos ? L"" : msg.substr(colon + 1);
    if (cmd == L"ready") {
        Log(L"page ready");
        v->ready = true;
        SendInit(*v);
        SendSize(*v);
        SendShown(*v);
    } else if (cmd == L"key") {
        // A key the page has no use for: hand it to Total Commander, which subclasses
        // the plugin window to catch its hotkeys (N, P, 1-8, Esc, F7, Tab, ...).
        UINT vk = (UINT)_wtoi(arg.c_str());
        if (v->host && vk > 0 && vk < 256) {
            LPARAM lp = 1 | ((LPARAM)MapVirtualKeyW(vk, MAPVK_VK_TO_VSC) << 16);
            PostMessageW(v->host, WM_KEYDOWN, vk, lp);
            PostMessageW(v->host, WM_KEYUP, vk, lp | 0xC0000000);
        }
    } else if (cmd == L"percent") {
        if (v->host)
            PostMessageW(GetParent(v->host), WM_COMMAND, MAKELONG(_wtoi(arg.c_str()), itm_percent), (LPARAM)v->host);
    } else if (cmd == L"copy") {
        SetClipboardText(arg);
    } else if (cmd == L"open") {
        // Link clicked in a Markdown preview: web links only, in the default browser.
        if (!_wcsnicmp(arg.c_str(), L"https://", 8) || !_wcsnicmp(arg.c_str(), L"http://", 7) ||
            !_wcsnicmp(arg.c_str(), L"mailto:", 7))
            ShellExecuteW(nullptr, L"open", arg.c_str(), nullptr, nullptr, SW_SHOWNORMAL);
    } else if (cmd == L"launch") {
        // The button under a video that is not played here: open that file in its own program.
        if (IsOtherVideo(v->file.c_str())) ShellExecuteW(nullptr, L"open", v->file.c_str(), nullptr, nullptr, SW_SHOWNORMAL);
    } else if (cmd == L"changed") {
        // The file on screen is no longer what the page was given, and is something to show as
        // it is now (the watch has looked: see WatchFile; nothing is read from the disk here).
        // Total Commander does not ask again for a file that changed, so it is shown anew from
        // here, as if it had asked. The page says which showing this is about, and what the
        // watch said: the file's size and when it was last written, the size to show, and
        // whether it is binary.
        int id = 0, binary = 0;
        unsigned long long size = 0, bytes = 0;
        long long modified = 0;
        const std::wstring path = Openable(v->file);   // a copy: ShowFile sets v->file
        if (swscanf(arg.c_str(), L"%d,%llu,%lld,%llu,%d", &id, &size, &modified, &bytes, &binary) == 5 && id == v->loadId && v->host &&
            !path.empty() && path.back() != L'\\')
            ShowFile(*v, path.c_str(), bytes, v->flags, binary != 0, Stamp{size, modified, true});
    } else if (cmd == L"bg") {
        unsigned rgb = wcstoul(arg.c_str(), nullptr, 16);
        G().bg = RGB(rgb >> 16, (rgb >> 8) & 0xFF, rgb & 0xFF);
        SetBackground(*v);
    } else if (cmd == L"log") {
        Log(L"page: %ls", arg.c_str());
    }
}

void OnProcessFailed(const ViewPtr& v, COREWEBVIEW2_PROCESS_FAILED_KIND kind) {
    Log(L"process failed, kind %d", (int)kind);
    ++*v->epoch;   // what is still at work for the page that is gone (a watch on its file, say) gives up
    if (kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED) {
        // Bring the page back, but do not feed it the same file again.
        v->ready = false;
        v->crashed = true;
        v->web->Reload();
    } else if (kind == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED) {
        // Everything is gone; start over if the view is on screen.
        v->ready = false;
        v->ctrl.Reset();
        v->web.Reset();
        v->env.Reset();
        G().env.Reset();
        std::erase(G().spares, v);
        if (G().warming == v) G().warming.reset();
        if (v->host) CreateWebView(v);
    }
}

// Reduces the browser's context menu to what makes sense in a viewer.
void TrimContextMenu(ICoreWebView2ContextMenuRequestedEventArgs* args) {
    ComPtr<ICoreWebView2ContextMenuItemCollection> items;
    UINT32 count = 0;
    if (FAILED(args->get_MenuItems(&items)) || FAILED(items->get_Count(&count))) return;
    for (UINT32 i = count; i-- > 0;) {
        ComPtr<ICoreWebView2ContextMenuItem> item;
        LPWSTR name = nullptr;
        if (FAILED(items->GetValueAtIndex(i, &item)) || FAILED(item->get_Name(&name))) continue;
        bool keep = false;
        for (const wchar_t* k : {L"copy", L"selectAll", L"copyLinkLocation", L"copyImage", L"inspectElement"})
            keep = keep || !wcscmp(name, k);
        CoTaskMemFree(name);
        if (!keep) items->RemoveValueAtIndex(i);
    }
}

void OnControllerCreated(const ViewPtr& v, HRESULT hr, ICoreWebView2Controller* ctrl) {
    if (FAILED(hr) || !ctrl || FAILED(ctrl->get_CoreWebView2(&v->web))) {
        // A cached environment whose browser process is gone cannot create views: retry once with a new one.
        G().env.Reset();
        if (v->retried) return Fail(v, L"Creating the WebView2 control", hr);
        v->retried = true;
        return CreateWebView(v);
    }
    Log(L"controller created");
    v->ctrl = ctrl;
    v->retried = false;
    v->error.clear();
    SetBackground(*v);

    ComPtr<ICoreWebView2Settings> settings;
    if (SUCCEEDED(v->web->get_Settings(&settings))) {
        settings->put_AreDevToolsEnabled(G().cfg.devTools);
        settings->put_IsStatusBarEnabled(FALSE);
        settings->put_IsZoomControlEnabled(FALSE);   // Ctrl+wheel changes the font size instead
        settings->put_AreHostObjectsAllowed(FALSE);
        settings->put_IsBuiltInErrorPageEnabled(FALSE);
        ComPtr<ICoreWebView2Settings6> settings6;
        if (SUCCEEDED(settings.As(&settings6))) settings6->put_IsSwipeNavigationEnabled(FALSE);
    }

    std::weak_ptr<View> weak = v;
    EventRegistrationToken token;
    v->web->AddWebResourceRequestedFilter((std::wstring(kOrigin) + L"*").c_str(), COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL);
    v->web->add_WebResourceRequested(
        MakeCallback<ICoreWebView2WebResourceRequestedEventHandler>(
            [weak](ICoreWebView2*, ICoreWebView2WebResourceRequestedEventArgs* args) -> HRESULT {
                if (auto v = weak.lock()) Serve(*v, args);
                return S_OK;
            }).Get(), &token);
    v->web->add_WebMessageReceived(
        MakeCallback<ICoreWebView2WebMessageReceivedEventHandler>(
            [weak](ICoreWebView2*, ICoreWebView2WebMessageReceivedEventArgs* args) -> HRESULT {
                LPWSTR msg = nullptr;
                auto v = weak.lock();
                if (v && SUCCEEDED(args->TryGetWebMessageAsString(&msg)) && msg) OnMessage(v, msg);
                CoTaskMemFree(msg);
                return S_OK;
            }).Get(), &token);
    // Documents are shown in frames. A frame may go to other local content (a link from one
    // local page to another); a web link the user clicks opens in the default browser instead.
    v->web->add_FrameNavigationStarting(
        MakeCallback<ICoreWebView2NavigationStartingEventHandler>(
            [](ICoreWebView2*, ICoreWebView2NavigationStartingEventArgs* args) -> HRESULT {
                LPWSTR uri = nullptr;
                BOOL byUser = FALSE;
                if (SUCCEEDED(args->get_Uri(&uri)) && uri && IsLocalUrl(uri)) {
                    CoTaskMemFree(uri);
                    return S_OK;
                }
                args->put_Cancel(TRUE);
                if (uri && SUCCEEDED(args->get_IsUserInitiated(&byUser)) && byUser &&
                    (!_wcsnicmp(uri, L"https://", 8) || !_wcsnicmp(uri, L"http://", 7) || !_wcsnicmp(uri, L"mailto:", 7)))
                    ShellExecuteW(nullptr, L"open", uri, nullptr, nullptr, SW_SHOWNORMAL);
                CoTaskMemFree(uri);
                return S_OK;
            }).Get(), &token);
    // The page never navigates: links are opened in the default browser by the page's script.
    v->web->add_NavigationStarting(
        MakeCallback<ICoreWebView2NavigationStartingEventHandler>(
            [](ICoreWebView2*, ICoreWebView2NavigationStartingEventArgs* args) -> HRESULT {
                LPWSTR uri = nullptr;
                if (FAILED(args->get_Uri(&uri)) || !uri || wcscmp(uri, kAppUrl) != 0) args->put_Cancel(TRUE);
                CoTaskMemFree(uri);
                return S_OK;
            }).Get(), &token);
    v->web->add_NewWindowRequested(
        MakeCallback<ICoreWebView2NewWindowRequestedEventHandler>(
            [](ICoreWebView2*, ICoreWebView2NewWindowRequestedEventArgs* args) -> HRESULT {
                args->put_Handled(TRUE);
                return S_OK;
            }).Get(), &token);
    v->web->add_ProcessFailed(
        MakeCallback<ICoreWebView2ProcessFailedEventHandler>(
            [weak](ICoreWebView2*, ICoreWebView2ProcessFailedEventArgs* args) -> HRESULT {
                COREWEBVIEW2_PROCESS_FAILED_KIND kind;
                auto v = weak.lock();
                if (v && SUCCEEDED(args->get_ProcessFailedKind(&kind))) OnProcessFailed(v, kind);
                return S_OK;
            }).Get(), &token);
    ComPtr<ICoreWebView2_11> web11;
    if (SUCCEEDED(v->web.As(&web11)))
        web11->add_ContextMenuRequested(
            MakeCallback<ICoreWebView2ContextMenuRequestedEventHandler>(
                [](ICoreWebView2*, ICoreWebView2ContextMenuRequestedEventArgs* args) -> HRESULT {
                    TrimContextMenu(args);
                    return S_OK;
                }).Get(), &token);

    ComPtr<ICoreWebView2_3> web3;
    v->drives.clear();
    if (SUCCEEDED(v->web.As(&web3)))
        for (wchar_t letter = L'A'; letter <= L'Z'; letter++) {
            if (!(GetLogicalDrives() & (1u << (letter - L'A')))) continue;
            std::wstring host = kDriveHost, root = std::wstring(1, letter) + L":\\";
            host[0] = letter + (L'a' - L'A');
            if (SUCCEEDED(web3->SetVirtualHostNameToFolderMapping(host.c_str(), root.c_str(), COREWEBVIEW2_HOST_RESOURCE_ACCESS_KIND_DENY_CORS)))
                v->drives += letter;
        }
    v->web->Navigate(kAppUrl);
    if (v->host)
        Attach(v, v->host);
    else
        Park(v);   // the plugin window was closed while the WebView2 was starting up
}

void CreateWebView(const ViewPtr& v) {
    auto withEnvironment = [v](HRESULT hr, ICoreWebView2Environment* env) -> HRESULT {
        if (SUCCEEDED(hr) && env) {
            v->env = env;
            G().env = env;
            // Created under the hidden parking window: the plugin window may be gone by the time it is ready.
            hr = env->CreateCoreWebView2Controller(
                G().park, MakeCallback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>(
                              [v](HRESULT hr, ICoreWebView2Controller* ctrl) -> HRESULT {
                                  OnControllerCreated(v, hr, ctrl);
                                  return S_OK;
                              }).Get());
        }
        if (FAILED(hr)) Fail(v, L"Starting WebView2", hr);
        return S_OK;
    };
    if (G().env) {
        withEnvironment(S_OK, G().env.Get());
        return;
    }
    HRESULT hr = G().createEnvironment(
        nullptr, G().userData.c_str(), nullptr,
        MakeCallback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler>(withEnvironment).Get());
    if (FAILED(hr)) Fail(v, L"Starting WebView2", hr);
}

// A view takes a moment to start (a quarter of a second, more for the first one). With KeepWarm,
// one is therefore always kept ready ahead of need: shortly after the last ready one was taken,
// another is started in the background. Opening a file then never waits for a start, also when
// several views are in use (Quick View and a Lister window, say).
const UINT_PTR kWarmTimer = 1;
const UINT_PTR kSelectTimer = 2;   // to look at what is selected in Total Commander (see UpdateSelections)
void UpdateSelections();
std::wstring g_answer;             // what Total Commander answered last (see AskTotalCommander)
void WarmUp() {
    Globals& g = G();
    if (!g.cfg.keepWarm || !g.spares.empty() || g.warming || !g.env) return;
    g.warming = std::make_shared<View>();
    g.warming->flags = g.lastFlags;
    Log(L"starting a view ahead of need");
    CreateWebView(g.warming);
}

// --- plugin window -----------------------------------------------------------

LRESULT CALLBACK HostProc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
    auto it = G().hosts.find(hwnd);
    View* v = it != G().hosts.end() ? it->second.get() : nullptr;
    switch (msg) {
    case WM_SIZE:
        if (v && v->ctrl) {
            RECT rc;
            GetClientRect(hwnd, &rc);
            v->ctrl->put_Bounds(rc);
            SendSize(*v);
        }
        return 0;
    case WM_SETFOCUS:
        if (v && v->ctrl) v->ctrl->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
        return 0;
    case WM_TIMER:
        if (hwnd == G().park && wp == kWarmTimer) {
            KillTimer(hwnd, wp);
            WarmUp();
        } else if (hwnd == G().park && wp == kSelectTimer) {
            UpdateSelections();
        }
        return 0;
    case WM_COPYDATA:   // Total Commander's answer to a question (see AskTotalCommander)
        if (hwnd == G().park && lp) {
            const COPYDATASTRUCT* data = (const COPYDATASTRUCT*)lp;
            if (data->dwData == 'R' + 256 * 'W' && data->lpData) g_answer.assign((const wchar_t*)data->lpData, data->cbData / sizeof(wchar_t));
            while (!g_answer.empty() && !g_answer.back()) g_answer.pop_back();
            return 1;
        }
        break;
    case WM_JOB_DONE:
        FinishJob((Job*)lp);
        return 0;
    case WM_ERASEBKGND:
        return 1;
    case WM_PAINT: {
        // Only visible until the WebView2 covers the window (or if it could not be created).
        PAINTSTRUCT ps;
        HDC dc = BeginPaint(hwnd, &ps);
        RECT rc;
        GetClientRect(hwnd, &rc);
        HBRUSH brush = CreateSolidBrush(G().bg);
        FillRect(dc, &rc, brush);
        DeleteObject(brush);
        if (v && !v->error.empty()) {
            SetBkMode(dc, TRANSPARENT);
            SetTextColor(dc, RGB(0x90, 0x90, 0x8A));
            HGDIOBJ old = SelectObject(dc, GetStockObject(DEFAULT_GUI_FONT));
            DrawTextW(dc, v->error.c_str(), -1, &rc, DT_CENTER | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX);
            SelectObject(dc, old);
        }
        EndPaint(hwnd, &ps);
        return 0;
    }
    case WM_DESTROY:
        // The WebView2 has to leave before its parent window is destroyed.
        if (v) {
            ViewPtr view = it->second;
            G().hosts.erase(it);
            Park(view);
        }
        break;
    }
    return DefWindowProcW(hwnd, msg, wp, lp);
}

// --- initialisation ----------------------------------------------------------

void ReadConfig() {
    Config& c = G().cfg;
    std::wstring ini = g_dir + L"tcviewer.ini";
    auto str = [&](const wchar_t* key, const std::wstring& def) {
        wchar_t buf[MAX_PATH];
        GetPrivateProfileStringW(L"TCViewer", key, def.c_str(), buf, ARRAYSIZE(buf), ini.c_str());
        return std::wstring(buf);
    };
    auto num = [&](const wchar_t* key, int def) { return (int)GetPrivateProfileIntW(L"TCViewer", key, def, ini.c_str()); };
    c.theme = str(L"Theme", c.theme);
    c.fontFamily = str(L"FontFamily", c.fontFamily);
    c.fontSize = std::clamp(num(L"FontSize", c.fontSize), 6, 72);
    c.maxBytes = (ULONGLONG)std::max(1, num(L"MaxFileSizeMB", 32)) << 20;
    c.maxImageBytes = (ULONGLONG)std::max(1, num(L"MaxImageSizeMB", 256)) << 20;
    c.keepWarm = num(L"KeepWarm", 1) != 0;
    c.devTools = num(L"DevTools", 0) != 0;
    c.background = str(L"Background", c.background);
    std::wstring logFile = str(L"LogFile", L"");
    Environment(L"TCVIEWER_LOG", logFile);
    std::lock_guard<std::mutex> guard(g_logLock);
    c.logFile = logFile;
}

// One-time setup on the first file. False: WebView2 cannot be used here, let TC show the file itself.
bool Init() {
    Globals& g = G();
    if (g.initState) return g.initState > 0 && g.thread == GetCurrentThreadId();
    g.initState = -1;
    g.thread = GetCurrentThreadId();
    ReadConfig();

    HRESULT hr = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);   // WebView2 needs an STA with a message loop
    if (hr == RPC_E_CHANGED_MODE) return false;

    HMODULE loader = LoadLibraryW((g_dir + L"WebView2Loader.dll").c_str());
    if (!loader) return false;
    g.createEnvironment = (CreateEnvironmentFn)(void*)GetProcAddress(loader, "CreateCoreWebView2EnvironmentWithOptions");
    auto getVersion = (GetVersionFn)(void*)GetProcAddress(loader, "GetAvailableCoreWebView2BrowserVersionString");
    LPWSTR version = nullptr;
    if (!g.createEnvironment || !getVersion || FAILED(getVersion(nullptr, &version)) || !version) return false;
    Log(L"WebView2 runtime %ls", version);
    CoTaskMemFree(version);

    // The WebView2 profile (cache, remembered view settings). TCVIEWER_DATA keeps test runs out of the real one.
    PWSTR local = nullptr;
    if (Environment(L"TCVIEWER_DATA", g.userData)) {
        // taken from the environment
    } else {
        if (FAILED(SHGetKnownFolderPath(FOLDERID_LocalAppData, 0, nullptr, &local))) return false;
        g.userData = std::wstring(local) + L"\\TCViewer\\WebView2";
        CoTaskMemFree(local);
    }

    WNDCLASSEXW wc = {sizeof(wc)};
    wc.lpfnWndProc = HostProc;
    wc.hInstance = g_inst;
    wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    wc.lpszClassName = kHostClass;
    if (!RegisterClassExW(&wc)) return false;
    g.park = CreateWindowExW(WS_EX_TOOLWINDOW, kHostClass, L"", WS_POPUP, 0, 0, 800, 600, nullptr, nullptr, g_inst, nullptr);
    if (!g.park) return false;

    // WebView2 keeps calling into this module asynchronously: never let it be unloaded.
    HMODULE pinned;
    GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_PIN | GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS, (LPCWSTR)&Init, &pinned);
    g.initState = 1;
    return true;
}

bool HasExtension(const wchar_t* path, std::initializer_list<const wchar_t*> extensions) {
    const wchar_t* ext = PathFindExtensionW(path);
    for (const wchar_t* e : extensions)
        if (!_wcsicmp(ext, e)) return true;
    return false;
}

bool IsMedia(const wchar_t* path) {
    // What the browser engine plays.
    return HasExtension(path, {L".mp3", L".wav", L".flac", L".ogg", L".oga", L".opus", L".m4a", L".aac", L".weba",
                               L".mp4", L".m4v", L".webm", L".mov", L".mkv", L".ogv"});
}


// Video the browser engine cannot play. The plugin shows a still and the details of such a file
// rather than leaving it to Total Commander's own player: once that is on screen, Total Commander
// gives it the following files it can play too (MP4, MOV, ...) without asking the plugins.
bool IsOtherVideo(const wchar_t* path) {
    return HasExtension(path, {L".avi", L".wmv", L".mpg", L".mpeg"});
}

// Program files: applications, libraries, drivers, and Total Commander's own plugins.
bool IsProgram(const wchar_t* path) {
    return HasExtension(path, {L".exe", L".dll", L".sys", L".ocx", L".cpl", L".scr", L".drv", L".efi", L".mui", L".ax", L".pyd", L".node", L".com",
                               L".wlx", L".wlx64", L".wcx", L".wcx64", L".wfx", L".wfx64", L".wdx", L".wdx64"});
}

// Archives that are zip files, whatever they are called.
bool IsZipArchive(const wchar_t* path) {
    return HasExtension(path, {L".zip", L".cbz", L".jar", L".apk", L".epub", L".whl", L".nupkg", L".vsix", L".xpi", L".war", L".aar", L".kmz", L".ipa"});
}

// For its ".." entry Total Commander hands over "<folder>\..\": that stands for the folder
// the panel is in (what is shown is where one is), not for its parent.
std::wstring RequestedPath(const wchar_t* file) {
    std::wstring path = file;
    for (const wchar_t* tail : {L"\\..\\", L"\\.."}) {
        size_t length = wcslen(tail);
        if (path.size() > length && !path.compare(path.size() - length, length, tail)) return path.substr(0, path.size() - length + 1);
    }
    return path;
}

// Whether the plugin shows this file: folders, media, documents and images it can show, and text,
// of a reasonable size.
// Everything else is left to Total Commander's own viewer. Also gives the file's size.
// `binary` is set for a file that is not text and of no kind the plugin knows: such a file is
// shown as what can be said about it and the bytes it starts with.
bool Acceptable(const wchar_t* path, ULONGLONG* fileSize, bool* binary, Stamp* stamp) {
    *binary = false;
    *stamp = {};
    HANDLE h = CreateFileW(path, GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr,
                           OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    WIN32_FILE_ATTRIBUTE_DATA info = {};   // the attributes, and with them what a watch on the file goes by
    const DWORD attributes = GetFileAttributesExW(path, GetFileExInfoStandard, &info) ? info.dwFileAttributes : INVALID_FILE_ATTRIBUTES;
    if (attributes != INVALID_FILE_ATTRIBUTES && (attributes & FILE_ATTRIBUTE_DIRECTORY)) return true;   // a folder: its contents are shown
    if (h == INVALID_HANDLE_VALUE) return false;
    if (attributes != INVALID_FILE_ATTRIBUTES) *stamp = {(ULONGLONG)info.nFileSizeHigh << 32 | info.nFileSizeLow, UnixMs(info.ftLastWriteTime), true};
    LARGE_INTEGER size = {};
    BYTE head[8192];
    DWORD n = 0;
    bool ok = GetFileSizeEx(h, &size) && ReadFile(h, head, sizeof(head), &n, nullptr);
    CloseHandle(h);
    if (!ok) return false;
    *fileSize = (ULONGLONG)size.QuadPart;

    // Images the browser engine decodes itself, and Photoshop files (read by the page): they must
    // start as their extension promises, or the page could not show them.
    auto starts = [&](const char* bytes, size_t length, size_t at = 0) { return n >= at + length && !memcmp(head + at, bytes, length); };
    const struct { std::initializer_list<const wchar_t*> extensions; bool genuine; } kinds[] = {
        {{L".png", L".apng"}, starts("\x89PNG", 4)},  {{L".jpg", L".jpeg", L".jfif"}, starts("\xFF\xD8", 2)},
        {{L".gif"}, starts("GIF8", 4)},               {{L".bmp"}, starts("BM", 2)},
        {{L".ico"}, starts("\0\0\1\0", 4)},           {{L".webp"}, starts("RIFF", 4) && starts("WEBP", 4, 8)},
        {{L".avif"}, starts("ftyp", 4, 4)},           {{L".psd", L".psb"}, starts("8BPS", 4)},
    };
    // Streamed by the browser from the drive, so of any size, as is a PDF. From a network path
    // it is read whole, which has to stay within limits.
    const bool network = path[0] == L'\\' && path[1] == L'\\' && wcsncmp(path, L"\\\\?\\", 4) != 0;
    if (IsMedia(path) || IsOtherVideo(path)) return !network || *fileSize <= G().cfg.maxImageBytes;
    if (HasExtension(path, {L".pdf"})) return n >= 5 && !memcmp(head, "%PDF-", 5);
    // Office documents (zip containers, read by the page) and fonts: they must be what they say.
    if (HasExtension(path, {L".docx", L".docm", L".xlsx", L".xlsm", L".pptx", L".odt", L".ods"}))
        return starts("PK\3\4", 4) && *fileSize <= G().cfg.maxImageBytes;
    if (HasExtension(path, {L".rtf"}) && starts("{\\rtf", 5)) return *fileSize <= G().cfg.maxImageBytes;
    // 3D models (read by the page), programs, and archives (listed by the plugin).
    if (HasExtension(path, {L".stl", L".glb", L".fbx", L".ply", L".3mf", L".3ds", L".obj", L".dae", L".gltf", L".usd", L".usda", L".usdc", L".usdz",
                            L".x3d", L".x", L".wrl", L".step", L".stp"}))
        return n > 0 && *fileSize <= G().cfg.maxImageBytes;
    if (IsProgram(path)) return starts("MZ", 2);
    if (IsZipArchive(path)) return starts("PK\3\4", 4) || starts("PK\5\6", 4);
    if (HasExtension(path, {L".7z", L".rar", L".tar", L".gz", L".tgz", L".bz2", L".tbz2", L".xz", L".txz", L".zst", L".cab", L".iso",
                            L".cbr", L".cb7", L".cpio", L".lzh"}))
        return n > 0;
    if (HasExtension(path, {L".ttf", L".otf", L".woff", L".woff2"}))
        return (starts("\0\1\0\0", 4) || starts("OTTO", 4) || starts("true", 4) || starts("wOFF", 4) || starts("wOF2", 4)) &&
               *fileSize <= G().cfg.maxImageBytes;
    for (const auto& kind : kinds)
        if (HasExtension(path, kind.extensions)) return kind.genuine && *fileSize <= G().cfg.maxImageBytes;
    // Images that need one of Windows' codecs, which may or may not be installed (HEIC).
    if (HasExtension(path, {L".tif", L".tiff", L".heic", L".heif", L".jxr", L".wdp"})) {
        ComPtr<IWICImagingFactory> wic;
        ComPtr<IWICBitmapFrameDecode> frame;
        return *fileSize <= G().cfg.maxImageBytes && OpenImage(path, wic, frame);
    }

    bool utf16 = n >= 2 && ((head[0] == 0xFF && head[1] == 0xFE) || (head[0] == 0xFE && head[1] == 0xFF));
    bool pdf = n >= 5 && !memcmp(head, "%PDF-", 5);   // may contain no NUL at all, but is not for reading
    if (utf16 || (!pdf && !memchr(head, 0, n))) return *fileSize <= G().cfg.maxBytes;   // text; a very large one is for Total Commander's Lister
    // Anything else. Not what Total Commander plays itself: that stays with its player.
    if (HasExtension(path, {L".wma", L".mid", L".midi", L".rmi", L".asf", L".3gp", L".flv", L".vob", L".m2ts", L".mts", L".ts"})) return false;
    *binary = true;
    return true;
}

// The page builds URLs from the path, so hand it a plain one (no \\?\ prefix).
std::wstring PlainPath(const wchar_t* path) {
    std::wstring p = path;
    if (p.compare(0, 8, L"\\\\?\\UNC\\") == 0) return L"\\\\" + p.substr(8);
    if (p.compare(0, 4, L"\\\\?\\") == 0) return p.substr(4);
    return p;
}

// Gives the browser a host name for a drive (see kDriveHost).
bool MapDrive(View& v, wchar_t letter) {
    ComPtr<ICoreWebView2_3> web3;
    std::wstring host = kDriveHost, root = std::wstring(1, letter) + L":\\";
    host[0] = (wchar_t)towlower(letter);
    if (!v.web || FAILED(v.web.As(&web3)) ||
        FAILED(web3->SetVirtualHostNameToFolderMapping(host.c_str(), root.c_str(), COREWEBVIEW2_HOST_RESOURCE_ACCESS_KIND_DENY_CORS)))
        return false;
    v.drives += letter;
    return true;
}

// --- several files selected in Total Commander ---------------------------------------

// In Quick View, a selection of several pictures, or of several 3D models, is shown all at once
// (the page lays pictures out as a sheet, and stands models side by side) in place of the file
// under the cursor. A lister plugin is told nothing of what is selected, so Total Commander is
// asked: it says where Quick View is and how many items are selected (WM_USER+50, see its
// history.txt), and its file lists answer as list boxes do: which lines are selected, and what
// they say (the name first, then the other columns, with tabs between them unless set otherwise).
// Any other selection (other kinds of file, a mix, folders) leaves the view to the file under
// the cursor: selecting files to copy them must not take the preview away.

bool IsModel(const wchar_t* path);
bool IsPicture(const wchar_t* path) {
    return HasExtension(path, {L".png", L".apng", L".jpg", L".jpeg", L".jfif", L".gif", L".bmp", L".ico", L".webp", L".avif", L".svg", L".tif", L".tiff",
                               L".heic", L".heif", L".jxr", L".wdp", L".psd", L".psb"});
}
const size_t kMaxPictures = 400, kMaxModels = 24;   // how many are shown at once (of a larger selection: the first)

// Total Commander's main window, if this is Total Commander (the views live on its thread).
HWND TotalCommander() {
    static HWND main = nullptr;
    if (main && IsWindow(main)) return main;
    main = nullptr;
    EnumThreadWindows(G().thread, [](HWND hwnd, LPARAM out) -> BOOL {
        wchar_t name[32] = L"";
        GetClassNameW(hwnd, name, ARRAYSIZE(name));
        if (wcscmp(name, L"TTOTAL_CMD")) return TRUE;
        *(HWND*)out = hwnd;
        return FALSE;
    }, (LPARAM)&main);
    return main;
}

// What Total Commander answers to a question put with WM_COPYDATA ("LP": the path of the left
// list, "RP": of the right one). The answer comes as a WM_COPYDATA of its own to the window
// that is named (see HostProc), while the question is still being asked.
std::wstring AskTotalCommander(HWND tc, const char* what) {
    g_answer.clear();
    COPYDATASTRUCT data = {'G' + 256 * 'W', (DWORD)strlen(what), (void*)what};
    SendMessageW(tc, WM_COPYDATA, (WPARAM)G().park, (LPARAM)&data);
    return g_answer;
}

// The name a line of a file list stands for: its first column; or, where the columns are not
// told apart by tabs, as much of the beginning of the line as names something in the folder.
std::wstring NameInLine(const std::wstring& folder, const std::wstring& line) {
    auto there = [&](const std::wstring& name) { return !name.empty() && GetFileAttributesW(Openable(folder + name).c_str()) != INVALID_FILE_ATTRIBUTES; };
    const size_t end = line.find_first_of(L"\t\r\n");
    const std::wstring first = line.substr(0, end);
    const std::wstring second = end == std::wstring::npos ? L"" : line.substr(end + 1, line.find_first_of(L"\t\r\n", end + 1) - end - 1);
    // The extension in a column of its own: the name is both. (A size or a date has a space in it.)
    if (!second.empty() && second.size() <= 16 && second.find_first_of(L" <>") == std::wstring::npos && there(first + L"." + second)) return first + L"." + second;
    if (there(first)) return first;
    if (first.size() > 2 && first.front() == L'[' && first.back() == L']' && there(first.substr(1, first.size() - 2))) return first.substr(1, first.size() - 2);   // a folder
    if (!first.empty() && first.back() == L':' && there(second)) return second;   // "Name:", and the name after it
    for (size_t space = first.rfind(L' '); space != std::wstring::npos && space > 0; space = first.rfind(L' ', space - 1))
        if (there(first.substr(0, space))) return first.substr(0, space);
    return L"";
}

// The selection of the list that the view's Quick View belongs to: what it is like (`state`,
// to tell when it changes: "" if there is nothing to show at once), the lines that are
// selected, and the line the cursor is on (-1: not known).
struct Selected {
    std::wstring state;
    HWND tc = nullptr, list = nullptr;
    int side = 0;
    long long count = 0;
    std::vector<int> lines;
    int caret = -1;
};
int g_debugCaret = -1;   // the line the cursor is on, as the test harness says it (see TcvDebugCaret)
Selected LookAtSelection(HWND host) {
    Selected s;
    s.tc = TotalCommander();
    if (!s.tc || !host) return s;
    const LRESULT quick = SendMessageW(s.tc, WM_USER + 50, 1027, 0);   // 1: Quick View is the left panel, 2: the right one, 3: a window of its own
    const HWND panel = (HWND)SendMessageW(s.tc, WM_USER + 50, 1028, 0);
    if (quick < 1 || quick > 3 || !panel || !(panel == host || IsChild(panel, host))) return s;
    s.side = quick == 1 ? 2 : quick == 2 ? 1 : (int)SendMessageW(s.tc, WM_USER + 50, 1000, 0);   // where the files are: the other list, or the active one
    if (s.side != 1 && s.side != 2) return s;
    s.caret = (int)SendMessageW(s.tc, WM_USER + 50, 1006 + s.side, 0);
    s.count = (long long)SendMessageW(s.tc, WM_USER + 50, 1004 + s.side, 0);
    s.list = (HWND)SendMessageW(s.tc, WM_USER + 50, s.side, 0);
    if (s.count < 2 || !s.list) return s;
    s.lines.resize((size_t)std::min<long long>(s.count, (long long)kMaxPictures));
    const LRESULT got = SendMessageW(s.list, LB_GETSELITEMS, s.lines.size(), (LPARAM)s.lines.data());
    s.lines.resize(got > 0 ? (size_t)got : 0);
    if (s.lines.size() < 2) return s;
    s.state = Format(L"%p %lld:", (void*)s.list, s.count);
    for (int line : s.lines) s.state += Format(L" %d", line);
    return s;
}

// The files of such a selection, if they are to be shown at once: all pictures, or all models,
// each no larger than is read whole. Empty otherwise.
std::vector<std::wstring> SelectedFiles(const Selected& s) {
    std::vector<std::wstring> files;
    if (s.state.empty()) return files;
    const std::wstring folder = AskTotalCommander(s.tc, s.side == 1 ? "LP" : "RP");
    const DWORD attributes = folder.empty() ? INVALID_FILE_ATTRIBUTES : GetFileAttributesW(Openable(folder).c_str());
    if (attributes == INVALID_FILE_ATTRIBUTES || !(attributes & FILE_ATTRIBUTE_DIRECTORY) || folder.back() != L'\\') return files;   // not a folder on a disk: an archive, a server
    bool pictures = false, models = false;
    const ULONGLONG began = GetTickCount64();
    for (int line : s.lines) {
        // Each file is asked after on the disk, on the thread Total Commander works on: where
        // that is slow (a share far away), the selection is left alone rather than waited for.
        if (GetTickCount64() - began > 300) {
            Log(L"the selection is not shown at once: looking at its files takes too long (%d of %d after %llu ms)", (int)files.size(), (int)s.lines.size(), GetTickCount64() - began);
            return {};
        }
        const LRESULT length = SendMessageW(s.list, LB_GETTEXTLEN, line, 0);
        if (length <= 0 || length > 8000) return {};
        std::wstring text((size_t)length + 1, L'\0');
        SendMessageW(s.list, LB_GETTEXT, line, (LPARAM)text.data());
        text.resize(wcslen(text.c_str()));
        const std::wstring path = folder + NameInLine(folder, text);
        WIN32_FILE_ATTRIBUTE_DATA info = {};
        if (path.size() == folder.size() || !GetFileAttributesExW(Openable(path).c_str(), GetFileExInfoStandard, &info) || (info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) ||
            ((ULONGLONG)info.nFileSizeHigh << 32 | info.nFileSizeLow) > G().cfg.maxImageBytes)
            return {};
        const bool picture = IsPicture(path.c_str()), model = !picture && IsModel(path.c_str());
        pictures = pictures || picture;
        models = models || model;
        if ((!picture && !model) || (pictures && models)) return {};
        if (files.size() < (pictures ? kMaxPictures : kMaxModels)) files.push_back(path);
    }
    return files;
}

void SendSelection(View& v) {
    std::wstring files;
    for (const std::wstring& path : v.selection) {
        WIN32_FILE_ATTRIBUTE_DATA info = {};
        GetFileAttributesExW(Openable(path).c_str(), GetFileExInfoStandard, &info);
        files += (files.empty() ? L"" : L",") + Format(L"{\"size\":%llu,\"modified\":%lld,\"path\":", (ULONGLONG)info.nFileSizeHigh << 32 | info.nFileSizeLow, UnixMs(info.ftLastWriteTime)) +
                 Json(path) + L"}";
    }
    PostJson(v, Format(L"{\"type\":\"select\",\"id\":%d,\"total\":%lld,\"fit\":%ls,\"files\":[", v.loadId, v.selected, (v.flags & lcp_fittowindow) ? L"true" : L"false") + files + L"]}");
}

// Hands the page what the view is to show: the selection, or the file under the cursor.
void SendShown(View& v) {
    if (v.selection.empty()) SendLoad(v);
    else SendSelection(v);
}

// Looks at the selection again; true if what the view is to show at once has changed. A change
// counts once it has been seen twice (`now`: at once): while files are being selected one after
// the other, not every step is shown. caret: where the cursor is.
bool FindSelection(View& v, bool now, int* caret = nullptr) {
    if (caret) *caret = g_debugCaret;
    if (v.pinned) return false;
    const Selected s = LookAtSelection(v.host);
    if (caret && s.tc) *caret = s.caret;
    if (s.state == v.chosen) return false;
    if (!now && s.state != v.pending) {
        v.pending = s.state;
        return false;
    }
    v.chosen = s.state;
    v.pending.clear();
    v.caret = s.caret;   // where selecting has left the cursor (see ShowFile)
    std::vector<std::wstring> files = SelectedFiles(s);
    if (files == v.selection) return false;
    v.selection = std::move(files);
    v.selected = s.count;
    return true;
}

// Every quarter of a second, for the views that are on screen.
void UpdateSelections() {
    if (G().hosts.empty()) {
        KillTimer(G().park, kSelectTimer);
        return;
    }
    for (auto& [host, view] : G().hosts) {
        if (!FindSelection(*view, false) || view->file.empty()) continue;
        ++*view->epoch;
        view->loadId = ++G().loadSeq;
        if (view->selection.empty()) Log(L"show #%d %ls (nothing is selected to be shown at once any more)", view->loadId, view->file.c_str());
        else Log(L"show #%d the selection: %d files, the first %ls", view->loadId, (int)view->selection.size(), view->selection.front().c_str());
        SendShown(*view);
    }
}

void ShowFile(View& v, const wchar_t* file, ULONGLONG size, int flags, bool binary, const Stamp& stamp) {
    v.binary = binary;
    v.file = PlainPath(file);
    if (PathIsDirectoryW(file) && v.file.back() != L'\\') v.file += L'\\';   // the page tells a folder by this
    v.size = size;
    v.stamp = IsLogFile(v.file) ? Stamp{} : stamp;
    v.flags = flags;
    G().lastFlags = flags;
    v.crashed = false;
    // Where several pictures or models are selected and shown at once, there are two ways a file
    // comes to be under the cursor. Selecting moves the cursor too (Insert goes down a line, a
    // click with Ctrl goes to the file): Total Commander then asks for the file the cursor has
    // come to, and what is shown is still the selection. Or the cursor is moved by itself, with
    // the selection as it is: then the file it comes to is shown, alone, though the others are
    // still selected; they are shown at once again when the selection changes (see
    // UpdateSelections). The two are told apart by where the cursor is: on the line that the
    // last change of the selection left it on, or on another.
    const bool chosen = !v.selection.empty();
    int caret = -1;
    if (!FindSelection(v, true, &caret) && chosen) {
        if (caret == v.caret) {
            Log(L"under the cursor: %ls (the selection stays on screen)", v.file.c_str());
            return;
        }
        Log(L"the cursor has moved on: %d files are still selected, and not shown at once until that changes", (int)v.selection.size());
        v.selection.clear();
    }
    ++*v.epoch;
    v.loadId = ++G().loadSeq;
    if (v.selection.empty()) Log(L"show #%d %ls (flags %d)", v.loadId, v.file.c_str(), flags);
    else Log(L"show #%d the selection: %d files, the first %ls", v.loadId, (int)v.selection.size(), v.selection.front().c_str());
    if (v.web && v.file.size() > 2 && v.file[1] == L':' && v.drives.find((wchar_t)towupper(v.file[0])) == std::wstring::npos && MapDrive(v, (wchar_t)towupper(v.file[0]))) {
        v.ready = false;   // the page asks for the file again when it is back
        v.web->Reload();
        return;
    }
    if (v.ready && ((flags & lcp_darkmode) != 0) != v.sentDark) SendInit(v);   // dark mode was switched
    SendShown(v);
}

View* FindView(HWND listWin) {
    auto it = G().hosts.find(listWin);
    return it != G().hosts.end() ? it->second.get() : nullptr;
}

// --- thumbnails ------------------------------------------------------------------

// Total Commander's thumbnail view asks the plugin for a small picture of a file
// (ListGetPreviewBitmap), and wants it at once. Pictures of 3D models and Photoshop files are
// drawn by the web app, which takes a moment and answers later. So there is a thread of its
// own with a WebView2 of its own that nobody sees: the caller hands it the request and waits
// for the answer, without anything having to run meanwhile on the thread that asked. The
// viewing part of the plugin (Total Commander's main thread) is not involved.
struct ThumbRequest {
    std::wstring path;
    int width = 0, height = 0, id = 0;
    HANDLE done = nullptr;                 // set when `picture` holds the answer
    HBITMAP picture = nullptr;
    std::atomic<bool> abandoned{false};    // the caller gave up waiting: nobody takes the picture

    ~ThumbRequest() {   // when the last of caller and thread lets go
        if (picture) DeleteObject(picture);
        if (done) CloseHandle(done);
    }
};
using ThumbRequestPtr = std::shared_ptr<ThumbRequest>;

struct Thumbs {
    std::mutex lock;
    std::deque<ThumbRequestPtr> waiting;
    DWORD thread = 0;       // 0: not started
    bool failed = false;    // no WebView2 to be had
};
Thumbs& T() {
    static Thumbs* t = new Thumbs;
    return *t;
}
const UINT WM_THUMB_WAKE = WM_APP + 2;

bool IsModel(const wchar_t* path) {
    return HasExtension(path, {L".blocks", L".stl", L".glb", L".fbx", L".ply", L".3mf", L".3ds", L".obj", L".dae", L".gltf", L".usd", L".usda", L".usdc", L".usdz",
                               L".x3d", L".x", L".wrl", L".step", L".stp"});
}

// Windows' picture for a file of no known kind (a blank sheet of paper), 256 pixels large, as a
// PNG in base64; empty if it cannot be had. The thumbnails of text files are drawn on it, so
// that they look like the files Total Commander shows with their icon.
const std::wstring& BlankIcon() {
    static const std::wstring encoded = [] {
        std::wstring text;
        SHSTOCKICONINFO stock = {sizeof(stock)};
        HICON icon = nullptr;
        if (FAILED(SHGetStockIconInfo(SIID_DOCNOASSOC, SHGSI_ICONLOCATION, &stock)) ||
            FAILED(SHDefExtractIconW(stock.szPath, stock.iIcon, 0, &icon, nullptr, 256)) || !icon)
            return text;
        ComPtr<IWICImagingFactory> wic;
        ComPtr<IWICBitmap> bitmap;
        ComPtr<IWICBitmapEncoder> encoder;
        ComPtr<IWICBitmapFrameEncode> out;
        ComPtr<IStream> stream;
        HGLOBAL memory = nullptr;
        STATSTG stat = {};
        const bool ok = SUCCEEDED(CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&wic))) &&
                        SUCCEEDED(wic->CreateBitmapFromHICON(icon, &bitmap)) && SUCCEEDED(CreateStreamOnHGlobal(nullptr, TRUE, &stream)) &&
                        SUCCEEDED(wic->CreateEncoder(GUID_ContainerFormatPng, nullptr, &encoder)) &&
                        SUCCEEDED(encoder->Initialize(stream.Get(), WICBitmapEncoderNoCache)) && SUCCEEDED(encoder->CreateNewFrame(&out, nullptr)) &&
                        SUCCEEDED(out->Initialize(nullptr)) && SUCCEEDED(out->WriteSource(bitmap.Get(), nullptr)) && SUCCEEDED(out->Commit()) &&
                        SUCCEEDED(encoder->Commit()) && SUCCEEDED(GetHGlobalFromStream(stream.Get(), &memory)) &&
                        SUCCEEDED(stream->Stat(&stat, STATFLAG_NONAME));
        DestroyIcon(icon);
        const BYTE* data = ok ? (const BYTE*)GlobalLock(memory) : nullptr;
        if (!data) return text;
        static const wchar_t digits[] = L"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        const size_t size = (size_t)stat.cbSize.QuadPart;
        for (size_t i = 0; i < size; i += 3) {
            const unsigned triple = data[i] << 16 | (i + 1 < size ? data[i + 1] << 8 : 0) | (i + 2 < size ? data[i + 2] : 0);
            text += digits[triple >> 18];
            text += digits[triple >> 12 & 63];
            text += i + 1 < size ? digits[triple >> 6 & 63] : L'=';
            text += i + 2 < size ? digits[triple & 63] : L'=';
        }
        GlobalUnlock(memory);
        return text;
    }();
    return encoded;
}

std::string Base64Decode(const std::wstring& text, size_t from) {
    std::string bytes;
    unsigned buffer = 0;
    int bits = 0;
    for (size_t i = from; i < text.size(); i++) {
        wchar_t c = text[i];
        int v = c >= L'A' && c <= L'Z' ? c - L'A' : c >= L'a' && c <= L'z' ? c - L'a' + 26 : c >= L'0' && c <= L'9' ? c - L'0' + 52 : c == L'+' ? 62 : c == L'/' ? 63 : -1;
        if (v < 0) continue;
        buffer = buffer << 6 | (unsigned)v;
        if ((bits += 6) >= 8) bytes += (char)(buffer >> (bits -= 8) & 0xFF);
    }
    return bytes;
}

// A PNG file in memory as a bitmap of exactly its size (what Total Commander takes).
HBITMAP BitmapFromPng(const std::string& png) {
    ComPtr<IWICImagingFactory> wic;
    ComPtr<IWICBitmapDecoder> decoder;
    ComPtr<IWICBitmapFrameDecode> frame;
    ComPtr<IWICFormatConverter> converter;
    ComPtr<IStream> stream;
    UINT width = 0, height = 0;
    stream.Attach(SHCreateMemStream((const BYTE*)png.data(), (UINT)png.size()));
    if (!stream || FAILED(CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&wic))) ||
        FAILED(wic->CreateDecoderFromStream(stream.Get(), nullptr, WICDecodeMetadataCacheOnLoad, &decoder)) || FAILED(decoder->GetFrame(0, &frame)) ||
        FAILED(wic->CreateFormatConverter(&converter)) ||
        FAILED(converter->Initialize(frame.Get(), GUID_WICPixelFormat32bppPBGRA, WICBitmapDitherTypeNone, nullptr, 0, WICBitmapPaletteTypeCustom)) ||
        FAILED(converter->GetSize(&width, &height)) || !width || !height || width > 4096 || height > 4096)
        return nullptr;
    BITMAPINFO info = {};
    info.bmiHeader.biSize = sizeof(info.bmiHeader);
    info.bmiHeader.biWidth = (LONG)width;
    info.bmiHeader.biHeight = -(LONG)height;   // top down
    info.bmiHeader.biPlanes = 1;
    info.bmiHeader.biBitCount = 32;
    void* pixels = nullptr;
    HBITMAP bitmap = CreateDIBSection(nullptr, &info, DIB_RGB_COLORS, &pixels, nullptr, 0);
    if (bitmap && FAILED(converter->CopyPixels(nullptr, width * 4, width * height * 4, (BYTE*)pixels))) {
        DeleteObject(bitmap);
        bitmap = nullptr;
    }
    return bitmap;
}

// The thread that draws thumbnails: its own WebView2 with the web app in it, fed one request
// at a time.
DWORD WINAPI ThumbThread(void*) {
    HMODULE pinned;   // this thread never ends: the module must stay
    GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_PIN | GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS, (LPCWSTR)&ThumbThread, &pinned);
    MSG msg;
    PeekMessageW(&msg, nullptr, WM_USER, WM_USER, PM_NOREMOVE);   // makes the thread's message queue
    static View& view = *new View;   // only ever touched on this thread; never destroyed (see Globals)
    static ThumbRequestPtr current;   // the request the page is working on
    static ULONGLONG since = 0;
    static int sequence = 0;
    static int idle = 0;   // seconds with requests waiting and no page to give them to
    static auto fail = [] {
        std::lock_guard<std::mutex> guard(T().lock);
        T().failed = true;
        for (auto& request : T().waiting) SetEvent(request->done);
        T().waiting.clear();
    };
    static auto next = [] {   // hands the page the next request, if it is free
        if (current || !view.ready) return;
        {
            std::lock_guard<std::mutex> guard(T().lock);
            while (!T().waiting.empty() && T().waiting.front()->abandoned) T().waiting.pop_front();
            if (T().waiting.empty()) return;
            current = T().waiting.front();
            T().waiting.pop_front();
        }
        current->id = ++sequence;
        since = GetTickCount64();
        view.file = current->path;   // what may be read from (see Serve)
        // With it: Windows' blank sheet, and how large Total Commander draws an icon in place of a thumbnail (48 pixels, more on a dense screen).
        PostJson(view, Format(L"{\"type\":\"thumbnail\",\"id\":%d,\"width\":%d,\"height\":%d,\"icon\":%d,\"blank\":\"", current->id, current->width, current->height,
                              std::max(48, MulDiv(32, (int)GetDpiForSystem(), 96))) +
                           BlankIcon() + L"\",\"path\":" + Json(current->path) + L"}");
    };
    static auto finish = [](HBITMAP picture) {
        if (!current) return;
        {
            std::lock_guard<std::mutex> guard(T().lock);   // against the caller giving up at this moment
            if (current->abandoned) {
                if (picture) DeleteObject(picture);
            } else {
                current->picture = picture;
            }
        }
        SetEvent(current->done);
        current.reset();
    };

    HWND window = nullptr;
    HMODULE loader = nullptr;
    CreateEnvironmentFn create = nullptr;
    std::wstring userData;
    PWSTR local = nullptr;
    // A profile of its own, next to the one for viewing: WebView2 lets a profile be used from one
    // thread of a process only (creating the control fails with ERROR_INVALID_STATE otherwise).
    if (Environment(L"TCVIEWER_DATA", userData)) {
        // taken from the environment
    } else if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_LocalAppData, 0, nullptr, &local))) {
        userData = std::wstring(local) + L"\\TCViewer\\WebView2";
        CoTaskMemFree(local);
    }
    if (!userData.empty()) userData += L"-thumbnails";
    bool ok = !userData.empty() && SUCCEEDED(CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED)) &&
              (loader = LoadLibraryW((g_dir + L"WebView2Loader.dll").c_str())) != nullptr &&
              (create = (CreateEnvironmentFn)(void*)GetProcAddress(loader, "CreateCoreWebView2EnvironmentWithOptions")) != nullptr &&
              (window = CreateWindowExW(WS_EX_TOOLWINDOW, L"STATIC", L"", WS_POPUP, 0, 0, 480, 480, nullptr, nullptr, g_inst, nullptr)) != nullptr;
    if (ok) {
        auto controllerMade = [](HRESULT hr, ICoreWebView2Controller* controller) -> HRESULT {
            if (FAILED(hr) || !controller || FAILED(controller->get_CoreWebView2(&view.web))) return Log(L"thumbnails: no WebView2 control (0x%08X)", (unsigned)hr), fail(), S_OK;
            view.ctrl = controller;
            EventRegistrationToken token;
            ComPtr<ICoreWebView2Settings> settings;
            if (SUCCEEDED(view.web->get_Settings(&settings))) {
                settings->put_AreDevToolsEnabled(FALSE);
                settings->put_AreHostObjectsAllowed(FALSE);
                settings->put_AreDefaultContextMenusEnabled(FALSE);
            }
            view.web->AddWebResourceRequestedFilter((std::wstring(kOrigin) + L"*").c_str(), COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL);
            view.web->add_WebResourceRequested(
                MakeCallback<ICoreWebView2WebResourceRequestedEventHandler>(
                    [](ICoreWebView2*, ICoreWebView2WebResourceRequestedEventArgs* args) -> HRESULT {
                        Serve(view, args, true);
                        return S_OK;
                    }).Get(), &token);
            view.web->add_WebMessageReceived(
                MakeCallback<ICoreWebView2WebMessageReceivedEventHandler>(
                    [](ICoreWebView2*, ICoreWebView2WebMessageReceivedEventArgs* args) -> HRESULT {
                        LPWSTR raw = nullptr;
                        if (FAILED(args->TryGetWebMessageAsString(&raw)) || !raw) return S_OK;
                        std::wstring message = raw;
                        CoTaskMemFree(raw);
                        if (message == L"ready") {
                            view.ready = true;
                            next();
                        } else if (message.compare(0, 6, L"thumb:") == 0) {   // thumb:<id>:data:image/png;base64,<data>, or nothing after the id
                            size_t colon = message.find(L':', 6), comma = message.find(L',', 6);
                            if (current && colon != std::wstring::npos && _wtoi(message.c_str() + 6) == current->id) {
                                finish(comma != std::wstring::npos ? BitmapFromPng(Base64Decode(message, comma + 1)) : nullptr);
                                next();
                            }
                        } else if (message.compare(0, 4, L"log:") == 0) {
                            Log(L"thumbnails: %ls", message.c_str() + 4);
                        }
                        return S_OK;
                    }).Get(), &token);
            view.web->add_NewWindowRequested(
                MakeCallback<ICoreWebView2NewWindowRequestedEventHandler>(
                    [](ICoreWebView2*, ICoreWebView2NewWindowRequestedEventArgs* args) -> HRESULT {
                        args->put_Handled(TRUE);
                        return S_OK;
                    }).Get(), &token);
            view.web->add_ProcessFailed(
                MakeCallback<ICoreWebView2ProcessFailedEventHandler>(
                    [](ICoreWebView2*, ICoreWebView2ProcessFailedEventArgs* args) -> HRESULT {
                        COREWEBVIEW2_PROCESS_FAILED_KIND kind = COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED;
                        args->get_ProcessFailedKind(&kind);
                        if (kind == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED) {   // nothing left to reload: no more thumbnails
                            view.ready = false;
                            finish(nullptr);
                            return fail(), S_OK;
                        }
                        if (kind != COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED) return S_OK;
                        view.ready = false;   // the page died on a file: answer "no picture", and start it again
                        finish(nullptr);
                        if (view.web) view.web->Reload();
                        return S_OK;
                    }).Get(), &token);
            RECT bounds = {0, 0, 480, 480};
            view.ctrl->put_Bounds(bounds);
            view.ctrl->put_IsVisible(TRUE);   // in a window that is never shown; a hidden page would be slowed down
            view.web->Navigate(kAppUrl);
            return S_OK;
        };
        auto environmentMade = [window, controllerMade](HRESULT hr, ICoreWebView2Environment* environment) -> HRESULT {
            if (FAILED(hr) || !environment) return Log(L"thumbnails: no WebView2 environment (0x%08X)", (unsigned)hr), fail(), S_OK;
            view.env = environment;
            if (FAILED(environment->CreateCoreWebView2Controller(window, MakeCallback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>(controllerMade).Get()))) fail();
            return S_OK;
        };
        ok = SUCCEEDED(create(nullptr, userData.c_str(), nullptr, MakeCallback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler>(environmentMade).Get()));
    }
    if (!ok) {
        Log(L"thumbnails: cannot start (profile %d, loader %d, entry %d, window %d, error %lu)", !userData.empty(), loader != nullptr, create != nullptr, window != nullptr, GetLastError());
        fail();
    }

    SetTimer(nullptr, 0, 1000, nullptr);   // to notice a request the page does not answer
    while (GetMessageW(&msg, nullptr, 0, 0) > 0) {
        if (msg.hwnd == nullptr && msg.message == WM_THUMB_WAKE) {
            next();
        } else if (msg.hwnd == nullptr && msg.message == WM_TIMER) {
            if (!view.ready && !current) {   // the page is not there (yet, or any more): do not let requests wait for ever
                bool stuck;
                {
                    std::lock_guard<std::mutex> guard(T().lock);
                    while (!T().waiting.empty() && T().waiting.front()->abandoned) T().waiting.pop_front();
                    stuck = ++idle > 20 && !T().waiting.empty();   // seconds without a page, whoever waited meanwhile
                }
                if (stuck) {
                    Log(L"thumbnails: the page does not start");
                    fail();
                }
            } else {
                idle = 0;
            }
            if (current && GetTickCount64() - since > 7000) {
                Log(L"thumbnails: no answer for %ls", current->path.c_str());
                finish(nullptr);
                view.ready = false;   // it may still be busy with that file: start it afresh, and go on when it is back
                if (view.web) view.web->Reload();
            }
        } else {
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    }
    return 0;
}

// The thumbnail of a file, or null if the plugin has none to offer (then Total Commander
// shows what it has itself: Windows' thumbnail, or the icon). Called on any thread.
// Whether a file is text the plugin shows as such (code, Markdown, a table, ...): it gets a
// sheet of paper with the sign of its kind as thumbnail. Not what Windows or the page has a
// picture of its own for.
bool IsPlainText(const wchar_t* path) {
    if (HasExtension(path, {L".rtf", L".pdf", L".url", L".lnk"})) return false;
    HANDLE h = CreateFileW(path, GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (h == INVALID_HANDLE_VALUE) return false;
    BYTE head[4096];
    DWORD n = 0;
    const bool ok = ReadFile(h, head, sizeof(head), &n, nullptr);
    CloseHandle(h);
    if (!ok) return false;
    const bool utf16 = n >= 2 && ((head[0] == 0xFF && head[1] == 0xFE) || (head[0] == 0xFE && head[1] == 0xFF));
    const bool pdf = n >= 5 && !memcmp(head, "%PDF-", 5);
    return utf16 || (!pdf && !memchr(head, 0, n));
}

// How large Total Commander draws an icon in place of a thumbnail: 48 pixels, more on a dense screen.
int ThumbIconSize() { return std::max(48, MulDiv(32, (int)GetDpiForSystem(), 96)); }

// What Windows has for a file: its thumbnail (a frame of a video, the cover of a song, the
// first page of a PDF) no larger than asked for, or its icon. Null if there is none.
HBITMAP ShellPicture(const wchar_t* file, int width, int height, bool icon) {
    ComPtr<IShellItemImageFactory> factory;
    HBITMAP picture = nullptr;
    if (FAILED(SHCreateItemFromParsingName(file, nullptr, IID_PPV_ARGS(&factory)))) return nullptr;
    return SUCCEEDED(factory->GetImage({width, height}, icon ? SIIGBF_ICONONLY : SIIGBF_THUMBNAILONLY | SIIGBF_RESIZETOFIT, &picture)) ? picture : nullptr;
}

// A file's icon as a thumbnail: in the middle of a clear picture of the thumbnail's size, as
// large as Total Commander draws icons there.
HBITMAP IconThumbnail(const wchar_t* file, int width, int height) {
    const int side = std::min({ThumbIconSize(), width, height});
    HBITMAP icon = ShellPicture(file, side, side, true);
    if (!icon) return nullptr;
    BITMAPINFO info = {};
    info.bmiHeader.biSize = sizeof(info.bmiHeader);
    info.bmiHeader.biWidth = side;
    info.bmiHeader.biHeight = -side;   // top down
    info.bmiHeader.biPlanes = 1;
    info.bmiHeader.biBitCount = 32;
    std::vector<DWORD> pixels((size_t)side * side);
    HDC dc = GetDC(nullptr);
    const bool read = GetDIBits(dc, icon, 0, side, pixels.data(), &info, DIB_RGB_COLORS) == side;
    ReleaseDC(nullptr, dc);
    DeleteObject(icon);
    if (!read) return nullptr;
    info.bmiHeader.biWidth = width;
    info.bmiHeader.biHeight = -height;
    void* target = nullptr;
    HBITMAP picture = CreateDIBSection(nullptr, &info, DIB_RGB_COLORS, &target, nullptr, 0);
    if (!picture) return nullptr;
    memset(target, 0, (size_t)width * height * 4);
    const int left = (width - side) / 2, top = (height - side) / 2;
    for (int row = 0; row < side; row++) memcpy((DWORD*)target + (size_t)(top + row) * width + left, pixels.data() + (size_t)row * side, (size_t)side * 4);
    return picture;
}

// A picture file as a thumbnail: all of it, no larger than asked for and never enlarged. Total
// Commander's own thumbnails of pictures leave out rows and columns to make them smaller, and
// with them whatever is one pixel wide, such as a border; here every pixel counts for its part.
// A photo is turned the way the file says it was taken. Null if Windows cannot read the file
// (then Total Commander draws it as before).
HBITMAP ImageThumbnail(const wchar_t* file, int width, int height) {
    const HRESULT com = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);   // whoever asks for thumbnails may not have done so
    HBITMAP bitmap = nullptr;
    {
        ComPtr<IWICImagingFactory> wic;
        ComPtr<IWICBitmapFrameDecode> frame;
        ComPtr<IWICMetadataQueryReader> facts;
        ComPtr<IWICFormatConverter> converter;
        ComPtr<IWICBitmapScaler> scaler;
        ComPtr<IWICBitmapFlipRotator> turner;
        ComPtr<IWICBitmapSource> source;
        WICPixelFormatGUID format = {};
        UINT w = 0, h = 0;
        if (OpenImage(file, wic, frame) && SUCCEEDED(frame->GetSize(&w, &h)) && w && h && w <= 65535 && h <= 65535 && SUCCEEDED(frame->GetPixelFormat(&format))) {
            // How a photo is to be turned (Exif orientation, 1 to 8): a JPEG says so, and a TIFF.
            WICBitmapTransformOptions turn = WICBitmapTransformRotate0;
            if (SUCCEEDED(frame->GetMetadataQueryReader(&facts))) {
                PROPVARIANT value;
                PropVariantInit(&value);
                if (SUCCEEDED(facts->GetMetadataByName(L"/app1/ifd/{ushort=274}", &value)) ||
                    (HasExtension(file, {L".tif", L".tiff"}) && SUCCEEDED(facts->GetMetadataByName(L"/ifd/{ushort=274}", &value)))) {
                    static const WICBitmapTransformOptions turns[] = {
                        WICBitmapTransformRotate0, WICBitmapTransformRotate0, WICBitmapTransformFlipHorizontal, WICBitmapTransformRotate180, WICBitmapTransformFlipVertical,
                        (WICBitmapTransformOptions)(WICBitmapTransformRotate270 | WICBitmapTransformFlipHorizontal), WICBitmapTransformRotate90,
                        (WICBitmapTransformOptions)(WICBitmapTransformRotate90 | WICBitmapTransformFlipHorizontal), WICBitmapTransformRotate270};
                    if (value.vt == VT_UI2 && value.uiVal <= 8) turn = turns[value.uiVal];
                }
                PropVariantClear(&value);
            }
            const bool sideways = (turn & 3) == WICBitmapTransformRotate90 || (turn & 3) == WICBitmapTransformRotate270;
            const UINT shownW = sideways ? h : w, shownH = sideways ? w : h;
            const double scale = std::min(1.0, std::min((double)width / shownW, (double)height / shownH));
            const UINT smallW = std::max(1u, (UINT)(shownW * scale + 0.5)), smallH = std::max(1u, (UINT)(shownH * scale + 0.5));
            // Made smaller, then turned, then brought to the form of the bitmap (colour with its
            // transparency worked in). Only a plain photo is made smaller first, which its codec
            // does while reading; anything else must have its transparency worked in before, or
            // what is see-through would colour its neighbours, and a picture of few colours must
            // become one of all colours, or it could not be averaged at all.
            const bool plain = format == GUID_WICPixelFormat24bppBGR || format == GUID_WICPixelFormat8bppGray;
            bool ok = true;
            source = frame;
            auto convert = [&] {
                converter.Reset();
                ok = ok && SUCCEEDED(wic->CreateFormatConverter(&converter)) &&
                     SUCCEEDED(converter->Initialize(source.Get(), GUID_WICPixelFormat32bppPBGRA, WICBitmapDitherTypeNone, nullptr, 0, WICBitmapPaletteTypeCustom));
                if (ok) source = converter;
            };
            if (!plain) convert();
            if (ok && scale < 1) {
                ok = SUCCEEDED(wic->CreateBitmapScaler(&scaler)) &&
                     SUCCEEDED(scaler->Initialize(source.Get(), sideways ? smallH : smallW, sideways ? smallW : smallH, WICBitmapInterpolationModeFant));
                if (ok) source = scaler;
            }
            if (ok && turn != WICBitmapTransformRotate0) {
                ok = SUCCEEDED(wic->CreateBitmapFlipRotator(&turner)) && SUCCEEDED(turner->Initialize(source.Get(), turn));
                if (ok) source = turner;
            }
            if (plain) convert();
            BITMAPINFO info = {};
            info.bmiHeader.biSize = sizeof(info.bmiHeader);
            info.bmiHeader.biWidth = (LONG)smallW;
            info.bmiHeader.biHeight = -(LONG)smallH;   // top down
            info.bmiHeader.biPlanes = 1;
            info.bmiHeader.biBitCount = 32;
            void* pixels = nullptr;
            if (ok) bitmap = CreateDIBSection(nullptr, &info, DIB_RGB_COLORS, &pixels, nullptr, 0);
            if (bitmap && FAILED(source->CopyPixels(nullptr, smallW * 4, smallW * smallH * 4, (BYTE*)pixels))) {
                DeleteObject(bitmap);
                bitmap = nullptr;
            }
        }
    }
    if (SUCCEEDED(com)) CoUninitialize();
    return bitmap;
}

// The thumbnail of a file. Every kind is to look like a file of its kind, not like the program
// that happens to open it: a picture of what is in it where there is one (a model, an image, a
// frame of a video), else a sheet of paper with the sign of the kind on it.
HBITMAP PreviewBitmap(const wchar_t* file, int width, int height) {
    WIN32_FILE_ATTRIBUTE_DATA info;
    if (!file || width < 8 || height < 8) return nullptr;
    if (!GetFileAttributesExW(file, GetFileExInfoStandard, &info) || (info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY)) return nullptr;
    const bool drawn = IsModel(file) || HasExtension(file, {L".psd", L".psb"});   // the page draws what is in it
    if (drawn && ((ULONGLONG)info.nFileSizeHigh << 32 | info.nFileSizeLow) > (64ull << 20)) return nullptr;   // would take too long
    if (!drawn) {
        if (IsProgram(file)) return nullptr;   // its own icon
        // Word and PowerPoint files: Windows' thumbnail of them is a blank page; their icon says more.
        if (HasExtension(file, {L".docx", L".docm", L".doc", L".pptx", L".pptm", L".ppt", L".odp"})) return IconThumbnail(file, width, height);
        // What Windows may have a picture of: that one, else the sheet with the sign.
        // Archives, disc images and the other Office files keep the icon Total Commander shows, whatever is in them.
        if (IsZipArchive(file) || HasExtension(file, {L".7z", L".rar", L".tar", L".gz", L".tgz", L".bz2", L".tbz2", L".xz", L".txz", L".zst", L".cab", L".iso", L".img",
                                                      L".xlsx", L".xlsm", L".xls", L".ods", L".odt", L".rtf"}))
            return nullptr;
        // Pictures that Windows reads: all of them, with nothing left out (see ImageThumbnail).
        if (HasExtension(file, {L".png", L".apng", L".jpg", L".jpeg", L".jfif", L".gif", L".bmp", L".webp", L".avif", L".tif", L".tiff", L".heic", L".heif", L".jxr", L".wdp"})) {
            const ULONGLONG asked = GetTickCount64();
            HBITMAP picture = ((ULONGLONG)info.nFileSizeHigh << 32 | info.nFileSizeLow) <= G().cfg.maxImageBytes ? ImageThumbnail(file, std::min(width, 1024), std::min(height, 1024)) : nullptr;
            Log(L"thumbnail of %ls, %dx%d: %ls after %llu ms (the picture itself)", file, width, height, picture ? L"drawn" : L"none", GetTickCount64() - asked);
            return picture;
        }
        const bool pictured = IsMedia(file) || IsOtherVideo(file) || HasExtension(file, {L".pdf", L".wma", L".mid", L".midi"});
        if (pictured) {
            if (HBITMAP picture = ShellPicture(file, std::min(width, 1024), std::min(height, 1024), false)) return picture;
        } else if (!HasExtension(file, {L".blend", L".abc", L".xcf", L".kra", L".ora", L".ai", L".fig", L".sketch", L".tga", L".dds", L".icns", L".cur", L".iges", L".igs"}) &&
                   !IsPlainText(file)) {   // (those: no picture to be had, but an icon of their kind)
            return nullptr;   // an image (Total Commander draws it), or a kind there is no sign for
        }
    }
    auto request = std::make_shared<ThumbRequest>();
    request->path = PlainPath(file);
    request->width = std::min(width, 1024);
    request->height = std::min(height, 1024);
    request->done = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    if (!request->done) return nullptr;
    {
        std::lock_guard<std::mutex> guard(T().lock);
        if (!T().thread && !T().failed) {
            HANDLE thread = CreateThread(nullptr, 0, ThumbThread, nullptr, 0, &T().thread);
            if (thread) CloseHandle(thread);
            else T().failed = true;
        }
        if (T().failed) {
            return nullptr;
        }
        T().waiting.push_back(request);
    }
    for (int tries = 0; tries < 50 && !PostThreadMessageW(T().thread, WM_THUMB_WAKE, 0, 0); tries++) Sleep(10);   // until the thread has its queue
    // The first picture includes starting the WebView2; a later one that takes this long is given up.
    const ULONGLONG asked = GetTickCount64();
    const bool answered = WaitForSingleObject(request->done, 9000) == WAIT_OBJECT_0;
    HBITMAP picture = nullptr;
    {
        std::lock_guard<std::mutex> guard(T().lock);
        if (answered) std::swap(picture, request->picture);   // now the caller's
        else request->abandoned = true;
    }
    Log(L"thumbnail of %ls, %dx%d: %ls after %llu ms (thread %lu)", file, width, height, !answered ? L"given up" : picture ? L"drawn" : L"none",
        GetTickCount64() - asked, GetCurrentThreadId());
    return picture;
}

}  // namespace

// --- Total Commander lister plugin interface ---------------------------------

EXPORT HWND __stdcall ListLoadW(HWND parent, WCHAR* file, int flags) {
    ULONGLONG size = 0;
    if (!Init()) return nullptr;
    // WebView2 could not be started a moment ago (a profile in use by an elevated Total Commander,
    // say): leave the files to Total Commander for half a minute rather than claim each one and
    // show an error in its place. Then try again.
    if (G().failedAt && GetTickCount64() - G().failedAt < 30000) return nullptr;
    std::wstring path = RequestedPath(file);
    bool binary = false;
    Stamp stamp;
    if (!Acceptable(path.c_str(), &size, &binary, &stamp)) {
        Log(L"declined %ls", file);
        return nullptr;
    }
    RECT rc;
    GetClientRect(parent, &rc);
    HWND hwnd = CreateWindowExW(0, kHostClass, L"", WS_CHILD | WS_VISIBLE | WS_CLIPCHILDREN, 0, 0, rc.right, rc.bottom,
                                parent, nullptr, g_inst, nullptr);
    if (!hwnd) return nullptr;

    ViewPtr v;
    if (!G().spares.empty()) {   // the one parked last: it has the most in its caches
        v = G().spares.back();
        G().spares.pop_back();
    }
    bool reused = v != nullptr;
    if (!v) v = std::make_shared<View>();
    G().hosts[hwnd] = v;
    Attach(v, hwnd);
    ShowFile(*v, path.c_str(), size, flags, binary, stamp);
    if (!reused) CreateWebView(v);
    SetTimer(G().park, kWarmTimer, 1000, nullptr);   // have another view ready for the next window
    SetTimer(G().park, kSelectTimer, 250, nullptr);
    return hwnd;
}

EXPORT HWND __stdcall ListLoad(HWND parent, char* file, int flags) {
    return ListLoadW(parent, Wide(file, CP_ACP).data(), flags);
}

EXPORT int __stdcall ListLoadNextW(HWND, HWND listWin, WCHAR* file, int flags) {
    View* v = FindView(listWin);
    ULONGLONG size = 0;
    if (!v || !v->error.empty()) return LISTPLUGIN_ERROR;   // without a WebView2 there is nothing to show the next file in
    std::wstring path = RequestedPath(file);
    bool binary = false;
    Stamp stamp;
    if (!Acceptable(path.c_str(), &size, &binary, &stamp)) {
        Log(L"declined %ls", file);
        return LISTPLUGIN_ERROR;
    }
    ShowFile(*v, path.c_str(), size, flags, binary, stamp);
    return LISTPLUGIN_OK;
}

EXPORT int __stdcall ListLoadNext(HWND parent, HWND listWin, char* file, int flags) {
    return ListLoadNextW(parent, listWin, Wide(file, CP_ACP).data(), flags);
}

EXPORT void __stdcall ListCloseWindow(HWND listWin) {
    // Quick View closes the window also for a single file that Total Commander shows itself
    // (one the plugin declines), and opens another for the file after it. The panel is still
    // there then, which Total Commander says while it closes the window (when Quick View itself
    // is closed, it says by then that there is none). The view is told, so that what stays from
    // file to file (the place in a picture, the camera on a model) stays over such a file as well.
    if (View* v = FindView(listWin)) {
        const HWND tc = TotalCommander();
        const HWND panel = tc && SendMessageW(tc, WM_USER + 50, 1027, 0) > 0 ? (HWND)SendMessageW(tc, WM_USER + 50, 1028, 0) : nullptr;
        v->resting = panel && (panel == GetParent(listWin) || IsChild(panel, listWin));
        if (v->resting) Log(L"the view rests while Total Commander shows a file itself");
    }
    DestroyWindow(listWin);   // HostProc parks or closes the view on WM_DESTROY
}

// For the thumbnail view: a picture of the file, or null for "use your own".
EXPORT HBITMAP __stdcall ListGetPreviewBitmapW(WCHAR* file, int width, int height, char*, int) {
    return PreviewBitmap(file, width, height);
}

EXPORT HBITMAP __stdcall ListGetPreviewBitmap(char* file, int width, int height, char* content, int length) {
    return ListGetPreviewBitmapW(Wide(file, CP_ACP).data(), width, height, content, length);
}

EXPORT void __stdcall ListGetDetectString(char* detectString, int maxlen) {
    // Total Commander is to ask this plugin for every file and folder: what it cannot show it
    // declines (see Acceptable), which costs one look at the start of the file. A list of
    // extensions, as it used to be, no longer fits into the 2 KB a detect string may have.
    // MULTIMEDIA: also ask before Total Commander's own media handling (pictures, sound, video,
    // and .ts / .mts, which are TypeScript here).
    lstrcpynA(detectString, "MULTIMEDIA", maxlen);
}

EXPORT int __stdcall ListSearchTextW(HWND listWin, WCHAR* text, int params) {
    View* v = FindView(listWin);
    if (!v) return LISTPLUGIN_ERROR;
    auto flag = [&](int f) { return (params & f) ? L"true" : L"false"; };
    // The page reports "not found" itself, so the search always counts as handled.
    PostJson(*v, L"{\"type\":\"search\",\"text\":" + Json(text) +
                     Format(L",\"first\":%ls,\"matchCase\":%ls,\"wholeWords\":%ls,\"backwards\":%ls}",
                            flag(lcs_findfirst), flag(lcs_matchcase), flag(lcs_wholewords), flag(lcs_backwards)));
    return LISTPLUGIN_OK;
}

EXPORT int __stdcall ListSearchText(HWND listWin, char* text, int params) {
    return ListSearchTextW(listWin, Wide(text, CP_ACP).data(), params);
}

EXPORT int __stdcall ListSendCommand(HWND listWin, int command, int parameter) {
    View* v = FindView(listWin);
    if (!v) return LISTPLUGIN_ERROR;
    switch (command) {
    case lc_copy:
        PostJson(*v, L"{\"type\":\"copy\"}");
        break;
    case lc_selectall:
        PostJson(*v, L"{\"type\":\"selectAll\"}");
        break;
    case lc_setpercent:
        PostJson(*v, Format(L"{\"type\":\"percent\",\"value\":%d}", parameter));
        break;
    case lc_newparams:
        v->flags = parameter;
        if (v->ready && ((parameter & lcp_darkmode) != 0) != v->sentDark) SendInit(*v);
        PostJson(*v, Format(L"{\"type\":\"params\",\"wrap\":%ls,\"fit\":%ls}", (parameter & lcp_wraptext) ? L"true" : L"false",
                            (parameter & lcp_fittowindow) ? L"true" : L"false"));
        break;
    default:
        return LISTPLUGIN_ERROR;
    }
    return LISTPLUGIN_OK;
}

EXPORT void __stdcall ListSetDefaultParams(ListDefaultParamStruct*) {}

// Not part of the lister interface: lets the test harness run script in the page.
EXPORT int __stdcall TcvDebugEval(HWND listWin, const wchar_t* script, void(__stdcall* done)(const wchar_t* json)) {
    View* v = FindView(listWin);
    if (!v || !v->web) return LISTPLUGIN_ERROR;
    if (!wcsncmp(script, L"cdp:", 4)) {   // a DevTools protocol method, e.g. cdp:Page.crash to test crash recovery; "cdp:Method {parameters}"
        std::wstring method = script + 4, parameters = L"{}";
        if (size_t space = method.find(L' '); space != std::wstring::npos) parameters = method.substr(space + 1), method.resize(space);
        return SUCCEEDED(v->web->CallDevToolsProtocolMethod(method.c_str(), parameters.c_str(), nullptr)) ? LISTPLUGIN_OK : LISTPLUGIN_ERROR;
    }
    HRESULT hr = v->web->ExecuteScript(
        script, MakeCallback<ICoreWebView2ExecuteScriptCompletedHandler>([done](HRESULT hr, LPCWSTR json) -> HRESULT {
                    done(SUCCEEDED(hr) ? json : nullptr);
                    return S_OK;
                }).Get());
    return SUCCEEDED(hr) ? LISTPLUGIN_OK : LISTPLUGIN_ERROR;
}

// Not part of the lister interface: lets the test harness say which files are selected (their
// paths with "|" between them; none: what Total Commander says counts again).
EXPORT int __stdcall TcvDebugSelect(HWND listWin, const wchar_t* paths) {
    View* v = FindView(listWin);
    if (!v) return LISTPLUGIN_ERROR;
    v->selection.clear();
    for (const wchar_t* at = paths; at && *at;) {
        const wchar_t* bar = wcschr(at, L'|');
        v->selection.emplace_back(at, bar ? (size_t)(bar - at) : wcslen(at));
        at = bar ? bar + 1 : nullptr;
    }
    v->pinned = !v->selection.empty();
    v->selected = (long long)v->selection.size();
    v->chosen.clear();
    v->pending.clear();
    v->caret = g_debugCaret;   // (selecting has left the cursor where it is said to be)
    ++*v->epoch;
    v->loadId = ++G().loadSeq;
    SendShown(*v);
    return LISTPLUGIN_OK;
}

// Not part of the lister interface either: lets the test harness say which line of the file
// list the cursor is on (Total Commander is asked where there is one).
EXPORT void __stdcall TcvDebugCaret(int line) {
    g_debugCaret = line;
}

extern "C" BOOL WINAPI DllMain(HINSTANCE inst, DWORD reason, LPVOID) {
    if (reason == DLL_PROCESS_ATTACH) {
        g_inst = inst;
        wchar_t path[MAX_PATH];
        GetModuleFileNameW(inst, path, ARRAYSIZE(path));
        *PathFindFileNameW(path) = 0;
        g_dir = path;
        DisableThreadLibraryCalls(inst);
    }
    return TRUE;
}
