const path = require('path');
const fs = require('node:fs');
const os = require('node:os');
const crypto = require('node:crypto');
const child_process = require('child_process');
const { IMAGE_EXTENSIONS, VIDEO_EXTENSIONS, localAbsolutePath, localEntry, localFile, readLocalFile,
    localEntryAsync, localFileAsync, readLocalFileAsync, openLocalFile, relativeMediaPath, powershellPath,
    fileRevision, directoryRevision, steamPathFromLookup } = require('./core/wallpaper_paths');
const WORKSHOP_SUBDIR = path.join('steamapps', 'workshop', 'content', '431960');
const WORKSHOP_ID = /^\d{1,20}$/;
const RESOURCE_ID = /^[0-9a-f]{64}$/;

/**
 * 高鲁棒性 Steam 路径嗅探与 Wallpaper Engine 创意工坊壁纸发现引擎
 * 通过 Windows 注册表 HKCU\Software\Valve\Steam\SteamPath 与 libraryfolders.vdf 解析，
 * 全自动发现安装在任意磁盘分区的 Steam 与 Wallpaper Engine (AppID 431960)
 */
function getSteamPathFromRegistry() {
    let steamPath;
    try {
        const out = child_process.execSync('reg query HKCU\\Software\\Valve\\Steam /v SteamPath',
            { encoding: 'latin1', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
        const match = /SteamPath\s+REG_SZ\s+(.+)/i.exec(out);
        steamPath = match?.[1].trim() || null;
    } catch {
        return null;
    }
    if (!steamPath || !/[^\x20-\x7e]|\?/.test(steamPath)) return steamPath;

    // reg.exe can replace characters outside its code page with question marks.
    // reg.exe 可能把代码页中无法表示的字符替换成问号。
    const readUnicodePath = "$value = [Microsoft.Win32.Registry]::GetValue('HKEY_CURRENT_USER\\Software\\Valve\\Steam', 'SteamPath', $null); " +
        'if ($value -is [string]) { [Console]::Write([Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($value))) }';
    try {
        const encoded = child_process.execFileSync(powershellPath(), ['-NoProfile', '-NonInteractive', '-Command', readUnicodePath],
            { encoding: 'ascii', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 });
        return localAbsolutePath(Buffer.from(encoded, 'base64').toString('utf16le'));
    } catch (error) {
        console.warn('[Wallpaper] Could not read the Unicode Steam installation path:', error.code || error.name);
        return null;
    }
}

function parseLibraryFolders(vdfPath, directories, parsedFiles) {
    const vdf = localEntry(vdfPath, 'file', directories);
    if (!vdf || parsedFiles.has(vdf.path)) return [];
    try {
        const text = readLocalFile(vdf, 'utf8');
        parsedFiles.add(vdf.path);
        return Array.from(text.matchAll(/^\s*"path"\s+"([^"\r\n]+)"\s*$/gm), match =>
            match[1].replace(/\\\\/g, '\\'));
    } catch (error) {
        console.warn('[Wallpaper] Steam library list could not be read:', error.code || error.name);
        return [];
    }
}

function getSteamRoots(directories = new Map()) {
    const commonRoots = process.platform === 'win32' ? [
        'E:/SteamLibrary',
        'C:/Program Files (x86)/Steam',
        'C:/Program Files/Steam',
        'C:/SteamLibrary',
        'D:/SteamLibrary',
        'D:/Steam',
        'F:/SteamLibrary',
        'G:/SteamLibrary'
    ] : process.platform === 'darwin' ? [path.join(os.homedir(), 'Library/Application Support/Steam')]
        : [path.join(os.homedir(), '.local/share/Steam'), path.join(os.homedir(), '.steam/steam')];
    const freshPath = steamPathFromLookup(directories);
    const steamRoot = freshPath === undefined ? getSteamPathFromRegistry() : freshPath;
    const installations = new Set(steamRoot ? [steamRoot, ...commonRoots] : commonRoots);
    const candidates = new Set();
    const parsedFiles = new Set();
    for (const root of installations) {
        candidates.add(root);
        for (const library of parseLibraryFolders(path.join(root, 'steamapps', 'libraryfolders.vdf'), directories, parsedFiles)) {
            candidates.add(library);
        }
    }
    return [...candidates];
}

function findWallpaperEngineConfig() {
    const directories = new Map();
    for (const root of getSteamRoots(directories)) {
        const config = localFile(root, 'steamapps/common/wallpaper_engine/config.json', undefined, directories);
        if (config) return config.path.replace(/\\/g, '/');
    }
    return null;
}

function workshopRoots(directories) {
    const result = new Map();
    for (const root of getSteamRoots(directories)) {
        const absolute = localAbsolutePath(root);
        const directory = absolute && localEntry(path.join(absolute, WORKSHOP_SUBDIR), 'directory', directories);
        if (directory) result.set(directory.path, directory);
    }
    return [...result.values()];
}

function workshopMetadata(bytes) {
    let metadata;
    const manifestDigest = bytes && crypto.createHash('sha256').update(bytes).digest('hex');
    if (bytes) {
        try {
            const value = JSON.parse(bytes.toString('utf8'));
            if (value && typeof value === 'object' && !Array.isArray(value)) metadata = value;
        } catch (error) {
            if (!(error instanceof SyntaxError)) throw error;
        }
    }
    const entryName = relativeMediaPath(metadata?.file);
    const ext = path.extname(entryName || '').toLowerCase();
    const declared = typeof metadata?.type === 'string' ? metadata.type.toLowerCase() : '';
    const type = ['scene', 'web', 'video', 'image', 'application', 'preset'].includes(declared) ? declared
        : !declared && VIDEO_EXTENSIONS.has(ext) ? 'video'
            : !declared && IMAGE_EXTENSIONS.has(ext) ? 'image' : 'other';
    const fileTypeMatches = ({
        video: VIDEO_EXTENSIONS.has(ext), image: IMAGE_EXTENSIONS.has(ext), scene: ['.pkg', '.json'].includes(ext),
        web: ext === '.html' || ext === '.htm', application: ext === '.exe'
    })[type];
    // A published scene can refer to the scene.json entry inside its adjacent package.
    // 已发布的场景可以在清单中引用同目录包内的 scene.json 条目。
    const fallback = type === 'scene' && entryName === 'scene.json' ? 'scene.pkg' : null;
    return { metadata, manifestDigest, entryName, type, fileTypeMatches, fallback };
}

function workshopResourceId(dir, revisions, type, entryName) {
    return crypto.createHash('sha256').update(JSON.stringify([dir, revisions, type, entryName])).digest('hex');
}

function catalogueIdForDriveAlias(selection, directories) {
    if (process.platform !== 'win32' || !/^[a-z]:[\\/]/.test(selection.dir || '')) return null;
    const canonicalDir = selection.dir[0].toUpperCase() + selection.dir.slice(1);
    const candidate = workshopSelectionPath({ ...selection, dir: canonicalDir }, workshopRoots(directories));
    if (!candidate) return null;
    const directory = localEntry(candidate, 'directory', directories);
    if (!directory) return null;
    const resource = workshopResource(directory, directories);
    const legacyId = workshopResourceId(selection.dir, resource.revisions, resource.type,
        relativeMediaPath(resource.metadata?.file));
    return legacyId === selection.resourceId ? resource.resourceId : null;
}

function workshopResourceFrom(directory, manifest, facts, entry) {
    const { metadata, manifestDigest, entryName, type } = facts;
    const dir = directory.path;
    const id = path.basename(dir);
    const revisions = { directory: directoryRevision(directory), manifest: fileRevision(manifest),
        manifestDigest, entry: fileRevision(entry) };
    // Preparing a poster may update the directory timestamps without changing the project.
    // 生成封面可能改变文件夹时间戳，项目身份保持原样。
    const resourceId = workshopResourceId(dir, revisions, type, entryName);
    return { dir, id, resourceId, type, entry, metadata, revisions, mtime: Number(directory.stat.mtimeMs) };
}

function workshopResource(directory, directories) {
    const dir = directory.path;
    const manifest = localFile(dir, 'project.json', undefined, directories);
    let bytes;
    if (manifest && manifest.stat.size <= 1024n * 1024n) {
        try { bytes = readLocalFile(manifest); }
        catch (error) { console.warn('[Wallpaper] Workshop metadata could not be read:', error.code || error.name); }
    }
    const facts = workshopMetadata(bytes);
    let entry = facts.fileTypeMatches ? localFile(dir, facts.entryName, undefined, directories) : null;
    if (!entry && facts.fallback) entry = localFile(dir, facts.fallback, undefined, directories);
    return workshopResourceFrom(directory, manifest, facts, entry);
}

async function workshopResourceAsync(directory, directories) {
    const dir = directory.path;
    const manifest = await localFileAsync(dir, 'project.json', undefined, directories);
    let bytes;
    if (manifest && manifest.stat.size <= 1024n * 1024n) {
        try { bytes = await readLocalFileAsync(manifest); }
        catch (error) { console.warn('[Wallpaper] Workshop metadata could not be read:', error.code || error.name); }
    }
    const facts = workshopMetadata(bytes);
    let entry = facts.fileTypeMatches ? await localFileAsync(dir, facts.entryName, undefined, directories) : null;
    if (!entry && facts.fallback) entry = await localFileAsync(dir, facts.fallback, undefined, directories);
    return workshopResourceFrom(directory, manifest, facts, entry);
}

function listWorkshop(directories = new Map()) {
    const result = [];
    for (const root of workshopRoots(directories)) {
        let items;
        try { items = fs.readdirSync(root.path, { withFileTypes: true }); }
        catch (error) {
            console.warn('[Wallpaper] Workshop library could not be read:', error.code || error.name);
            continue;
        }
        directories.set(root.path, items);
        for (const item of items) {
            if (!item.isDirectory() || !WORKSHOP_ID.test(item.name)) continue;
            const dir = localEntry(path.join(root.path, item.name), 'directory', directories);
            if (dir) result.push(workshopResource(dir, new Map(directories)));
        }
    }
    return result;
}

async function readCatalogTasks(values, read) {
    const ordered = new Array(values.length);
    let next = 0;
    async function readEntries() {
        while (next < values.length) {
            const index = next++;
            ordered[index] = await read(values[index]);
        }
    }
    const batch = await Promise.allSettled(Array.from({ length: Math.min(16, values.length) }, readEntries));
    const rejected = batch.find(result => result.status === 'rejected');
    if (rejected) throw rejected.reason;
    return ordered.filter(Boolean);
}

async function listWorkshopWithPreviews(directories, knownRoots, publishPrefix) {
    const discoveries = [];
    for (const root of knownRoots) {
        let entries;
        try { entries = await fs.promises.readdir(root.path, { withFileTypes: true }); }
        catch (error) {
            console.warn('[Wallpaper] Workshop library could not be read:', error.code || error.name);
            continue;
        }
        directories.set(root.path, entries);
        for (const item of entries) {
            if (item.isDirectory() && WORKSHOP_ID.test(item.name)) discoveries.push(path.join(root.path, item.name));
        }
    }
    const discovered = await readCatalogTasks(discoveries,
        candidate => localEntryAsync(candidate, 'directory', new Map(directories)));
    discovered.sort((a, b) => Number(b.stat.mtimeMs) - Number(a.stat.mtimeMs));
    async function read(directory) {
        const lookup = new Map(directories);
        const resource = await workshopResourceAsync(directory, lookup);
        return { resource, preview: await workshopPreviewAsync(resource, lookup) };
    }
    if (!publishPrefix || discovered.length <= 48) return readCatalogTasks(discovered, read);
    const first = await readCatalogTasks(discovered.slice(0, 48), read);
    await publishPrefix(first);
    const remaining = await readCatalogTasks(discovered.slice(48), read);
    return first.concat(remaining);
}

function workshopSelectionPath(selection, knownRoots) {
    if (!selection || !WORKSHOP_ID.test(selection.id) || !RESOURCE_ID.test(selection.resourceId)) return null;
    const root = knownRoots.find(root => path.join(root.path, selection.id) === selection.dir);
    return root ? path.join(root.path, selection.id) : null;
}

function resolveWorkshopResource(selection, directories = new Map(), knownRoots = workshopRoots(directories)) {
    const candidate = workshopSelectionPath(selection, knownRoots);
    if (!candidate) return null;
    const dir = localEntry(candidate, 'directory', directories);
    const result = dir && workshopResource(dir, directories);
    return result?.resourceId === selection.resourceId ? result : null;
}

async function resolveWorkshopResourceAsync(selection, directories, knownRoots) {
    const candidate = workshopSelectionPath(selection, knownRoots);
    if (!candidate) return null;
    const dir = await localEntryAsync(candidate, 'directory', directories);
    const result = dir && await workshopResourceAsync(dir, directories);
    return result?.resourceId === selection.resourceId ? result : null;
}

function workshopPreviewCandidates(resource) {
    const declared = resource.metadata?.preview;
    const candidates = [declared, 'preview.gif', 'preview.jpg', 'preview.png', 'preview.jpeg']
        .filter(name => resource.type !== 'video' || typeof name !== 'string' ||
            !/^preview_(?:hd|animated)[.]/i.test(path.basename(name)))
        .map(name => ({ name, declared: name === declared, derived: false }));
    if (resource.type === 'video') {
        candidates.unshift({ name: 'preview_hd.' + resource.resourceId + '.jpg', derived: true });
    }
    return candidates;
}

function currentWorkshopPreview(preview, resource, { declared, derived }) {
    // A cover named in the manifest can stay valid when its video is independently updated.
    // 视频独立更新时，清单中明确声明的封面仍可有效。
    return preview && (declared || derived || resource.type !== 'video' || !resource.entry ||
        (preview.stat.mtimeNs >= resource.entry.stat.mtimeNs && preview.stat.ctimeNs >= resource.entry.stat.ctimeNs));
}

function workshopPreview(resource, directories = new Map()) {
    if (resource.type === 'image') return resource.entry;
    for (const candidate of workshopPreviewCandidates(resource)) {
        const preview = localFile(resource.dir, candidate.name, IMAGE_EXTENSIONS, directories);
        if (currentWorkshopPreview(preview, resource, candidate)) return preview;
    }
    return null;
}

async function workshopPreviewAsync(resource, directories) {
    if (resource.type === 'image') return resource.entry;
    for (const candidate of workshopPreviewCandidates(resource)) {
        const preview = await localFileAsync(resource.dir, candidate.name, IMAGE_EXTENSIONS, directories);
        if (currentWorkshopPreview(preview, resource, candidate)) return preview;
    }
    return null;
}

function validScenePackage(entry) {
    const size = Number(entry.stat.size);
    const fd = openLocalFile(entry);
    try {
        const header = Buffer.alloc(16);
        if (fs.readSync(fd, header, 0, header.length, 0) !== header.length ||
            header.readUInt32LE(0) !== 8 || !/^PKGV\d{4}$/.test(header.toString('ascii', 4, 12))) return false;
        const entries = header.readUInt32LE(12);
        if (!entries || entries > Math.floor((size - header.length) / 13)) return false;
        let offset = header.length;
        let end = 0;
        let found = false;
        for (let index = 0; index < entries; index++) {
            if (fs.readSync(fd, header, 0, 4, offset) !== 4) return false;
            const length = header.readUInt32LE(0);
            if (!length || offset + 12 + length > size) return false;
            if (length === 10) {
                if (fs.readSync(fd, header, 0, length, offset + 4) !== length) return false;
                found ||= header.toString('ascii', 0, length) === 'scene.json';
            }
            offset += 4 + length;
            if (fs.readSync(fd, header, 0, 8, offset) !== 8) return false;
            end = Math.max(end, header.readUInt32LE(0) + header.readUInt32LE(4));
            offset += 8;
        }
        return found && end > 0 && offset + end <= size;
    } finally {
        fs.closeSync(fd);
    }
}

function workshopPreparationError(resource) {
    if (!resource?.metadata) return 'INVALID_PROJECT';
    if (!['video', 'image', 'scene', 'web'].includes(resource.type)) return 'UNSUPPORTED_PROJECT';
    if (!resource.entry || resource.entry.stat.size === 0n) return 'MISSING_MEDIA';
    if (resource.type === 'scene' && /\.pkg$/i.test(resource.entry.path) && !validScenePackage(resource.entry)) {
        return 'INVALID_PROJECT';
    }
    return ['scene', 'web'].includes(resource.type) ? 'ENGINE_REQUIRED' : null;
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

function getWallpaperForSelection(selection) {
    const item = resolveWorkshopResource(selection);
    return item ? parseWallpaperDir(item.dir, 'Workshop_' + item.id) : null;
}

function getWallpaperById(workshopId) {
    if (!['string', 'number'].includes(typeof workshopId) || !WORKSHOP_ID.test(String(workshopId))) return null;
    const directories = new Map();
    let directory;
    for (const root of workshopRoots(directories)) {
        const item = localEntry(path.join(root.path, String(workshopId)), 'directory', directories);
        if (!item) continue;
        if (directory) return null;
        directory = item.path;
    }
    return directory ? parseWallpaperDir(directory, 'Workshop_' + workshopId) : null;
}

function getActiveWallpaper(customMonitor = null, targetWorkshopId = null) {
    if (targetWorkshopId) {
        return getWallpaperById(targetWorkshopId) || { error: '未找到所选的创意工坊壁纸' };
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
    getWallpaperById,
    getWallpaperForSelection,
    workshopRoots,
    listWorkshop,
    listWorkshopWithPreviews,
    catalogueIdForDriveAlias,
    resolveWorkshopResource,
    resolveWorkshopResourceAsync,
    workshopPreview,
    workshopPreviewAsync,
    workshopPreparationError
};
