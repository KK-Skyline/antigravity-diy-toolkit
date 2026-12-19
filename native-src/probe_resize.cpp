// Launches wallpaper64 -screensaver -host <hwnd> -preview in an owned popup, then resizes the host and prints the child rect over time.
#include <windows.h>
#include <cstdio>
#include <cstdlib>
#include <string>
#include <vector>
static void dump(HWND host, const char* tag) {
    RECT c{}; GetClientRect(host, &c);
    std::printf("%s hostClient=%ldx%ld", tag, c.right - c.left, c.bottom - c.top);
    for (HWND ch = GetWindow(host, GW_CHILD); ch; ch = GetWindow(ch, GW_HWNDNEXT)) {
        RECT r{}; GetWindowRect(ch, &r); POINT p{r.left, r.top}; ScreenToClient(host, &p);
        std::printf("  child@%ld,%ld %ldx%ld vis=%d", p.x, p.y, r.right - r.left, r.bottom - r.top, IsWindowVisible(ch) ? 1 : 0);
    }
    std::printf("\n"); std::fflush(stdout);
}
static void pumpFor(int ms) { DWORD end = GetTickCount() + ms; MSG m; while (GetTickCount() < end) { while (PeekMessageW(&m, nullptr, 0, 0, PM_REMOVE)) DispatchMessageW(&m); Sleep(10); } }
int wmain(int argc, wchar_t** argv) {
    if (argc < 6) return 1;
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    std::wstring exe = argv[1]; int w1 = _wtoi(argv[2]), h1 = _wtoi(argv[3]), w2 = _wtoi(argv[4]), h2 = _wtoi(argv[5]);
    HWND host = CreateWindowExW(WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE, L"STATIC", nullptr, WS_POPUP, 100, 100, w1, h1, nullptr, nullptr, GetModuleHandleW(nullptr), nullptr);
    ShowWindow(host, SW_SHOWNOACTIVATE);
    std::wstring cmd = L"\"" + exe + L"\" -screensaver -host " + std::to_wstring((unsigned long long)(uintptr_t)host) + L" -preview";
    STARTUPINFOW si{}; si.cb = sizeof(si); PROCESS_INFORMATION pi{};
    std::wstring dir = exe.substr(0, exe.find_last_of(L'\\'));
    if (!CreateProcessW(exe.c_str(), &cmd[0], nullptr, nullptr, FALSE, CREATE_NO_WINDOW, nullptr, dir.c_str(), &si, &pi)) { std::printf("create failed %lu\n", GetLastError()); return 2; }
    for (int i = 0; i < 12; i++) { pumpFor(500); dump(host, "start"); }
    SetWindowPos(host, nullptr, 100, 100, w2, h2, SWP_NOZORDER | SWP_NOACTIVATE);
    for (int i = 0; i < 12; i++) { pumpFor(500); dump(host, "afterResize"); }
    TerminateProcess(pi.hProcess, 0); CloseHandle(pi.hProcess); CloseHandle(pi.hThread);
    DestroyWindow(host);
    return 0;
}
