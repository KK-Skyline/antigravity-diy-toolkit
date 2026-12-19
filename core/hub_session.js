'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { sameFileIdentity } = require('./file_identity');

const TOKEN = /^[0-9a-f]{64}$/;
const AUTH_WINDOW = 30_000;
const CLIENT_CLOCK_SKEW = 1000;
const SESSION_WINDOW = 60 * 60 * 1000;
const MAX_PENDING = 256;

function getPrivateRuntimeDir(home = os.homedir()) {
    const base = process.platform === 'win32' ? (process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'))
        : process.platform === 'darwin' ? path.join(home, 'Library', 'Application Support')
            : path.join(home, '.local', 'state');
    return path.join(base, 'antigravity2-cn');
}

function checkPrivateEntry(stat, checkType) {
    if (!checkType(stat) || (process.platform !== 'win32' && (stat.uid !== BigInt(process.getuid()) || (stat.mode & 0o077n)))) {
        throw Object.assign(new Error('Unsafe Hub identity permissions'), { code: 'HUB_IDENTITY_PERMISSIONS' });
    }
}

function loadHubKey({ create = false } = {}) {
    const directory = path.join(getPrivateRuntimeDir(), 'hub');
    const file = path.join(directory, 'identity.key');
    if (create) fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    checkPrivateEntry(fs.lstatSync(directory, { bigint: true }), stat => stat.isDirectory() && !stat.isSymbolicLink());
    const open = () => fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    let fd;
    try {
        fd = open();
    } catch (error) {
        if (error.code !== 'ENOENT' || !create) throw error;
        try {
            fs.writeFileSync(file, crypto.randomBytes(32), { flag: 'wx', mode: 0o600 });
        } catch (writeError) {
            if (writeError.code !== 'EEXIST') throw writeError;
        }
        fd = open();
    }
    try {
        const stat = fs.fstatSync(fd, { bigint: true });
        checkPrivateEntry(stat, entry => entry.isFile() && entry.nlink === 1n && entry.size === 32n);
        const visible = fs.lstatSync(file, { bigint: true });
        if (!visible.isFile() || !sameFileIdentity(visible, stat)) {
            throw Object.assign(new Error('Hub identity changed'), { code: 'HUB_IDENTITY_CHANGED' });
        }
        return fs.readFileSync(fd);
    } finally {
        fs.closeSync(fd);
    }
}

function token() {
    return crypto.randomBytes(32).toString('hex');
}

function proof(key, purpose, ...parts) {
    return crypto.createHmac('sha256', key).update([purpose, ...parts].join('\n')).digest('hex');
}

function matches(expected, actual) {
    return typeof actual === 'string' && TOKEN.test(actual) &&
        crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(actual, 'hex'));
}

function withinWindow(expires, clockSkew = 0) {
    const now = Date.now();
    return Number.isSafeInteger(expires) && expires >= now && expires <= now + AUTH_WINDOW + clockSkew;
}

function prune(map, now) {
    for (const [key, value] of map) {
        if (value.expires < now) map.delete(key);
    }
}

function createHubAuth(key, selectDefaultTarget = () => null) {
    const instance = token();
    const usedLaunches = new Map();
    const tickets = new Map();
    const sessions = new Map();

    return {
        challenge(origin, nonce) {
            if (typeof nonce !== 'string' || !TOKEN.test(nonce)) return null;
            const expires = Date.now() + AUTH_WINDOW;
            return { instance, expires, proof: proof(key, 'server', origin, instance, nonce, expires) };
        },
        launch(origin, nonce, expires, clientProof, scope = '') {
            const now = Date.now();
            if ((scope !== '' && (typeof scope !== 'string' || !TOKEN.test(scope))) ||
                typeof nonce !== 'string' || !TOKEN.test(nonce) || !withinWindow(expires) ||
                !matches(proof(key, 'client', origin, instance, nonce, expires, scope), clientProof)) return null;
            prune(usedLaunches, now);
            prune(tickets, now);
            if (usedLaunches.has(nonce) || usedLaunches.size >= MAX_PENDING || tickets.size >= MAX_PENDING) return null;
            usedLaunches.set(nonce, { expires });
            const ticket = token();
            const target = scope ? { scope } : selectDefaultTarget();
            tickets.set(ticket, { origin, target, expires: now + AUTH_WINDOW });
            return { ticket, proof: proof(key, 'launch', origin, instance, nonce, ticket, scope) };
        },
        exchange(origin, ticket) {
            const now = Date.now();
            const pending = tickets.get(ticket);
            if (!pending || pending.origin !== origin) return null;
            tickets.delete(ticket);
            if (pending.expires < now) return null;
            prune(sessions, now);
            if (sessions.size >= MAX_PENDING) return null;
            const session = token();
            sessions.set(session, { origin, target: pending.target, expires: now + SESSION_WINDOW });
            return session;
        },
        authorizedSession(origin, authorization) {
            const match = typeof authorization === 'string' && /^Bearer ([0-9a-f]{64})$/.exec(authorization);
            const session = match && sessions.get(match[1]);
            return session && session.origin === origin && session.expires >= Date.now() ? session : null;
        }
    };
}

function requestJson(origin, route, headers, deadline, method = 'GET') {
    return new Promise((resolve, reject) => {
        const signal = AbortSignal.timeout(Math.max(1, deadline - Date.now()));
        const request = http.request(origin + route, { headers, signal, method }, response => {
            response.on('error', reject);
            if (response.statusCode !== 200 || !response.headers['content-type']?.startsWith('application/json')) {
                resolve(null);
                response.destroy();
                return;
            }
            let body = '';
            response.setEncoding('utf8');
            response.on('data', chunk => {
                body += chunk;
                if (body.length > 1024) {
                    resolve(null);
                    response.destroy();
                }
            });
            response.on('end', () => {
                try { resolve(JSON.parse(body)); }
                catch { resolve(null); }
            });
        });
        request.on('error', reject);
        request.end();
    });
}

async function requestHubTicket(origin, key, deadline = Date.now() + 1000, scope = '') {
    if (!/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(origin)) throw new Error('Invalid Hub origin');
    const nonce = token();
    const headers = { 'X-Hub-Nonce': nonce };
    let challenge;
    try {
        challenge = await requestJson(origin, '/_hub/challenge', headers, deadline);
    } catch (error) {
        if (error.code === 'ECONNREFUSED') return { status: 'offline' };
        if (['ABORT_ERR', 'ECONNRESET', 'EPIPE'].includes(error.code)) return { status: 'pending' };
        throw error;
    }
    if (!challenge || !Buffer.isBuffer(key) || typeof challenge.instance !== 'string' ||
        !TOKEN.test(challenge.instance) || !withinWindow(challenge.expires, CLIENT_CLOCK_SKEW) ||
        !matches(proof(key, 'server', origin, challenge.instance, nonce, challenge.expires), challenge.proof)) {
        return { status: 'foreign' };
    }
    const grant = await requestJson(origin, '/_hub/launch', {
        ...headers, 'X-Hub-Expires': String(challenge.expires),
        'X-Hub-Installation': scope,
        'X-Hub-Proof': proof(key, 'client', origin, challenge.instance, nonce, challenge.expires, scope)
    }, deadline, 'POST');
    if (!grant || typeof grant.ticket !== 'string' || !TOKEN.test(grant.ticket) ||
        !matches(proof(key, 'launch', origin, challenge.instance, nonce, grant.ticket, scope), grant.proof)) {
        return { status: 'foreign' };
    }
    return { status: 'ready', ticket: grant.ticket };
}

function hubLaunchURL(origin, ticket) {
    if (!TOKEN.test(ticket) || !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(origin)) throw new Error('Invalid Hub launch');
    // Open the stage page directly; it redeems the ticket for its own tab session instead of passing a dashboard.
    // 直接打开选关页；由选关页自己把票据兑换成标签页会话，不再经过管理页。
    return origin + '/candidates/b-select.html#launch=' + ticket;
}

function launchDirectory(runtimeDir, create = false) {
    const hub = path.join(runtimeDir, 'hub');
    checkPrivateEntry(fs.lstatSync(hub, { bigint: true }), stat => stat.isDirectory());
    const directory = path.join(hub, 'launch');
    if (create) fs.mkdirSync(directory, { mode: 0o700, recursive: true });
    checkPrivateEntry(fs.lstatSync(directory, { bigint: true }), stat => stat.isDirectory());
    return directory;
}

function launchDocumentName(ticket) {
    return 'launch-' + crypto.createHash('sha256').update(ticket).digest('hex') + '.html';
}

function createBrowserLaunchDocument(origin, ticket, runtimeDir = getPrivateRuntimeDir()) {
    const script = 'location.replace(' + JSON.stringify(hubLaunchURL(origin, ticket)) + ');';
    const csp = crypto.createHash('sha256').update(script).digest('base64');
    const file = path.join(launchDirectory(runtimeDir, true), launchDocumentName(ticket));
    fs.writeFileSync(file, '<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer">' +
        '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'sha256-' + csp + '\'">' +
        '<title>Wallpaper Hub</title><script>' + script + '</script>', { flag: 'wx', mode: 0o600 });
    return file;
}

function clearBrowserLaunchDocuments(ticket, runtimeDir = getPrivateRuntimeDir()) {
    try {
        const directory = launchDirectory(runtimeDir);
        if (ticket) {
            if (!TOKEN.test(ticket)) throw new Error('Invalid Hub ticket');
            fs.rmSync(path.join(directory, launchDocumentName(ticket)), { force: true });
            return;
        }
        for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
            if (!entry.isFile() || !/^launch-[a-f0-9]{64}\.html$/.test(entry.name)) continue;
            const file = path.join(directory, entry.name);
            const stat = fs.lstatSync(file, { throwIfNoEntry: false });
            if (stat?.isFile() && Date.now() - stat.mtimeMs > AUTH_WINDOW) fs.rmSync(file, { force: true });
        }
    } catch (error) {
        if (error.code !== 'ENOENT') throw error;
    }
}

module.exports = { createHubAuth, getPrivateRuntimeDir, hubLaunchURL, loadHubKey, requestHubTicket,
    createBrowserLaunchDocument, clearBrowserLaunchDocuments };
