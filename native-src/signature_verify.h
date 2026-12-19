#pragma once

#include <windows.h>

#include <filesystem>
#include <string>
#include <vector>

namespace ag {

// A pinned publisher: the exact leaf certificate subject plus the organization that issued it.
// 被固定的发布者：叶证书主体的完整字符串，以及签发机构的组织名。
struct AllowedSigner {
    std::wstring subject;
    std::wstring issuer_organization;
};

struct SignatureInfo {
    std::wstring subject;
    std::wstring issuer_organization;
    std::wstring thumbprint;
    // False when no revocation server could be reached and no cached answer existed; a revoked certificate is never accepted.
    // 没有任何吊销服务器可达且无缓存答复时为 false；已吊销的证书绝不会被接受。
    bool revocation_checked{};
};

// Verifies the embedded Authenticode signature of an open file and that its signer is pinned; throws a fixed message on failure.
// 校验已打开文件的内嵌 Authenticode 签名及其签名者是否在固定名单内；失败时抛出固定文本的异常。
SignatureInfo verify_signature(HANDLE file, const std::filesystem::path& display, const std::vector<AllowedSigner>& allowed);

// Opens one engine executable without following links and verifies it; used for the source gate.
// 以不跟随链接的方式打开一个引擎可执行文件并校验；用于源文件的第一道关卡。
SignatureInfo verify_engine_file(const std::filesystem::path& path, const std::vector<AllowedSigner>& allowed);

bool is_portable_executable(HANDLE file);

std::filesystem::path extended_path(const std::filesystem::path& path);

struct StageVerification {
    std::size_t executables{};
    std::size_t files{};
    std::size_t unchecked_revocation{};
};

// Holds every executable of a stage open without write or delete sharing after verifying it, so the verified bytes are the ones that run.
// 校验后以禁止写入和删除共享的方式持有暂存区内的每个可执行文件，保证被校验的字节就是将被运行的字节。
class StageLock {
public:
    StageLock(const std::filesystem::path& directory, const std::vector<AllowedSigner>& allowed);
    StageLock(const StageLock&) = delete;
    StageLock& operator=(const StageLock&) = delete;
    ~StageLock();
    const StageVerification& summary() const noexcept { return summary_; }

private:
    std::vector<HANDLE> handles_;
    StageVerification summary_;
};

} // namespace ag
