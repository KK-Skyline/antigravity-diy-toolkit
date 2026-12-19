#include "signature_verify.h"

#include <softpub.h>
#include <wincrypt.h>
#include <wintrust.h>

#include <algorithm>
#include <atomic>
#include <stdexcept>
#include <vector>

namespace ag {
namespace {

constexpr const char* kUnsigned = "Original preview engine file is not signed";
constexpr const char* kInvalid = "Original preview engine signature is not valid";
constexpr const char* kRevoked = "Original preview engine signature was revoked";
constexpr const char* kSigner = "Original preview engine signer is not allowed";
constexpr const char* kUnsafe = "Original preview stage file is unsafe";

constexpr LONG kNoSignature = static_cast<LONG>(0x800B0100);
constexpr LONG kProviderUnknown = static_cast<LONG>(0x800B0001);
constexpr LONG kSubjectForm = static_cast<LONG>(0x800B0003);
constexpr LONG kRevokedCert = static_cast<LONG>(0x800B010C);
constexpr LONG kRevocationOffline = static_cast<LONG>(0x80092013);
constexpr LONG kNoRevocationCheck = static_cast<LONG>(0x80092012);

// After one unanswered online lookup the process stops asking for the rest of the session, so an offline machine pays the wait once.
// 一次在线查询无应答后，本进程余下的校验不再联网，离线的机器只需付出一次等待。
std::atomic_bool g_network_unreachable{false};

// A file whose bytes were altered after signing reports "no signature", so a present certificate table decides which failure it is.
// 签名之后被改动的文件会报告"无签名"，因此以证书表是否存在来区分是哪一种失败。
bool has_certificate_table(HANDLE file) {
    BYTE dos[64]{};
    DWORD read{};
    LARGE_INTEGER start{};
    if (!SetFilePointerEx(file, start, nullptr, FILE_BEGIN) || !ReadFile(file, dos, sizeof(dos), &read, nullptr) || read < sizeof(dos)) return false;
    LARGE_INTEGER offset{};
    offset.QuadPart = *reinterpret_cast<const LONG*>(dos + 60);
    BYTE headers[264]{};
    if (offset.QuadPart < 0 || !SetFilePointerEx(file, offset, nullptr, FILE_BEGIN) ||
        !ReadFile(file, headers, sizeof(headers), &read, nullptr) || read < 24 + 112 + 8 * 5) return false;
    const auto magic = *reinterpret_cast<const WORD*>(headers + 24);
    const std::size_t directories = 24 + (magic == 0x20b ? 112 : magic == 0x10b ? 96 : 0);
    if (directories == 24 || read < directories + 8 * 5) return false;
    const auto size = *reinterpret_cast<const DWORD*>(headers + directories + 8 * IMAGE_DIRECTORY_ENTRY_SECURITY + 4);
    SetFilePointerEx(file, start, nullptr, FILE_BEGIN);
    return size > 0;
}

bool revocation_unknown(LONG status) { return status == kRevocationOffline || status == kNoRevocationCheck; }

struct Attempt {
    LONG status;
    SignatureInfo info;
    bool has_signer;
};

std::wstring name_string(PCCERT_CONTEXT cert, DWORD type, DWORD flags, void* parameter) {
    const auto size = CertGetNameStringW(cert, type, flags, parameter, nullptr, 0);
    std::wstring text(size, L'\0');
    if (size > 1) CertGetNameStringW(cert, type, flags, parameter, text.data(), size);
    if (!text.empty() && text.back() == L'\0') text.pop_back();
    return text;
}

std::wstring subject_text(PCCERT_CONTEXT cert) {
    const DWORD flags = CERT_X500_NAME_STR | CERT_NAME_STR_REVERSE_FLAG;
    const auto size = CertNameToStrW(cert->dwCertEncodingType, &cert->pCertInfo->Subject, flags, nullptr, 0);
    std::wstring text(size, L'\0');
    if (size > 1) CertNameToStrW(cert->dwCertEncodingType, &cert->pCertInfo->Subject, flags, text.data(), size);
    if (!text.empty() && text.back() == L'\0') text.pop_back();
    return text;
}

std::wstring thumbprint_text(PCCERT_CONTEXT cert) {
    BYTE hash[20]{};
    DWORD size = sizeof(hash);
    if (!CertGetCertificateContextProperty(cert, CERT_HASH_PROP_ID, hash, &size)) return {};
    static const wchar_t digits[] = L"0123456789ABCDEF";
    std::wstring text;
    for (DWORD index = 0; index < size; ++index) { text += digits[hash[index] >> 4]; text += digits[hash[index] & 15]; }
    return text;
}

Attempt attempt(HANDLE file, const std::filesystem::path& display, bool revocation, bool network) {
    WINTRUST_FILE_INFO target{};
    target.cbStruct = sizeof(target);
    target.pcwszFilePath = display.c_str();
    target.hFile = file;
    WINTRUST_DATA data{};
    data.cbStruct = sizeof(data);
    data.dwUIChoice = WTD_UI_NONE;
    data.fdwRevocationChecks = revocation ? WTD_REVOKE_WHOLECHAIN : WTD_REVOKE_NONE;
    data.dwUnionChoice = WTD_CHOICE_FILE;
    data.pFile = &target;
    data.dwStateAction = WTD_STATEACTION_VERIFY;
    data.dwProvFlags = WTD_SAFER_FLAG;
    if (revocation) data.dwProvFlags |= WTD_REVOCATION_CHECK_CHAIN | (network ? 0 : WTD_CACHE_ONLY_URL_RETRIEVAL);
    GUID action = WINTRUST_ACTION_GENERIC_VERIFY_V2;
    Attempt result{};
    result.status = WinVerifyTrust(static_cast<HWND>(INVALID_HANDLE_VALUE), &action, &data);
    if (data.hWVTStateData) {
        if (auto* provider = WTHelperProvDataFromStateData(data.hWVTStateData)) {
            if (auto* signer = WTHelperGetProvSignerFromChain(provider, 0, FALSE, 0)) {
                if (auto* link = WTHelperGetProvCertFromChain(signer, 0); link && link->pCert) {
                    result.info.subject = subject_text(link->pCert);
                    result.info.issuer_organization = name_string(link->pCert, CERT_NAME_ATTR_TYPE, CERT_NAME_ISSUER_FLAG,
                                                                  const_cast<char*>(szOID_ORGANIZATION_NAME));
                    result.info.thumbprint = thumbprint_text(link->pCert);
                    result.has_signer = true;
                }
            }
        }
    }
    data.dwStateAction = WTD_STATEACTION_CLOSE;
    WinVerifyTrust(static_cast<HWND>(INVALID_HANDLE_VALUE), &action, &data);
    return result;
}

} // namespace

// Staged assets sit deep in the tree, so paths past MAX_PATH must work.
// 暂存的资源在目录树里很深，所以超过 MAX_PATH 的路径也必须可用。
std::filesystem::path extended_path(const std::filesystem::path& path) {
    const auto& text = path.native();
    if (text.rfind(L"\\\\?\\", 0) == 0 || text.rfind(L"\\\\.\\", 0) == 0 || text.size() < 3 || text[1] != L':') return path;
    return std::filesystem::path(L"\\\\?\\" + text);
}

SignatureInfo verify_signature(HANDLE file, const std::filesystem::path& display, const std::vector<AllowedSigner>& allowed) {
    // Cached revocation answers first, then the network once, then no revocation data at all (reported, never for a revoked chain).
    // 先用缓存的吊销答复，再联网一次，最后才在完全没有吊销数据时放行（会如实标注，且已吊销的证书链绝不放行）。
    auto result = attempt(file, display, true, false);
    bool checked = result.status == 0;
    if (revocation_unknown(result.status) && !g_network_unreachable.load()) {
        result = attempt(file, display, true, true);
        checked = result.status == 0;
        if (revocation_unknown(result.status)) g_network_unreachable = true;
    }
    if (revocation_unknown(result.status)) {
        result = attempt(file, display, false, false);
        checked = false;
    }
    if (result.status == kNoSignature || result.status == kProviderUnknown || result.status == kSubjectForm) {
        throw std::runtime_error(has_certificate_table(file) ? kInvalid : kUnsigned);
    }
    if (result.status == kRevokedCert) throw std::runtime_error(kRevoked);
    if (result.status != 0 || !result.has_signer) throw std::runtime_error(kInvalid);
    const bool pinned = std::any_of(allowed.begin(), allowed.end(), [&](const AllowedSigner& signer) {
        return signer.subject == result.info.subject && signer.issuer_organization == result.info.issuer_organization;
    });
    if (!pinned) throw std::runtime_error(kSigner);
    result.info.revocation_checked = checked;
    return result.info;
}

bool is_portable_executable(HANDLE file) {
    BYTE header[64]{};
    DWORD read{};
    LARGE_INTEGER start{};
    if (!SetFilePointerEx(file, start, nullptr, FILE_BEGIN) || !ReadFile(file, header, sizeof(header), &read, nullptr) || read < sizeof(header)) return false;
    if (header[0] != 'M' || header[1] != 'Z') return false;
    LARGE_INTEGER offset{};
    offset.QuadPart = *reinterpret_cast<const LONG*>(header + 60);
    BYTE signature[4]{};
    LARGE_INTEGER size{};
    if (offset.QuadPart < 0 || !GetFileSizeEx(file, &size) || offset.QuadPart > size.QuadPart - 4) return false;
    if (!SetFilePointerEx(file, offset, nullptr, FILE_BEGIN) || !ReadFile(file, signature, sizeof(signature), &read, nullptr) || read < 4) return false;
    SetFilePointerEx(file, start, nullptr, FILE_BEGIN);
    return signature[0] == 'P' && signature[1] == 'E' && signature[2] == 0 && signature[3] == 0;
}

SignatureInfo verify_engine_file(const std::filesystem::path& given, const std::vector<AllowedSigner>& allowed) {
    const auto path = extended_path(given);
    HANDLE file = CreateFileW(path.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING,
                              FILE_ATTRIBUTE_NORMAL | FILE_FLAG_OPEN_REPARSE_POINT, nullptr);
    if (file == INVALID_HANDLE_VALUE) throw std::runtime_error(kUnsafe);
    struct Closer { HANDLE handle; ~Closer() { CloseHandle(handle); } } closer{file};
    BY_HANDLE_FILE_INFORMATION details{};
    if (!GetFileInformationByHandle(file, &details) || (details.dwFileAttributes & (FILE_ATTRIBUTE_REPARSE_POINT | FILE_ATTRIBUTE_DIRECTORY)) ||
        details.nNumberOfLinks != 1 || !is_portable_executable(file)) {
        throw std::runtime_error(kUnsafe);
    }
    return verify_signature(file, path, allowed);
}

StageLock::StageLock(const std::filesystem::path& directory, const std::vector<AllowedSigner>& allowed) {
    try {
        const auto stage = extended_path(std::filesystem::canonical(directory));
        std::vector<std::filesystem::path> pending{stage};
        while (!pending.empty()) {
            const auto current = pending.back();
            pending.pop_back();
            for (const auto& entry : std::filesystem::directory_iterator(current)) {
                const auto& path = entry.path();
                const auto attributes = GetFileAttributesW(path.c_str());
                if (attributes == INVALID_FILE_ATTRIBUTES || (attributes & FILE_ATTRIBUTE_REPARSE_POINT)) {
                    throw std::runtime_error(kUnsafe);
                }
                if (attributes & FILE_ATTRIBUTE_DIRECTORY) {
                    // The selected wallpaper's own files are data for the engine, never code it loads.
                    // 所选壁纸自己的文件对引擎而言是数据，而不是它会加载的代码。
                    if (current == stage && path.filename() == L"project") continue;
                    pending.push_back(path);
                    continue;
                }
                HANDLE file = CreateFileW(path.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING,
                                          FILE_ATTRIBUTE_NORMAL | FILE_FLAG_OPEN_REPARSE_POINT, nullptr);
                if (file == INVALID_HANDLE_VALUE) {
                    throw std::runtime_error(kUnsafe);
                }
                BY_HANDLE_FILE_INFORMATION information{};
                if (!GetFileInformationByHandle(file, &information) || (information.dwFileAttributes & (FILE_ATTRIBUTE_REPARSE_POINT | FILE_ATTRIBUTE_DIRECTORY)) ||
                    information.nNumberOfLinks != 1) {
                    CloseHandle(file);
                    throw std::runtime_error(kUnsafe);
                }
                ++summary_.files;
                if (!is_portable_executable(file)) { CloseHandle(file); continue; }
                handles_.push_back(file);
                const auto info = verify_signature(file, path, allowed);
                ++summary_.executables;
                if (!info.revocation_checked) ++summary_.unchecked_revocation;
            }
        }
    } catch (...) {
        for (auto handle : handles_) CloseHandle(handle);
        handles_.clear();
        throw;
    }
}

StageLock::~StageLock() {
    for (auto handle : handles_) CloseHandle(handle);
}

} // namespace ag
