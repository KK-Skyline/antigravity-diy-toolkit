// Drives the shipped pause code (preview_pause.h) with injected failures, then with real processes in a job of its own.
// 用注入的失败驱动实际交付的暂停代码（preview_pause.h），再用自有作业里的真实进程验证。
#include <windows.h>

#include <algorithm>
#include <cstdio>
#include <functional>
#include <map>
#include <set>
#include <stdexcept>
#include <string>
#include <vector>

namespace fake {

struct Process {
    bool member = true, exited{}, member_fails{}, member_gone_after_fail{}, open_denied{}, suspend_fails{}, resume_fails{};
    int suspended{}, touched{};
};
std::map<DWORD, Process> processes;
std::vector<DWORD> listed;
std::function<void(DWORD)> on_suspend;
bool list_fails{};
int opened{}, closed{};
DWORD error{};

DWORD id(HANDLE handle) { return static_cast<DWORD>(reinterpret_cast<ULONG_PTR>(handle)); }

BOOL query(HANDLE, JOBOBJECTINFOCLASS, void* data, DWORD, DWORD*) {
    if (list_fails) { error = ERROR_ACCESS_DENIED; return FALSE; }
    auto* list = static_cast<JOBOBJECT_BASIC_PROCESS_ID_LIST*>(data);
    list->NumberOfAssignedProcesses = list->NumberOfProcessIdsInList = static_cast<DWORD>(listed.size());
    for (size_t index = 0; index < listed.size(); ++index) list->ProcessIdList[index] = listed[index];
    return TRUE;
}
HANDLE open(DWORD, BOOL, DWORD process) {
    const auto found = processes.find(process);
    if (found == processes.end()) { error = ERROR_INVALID_PARAMETER; return nullptr; }
    if (found->second.open_denied) { error = ERROR_ACCESS_DENIED; return nullptr; }
    ++opened;
    return reinterpret_cast<HANDLE>(static_cast<ULONG_PTR>(process));
}
BOOL in_job(HANDLE handle, HANDLE, BOOL* result) {
    const auto& process = processes[id(handle)];
    if (process.member_fails) { error = ERROR_ACCESS_DENIED; return FALSE; }
    *result = process.member;
    return TRUE;
}
BOOL close(HANDLE) { ++closed; return TRUE; }
DWORD wait(HANDLE handle, DWORD) { return processes[id(handle)].exited ? WAIT_OBJECT_0 : WAIT_TIMEOUT; }
LONG NTAPI suspend(HANDLE handle) {
    auto& process = processes[id(handle)];
    ++process.touched;
    if (process.exited) return static_cast<LONG>(0xC000010A);
    if (process.suspend_fails) return static_cast<LONG>(0xC0000022);
    ++process.suspended;
    if (on_suspend) on_suspend(id(handle));
    return 0;
}
LONG NTAPI resume(HANDLE handle) {
    auto& process = processes[id(handle)];
    ++process.touched;
    if (process.exited) return static_cast<LONG>(0xC000010A);
    if (process.resume_fails) return static_cast<LONG>(0xC0000022);
    --process.suspended;
    return 0;
}

ULONGLONG clock{};

} // namespace fake

#ifndef LIVE
#define QueryInformationJobObject fake::query
#define OpenProcess fake::open
#define IsProcessInJob fake::in_job
#define CloseHandle fake::close
#define WaitForSingleObject fake::wait
#define GetProcessId fake::id
#define GetLastError() fake::error
#define AG_PROCESS_CONTROL(name) (std::string(name) == "NtSuspendProcess" ? &fake::suspend : &fake::resume)
#endif
#ifndef PAUSE_CODE
#define PAUSE_CODE "preview_pause.h"
#endif
#include PAUSE_CODE

namespace {

int failures{}, checks{};
void check(bool passed, const std::string& what) {
    ++checks;
    if (!passed) ++failures;
    std::printf("%s %s\n", passed ? "ok    " : "NOT OK", what.c_str());
}
std::string message(const std::function<void()>& action) {
    try { action(); } catch (const std::exception& error) { return error.what(); } catch (...) { return "other"; }
    return {};
}

#ifndef LIVE
using fake::processes;
constexpr const char* kCannotResume = "Could not resume a paused preview process";
constexpr const char* kCannotRollBack = "Could not resume a preview process after a failed pause";

void reset(std::vector<DWORD> ids) {
    processes.clear();
    for (const auto id : ids) processes[id] = {};
    fake::listed = std::move(ids);
    fake::on_suspend = nullptr;
    fake::list_fails = false;
    fake::opened = fake::closed = 0;
}
bool all_running() {
    return std::all_of(processes.begin(), processes.end(), [](const auto& item) { return item.second.exited || item.second.suspended == 0; });
}
const HANDLE job = reinterpret_cast<HANDLE>(ULONG_PTR{1});

void thaw_tests() {
    std::puts("-- A1 resuming");
    { reset({11, 12, 13}); ag::JobPause pause; pause.freeze(job);
      check(processes[11].suspended == 1 && processes[13].suspended == 1, "every member is paused once");
      check(message([&] { pause.thaw(); }).empty() && all_running() && pause.held() == 0 && fake::closed == fake::opened, "a normal resume leaves nothing paused or open"); }
    { reset({11, 12, 13}); ag::JobPause pause; pause.freeze(job); processes[11].resume_fails = true;
      const auto error = message([&] { pause.thaw(); });
      check(error == kCannotResume, "a first failure is reported: '" + error + "'");
      check(processes[12].suspended == 0 && processes[13].suspended == 0, "the processes after a first failure are still resumed");
      check(pause.held() == 1, "only the failed process stays on record"); pause.close();
      check(fake::closed == fake::opened, "closing releases every handle"); }
    { reset({11, 12}); ag::JobPause pause; pause.freeze(job); processes[12].resume_fails = true;
      check(message([&] { pause.thaw(); }) == kCannotResume && pause.held() == 1, "a last failure is reported (the reviewer's case)"); }
    { reset({11, 12}); ag::JobPause pause; pause.freeze(job); processes[12].exited = true;
      check(message([&] { pause.thaw(); }).empty() && pause.held() == 0, "a process confirmed to have exited is not a failure"); }
}

void freeze_tests() {
    std::puts("-- A3 pausing");
    { reset({21, 22}); processes[22].member_fails = true; ag::JobPause pause;
      const auto error = message([&] { pause.freeze(job); });
      check(error == "Could not verify a preview process belongs to its job", "a failed membership query is reported: '" + error + "'");
      check(all_running() && pause.held() == 0, "the member already paused is resumed again");
      check(processes[22].touched == 0, "the unverified process is never touched");
      check(fake::closed == fake::opened, "no handle is left open"); }
    { reset({21, 22}); processes[22].member_fails = true; processes[21].resume_fails = true; ag::JobPause pause;
      std::string nested;
      try { pause.freeze(job); } catch (const std::exception& error) {
          nested = error.what();
          try { std::rethrow_if_nested(error); } catch (const std::exception& cause) { nested += std::string(" <- ") + cause.what(); }
      }
      check(nested == std::string(kCannotRollBack) + " <- Could not verify a preview process belongs to its job", "a failed rollback is reported with its cause: '" + nested + "'");
      check(pause.held() == 1, "the process still paused stays on record"); pause.close(); }
    { reset({21, 22}); processes[22].member = false; ag::JobPause pause;
      check(message([&] { pause.freeze(job); }).empty() && processes[22].touched == 0 && processes[21].suspended == 1, "a reused id outside the job is left alone and is no failure");
      pause.thaw(); check(processes[22].touched == 0 && fake::closed == fake::opened, "nor is it resumed"); }
    { reset({21}); fake::on_suspend = [](DWORD id) { if (id == 21 && !processes.count(23)) { processes[23] = {}; fake::listed.push_back(23); } }; ag::JobPause pause;
      pause.freeze(job); check(processes[23].suspended == 1, "a process started while pausing is paused too");
      pause.thaw(); check(all_running(), "and resumed"); }
    { reset({21, 22}); processes.erase(22); ag::JobPause pause;
      check(message([&] { pause.freeze(job); }).empty() && pause.held() == 1, "a process gone before it is opened is skipped"); pause.thaw(); }
    { reset({21, 22}); processes[22].exited = true; ag::JobPause pause;
      check(message([&] { pause.freeze(job); }).empty() && pause.held() == 1, "a process that exits before it is paused is skipped"); pause.thaw(); }
    { reset({21, 22}); processes[22].suspend_fails = true; ag::JobPause pause;
      check(message([&] { pause.freeze(job); }) == "Could not pause a preview process" && all_running() && fake::closed == fake::opened, "a failed pause is reported and rolled back"); }
    { reset({21, 22}); processes[22].open_denied = true; ag::JobPause pause;
      check(message([&] { pause.freeze(job); }) == "Could not open a preview process to pause" && all_running(), "a process that cannot be opened is reported and rolled back"); }
    { reset({21}); fake::list_fails = true; ag::JobPause pause;
      check(message([&] { pause.freeze(job); }) == "Could not list the preview processes to pause", "an unreadable job is reported"); }
    { reset({}); ag::JobPause pause;
      check(!message([&] { pause.freeze(job); }).empty(), "an empty job (cancelled meanwhile) never counts as paused"); }
}

struct Scene {
    bool away_now = true, cancel{}, lost{}, close_fails{}, freeze_fails{}, thaw_fails{}, cancel_while_away{}, cancel_with_failure{};
    int away_polls = 2, freezes{}, thaws{}, closes{}, polls{};
    ULONGLONG fail_after = 1, resumed{};
    bool cancelled() const { return cancel; }
    bool away() { if (!away_now) return false; if (freezes && --away_polls <= 0) away_now = false; return away_now; }
    void freeze() { ++freezes; if (freeze_fails) throw std::runtime_error("Could not pause a preview process"); }
    void idle() { fake::clock += 15; if (cancel_while_away) cancel = true; }
    void thaw() { ++thaws; if (thaw_fails) throw std::runtime_error(kCannotResume); resumed = fake::clock; }
    ULONGLONG now() const { return fake::clock; }
    void wait() { if (polls++) cancel = true; else fake::clock = resumed + fail_after; }
    void poll() {
        if (cancel) return;
        if (cancel_with_failure) cancel = true;
        if (lost) throw ag::DeviceLost{};
        if (fail_after) throw std::runtime_error("Original preview capture has no admitted source");
    }
    void close() { ++closes; if (close_fails) throw std::runtime_error("close failed"); }
};
std::string outcome(Scene& scene, ag::DeviceRecovery& recovery) {
    fake::clock += 100000;
    if (!scene.away_now) scene.resumed = fake::clock -= 99990;
    try { ag::capture_while_present(scene, recovery); }
    catch (const ag::GeometryChanged&) { return "rebuild"; }
    catch (const std::exception& error) { return error.what(); }
    return "ended";
}

void loop_tests() {
    std::puts("-- A2 after returning");
    const std::string source = "Original preview capture has no admitted source", gone = "Original preview graphics device was lost";
    for (const ULONGLONG at : {1ull, 4999ull, 5000ull}) {
        { Scene scene; scene.fail_after = at; ag::DeviceRecovery recovery; const auto got = outcome(scene, recovery);
          check(got == source && scene.closes >= 1, "a lost source keeps its reason at " + std::to_string(at) + " ms: '" + got + "'"); }
        { Scene scene; scene.fail_after = at; scene.lost = true; ag::DeviceRecovery recovery; const auto got = outcome(scene, recovery);
          check(got == (at < 5000 ? "rebuild" : gone), "a lost graphics device at " + std::to_string(at) + " ms: '" + got + "'"); }
    }
    { Scene scene; scene.fail_after = 0; ag::DeviceRecovery recovery;
      check(outcome(scene, recovery) == "ended" && scene.freezes == 1 && scene.thaws == 1, "a normal return pauses once, resumes once and carries on"); }
    { Scene scene; scene.away_now = false; scene.lost = true; ag::DeviceRecovery recovery;
      check(outcome(scene, recovery) == gone, "a device lost without a pause before it is not retried"); }
    { ag::DeviceRecovery recovery; std::string all;
      { Scene scene; scene.lost = true; all += outcome(scene, recovery); }
      for (int round = 0; round < 3; ++round) { Scene scene; scene.away_now = false; scene.lost = true; all += "," + outcome(scene, recovery); }
      check(all == "rebuild,rebuild," + gone + "," + gone, "repeated losses stop at the limit: " + all); }
    { Scene scene; scene.lost = true; scene.close_fails = true; ag::DeviceRecovery recovery;
      check(outcome(scene, recovery) == "close failed", "a failed cleanup is never hidden by a retry"); }
    { Scene scene; scene.lost = true; scene.cancel_with_failure = true; ag::DeviceRecovery recovery;
      check(outcome(scene, recovery) == gone, "a cancelled preview is never rebuilt"); }
    { Scene scene; scene.cancel_while_away = true; ag::DeviceRecovery recovery;
      check(outcome(scene, recovery) == "ended" && scene.thaws == 0 && scene.closes == 1, "cancelling while paused goes straight to stopping the job"); }
    { Scene scene; scene.thaw_fails = true; ag::DeviceRecovery recovery; const auto got = outcome(scene, recovery);
      check(got == kCannotResume && scene.polls == 0 && scene.closes == 1, "a failed resume ends the preview: '" + got + "'"); }
    { Scene scene; scene.freeze_fails = true; ag::DeviceRecovery recovery;
      check(outcome(scene, recovery) == "Could not pause a preview process" && scene.thaws == 0, "a failed pause ends the preview with its reason"); }
    check(ag::recoverable_device_loss(DXGI_ERROR_DEVICE_REMOVED) && ag::recoverable_device_loss(DXGI_ERROR_DEVICE_RESET) &&
          !ag::recoverable_device_loss(S_OK) && !ag::recoverable_device_loss(DXGI_ERROR_DEVICE_HUNG) &&
          !ag::recoverable_device_loss(DXGI_ERROR_INVALID_CALL) && !ag::recoverable_device_loss(E_FAIL), "only a removed or reset device is recoverable");
}
#else
// A tree of real processes that count in shared memory: the parent starts a child, both keep counting.
// 在共享内存里计数的真实进程树：父进程再启动一个子进程，两者持续计数。
volatile LONG* counters() {
    static auto map = CreateFileMappingW(INVALID_HANDLE_VALUE, nullptr, PAGE_READWRITE, 0, 4096, (L"Local\\ag-pause-test-" + std::to_wstring(0)).c_str());
    static auto view = static_cast<volatile LONG*>(MapViewOfFile(map, FILE_MAP_ALL_ACCESS, 0, 0, 4096));
    return view;
}
PROCESS_INFORMATION start(const wchar_t* argument, DWORD flags) {
    wchar_t path[MAX_PATH]; GetModuleFileNameW(nullptr, path, MAX_PATH);
    std::wstring command = L"\"" + std::wstring(path) + L"\" " + argument;
    STARTUPINFOW startup{}; startup.cb = sizeof(startup); PROCESS_INFORMATION child{};
    if (!CreateProcessW(path, command.data(), nullptr, nullptr, FALSE, flags | CREATE_NO_WINDOW, nullptr, nullptr, &startup, &child)) throw std::runtime_error("no child");
    return child;
}
DWORD active(HANDLE job) { JOBOBJECT_BASIC_ACCOUNTING_INFORMATION counts{}; QueryInformationJobObject(job, JobObjectBasicAccountingInformation, &counts, sizeof(counts), nullptr); return counts.ActiveProcesses; }
void live_tests() {
    std::puts("-- real processes in an owned job");
    auto* count = counters(); count[0] = count[1] = 0;
    const auto job = CreateJobObjectW(nullptr, nullptr);
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{}; limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    SetInformationJobObject(job, JobObjectExtendedLimitInformation, &limits, sizeof(limits));
    const auto parent = start(L"parent", CREATE_SUSPENDED); AssignProcessToJobObject(job, parent.hProcess); ResumeThread(parent.hThread);
    for (int tries = 0; tries < 300 && !(count[0] && count[1]); ++tries) Sleep(10);
    check(count[0] && count[1] && active(job) >= 2, "a parent and its child are counting, processes in the job: " + std::to_string(active(job)));
    ag::JobPause pause; pause.freeze(job); Sleep(30);
    const LONG first = count[0], second = count[1]; Sleep(400);
    check(pause.held() == active(job) && count[0] == first && count[1] == second, "both stand still while paused");
    pause.thaw(); Sleep(200);
    check(count[0] > first && count[1] > second, "both carry on after resuming");
    pause.freeze(job); TerminateJobObject(job, 0);
    for (int tries = 0; tries < 200 && active(job); ++tries) Sleep(10);
    check(active(job) == 0, "a paused job can still be stopped completely");
    check(message([&] { pause.thaw(); }).empty() && pause.held() == 0, "resuming after that sees the exits and reports no failure");
    CloseHandle(parent.hProcess); CloseHandle(parent.hThread); CloseHandle(job);
}
#endif

} // namespace

int main(int argc, char** argv) {
#ifdef LIVE
    if (argc > 1) {
        const std::string role = argv[1]; auto* count = counters();
        if (role == "parent") start(L"child", 0);
        for (;;) { InterlockedIncrement(&count[role == "parent" ? 0 : 1]); Sleep(1); }
    }
    live_tests();
#else
    (void)argc; (void)argv;
    thaw_tests(); freeze_tests(); loop_tests();
#endif
    std::printf("%d checks, %d failed\n", checks, failures);
    return failures ? 1 : 0;
}
