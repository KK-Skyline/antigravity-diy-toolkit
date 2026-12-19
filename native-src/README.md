# 从源码构建 Windows 原生预览模块

这里是 [原生预览](../docs/ORIGINAL_PREVIEW_TRUST.md) 对应的第六版构建输入。仓库已有 [预编译模块](../core/wallpaper_original_capture.node)。常规安装无需编译。下列步骤只在空的临时目录中生成 driver.node，不会替换已安装的客户端或仓库文件。

## 准备环境

- Windows x64，Visual Studio 2022 Build Tools，安装 C++ 桌面工具、MSVC 14.44.35207 和 Windows SDK 10.0.26100.0。脚本按默认安装路径调用 vcvars64.bat，检查工具集与 SDK 版本。非默认安装时只调整临时副本中的路径并记录差异。
- Node.js 24.13.0 的开发文件，目标 N-API 8。默认根目录为 %LOCALAPPDATA%\node-gyp\Cache\24.13.0。已有其他位置的同版 SDK 时，设置当前终端的 W2_NODE_SDK，根目录下应有 include\node\node_api.h 和 x64\node.lib。脚本不下载依赖。
- 在干净的 PowerShell 会话中从仓库根目录运行。避免通过 CL、_CL_、LINK、_LINK_ 注入额外选项。

~~~powershell
$ErrorActionPreference = 'Stop'
$src = (Resolve-Path .\native-src).Path
$ref = (Resolve-Path .\core\wallpaper_original_capture.node).Path
$dir = New-Item -ItemType Directory -Path (Join-Path $env:TEMP ([guid]::NewGuid().ToString('N')))
Copy-Item "$src\*.cpp","$src\*.h","$src\build.cmd" -Destination $dir.FullName
Push-Location $dir.FullName
try {
    cmd.exe /d /c .\build.cmd
    if ($LASTEXITCODE -ne 0) { throw "build.cmd failed ($LASTEXITCODE)" }
    Get-FileHash -Algorithm SHA256 -LiteralPath $ref,(Resolve-Path .\driver.node).Path
    Write-Output $dir.FullName
} finally {
    Pop-Location
}
~~~

[build.cmd](build.cmd) 只编译 owned_preview、preview_capture、preview_driver、signature_verify 和 napi_driver 五个翻译单元。probe_resize、synth_d3d、synth_fps 和 synthetic_wallpaper 是辅助实验源，未链接进模块。编译成功后保留临时目录以便比对。不要把生成的对象文件、导入库或临时模块提交进仓库。

## 来源与核验范围

原始交接目录未完整留存。我们对第六版串行计时实验的源码反向应用当时的计时补丁，随后正向重放，14 个文件与实验留档逐字节相同。包括五个编译单元、四个头文件、四个辅助源和一份脚本。旧交接说明提及的第十五件未获确认。保留 [输入摘要](SHA256SUMS)。所有编译输入保持原字节。未参与编译的 probe_resize.cpp 仅清理末尾空行，恢复时的原始摘要为 5f99111890a75d5c0dd133f8d4ae5873516ba356002564a389c74b908c2eedca。实验模块和计时补丁均未加入运行路径。

| 核对对象 | SHA-256 |
|---|---|
| 留存的串行计时实验模块 | 3ce64049f4300c1359b4f9f110a4b5e2f268e46237912c0f28f837e433e9dcd2 |
| 撤回的计时补丁 | b75d779ddb33fce8fea3517d1dcf9bd967897b31334f9009c648702fc5df11ce |
| a63aa8e 中的预编译模块 | 290d9d874d39d37f2ac99c0e69a13d38953cfab39252a3223c190383e936c67b |
| 该模块 .text 原始节数据，偏移 1024，长度 181760 | bd2ab918543f6e9c55569d4f81a40e6d88e9be4adc260e2e153fa6c4e5a5cc05 |

两次独立复编均得到 294912 字节，.text 与仓库模块完全一致。启用 /Brepro 后整文件摘要仍不同。两次与原件各差 56 字节，包括文件头、两条调试目录和导出目录的时间戳字段，REPRO 记录及 Cancelled 类型名中的匿名命名空间标识。逐项核对后其他字节一致。这些位置和数量仅描述本次构建，不能用作新版本的忽略规则。

重新验证时先核对输入摘要，再比对完整文件。若不同，按实际 PE 节表核对每个差异及其来源。不要仅凭大小或代码段一致就替换模块。构建核验不覆盖加载、画面、进程退出或发布验收。
