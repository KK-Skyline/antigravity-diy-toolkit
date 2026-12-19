// Synthetic Scene stand-in: paints an animated child filling the -host window, like wallpaper64.exe -screensaver -host.
#include <windows.h>
#include <cstdint>
#include <cwchar>
#include <cstdlib>

static unsigned g_tick = 0;
LRESULT CALLBACK proc(HWND w, UINT m, WPARAM wp, LPARAM lp) {
    switch (m) {
    case WM_TIMER: ++g_tick; InvalidateRect(w, nullptr, FALSE); return 0;
    case WM_ERASEBKGND: return 1;
    case WM_PAINT: {
        PAINTSTRUCT ps; HDC dc = BeginPaint(w, &ps);
        RECT r; GetClientRect(w, &r);
        HBRUSH back = CreateSolidBrush(RGB((g_tick * 3) & 255, (g_tick * 5 + 80) & 255, (g_tick * 7 + 160) & 255));
        FillRect(dc, &r, back); DeleteObject(back);
        RECT bar{(LONG)((g_tick * 9) % (r.right - 40)), 0, (LONG)((g_tick * 9) % (r.right - 40)) + 40, r.bottom};
        HBRUSH white = CreateSolidBrush(RGB(255, 255, 255)); FillRect(dc, &bar, white); DeleteObject(white);
        EndPaint(w, &ps); return 0; }
    }
    return DefWindowProcW(w, m, wp, lp);
}

int WINAPI wWinMain(HINSTANCE inst, HINSTANCE, PWSTR, int) {
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    int argc{}; auto argv = CommandLineToArgvW(GetCommandLineW(), &argc);
    HWND host{};
    for (int i = 1; i + 1 < argc; ++i) if (!wcscmp(argv[i], L"-host")) host = reinterpret_cast<HWND>(static_cast<uintptr_t>(_wtoi64(argv[i + 1])));
    if (!host || !IsWindow(host)) return 2;
    WNDCLASSW c{}; c.lpfnWndProc = proc; c.hInstance = inst; c.lpszClassName = L"AgSyntheticScene";
    RegisterClassW(&c);
    RECT r; GetClientRect(host, &r);
    HWND child = CreateWindowExW(0, c.lpszClassName, nullptr, WS_CHILD | WS_VISIBLE, 0, 0, r.right, r.bottom, host, nullptr, inst, nullptr);
    if (!child) return 3;
    SetTimer(child, 1, 16, nullptr);
    MSG msg;
    while (IsWindow(host) && GetMessageW(&msg, nullptr, 0, 0) > 0) { TranslateMessage(&msg); DispatchMessageW(&msg); }
    return 0;
}
