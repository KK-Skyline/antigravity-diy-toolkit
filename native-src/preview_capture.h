#pragma once

#include "owned_preview.h"

#include <d3d11.h>
#include <winrt/Windows.Graphics.Capture.h>

#include <atomic>
#include <cstdint>
#include <deque>
#include <functional>
#include <memory>
#include <mutex>
#include <optional>

namespace ag {

// Counters read by the status call; they never carry window geometry or content.
// 供状态调用读取的计数器，不含窗口几何或画面内容。
struct PreviewStats {
    std::atomic<std::uint64_t> arrived{};       // frames the capture session announced
    std::atomic<std::uint64_t> pooled{};        // frames taken out of the frame pool
    std::atomic<std::uint64_t> published{};     // frames copied to a shared texture
    std::atomic<std::uint64_t> superseded{};    // pooled frames skipped because a newer one was waiting
    std::atomic<std::uint64_t> paced{};         // frames skipped to hold the selected rate
    std::atomic<std::uint64_t> busy{};          // frames skipped because the previous texture was still leased
    std::atomic<std::uint64_t> published_us{};  // total time spent in publish
    std::atomic<std::uint64_t> published_max_us{};
    std::atomic<std::uint64_t> copy_wait_us{};  // part of publish spent waiting for the GPU copy
    std::atomic<std::uint64_t> copy_wait_max_us{};
    std::atomic<std::uint64_t> leased{};        // textures returned by the consumer
    std::atomic<std::uint64_t> lease_us{};      // total time a texture stayed with the consumer
    std::atomic<std::uint64_t> lease_max_us{};
    std::atomic<std::uint64_t> take_us{};       // total publish-to-take latency
    std::atomic<std::uint64_t> take_max_us{};
    std::atomic<std::uint64_t> restarts{};      // sessions rebuilt after a geometry change
    std::atomic<std::uint64_t> unchecked_revocation{}; // staged executables accepted without revocation data
};

struct CaptureFrame {
    std::uint64_t sequence;
    std::int64_t source_time;
    int width;
    int height;
    HANDLE handle;
};

class SharedPreviewFrames {
public:
    explicit SharedPreviewFrames(PreviewStats& stats, std::size_t depth = 1);
    bool available() const;
    // Blocks until a frame is waiting or the stream ends; false means the timeout passed first.
    // 阻塞到有帧等待或流结束；返回 false 表示先超时。
    bool wait(DWORD milliseconds) const;
    void publish(ID3D11Device& device, ID3D11DeviceContext& context, ID3D11Texture2D& source,
                 std::int64_t source_time, const std::function<void()>& verify);
    std::optional<CaptureFrame> take();
    bool release(std::uint64_t sequence);
    void stop();

private:
    struct Entry {
        winrt::com_ptr<ID3D11Texture2D> texture;
        winrt::handle handle;
        CaptureFrame frame;
        bool issued{};
        std::int64_t published_at{};
        std::int64_t issued_at{};
    };

    PreviewStats& stats_;
    const std::size_t depth_;
    winrt::handle ready_;
    mutable std::mutex mutex_;
    std::deque<Entry> frames_;
    std::uint64_t sequence_{};
    std::int64_t last_time_{};
    bool stopped_{};
};

// Raised when the workbench no longer fits the running preview, so the owner rebuilds it at the new size.
// 工作台尺寸与当前预览不再匹配时抛出，由所有者按新尺寸重建。
struct GeometryChanged {};

class OwnedPreviewCapture {
public:
    OwnedPreviewCapture(OwnedPreview& source, HWND child, LUID adapter, SharedPreviewFrames& frames,
                        PreviewStats& stats, int frame_rate, std::function<bool()> is_admitted);
    OwnedPreviewCapture(const OwnedPreviewCapture&) = delete;
    OwnedPreviewCapture& operator=(const OwnedPreviewCapture&) = delete;
    void wait(DWORD milliseconds);
    void poll();
    // Ends this capture session only; the frame lease outlives it so a rebuilt session continues the same stream.
    // 只结束本次捕获会话；帧租约继续存在，重建的会话接续同一条流。
    void close();

private:
    struct Wake {
        winrt::handle event;
        std::atomic<std::uint64_t>* arrived;
    };

    OwnedPreview& source_;
    HWND child_;
    SharedPreviewFrames& frames_;
    PreviewStats& stats_;
    std::function<bool()> is_admitted_;
    std::int64_t interval_;
    std::int64_t last_published_{};
    std::shared_ptr<Wake> wake_;
    winrt::event_token arrived_token_{};

    winrt::com_ptr<ID3D11Device> device_;
    winrt::com_ptr<ID3D11DeviceContext> context_;
    winrt::Windows::Graphics::Capture::Direct3D11CaptureFramePool pool_{nullptr};
    winrt::Windows::Graphics::Capture::GraphicsCaptureSession session_{nullptr};
    int width_{}, height_{};
    std::int64_t last_time_{};

    void verify() const;
};

} // namespace ag
