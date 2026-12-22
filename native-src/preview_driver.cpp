#include "preview_driver.h"

#include <dwmapi.h>

#include <algorithm>
#include <array>
#include <cmath>
#include <optional>
#include <stdexcept>
#include <utility>
#include <vector>

namespace ag {
namespace {

void require(bool condition, const char* message) {
    if (!condition) throw std::runtime_error(message);
}

std::wstring desktop_name(HDESK desktop) {
    std::array<wchar_t, 256> name{};
    require(desktop && GetUserObjectInformationW(desktop, UOI_NAME, name.data(), sizeof(name), nullptr),
            "Could not verify the preview desktop");
    return name.data();
}

bool input_desktop() {
    const auto current = desktop_name(GetThreadDesktop(GetCurrentThreadId()));
    const auto desktop = OpenInputDesktop(0, FALSE, DESKTOP_READOBJECTS);
    if (!desktop) return false;
    bool same{};
    try { same = desktop_name(desktop) == current; }
    catch (...) { CloseDesktop(desktop); throw; }
    return CloseDesktop(desktop) && same;
}

bool contained(const RECT& inner, const RECT& outer) {
    return inner.left < inner.right && inner.top < inner.bottom && inner.left >= outer.left && inner.top >= outer.top &&
        inner.right <= outer.right && inner.bottom <= outer.bottom;
}

void pump() {
    MSG message{};
    while (PeekMessageW(&message, nullptr, 0, 0, PM_REMOVE)) DispatchMessageW(&message);
}

// The host sits directly beneath the workbench, so another foreground window never reaches it.
// 宿主紧贴在工作台窗口正下方，前景是其他窗口时也不会被它们干扰。
struct Placement {
    HWND workbench;
    SIZE size;
    SIZE pending{};
    ULONGLONG pending_since{};
    bool cloaked{};
};

// The host keeps this many physical pixels free inside the workbench client area on every side, so a moving window never exposes it.
// 宿主在工作台客户区内四周各留这么多物理像素，工作台移动时不会露出宿主。
constexpr LONG kInset = 16;
// A host that needs more room than this is rebuilt at once; the rest of a resize waits until the size holds still.
// 宿主需要的余量低于此值时立即重建；其余的尺寸变化等尺寸稳定后再处理。
constexpr LONG kSlack = 6;
constexpr LONG kLongestSide = 3840;
constexpr SIZE kFloor{320, 180};
constexpr ULONGLONG kResizeSettleMs = 700;
constexpr ULONGLONG kStartSettleMs = 400;

RECT frame_of(HWND window) {
    RECT frame{};
    if (FAILED(DwmGetWindowAttribute(window, DWMWA_EXTENDED_FRAME_BOUNDS, &frame, sizeof(frame))) &&
        !GetWindowRect(window, &frame)) throw std::runtime_error("Original preview workbench window is no longer available");
    return frame;
}

// The client area in physical screen pixels; this thread is per-monitor DPI aware, so no scaling is applied.
// 客户区的物理屏幕像素；本线程按显示器 DPI 感知，所以不再做缩放。
RECT client_of(HWND window) {
    RECT client{};
    POINT first{}, last{};
    if (!GetClientRect(window, &client)) throw std::runtime_error("Original preview workbench window is no longer available");
    first = {client.left, client.top};
    last = {client.right, client.bottom};
    if (!ClientToScreen(window, &first) || !ClientToScreen(window, &last)) {
        throw std::runtime_error("Original preview workbench window is no longer available");
    }
    return RECT{first.x, first.y, last.x, last.y};
}

// The preview renders at the size it is displayed: the client aspect, shrunk to leave the inset and capped at the longest side.
// 预览按显示尺寸渲染：保持客户区宽高比，留出内边距，并限制最长边。
SIZE fit_host(LONG client_width, LONG client_height) {
    const double width = static_cast<double>(client_width);
    const double height = static_cast<double>(client_height);
    if (width < 1 || height < 1) throw std::runtime_error("Original preview workbench window cannot cover the host");
    const double scale = std::min({(width - 2.0 * kInset) / width, (height - 2.0 * kInset) / height,
                                   static_cast<double>(kLongestSide) / std::max(width, height)});
    const SIZE size{static_cast<LONG>(std::lround(width * scale)), static_cast<LONG>(std::lround(height * scale))};
    if (scale <= 0 || size.cx < kFloor.cx || size.cy < kFloor.cy) {
        throw std::runtime_error("Original preview workbench window cannot cover the host");
    }
    return size;
}

SIZE host_size(const RECT& client) { return fit_host(client.right - client.left, client.bottom - client.top); }

// A cloaked host is composed for capture but never reaches the screen or the mouse, whatever the workbench does above it.
// 被隐去的宿主仍会合成以供捕获，但无论其上方的工作台如何变化，都不会出现在屏幕上或接收鼠标。
bool cloaked(HWND host) {
    DWORD state{};
    return SUCCEEDED(DwmGetWindowAttribute(host, DWMWA_CLOAKED, &state, sizeof(state))) && (state & DWM_CLOAKED_APP);
}

bool cloak(HWND host) {
    const BOOL on = TRUE;
    return SUCCEEDED(DwmSetWindowAttribute(host, DWMWA_CLOAK, &on, sizeof(on))) && cloaked(host);
}

// A cloaked host needs no room inside the workbench, so it takes the client aspect at the size of the display and stays put:
// a later resize only scales the page's canvas. Even moving the host makes the engine reload a web wallpaper.
// 被隐去的宿主不需要在工作台内留出空间，因此按客户区宽高比取显示器大小并固定不动：
// 之后调整窗口只会缩放页面画布。仅仅移动宿主也会让引擎重新加载网页壁纸。
RECT display_place(HWND workbench, const RECT& client) {
    MONITORINFO monitor{};
    monitor.cbSize = sizeof(monitor);
    require(GetMonitorInfoW(MonitorFromWindow(workbench, MONITOR_DEFAULTTOPRIMARY), &monitor),
            "Could not verify original preview physical coordinates");
    const double width = client.right - client.left;
    const double height = client.bottom - client.top;
    require(width >= 1 && height >= 1, "Original preview workbench window cannot cover the host");
    const double scale = std::min({(monitor.rcMonitor.right - monitor.rcMonitor.left) / width,
                                   (monitor.rcMonitor.bottom - monitor.rcMonitor.top) / height, kLongestSide / std::max(width, height)});
    const SIZE size{static_cast<LONG>(std::lround(width * scale)), static_cast<LONG>(std::lround(height * scale))};
    require(size.cx >= kFloor.cx && size.cy >= kFloor.cy, "Original preview workbench window cannot cover the host");
    const LONG left = (monitor.rcMonitor.left + monitor.rcMonitor.right - size.cx) / 2;
    const LONG top = (monitor.rcMonitor.top + monitor.rcMonitor.bottom - size.cy) / 2;
    return {left, top, left + size.cx, top + size.cy};
}

void require_owned(HWND workbench) {
    require(IsWindow(workbench) && owns_preview_window(workbench), "Original preview workbench window is no longer available");
}

bool shown(HWND workbench) {
    DWORD cloak{};
    return IsWindowVisible(workbench) && !IsIconic(workbench) &&
        !(SUCCEEDED(DwmGetWindowAttribute(workbench, DWMWA_CLOAKED, &cloak, sizeof(cloak))) && cloak);
}

// A workbench that is gone, minimized, hidden or cloaked would leave the host visible on its own, so it revokes admission.
// 工作台消失、最小化、隐藏或被 DWM 隐去时宿主会单独露出，所以撤销准入。
void require_workbench(HWND workbench) {
    require_owned(workbench);
    require(shown(workbench), "Original preview workbench window is minimized or hidden");
}

bool away(HWND workbench) { return !shown(workbench) || !input_desktop(); }

// Re-asserts position and z-order without activating anything; the host stays centred in the workbench client area.
// 重申位置与 Z 序且不激活任何窗口；宿主始终居中于工作台客户区内，被其覆盖。
void place_host(HWND host, Placement& place) {
    if (place.cloaked) {
        require(cloaked(host), "Original preview window is no longer admitted");
        if (!IsWindowVisible(host)) {
            SetWindowPos(host, place.workbench, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW);
        }
        return;
    }
    const auto client = client_of(place.workbench);
    const auto wanted = host_size(client);
    const LONG room_x = client.right - client.left - place.size.cx;
    const LONG room_y = client.bottom - client.top - place.size.cy;
    if (room_x < 2 * kSlack || room_y < 2 * kSlack) throw GeometryChanged{};
    if (wanted.cx != place.size.cx || wanted.cy != place.size.cy) {
        if (wanted.cx != place.pending.cx || wanted.cy != place.pending.cy) {
            place.pending = wanted;
            place.pending_since = GetTickCount64();
        } else if (GetTickCount64() - place.pending_since >= kResizeSettleMs) {
            throw GeometryChanged{};
        }
    } else {
        place.pending = {};
    }
    const POINT target{client.left + room_x / 2, client.top + room_y / 2};
    require(contained(RECT{target.x, target.y, target.x + place.size.cx, target.y + place.size.cy}, frame_of(place.workbench)),
            "Original preview workbench window cannot cover the host");
    const auto settled = [&] {
        RECT current{};
        if (!GetWindowRect(host, &current) || current.left != target.x || current.top != target.y ||
            current.right - current.left != place.size.cx || current.bottom - current.top != place.size.cy ||
            !IsWindowVisible(host)) return false;
        // The host's own owned windows (such as the default IME window) always sit just above it.
        // 宿主自己的被拥有窗口（如默认 IME 窗口）总是紧贴在它上方，需跳过。
        auto above = GetWindow(host, GW_HWNDPREV);
        while (above && GetWindow(above, GW_OWNER) == host) above = GetWindow(above, GW_HWNDPREV);
        return above == place.workbench;
    };
    for (int attempt = 0; attempt < 2 && !settled(); ++attempt) {
        require(SetWindowPos(host, place.workbench, target.x, target.y, 0, 0, SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW),
                "Could not place original preview window");
    }
    require(settled(), "Could not place original preview window");
}

// A moving workbench is followed from the system's own location events rather than the next poll, so the host never lags behind it.
// 工作台移动时由系统的位置事件驱动宿主跟随，而不是等下一次轮询，宿主因此不会落后于它。
struct Follow {
    HWND workbench;
    HWND host;
    SIZE size;
};
thread_local const Follow* following = nullptr;

void CALLBACK follow_workbench(HWINEVENTHOOK, DWORD event, HWND window, LONG object, LONG, DWORD, DWORD) noexcept {
    const auto* follow = following;
    if (!follow || event != EVENT_OBJECT_LOCATIONCHANGE || object != OBJID_WINDOW || window != follow->workbench) return;
    try {
        const auto client = client_of(follow->workbench);
        const LONG room_x = client.right - client.left - follow->size.cx;
        const LONG room_y = client.bottom - client.top - follow->size.cy;
        // Without the room to stay covered the polling path rebuilds the preview; this hook only follows.
        // 空间不够时由轮询路径重建预览；此钩子只负责跟随。
        if (room_x < 0 || room_y < 0) return;
        SetWindowPos(follow->host, follow->workbench, client.left + room_x / 2, client.top + room_y / 2, 0, 0,
                     SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW);
    } catch (...) {
    }
}

struct Hook {
    HWINEVENTHOOK handle{};
    Follow follow{};
    Hook(HWND workbench, HWND host, SIZE size) : follow{workbench, host, size} {
        DWORD process{};
        const auto thread = GetWindowThreadProcessId(workbench, &process);
        handle = SetWinEventHook(EVENT_OBJECT_LOCATIONCHANGE, EVENT_OBJECT_LOCATIONCHANGE, nullptr, follow_workbench,
                                 process, thread, WINEVENT_OUTOFCONTEXT);
        if (!handle) throw std::runtime_error("Could not place original preview window");
        following = &follow;
    }
    ~Hook() {
        following = nullptr;
        if (handle) UnhookWinEvent(handle);
    }
    Hook(const Hook&) = delete;
    Hook& operator=(const Hook&) = delete;
};

struct Host {
    HWND window{};
    ~Host() { if (window) DestroyWindow(window); }
    bool close() {
        if (!window) return true;
        if (!DestroyWindow(window)) return false;
        window = nullptr;
        return true;
    }
};

struct Apartment {
    Apartment() { winrt::init_apartment(winrt::apartment_type::multi_threaded); }
    ~Apartment() { winrt::uninit_apartment(); }
};

void check_staged_paths(const PreviewLaunch& launch) {
    const auto directory = std::filesystem::canonical(launch.directory);
    require(directory == launch.directory && directory.filename().wstring().starts_with(L"original-preview-"),
            "Original preview must use the isolated stage");
    const auto check = [&](const auto& file, const auto& expected) {
        require(file == expected && std::filesystem::is_regular_file(file) && std::filesystem::canonical(file) == file,
                "Original preview stage inputs changed");
    };
    check(launch.executable, directory / L"wallpaper64.exe");
    check(launch.config, directory / L"config.json");
    check(launch.project, directory / L"project" / L"project.json");
}

struct Cancelled {};
} // namespace

SIZE preview_host_size(LONG client_width, LONG client_height) { return fit_host(client_width, client_height); }

bool owns_preview_window(HWND window) noexcept {
    DWORD pid{};
    return window && GetWindowThreadProcessId(window, &pid) != 0 &&
        pid == GetCurrentProcessId() && GetAncestor(window, GA_ROOT) == window;
}

PreviewDriver::PreviewDriver(PreviewLaunch launch)
    : worker_([this, launch = std::move(launch)] { run(launch); }) {}

PreviewDriver::~PreviewDriver() { cancel(); }

PreviewStatus PreviewDriver::status() const {
    const std::lock_guard lock{mutex_};
    return status_;
}

std::optional<CaptureFrame> PreviewDriver::take() { return frames_.take(); }
bool PreviewDriver::release(std::uint64_t sequence) { return frames_.release(sequence); }

void PreviewDriver::cancel() {
    cancelled_.store(true);
    frames_.stop();
    const std::lock_guard lock{mutex_};
    if (cancellable_job_) TerminateJobObject(cancellable_job_.get(), 0);
}

void PreviewDriver::complete(PreviewStatus status) {
    frames_.stop();
    const std::lock_guard lock{mutex_};
    cancellable_job_.close();
    status_ = std::move(status);
}

void PreviewDriver::track_job(HANDLE job) {
    const std::lock_guard lock{mutex_};
    if (cancelled_.load()) throw Cancelled{};
    HANDLE copy{};
    const auto process = GetCurrentProcess();
    require(DuplicateHandle(process, job, process, &copy, JOB_OBJECT_TERMINATE, FALSE, 0),
            "Could not retain original preview cancellation");
    cancellable_job_.attach(copy);
}

bool PreviewDriver::cycle(const PreviewLaunch& launch, bool& clean, bool first) {
    Placement place{launch.workbench, {}};
    try {
        require_workbench(launch.workbench);
        place.size = host_size(client_of(launch.workbench));
        if (!first) {
            // A rebuilt preview waits for the new workbench size to hold still, so a drag does not restart it repeatedly.
            // 重建的预览先等新的工作台尺寸稳定，避免拖动过程中反复重启。
            SIZE seen{};
            ULONGLONG since{};
            for (;;) {
                if (cancelled_.load()) throw Cancelled{};
                pump();
                require_workbench(launch.workbench);
                require(input_desktop(), "Original preview input desktop is no longer available");
                const auto current = host_size(client_of(launch.workbench));
                if (current.cx != seen.cx || current.cy != seen.cy) {
                    seen = current;
                    since = GetTickCount64();
                } else if (GetTickCount64() - since >= kStartSettleMs) {
                    break;
                }
                Sleep(20);
            }
            place.size = seen;
        }

        Host host;
        bool live{};
        const auto admitted = [&] {
            if (cancelled_.load()) return false;
            pump();
            if (live && place.cloaked) {
                // The workbench can leave at any moment, so a single look decides between pausing and carrying on.
                // 工作台随时可能离开，因此只用一次判断来决定暂停还是继续。
                require_owned(launch.workbench);
                if (away(launch.workbench)) throw WorkbenchAway{};
            } else {
                require_workbench(launch.workbench);
                // Locking the session, a UAC prompt or sleep moves input elsewhere; this is reported on its own so it can be retried.
                // 锁屏、UAC 提示或睡眠会让输入桌面离开；单独报告以便之后重试。
                require(input_desktop(), "Original preview input desktop is no longer available");
            }
            if (host.window) place_host(host.window, place);
            return true;
        };
        require(admitted(), "Original preview window is not admitted");

        host.window = CreateWindowExW(WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE, L"STATIC", nullptr, WS_POPUP,
            0, 0, place.size.cx, place.size.cy, nullptr, nullptr, GetModuleHandleW(nullptr), nullptr);
        require(host.window != nullptr, "Could not create original preview window");
        clean = false;
        if (cloak(host.window)) {
            const auto target = display_place(launch.workbench, client_of(launch.workbench));
            place.size = {target.right - target.left, target.bottom - target.top};
            require(SetWindowPos(host.window, nullptr, target.left, target.top, place.size.cx, place.size.cy, SWP_NOZORDER | SWP_NOACTIVATE),
                    "Could not place original preview window");
            place.cloaked = true;
        }
        require(admitted(), "Original preview window is not admitted");
        std::optional<Hook> hook;
        if (!place.cloaked) hook.emplace(launch.workbench, host.window, place.size);

        const std::wstring quote(1, L'"');
        const auto command = quote + launch.executable.wstring() + quote + L" -screensaver -host " +
            std::to_wstring(reinterpret_cast<std::uintptr_t>(host.window)) + L" -preview";
        OwnedPreview source{host.window, launch.executable, command};
        try {
            track_job(source.job());
            require(admitted(), "Original preview window changed before launch");
            source.resume();
            HWND child{};
            ULONGLONG bound_at{};
            const auto deadline = GetTickCount64() + 8000;
            while (GetTickCount64() < deadline) {
                if (cancelled_.load()) throw Cancelled{};
                require(admitted(), "Original preview window is no longer admitted");
                const auto observed = source.source();
                if (child) {
                    require(observed == child, "Original preview child changed before capture");
                    if (GetTickCount64() - bound_at >= 1800) break;
                } else if (observed) {
                    child = observed;
                    bound_at = GetTickCount64();
                }
                Sleep(12);
            }
            require(child && GetTickCount64() - bound_at >= 1800, "Original preview child did not start");
            Apartment apartment;
            OwnedPreviewCapture capture(source, child, launch.adapter, frames_, stats_, launch.frame_rate, admitted);
            {
                const std::lock_guard lock{mutex_};
                status_ = {PreviewStatus::running, {}, false, place.cloaked};
            }
            live = true;
            // The engine is halted where it stands while the workbench is away, and carries on from there.
            // 工作台离开期间引擎停在原处，返回后从原处继续。
            struct {
                PreviewDriver& self;
                const PreviewLaunch& launch;
                const Placement& place;
                OwnedPreview& source;
                OwnedPreviewCapture& capture;
                bool cancelled() const { return self.cancelled_.load(); }
                bool away() const { return place.cloaked && ag::away(launch.workbench); }
                void freeze() {
                    source.freeze();
                    ++self.stats_.pauses;
                }
                void idle() const {
                    pump();
                    require_owned(launch.workbench);
                    Sleep(15);
                }
                void thaw() { source.thaw(); }
                ULONGLONG now() const { return GetTickCount64(); }
                // The capture wakes on each frame; the timeout keeps revocation checks running while the scene is idle.
                // 捕获随每一帧唤醒；超时则保证场景静止时仍会检查撤销条件。
                void wait() { capture.wait(8); }
                void poll() { capture.poll(); }
                void close() { capture.close(); }
            } preview{*this, launch, place, source, capture};
            capture_while_present(preview, recovery_);
        } catch (...) {
            source.stop();
            require(host.close(), "Could not release original preview window");
            clean = true;
            if (cancelled_.load()) throw Cancelled{};
            throw;
        }
        source.stop();
        require(host.close(), "Could not release original preview window");
        return false;
    } catch (const GeometryChanged&) {
        ++stats_.restarts;
        return true;
    }
}

void PreviewDriver::run(const PreviewLaunch& launch) {
    bool clean = true;
    try {
        if (cancelled_.load()) throw Cancelled{};
        require(input_desktop(), "Original preview requires the admitted input desktop");
        require(owns_preview_window(launch.workbench), "Original preview requires an owned workbench window");
        check_staged_paths(launch);
        require(SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) != nullptr,
                "Could not verify original preview physical coordinates");
        MONITORINFO monitor{};
        monitor.cbSize = sizeof(monitor);
        const auto display = MonitorFromRect(&launch.reserved, MONITOR_DEFAULTTONULL);
        require(GetSystemMetrics(SM_CMONITORS) == 1 && display && GetMonitorInfoW(display, &monitor) &&
                contained(launch.reserved, monitor.rcWork) &&
                launch.reserved.right - launch.reserved.left == 512 && launch.reserved.bottom - launch.reserved.top == 360,
                "Original preview reservation is not valid");
        require(launch.frame_rate >= 1 && launch.frame_rate <= 240, "Original preview frame rate is not valid");
        {
            // The staged executables stay locked for the whole preview, so what was verified is what runs.
            // 暂存的可执行文件在整个预览期间保持锁定，被校验的就是实际运行的。
            const StageLock locks(launch.directory, launch.signers);
            stats_.unchecked_revocation = locks.summary().unchecked_revocation;
            for (bool first = true; cycle(launch, clean, first); first = false) {}
        }
        complete({PreviewStatus::stopped, {}, true});
    } catch (const Cancelled&) {
        complete({PreviewStatus::stopped, {}, clean});
    } catch (const winrt::hresult_error&) {
        complete({PreviewStatus::failed, "Original preview Windows API failed", clean});
    } catch (const std::filesystem::filesystem_error&) {
        complete({PreviewStatus::failed, "Original preview stage is unavailable", clean});
    } catch (const std::exception& error) {
        complete({PreviewStatus::failed, error.what(), clean});
    } catch (...) {
        complete({PreviewStatus::failed, "Original preview failed", clean});
    }
}

} // namespace ag
