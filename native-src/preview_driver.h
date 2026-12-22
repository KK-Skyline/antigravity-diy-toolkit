#pragma once

#include "preview_capture.h"
#include "signature_verify.h"

#include <atomic>
#include <filesystem>
#include <mutex>
#include <string>
#include <thread>

namespace ag {

bool owns_preview_window(HWND window) noexcept;

// The host size for a workbench client area in physical pixels; throws when the client cannot cover a usable host.
// 工作台客户区（物理像素）对应的宿主尺寸；客户区放不下可用宿主时抛出异常。
SIZE preview_host_size(LONG client_width, LONG client_height);

struct PreviewLaunch {
    std::filesystem::path directory;
    std::filesystem::path executable;
    std::filesystem::path config;
    std::filesystem::path project;
    RECT reserved;
    HWND workbench;
    LUID adapter;
    int frame_rate;
    std::vector<AllowedSigner> signers;
};

struct PreviewStatus {
    enum Phase { starting, running, stopped, failed } phase;
    std::string error;
    bool cleanup_verified{};
    // The engine is halted while the workbench is away and carries on afterwards, so the owner need not close it.
    // 工作台离开期间引擎会停在原处，之后继续，所以所有者不必关闭它。
    bool pausable{};
};

class PreviewDriver {
public:
    explicit PreviewDriver(PreviewLaunch launch);
    ~PreviewDriver();
    PreviewDriver(const PreviewDriver&) = delete;
    PreviewDriver& operator=(const PreviewDriver&) = delete;

    PreviewStatus status() const;
    const PreviewStats& stats() const noexcept { return stats_; }
    std::optional<CaptureFrame> take();
    bool wait(DWORD milliseconds) const { return frames_.wait(milliseconds); }
    bool release(std::uint64_t sequence);
    void cancel();

private:
    // True when the workbench changed size and the preview must be rebuilt; false once the preview was cancelled.
    // 工作台尺寸改变、需要重建预览时为 true；预览被取消后为 false。
    bool cycle(const PreviewLaunch& launch, bool& clean, bool first);
    void run(const PreviewLaunch& launch);
    void complete(PreviewStatus status);
    void track_job(HANDLE job);

    PreviewStats stats_;
    SharedPreviewFrames frames_{stats_};
    std::atomic_bool cancelled_{};
    DeviceRecovery recovery_;
    mutable std::mutex mutex_;
    PreviewStatus status_{PreviewStatus::starting, {}};
    winrt::handle cancellable_job_;
    std::jthread worker_;
};

} // namespace ag
