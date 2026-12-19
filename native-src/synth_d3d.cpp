// Synthetic Scene stand-in that presents through D3D11 with deliberately non-opaque alpha regions.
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
using Microsoft::WRL::ComPtr;

static const unsigned char COLORS[6][3] = {{255,140,0},{30,60,200},{128,128,128},{255,255,255},{200,40,40},{0,170,150}};
static const unsigned char ALPHAS[4] = {0x00, 0x40, 0x80, 0xFF};

LRESULT CALLBACK proc(HWND w, UINT m, WPARAM wp, LPARAM lp) {
    if (m == WM_ERASEBKGND) return 1;
    return DefWindowProcW(w, m, wp, lp);
}

static std::string readMode(const wchar_t* exePath) {
    std::wstring p(exePath);
    p = p.substr(0, p.find_last_of(L'\\')) + L"\\project\\project.json";
    std::ifstream f(p.c_str());
    std::stringstream s; s << f.rdbuf();
    return s.str();
}

int WINAPI wWinMain(HINSTANCE inst, HINSTANCE, PWSTR, int) {
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    int argc{}; auto argv = CommandLineToArgvW(GetCommandLineW(), &argc);
    HWND host{};
    for (int i = 1; i + 1 < argc; ++i) if (!wcscmp(argv[i], L"-host")) host = reinterpret_cast<HWND>(static_cast<uintptr_t>(_wtoi64(argv[i + 1])));
    if (!host || !IsWindow(host)) return 2;
    std::string mode = readMode(argv[0]);
    bool blt = mode.find("blt") != std::string::npos;
    WNDCLASSW c{}; c.lpfnWndProc = proc; c.hInstance = inst; c.lpszClassName = L"AgSyntheticD3D";
    RegisterClassW(&c);
    RECT r; GetClientRect(host, &r);
    HWND child = CreateWindowExW(0, c.lpszClassName, nullptr, WS_CHILD | WS_VISIBLE, 0, 0, r.right, r.bottom, host, nullptr, inst, nullptr);
    if (!child) return 3;
    ComPtr<ID3D11Device> dev; ComPtr<ID3D11DeviceContext> ctx;
    D3D_FEATURE_LEVEL fl;
    if (FAILED(D3D11CreateDevice(nullptr, D3D_DRIVER_TYPE_HARDWARE, nullptr, D3D11_CREATE_DEVICE_BGRA_SUPPORT, nullptr, 0, D3D11_SDK_VERSION, &dev, &fl, &ctx))) return 4;
    ComPtr<ID3D11DeviceContext1> ctx1; if (FAILED(ctx.As(&ctx1))) return 5;
    ComPtr<IDXGIDevice> dxgiDev; dev.As(&dxgiDev);
    ComPtr<IDXGIAdapter> adapter; dxgiDev->GetAdapter(&adapter);
    ComPtr<IDXGIFactory2> factory; adapter->GetParent(IID_PPV_ARGS(&factory));
    ComPtr<IDXGISwapChain1> sc;
    UINT W = r.right, H = r.bottom;
    if (blt) {
        DXGI_SWAP_CHAIN_DESC d{}; d.BufferDesc.Width = W; d.BufferDesc.Height = H; d.BufferDesc.Format = DXGI_FORMAT_B8G8R8A8_UNORM;
        d.SampleDesc.Count = 1; d.BufferUsage = DXGI_USAGE_RENDER_TARGET_OUTPUT; d.BufferCount = 1; d.OutputWindow = child; d.Windowed = TRUE; d.SwapEffect = DXGI_SWAP_EFFECT_DISCARD;
        ComPtr<IDXGISwapChain> old; if (FAILED(factory->CreateSwapChain(dev.Get(), &d, &old))) return 6;
        old.As(&sc);
    } else {
        DXGI_SWAP_CHAIN_DESC1 d{}; d.Width = W; d.Height = H; d.Format = DXGI_FORMAT_B8G8R8A8_UNORM; d.SampleDesc.Count = 1;
        d.BufferUsage = DXGI_USAGE_RENDER_TARGET_OUTPUT; d.BufferCount = 2; d.SwapEffect = DXGI_SWAP_EFFECT_FLIP_DISCARD; d.AlphaMode = DXGI_ALPHA_MODE_IGNORE;
        if (FAILED(factory->CreateSwapChainForHwnd(dev.Get(), child, &d, nullptr, nullptr, &sc))) return 6;
    }
    ComPtr<ID3D11Texture2D> back; sc->GetBuffer(0, IID_PPV_ARGS(&back));
    ComPtr<ID3D11RenderTargetView> rtv; dev->CreateRenderTargetView(back.Get(), nullptr, &rtv);
    unsigned tick = 0;
    MSG msg;
    while (IsWindow(host)) {
        while (PeekMessageW(&msg, nullptr, 0, 0, PM_REMOVE)) { TranslateMessage(&msg); DispatchMessageW(&msg); }
        if (blt == false) { back.Reset(); rtv.Reset(); sc->GetBuffer(0, IID_PPV_ARGS(&back)); dev->CreateRenderTargetView(back.Get(), nullptr, &rtv); }
        float base[4] = {0, 0, 0, 1};
        ctx1->ClearView(rtv.Get(), base, nullptr, 0);
        UINT cw = W / 4, ch = H / 6;
        for (UINT row = 0; row < 6; ++row) for (UINT col = 0; col < 4; ++col) {
            float color[4] = {COLORS[row][0] / 255.0f, COLORS[row][1] / 255.0f, COLORS[row][2] / 255.0f, ALPHAS[col] / 255.0f};
            D3D11_RECT rc{(LONG)(col * cw), (LONG)(row * ch), (LONG)((col + 1) * cw), (LONG)((row + 1) * ch)};
            ctx1->ClearView(rtv.Get(), color, &rc, 1);
        }
        float marker[4] = {(tick & 1) ? 1.0f : 0.0f, 0.0f, (tick & 1) ? 0.0f : 1.0f, 1.0f};
        D3D11_RECT mrc{(LONG)W - 8, 0, (LONG)W, 8};
        ctx1->ClearView(rtv.Get(), marker, &mrc, 1);
        sc->Present(1, 0);
        ++tick;
    }
    return 0;
}
