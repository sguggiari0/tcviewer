// Drives a Total Commander instance of its own for tests: starts TC with the given
// command line (without activating it), then runs actions against that instance only.
// It never looks at or touches any other process or window.
//
//   tcdrive "<TOTALCMD64.EXE>" "<arguments for TC>" <action>...
//
//   wait:<ms>
//   cmd:<n>          a cm_ command (see TOTALCMD.INC), e.g. 304 = cm_SrcQuickView
//   size:<w>,<h>     resize the main window
//   settle:<n>       run a cm_ command and time how long the right half of the window keeps changing
//   lister[:<file.png>]  open the file under the cursor in Lister (F3), time that, screenshot, close it
//   shot:<file.png>  screenshot of the main window
//   crop:<file.png>,<x>,<y>,<w>,<h>[,<zoom>]   screenshot of a part of it, optionally magnified
//   tree             print the window tree (class, text, position relative to the main window)
//   pixel:<x>,<y>    print the colour at a point of the main window
//   panel            print what Total Commander says about its file lists (items, selection, cursor) and their lines
//   brightest:<x>,<y>,<w>,<h>  /  darkest:...   the lightest / darkest colour in a region
//   find:<text>      print the window whose text contains <text>
//   settext:<text>|<new text>   WM_SETTEXT to that window
// TC is closed when the actions are done.
#include <windows.h>
#include <gdiplus.h>

#include <algorithm>
#include <cstdio>
#include <string>

static DWORD g_pid;
static HWND g_main;
static HWND g_receiver;        // gets Total Commander's answers to WM_COPYDATA questions
static std::wstring g_answer;

static LRESULT CALLBACK ReceiverProc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
    if (msg == WM_COPYDATA) {
        const COPYDATASTRUCT* data = (const COPYDATASTRUCT*)lp;
        if (data && data->dwData == 'R' + 256 * 'W' && data->lpData) g_answer.assign((const wchar_t*)data->lpData, data->cbData / sizeof(wchar_t));
        while (!g_answer.empty() && !g_answer.back()) g_answer.pop_back();
        return 1;
    }
    return DefWindowProcW(hwnd, msg, wp, lp);
}

static void Print(const std::wstring& s) {
    int n = WideCharToMultiByte(CP_UTF8, 0, s.data(), (int)s.size(), nullptr, 0, nullptr, nullptr);
    std::string out(n, '\0');
    WideCharToMultiByte(CP_UTF8, 0, s.data(), (int)s.size(), out.data(), n, nullptr, nullptr);
    fwrite(out.data(), 1, out.size(), stdout);
    fputc('\n', stdout);
    fflush(stdout);
}

static std::wstring Describe(HWND hwnd) {
    wchar_t cls[128] = L"", text[256] = L"";
    RECT rc = {}, origin = {};
    GetClassNameW(hwnd, cls, 128);
    GetWindowTextW(hwnd, text, 256);
    GetWindowRect(hwnd, &rc);
    if (g_main) GetWindowRect(g_main, &origin);
    wchar_t buf[600];
    swprintf(buf, 600, L"%ls \"%ls\" @%ld,%ld %ldx%ld%ls", cls, text, rc.left - origin.left, rc.top - origin.top,
             rc.right - rc.left, rc.bottom - rc.top, IsWindowVisible(hwnd) ? L"" : L" (hidden)");
    return buf;
}

static void Tree(HWND parent, int depth) {
    for (HWND child = GetWindow(parent, GW_CHILD); child; child = GetWindow(child, GW_HWNDNEXT)) {
        Print(std::wstring(depth * 2, L' ') + Describe(child));
        Tree(child, depth + 1);
    }
}

static BOOL CALLBACK FindMain(HWND hwnd, LPARAM all) {
    DWORD pid = 0;
    GetWindowThreadProcessId(hwnd, &pid);
    if (pid != g_pid || !IsWindowVisible(hwnd)) return TRUE;
    wchar_t cls[128] = L"";
    GetClassNameW(hwnd, cls, 128);
    if (all) Print(L"  top-level: " + Describe(hwnd));
    if (!wcscmp(cls, L"TTOTAL_CMD")) g_main = hwnd;
    return TRUE;
}

// First window of the instance (depth first) whose text contains `part`.
static HWND FindByText(HWND parent, const std::wstring& part) {
    for (HWND child = GetWindow(parent, GW_CHILD); child; child = GetWindow(child, GW_HWNDNEXT)) {
        wchar_t text[512] = L"";
        GetWindowTextW(child, text, 512);
        if (wcsstr(text, part.c_str())) return child;
        if (HWND found = FindByText(child, part)) return found;
    }
    return nullptr;
}

static HBITMAP Capture(int* w, int* h) {
    RECT rc;
    GetWindowRect(g_main, &rc);
    *w = rc.right - rc.left;
    *h = rc.bottom - rc.top;
    HDC screen = GetDC(nullptr);
    HDC mem = CreateCompatibleDC(screen);
    HBITMAP bmp = CreateCompatibleBitmap(screen, *w, *h);
    HGDIOBJ old = SelectObject(mem, bmp);
    PrintWindow(g_main, mem, 2 /* PW_RENDERFULLCONTENT */);
    SelectObject(mem, old);
    DeleteDC(mem);
    ReleaseDC(nullptr, screen);
    return bmp;
}

static void Save(const std::wstring& file, int x, int y, int w, int h, int zoom = 1) {
    int fullW, fullH;
    HBITMAP bmp = Capture(&fullW, &fullH);
    const CLSID png = {0x557CF406, 0x1A04, 0x11D3, {0x9A, 0x73, 0x00, 0x00, 0xF8, 0x1E, 0xF3, 0x2E}};
    {
        Gdiplus::Bitmap image(bmp, nullptr);
        if (w <= 0) w = fullW - x;
        if (h <= 0) h = fullH - y;
        Gdiplus::Bitmap* part = image.Clone(x, y, std::min(w, fullW - x), std::min(h, fullH - y), PixelFormat32bppARGB);
        if (part && zoom > 1) {   // magnify without smoothing, to compare individual pixels
            Gdiplus::Bitmap* big = new Gdiplus::Bitmap(part->GetWidth() * zoom, part->GetHeight() * zoom, PixelFormat32bppARGB);
            Gdiplus::Graphics g(big);
            g.SetInterpolationMode(Gdiplus::InterpolationModeNearestNeighbor);
            g.SetPixelOffsetMode(Gdiplus::PixelOffsetModeHalf);
            g.DrawImage(part, 0, 0, big->GetWidth(), big->GetHeight());
            delete part;
            part = big;
        }
        Print((part && part->Save(file.c_str(), &png, nullptr) == Gdiplus::Ok ? L"shot " : L"shot FAILED ") + file);
        delete part;
    }
    DeleteObject(bmp);
}

int wmain(int argc, wchar_t** argv) {
    if (argc < 3) return 2;
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    Gdiplus::GdiplusStartupInput gdiplusInput;
    ULONG_PTR gdiplus;
    Gdiplus::GdiplusStartup(&gdiplus, &gdiplusInput, nullptr);

    WNDCLASSW receiver = {};
    receiver.lpfnWndProc = ReceiverProc;
    receiver.hInstance = GetModuleHandleW(nullptr);
    receiver.lpszClassName = L"TCDriveReceiver";
    RegisterClassW(&receiver);
    g_receiver = CreateWindowExW(0, receiver.lpszClassName, L"", 0, 0, 0, 0, 0, HWND_MESSAGE, nullptr, receiver.hInstance, nullptr);

    std::wstring commandLine = L"\"" + std::wstring(argv[1]) + L"\" " + argv[2];
    STARTUPINFOW si = {sizeof(si)};
    si.dwFlags = STARTF_USESHOWWINDOW;
    si.wShowWindow = SW_SHOWNOACTIVATE;   // do not take the keyboard away from whoever is typing
    PROCESS_INFORMATION pi = {};
    if (!CreateProcessW(nullptr, commandLine.data(), nullptr, nullptr, FALSE, 0, nullptr, nullptr, &si, &pi)) {
        printf("cannot start Total Commander (error %lu)\n", GetLastError());
        return 1;
    }
    g_pid = pi.dwProcessId;
    for (int i = 0; i < 150 && !g_main; i++) {
        Sleep(100);
        EnumWindows(FindMain, 0);
    }
    int result = 0;
    if (!g_main) {
        Print(L"no Total Commander main window; windows of the instance:");
        EnumWindows(FindMain, 1);
        result = 1;
    }

    for (int i = 3; i < argc && g_main; i++) {
        std::wstring action = argv[i];
        size_t colon = action.find(L':');
        std::wstring name = action.substr(0, colon), arg = colon == std::wstring::npos ? L"" : action.substr(colon + 1);
        // A hash of the right half of the window in g_main (for the main window: the Quick View panel).
        auto hash = [] {
            int w, h;
            HBITMAP bmp = Capture(&w, &h);
            BITMAPINFO info = {{sizeof(BITMAPINFOHEADER), w, -h, 1, 32, BI_RGB, 0, 0, 0, 0, 0}, {}};
            std::string pixels((size_t)w * h * 4, 0);
            HDC dc = GetDC(nullptr);
            GetDIBits(dc, bmp, 0, h, pixels.data(), &info, DIB_RGB_COLORS);
            ReleaseDC(nullptr, dc);
            DeleteObject(bmp);
            unsigned long long sum = 1469598103934665603ull;
            for (int y = 0; y < h; y++)
                for (int x = w / 2; x < w; x++) sum = (sum ^ *(unsigned*)&pixels[((size_t)y * w + x) * 4]) * 1099511628211ull;
            return sum;
        };
        Print(L"> " + action);
        if (name == L"wait") {
            Sleep(_wtoi(arg.c_str()));
        } else if (name == L"cmd") {
            PostMessageW(g_main, WM_USER + 51, _wtoi(arg.c_str()), 0);
        } else if (name == L"settle") {   // settle:<cm_ command>: run it and time how long the right half keeps changing
            unsigned long long last = hash();
            ULONGLONG start = GetTickCount64(), changed = 0;
            std::wstring times;
            PostMessageW(g_main, WM_USER + 51, _wtoi(arg.c_str()), 0);
            while (GetTickCount64() - start < 6000 && GetTickCount64() - start - changed < 700) {
                unsigned long long now = hash();
                if (now != last) last = now, changed = GetTickCount64() - start, times += L" " + std::to_wstring(changed);
            }
            Print(L"  settled after " + std::to_wstring(changed) + L" ms; changes at" + times);
        } else if (name == L"lister") {   // lister: open the file under the cursor in Lister (F3), time it, close it
            HWND main = g_main, lister = nullptr;
            auto find = [](HWND hwnd, LPARAM out) -> BOOL {
                DWORD pid = 0;
                wchar_t cls[64] = L"";
                GetWindowThreadProcessId(hwnd, &pid);
                GetClassNameW(hwnd, cls, 64);
                if (pid != g_pid || !IsWindowVisible(hwnd) || wcscmp(cls, L"TLister")) return TRUE;
                *(HWND*)out = hwnd;
                return FALSE;
            };
            ULONGLONG start = GetTickCount64(), appeared = 0, changed = 0;
            PostMessageW(g_main, WM_USER + 51, 903 /* cm_List */, 0);
            while (!lister && GetTickCount64() - start < 5000) EnumWindows(find, (LPARAM)&lister), Sleep(lister ? 0 : 5);
            if (lister) {
                appeared = GetTickCount64() - start;
                SetWindowPos(lister, HWND_BOTTOM, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
                g_main = lister;
                unsigned long long last = 0;
                std::wstring times;
                while (GetTickCount64() - start < 8000 && GetTickCount64() - start - changed < 900) {
                    unsigned long long now = hash();
                    if (now != last) last = now, changed = GetTickCount64() - start, times += L" " + std::to_wstring(changed);
                }
                if (!arg.empty()) Save(arg, 0, 0, 0, 0);
                g_main = main;
                PostMessageW(lister, WM_CLOSE, 0, 0);
                Sleep(400);
                Print(L"  window after " + std::to_wstring(appeared) + L" ms, settled after " + std::to_wstring(changed) + L" ms; changes at" + times);
            } else {
                Print(L"  no Lister window");
            }
        } else if (name == L"size") {
            SetWindowPos(g_main, nullptr, 0, 0, _wtoi(arg.c_str()), _wtoi(arg.c_str() + arg.find(L',') + 1),
                         SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE);
        } else if (name == L"shot") {
            Save(arg, 0, 0, 0, 0);
        } else if (name == L"crop") {
            int v[5] = {0, 0, 0, 0, 1}, n = 0;
            size_t pos = arg.find(L',');
            std::wstring file = arg.substr(0, pos);
            while (pos != std::wstring::npos && n < 5) {
                v[n++] = _wtoi(arg.c_str() + pos + 1);
                pos = arg.find(L',', pos + 1);
            }
            Save(file, v[0], v[1], v[2], v[3], v[4]);
        } else if (name == L"settext") {   // settext:<part of the current text>|<new text>
            size_t bar = arg.find(L'|');
            HWND target = FindByText(g_main, arg.substr(0, bar));
            if (target) SendMessageW(target, WM_SETTEXT, 0, (LPARAM)arg.substr(bar + 1).c_str());
            Print(target ? L"  set: " + Describe(target) : L"  no window with that text");
        } else if (name == L"redraw") {
            HWND target = FindByText(g_main, arg);
            if (target) RedrawWindow(target, nullptr, nullptr, RDW_INVALIDATE | RDW_ERASE | RDW_UPDATENOW | RDW_FRAME);
            Print(target ? L"  redrawn: " + Describe(target) : L"  no window with that text");
        } else if (name == L"find") {
            HWND target = FindByText(g_main, arg);
            Print(target ? L"  " + Describe(target) : L"  no window with that text");
        } else if (name == L"brightest" || name == L"darkest") {   // brightest:<x>,<y>,<w>,<h>
            int v[4] = {}, n = 0, w, h;
            for (size_t pos = 0; n < 4; pos = arg.find(L',', pos) + 1) {
                v[n++] = _wtoi(arg.c_str() + pos);
                if (arg.find(L',', pos) == std::wstring::npos) break;
            }
            HBITMAP bmp = Capture(&w, &h);
            HDC mem = CreateCompatibleDC(nullptr);
            HGDIOBJ old = SelectObject(mem, bmp);
            COLORREF best = 0;
            int bestSum = name == L"brightest" ? -1 : 999;
            for (int y = v[1]; y < v[1] + v[3]; y++)
                for (int x = v[0]; x < v[0] + v[2]; x++) {
                    COLORREF c = GetPixel(mem, x, y);
                    int sum = GetRValue(c) + GetGValue(c) + GetBValue(c);
                    if (name == L"brightest" ? sum > bestSum : sum < bestSum) bestSum = sum, best = c;
                }
            SelectObject(mem, old);
            DeleteDC(mem);
            DeleteObject(bmp);
            wchar_t buf[64];
            swprintf(buf, 64, L"  #%02x%02x%02x", GetRValue(best), GetGValue(best), GetBValue(best));
            Print(buf);
        } else if (name == L"panel") {   // what Total Commander says about its file lists, and what the lists say themselves
            auto ask = [](WPARAM what) { return (long long)SendMessageW(g_main, WM_USER + 50, what, 0); };
            // Asks with WM_COPYDATA ('G'): the answer comes as WM_COPYDATA to the window named in wParam, while this call waits.
            auto tell = [](const char* what) {
                g_answer.clear();
                COPYDATASTRUCT data = {'G' + 256 * 'W', (DWORD)strlen(what), (void*)what};
                SendMessageW(g_main, WM_COPYDATA, (WPARAM)g_receiver, (LPARAM)&data);
                return g_answer;
            };
            Print(L"  active panel " + std::to_wstring(ask(1000)) + L", quick view " + std::to_wstring(ask(1027)) + L" (window " + std::to_wstring(ask(1028)) +
                  L"), source path \"" + tell("SP") + L"\", under the cursor \"" + tell("SN") + L"\"");
            for (int side = 1; side <= 2; side++) {
                HWND list = (HWND)ask(side);
                wchar_t cls[64] = L"";
                GetClassNameW(list, cls, 64);
                Print(std::wstring(side == 1 ? L"  left: " : L"  right: ") + cls + L", path \"" + tell(side == 1 ? "LP" : "RP") + L"\", items " + std::to_wstring(ask(1000 + side)) +
                      L", selected " + std::to_wstring(ask(1004 + side)) + L" (files " + std::to_wstring(ask(1018 + side)) + L", folders " + std::to_wstring(ask(1016 + side)) +
                      L"), cursor at " + std::to_wstring(ask(1006 + side)) + L", first item " + std::to_wstring(ask(1008 + side)) + L", first file " + std::to_wstring(ask(1010 + side)) +
                      L", kind of list " + std::to_wstring(ask(1020 + side)) + L", view " + std::to_wstring(ask(1014 + side)) +
                      L"; the list itself: count " + std::to_wstring(SendMessageW(list, LB_GETCOUNT, 0, 0)) + L", selected " + std::to_wstring(SendMessageW(list, LB_GETSELCOUNT, 0, 0)) +
                      L", caret " + std::to_wstring(SendMessageW(list, LB_GETCARETINDEX, 0, 0)));
                const int count = (int)SendMessageW(list, LB_GETCOUNT, 0, 0);
                for (int item = 0; item < count && item < 40; item++) {
                    wchar_t text[2048] = L"";
                    const LRESULT length = SendMessageW(list, LB_GETTEXTLEN, item, 0);
                    if (length >= 0 && length < 2000) SendMessageW(list, LB_GETTEXT, item, (LPARAM)text);
                    std::wstring shown = text;
                    for (wchar_t& c : shown) c = c == L'\t' ? L'\x2192' : c == L'\r' ? L'\x2190' : c == L'\n' ? L'\x2193' : c;   // to see the delimiters
                    Print(L"    " + std::to_wstring(item) + (SendMessageW(list, LB_GETSEL, item, 0) > 0 ? L" * " : L"   ") + L"[" + shown + L"]");
                }
            }
        } else if (name == L"tree") {
            Print(Describe(g_main));
            Tree(g_main, 1);
        } else if (name == L"pixel") {
            int w, h, x = _wtoi(arg.c_str()), y = _wtoi(arg.c_str() + arg.find(L',') + 1);
            HBITMAP bmp = Capture(&w, &h);
            HDC mem = CreateCompatibleDC(nullptr);
            HGDIOBJ old = SelectObject(mem, bmp);
            COLORREF c = GetPixel(mem, x, y);
            SelectObject(mem, old);
            DeleteDC(mem);
            DeleteObject(bmp);
            wchar_t buf[64];
            swprintf(buf, 64, L"  #%02x%02x%02x", GetRValue(c), GetGValue(c), GetBValue(c));
            Print(buf);
        } else {
            Print(L"  unknown action");
        }
    }

    // Close the instance (cm_Exit); it is our own child, so end it if it does not go by itself.
    if (g_main) PostMessageW(g_main, WM_USER + 51, 24340, 0);
    if (WaitForSingleObject(pi.hProcess, g_main ? 8000 : 0) != WAIT_OBJECT_0) {
        Print(L"instance did not exit by itself; ending it");
        TerminateProcess(pi.hProcess, 1);
    }
    CloseHandle(pi.hThread);
    CloseHandle(pi.hProcess);
    return result;
}
