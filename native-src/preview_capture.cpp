#include "preview_capture.h"

#include <Windows.Graphics.Capture.Interop.h>
#include <dxgi1_4.h>
#include <windows.graphics.directx.direct3d11.interop.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Graphics.DirectX.Direct3D11.h>

#include <algorithm>
#include <exception>
#include <stdexcept>
#include <utility>

namespace ag {
namespace {

std::int64_t now_us() {
    static const auto frequency = [] { LARGE_INTEGER value; QueryPerformanceFrequency(&value); return value.QuadPart; }();
    LARGE_INTEGER counter;
    QueryPerformanceCounter(&counter);
    return counter.QuadPart * 1000000 / frequency;
}

void raise_max(std::atomic<std::uint64_t>& slot, std::uint64_t value) {
    auto seen = slot.load();
    while (value > seen && !slot.compare_exchange_weak(seen, value)) {}
}

} // namespace

SharedPreviewFrames::SharedPreviewFrames(PreviewStats& stats, std::size_t depth) : stats_(stats), depth_(depth) {
    ready_.attach(CreateEventW(nullptr, TRUE, FALSE, nullptr));
    if (!ready_) throw std::runtime_error("Original preview capture is unavailable");
}

bool SharedPreviewFrames::wait(DWORD milliseconds) const {
    return WaitForSingleObject(ready_.get(), milliseconds) == WAIT_OBJECT_0;
}

bool SharedPreviewFrames::available() const {
    const std::lock_guard lock{mutex_};
    return !stopped_ && frames_.size() < depth_;
}

void SharedPreviewFrames::publish(ID3D11Device& device, ID3D11DeviceContext& context, ID3D11Texture2D& source,
                                  std::int64_t source_time, const std::function<void()>& verify) {
    const auto started = now_us();
    {
        const std::lock_guard lock{mutex_};
        if (stopped_ || frames_.size() >= depth_ || source_time <= last_time_) {
            throw std::logic_error("Invalid original preview frame lease");
        }
    }

    D3D11_TEXTURE2D_DESC description{};
    source.GetDesc(&description);
    if (!description.Width || !description.Height || description.Width > 16384 || description.Height > 16384 ||
        description.ArraySize != 1 || description.MipLevels != 1 ||
        description.SampleDesc.Count != 1 || description.Format != DXGI_FORMAT_B8G8R8A8_UNORM) {
        throw std::runtime_error("Invalid preview capture texture");
    }

    description.BindFlags = D3D11_BIND_SHADER_RESOURCE | D3D11_BIND_RENDER_TARGET;
    description.CPUAccessFlags = 0;
    description.Usage = D3D11_USAGE_DEFAULT;
    description.MiscFlags = D3D11_RESOURCE_MISC_SHARED_NTHANDLE | D3D11_RESOURCE_MISC_SHARED_KEYEDMUTEX;
    Entry next{};
    winrt::check_hresult(device.CreateTexture2D(&description, nullptr, next.texture.put()));
    auto mutex = next.texture.as<IDXGIKeyedMutex>();
    if (mutex->AcquireSync(0, 250) != S_OK) throw std::runtime_error("Original preview texture was not ready to copy");
    std::int64_t waited{};
    try {
        // Electron may open the texture on a different device immediately after publication.
        // 纹理发布后 Electron 可能立刻在另一设备上打开，复制必须先完成。
        D3D11_QUERY_DESC event{D3D11_QUERY_EVENT, 0};
        winrt::com_ptr<ID3D11Query> completion;
        winrt::check_hresult(device.CreateQuery(&event, completion.put()));
        context.CopyResource(next.texture.get(), &source);
        context.End(completion.get());
        context.Flush();
        const auto wait_from = now_us();
        const auto deadline = GetTickCount64() + 750;
        // A copy finishes within a fraction of a millisecond; Sleep(1) would round up to a whole timer tick.
        // 复制通常不到一毫秒完成；Sleep(1) 会被取整到整个时钟周期，所以先自旋再让出时间片。
        for (int spins = 0;; ++spins) {
            const auto result = context.GetData(completion.get(), nullptr, 0, D3D11_ASYNC_GETDATA_DONOTFLUSH);
            if (result == S_OK) break;
            winrt::check_hresult(result);
            if (GetTickCount64() >= deadline) throw std::runtime_error("Original preview texture copy did not complete");
            if (spins < 2000) YieldProcessor();
            else SwitchToThread();
        }
        waited = now_us() - wait_from;
    } catch (...) {
        mutex->ReleaseSync(0);
        throw;
    }
    winrt::check_hresult(mutex->ReleaseSync(0));

    HANDLE handle{};
    winrt::check_hresult(next.texture.as<IDXGIResource1>()->CreateSharedHandle(nullptr, DXGI_SHARED_RESOURCE_READ,
                                                                              nullptr, &handle));
    next.handle.attach(handle);
    verify();
    {
        const std::lock_guard lock{mutex_};
        if (stopped_ || frames_.size() >= depth_ || source_time <= last_time_) {
            throw std::logic_error("Original preview frame lease changed");
        }
        next.frame = {++sequence_, source_time, static_cast<int>(description.Width), static_cast<int>(description.Height), handle};
        next.published_at = now_us();
        last_time_ = source_time;
        frames_.push_back(std::move(next));
        SetEvent(ready_.get());
    }
    const std::uint64_t total = static_cast<std::uint64_t>(now_us() - started);
    stats_.published++;
    stats_.published_us += total;
    raise_max(stats_.published_max_us, total);
    stats_.copy_wait_us += static_cast<std::uint64_t>(waited);
    raise_max(stats_.copy_wait_max_us, static_cast<std::uint64_t>(waited));
}

std::optional<CaptureFrame> SharedPreviewFrames::take() {
    const std::lock_guard lock{mutex_};
    if (stopped_) return std::nullopt;
    for (auto& entry : frames_) {
        if (entry.issued) continue;
        entry.issued = true;
        entry.issued_at = now_us();
        const auto latency = static_cast<std::uint64_t>(entry.issued_at - entry.published_at);
        stats_.take_us += latency;
        raise_max(stats_.take_max_us, latency);
        const auto frame = entry.frame;
        if (std::none_of(frames_.begin(), frames_.end(), [](const Entry& other) { return !other.issued; })) {
            ResetEvent(ready_.get());
        }
        return frame;
    }
    ResetEvent(ready_.get());
    return std::nullopt;
}

bool SharedPreviewFrames::release(std::uint64_t sequence) {
    const std::lock_guard lock{mutex_};
    const auto found = std::find_if(frames_.begin(), frames_.end(), [&](const Entry& entry) {
        return entry.issued && entry.frame.sequence == sequence;
    });
    if (found == frames_.end()) return false;
    const auto held = static_cast<std::uint64_t>(now_us() - found->issued_at);
    stats_.leased++;
    stats_.lease_us += held;
    raise_max(stats_.lease_max_us, held);
    frames_.erase(found);
    return true;
}

void SharedPreviewFrames::stop() {
    const std::lock_guard lock{mutex_};
    stopped_ = true;
    std::erase_if(frames_, [](const Entry& entry) { return !entry.issued; });
    SetEvent(ready_.get());
}

void OwnedPreviewCapture::verify() const {
    if (!is_admitted_ || !is_admitted_() || !source_.matches(child_)) {
        throw std::runtime_error("Original preview capture has no admitted source");
    }
}

bool OwnedPreviewCapture::device_lost() const {
    return device_ && recoverable_device_loss(device_->GetDeviceRemovedReason());
}

OwnedPreviewCapture::OwnedPreviewCapture(OwnedPreview& source, HWND child, LUID adapter, SharedPreviewFrames& frames,
                                         PreviewStats& stats, int frame_rate, std::function<bool()> is_admitted)
    : source_(source), child_(child), frames_(frames), stats_(stats), is_admitted_(std::move(is_admitted)),
      interval_(10'000'000 / std::clamp(frame_rate, 1, 240)) {
    using namespace winrt::Windows::Graphics::Capture;
    using winrt::Windows::Graphics::DirectX::DirectXPixelFormat;
    using winrt::Windows::Graphics::DirectX::Direct3D11::IDirect3DDevice;

    verify();
    if (!GraphicsCaptureSession::IsSupported()) throw std::runtime_error("Original preview capture is unavailable");

    winrt::com_ptr<IDXGIFactory4> factory;
    winrt::check_hresult(CreateDXGIFactory1(__uuidof(IDXGIFactory4), factory.put_void()));
    winrt::com_ptr<IDXGIAdapter1> selected;
    const auto found = factory->EnumAdapterByLuid(adapter, __uuidof(IDXGIAdapter1), selected.put_void());
    // A driver restart gives the same GPU a new identity, which only a new admission can confirm.
    // 驱动重启会让同一块 GPU 换用新标识，只有重新准入才能确认。
    if (found == DXGI_ERROR_NOT_FOUND) throw DeviceLost{};
    winrt::check_hresult(found);
    DXGI_ADAPTER_DESC1 gpu{};
    winrt::check_hresult(selected->GetDesc1(&gpu));
    if (gpu.Flags & DXGI_ADAPTER_FLAG_SOFTWARE) throw std::runtime_error("Original preview requires the admitted GPU");
    winrt::check_hresult(D3D11CreateDevice(selected.get(), D3D_DRIVER_TYPE_UNKNOWN, nullptr,
        D3D11_CREATE_DEVICE_BGRA_SUPPORT, nullptr, 0, D3D11_SDK_VERSION, device_.put(), nullptr, context_.put()));

    winrt::com_ptr<IInspectable> inspectable;
    winrt::check_hresult(CreateDirect3D11DeviceFromDXGIDevice(device_.as<IDXGIDevice>().get(), inspectable.put()));
    const auto interop = winrt::get_activation_factory<GraphicsCaptureItem, IGraphicsCaptureItemInterop>();
    const auto host = GetAncestor(child_, GA_PARENT);
    RECT extent{};
    if (!GetWindowRect(host, &extent)) throw std::runtime_error("Could not check original preview capture size");
    verify();
    GraphicsCaptureItem item{nullptr};
    winrt::check_hresult(interop->CreateForWindow(host, winrt::guid_of<IGraphicsCaptureItem>(), winrt::put_abi(item)));
    const auto size = item.Size();
    if (size.Width < 1 || size.Height < 1 || size.Width > 16384 || size.Height > 16384 ||
        size.Width != extent.right - extent.left || size.Height != extent.bottom - extent.top) {
        throw std::runtime_error("Original preview capture geometry changed");
    }
    width_ = size.Width;
    height_ = size.Height;
    wake_ = std::make_shared<Wake>();
    wake_->event.attach(CreateEventW(nullptr, FALSE, FALSE, nullptr));
    wake_->arrived = &stats_.arrived;
    if (!wake_->event) throw std::runtime_error("Original preview capture is unavailable");
    pool_ = Direct3D11CaptureFramePool::CreateFreeThreaded(inspectable.as<IDirect3DDevice>(),
        DirectXPixelFormat::B8G8R8A8UIntNormalized, 3, size);
    // The handler only signals, so the capture thread wakes on the frame instead of on a timer tick.
    // 回调只发信号，捕获线程因帧到达而唤醒，而不是等待定时器节拍。
    arrived_token_ = pool_.FrameArrived([wake = wake_](auto&&, auto&&) {
        ++*wake->arrived;
        SetEvent(wake->event.get());
    });
    session_ = pool_.CreateCaptureSession(item);
    session_.IsCursorCaptureEnabled(false);
    session_.IncludeSecondaryWindows(false);
    if (session_.IsCursorCaptureEnabled() || session_.IncludeSecondaryWindows() || !session_.IsBorderRequired()) {
        throw std::runtime_error("Original preview capture could not use the isolated settings");
    }
    try {
        session_.MinUpdateInterval(winrt::Windows::Foundation::TimeSpan{interval_});
    } catch (const winrt::hresult_error&) {
        // Older systems lack the property; pacing in poll() still holds the rate.
        // 旧系统没有该属性；poll() 中的节奏控制仍会限速。
    }
    verify();
    session_.StartCapture();
}

void OwnedPreviewCapture::wait(DWORD milliseconds) {
    if (!wake_) return;
    // Window messages are dispatched while waiting, so the workbench-following hook runs the moment the workbench moves.
    // 等待期间照常分发窗口消息，工作台一移动，跟随钩子就会立即执行。
    const auto end = GetTickCount64() + milliseconds;
    for (;;) {
        const auto now = GetTickCount64();
        const DWORD remaining = now >= end ? 0 : static_cast<DWORD>(end - now);
        HANDLE event = wake_->event.get();
        const auto result = MsgWaitForMultipleObjects(1, &event, FALSE, remaining, QS_ALLINPUT);
        if (result != WAIT_OBJECT_0 + 1) return;
        MSG message{};
        while (PeekMessageW(&message, nullptr, 0, 0, PM_REMOVE)) DispatchMessageW(&message);
    }
}

void OwnedPreviewCapture::poll() try {
    using ::Windows::Graphics::DirectX::Direct3D11::IDirect3DDxgiInterfaceAccess;
    if (!session_) return;
    verify();
    // A lost device may simply stop delivering frames, so it is asked rather than waited for.
    // 设备失效后可能只是不再送来帧，因此主动查询而不是等待。
    if (device_lost()) throw DeviceLost{};
    // Only the newest queued frame is worth showing; older ones are returned to the pool at once.
    // 只有最新的排队帧值得显示；较旧的立即还给帧池。
    winrt::Windows::Graphics::Capture::Direct3D11CaptureFrame frame{nullptr};
    while (auto next = pool_.TryGetNextFrame()) {
        ++stats_.pooled;
        if (frame) {
            ++stats_.superseded;
            frame.Close();
        }
        frame = std::move(next);
    }
    if (!frame) return;
    const auto timestamp = frame.SystemRelativeTime().count();
    if (timestamp > last_time_) {
        const auto size = frame.ContentSize();
        if (size.Width != width_ || size.Height != height_) throw std::runtime_error("Original preview source extent changed");
        last_time_ = timestamp;
        if (last_published_ && timestamp - last_published_ < interval_ * 3 / 4) {
            ++stats_.paced;
        } else if (!frames_.available()) {
            ++stats_.busy;
        } else {
            const auto access = frame.Surface().as<IDirect3DDxgiInterfaceAccess>();
            winrt::com_ptr<ID3D11Texture2D> texture;
            winrt::check_hresult(access->GetInterface(winrt::guid_of<ID3D11Texture2D>(), texture.put_void()));
            D3D11_TEXTURE2D_DESC actual{};
            texture->GetDesc(&actual);
            if (actual.Width != static_cast<UINT>(width_) || actual.Height != static_cast<UINT>(height_)) {
                throw std::runtime_error("Original preview texture dimensions changed");
            }
            verify();
            frames_.publish(*device_, *context_, *texture, timestamp, [this] { verify(); });
            last_published_ = timestamp;
        }
    }
    frame.Close();
} catch (const WorkbenchAway&) {
    throw;
} catch (const winrt::hresult_error&) {
    const bool lost = device_lost();
    close();
    if (lost) throw DeviceLost{};
    throw;
} catch (...) {
    close();
    throw;
}

void OwnedPreviewCapture::close() {
    std::exception_ptr failure;
    auto session = std::exchange(session_, nullptr);
    auto pool = std::exchange(pool_, nullptr);
    try { if (pool && arrived_token_) pool.FrameArrived(std::exchange(arrived_token_, {})); } catch (...) { failure = std::current_exception(); }
    try { if (session) session.Close(); } catch (...) { if (!failure) failure = std::current_exception(); }
    try { if (pool) pool.Close(); } catch (...) { if (!failure) failure = std::current_exception(); }
    if (failure) std::rethrow_exception(failure);
}

} // namespace ag
