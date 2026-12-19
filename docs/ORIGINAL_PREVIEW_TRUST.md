# 原版壁纸暂存引擎的信任模型

播放创意工坊里的原版场景（Scene / Web）时，Hub 会把本机 Wallpaper Engine 的引擎复制到暂存目录再启动它，等于在一台用户机器上执行第三方代码：WE 的引擎本体，加上场景包里的资源。信任模型只回答两个问题，两者都必须通过：

1. **哪些文件允许进入暂存目录**（文件白名单）；
2. **哪些可执行文件允许作为代码运行**（Authenticode 发布者固定名单）。

这份文档是这两个名单的唯一人话说明。改名单时同时改这里、`core/wallpaper_original_runtime.js` 和 `tools/original_runtime_inventory_regression.mjs`。

## 一、文件准入：白名单矩阵

名单在 `core/wallpaper_original_runtime.js` 的 `staged`，暂存流程（`core/wallpaper_original_config.js`）只复制矩阵里列出的东西：

| 键 | 含义 |
| --- | --- |
| `required` | 缺一个就失败：`wallpaper64.exe` |
| `optional` | 有就复制，没有也不报错：`wallpaper32.exe`、`locale/core_en-us.json` |
| `trees` | 递归复制的目录：`bin`、`assets` |
| `excluded` | 明确排除的路径：引擎运行时写出来的状态（日志、workshop 缓存、播放统计、`bin/scenestorage/`）与播放场景用不到的工具/SDK（诊断 exe、单元测试 exe、CUESDK、steam_api） |
| `limits` | 规模上限：20000 个文件、单文件 512 MiB、总量 2 GiB |

不在矩阵里的文件不会被暂存。反过来，引擎目录里出现新东西时也不会自动进来——上游加文件必须手动加进矩阵。

## 二、发布者准入：精确匹配签名主体

名单在 `core/wallpaper_original_runtime.js` 的 `signers`，每项是 `{ subject, issuerOrganization }`。判定在原生层 `signature_verify.cpp` 的 `verify_signature()`：

1. `WinVerifyTrust` 以 `WTD_UI_NONE | WTD_SAFER_FLAG` 校验签名与时间戳，证书链必须到达 Windows 信任的根；
2. 取签名者证书 subject 的**完整字符串**（`CertNameToStrW`，含 `SERIALNUMBER`、`OID.1.3.6.1.4.1.311.60.2.1.x` 等法人字段），与名单逐项**全字符串相等**；
3. 签发者的组织名（issuer 的 `O`）也必须与 `issuerOrganization` 相等；
4. 任何一层不满足就抛错，映射成 `ORIGINAL_ENGINE_UNSIGNED` / `ORIGINAL_ENGINE_SIGNATURE` / `ORIGINAL_ENGINE_SIGNER` / 吊销码（映射表在 `core/wallpaper_original_config.js` 的 `SIGNATURE_STAGES`）。

近失配不放行：subject 去掉一段、截尾、尾部追加、前后空格都判为不匹配；`tools/original_runtime_inventory_regression.mjs` 里有对应的 near-miss 断言，别为了「容忍格式差异」把它放宽。

只钉全 subject 而不是只认 `CN` 的原因：`CN` 任何 CA 客户都能申请，subject 里的 `SERIALNUMBER` 和组织标识字段由 CA 核验过法人身份。

当前名单包含三张证书：Skutta Software GmbH 的现行证书、它上一张仍可用的过期证书（有签名时间戳），以及引擎随附的微软再分发组件（着色器编译器、ONNX 运行库）。

## 三、吊销检查是异步的，而且可能查不到

`verify_signature()` 的吊销策略是三级降级：

1. 第 1 步只读缓存的吊销答复（`WTD_CACHE_ONLY_URL_RETRIEVAL`），不碰网络；
2. 缓存答不出来且之前没有失败过，第 2 步才联网查一次；一旦网络不可达就记住，本次进程内不再重试；
3. 完全没有吊销数据时放行，但把 `revocation_checked` 标成 `false`——**已吊销的证书链任何时候都不放行**。

只有第 2 步会等网络，所以在播放路径上整个校验跑在 libuv 线程池里（`napi_driver.cpp` 的 `verifyFileAsync`），不占主线程、不会卡住呈现流程。`core/wallpaper_original_native.js` 的 `signatureVerifier()` 只暴露这个异步入口；`tools/original_native_wiring_regression.mjs` 断言它返回 promise 且源码不再调用同步的 `verifyFile`。`verifyFile` 同步版本只剩只读诊断与测试在用。线程池任务被取消或失败时 promise 以固定文本 `Original preview engine signature is not valid` 拒绝（对应 `ORIGINAL_ENGINE_SIGNATURE`），绝不会兑现成一个空结果。

降级发生时，`core/wallpaper_original_windows.js` 在每次 `openPreview` 里最多打一次 `ORIGINAL_ENGINE_REVOCATION_UNCHECKED` 告警，文本里只有这个稳定代码，不含路径。触发条件二选一：暂存阶段 `verifySigned` 得到的 `revocationChecked === false`（经 `core/wallpaper_original_config.js` → `core/wallpaper_original_session.js` 以 `revocationUnchecked` 传到驱动），或原生 `native.stats().uncheckedRevocation > 0`。`uncheckedRevocation` 是**这一次暂存里**有多少个可执行文件在没有吊销数据的情况下被接受，每次启动重新计算，不是跨暂存的累计数。没有吊销数据不等于签名无效，所以这里只告警不失败。

## 四、这条边界防什么、不防什么

防的是：把错误、被替换、被塞进去的引擎复制进暂存目录并执行。文件矩阵挡住「顺手复制了整个安装目录」，签名名单挡住「换成自己签的 exe」。

不防的是：同一用户下已经能写文件的进程。暂存目录上的 StageLock 只锁 PE 文件本身（见 `core/wallpaper_original_windows.js` 里调用 `addon.begin` 之前的那段注释），同用户进程仍可写暂存目录里的其它文件。信任模型是准入闸门，不是沙箱。

### 引擎进程的环境变量：只有实机验证

引擎不继承主进程的环境。原生层 `owned_preview.cpp` 的 `sanitized_environment()` 构造环境块，经 `CreateProcessW` 的 `lpEnvironment` 传给引擎，约定如下：

- 只保留 24 个白名单名字（`SystemRoot`、`SystemDrive`、`windir`、`TEMP`、`TMP`、`USERPROFILE`、`APPDATA`、`LOCALAPPDATA`、`ProgramData`、`ProgramFiles`/`ProgramFiles(x86)`/`ProgramW6432`、`CommonProgramFiles`/`CommonProgramFiles(x86)`/`CommonProgramW6432`、`COMPUTERNAME`、`USERNAME`、`USERDOMAIN`、`HOMEDRIVE`、`HOMEPATH`、`PROCESSOR_ARCHITECTURE`、`NUMBER_OF_PROCESSORS`、`PUBLIC`、`ALLUSERSPROFILE`）；
- `PATH` 固定为 `%SystemRoot%\System32;%SystemRoot%;%SystemRoot%\System32\Wbem`；
- `NODE_OPTIONS`、`ELECTRON_RUN_AS_NODE` 和用户 `PATH` 里的任何目录都不会进入引擎。

这条约定**没有自动化回归**，只靠实机验证。原因：要抓到「`lpEnvironment` 被改成 `nullptr`」这类接线错误，必须真的启动一个子进程再读它的环境块；而原生模块不提供只读环境块或任意启动进程的测试出口——前者抓不到接线错误，后者会在产品二进制里多出一个主进程 JS 可调用的启动器。所以不为测试扩大这个攻击面。

改动 `owned_preview.cpp` 或重建 `.node` 之后，在 Electron 实机上手工验证：

1. 启动实机 harness（交接包里的 `harness4.cjs`，用随附的内置场景，`SCENARIO=fps,env`），并在父进程环境里预先设置 `NODE_OPTIONS`、`ELECTRON_RUN_AS_NODE` 和一个带自定义目录的 `PATH` 作为探针；
2. 该场景用 `NtQueryInformationProcess` + `ReadProcessMemory` 读出引擎子进程 PEB 里的环境块；
3. 断言：变量名都在上面的白名单内，`PATH` 恰为上面那一条，探针变量与自定义目录都不存在。

## 五、上游换发证书时怎么办

上游换证书后，旧 subject 匹配不上，原版播放会统一以 `ORIGINAL_ENGINE_SIGNER` 失败。处置顺序：

1. 用失败详情或 `addon.verifyFile(文件, runtime.signers)` 拿到实际签名的 subject 与 issuer 组织名；
2. 把新 subject **追加**进 `core/wallpaper_original_runtime.js` 的 `signers`，不要删旧项（老版本客户端仍在用旧证书签名，且有时间戳）；
3. 同步更新 `tools/original_runtime_inventory_regression.mjs` 里的期望名单与 near-miss 用例；
4. 跑 `node --test tools/original_runtime_inventory_regression.mjs` 与全套回归。

不允许的「省事」做法：只匹配 `CN`、丢掉 `issuerOrganization`、吊销数据缺失时静默放行、把近失配当成格式差异。

## 六、相关文件

| 文件 | 作用 |
| --- | --- |
| `core/wallpaper_original_runtime.js` | 文件矩阵与签名者名单（唯一数据源） |
| `core/wallpaper_original_config.js` | 暂存流程、`verifySigned`、错误码映射 |
| `core/wallpaper_original_native.js` | `signatureVerifier()`，把 `verifyFileAsync` 接给上层 |
| `core/wallpaper_original_windows.js` | 引擎启动、吊销未查告警、StageLock |
| `tools/original_runtime_inventory_regression.mjs` | 名单与 near-miss 的回归断言 |
| `native-src/` | 原生源码与 `build.cmd`；本仓库只带构建好的 `core/wallpaper_original_capture.node`，源码在交接包 `native-src/`（15 个文件） |

重建原生模块：在任意工作目录复制一份 `native-src/`，在 VS2022 BuildTools + Windows SDK 10.0.26100 + Node 头文件（默认 `%LOCALAPPDATA%\node-gyp\Cache\24.13.0`，可用 `W2_NODE_SDK` 覆盖）环境里执行 `build.cmd`，产物 `driver.node` 覆盖 `core/wallpaper_original_capture.node`。脚本用 `/Brepro` 构建，PE 头里没有时间戳，两次构建只应差 debug 目录里的 PDB GUID 与匿名命名空间名。仅改 JS 侧名单不需要重建。
