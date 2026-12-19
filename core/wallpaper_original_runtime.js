'use strict';

// Publishers whose signed code may run inside the staged engine, and the parts of the local install that are staged.
// 暂存的引擎中允许运行其代码的发布者，以及本机安装目录中会被暂存的部分。
// A subject is pinned exactly and the issuing organization must match too; the chain must also reach a root Windows trusts.
// 主体按完整字符串固定，签发机构的组织名也必须一致；证书链还必须到达 Windows 信任的根。
module.exports = Object.freeze({
    signers: Object.freeze([
        // Wallpaper Engine's own code, in the certificate in use and in the one it replaced (still timestamped, now expired).
        // Wallpaper Engine 自身的代码：当前证书，以及已被替换的上一张证书（有时间戳，现已过期）。
        Object.freeze({
            subject: 'CN=Skutta Software GmbH, O=Skutta Software GmbH, L=Leverkusen, C=DE, SERIALNUMBER=HRB 110119, OID.2.5.4.15=Private Organization, OID.1.3.6.1.4.1.311.60.2.1.1=Köln, OID.1.3.6.1.4.1.311.60.2.1.2=Nordrhein-Westfalen, OID.1.3.6.1.4.1.311.60.2.1.3=DE',
            issuerOrganization: 'DigiCert, Inc.'
        }),
        Object.freeze({
            subject: 'CN=Skutta Software GmbH, O=Skutta Software GmbH, L=Leverkusen, S=Nordrhein-Westfalen, C=DE, SERIALNUMBER=HRB 110119, OID.2.5.4.15=Private Organization, OID.1.3.6.1.4.1.311.60.2.1.1=Köln, OID.1.3.6.1.4.1.311.60.2.1.2=Nordrhein-Westfalen, OID.1.3.6.1.4.1.311.60.2.1.3=DE',
            issuerOrganization: 'DigiCert, Inc.'
        }),
        // Microsoft redistributables the engine ships (the shader compiler and the ONNX runtime).
        // 引擎随附的微软再分发组件（着色器编译器与 ONNX 运行库）。
        Object.freeze({
            subject: 'CN=Microsoft Corporation, O=Microsoft Corporation, L=Redmond, S=Washington, C=US',
            issuerOrganization: 'Microsoft Corporation'
        })
    ]),
    staged: Object.freeze({
        required: Object.freeze(['wallpaper64.exe']),
        optional: Object.freeze(['wallpaper32.exe', 'locale/core_en-us.json']),
        trees: Object.freeze(['bin', 'assets']),
        // Run-time state the engine writes, plus tools and third-party SDKs that playing a scene does not need.
        // 引擎运行时写入的状态，以及播放场景不需要的工具和第三方 SDK。
        excluded: Object.freeze(['bin/debug.log', 'bin/uilog.txt', 'bin/wallpaperuilog.txt', 'bin/workshopcache.json',
            'bin/workshopcache_editor.json', 'bin/playliststatetime.bin', 'bin/thumbnail.cache', 'bin/scenestorage/',
            'bin/diagnostics32.exe', 'bin/unittestsceneeditor32.exe', 'bin/CUESDK.x64_2017.dll', 'bin/CUESDK_2017.dll',
            'bin/steam_api.dll', 'bin/steam_api64.dll']),
        limits: Object.freeze({ files: 20000, fileBytes: 512 * 1024 * 1024, totalBytes: 2 * 1024 * 1024 * 1024 })
    })
});
