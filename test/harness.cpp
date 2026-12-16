// Test harness: a minimal stand-in for Total Commander's Lister. It loads the
// plugin into its own window and runs the actions given on the command line.
//
//   harness <plugin.wlx64> <action>...
//
//   load:<file>          ListLoadW (new plugin window)
//   next:<file>          ListLoadNextW (same plugin window)
//   close                ListCloseWindow
//   view:<file>          close, ListLoadW, wait until shown; prints DECLINED or SHOWN <pane | language | encoding | info>
//   flags:<n>            ShowFlags for the following loads (default: dark mode)
//   wait:<ms>
//   until:<js>           poll the page until the expression is true (15 s timeout)
//   eval:<js>            run script in the page, print the result
//   shot:<file.png>      screenshot of the window
//   cmd:<n>,<param>      ListSendCommand
//   search:<flags>,<text> ListSearchTextW
//   size:<w>,<h>         resize the window
//   activate             bring the window to the front and focus the plugin
//   focusother           give the focus to another control of the window
//   focus                print the class of the focused window
//   cdp:<method>         DevTools protocol method, e.g. Page.crash
//   detect               print the detect string
//   select:<file>|<file>...   say that these files are selected (none: that nothing is)
//   caret:<line>              say which line of the file list the cursor is on (selecting leaves it where it is said to be;
//                             a file that is asked for with the cursor on another line was come to by moving the cursor)
//   thumb:<file>,<w>,<h>      the thumbnail of a file (ListGetPreviewBitmapW): its size, the colours at its edges, and what of it is drawn on
#include <windows.h>
#include <gdiplus.h>

#include <algorithm>
#include <cstdio>
#include <string>
#include <vector>

typedef HWND(__stdcall* ListLoadWFn)(HWND, WCHAR*, int);
typedef int(__stdcall* ListLoadNextWFn)(HWND, HWND, WCHAR*, int);
typedef void(__stdcall* ListCloseWindowFn)(HWND);
typedef int(__stdcall* ListSendCommandFn)(HWND, int, int);
typedef int(__stdcall* ListSearchTextWFn)(HWND, WCHAR*, int);
typedef void(__stdcall* ListGetDetectStringFn)(char*, int);
typedef int(__stdcall* TcvDebugEvalFn)(HWND, const wchar_t*, void(__stdcall*)(const wchar_t*));
typedef int(__stdcall* TcvDebugSelectFn)(HWND, const wchar_t*);
typedef void(__stdcall* TcvDebugCaretFn)(int);
typedef HBITMAP(__stdcall* ListGetPreviewBitmapWFn)(WCHAR*, int, int, char*, int);

static HMODULE g_plugin;
static HWND g_frame, g_list, g_other;
static WNDPROC g_listProc;
static std::vector<std::wstring> g_actions;
static size_t g_next;
static ULONGLONG g_untilStart;
static std::wstring g_untilExpr;
static bool g_summarize;   // "view": once the file is shown, report what the page shows
static int g_flags = 128 | 256;   // lcp_darkmode | lcp_darkmodenative, as a dark Total Commander passes
static const wchar_t kSummary[] = L"[tcv.state.pane, document.getElementById('st-lang').textContent, tcv.state.encoding, "
                                  L"document.getElementById('st-info').textContent].join(' | ')";
static const UINT WM_STEP = WM_APP + 1;
static const UINT_PTR kWaitTimer = 1, kPollTimer = 2;

template <class F>
static F Fn(const char* name) {
    return (F)(void*)GetProcAddress(g_plugin, name);
}

static void Print(const std::wstring& s) {
    int n = WideCharToMultiByte(CP_UTF8, 0, s.data(), (int)s.size(), nullptr, 0, nullptr, nullptr);
    std::string out(n, '\0');
    WideCharToMultiByte(CP_UTF8, 0, s.data(), (int)s.size(), out.data(), n, nullptr, nullptr);
    fwrite(out.data(), 1, out.size(), stdout);
    fputc('\n', stdout);
    fflush(stdout);
}

static void Step() { PostMessageW(g_frame, WM_STEP, 0, 0); }

static void Screenshot(const std::wstring& file) {
    RECT rc;
    GetClientRect(g_frame, &rc);
    HDC screen = GetDC(nullptr);
    HDC mem = CreateCompatibleDC(screen);
    HBITMAP bmp = CreateCompatibleBitmap(screen, rc.right, rc.bottom);
    HGDIOBJ old = SelectObject(mem, bmp);
    PrintWindow(g_frame, mem, 1 | 2 /* PW_CLIENTONLY | PW_RENDERFULLCONTENT */);
    SelectObject(mem, old);
    const CLSID png = {0x557CF406, 0x1A04, 0x11D3, {0x9A, 0x73, 0x00, 0x00, 0xF8, 0x1E, 0xF3, 0x2E}};
    Gdiplus::Bitmap image(bmp, nullptr);
    Print(image.Save(file.c_str(), &png, nullptr) == Gdiplus::Ok ? L"shot " + file : L"shot FAILED " + file);
    DeleteObject(bmp);
    DeleteDC(mem);
    ReleaseDC(nullptr, screen);
}

// Like Total Commander, the harness subclasses the plugin window; here to report the keys it is sent.
static LRESULT CALLBACK ListProc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
    if (msg == WM_KEYDOWN) Print(L"  [plugin window] WM_KEYDOWN vk=" + std::to_wstring(wp));
    if (msg == WM_CHAR) Print(L"  [plugin window] WM_CHAR '" + std::wstring(1, (wchar_t)wp) + L"'");
    return CallWindowProcW(g_listProc, hwnd, msg, wp, lp);
}

static void __stdcall EvalDone(const wchar_t* json) {
    Print(std::wstring(L"  = ") + (json ? json : L"<failed>"));
    Step();
}

static void __stdcall SummaryDone(const wchar_t* json) {
    Print(std::wstring(L"  SHOWN ") + (json ? json : L"?"));
    Step();
}

static void __stdcall PollDone(const wchar_t* json) {
    ULONGLONG ms = GetTickCount64() - g_untilStart;
    if (json && !wcscmp(json, L"true")) {
        if (g_summarize) {
            g_summarize = false;
            if (Fn<TcvDebugEvalFn>("TcvDebugEval")(g_list, kSummary, SummaryDone) != 0) SummaryDone(nullptr);
            return;
        }
        Print(L"  ok after " + std::to_wstring(ms) + L" ms");
        Step();
    } else if (ms > 15000) {
        g_summarize = false;
        Print(L"  TIMEOUT");
        Step();
    } else {
        SetTimer(g_frame, kPollTimer, 25, nullptr);
    }
}

static void Poll() {
    auto eval = Fn<TcvDebugEvalFn>("TcvDebugEval");
    if (!g_list || eval(g_list, g_untilExpr.c_str(), PollDone) != 0) PollDone(nullptr);
}

// A plugin window was created: subclass it and make it fill the frame, as Lister does.
static void Opened() {
    g_listProc = (WNDPROC)SetWindowLongPtrW(g_list, GWLP_WNDPROC, (LONG_PTR)ListProc);
    RECT rc;
    GetClientRect(g_frame, &rc);
    MoveWindow(g_list, 0, 0, rc.right, rc.bottom, TRUE);
}

static void Run(const std::wstring& action) {
    size_t colon = action.find(L':');
    std::wstring name = action.substr(0, colon), arg = colon == std::wstring::npos ? L"" : action.substr(colon + 1);
    Print(L"> " + action);
    if (name == L"view") {
        if (g_list) Fn<ListCloseWindowFn>("ListCloseWindow")(g_list);
        g_list = Fn<ListLoadWFn>("ListLoadW")(g_frame, arg.data(), g_flags);
        if (g_list) {
            Opened();
            std::wstring path;
            for (wchar_t c : arg) path += (c == L'\\' || c == L'\'') ? std::wstring(L"\\") + c : std::wstring(1, c);   // as a JS string
            g_untilExpr = L"!!(window.tcv && tcv.state.path==='" + path + L"' && tcv.state.loadedId===tcv.state.id)";
            g_untilStart = GetTickCount64();
            g_summarize = true;
            Poll();
            return;
        }
        Print(L"  DECLINED");
    } else if (name == L"flags") {
        g_flags = _wtoi(arg.c_str());
    } else if (name == L"load") {
        ULONGLONG t = GetTickCount64();
        g_list = Fn<ListLoadWFn>("ListLoadW")(g_frame, arg.data(), g_flags);
        Print(g_list ? L"  window created in " + std::to_wstring(GetTickCount64() - t) + L" ms" : L"  declined (NULL)");
        if (g_list) Opened();
    } else if (name == L"next") {
        int r = g_list ? Fn<ListLoadNextWFn>("ListLoadNextW")(g_frame, g_list, arg.data(), g_flags) : -1;
        Print(L"  result " + std::to_wstring(r));
    } else if (name == L"close") {
        if (g_list) Fn<ListCloseWindowFn>("ListCloseWindow")(g_list);
        Print(std::wstring(L"  window ") + (IsWindow(g_list) ? L"STILL EXISTS" : L"destroyed"));
        g_list = nullptr;
    } else if (name == L"wait") {
        SetTimer(g_frame, kWaitTimer, _wtoi(arg.c_str()), nullptr);
        return;
    } else if (name == L"until") {
        g_untilExpr = L"!!(" + arg + L")";
        g_untilStart = GetTickCount64();
        Poll();
        return;
    } else if (name == L"eval") {
        if (g_list && Fn<TcvDebugEvalFn>("TcvDebugEval")(g_list, arg.c_str(), EvalDone) == 0) return;
        Print(L"  eval not possible");
    } else if (name == L"shot") {
        Screenshot(arg);
    } else if (name == L"cmd") {
        int r = Fn<ListSendCommandFn>("ListSendCommand")(g_list, _wtoi(arg.c_str()), _wtoi(arg.c_str() + arg.find(L',') + 1));
        Print(L"  result " + std::to_wstring(r));
    } else if (name == L"search") {
        int r = Fn<ListSearchTextWFn>("ListSearchTextW")(g_list, arg.data() + arg.find(L',') + 1, _wtoi(arg.c_str()));
        Print(L"  result " + std::to_wstring(r));
    } else if (name == L"size") {
        SetWindowPos(g_frame, nullptr, 0, 0, _wtoi(arg.c_str()), _wtoi(arg.c_str() + arg.find(L',') + 1), SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE);
    } else if (name == L"activate") {
        SetForegroundWindow(g_frame);
        if (g_list) SetFocus(g_list);
    } else if (name == L"focusother") {
        SetFocus(g_other);   // like the file panel having the focus while Quick View shows a file
    } else if (name == L"cdp") {
        int r = g_list ? Fn<TcvDebugEvalFn>("TcvDebugEval")(g_list, (L"cdp:" + arg).c_str(), nullptr) : -1;
        Print(L"  result " + std::to_wstring(r));
    } else if (name == L"focus") {
        wchar_t cls[128] = L"<none>";
        GUITHREADINFO info = {sizeof(info)};
        GetGUIThreadInfo(GetCurrentThreadId(), &info);
        if (info.hwndFocus) GetClassNameW(info.hwndFocus, cls, 128);
        Print(std::wstring(L"  focus: ") + cls + (info.hwndFocus == g_list ? L" (plugin window)" : info.hwndFocus == g_other ? L" (other control)" : L""));
    } else if (name == L"select") {
        int r = g_list ? Fn<TcvDebugSelectFn>("TcvDebugSelect")(g_list, arg.c_str()) : -1;
        Print(L"  result " + std::to_wstring(r));
    } else if (name == L"caret") {
        Fn<TcvDebugCaretFn>("TcvDebugCaret")(_wtoi(arg.c_str()));
    } else if (name == L"thumb") {
        // thumb:<file>,<w>,<h>: the last two commas divide (a file name may have commas)
        const size_t second = arg.rfind(L','), first = second == std::wstring::npos ? second : arg.rfind(L',', second - 1);
        std::wstring file = arg.substr(0, first);
        const int w = first == std::wstring::npos ? 128 : _wtoi(arg.c_str() + first + 1), h = second == std::wstring::npos ? 128 : _wtoi(arg.c_str() + second + 1);
        HBITMAP bitmap = Fn<ListGetPreviewBitmapWFn>("ListGetPreviewBitmapW")(file.data(), w, h, nullptr, 0);
        BITMAP about = {};
        if (!bitmap || !GetObjectW(bitmap, sizeof(about), &about)) {
            Print(L"  no thumbnail");
        } else {
            BITMAPINFO info = {};
            info.bmiHeader.biSize = sizeof(info.bmiHeader);
            info.bmiHeader.biWidth = about.bmWidth;
            info.bmiHeader.biHeight = -about.bmHeight;   // top down
            info.bmiHeader.biPlanes = 1;
            info.bmiHeader.biBitCount = 32;
            std::vector<DWORD> pixels((size_t)about.bmWidth * about.bmHeight);
            HDC dc = GetDC(nullptr);
            GetDIBits(dc, bitmap, 0, about.bmHeight, pixels.data(), &info, DIB_RGB_COLORS);
            ReleaseDC(nullptr, dc);
            const int tw = about.bmWidth, th = about.bmHeight;
            auto at = [&](int x, int y) { return pixels[(size_t)y * tw + x]; };
            // What is drawn on: the box around all pixels that are not clear.
            int left = tw, top = th, right = -1, bottom = -1;
            for (int y = 0; y < th; y++)
                for (int x = 0; x < tw; x++)
                    if (at(x, y) >> 24) left = std::min(left, x), right = std::max(right, x), top = std::min(top, y), bottom = std::max(bottom, y);
            wchar_t text[400];
            swprintf(text, 400, L"  thumb %dx%d; edges top %08x right %08x bottom %08x left %08x; corners %08x %08x %08x %08x; drawn on %d,%d to %d,%d", tw, th,
                     (unsigned)at(tw / 2, 0), (unsigned)at(tw - 1, th / 2), (unsigned)at(tw / 2, th - 1), (unsigned)at(0, th / 2), (unsigned)at(0, 0), (unsigned)at(tw - 1, 0),
                     (unsigned)at(tw - 1, th - 1), (unsigned)at(0, th - 1), left, top, right, bottom);
            Print(text);
            DeleteObject(bitmap);
        }
    } else if (name == L"detect") {
        char buf[2048] = "";
        Fn<ListGetDetectStringFn>("ListGetDetectString")(buf, sizeof(buf));
        printf("  %s\n", buf);
        fflush(stdout);
    } else {
        Print(L"  unknown action");
    }
    Step();
}

static LRESULT CALLBACK FrameProc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
    switch (msg) {
    case WM_STEP:
        if (g_next < g_actions.size())
            Run(g_actions[g_next++]);
        else
            PostQuitMessage(0);
        return 0;
    case WM_TIMER:
        KillTimer(hwnd, wp);
        if (wp == kWaitTimer) Step();
        if (wp == kPollTimer) Poll();
        return 0;
    case WM_SIZE:
        if (g_list) MoveWindow(g_list, 0, 0, LOWORD(lp), HIWORD(lp), TRUE);
        return 0;
    case WM_COMMAND:
        if (HIWORD(wp) == 0xFFFE) Print(L"  [lister] percent " + std::to_wstring(LOWORD(wp)));
        return 0;
    case WM_CLOSE:
        PostQuitMessage(0);
        return 0;
    }
    return DefWindowProcW(hwnd, msg, wp, lp);
}

int wmain(int argc, wchar_t** argv) {
    if (argc < 2) return 2;
    g_plugin = LoadLibraryW(argv[1]);
    if (!g_plugin) {
        printf("cannot load plugin (error %lu)\n", GetLastError());
        return 1;
    }
    for (int i = 2; i < argc; i++) g_actions.push_back(argv[i]);

    Gdiplus::GdiplusStartupInput gdiplusInput;
    ULONG_PTR gdiplus;
    Gdiplus::GdiplusStartup(&gdiplus, &gdiplusInput, nullptr);
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);

    WNDCLASSEXW wc = {sizeof(wc)};
    wc.lpfnWndProc = FrameProc;
    wc.hInstance = GetModuleHandleW(nullptr);
    wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    wc.hbrBackground = (HBRUSH)(COLOR_WINDOW + 1);
    wc.lpszClassName = L"TCViewerHarness";
    RegisterClassExW(&wc);
    g_frame = CreateWindowExW(0, wc.lpszClassName, L"TCViewer test harness", WS_OVERLAPPEDWINDOW | WS_CLIPCHILDREN,
                              60, 60, 1000, 700, nullptr, nullptr, wc.hInstance, nullptr);
    g_other = CreateWindowExW(0, L"EDIT", L"", WS_CHILD | WS_VISIBLE, 0, 0, 1, 1, g_frame, nullptr, wc.hInstance, nullptr);
    ShowWindow(g_frame, SW_SHOWNOACTIVATE);
    Step();

    MSG msg;
    while (GetMessageW(&msg, nullptr, 0, 0) > 0) {
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }
    Print(L"done");
    return 0;
}
