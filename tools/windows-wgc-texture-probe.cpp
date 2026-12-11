#include <Windows.h>
#include <Windows.Graphics.Capture.Interop.h>
#include <d3d11_1.h>
#include <dwmapi.h>
#include <dxgi1_2.h>
#include <windows.graphics.directx.direct3d11.interop.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Graphics.Capture.h>
#include <winrt/Windows.Graphics.DirectX.Direct3D11.h>

#include <array>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <cwchar>

namespace {
using namespace winrt;
using namespace winrt::Windows::Graphics::Capture;
using winrt::Windows::Graphics::DirectX::DirectXPixelFormat;
using winrt::Windows::Graphics::DirectX::Direct3D11::IDirect3DDevice;
using ::Windows::Graphics::DirectX::Direct3D11::IDirect3DDxgiInterfaceAccess;

constexpr UINT width = 128, height = 80;
constexpr unsigned generations = 6;
constexpr wchar_t window_class[] = L"CiDesktopWgcFixture";
constexpr std::array<COLORREF, generations + 2> colors{
    RGB(216, 38, 31), RGB(40, 200, 57), RGB(45, 65, 214), RGB(216, 187, 33),
    RGB(211, 46, 183), RGB(31, 190, 210), RGB(170, 170, 170), RGB(34, 34, 34),
};

struct Failure {
    const char* status;
    const char* stage;
    HRESULT code;
};

void require(bool condition, const char* stage) {
    if (!condition) throw Failure{"probe_error", stage, E_UNEXPECTED};
}

void device_check(HRESULT hr, const char* stage) {
    if (hr == S_OK) return;
    const bool wgc_stage = std::strncmp(stage, "wgc_", 4) == 0;
    if (hr == DXGI_ERROR_UNSUPPORTED || hr == E_NOTIMPL ||
        hr == HRESULT_FROM_WIN32(ERROR_NOT_SUPPORTED) ||
        (wgc_stage && hr == REGDB_E_CLASSNOTREG)) {
        throw Failure{"runner_unsupported", stage, hr};
    }
    if (hr == static_cast<HRESULT>(WAIT_TIMEOUT) || hr == static_cast<HRESULT>(WAIT_ABANDONED) ||
        hr == DXGI_ERROR_DEVICE_REMOVED || hr == DXGI_ERROR_DEVICE_RESET ||
        hr == DXGI_ERROR_WAS_STILL_DRAWING || (wgc_stage && hr == E_ACCESSDENIED)) {
        throw Failure{"inconclusive", stage, hr};
    }
    throw Failure{"probe_error", stage, hr};
}

struct Stats {
    unsigned painted{}, frames{}, fresh{}, matched{}, returned{};
    bool distinct_devices{}, same_adapter{}, import_verified{}, adapter_software{};
    D3D_FEATURE_LEVEL producer_level{}, receiver_level{};
    HRESULT bind_initial{E_PENDING}, bind_after_present{E_PENDING}, present_flush{E_PENDING};
    HRESULT cloak_query{E_PENDING}, bounds_query{E_PENDING};
    DWORD cloak_flags{};
    bool nonempty_bounds{};
    bool painted_before_bind{}, compositor_frame_ready{}, rebind_attempted{};
};

struct Source {
    HWND window{};
    HINSTANCE module{GetModuleHandleW(nullptr)};
    bool registered{}, painted{};
    RECT bounds{};
    unsigned pattern{generations};

    static LRESULT CALLBACK proc(HWND hwnd, UINT message, WPARAM wp, LPARAM lp) {
        if (message == WM_NCCREATE) {
            auto creation = reinterpret_cast<const CREATESTRUCTW*>(lp);
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(creation->lpCreateParams));
        }
        if (message == WM_PAINT) {
            auto self = reinterpret_cast<Source*>(GetWindowLongPtrW(hwnd, GWLP_USERDATA));
            PAINTSTRUCT paint{};
            HDC dc = BeginPaint(hwnd, &paint);
            if (self && dc) {
                SetDCBrushColor(dc, colors[self->pattern]);
                const RECT left{0, 0, width / 2, height};
                const RECT right{width / 2, 0, width, height};
                const auto brush = static_cast<HBRUSH>(GetStockObject(DC_BRUSH));
                const BOOL left_filled = FillRect(dc, &left, brush);
                SetDCBrushColor(dc, colors[self->pattern + 1]);
                const BOOL right_filled = FillRect(dc, &right, brush);
                if (left_filled && right_filled) self->painted = true;
            }
            EndPaint(hwnd, &paint);
            return 0;
        }
        if (message == WM_ERASEBKGND) return 1;
        return DefWindowProcW(hwnd, message, wp, lp);
    }

    void open() {
        MONITORINFO monitor{};
        monitor.cbSize = sizeof(MONITORINFO);
        const POINT origin{};
        if (!GetMonitorInfoW(MonitorFromPoint(origin, MONITOR_DEFAULTTOPRIMARY), &monitor) ||
            monitor.rcWork.right - monitor.rcWork.left < static_cast<LONG>(width + 64) ||
            monitor.rcWork.bottom - monitor.rcWork.top < static_cast<LONG>(height + 64)) {
            throw Failure{"inconclusive", "display_work_area", HRESULT_FROM_WIN32(ERROR_NOT_READY)};
        }
        const LONG x = monitor.rcWork.left + 32, y = monitor.rcWork.top + 32;
        bounds = {x, y, x + static_cast<LONG>(width), y + static_cast<LONG>(height)};
        const WNDCLASSW type{0, proc, 0, 0, module, nullptr, nullptr, nullptr, nullptr, window_class};
        registered = RegisterClassW(&type) != 0;
        require(registered, "register_source");
        window = CreateWindowExW(WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW, window_class,
                                 L"CI graphics capability fixture", WS_POPUP, x, y, width, height,
                                 nullptr, nullptr, module, this);
        require(window != nullptr, "create_source");
        require(SetWindowPos(window, nullptr, 0, 0, 0, 0,
                SWP_NOACTIVATE | SWP_NOZORDER | SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW), "show_source");
        verify();
    }

    void verify() const {
        DWORD pid{};
        RECT actual{};
        std::array<wchar_t, 32> type{};
        require(window && GetWindowThreadProcessId(window, &pid) == GetCurrentThreadId() &&
                pid == GetCurrentProcessId() && GetAncestor(window, GA_ROOT) == window &&
                GetClassNameW(window, type.data(), static_cast<int>(type.size())) > 0 &&
                std::wcscmp(type.data(), window_class) == 0 &&
                GetWindowRect(window, &actual) && EqualRect(&bounds, &actual) &&
                IsWindowVisible(window) && GetForegroundWindow() != window, "source_identity");
    }

    void paint(unsigned next, const char* stage) {
        verify();
        pattern = next;
        painted = false;
        require(RedrawWindow(window, nullptr, nullptr, RDW_INVALIDATE | RDW_UPDATENOW) && painted, stage);
    }

    bool close() {
        if (window) {
            const HWND old = window;
            if (!DestroyWindow(old) || IsWindow(old)) return false;
            window = nullptr;
        }
        if (registered && !UnregisterClassW(window_class, module)) return false;
        registered = false;
        return true;
    }
};

std::int64_t qpc_100ns() {
    LARGE_INTEGER ticks{}, frequency{};
    require(QueryPerformanceCounter(&ticks) && QueryPerformanceFrequency(&frequency), "qpc");
    return ticks.QuadPart / frequency.QuadPart * 10'000'000 +
           ticks.QuadPart % frequency.QuadPart * 10'000'000 / frequency.QuadPart;
}

bool same_luid(LUID a, LUID b) {
    return a.HighPart == b.HighPart && a.LowPart == b.LowPart;
}

void verify_input_desktop() {
    const HDESK input = OpenInputDesktop(0, FALSE, DESKTOP_READOBJECTS);
    if (!input) {
        throw Failure{"inconclusive", "input_desktop", HRESULT_FROM_WIN32(GetLastError())};
    }
    const HDESK current = GetThreadDesktop(GetCurrentThreadId());
    std::array<wchar_t, 128> input_name{}, current_name{};
    DWORD needed{};
    const bool same = current &&
        GetUserObjectInformationW(input, UOI_NAME, input_name.data(), sizeof(input_name), &needed) &&
        GetUserObjectInformationW(current, UOI_NAME, current_name.data(), sizeof(current_name), &needed) &&
        std::wcscmp(input_name.data(), current_name.data()) == 0;
    require(CloseDesktop(input), "input_desktop_release");
    if (!same) throw Failure{"inconclusive", "input_desktop_mismatch", HRESULT_FROM_WIN32(ERROR_NOT_READY)};
}

bool matches_pixel(const std::uint8_t* pixel, COLORREF color) {
    const auto within_tolerance = [](int a, int b) { return a >= b - 14 && a <= b + 14; };
    return within_tolerance(pixel[0], GetBValue(color)) && within_tolerance(pixel[1], GetGValue(color)) &&
           within_tolerance(pixel[2], GetRValue(color));
}

struct Device {
    com_ptr<ID3D11Device> object;
    com_ptr<ID3D11DeviceContext> context;
    com_ptr<ID3D11Query> copied;

    void init(IDXGIAdapter* adapter, D3D_FEATURE_LEVEL& level, const char* stage) {
        constexpr D3D_FEATURE_LEVEL requested[]{D3D_FEATURE_LEVEL_11_1, D3D_FEATURE_LEVEL_11_0};
        device_check(D3D11CreateDevice(adapter, adapter ? D3D_DRIVER_TYPE_UNKNOWN : D3D_DRIVER_TYPE_HARDWARE,
                     nullptr, D3D11_CREATE_DEVICE_BGRA_SUPPORT, requested, 2, D3D11_SDK_VERSION,
                     object.put(), &level, context.put()), stage);
        const D3D11_QUERY_DESC query{D3D11_QUERY_EVENT, 0};
        device_check(object->CreateQuery(&query, copied.put()), "gpu_query_create");
    }

    void copy(ID3D11Texture2D& to, ID3D11Texture2D& from, const char* stage) {
        context->CopyResource(&to, &from);
        context->End(copied.get());
        context->Flush();
        const auto deadline = GetTickCount64() + 650;
        HRESULT result;
        do {
            result = context->GetData(copied.get(), nullptr, 0, D3D11_ASYNC_GETDATA_DONOTFLUSH);
            if (result == S_OK) return;
            if (result != S_FALSE) device_check(result, stage);
            Sleep(1);
        } while (GetTickCount64() < deadline);
        throw Failure{"inconclusive", stage, HRESULT_FROM_WIN32(ERROR_TIMEOUT)};
    }
};

struct MutexLock {
    IDXGIKeyedMutex& mutex;
    bool owned{true};

    MutexLock(IDXGIKeyedMutex& value, UINT64 key, const char* stage) : mutex(value) {
        device_check(mutex.AcquireSync(key, 350), stage);
    }
    ~MutexLock() { if (owned) mutex.ReleaseSync(0); }
    void release(UINT64 key, const char* stage) {
        device_check(mutex.ReleaseSync(key), stage);
        owned = false;
    }
    MutexLock(const MutexLock&) = delete;
    MutexLock& operator=(const MutexLock&) = delete;
};

struct Shared {
    Device producer, receiver;
    com_ptr<ID3D11Texture2D> exported, imported, staging;
    com_ptr<IDXGIKeyedMutex> outbound, inbound;
    handle token;

    void init(Stats& stats) {
        producer.init(nullptr, stats.producer_level, "producer_device");
        com_ptr<IDXGIAdapter> adapter;
        device_check(producer.object.as<IDXGIDevice>()->GetAdapter(adapter.put()), "producer_adapter");
        receiver.init(adapter.get(), stats.receiver_level, "receiver_device");
        stats.distinct_devices = producer.object.as<::IUnknown>().get() != receiver.object.as<::IUnknown>().get();
        require(stats.distinct_devices, "device_identity");
        com_ptr<IDXGIAdapter> receiver_adapter;
        device_check(receiver.object.as<IDXGIDevice>()->GetAdapter(receiver_adapter.put()), "receiver_adapter");
        DXGI_ADAPTER_DESC producer_desc{}, receiver_desc{};
        device_check(adapter->GetDesc(&producer_desc), "producer_adapter_desc");
        device_check(receiver_adapter->GetDesc(&receiver_desc), "receiver_adapter_desc");
        DXGI_ADAPTER_DESC1 extended{};
        device_check(adapter.as<IDXGIAdapter1>()->GetDesc1(&extended), "adapter_flags");
        stats.adapter_software = (extended.Flags & DXGI_ADAPTER_FLAG_SOFTWARE) != 0;
        stats.same_adapter = same_luid(producer_desc.AdapterLuid, receiver_desc.AdapterLuid);
        require(stats.same_adapter, "adapter_luid");

        D3D11_TEXTURE2D_DESC desc{width, height, 1, 1, DXGI_FORMAT_B8G8R8A8_UNORM, {1, 0},
            D3D11_USAGE_DEFAULT, D3D11_BIND_SHADER_RESOURCE | D3D11_BIND_RENDER_TARGET, 0,
            D3D11_RESOURCE_MISC_SHARED_NTHANDLE | D3D11_RESOURCE_MISC_SHARED_KEYEDMUTEX};
        device_check(producer.object->CreateTexture2D(&desc, nullptr, exported.put()), "shared_create");
        HANDLE raw{};
        device_check(exported.as<IDXGIResource1>()->CreateSharedHandle(
                     nullptr, DXGI_SHARED_RESOURCE_READ | DXGI_SHARED_RESOURCE_WRITE, nullptr, &raw),
                     "shared_handle");
        token.attach(raw);
        com_ptr<IDXGIFactory2> factory;
        device_check(adapter->GetParent(IID_PPV_ARGS(factory.put())), "dxgi_factory");
        LUID handle_luid{};
        device_check(factory->GetSharedResourceAdapterLuid(token.get(), &handle_luid), "shared_handle_luid");
        require(same_luid(handle_luid, receiver_desc.AdapterLuid), "shared_adapter_identity");
        device_check(receiver.object.as<ID3D11Device1>()->OpenSharedResource1(
                     token.get(), IID_PPV_ARGS(imported.put())), "shared_open");
        com_ptr<ID3D11Device> owner;
        imported->GetDevice(owner.put());
        stats.import_verified = owner.as<::IUnknown>().get() == receiver.object.as<::IUnknown>().get();
        require(stats.import_verified, "import_device_identity");
        outbound = exported.as<IDXGIKeyedMutex>();
        inbound = imported.as<IDXGIKeyedMutex>();
        desc.Usage = D3D11_USAGE_STAGING;
        desc.BindFlags = desc.MiscFlags = 0;
        desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
        device_check(receiver.object->CreateTexture2D(&desc, nullptr, staging.put()), "receiver_staging");
    }

    bool sample(ID3D11Texture2D& captured, unsigned pattern, unsigned& return_count) {
        {
            MutexLock write(*outbound, 0, "producer_acquire");
            producer.copy(*exported, captured, "producer_copy");
            write.release(1, "producer_release");
        }
        {
            MutexLock read(*inbound, 1, "receiver_acquire");
            receiver.copy(*staging, *imported, "receiver_copy");
            read.release(0, "receiver_release");
        }
        {
            MutexLock returned(*outbound, 0, "producer_return_acquire");
            returned.release(0, "producer_return_release");
        }
        ++return_count;

        D3D11_MAPPED_SUBRESOURCE mapped{};
        device_check(receiver.context->Map(staging.get(), 0, D3D11_MAP_READ,
                                          D3D11_MAP_FLAG_DO_NOT_WAIT, &mapped), "receiver_map");
        const bool valid = mapped.pData && mapped.RowPitch >= width * 4;
        const auto row = static_cast<const std::uint8_t*>(mapped.pData);
        const bool match = valid &&
            matches_pixel(row + mapped.RowPitch * (height / 2) + (width / 4) * 4, colors[pattern]) &&
            matches_pixel(row + mapped.RowPitch * (height / 2) + (width * 3 / 4) * 4, colors[pattern + 1]);
        receiver.context->Unmap(staging.get(), 0);
        require(valid, "readback_layout");
        return match;
    }
};

struct Capture {
    GraphicsCaptureItem item{nullptr};
    Direct3D11CaptureFramePool pool{nullptr};
    GraphicsCaptureSession session{nullptr};

    void open(Source& source, ID3D11Device& producer, Stats& stats, const char*& stage) {
        stage = "wgc_support";
        if (!GraphicsCaptureSession::IsSupported()) {
            throw Failure{"runner_unsupported", stage, HRESULT_FROM_WIN32(ERROR_NOT_SUPPORTED)};
        }
        source.verify();
        stage = "wgc_device";
        com_ptr<IDXGIDevice> dxgi;
        device_check(producer.QueryInterface(IID_PPV_ARGS(dxgi.put())), stage);
        com_ptr<::IInspectable> inspectable;
        device_check(CreateDirect3D11DeviceFromDXGIDevice(dxgi.get(), inspectable.put()), stage);
        stage = "wgc_create_for_window";
        auto interop = get_activation_factory<GraphicsCaptureItem, IGraphicsCaptureItemInterop>();
        const auto bind = [&] {
            source.verify();
            return interop->CreateForWindow(source.window, guid_of<GraphicsCaptureItem>(), put_abi(item));
        };
        stats.painted_before_bind = source.painted;
        stats.bind_initial = bind();
        if (stats.bind_initial == E_INVALIDARG) {
            // Retry the same HWND after a known paint and compositor barrier.
            // 同一 HWND 经过已知绘制和合成同步后重试。
            stage = "wgc_source_prime";
            source.paint(generations, stage);
            stats.present_flush = DwmFlush();
            RECT bounds{};
            stats.cloak_query = DwmGetWindowAttribute(source.window, DWMWA_CLOAKED,
                                                      &stats.cloak_flags, sizeof(stats.cloak_flags));
            stats.bounds_query = DwmGetWindowAttribute(source.window, DWMWA_EXTENDED_FRAME_BOUNDS,
                                                       &bounds, sizeof(bounds));
            stats.nonempty_bounds = stats.bounds_query == S_OK && !IsRectEmpty(&bounds);
            stats.compositor_frame_ready = stats.present_flush == S_OK && stats.cloak_query == S_OK &&
                !stats.cloak_flags && !IsIconic(source.window) && stats.nonempty_bounds;
            if (stats.compositor_frame_ready) {
                stage = "wgc_rebind_after_present";
                item = nullptr;
                stats.rebind_attempted = true;
                stats.bind_after_present = bind();
            }
            const HRESULT outcome = stats.rebind_attempted ? stats.bind_after_present : stats.bind_initial;
            if (outcome != S_OK) throw Failure{"probe_error", stage, outcome};
        } else {
            device_check(stats.bind_initial, stage);
        }
        const auto size = item.Size();
        require(size.Width == width && size.Height == height, "capture_item_extent");
        stage = "wgc_frame_pool";
        pool = Direct3D11CaptureFramePool::CreateFreeThreaded(inspectable.as<IDirect3DDevice>(),
                     DirectXPixelFormat::B8G8R8A8UIntNormalized, 2, size);
        stage = "wgc_session_properties";
        session = pool.CreateCaptureSession(item);
        session.IsCursorCaptureEnabled(false);
        session.IncludeSecondaryWindows(false);
        require(!session.IsCursorCaptureEnabled() && !session.IncludeSecondaryWindows() &&
                session.IsBorderRequired(), "capture_scope_properties");
        stage = "wgc_start";
        session.StartCapture();
    }

    void collect(Source& source, Shared& shared, Stats& stats, const char*& stage) {
        std::int64_t last{};
        for (unsigned pattern = 0; pattern < generations; ++pattern) {
            stage = "source_paint";
            const auto since = qpc_100ns();
            source.paint(pattern, stage);
            ++stats.painted;
            stage = "wgc_next_frame";
            const auto deadline = GetTickCount64() + 1800;
            bool matched = false;
            do {
                MSG message{};
                while (PeekMessageW(&message, source.window, 0, 0, PM_REMOVE)) DispatchMessageW(&message);
                source.verify();
                if (auto frame = pool.TryGetNextFrame()) {
                    ++stats.frames;
                    const auto stamp = frame.SystemRelativeTime().count();
                    if (stamp >= since && stamp > last) {
                        ++stats.fresh;
                        require(frame.ContentSize().Width == width && frame.ContentSize().Height == height,
                                "capture_frame_extent");
                        com_ptr<ID3D11Texture2D> texture;
                        device_check(frame.Surface().as<IDirect3DDxgiInterfaceAccess>()->GetInterface(
                                     IID_PPV_ARGS(texture.put())), "capture_surface");
                        D3D11_TEXTURE2D_DESC desc{};
                        texture->GetDesc(&desc);
                        require(desc.Width == width && desc.Height == height &&
                                desc.Format == DXGI_FORMAT_B8G8R8A8_UNORM && desc.ArraySize == 1 &&
                                desc.MipLevels == 1 && desc.SampleDesc.Count == 1, "capture_surface_layout");
                        matched = shared.sample(*texture, pattern, stats.returned);
                        if (matched) {
                            last = stamp;
                            ++stats.matched;
                        }
                    }
                    frame.Close();
                }
                if (!matched) Sleep(8);
            } while (!matched && GetTickCount64() < deadline);
            if (!matched) throw Failure{"inconclusive", "fresh_pattern_timeout", HRESULT_FROM_WIN32(ERROR_TIMEOUT)};
        }
    }

    bool close() {
        bool closed = true;
        if (session) {
            try { session.Close(); } catch (...) { closed = false; }
            session = nullptr;
        }
        if (pool) {
            try { pool.Close(); } catch (...) { closed = false; }
            pool = nullptr;
        }
        item = nullptr;
        return closed;
    }
};
} // namespace

int main() {
    std::array<wchar_t, 8> ci{};
    const DWORD ci_length = GetEnvironmentVariableW(L"GITHUB_ACTIONS", ci.data(), static_cast<DWORD>(ci.size()));
    Failure result{"probe_error", "runner_guard", E_ACCESSDENIED};
    Stats stats{};
    bool capture_closed{}, source_closed{}, resources_released{};
    if (ci_length == 4 && std::wcscmp(ci.data(), L"true") == 0) {
        Source source;
        Capture capture;
        const char* stage = "apartment";
        bool apartment{};
        {
            Shared shared;
            try {
                init_apartment();
                apartment = true;
                stage = "dpi_context";
                require(SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) != nullptr, stage);
                verify_input_desktop();
                stage = "devices_and_shared_texture";
                shared.init(stats);
                stage = "fixture_window";
                source.open();
                capture.open(source, *shared.producer.object, stats, stage);
                capture.collect(source, shared, stats, stage);
                require(stats.matched == generations && stats.returned >= stats.matched, "completion_counts");
                result = {"capability_pass", "complete", S_OK};
            } catch (const Failure& error) {
                result = error;
            } catch (const hresult_error& error) {
                const HRESULT hr = error.code();
                try { device_check(hr, stage); } catch (const Failure& failure) { result = failure; }
            } catch (...) {
                result = {"probe_error", stage, E_UNEXPECTED};
            }
            capture_closed = capture.close();
        }
        resources_released = true;
        source_closed = source.close();
        if (apartment) uninit_apartment();
        if (!capture_closed || !source_closed) result = {"probe_error", "cleanup", E_FAIL};
    }
    const auto flag = [](bool value) { return value ? "true" : "false"; };
    std::printf("{\"status\":\"%s\",\"stage\":\"%s\",\"hresult\":\"0x%08lX\","
        "\"producerLevel\":%u,\"receiverLevel\":%u,\"distinctDevices\":%s,\"sameAdapter\":%s,"
        "\"importVerified\":%s,\"adapterSoftwareFlag\":%s,\"painted\":%u,\"wgcFrames\":%u,"
        "\"freshFrames\":%u,\"matched\":%u,\"returned\":%u,\"captureClosed\":%s,"
        "\"sourceClosed\":%s,\"resourcesReleased\":%s,\"paintedBeforeBind\":%s,"
        "\"initialBindHresult\":\"0x%08lX\",\"presentFlushHresult\":\"0x%08lX\","
        "\"cloakQueryHresult\":\"0x%08lX\",\"boundsQueryHresult\":\"0x%08lX\","
        "\"cloakFlags\":%lu,\"nonemptyFrameBounds\":%s,"
        "\"compositorFrameReady\":%s,\"rebindAttempted\":%s,\"rebindHresult\":\"0x%08lX\"}\n",
        result.status, result.stage, static_cast<unsigned long>(result.code),
        static_cast<unsigned>(stats.producer_level), static_cast<unsigned>(stats.receiver_level),
        flag(stats.distinct_devices), flag(stats.same_adapter), flag(stats.import_verified),
        flag(stats.adapter_software), stats.painted, stats.frames, stats.fresh, stats.matched, stats.returned,
        flag(capture_closed), flag(source_closed), flag(resources_released), flag(stats.painted_before_bind),
        static_cast<unsigned long>(stats.bind_initial), static_cast<unsigned long>(stats.present_flush),
        static_cast<unsigned long>(stats.cloak_query), static_cast<unsigned long>(stats.bounds_query),
        stats.cloak_flags, flag(stats.nonempty_bounds),
        flag(stats.compositor_frame_ready), flag(stats.rebind_attempted),
        static_cast<unsigned long>(stats.bind_after_present));
    return std::strcmp(result.status, "capability_pass") == 0 ? 0 : 1;
}
