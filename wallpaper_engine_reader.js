const path = require('path');
const child_process = require('child_process');
const { IMAGE_EXTENSIONS, VIDEO_EXTENSIONS, localAbsolutePath, localEntry, localFile, readLocalFile } = require('./core/wallpaper_paths');

/**
 * 高鲁棒性 Steam 路径嗅探与 Wallpaper Engine 创意工坊壁纸发现引擎
 * 通过 Windows 注册表 HKCU\Software\Valve\Steam\SteamPath 与 libraryfolders.vdf 解析，
 * 全自动发现安装在任意磁盘分区的 Steam 与 Wallpaper Engine (AppID 431960)
 */
function getSteamPathFromRegistry() {
    try {
        const out = child_process.execSync('reg query HKCU\\Software\\Valve\\Steam /v SteamPath', { encoding: 'utf8', windowsHide: true });
        const match = /SteamPath\s+REG_SZ\s+(.+)/i.exec(out);
        return match ? match[1].trim() : null;
    } catch (e) {
        return null;
    }
}

function parseLibraryFolders(vdfPath) {
    const vdf = localEntry(vdfPath, 'file');
    if (!vdf) return [];
    try {
        const text = readLocalFile(vdf, 'utf8');
        const libs = [];
        let current = null;
        for (const line of text.split(/\r?\n/)) {
            const m = /^\s*"path"\s+"([^"]+)"\s*$/.exec(line);
            if (m) {
                current = m[1].replace(/\\\\/g, '\\');
                continue;
            }
            if (current && line.includes('431960')) {
                if (!libs.includes(current)) libs.push(current);
            }
        }
        return libs;
    } catch (e) {
        return [];
    }
}

function getSteamRoots() {
    const probeCandidates = [];

    // 1. 尝试从 Windows 注册表与 libraryfolders.vdf 读取实际库路径
    const steamRoot = getSteamPathFromRegistry();
    if (steamRoot) {
        probeCandidates.push(steamRoot);
        const vdf = path.join(steamRoot, 'steamapps', 'libraryfolders.vdf');
        const vdfLibs = parseLibraryFolders(vdf);
        probeCandidates.push(...vdfLibs);
    }

    // 2. 常见兜底路径
    const commonRoots = [
        'E:/SteamLibrary',
        'C:/Program Files (x86)/Steam',
        'C:/Program Files/Steam',
        'C:/SteamLibrary',
        'D:/SteamLibrary',
        'D:/Steam',
        'F:/SteamLibrary',
        'G:/SteamLibrary'
    ];
    for (const r of commonRoots) {
        if (!probeCandidates.includes(r)) {
            probeCandidates.push(r);
        }
    }
    return probeCandidates;
}

function findWallpaperEngineConfig() {
    const roots = getSteamRoots();
    const directories = new Map();
    for (const root of roots) {
        const config = localFile(root, 'steamapps/common/wallpaper_engine/config.json', undefined, directories);
        if (config) return config.path.replace(/\\/g, '/');
    }
    return null;
}

function parseWallpaperDir(dir, monitorKey = 'Default', configPath = '') {
    const result = {
        configPath,
        monitor: monitorKey,
        filePath: path.join(dir, 'scene.pkg').replace(/\\/g, '/'),
        dir,
        title: 'Wallpaper Engine 壁纸',
        type: 'image',
        mediaPath: null,
        mediaType: 'image/jpeg',
        fileSize: 0
    };

    const directories = new Map();
    const projectFile = localFile(dir, 'project.json', undefined, directories);
    let project = {};
    if (projectFile) {
        try {
            const metadata = JSON.parse(readLocalFile(projectFile, 'utf8'));
            if (metadata && typeof metadata === 'object') project = metadata;
            if (typeof project.title === 'string') result.title = project.title;
        } catch (error) {
            if (!(error instanceof SyntaxError)) {
                console.warn('[Wallpaper] Workshop metadata could not be read:', error.code || error.name);
            }
        }
    }

    const isProjectVideo = typeof project.file === 'string' && /\.(mp4|webm)$/i.test(project.file);
    const video = (isProjectVideo && localFile(dir, project.file, VIDEO_EXTENSIONS, directories))
        || localFile(dir, 'scene_video.mp4', VIDEO_EXTENSIONS, directories);
    if (video) {
        result.type = 'video';
        result.videoPath = video.path.replace(/\\/g, '/');
        result.videoMime = path.extname(video.path).toLowerCase() === '.webm' ? 'video/webm' : 'video/mp4';
    } else if (isProjectVideo) {
        result.videoMissing = true;
    }

    const candidates = video
        ? ['preview_hd.jpg', 'preview.jpg', 'preview.png', project.preview, 'preview.gif']
        : ['preview_animated.webp', 'preview_hd.jpg', 'preview_hd.png', 'preview.gif', project.preview,
            'preview.png', 'preview.jpg', 'preview.jpeg'];
    for (const name of candidates) {
        const media = localFile(dir, name, IMAGE_EXTENSIONS, directories);
        if (!media) continue;
        const ext = path.extname(media.path).toLowerCase();
        const mediaKind = ext === '.gif' ? 'gif' : ext === '.webp' ? 'webp' : ext === '.png' ? 'png' : 'jpeg';
        result.mediaPath = media.path;
        result.mediaType = 'image/' + mediaKind;
        result.fileSize = Number(media.stat.size);
        if (!video && (mediaKind === 'gif' || mediaKind === 'webp')) result.type = mediaKind;
        break;
    }

    return result;
}

function getWallpaperById(workshopId) {
    if (!['string', 'number'].includes(typeof workshopId) || !/^\d{1,20}$/.test(String(workshopId))) return null;
    const roots = getSteamRoots();
    const directories = new Map();
    for (const root of roots) {
        const base = localAbsolutePath(root);
        if (!base) continue;
        const item = localEntry(path.join(base, 'steamapps', 'workshop', 'content', '431960', String(workshopId)),
            'directory', directories);
        if (item) return parseWallpaperDir(item.path, 'Workshop_' + workshopId);
    }
    return null;
}

function getActiveWallpaper(customMonitor = null, targetWorkshopId = null) {
    // 1. 如果显式指定了创意工坊 ID (例如 3284620554 兵长利威尔)
    if (targetWorkshopId) {
        const specific = getWallpaperById(targetWorkshopId);
        if (specific && (specific.mediaPath || specific.videoPath)) {
            return specific;
        }
    }

    // 2. 自动从 Wallpaper Engine config.json 提取当前激活的壁纸
    const configPath = findWallpaperEngineConfig();
    if (!configPath) {
        // 如果没找到 config.json，尝试 fallback 兵长壁纸
        const fallbackLevi = getWallpaperById('3284620554');
        if (fallbackLevi && fallbackLevi.mediaPath) return fallbackLevi;
        return { error: '未找到 Wallpaper Engine 配置文件 config.json' };
    }

    try {
        const config = localEntry(configPath, 'file');
        if (!config) return { error: '未找到本地壁纸配置' };
        const raw = readLocalFile(config, 'utf8');
        const cfg = JSON.parse(raw);
        let selectedWallpapers = null;

        for (const k of Object.keys(cfg)) {
            if (cfg[k] && cfg[k].general && cfg[k].general.wallpaperconfig && cfg[k].general.wallpaperconfig.selectedwallpapers) {
                selectedWallpapers = cfg[k].general.wallpaperconfig.selectedwallpapers;
                break;
            }
        }

        if (!selectedWallpapers) {
            const fallbackLevi = getWallpaperById('3284620554');
            if (fallbackLevi && fallbackLevi.mediaPath) return fallbackLevi;
            return { error: '未能从 config.json 解析到选中的壁纸配置' };
        }

        let monKey = customMonitor;
        if (!monKey || !selectedWallpapers[monKey]) {
            monKey = selectedWallpapers.Monitor0 ? 'Monitor0' : Object.keys(selectedWallpapers)[0];
        }

        const selected = selectedWallpapers[monKey];
        if (!selected || !selected.file) {
            const fallbackLevi = getWallpaperById('3284620554');
            if (fallbackLevi && fallbackLevi.mediaPath) return fallbackLevi;
            return { error: `显示器 [${monKey}] 未设置有效壁纸` };
        }

        const filePath = localAbsolutePath(selected.file);
        const dir = filePath && localEntry(path.dirname(filePath), 'directory');
        if (dir) return parseWallpaperDir(dir.path, monKey, configPath);
        const fallback = getWallpaperById('3284620554');
        return fallback && fallback.mediaPath ? fallback : { error: '未找到本地壁纸目录' };
    } catch (e) {
        const fallbackLevi = getWallpaperById('3284620554');
        if (fallbackLevi && fallbackLevi.mediaPath) return fallbackLevi;
        return { error: '解析壁纸时出错' };
    }
}

if (require.main === module) {
    const result = getActiveWallpaper();
    console.log(JSON.stringify({
        type: result?.type || null,
        hasPreview: Boolean(result?.mediaPath),
        hasVideo: Boolean(result?.videoPath),
        unavailable: Boolean(result?.error)
    }, null, 2));
}

module.exports = {
    findWallpaperEngineConfig,
    getActiveWallpaper,
    getWallpaperById
};
