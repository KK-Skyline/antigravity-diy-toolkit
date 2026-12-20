'use strict';
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const vm = require('node:vm');

const file = process.argv[2] || require('node:path').join(__dirname, '../hub.js');
const bytes = fs.readFileSync(file);
const sha = createHash('sha256').update(bytes).digest('hex');
const hub = bytes.toString('utf8');
const start = hub.indexOf('    let applicationMessages = [];');
const end = hub.indexOf('    async function openCurrentDir()');
assert.ok(start >= 0 && end > start);
const bodies = hub.slice(start, end);

const slot = (operationId, resourceId, status, code) => ({ operationId, resourceId, status, ...(code ? { code } : {}) });
const A = slot('A', 'a', 'visible');
const F = slot('F', 'f', 'failed', 'ORIGINAL_NATIVE_CHILD');
const knownF = slot('F', 'f', 'failed', 'PRESENTATION_TIMEOUT');
const Bprepared = slot('B', 'b', 'prepared');
const B = slot('B', 'b', 'visible');
const snapshot = (operation, activeResourceId, latestRequest = null, pendingOperation = null) =>
    ({ operation, activeResourceId, latestRequest, pendingOperation, enabled: Boolean(activeResourceId) });
const tick = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };

function fixture() {
    const nodes = new Map();
    const document = { getElementById(id) {
        if (!nodes.has(id)) nodes.set(id, { value: id === 'searchInput' ? '' : '100', innerHTML: '' });
        return nodes.get(id);
    } };
    const toasts = [];
    const requests = [];
    const timers = new Map();
    let timerId = 0;
    const context = vm.createContext({
        document,
        window: { HubI18n: { has: key => key === 'error.PRESENTATION_TIMEOUT', apply() {} } },
        showToast: (key, severity) => toasts.push([key, severity]),
        t: key => key,
        renderGrid() {},
        setTimeout: fn => (timers.set(++timerId, fn), timerId),
        clearTimeout: id => timers.delete(id),
        authenticatedFetch: url => new Promise((resolve, reject) => requests.push({
            url, reject, resolve: body => resolve({ ok: true, json: async () => body })
        })),
        crypto: { randomUUID: () => nextOperationId },
    });
    let nextOperationId;
    vm.runInContext(
        'let applicationRevision = 0, watchedApplication, statusTimer, authSession = true, activeResourceId = "", loadingCatalogTail = false, currentFilter = "all", selectedWp, inspectorReady = true, submittingApplication = false;' +
        'function updateApplyAvailability() {}' +
        bodies, context, { filename: 'hub.status.excerpt.js' }
    );
    const evalIn = script => vm.runInContext(script, context);
    const state = () => ({ resource: evalIn('activeResourceId'), status: document.getElementById('applyStatus').textContent || '',
        watch: evalIn('watchedApplication?.operationId || null'), toasts: toasts.slice() });
    const beginRestore = () => evalIn('restoreApplicationStatus()');
    const apply = (id, resourceId) => {
        nextOperationId = id;
        context.fixtureSelection = { id, resourceId };
        return evalIn('selectedWp = fixtureSelection; applyWallpaper()');
    };
    const take = (url) => {
        const call = requests.shift();
        assert.equal(call?.url, url);
        return call;
    };
    const restore = async body => {
        const completion = beginRestore();
        take('/api/application').resolve(body);
        await completion;
    };
    const pendingPoll = (id) => {
        const entry = timers.entries().next().value;
        assert.ok(entry, 'expected a polling timer');
        timers.delete(entry[0]);
        entry[1]();
        return take('/api/application?operationId=' + id);
    };
    return { beginRestore, restore, apply, take, pendingPoll, state };
}

const failCount = [];
const results = [];
async function check(name, run) {
    try {
        await run();
        results.push({ name, pass: true });
    } catch (error) {
        failCount.push(error);
        results.push({ name, pass: false, assertion: error.message, actual: error.actual, expected: error.expected });
    }
}

(async () => {
    await check('a fresh failure reports F and keeps last-good A, then a local B succeeds and reopens', async () => {
        const local = fixture();
        await local.restore(snapshot(A, 'a'));
        const initialToastCount = local.state().toasts.length;
        const submitF = local.apply('F', 'f');
        local.take('/api/apply').resolve(snapshot(F, 'a'));
        await submitF;
        assert.equal(local.state().resource, 'a', 'F does not remove the last-good marker');
        assert.equal(local.state().status, 'apply.retained');
        assert.deepEqual(local.state().toasts.slice(initialToastCount), [['apply.retained', 'error']], 'notify a newly submitted failure once');

        const submitB = local.apply('B', 'b');
        local.take('/api/apply').resolve(snapshot(Bprepared, 'a'));
        await submitB;
        local.pendingPoll('B').resolve(snapshot(B, 'b'));
        await tick();
        assert.equal(local.state().resource, 'b');
        assert.equal(local.state().status, 'apply.visible');
        const reopened = fixture();
        await reopened.restore(snapshot(B, 'b'));
        assert.equal(reopened.state().resource, 'b');
        assert.equal(reopened.state().status, 'apply.visible');
    });

    await check('a restored live pending F reports its newly observed failure and keeps last-good A', async () => {
        const open = fixture();
        await open.restore(snapshot(A, 'a', slot('F', 'f', 'prepared'), slot('F', 'f', 'prepared')));
        assert.equal(open.state().watch, 'F');
        assert.deepEqual(open.state().toasts.filter(([, type]) => type === 'error'), []);
        open.pendingPoll('F').resolve(snapshot(F, 'a'));
        await tick();
        assert.equal(open.state().resource, 'a');
        assert.equal(open.state().status, 'apply.retained');
        assert.deepEqual(open.state().toasts.filter(([, type]) => type === 'error'), [['apply.retained', 'error']]);
    });

    for (const [failure, reason] of [[F, 'unmapped'], [knownF, 'mapped'],
        [{ ...F, status: 'unavailable' }, 'unavailable']]) {
        await check('a cold or catalog restore shows historical F without a fresh error toast (' + reason + ')', async () => {
            const reopened = fixture();
            await reopened.restore(snapshot(failure, 'a'));
            const first = reopened.state();
            assert.equal(first.resource, 'a');
            assert.ok(first.status.includes('apply.recentFailed'), 'restore labels the older failure as historical');
            assert.ok(first.status.includes('apply.previousVisible'), 'the last-good wallpaper stays identified');
            if (failure === knownF) assert.ok(first.status.includes('error.PRESENTATION_TIMEOUT'));
            await reopened.restore(snapshot(failure, 'a'));
            assert.equal(reopened.state().status, first.status);
            assert.deepEqual(reopened.state().toasts.filter(([, type]) => type === 'error'), [], 'an existing receipt must not raise a fresh error on open or re-fetch');
        });
    }

    await check('B becoming latest visible replaces historical F inherited from the pending restore', async () => {
        const follows = fixture();
        await follows.restore(snapshot(F, 'a', Bprepared, Bprepared));
        assert.equal(follows.state().watch, 'B');
        assert.equal(follows.state().resource, 'a');
        follows.pendingPoll('B').resolve(snapshot(B, 'b'));
        await tick();
        assert.equal(follows.state().resource, 'b');
        assert.equal(follows.state().status, 'apply.visible', 'current latest B has no failed predecessor attached');
        assert.equal(follows.state().toasts.some(([, type]) => type === 'error'), false);
    });

    await check('old F poll resolves after local B succeeds and has no effect', async () => {
        const late = fixture();
        const submitOld = late.apply('F', 'f');
        late.take('/api/apply').resolve(snapshot(slot('F', 'f', 'prepared'), 'a'));
        await submitOld;
        const old = late.pendingPoll('F');
        const submitNew = late.apply('B', 'b');
        late.take('/api/apply').resolve(snapshot(B, 'b'));
        await submitNew;
        const accepted = late.state();
        old.resolve(snapshot(F, 'a'));
        await tick();
        assert.equal(accepted.resource, 'b');
        assert.equal(accepted.status, 'apply.visible');
        assert.deepEqual(late.state(), accepted, 'neither the marker, the text nor the toasts change');
    });

    await check('F poll follows an already-visible latest B returned in the same snapshot', async () => {
        const missed = fixture();
        await missed.restore(snapshot(slot('F', 'f', 'prepared'), 'a'));
        missed.pendingPoll('F').resolve(snapshot(F, 'b', B));
        await tick();
        assert.equal(missed.state().resource, 'b');
        assert.equal(missed.state().status, 'apply.visible', 'active latest B wins over the requested historical F');
        assert.deepEqual(missed.state().toasts.filter(([, type]) => type === 'error'), []);
        assert.equal(missed.state().watch, null);
    });

    await check('a local F replaced by a newer successful operation shows the active B', async () => {
        const local = fixture();
        await local.restore(snapshot(A, 'a'));
        const submitF = local.apply('F', 'f');
        local.take('/api/apply').resolve(snapshot(slot('F', 'f', 'prepared'), 'a'));
        await submitF;
        local.pendingPoll('F').resolve(snapshot({ ...F, code: 'APPLICATION_REPLACED' }, 'b', B));
        await tick();
        assert.equal(local.state().resource, 'b');
        assert.equal(local.state().status, 'apply.visible');
        assert.deepEqual(local.state().toasts.filter(([, type]) => type === 'error'), []);
    });

    await check('polling a genuine older failure yields to the newer active success', async () => {
        const oldTab = fixture();
        await oldTab.restore(snapshot(A, 'a'));
        const submitted = oldTab.apply('F', 'f');
        oldTab.take('/api/apply').resolve(snapshot(slot('F', 'f', 'prepared'), 'a'));
        await submitted;
        oldTab.pendingPoll('F').resolve(snapshot({ ...F, code: 'ORIGINAL_NATIVE_CHILD' }, 'b', B));
        await tick();
        assert.equal(oldTab.state().resource, 'b');
        assert.equal(oldTab.state().status, 'apply.visible');
        assert.deepEqual(oldTab.state().toasts.filter(([, type]) => type === 'error'), []);
    });

    await check('a direct request failure still reports its own outcome', async () => {
        const tab = fixture();
        await tab.restore(snapshot(B, 'b'));
        const submitted = tab.apply('F', 'f');
        tab.take('/api/apply').resolve(snapshot(F, 'b', B));
        await submitted;
        assert.equal(tab.state().resource, 'b');
        assert.equal(tab.state().status, 'apply.retained');
        assert.deepEqual(tab.state().toasts.filter(([, type]) => type === 'error'), [['apply.retained', 'error']]);
    });

    await check('a later failure remains distinguishable when an earlier operation is visible', async () => {
        const result = fixture();
        await result.restore(snapshot(A, 'a', F));
        assert.equal(result.state().resource, 'a');
        assert.ok(result.state().status.includes('apply.recentFailed'));
        assert.ok(result.state().status.includes('apply.previousVisible'));
        assert.deepEqual(result.state().toasts.filter(([, type]) => type === 'error'), []);
    });

    console.log(JSON.stringify({ sha, passed: results.length - failCount.length, failed: failCount.length, results }, null, 2));
    if (failCount.length) process.exitCode = 1;
})().catch(error => { console.error(error); process.exitCode = 1; });
