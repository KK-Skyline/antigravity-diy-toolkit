#include "preview_driver.h"
#include "signature_verify.h"

#include <node_api.h>
#include <delayimp.h>
#include <dxgi1_2.h>

#include <cmath>
#include <cstring>
#include <limits>
#include <memory>
#include <stdexcept>
#include <string>

extern "C" const PfnDliHook __pfnDliNotifyHook2 = [](unsigned event, PDelayLoadInfo info) -> FARPROC {
    if (event == dliNotePreLoadLibrary && _stricmp(info->szDll, "node.exe") == 0)
        return reinterpret_cast<FARPROC>(GetModuleHandleW(nullptr));
    return nullptr;
};

namespace {

constexpr napi_type_tag tag{0x138b119d89ca3df2, 0x53620cff72d36924};

void check(napi_status status) {
    if (status != napi_ok) throw std::runtime_error("Original preview interface received invalid arguments");
}

template<class Call>
napi_value guarded(napi_env env, const Call& call) {
    try { return call(); }
    catch (const std::exception& error) { napi_throw_error(env, nullptr, error.what()); }
    catch (...) { napi_throw_error(env, nullptr, "Original preview interface failed"); }
    return nullptr;
}

napi_value null_value(napi_env env) {
    napi_value value{};
    check(napi_get_null(env, &value));
    return value;
}

napi_value property(napi_env env, napi_value object, const char* name) {
    napi_value value{};
    check(napi_get_named_property(env, object, name, &value));
    return value;
}

std::wstring wide(napi_env env, napi_value object, const char* name) {
    const auto value = property(env, object, name);
    size_t length{};
    check(napi_get_value_string_utf16(env, value, nullptr, 0, &length));
    if (!length || length >= 32768) throw std::runtime_error("Original preview path is invalid");
    std::u16string data(length + 1, 0);
    check(napi_get_value_string_utf16(env, value, data.data(), data.size(), &length));
    data.resize(length);
    if (data.find(u'\0') != data.npos) throw std::runtime_error("Original preview path is invalid");
    return std::wstring(data.begin(), data.end());
}

template<class Int>
Int integer(napi_env env, napi_value value) {
    double number{};
    check(napi_get_value_double(env, value, &number));
    if (!std::isfinite(number) || std::trunc(number) != number ||
        number < static_cast<double>(std::numeric_limits<Int>::min()) ||
        number > static_cast<double>(std::numeric_limits<Int>::max()))
        throw std::runtime_error("Original preview integer is invalid");
    return static_cast<Int>(number);
}

HWND native_window(napi_env env, napi_value window) {
    void* bytes{};
    size_t size{};
    check(napi_get_buffer_info(env, window, &bytes, &size));
    if (size != sizeof(HWND)) throw std::runtime_error("Original preview workbench handle is invalid");
    HWND result{};
    std::memcpy(&result, bytes, sizeof(result));
    return result;
}

napi_value owns_window(napi_env env, napi_callback_info info) {
    return guarded(env, [&] {
        size_t count = 1;
        napi_value argument{}, result{};
        check(napi_get_cb_info(env, info, &count, &argument, nullptr, nullptr));
        if (count != 1) throw std::runtime_error("Original preview requires a workbench window");
        check(napi_get_boolean(env, ag::owns_preview_window(native_window(env, argument)), &result));
        return result;
    });
}

void set_number(napi_env env, napi_value object, const char* name, double number) {
    napi_value value{};
    check(napi_create_double(env, number, &value));
    check(napi_set_named_property(env, object, name, value));
}

std::vector<ag::AllowedSigner> pinned_signers(napi_env env, napi_value list) {
    bool is_array{};
    uint32_t length{};
    check(napi_is_array(env, list, &is_array));
    if (!is_array) throw std::runtime_error("Original preview interface received invalid arguments");
    check(napi_get_array_length(env, list, &length));
    if (!length || length > 32) throw std::runtime_error("Original preview interface received invalid arguments");
    std::vector<ag::AllowedSigner> signers;
    for (uint32_t index = 0; index < length; ++index) {
        napi_value entry{};
        check(napi_get_element(env, list, index, &entry));
        signers.push_back({wide(env, entry, "subject"), wide(env, entry, "issuerOrganization")});
    }
    return signers;
}

void set_text16(napi_env env, napi_value object, const char* name, const std::wstring& text) {
    napi_value value{};
    check(napi_create_string_utf16(env, reinterpret_cast<const char16_t*>(text.data()), text.size(), &value));
    check(napi_set_named_property(env, object, name, value));
}

napi_value verification_result(napi_env env, const ag::SignatureInfo& result) {
    napi_value output{}, checked{};
    check(napi_create_object(env, &output));
    set_text16(env, output, "subject", result.subject);
    set_text16(env, output, "issuerOrganization", result.issuer_organization);
    set_text16(env, output, "thumbprint", result.thumbprint);
    check(napi_get_boolean(env, result.revocation_checked, &checked));
    check(napi_set_named_property(env, output, "revocationChecked", checked));
    return output;
}

struct VerifyArguments {
    std::filesystem::path path;
    std::vector<ag::AllowedSigner> signers;
};

VerifyArguments verify_arguments(napi_env env, napi_callback_info info) {
    size_t count = 2;
    napi_value arguments[2]{};
    check(napi_get_cb_info(env, info, &count, arguments, nullptr, nullptr));
    if (count != 2) throw std::runtime_error("Original preview interface received invalid arguments");
    napi_value holder{};
    check(napi_create_object(env, &holder));
    check(napi_set_named_property(env, holder, "path", arguments[0]));
    return {wide(env, holder, "path"), pinned_signers(env, arguments[1])};
}

napi_value verify_file(napi_env env, napi_callback_info info) {
    return guarded(env, [&] {
        const auto request = verify_arguments(env, info);
        return verification_result(env, ag::verify_engine_file(request.path, request.signers));
    });
}

// The online revocation lookup can wait on the network, so the product verifies off the main thread.
// 在线吊销查询可能等待网络，所以产品代码在主线程之外校验。
struct VerifyWork {
    napi_async_work work{};
    napi_deferred deferred{};
    VerifyArguments request;
    std::string error;
    ag::SignatureInfo result;
};

void verify_execute(napi_env, void* data) {
    auto& work = *static_cast<VerifyWork*>(data);
    try { work.result = ag::verify_engine_file(work.request.path, work.request.signers); }
    catch (const std::exception& error) { work.error = error.what(); }
    catch (...) { work.error = "Original preview interface failed"; }
}

// A promise must always settle, so a missing error object degrades to a plain null rejection.
// promise 必须总能落定，所以无法创建错误对象时退化为以 null 拒绝。
void reject_text(napi_env env, napi_deferred deferred, const char* text) {
    napi_value message{}, error{};
    if (napi_create_string_utf8(env, text, NAPI_AUTO_LENGTH, &message) == napi_ok &&
        napi_create_error(env, nullptr, message, &error) == napi_ok) {
        napi_reject_deferred(env, deferred, error);
    } else if (napi_get_null(env, &error) == napi_ok) {
        napi_reject_deferred(env, deferred, error);
    }
}

void verify_complete(napi_env env, napi_status status, void* data) {
    std::unique_ptr<VerifyWork> work{static_cast<VerifyWork*>(data)};
    if (status != napi_ok) {
        // A cancelled or failed job never produced a verdict, so it must not resolve as an empty (passing-looking) result.
        // 被取消或失败的任务没有产出结论，不能以空结果（看似通过）的形式兑现。
        reject_text(env, work->deferred, "Original preview engine signature is not valid");
    } else try {
        if (work->error.empty()) {
            napi_resolve_deferred(env, work->deferred, verification_result(env, work->result));
        } else {
            reject_text(env, work->deferred, work->error.c_str());
        }
    } catch (...) {
        reject_text(env, work->deferred, "Original preview interface failed");
    }
    napi_delete_async_work(env, work->work);
}

napi_value verify_file_async(napi_env env, napi_callback_info info) {
    return guarded(env, [&] {
        auto work = std::make_unique<VerifyWork>();
        work->request = verify_arguments(env, info);
        napi_value promise{}, name{};
        check(napi_create_promise(env, &work->deferred, &promise));
        check(napi_create_string_utf8(env, "original-preview-verify", NAPI_AUTO_LENGTH, &name));
        check(napi_create_async_work(env, nullptr, name, verify_execute, verify_complete, work.get(), &work->work));
        if (napi_queue_async_work(env, work->work) != napi_ok) {
            napi_delete_async_work(env, work->work);
            throw std::runtime_error("Original preview interface failed");
        }
        work.release();
        return promise;
    });
}

napi_value verify_stage(napi_env env, napi_callback_info info) {
    return guarded(env, [&] {
        size_t count = 2;
        napi_value arguments[2]{};
        check(napi_get_cb_info(env, info, &count, arguments, nullptr, nullptr));
        if (count != 2) throw std::runtime_error("Original preview interface received invalid arguments");
        napi_value holder{};
        check(napi_create_object(env, &holder));
        check(napi_set_named_property(env, holder, "path", arguments[0]));
        const std::filesystem::path directory = wide(env, holder, "path");
        const ag::StageLock lock(directory, pinned_signers(env, arguments[1]));
        napi_value output{};
        check(napi_create_object(env, &output));
        set_number(env, output, "executables", static_cast<double>(lock.summary().executables));
        set_number(env, output, "files", static_cast<double>(lock.summary().files));
        set_number(env, output, "uncheckedRevocation", static_cast<double>(lock.summary().unchecked_revocation));
        return output;
    });
}

napi_value host_size(napi_env env, napi_callback_info info) {
    return guarded(env, [&] {
        size_t count = 2;
        napi_value arguments[2]{};
        check(napi_get_cb_info(env, info, &count, arguments, nullptr, nullptr));
        if (count != 2) throw std::runtime_error("Original preview interface received invalid arguments");
        const auto size = ag::preview_host_size(integer<LONG>(env, arguments[0]), integer<LONG>(env, arguments[1]));
        napi_value output{};
        check(napi_create_object(env, &output));
        set_number(env, output, "width", size.cx);
        set_number(env, output, "height", size.cy);
        return output;
    });
}

napi_value enumerate_adapters(napi_env env, napi_callback_info) {
    return guarded(env, [&] {
        winrt::com_ptr<IDXGIFactory1> factory;
        if (FAILED(CreateDXGIFactory1(IID_PPV_ARGS(factory.put())))) {
            throw std::runtime_error("Original preview could not enumerate DXGI adapters");
        }
        napi_value output{};
        check(napi_create_array(env, &output));
        for (UINT index = 0; ; ++index) {
            winrt::com_ptr<IDXGIAdapter1> adapter;
            const HRESULT found = factory->EnumAdapters1(index, adapter.put());
            if (found == DXGI_ERROR_NOT_FOUND) return output;
            DXGI_ADAPTER_DESC1 info{};
            if (FAILED(found) || FAILED(adapter->GetDesc1(&info))) {
                throw std::runtime_error("Original preview could not identify a DXGI adapter");
            }
            napi_value entry{}, hardware{};
            check(napi_create_object(env, &entry));
            check(napi_get_boolean(env, !(info.Flags & (DXGI_ADAPTER_FLAG_SOFTWARE | DXGI_ADAPTER_FLAG_REMOTE)),
                                   &hardware));
            check(napi_set_named_property(env, entry, "hardware", hardware));
            set_number(env, entry, "vendorId", info.VendorId);
            set_number(env, entry, "deviceId", info.DeviceId);
            set_number(env, entry, "subSysId", info.SubSysId);
            set_number(env, entry, "revision", info.Revision);
            set_number(env, entry, "low", info.AdapterLuid.LowPart);
            set_number(env, entry, "high", info.AdapterLuid.HighPart);
            check(napi_set_element(env, output, index, entry));
        }
    });
}

napi_value texture_adapter(napi_env env, napi_callback_info info) {
    return guarded(env, [&] {
        size_t count = 1;
        napi_value input{};
        check(napi_get_cb_info(env, info, &count, &input, nullptr, nullptr));
        if (count != 1) throw std::runtime_error("Original preview requires a receiving texture handle");
        void* data{};
        size_t size{};
        check(napi_get_buffer_info(env, input, &data, &size));
        if (size != sizeof(HANDLE)) throw std::runtime_error("Original preview receiving texture handle is invalid");
        HANDLE handle{};
        std::memcpy(&handle, data, sizeof(handle));
        winrt::com_ptr<IDXGIFactory2> factory;
        LUID adapter{};
        if (!handle || FAILED(CreateDXGIFactory1(IID_PPV_ARGS(factory.put()))) ||
            FAILED(factory->GetSharedResourceAdapterLuid(handle, &adapter))) {
            throw std::runtime_error("Original preview could not identify the receiving texture adapter");
        }
        napi_value output{};
        check(napi_create_object(env, &output));
        set_number(env, output, "low", adapter.LowPart);
        set_number(env, output, "high", adapter.HighPart);
        return output;
    });
}

void set_text(napi_env env, napi_value object, const char* name, const std::string& string) {
    napi_value value{};
    check(napi_create_string_utf8(env, string.data(), string.size(), &value));
    check(napi_set_named_property(env, object, name, value));
}

ag::PreviewDriver& driver(napi_env env, napi_callback_info info, napi_value* argument = nullptr) {
    size_t count = argument ? 1 : 0;
    napi_value self{};
    check(napi_get_cb_info(env, info, &count, argument, &self, nullptr));
    bool correct{};
    check(napi_check_object_type_tag(env, self, &tag, &correct));
    if (!correct || (argument && count != 1)) throw std::runtime_error("Wrong original preview session");
    void* data{};
    check(napi_unwrap(env, self, &data));
    if (!data) throw std::runtime_error("Original preview session expired");
    return *static_cast<ag::PreviewDriver*>(data);
}

napi_value get_stats(napi_env env, napi_callback_info info) {
    return guarded(env, [&] {
        const auto& stats = driver(env, info).stats();
        napi_value object{};
        check(napi_create_object(env, &object));
        const auto count = [&](const char* name, const std::atomic<std::uint64_t>& value) {
            set_number(env, object, name, static_cast<double>(value.load()));
        };
        count("arrived", stats.arrived);
        count("pooled", stats.pooled);
        count("published", stats.published);
        count("superseded", stats.superseded);
        count("paced", stats.paced);
        count("busy", stats.busy);
        count("publishedUs", stats.published_us);
        count("publishedMaxUs", stats.published_max_us);
        count("copyWaitUs", stats.copy_wait_us);
        count("copyWaitMaxUs", stats.copy_wait_max_us);
        count("leased", stats.leased);
        count("leaseUs", stats.lease_us);
        count("leaseMaxUs", stats.lease_max_us);
        count("takeUs", stats.take_us);
        count("takeMaxUs", stats.take_max_us);
        count("restarts", stats.restarts);
        count("pauses", stats.pauses);
    count("uncheckedRevocation", stats.unchecked_revocation);
        return object;
    });
}

// A pending wait keeps the session object alive until it settles, so the native session cannot be released under it.
// 未完成的等待会让会话对象保持存活，原生会话不会在等待期间被释放。
struct WaitWork {
    napi_async_work work{};
    napi_deferred deferred{};
    napi_ref self{};
    ag::PreviewDriver* session{};
    DWORD timeout{};
    bool ready{};
};

void wait_execute(napi_env, void* data) {
    auto& work = *static_cast<WaitWork*>(data);
    work.ready = work.session->wait(work.timeout);
}

void wait_complete(napi_env env, napi_status status, void* data) {
    std::unique_ptr<WaitWork> work{static_cast<WaitWork*>(data)};
    napi_value result{};
    if (status != napi_ok) {
        // A cancelled wait is an error, not "no frame yet", so the stream reports it instead of polling on.
        // 被取消的等待是错误而不是“暂无帧”，由数据流上报而不是继续轮询。
        reject_text(env, work->deferred, "Original preview interface failed");
    } else if (napi_get_boolean(env, work->ready, &result) == napi_ok) {
        napi_resolve_deferred(env, work->deferred, result);
    } else {
        reject_text(env, work->deferred, "Original preview interface failed");
    }
    napi_delete_async_work(env, work->work);
    napi_delete_reference(env, work->self);
}

napi_value wait_for_frame(napi_env env, napi_callback_info info) {
    return guarded(env, [&] {
        size_t count = 1;
        napi_value argument{}, self{};
        check(napi_get_cb_info(env, info, &count, &argument, &self, nullptr));
        bool correct{};
        check(napi_check_object_type_tag(env, self, &tag, &correct));
        void* data{};
        if (!correct || count != 1) throw std::runtime_error("Wrong original preview session");
        check(napi_unwrap(env, self, &data));
        if (!data) throw std::runtime_error("Original preview session expired");
        const auto timeout = integer<int>(env, argument);
        if (timeout < 0 || timeout > 1000) throw std::runtime_error("Original preview interface received invalid arguments");
        auto work = std::make_unique<WaitWork>();
        work->session = static_cast<ag::PreviewDriver*>(data);
        work->timeout = static_cast<DWORD>(timeout);
        napi_value promise{}, name{};
        check(napi_create_promise(env, &work->deferred, &promise));
        check(napi_create_reference(env, self, 1, &work->self));
        check(napi_create_string_utf8(env, "original-preview-wait", NAPI_AUTO_LENGTH, &name));
        if (napi_create_async_work(env, nullptr, name, wait_execute, wait_complete, work.get(), &work->work) != napi_ok) {
            napi_delete_reference(env, work->self);
            throw std::runtime_error("Original preview interface failed");
        }
        if (napi_queue_async_work(env, work->work) != napi_ok) {
            napi_delete_async_work(env, work->work);
            napi_delete_reference(env, work->self);
            throw std::runtime_error("Original preview interface failed");
        }
        work.release();
        return promise;
    });
}

napi_value get_status(napi_env env, napi_callback_info info) {
    return guarded(env, [&] {
        auto& session = driver(env, info);
        const auto state = session.status();
        napi_value output{};
        check(napi_create_object(env, &output));
        constexpr const char* phases[]{"starting", "running", "stopped", "failed"};
        set_text(env, output, "phase", phases[state.phase]);
        if (!state.error.empty()) set_text(env, output, "error", state.error);
        napi_value clean{};
        check(napi_get_boolean(env, state.cleanup_verified, &clean));
        check(napi_set_named_property(env, output, "cleanupVerified", clean));
        napi_value pausable{};
        check(napi_get_boolean(env, state.pausable, &pausable));
        check(napi_set_named_property(env, output, "pausable", pausable));
        return output;
    });
}

napi_value take(napi_env env, napi_callback_info info) {
    return guarded(env, [&] {
        auto& session = driver(env, info);
        const auto frame = session.take();
        if (!frame) return null_value(env);
        try {
            napi_value packet{}, handle{};
            check(napi_create_object(env, &packet));
            set_number(env, packet, "sequence", static_cast<double>(frame->sequence));
            set_number(env, packet, "sourceTime", static_cast<double>(frame->source_time));
            set_number(env, packet, "width", frame->width);
            set_number(env, packet, "height", frame->height);
            check(napi_create_buffer_copy(env, sizeof(frame->handle), &frame->handle, nullptr, &handle));
            check(napi_set_named_property(env, packet, "handle", handle));
            return packet;
        } catch (...) {
            session.release(frame->sequence);
            throw;
        }
    });
}

napi_value release(napi_env env, napi_callback_info info) {
    return guarded(env, [&] {
        napi_value argument{};
        auto& session = driver(env, info, &argument);
        double number{};
        check(napi_get_value_double(env, argument, &number));
        if (!std::isfinite(number) || std::trunc(number) != number || number < 1 || number > 9007199254740991.0 ||
            !session.release(static_cast<std::uint64_t>(number))) {
            throw std::runtime_error("Original preview texture lease did not match");
        }
        return null_value(env);
    });
}

napi_value cancel(napi_env env, napi_callback_info info) {
    return guarded(env, [&] {
        driver(env, info).cancel();
        return null_value(env);
    });
}

void finalize(napi_env, void* value, void*) {
    delete static_cast<ag::PreviewDriver*>(value);
}

napi_value begin(napi_env env, napi_callback_info info) {
    return guarded(env, [&] {
        size_t count = 1;
        napi_value options{};
        check(napi_get_cb_info(env, info, &count, &options, nullptr, nullptr));
        if (count != 1) throw std::runtime_error("Original preview admission is required");
        const auto area = property(env, options, "reserved");
        const auto adapter = property(env, options, "adapter");
        const auto coord = [&](const char* name) { return integer<LONG>(env, property(env, area, name)); };
        ag::PreviewLaunch launch{wide(env, options, "directory"), wide(env, options, "executable"),
            wide(env, options, "config"), wide(env, options, "projectFile"),
            {coord("left"), coord("top"), coord("right"), coord("bottom")},
            native_window(env, property(env, options, "workbench")),
            {integer<DWORD>(env, property(env, adapter, "low")), integer<LONG>(env, property(env, adapter, "high"))},
            integer<int>(env, property(env, options, "frameRate")), pinned_signers(env, property(env, options, "signers"))};
        napi_value output{};
        check(napi_create_object(env, &output));
        constexpr napi_property_descriptor methods[]{
            {"status", nullptr, get_status, nullptr, nullptr, nullptr, napi_default, nullptr},
            {"stats", nullptr, get_stats, nullptr, nullptr, nullptr, napi_default, nullptr},
            {"wait", nullptr, wait_for_frame, nullptr, nullptr, nullptr, napi_default, nullptr},
            {"take", nullptr, take, nullptr, nullptr, nullptr, napi_default, nullptr},
            {"release", nullptr, release, nullptr, nullptr, nullptr, napi_default, nullptr},
            {"cancel", nullptr, cancel, nullptr, nullptr, nullptr, napi_default, nullptr}
        };
        check(napi_define_properties(env, output, std::size(methods), methods));
        check(napi_type_tag_object(env, output, &tag));
        auto instance = std::make_unique<ag::PreviewDriver>(std::move(launch));
        check(napi_wrap(env, output, instance.get(), finalize, nullptr, nullptr));
        instance.release();
        return output;
    });
}

} // namespace

NAPI_MODULE_INIT() {
    constexpr napi_property_descriptor methods[]{
        {"begin", nullptr, begin, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"enumerateAdapters", nullptr, enumerate_adapters, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"ownsWindow", nullptr, owns_window, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"textureAdapter", nullptr, texture_adapter, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"hostSize", nullptr, host_size, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"verifyFile", nullptr, verify_file, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"verifyFileAsync", nullptr, verify_file_async, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"verifyStage", nullptr, verify_stage, nullptr, nullptr, nullptr, napi_default, nullptr}
    };
    if (napi_define_properties(env, exports, std::size(methods), methods) != napi_ok) return nullptr;
    return exports;
}
