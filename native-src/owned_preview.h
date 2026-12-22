#pragma once

#include "preview_pause.h"

#include <windows.h>

#include <filesystem>
#include <string>

namespace ag {

class OwnedPreview {
public:
    OwnedPreview(HWND host, const std::filesystem::path& executable, std::wstring command);
    ~OwnedPreview() noexcept;
    OwnedPreview(const OwnedPreview&) = delete;
    OwnedPreview& operator=(const OwnedPreview&) = delete;

    void resume();
    HWND source() const;
    HANDLE job() const noexcept { return job_; }
    bool matches(HWND window) const;
    void stop();
    void freeze() { pause_.freeze(job_); }
    void thaw() { pause_.thaw(); }

private:
    HWND host_{};
    HANDLE job_{};
    HANDLE process_{};
    HANDLE thread_{};
    DWORD pid_{};
    bool resumed_{};
    JobPause pause_;

    void close_handles() noexcept;
    bool host_is_owned() const noexcept;
    bool stopped() const;
};

} // namespace ag
