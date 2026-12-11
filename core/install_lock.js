'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const unique = () => process.pid + '-' + crypto.randomUUID();
const busyError = message => Object.assign(new Error(message), { code: 'ASAR_BUSY' });

function processAlive(pid) {
    try { process.kill(pid, 0); return true; }
    catch (error) {
        if (error.code === 'ESRCH') return false;
        if (error.code === 'EPERM') return true;
        throw error;
    }
}

function acquireLock(dir, filename = 'app.asar.install.lock') {
    const lock = path.join(dir, filename);
    const token = crypto.randomUUID();
    for (let attempt = 0; attempt < 3; attempt++) {
        try {
            fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, token }), { flag: 'wx', mode: 0o600, flush: true });
            return () => {
                if (JSON.parse(fs.readFileSync(lock, 'utf8')).token !== token) throw new Error('ASAR lock ownership changed');
                fs.unlinkSync(lock);
            };
        } catch (error) {
            if (error.code !== 'EEXIST') throw error;
            let raw;
            try { raw = fs.readFileSync(lock, 'utf8'); }
            catch (readError) { if (readError.code === 'ENOENT') continue; throw readError; }
            let owner;
            try { owner = JSON.parse(raw); } catch (readError) {}
            if (Number.isInteger(owner?.pid) && owner.pid > 0) {
                if (processAlive(owner.pid)) throw busyError(`ASAR install already running: ${owner.pid}`);
            } else if (Date.now() - fs.statSync(lock).mtimeMs < 30000) {
                throw busyError('ASAR lock is incomplete; retry after 30 seconds');
            }
            const recoveryGuard = `${lock}.recovery`;
            const releaseGuard = acquireRecoveryGuard(recoveryGuard);
            try {
                if (fs.readFileSync(lock, 'utf8') !== raw) throw new Error('ASAR lock changed during stale recovery');
                fs.unlinkSync(lock);
            } finally {
                releaseGuard();
            }
        }
    }
    throw new Error('Could not acquire ASAR install lock');
}

function readRecoveryGuard(guard) {
    let stat;
    try { stat = fs.lstatSync(guard, { bigint: true }); }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
    if (!stat.isDirectory()) throw busyError('Unexpected ASAR recovery guard');
    let rawOwner = null;
    try { rawOwner = fs.readFileSync(path.join(guard, 'owner.json'), 'utf8'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    return { rawOwner, updated: Number(stat.mtimeMs),
        identity: [stat.dev, stat.ino, stat.birthtimeNs, stat.mtimeNs].join(':') };
}

function sameRecoveryGuard(left, right) {
    return right && left.identity === right.identity && left.rawOwner === right.rawOwner;
}

function moveStaleRecoveryGuard(guard, abandoned, observed) {
    const pauses = process.platform === 'win32' ? [15, 30, 60, 120] : [];
    for (let attempt = 0; ; attempt++) {
        try {
            fs.renameSync(guard, abandoned);
            return true;
        } catch (error) {
            if (error.code === 'ENOENT') return false;
            if (!pauses[attempt] || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw error;
            // A concurrent process could have replaced the guard while a Windows handle held it.
            // Windows 句柄阻塞期间，另一个进程可能已经替换恢复守卫。
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, pauses[attempt]);
            if (!sameRecoveryGuard(observed, readRecoveryGuard(guard))) return false;
        }
    }
}

function acquireRecoveryGuard(guard) {
    const ownerFile = path.join(guard, 'owner.json');
    const token = crypto.randomUUID();
    for (let attempt = 0; attempt < 3; attempt++) {
        try {
            fs.mkdirSync(guard);
            try {
                fs.writeFileSync(ownerFile, JSON.stringify({ pid: process.pid, token }), { flag: 'wx', mode: 0o600, flush: true });
            } catch (error) {
                if (fs.existsSync(ownerFile)) fs.unlinkSync(ownerFile);
                fs.rmdirSync(guard);
                throw error;
            }
            return () => {
                if (JSON.parse(fs.readFileSync(ownerFile, 'utf8')).token !== token) throw new Error('ASAR recovery guard ownership changed');
                fs.unlinkSync(ownerFile);
                fs.rmdirSync(guard);
            };
        } catch (error) {
            if (error.code !== 'EEXIST') throw error;
            const observed = readRecoveryGuard(guard);
            if (!observed) continue;
            let owner;
            try { owner = JSON.parse(observed.rawOwner); } catch (readError) {}
            if (Number.isInteger(owner?.pid) && owner.pid > 0) {
                if (processAlive(owner.pid)) throw busyError('ASAR stale lock recovery is in progress');
            } else if (Date.now() - observed.updated < 30000) {
                throw busyError('ASAR stale lock recovery is in progress');
            }
            const abandoned = `${guard}.stale-${unique()}`;
            if (!moveStaleRecoveryGuard(guard, abandoned, observed)) continue;
            if (!sameRecoveryGuard(observed, readRecoveryGuard(abandoned))) {
                if (!fs.existsSync(guard)) fs.renameSync(abandoned, guard);
                throw busyError('ASAR recovery guard changed during stale recovery');
            }
            fs.rmSync(abandoned, { recursive: true });
        }
    }
    throw busyError('ASAR stale lock recovery is in progress');
}

module.exports = { acquireLock, processAlive };
