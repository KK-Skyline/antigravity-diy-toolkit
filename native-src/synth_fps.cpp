// Synthetic Scene stand-in: a flip-model D3D11 child that presents at the fps named in config.json (general.user.fps), no pacing otherwise 15.
#include <windows.h>
#include <d3d11_1.h>
#include <dxgi1_2.h>
#include <wrl/client.h>
#include <cstdint>
#include <cwchar>
#include <cstdlib>
#include <string>
#include <fstream>
#include <sstream>
#include <regex>
using Microsoft::WRL::ComPtr;
LRESULT CALLBACK proc(HWND w, UINT m, WPARAM wp, LPARAM lp) { if (m == WM_ERASEBKGND) return 1; return DefWindowProcW(w, m, wp, lp); }
int WINAPI wWinMain(HINSTANCE inst, HINSTANCE, PWSTR, int) {
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    int argc{}; auto argv = CommandLineToArgvW(GetCommandLineW(), &argc);
    HWND host{};
    for (int i = 1; i + 1 < argc; ++i) if (!wcscmp(argv[i], L"-host")) host = reinterpret_cast<HWND>(static_cast<uintptr_t>(_wtoi64(argv[i + 1])));
    if (!host || !IsWindow(host)) return 2;
    std::wstring p(argv[0]); p = p.substr(0, p.find_last_of(L'\\')) + L"\\config.json";
    std::ifstream f(p.c_str()); std::stringstream s; s << f.rdbuf(); std::string text = s.str();
    std::smatch m; int fps = 15;
    if (std::regex_search(text, m, std::regex("\"fps\"\\s*:\\s*(\\d+)"))) fps = std::atoi(m[1].str().c_str());
    WNDCLASSW c{}; c.lpfnWndProc = proc; c.hInstance = inst; c.lpszClassName = L"AgSyntheticFps"; RegisterClassW(&c);
    RECT r; GetClientRect(host, &r);
    HWND child = CreateWindowExW(0, c.lpszClassName, nullptr, WS_CHILD | WS_VISIBLE, 0, 0, r.right, r.bottom, host, nullptr, inst, nullptr);
    if (!child) return 3;
    ComPtr<ID3D11Device> dev; ComPtr<ID3D11DeviceContext> ctx; D3D_FEATURE_LEVEL fl;
    if (FAILED(D3D11CreateDevice(nullptr, D3D_DRIVER_TYPE_HARDWARE, nullptr, D3D11_CREATE_DEVICE_BGRA_SUPPORT, nullptr, 0, D3D11_SDK_VERSION, &dev, &fl, &ctx))) return 4;
    ComPtr<ID3D11DeviceContext1> ctx1; if (FAILED(ctx.As(&ctx1))) return 5;
    ComPtr<IDXGIDevice> dxgiDev; dev.As(&dxgiDev); ComPtr<IDXGIAdapter> adapter; dxgiDev->GetAdapter(&adapter);
    ComPtr<IDXGIFactory2> factory; adapter->GetParent(IID_PPV_ARGS(&factory));
    DXGI_SWAP_CHAIN_DESC1 d{}; d.Width = r.right; d.Height = r.bottom; d.Format = DXGI_FORMAT_B8G8R8A8_UNORM; d.SampleDesc.Count = 1;
    d.BufferUsage = DXGI_USAGE_RENDER_TARGET_OUTPUT; d.BufferCount = 2; d.SwapEffect = DXGI_SWAP_EFFECT_FLIP_DISCARD; d.AlphaMode = DXGI_ALPHA_MODE_IGNORE;
    ComPtr<IDXGISwapChain1> sc; if (FAILED(factory->CreateSwapChainForHwnd(dev.Get(), child, &d, nullptr, nullptr, &sc))) return 6;
    LARGE_INTEGER freq, now; QueryPerformanceFrequency(&freq); QueryPerformanceCounter(&now);
    const long long step = freq.QuadPart / fps; long long next = now.QuadPart + step;
    unsigned tick = 0; MSG msg;
    while (IsWindow(host)) {
        while (PeekMessageW(&msg, nullptr, 0, 0, PM_REMOVE)) { TranslateMessage(&msg); DispatchMessageW(&msg); }
        ComPtr<ID3D11Texture2D> back; sc->GetBuffer(0, IID_PPV_ARGS(&back)); ComPtr<ID3D11RenderTargetView> rtv; dev->CreateRenderTargetView(back.Get(), nullptr, &rtv);
        float color[4] = {(tick % 120) / 120.0f, 0.3f, 1.0f - (tick % 90) / 90.0f, 1.0f};
        ctx1->ClearView(rtv.Get(), color, nullptr, 0);
        D3D11_RECT bar{(LONG)((tick * 7) % (r.right - 40)), 0, (LONG)((tick * 7) % (r.right - 40)) + 40, r.bottom}; float white[4] = {1, 1, 1, 1};
        ctx1->ClearView(rtv.Get(), white, &bar, 1);
        sc->Present(0, 0); ++tick;
        for (;;) { QueryPerformanceCounter(&now); long long left = next - now.QuadPart; if (left <= 0) break; if (left > freq.QuadPart / 500) Sleep(1); else YieldProcessor(); }
        next += step; if (next < now.QuadPart) next = now.QuadPart + step;
    }
    return 0;
}
