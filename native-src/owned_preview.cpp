#include "owned_preview.h"

#include <algorithm>
#include <array>
#include <cwctype>
#include <stdexcept>
#include <string_view>
#include <vector>

namespace ag {
namespace {

bool same_name(std::wstring_view left, std::wstring_view right) {
    return left.size() == right.size() && std::equal(left.begin(), left.end(), right.begin(),
        [](wchar_t a, wchar_t b) { return std::towupper(a) == std::towupper(b); });
}

// The engine gets what Windows and its own profile paths need, and a PATH of system directories only, so a DLL it no longer
// finds in the stage cannot be satisfied from a directory the user's PATH names.
// 引擎只获得 Windows 与其用户目录所需的变量，以及仅含系统目录的 PATH；这样缺失的 DLL 不会从用户 PATH 里的目录被补上。
std::vector<wchar_t> sanitized_environment() {
    static constexpr std::array<std::wstring_view, 24> kept{
        L"SystemRoot", L"SystemDrive", L"windir", L"TEMP", L"TMP", L"USERPROFILE", L"APPDATA", L"LOCALAPPDATA", L"ProgramData",
        L"ProgramFiles", L"ProgramFiles(x86)", L"ProgramW6432", L"CommonProgramFiles", L"CommonProgramFiles(x86)",
        L"CommonProgramW6432", L"COMPUTERNAME", L"USERNAME", L"USERDOMAIN", L"HOMEDRIVE", L"HOMEPATH",
        L"PROCESSOR_ARCHITECTURE", L"NUMBER_OF_PROCESSORS", L"PUBLIC", L"ALLUSERSPROFILE"};
    std::vector<std::wstring> entries;
    std::wstring root;
    if (auto* block = GetEnvironmentStringsW()) {
        for (const wchar_t* item = block; *item; item += std::wcslen(item) + 1) {
            const std::wstring_view text{item};
            const auto split = text.find(L'=', 1);
            if (split == std::wstring_view::npos) continue;
            const auto name = text.substr(0, split);
            if (same_name(name, L"SystemRoot")) root = text.substr(split + 1);
            if (std::any_of(kept.begin(), kept.end(), [&](std::wstring_view allowed) { return same_name(name, allowed); })) {
                entries.emplace_back(text);
            }
        }
        FreeEnvironmentStringsW(block);
    }
    if (root.empty()) throw std::runtime_error("Could not create the suspended preview process");
    entries.push_back(L"PATH=" + root + L"\\System32;" + root + L";" + root + L"\\System32\\Wbem");
    std::sort(entries.begin(), entries.end(), [](const std::wstring& a, const std::wstring& b) {
        return _wcsicmp(a.c_str(), b.c_str()) < 0;
    });
    std::vector<wchar_t> block;
    for (const auto& entry : entries) {
        block.insert(block.end(), entry.begin(), entry.end());
        block.push_back(L'\0');
    }
    block.push_back(L'\0');
    return block;
}

} // namespace

OwnedPreview::OwnedPreview(HWND host, const std::filesystem::path& executable, std::wstring command)
    : host_(host) {
    if (!host_is_owned() || !executable.is_absolute() || command.empty()) {
        throw std::invalid_argument("Owned preview requires a local host and an exact executable");
    }
    const auto directory = executable.parent_path();
    job_ = CreateJobObjectW(nullptr, nullptr);
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    if (!job_ || !SetInformationJobObject(job_, JobObjectExtendedLimitInformation, &limits, sizeof(limits))) {
        close_handles();
        throw std::runtime_error("Could not create the owned preview job");
    }

    STARTUPINFOW startup{};
    startup.cb = sizeof(startup);
    PROCESS_INFORMATION child{};
    auto environment = sanitized_environment();
    if (!CreateProcessW(executable.c_str(), command.data(), nullptr, nullptr, FALSE,
                        CREATE_SUSPENDED | CREATE_NO_WINDOW | CREATE_UNICODE_ENVIRONMENT, environment.data(), directory.c_str(),
                        &startup, &child)) {
        close_handles();
        throw std::runtime_error("Could not create the suspended preview process");
    }
    process_ = child.hProcess;
    thread_ = child.hThread;
    pid_ = child.dwProcessId;
    if (!AssignProcessToJobObject(job_, process_)) {
        const bool killed = TerminateProcess(process_, 1) && WaitForSingleObject(process_, 1000) == WAIT_OBJECT_0;
        close_handles();
        if (!killed) throw std::runtime_error("Could not stop the unassigned preview process");
        throw std::runtime_error("Could not assign the preview process to its job");
    }
}

OwnedPreview::~OwnedPreview() noexcept {
    close_handles();
}

void OwnedPreview::close_handles() noexcept {
    pause_.close();
    if (job_) CloseHandle(job_);
    if (thread_) CloseHandle(thread_);
    if (process_) CloseHandle(process_);
    job_ = thread_ = process_ = nullptr;
}

bool OwnedPreview::host_is_owned() const noexcept {
    DWORD owner{};
    return host_ && GetWindowThreadProcessId(host_, &owner) == GetCurrentThreadId() &&
        owner == GetCurrentProcessId() && GetAncestor(host_, GA_ROOT) == host_;
}

void OwnedPreview::resume() {
    if (!thread_ || resumed_ || !host_is_owned() || !IsWindowVisible(host_)) {
        throw std::logic_error("Owned preview host is no longer ready");
    }
    if (ResumeThread(thread_) != 1) throw std::runtime_error("Could not resume the owned preview process");
    CloseHandle(thread_);
    thread_ = nullptr;
    resumed_ = true;
}

HWND OwnedPreview::source() const {
    if (!resumed_ || !process_ || WaitForSingleObject(process_, 0) != WAIT_TIMEOUT || !host_is_owned() ||
        !IsWindowVisible(host_)) {
        throw std::runtime_error("The owned preview process or host is no longer active");
    }
    HWND match = nullptr;
    for (HWND child = GetWindow(host_, GW_CHILD); child; child = GetWindow(child, GW_HWNDNEXT)) {
        DWORD owner{};
        const auto thread = GetWindowThreadProcessId(child, &owner);
        if (!thread || GetAncestor(child, GA_PARENT) != host_ || owner != pid_ ||
            !(GetWindowLongPtrW(child, GWL_STYLE) & WS_CHILD)) {
            throw std::runtime_error("The preview host has an unexpected direct child");
        }
        if (match) throw std::runtime_error("The preview host has more than one source window");
        match = child;
    }
    if (!match || !IsWindowVisible(match)) return nullptr;
    RECT target{};
    RECT actual{};
    if (!GetClientRect(host_, &target)) throw std::runtime_error("Could not check the owned preview extent");
    POINT first{target.left, target.top};
    POINT last{target.right, target.bottom};
    if (!ClientToScreen(host_, &first) || !ClientToScreen(host_, &last)) {
        throw std::runtime_error("Could not check the owned preview position");
    }
    target = RECT{first.x, first.y, last.x, last.y};
    if (!GetWindowRect(match, &actual) || !EqualRect(&target, &actual)) {
        throw std::runtime_error("The preview source does not fill the admitted host");
    }
    return match;
}

bool OwnedPreview::matches(HWND window) const {
    return window && source() == window;
}

bool OwnedPreview::stopped() const {
    JOBOBJECT_BASIC_ACCOUNTING_INFORMATION counts{};
    if (!QueryInformationJobObject(job_, JobObjectBasicAccountingInformation, &counts, sizeof(counts), nullptr)) {
        throw std::runtime_error("Could not verify the preview job exited");
    }
    return counts.ActiveProcesses == 0 && WaitForSingleObject(process_, 0) == WAIT_OBJECT_0;
}

void OwnedPreview::stop() {
    if (!job_) return;
    if (!stopped() && !TerminateJobObject(job_, 0)) {
        throw std::runtime_error("Could not stop the owned preview job");
    }
    const auto deadline = GetTickCount64() + 3000;
    do {
        if (stopped()) {
            close_handles();
            return;
        }
        if (WaitForSingleObject(process_, 10) == WAIT_OBJECT_0) Sleep(10);
    } while (GetTickCount64() < deadline);
    throw std::runtime_error("The owned preview job did not fully exit");
}

} // namespace ag
