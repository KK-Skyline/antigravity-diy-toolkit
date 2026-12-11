// Window binding adapted from Microsoft ScreenCaptureforHWND at 830f854128ec82820dd165f99b6372a6ccc5e6a1.
// 窗口绑定改编自微软 ScreenCaptureforHWND 的 830f854128ec82820dd165f99b6372a6ccc5e6a1。
/*
MIT License

Copyright (c) Microsoft Corporation. All rights reserved.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
#include <Windows.h>
#include <Windows.Graphics.Capture.Interop.h>
#include <windows.graphics.capture.h>
#include <dwmapi.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Graphics.Capture.h>

#include <array>
#include <cstdio>
#include <cstring>
#include <cwchar>
#include <thread>

namespace {
using namespace winrt;
using winrt::Windows::Graphics::Capture::GraphicsCaptureItem;
using winrt::Windows::Graphics::Capture::GraphicsCaptureSession;
using AbiItem = ABI::Windows::Graphics::Capture::IGraphicsCaptureItem;
constexpr bool same_iid(guid a, guid b) {
    if (a.Data1 != b.Data1 || a.Data2 != b.Data2 || a.Data3 != b.Data3) return false;
    for (unsigned i = 0; i < 8; ++i) {
        if (a.Data4[i] != b.Data4[i]) return false;
    }
    return true;
}
static_assert(same_iid(guid_of<AbiItem>(), guid_of<GraphicsCaptureItem>()));

constexpr wchar_t window_class[] = L"CiWgcBindingComparison";
constexpr wchar_t window_title[] = L"CI WGC self-owned fixture";
volatile LONG av_count{};
volatile LONG walking_stack{};

void write_trace(const char* line) noexcept {
    DWORD written{};
    WriteFile(GetStdHandle(STD_ERROR_HANDLE), line, static_cast<DWORD>(std::strlen(line)), &written, nullptr);
}

void trace(const char* event, const char* detail = "none") noexcept {
    char line[180]{};
    std::snprintf(line, sizeof(line), "wgc-trace %lu %s %s\n", GetCurrentThreadId(), event, detail);
    write_trace(line);
}

void report_pc(unsigned index, DWORD64 pc) noexcept {
    HMODULE module{};
    char path[MAX_PATH]{};
    char line[400]{};
    if (GetModuleHandleExA(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
            reinterpret_cast<LPCSTR>(pc), &module) && GetModuleFileNameA(module, path, MAX_PATH) < MAX_PATH && path[0]) {
        char* name = path;
        for (char* at = path; *at; ++at) if (*at == '\\' || *at == '/') name = at + 1;
        for (char* at = name; *at; ++at) {
            if (!((*at >= 'a' && *at <= 'z') || (*at >= 'A' && *at <= 'Z') ||
                  (*at >= '0' && *at <= '9') || *at == '_' || *at == '.' || *at == '-')) *at = '_';
        }
        std::snprintf(line, sizeof(line), "wgc-frame %u %s+0x%llX\n", index, name,
                      static_cast<unsigned long long>(pc - reinterpret_cast<DWORD64>(module)));
    } else {
        std::snprintf(line, sizeof(line), "wgc-frame %u unknown+0x0\n", index);
    }
    write_trace(line);
}

void report_stack(const CONTEXT* fault) noexcept {
    __try {
        CONTEXT context = *fault;
        for (unsigned i = 0; i < 20 && context.Rip; ++i) {
            report_pc(i, context.Rip);
            const DWORD64 previous_rsp = context.Rsp;
            DWORD64 image_base{}, frame{};
            PVOID handler_data{};
            const auto function = RtlLookupFunctionEntry(context.Rip, &image_base, nullptr);
            if (function) {
                RtlVirtualUnwind(UNW_FLAG_NHANDLER, image_base, context.Rip, function, &context,
                                 &handler_data, &frame, nullptr);
            } else {
                context.Rip = *reinterpret_cast<const DWORD64*>(context.Rsp);
                context.Rsp += sizeof(DWORD64);
            }
            if (context.Rsp <= previous_rsp) break;
        }
    } __except (EXCEPTION_EXECUTE_HANDLER) {
        trace("stack_truncated");
    }
}

void report_access(const EXCEPTION_RECORD& record, const CONTEXT& x) noexcept {
    char line[600]{};
    if (record.NumberParameters >= 2) {
        std::snprintf(line, sizeof(line), "wgc-access target=0x%016llX rip=0x%016llX\n",
            static_cast<unsigned long long>(record.ExceptionInformation[1]), x.Rip);
        write_trace(line);
    }
    // Preserve the address operands without dumping stack or process memory.
    // 保留地址计算所需寄存器，不转储栈或进程内存。
    std::snprintf(line, sizeof(line),
        "wgc-gpr rax=%016llX rbx=%016llX rcx=%016llX rdx=%016llX rsi=%016llX rdi=%016llX"
        " rbp=%016llX rsp=%016llX r8=%016llX r9=%016llX r10=%016llX r11=%016llX"
        " r12=%016llX r13=%016llX r14=%016llX r15=%016llX\n",
        x.Rax, x.Rbx, x.Rcx, x.Rdx, x.Rsi, x.Rdi, x.Rbp, x.Rsp, x.R8, x.R9, x.R10, x.R11,
        x.R12, x.R13, x.R14, x.R15);
    write_trace(line);
}

LONG CALLBACK observe_av(EXCEPTION_POINTERS* fault) noexcept {
    if (fault->ExceptionRecord->ExceptionCode != EXCEPTION_ACCESS_VIOLATION ||
        InterlockedCompareExchange(&walking_stack, 1, 0) != 0) return EXCEPTION_CONTINUE_SEARCH;
    const LONG ordinal = InterlockedIncrement(&av_count);
    if (ordinal <= 4) {
        char line[180]{};
        const auto* record = fault->ExceptionRecord;
        const auto operation = record->NumberParameters ? record->ExceptionInformation[0] : 99;
        std::snprintf(line, sizeof(line), "wgc-av %lu %ld 0x%08lX %llu\n", GetCurrentThreadId(), ordinal,
                      record->ExceptionCode, static_cast<unsigned long long>(operation));
        write_trace(line);
        report_access(*record, *fault->ContextRecord);
        report_stack(fault->ContextRecord);
        trace("stack_end");
    }
    InterlockedExchange(&walking_stack, 0);
    return EXCEPTION_CONTINUE_SEARCH;
}

struct Fixture {
    HINSTANCE module{GetModuleHandleW(nullptr)};
    HWND window{};
    bool registered{};
    bool painted{};
    bool allow_activation{};

    static LRESULT CALLBACK proc(HWND hwnd, UINT message, WPARAM wp, LPARAM lp) {
        if (message == WM_NCCREATE) {
            trace("window_message", "nc_create");
            auto creation = reinterpret_cast<const CREATESTRUCTW*>(lp);
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(creation->lpCreateParams));
        }
        if (message == WM_PAINT) {
            trace("window_message", "paint");
            const auto self = reinterpret_cast<Fixture*>(GetWindowLongPtrW(hwnd, GWLP_USERDATA));
            PAINTSTRUCT paint{};
            const HDC dc = BeginPaint(hwnd, &paint);
            if (self && dc) {
                SetDCBrushColor(dc, RGB(49, 195, 119));
                self->painted = FillRect(dc, &paint.rcPaint, static_cast<HBRUSH>(GetStockObject(DC_BRUSH))) != 0;
            }
            EndPaint(hwnd, &paint);
            trace("window_message", "paint_return");
            return 0;
        }
        return DefWindowProcW(hwnd, message, wp, lp);
    }

    bool open(DWORD style, DWORD ex_style, bool normal_show) {
        allow_activation = normal_show;
        MONITORINFO monitor{};
        monitor.cbSize = sizeof(monitor);
        if (!GetMonitorInfoW(MonitorFromPoint({}, MONITOR_DEFAULTTOPRIMARY), &monitor) ||
            monitor.rcWork.right - monitor.rcWork.left < 256 ||
            monitor.rcWork.bottom - monitor.rcWork.top < 192) return false;
        const WNDCLASSW type{0, proc, 0, 0, module, nullptr, nullptr, nullptr, nullptr, window_class};
        registered = RegisterClassW(&type) != 0;
        if (!registered) return false;
        RECT extent{0, 0, 128, 80};
        if (!AdjustWindowRectExForDpi(&extent, style, FALSE, ex_style, GetDpiForSystem())) return false;
        window = CreateWindowExW(ex_style, window_class, window_title, style,
            monitor.rcWork.left + 32, monitor.rcWork.top + 32,
            extent.right - extent.left, extent.bottom - extent.top, nullptr, nullptr, module, this);
        if (!window) return false;
        if (normal_show) {
            // Consume the hidden console startup setting before showing the reference window.
            // 先消耗隐藏控制台的启动显示设置，再按正常方式显示参考窗。
            ShowWindow(window, SW_HIDE);
            ShowWindow(window, SW_SHOWNORMAL);
            UpdateWindow(window);
            return IsWindowVisible(window);
        }
        return SetWindowPos(window, nullptr, 0, 0, 0, 0,
            SWP_NOACTIVATE | SWP_NOZORDER | SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);
    }

    bool own() const {
        DWORD pid{};
        std::array<wchar_t, 32> type{};
        return window && GetWindowThreadProcessId(window, &pid) == GetCurrentThreadId() &&
            pid == GetCurrentProcessId() && GetAncestor(window, GA_ROOT) == window &&
            GetClassNameW(window, type.data(), static_cast<int>(type.size())) > 0 &&
            std::wcscmp(type.data(), window_class) == 0 && (allow_activation || GetForegroundWindow() != window);
    }

    bool eligible() const {
        RECT bounds{};
        DWORD cloaked{};
        return own() && IsWindowVisible(window) && IsWindowEnabled(window) &&
            !IsIconic(window) && GetWindowTextLengthW(window) > 0 &&
            DwmGetWindowAttribute(window, DWMWA_CLOAKED, &cloaked, sizeof(cloaked)) == S_OK && !cloaked &&
            DwmGetWindowAttribute(window, DWMWA_EXTENDED_FRAME_BOUNDS, &bounds, sizeof(bounds)) == S_OK &&
            !IsRectEmpty(&bounds);
    }

    bool close() {
        const bool destroyed = !window || (DestroyWindow(window) && !IsWindow(window));
        window = nullptr;
        const bool unregistered = !registered || UnregisterClassW(window_class, module);
        registered = false;
        return destroyed && unregistered;
    }
};

bool input_desktop() {
    const auto input = OpenInputDesktop(0, FALSE, DESKTOP_READOBJECTS);
    if (!input) return false;
    const auto current = GetThreadDesktop(GetCurrentThreadId());
    std::array<wchar_t, 128> a{}, b{};
    DWORD needed{};
    const bool same = current &&
        GetUserObjectInformationW(input, UOI_NAME, a.data(), sizeof(a), &needed) &&
        GetUserObjectInformationW(current, UOI_NAME, b.data(), sizeof(b), &needed) &&
        std::wcscmp(a.data(), b.data()) == 0;
    return CloseDesktop(input) && same;
}

struct Binding {
    HRESULT hr{E_PENDING};
    const char* stage{"not_attempted"};
    bool has_item{};
};

Binding bind(const Fixture& source, bool microsoft) {
    Binding result{};
    const char* side = microsoft ? "microsoft" : "original";
    trace("bind_enter", side);
    if (!source.eligible()) return {E_UNEXPECTED, "window_identity", false};
    try {
        result.stage = "factory";
        trace("factory_enter", side);
        com_ptr<IGraphicsCaptureItemInterop> interop;
        if (microsoft) {
            auto generic = get_activation_factory<GraphicsCaptureItem>();
            result.stage = "query_interop";
            trace("query_enter", side);
            interop = generic.as<IGraphicsCaptureItemInterop>();
            trace("query_return", side);
        } else {
            interop = get_activation_factory<GraphicsCaptureItem, IGraphicsCaptureItemInterop>();
        }
        result.stage = "create_for_window";
        trace("create_for_window_enter", side);
        GraphicsCaptureItem item{nullptr};
        result.hr = microsoft
            ? interop->CreateForWindow(source.window, guid_of<AbiItem>(), reinterpret_cast<void**>(put_abi(item)))
            : interop->CreateForWindow(source.window, guid_of<GraphicsCaptureItem>(), put_abi(item));
        trace("create_for_window_return", side);
        result.has_item = static_cast<bool>(item);
        trace("binding_scope_exit", side);
    } catch (const hresult_error& error) {
        result.hr = error.code();
    } catch (...) {
        result.hr = E_UNEXPECTED;
    }
    trace("bind_return", side);
    return result;
}

struct Lane {
    const char* name;
    DWORD style, ex_style;
    APTTYPE apartment{APTTYPE_CURRENT};
    const char* phase{"not_attempted"};
    HRESULT flush{E_PENDING}, error{E_PENDING};
    bool eligible{}, closed{};
    Binding original{}, microsoft{};

    bool accepted() const {
        return (original.hr == S_OK && original.has_item) || (microsoft.hr == S_OK && microsoft.has_item);
    }
};

void compare(Lane& lane, Fixture& source, APTTYPE expected) {
    APTTYPEQUALIFIER qualifier{};
    lane.phase = "apartment";
    trace("apartment_query", lane.name);
    check_hresult(CoGetApartmentType(&lane.apartment, &qualifier));
    const bool is_sta = lane.apartment == APTTYPE_STA || lane.apartment == APTTYPE_MAINSTA;
    if (lane.apartment != expected && !(expected == APTTYPE_STA && is_sta)) return;
    lane.phase = "desktop";
    trace("desktop_check", lane.name);
    if (!SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) || !input_desktop()) return;
    lane.phase = "wgc_support";
    trace("wgc_support", lane.name);
    if (!GraphicsCaptureSession::IsSupported()) return;
    lane.phase = "window_create";
    trace("window_create", lane.name);
    if (!source.open(lane.style, lane.ex_style, is_sta) || !source.own()) return;
    lane.phase = "window_paint";
    trace("window_paint", lane.name);
    if (!RedrawWindow(source.window, nullptr, nullptr, RDW_INVALIDATE | RDW_UPDATENOW) || !source.painted) return;
    lane.phase = "window_ready";
    trace("compositor_flush_enter", lane.name);
    lane.flush = DwmFlush();
    trace("compositor_flush_return", lane.name);
    lane.eligible = lane.flush == S_OK && source.eligible();
    if (!lane.eligible) return;
    lane.original = bind(source, false);
    lane.microsoft = bind(source, true);
    lane.phase = "bound";
}

void test(Lane& lane, APTTYPE expected) noexcept {
    trace("lane_enter", lane.name);
    Fixture source;
    try {
        compare(lane, source, expected);
        lane.error = S_OK;
    } catch (const hresult_error& error) {
        lane.error = error.code();
    } catch (...) {
        lane.error = E_UNEXPECTED;
    }
    trace("window_close_enter", lane.name);
    lane.closed = source.close();
    trace("lane_return", lane.name);
}

void report_binding(const char* name, const Binding& bind_result) {
    std::printf("\"%s\":{\"stage\":\"%s\",\"hresult\":\"0x%08lX\",\"hasItem\":%s}", name,
        bind_result.stage, static_cast<unsigned long>(bind_result.hr), bind_result.has_item ? "true" : "false");
}
} // namespace

int main() {
    std::array<wchar_t, 8> ci{};
    if (GetEnvironmentVariableW(L"GITHUB_ACTIONS", ci.data(), static_cast<DWORD>(ci.size())) != 4 ||
        std::wcscmp(ci.data(), L"true") != 0) return 1;
    const auto observer = AddVectoredExceptionHandler(1, observe_av);
    trace("main_enter");
    trace(observer ? "observer_ready" : "observer_unavailable");
    Lane base{"original_popup", WS_POPUP, WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW};
    Lane no_tool{"popup_without_toolwindow", WS_POPUP, WS_EX_NOACTIVATE};
    Lane official{"microsoft_sta_overlapped", WS_OVERLAPPEDWINDOW, 0};
    try {
        trace("com_initialize", "mta");
        init_apartment(apartment_type::multi_threaded);
        test(base, APTTYPE_MTA);
        if (base.closed && std::strcmp(base.phase, "bound") == 0 && !base.accepted()) test(no_tool, APTTYPE_MTA);
        trace("com_uninitialize_enter", "mta");
        uninit_apartment();
        trace("com_uninitialize_return", "mta");
    } catch (const hresult_error& error) {
        base.phase = "initialize_mta";
        base.error = error.code();
    }
    try {
        trace("thread_start", "sta");
        std::thread([&] {
            try {
                trace("com_initialize", "sta");
                init_apartment(apartment_type::single_threaded);
                test(official, APTTYPE_STA);
                trace("com_uninitialize_enter", "sta");
                uninit_apartment();
                trace("com_uninitialize_return", "sta");
            } catch (const hresult_error& error) {
                official.phase = "initialize_sta";
                official.error = error.code();
            }
        }).join();
    } catch (...) {
        official.phase = "create_sta_thread";
        official.error = E_UNEXPECTED;
    }

    trace("report_enter");
    const bool any = base.accepted() || no_tool.accepted() || official.accepted();
    const bool closed = base.closed && official.closed &&
        (std::strcmp(no_tool.phase, "not_attempted") == 0 || no_tool.closed);
    const char* status = !closed ? "probe_error" : any ? "binding_observed" : "no_binding";
    std::printf("{\"status\":\"%s\",\"allWindowsClosed\":%s,\"lanes\":[", status, closed ? "true" : "false");
    bool first = true;
    for (const auto* lane : {&base, &no_tool, &official}) {
        std::printf("%s{\"name\":\"%s\",\"apartment\":%d,\"phase\":\"%s\",\"exceptionHresult\":\"0x%08lX\","
                    "\"flush\":\"0x%08lX\",\"eligible\":%s,\"closed\":%s,", first ? "" : ",", lane->name,
            static_cast<int>(lane->apartment), lane->phase, static_cast<unsigned long>(lane->error),
            static_cast<unsigned long>(lane->flush), lane->eligible ? "true" : "false", lane->closed ? "true" : "false");
        report_binding("original", lane->original);
        std::printf(",");
        report_binding("microsoft", lane->microsoft);
        std::printf("}");
        first = false;
    }
    std::printf("]}\n");
    std::fflush(stdout);
    trace("report_return");
    if (observer) RemoveVectoredExceptionHandler(observer);
    return any && closed ? 0 : 1;
}
