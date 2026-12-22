#pragma once

#include <windows.h>
#include <dxgi.h>

#include <algorithm>
#include <exception>
#include <stdexcept>
#include <vector>

// pause_test.cpp replaces this lookup and the Windows calls below to inject failures.
// pause_test.cpp 会替换此查找与下方的 Windows 调用以注入失败。
#ifndef AG_PROCESS_CONTROL
#define AG_PROCESS_CONTROL(name) reinterpret_cast<ag::ProcessControl>(GetProcAddress(GetModuleHandleW(L"ntdll.dll"), name))
#endif

namespace ag {

using ProcessControl = LONG(NTAPI*)(HANDLE);

// Raised when the workbench no longer fits the running preview, so the owner rebuilds it at the new size.
// 工作台尺寸与当前预览不再匹配时抛出，由所有者按新尺寸重建。
struct GeometryChanged {};

// Raised when the workbench went away for now; the capture stays open and carries on once it is back.
// 工作台暂时离开时抛出；捕获保持打开，待其返回后继续。
struct WorkbenchAway {};

// Raised only when the capture's own graphics device reports that it was removed or reset.
// 仅当捕获自己的图形设备报告已被移除或重置时抛出。
struct DeviceLost : std::runtime_error {
    DeviceLost() : std::runtime_error("Original preview graphics device was lost") {}
};

// A hung or misused device points at a fault of our own, so only these two are worth another attempt.
// 设备挂起或误用说明问题出在自身，因此只有这两种值得重试。
inline bool recoverable_device_loss(HRESULT reason) {
    return reason == DXGI_ERROR_DEVICE_REMOVED || reason == DXGI_ERROR_DEVICE_RESET;
}

// Sleep can take the graphics device away. That loss may be answered by a rebuild shortly after a pause, a few times at most.
// 睡眠可能带走图形设备。只有暂停刚结束时的这种失效才可重建，且次数有限。
class DeviceRecovery {
public:
    void resumed(ULONGLONG now) {
        resumed_at_ = now;
        rebuilds_ = 0;
    }
    bool allow(ULONGLONG now) {
        if (!resumed_at_ || now - resumed_at_ >= 5000 || rebuilds_ >= 2) return false;
        ++rebuilds_;
        return true;
    }

private:
    ULONGLONG resumed_at_{};
    int rebuilds_{};
};

// Halts every process of one job where it stands and lets it carry on from there. Either call throws when any process could
// not be handled; the owner must then stop the job, which works on halted processes too.
// 让一个作业的所有进程停在原处，并从原处继续。任何进程未能处理时两个调用都会抛出异常；
// 所有者随后必须停止该作业，对已暂停的进程同样有效。
class JobPause {
public:
    JobPause() = default;
    JobPause(const JobPause&) = delete;
    JobPause& operator=(const JobPause&) = delete;
    ~JobPause() { close(); }

    void freeze(HANDLE job) {
        try {
            // A process started while the others are being halted is picked up by the next pass.
            // 冻结过程中新启动的进程由下一轮补上。
            while (freeze_listed(job)) {}
        } catch (...) {
            if (!resume_all()) {
                std::throw_with_nested(std::runtime_error("Could not resume a preview process after a failed pause"));
            }
            throw;
        }
        if (frozen_.empty()) throw std::runtime_error("The owned preview process or host is no longer active");
    }

    void thaw() {
        if (!resume_all()) throw std::runtime_error("Could not resume a paused preview process");
    }

    std::size_t held() const noexcept { return frozen_.size(); }

    void close() noexcept {
        for (const auto process : frozen_) CloseHandle(process);
        frozen_.clear();
    }

private:
    std::vector<HANDLE> frozen_;

    // A process on its way out refuses the calls below for a moment before its handle is signalled.
    // 正在退出的进程会先拒绝下方调用，片刻后其句柄才变为有信号。
    static bool exited(HANDLE process) { return WaitForSingleObject(process, 50) == WAIT_OBJECT_0; }

    bool freeze_listed(HANDLE job) {
        static const auto suspend = AG_PROCESS_CONTROL("NtSuspendProcess");
        struct { JOBOBJECT_BASIC_PROCESS_ID_LIST head; ULONG_PTR rest[255]; } members{};
        if (!QueryInformationJobObject(job, JobObjectBasicProcessIdList, &members, sizeof(members), nullptr)) {
            throw std::runtime_error("Could not list the preview processes to pause");
        }
        bool found = false;
        for (DWORD index = 0; index < members.head.NumberOfProcessIdsInList; ++index) {
            const auto id = static_cast<DWORD>(members.head.ProcessIdList[index]);
            // An open handle keeps its process id from being reused, so a known id is the same process.
            // 句柄打开期间进程号不会被复用，所以已知的进程号就是同一进程。
            if (std::any_of(frozen_.begin(), frozen_.end(), [&](HANDLE known) { return GetProcessId(known) == id; })) continue;
            frozen_.reserve(frozen_.size() + 1);
            const auto process = OpenProcess(PROCESS_SUSPEND_RESUME | PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE, FALSE, id);
            if (!process) {
                if (GetLastError() == ERROR_INVALID_PARAMETER) continue;
                throw std::runtime_error("Could not open a preview process to pause");
            }
            // The id may have been reused since the list was read, so only a confirmed member of this job is touched.
            // 读取列表后进程号可能已被复用，所以只处理确认属于此作业的进程。
            const char* failure = nullptr;
            BOOL member{};
            if (!IsProcessInJob(process, job, &member)) failure = "Could not verify a preview process belongs to its job";
            else if (member && (!suspend || suspend(process) < 0)) failure = "Could not pause a preview process";
            if (!failure && member) {
                frozen_.push_back(process);
                found = true;
                continue;
            }
            const bool gone = failure && exited(process);
            CloseHandle(process);
            if (failure && !gone) throw std::runtime_error(failure);
        }
        return found;
    }

    // Every process is tried even after a failure. One that is still alive and could not be resumed stays on record.
    // 即使出现失败也会逐个尝试。仍存活且未能恢复的进程会保留记录。
    bool resume_all() {
        static const auto resume = AG_PROCESS_CONTROL("NtResumeProcess");
        std::erase_if(frozen_, [](HANDLE process) {
            if ((!resume || resume(process) < 0) && !exited(process)) return false;
            CloseHandle(process);
            return true;
        });
        return frozen_.empty();
    }
};

// Captures until cancelled. While the workbench is away the engine is halted where it stands and carries on from there.
// Every failure keeps its own reason; only a lost graphics device may turn into a rebuild, and never past a failed close.
// 持续捕获直到取消。工作台离开期间引擎停在原处，返回后继续。
// 所有失败都保留自身原因；只有图形设备失效可转为重建，且关闭失败时绝不重建。
template <class Preview>
void capture_while_present(Preview& preview, DeviceRecovery& recovery) {
    try {
        while (!preview.cancelled()) {
            if (preview.away()) {
                preview.freeze();
                while (!preview.cancelled() && preview.away()) preview.idle();
                if (preview.cancelled()) break;
                preview.thaw();
                recovery.resumed(preview.now());
                continue;
            }
            preview.wait();
            try { preview.poll(); }
            catch (const WorkbenchAway&) {}
        }
    } catch (const DeviceLost&) {
        preview.close();
        if (!preview.cancelled() && recovery.allow(preview.now())) throw GeometryChanged{};
        throw;
    } catch (...) {
        preview.close();
        throw;
    }
    preview.close();
}

} // namespace ag
