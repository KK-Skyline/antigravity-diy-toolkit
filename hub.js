let allWallpapers = [];
    let catalogLoaded = false;
    let currentFilter = 'all';
    let selectedWp = null;
    let inspectorRevision = 0;
    let inspectorReady = false;
    let submittingApplication = false;
    let activeResourceId = '';
    let watchedApplication = null;
    let statusTimer;
    const sessionStorageKey = 'wallpaper-hub-session';
    const t = (key, vars) => window.HubI18n.t(key, vars);
    const tokenPattern = /^[0-9a-f]{64}$/;
    let authSession = null;
    let sessionLoad = 0;
    let listLoad = 0;
    let applicationRevision = 0;
    let loadingCatalogTail = false;
    let renderedSearchGrid = null;
    try {
      const stored = sessionStorage.getItem(sessionStorageKey);
      if (tokenPattern.test(stored)) authSession = stored;
    } catch {
      // The session remains usable in memory when browser storage is disabled.
      // 浏览器禁用存储时，会话仍可在内存中使用。
    }

    function saveSession(value) {
      authSession = value;
      try {
        if (value) sessionStorage.setItem(sessionStorageKey, value);
        else sessionStorage.removeItem(sessionStorageKey);
      } catch {
        // Browser storage is optional; never fall back to cookies.
        // 浏览器存储是可选的，不回退到 Cookie。
      }
    }

    function showLocked() {
      sessionLoad++;
      listLoad++;
      applicationRevision++;
      loadingCatalogTail = false;
      saveSession(null);
      changedSources.clear();
      previewContent.clear();
      clearPreviewCache();
      allWallpapers = [];
      catalogLoaded = false;
      document.getElementById('emptyTip').classList.add('hidden');
      activeResourceId = '';
      watchedApplication = null;
      clearTimeout(statusTimer);
      showApplicationStatus();
      selectedWp = null;
      const grid = document.getElementById('grid');
      clearGridPreviews(grid);
      grid.replaceChildren();
      renderedSearchGrid = null;
      for (const id of ['countAll', 'countScene', 'countVideo', 'countWeb']) document.getElementById(id).textContent = '0';
      closeDrawer();
      document.getElementById('drawerTitle').textContent = '';
      document.getElementById('drawerTypeBadge').textContent = '';
      document.getElementById('steamLink').removeAttribute('href');
      setStatus('session.reopen');
    }

    // The badge keeps its message key so a language switch re-renders it in place.
    // 徽标保留文案 key，切换语言时可原地重绘。
    function setStatus(key, vars) {
      const badge = document.getElementById('statBadge');
      badge.dataset.i18n = key;
      if (vars) badge.dataset.i18nVars = JSON.stringify(vars);
      else delete badge.dataset.i18nVars;
      badge.textContent = t(key, vars);
    }

    function serverMessage(data, fallbackKey) {
      const key = 'error.' + data?.code;
      if (data?.code && window.HubI18n.has(key)) return t(key);
      if (window.HubI18n.getLocale() !== 'zh-CN') return t(fallbackKey);
      return data?.error || t(fallbackKey);
    }

    async function loadSession() {
      const params = new URLSearchParams(location.hash.slice(1));
      if (!params.has('launch')) {
        if (authSession) return fetchWallpapers();
        showLocked();
        return;
      }
      const ticket = params.get('launch');
      history.replaceState(null, '', location.pathname + location.search);
      showLocked();
      if (!tokenPattern.test(ticket)) return;
      const load = sessionLoad;
      try {
        const response = await fetch('/_hub/session', {
          method: 'POST', mode: 'same-origin', credentials: 'omit', redirect: 'error', cache: 'no-store',
          headers: { Authorization: 'Bearer ' + ticket }
        });
        if (load !== sessionLoad) return;
        if (!response.ok) return showLocked();
        const { session } = await response.json();
        if (load !== sessionLoad) return;
        if (!tokenPattern.test(session)) return showLocked();
        saveSession(session);
        // Navigate only after the same tab can carry the session. Keep the controls usable without storage or WebGL.
        // 仅在同一标签页可以延续会话时跳转。存储或 WebGL 不可用时保留管理功能。
        let canSelect = false;
        try {
          canSelect = sessionStorage.getItem(sessionStorageKey) === session &&
            Boolean(document.createElement('canvas').getContext('webgl2'));
        } catch {
          canSelect = false;
        }
        if (canSelect && location.pathname !== '/library') return location.replace('/candidates/b-select.html');
        await fetchWallpapers();
      } catch {
        if (load === sessionLoad) showLocked();
      }
    }

    async function authenticatedFetch(route, options = {}) {
      const session = authSession;
      if (!session) throw new Error(t('session.reopen'));
      const response = await fetch(route, {
        ...options, mode: 'same-origin', credentials: 'omit', redirect: 'error', cache: 'no-store',
        headers: { ...options.headers, Authorization: 'Bearer ' + session }
      });
      if (response.status === 401) {
        if (session === authSession) showLocked();
        throw new Error(t('session.reopen'));
      }
      return response;
    }

    const maxPreviewRequests = 6;
    const maxWarmPreviewRequests = 18;
    const maxBatchPreviews = 30;
    const maxAnimationHeavyWarmBatch = 24;
    const previewCacheBytes = 80 * 1024 * 1024;
    const previewCacheEntries = 128;
    const previewBatchTypes = ['', 'image/jpeg', 'image/png', 'image/gif', 'image/webp'];
    const previewIdleMs = 60_000;
    const previewMaxAgeMs = 300_000;
    const previewLoads = new Map();
    const visiblePreviews = new Set();
    const changedSources = new Set();
    const previewContent = new Map();
    const previewCache = new Map();
    let cachedPreviewBytes = 0;
    let previewExpiryTimer = 0;
    let drawerPreview = null;
    let previewFrame = 0;

    const previewObserver = new IntersectionObserver(entries => {
      let changed = false;
      for (const { target, isIntersecting } of entries) {
        if (setPreviewVisibility(target, isIntersecting)) changed = true;
      }
      if (changed) dispatchVisiblePreviews();
    });

    function setPreviewVisibility(img, visible) {
      if (!img.isConnected || visible === visiblePreviews.has(img)) return false;
      if (visible) {
        visiblePreviews.add(img);
        if (changedSources.has(img.dataset.preview)) showPreviewError(img, true, 'preview.sourceChanged');
      } else {
        visiblePreviews.delete(img);
        clearPreview(img);
      }
      return true;
    }

    function clearPreview(img) {
      const current = previewLoads.get(img);
      if (current) {
        current.controller.abort();
        previewLoads.delete(img);
      }
      img.removeAttribute('src');
      if (current?.url) URL.revokeObjectURL(current.url);
      showPreviewError(img, false);
    }

    function clearGridPreviews(grid) {
      previewObserver.disconnect();
      previewObserver.takeRecords();
      for (const img of grid.querySelectorAll('img[data-preview]')) clearPreview(img);
      visiblePreviews.clear();
    }

    function showPreviewError(img, failed, key = 'preview.failed') {
      img.style.visibility = failed ? 'hidden' : '';
      const status = img.parentElement?.querySelector('[data-preview-error]');
      if (status) {
        status.hidden = !failed;
        if (failed) {
          status.dataset.i18n = key;
          status.textContent = t(key);
        }
      }
    }

    function dropCachedPreview(id) {
      const entry = previewCache.get(id);
      if (entry) cachedPreviewBytes -= entry.blob.size;
      previewCache.delete(id);
    }

    function clearPreviewCache() {
      clearTimeout(previewExpiryTimer);
      previewExpiryTimer = 0;
      previewCache.clear();
      cachedPreviewBytes = 0;
    }

    function expirePreviewCache() {
      clearTimeout(previewExpiryTimer);
      previewExpiryTimer = 0;
      const now = performance.now();
      let nextExpiry = Infinity;
      for (const [id, entry] of previewCache) {
        if (entry.expiresAt <= now) dropCachedPreview(id);
        else nextExpiry = Math.min(nextExpiry, entry.expiresAt);
      }
      if (Number.isFinite(nextExpiry)) previewExpiryTimer = setTimeout(expirePreviewCache, nextExpiry - now);
    }

    function matchingPreviewBacking(digest, type, now) {
      for (const entry of previewCache.values()) {
        if (entry.digest === digest && entry.blob.type === type && entry.expiresAt > now) return entry;
      }
    }

    function cachePreview(id, blob, digest, createdAt = performance.now()) {
      dropCachedPreview(id);
      const now = performance.now();
      // Keep independent resource leases and charge each entry the full encoded size.
      // 资源租约各自独立，每条缓存仍按完整编码体积计费。
      const backing = matchingPreviewBacking(digest, blob.type, now);
      if (backing) {
        blob = backing.blob;
        createdAt = Math.min(createdAt, backing.createdAt);
      }
      const expiresAt = Math.min(createdAt + previewMaxAgeMs, now + previewIdleMs);
      if (blob.size > previewCacheBytes || expiresAt <= now) return blob;
      while (previewCache.size >= previewCacheEntries || cachedPreviewBytes + blob.size > previewCacheBytes) {
        dropCachedPreview(previewCache.keys().next().value);
      }
      previewCache.set(id, { blob, digest, createdAt, expiresAt });
      cachedPreviewBytes += blob.size;
      expirePreviewCache();
      return blob;
    }

    function invalidatePreviewSource(id) {
      changedSources.add(id);
      previewContent.delete(id);
      dropCachedPreview(id);
      for (const [img, current] of previewLoads) {
        if (current.id !== id) continue;
        clearPreview(img);
        showPreviewError(img, true, 'preview.sourceChanged');
      }
    }

    let activePreviewBatch = null;

    function collectBatchCandidates() {
      const top = Math.max(0, document.querySelector('header')?.getBoundingClientRect().bottom || 0);
      const bottom = window.innerHeight;
      const candidates = [];
      for (const img of visiblePreviews) {
        if (!img.isConnected || needsSinglePreview(img) ||
            changedSources.has(img.dataset.preview) || previewLoads.has(img)) continue;
        const rect = img.getBoundingClientRect();
        const height = Math.max(0, Math.min(rect.bottom, bottom) - Math.max(rect.top, top));
        candidates.push({ img, coverage: height / Math.max(1, rect.height) });
      }
      const ordered = candidates.sort((a, b) => b.coverage - a.coverage);
      const full = ordered.filter(item => item.coverage >= .995);
      const now = performance.now();
      const isWarm = ({ img }) => {
        const id = img.dataset.preview;
        const cached = previewCache.get(id);
        return cached && cached.expiresAt > now && previewContent.has(id);
      };
      const warmFull = full.length > 0 && full.every(isWarm);
      if (!warmFull) return ordered.slice(0, maxBatchPreviews).map(item => item.img);
      const expanded = ordered.filter(isWarm).slice(0, maxBatchPreviews);
      // Pace cached animations independently of cold file reads.
      // 已缓存的动图按独立额度安排，冷封面读取不受影响。
      const animations = expanded.filter(({ img }) => img.dataset.animatedPreview === '1').length;
      const batch = animations * 2 > expanded.length ? full.slice(0, maxAnimationHeavyWarmBatch) : expanded;
      return batch.map(item => item.img);
    }


    const directPreviewFallback = new WeakSet();
    const directPreviewJobs = new Set();
    const batchDecodeJobs = new Set();

    function needsSinglePreview(img) {
      return img.dataset.largePreview === '1' || directPreviewFallback.has(img) || !img.dataset.previewRevision;
    }

    function hasPreviewSlot(reused = false) {
      const limit = reused ? maxWarmPreviewRequests : maxPreviewRequests;
      return directPreviewJobs.size + batchDecodeJobs.size < limit;
    }

    function startSinglePreview(img, id, revision) {
      const job = loadPreview(img, id, revision).finally(() => {
        directPreviewJobs.delete(job);
        schedulePreviews();
      });
      directPreviewJobs.add(job);
    }

    function makeFrameReader(reader) {
      let pending = new Uint8Array(0);
      return async function read(length, allowEof = false) {
        const parts = [];
        while (length > 0) {
          if (pending.length === 0) {
            const item = await reader.read();
            if (item.done) {
              if (allowEof && parts.length === 0) return null;
              throw new Error('Truncated preview batch');
            }
            pending = item.value;
          }
          const size = Math.min(length, pending.length);
          parts.push(pending.subarray(0, size));
          pending = pending.subarray(size);
          length -= size;
        }
        return parts;
      };
    }

    function coalesceFrame(parts) {
      const joined = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
      let offset = 0;
      for (const part of parts) {
        joined.set(part, offset);
        offset += part.length;
      }
      return joined;
    }

    function selectBatchItem(img) {
      const id = img.dataset.preview;
      const controller = new AbortController();
      const lease = previewCache.get(id);
      const content = previewContent.get(id) || null;
      const current = { id, controller, url: null };
      previewLoads.set(img, current);
      return { img, id, current, lease, content, revision: img.dataset.previewRevision,
        reuse: Boolean(lease && lease.expiresAt > performance.now() && content) };
    }

    function canReuseBatchPreview(item) {
      return item.reuse && previewCache.get(item.id) === item.lease && item.lease.expiresAt > performance.now();
    }

    function decodePreview(img, signal) {
      return new Promise((resolve, reject) => {
        const expected = img.getAttribute('src');
          const cleanup = () => {
          img.removeEventListener('load', loaded);
          img.removeEventListener('error', failed);
          signal.removeEventListener('abort', canceled);
        };
        const canceled = () => { cleanup(); resolve(); };
        const failed = () => {
          if (img.getAttribute('src') !== expected) return;
          cleanup();
          reject(new Error('Preview image failed to load'));
        };
        const loaded = () => {
          if (img.currentSrc !== expected) return;
          if (!img.naturalWidth) { failed(); return; }
          canceled();
        };
        img.addEventListener('load', loaded);
        img.addEventListener('error', failed);
        signal.addEventListener('abort', canceled, { once: true });
        if (signal.aborted) canceled();
        else if (img.complete && img.currentSrc === expected) loaded();
      });
    }

    async function mountPreparedPreview(img, current, digest, blob, backingCreatedAt = Infinity) {
      const id = current.id;
      if (previewLoads.get(img) !== current || current.controller.signal.aborted || !img.isConnected) return;
      const pinned = previewContent.get(id);
      if (pinned && digest !== pinned) return invalidatePreviewSource(id);
      if (digest) {
        previewContent.set(id, digest);
        const createdAt = Math.min(previewCache.get(id)?.createdAt ?? performance.now(), backingCreatedAt);
        blob = cachePreview(id, blob, digest, createdAt);
      }
      current.url = URL.createObjectURL(blob);
      img.decoding = 'async';
      img.src = current.url;
      await decodePreview(img, current.controller.signal);
    }

    function failPreview(img, current) {
      if (current.controller.signal.aborted) return;
      dropCachedPreview(current.id);
      img.removeAttribute('src');
      if (current.url) URL.revokeObjectURL(current.url);
      current.url = null;
      showPreviewError(img, true);
    }

    async function loadPreviewBatch(images) {
      const items = images.map(selectBatchItem);
      const pending = new Map(items.map((item, index) => [index, item]));
      const controller = new AbortController();
      const session = authSession;
      activePreviewBatch = controller;
      let reader;
      const stopWhenUnused = () => {
        if (Array.from(pending.values()).every(item => item.current.controller.signal.aborted)) controller.abort();
      };
      for (const item of items) item.current.controller.signal.addEventListener('abort', stopWhenUnused);
      try {
        const response = await authenticatedFetch('/api/preview-batch', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
          body: JSON.stringify({ items: items.map(({ id, revision, content, reuse }) => ({ resourceId: id, revision, content, reuse })) })
        });
        if (!response.ok || !response.body) throw new Error('Preview batch unavailable');
        reader = response.body.getReader();
        const read = makeFrameReader(reader);
        while (pending.size) {
          const header = new DataView(coalesceFrame(await read(8)).buffer);
          const index = header.getUint8(0);
          const status = header.getUint16(1);
          const length = header.getUint32(3);
          const type = previewBatchTypes[header.getUint8(7)];
          const item = pending.get(index);
          if (!item || length > 16 * 1024 * 1024 || (status !== 200 && length !== 0) ||
              (status === 200 && !type)) {
            throw new Error('Invalid preview batch frame');
          }
          const digest = status === 200 || status === 204
            ? Array.from(coalesceFrame(await read(32)), byte => byte.toString(16).padStart(2, '0')).join('') : null;
          const parts = await read(length);
          pending.delete(index);
          if (controller.signal.aborted || session !== authSession) return;
          if (status === 401) {
            showLocked();
            return;
          }
          if (item.current.controller.signal.aborted || !item.img.isConnected) continue;
          if (status === 409) {
            invalidatePreviewSource(item.id);
            continue;
          }
          const reused = status === 204;
          if (status === 413 || status === 503 || (reused && !canReuseBatchPreview(item))) {
            directPreviewFallback.add(item.img);
            clearPreview(item.img);
            continue;
          }
          if (!digest) {
            showPreviewError(item.img, true);
            continue;
          }
          while (!hasPreviewSlot(reused)) await Promise.race([...directPreviewJobs, ...batchDecodeJobs]);
          if (item.current.controller.signal.aborted || !item.img.isConnected) continue;
          if (reused && !canReuseBatchPreview(item)) {
            directPreviewFallback.add(item.img);
            clearPreview(item.img);
            continue;
          }
          const backing = reused ? item.lease : matchingPreviewBacking(digest, type, performance.now());
          const blob = backing?.blob ?? new Blob(parts, { type });
          const decode = mountPreparedPreview(item.img, item.current, digest, blob, backing?.createdAt)
            .catch(() => failPreview(item.img, item.current)).finally(() => {
              batchDecodeJobs.delete(decode);
              schedulePreviews();
            });
          batchDecodeJobs.add(decode);
        }
        if (await read(1, true)) throw new Error('Unexpected preview batch trailer');
      } catch {
        if (!controller.signal.aborted) {
          for (const { img, current } of pending.values()) {
            if (current.controller.signal.aborted) continue;
            directPreviewFallback.add(img);
            clearPreview(img);
          }
        }
      } finally {
        if (reader) await reader.cancel().catch(() => {});
        for (const item of items) item.current.controller.signal.removeEventListener('abort', stopWhenUnused);
        if (activePreviewBatch === controller) activePreviewBatch = null;
        schedulePreviews();
      }
    }

    function schedulePreviews() {
      if (previewFrame || !authSession || document.hidden) return;
      previewFrame = requestAnimationFrame(runPreviewQueue);
    }

    function dispatchVisiblePreviews() {
      if (previewFrame) cancelAnimationFrame(previewFrame);
      runPreviewQueue();
    }

    function updateVisiblePreviews() {
      if (!authSession || document.hidden) return;
      const cards = document.getElementById('grid').children;
      let first = 0;
      let end = cards.length;
      // Grid cards follow row order, so a jump need not measure every offscreen card.
      // 网格卡片按行排列，跳屏时无需测量所有屏外卡片。
      while (first < end) {
        const middle = Math.floor((first + end) / 2);
        if (cards[middle].getBoundingClientRect().bottom > 0) end = middle;
        else first = middle + 1;
      }
      const newlyVisible = new Set();
      for (let index = first; index < cards.length; index++) {
        const img = cards[index].querySelector('img[data-preview]');
        if (!img) continue;
        const rect = img.getBoundingClientRect();
        if (rect.top >= window.innerHeight) break;
        if (img.dataset.preview && rect.bottom > 0) newlyVisible.add(img);
      }
      previewObserver.takeRecords();
      let changed = false;
      for (const img of visiblePreviews) {
        if (!newlyVisible.has(img) && setPreviewVisibility(img, false)) changed = true;
      }
      for (const img of newlyVisible) {
        if (setPreviewVisibility(img, true)) changed = true;
      }
      if (changed) dispatchVisiblePreviews();
    }

    function runPreviewQueue() {
      previewFrame = 0;
      if (!authSession || document.hidden) return;
      if (drawerPreview && !changedSources.has(drawerPreview.id) &&
          hasPreviewSlot() && !previewLoads.has(drawerPreview.img)) {
        startSinglePreview(drawerPreview.img, drawerPreview.id, drawerPreview.revision);
      }
      for (const img of visiblePreviews) {
        if (!hasPreviewSlot()) break;
        if (img.isConnected && needsSinglePreview(img) &&
            !changedSources.has(img.dataset.preview) && !previewLoads.has(img)) {
          startSinglePreview(img, img.dataset.preview, img.dataset.previewRevision);
        }
      }
      if (!activePreviewBatch) {
        const candidates = collectBatchCandidates();
        if (candidates.length > 1) void loadPreviewBatch(candidates);
        else if (candidates.length && hasPreviewSlot()) {
          const img = candidates[0];
          startSinglePreview(img, img.dataset.preview, img.dataset.previewRevision);
        }
      }
    }

    async function fetchPreview(id, query, signal) {
      let busyRetries = 0;
      while (true) {
        const response = await authenticatedFetch('/api/preview/' + id + (query.size ? '?' + query : ''), { signal });
        if (signal.aborted) return response;
        if (response.status === 413 && query.has('revision') && !query.has('original') && !query.has('reuse')) {
          await response.body?.cancel();
          query.set('original', '1');
        } else if (response.status === 503 && busyRetries < 2) {
          await response.body?.cancel();
          busyRetries++;
          await new Promise(resolve => setTimeout(resolve, 150 * busyRetries));
        } else {
          return response;
        }
      }
    }

    async function loadPreview(img, id, revision) {
      const current = { id, controller: new AbortController(), url: null };
      previewLoads.set(img, current);
      try {
        const query = new URLSearchParams();
        if (revision) query.set('revision', revision);
        const expectedDigest = previewContent.get(id);
        if (expectedDigest && revision) query.set('content', expectedDigest);
        const lease = previewCache.get(id);
        const reuse = Boolean(expectedDigest && revision && lease && lease.expiresAt > performance.now());
        if (reuse) query.set('reuse', '1');
        else if (revision && img.dataset.largePreview === '1') query.set('original', '1');
        const response = await fetchPreview(id, query, current.controller.signal);
        if (current.controller.signal.aborted) return;
        if (response.status === 409) return invalidatePreviewSource(id);
        if (response.status === 413) return showPreviewError(img, true, 'preview.tooLarge');
        if (response.status === 503) return showPreviewError(img, true, 'preview.busy');
        if (!response.ok) throw new Error('HTTP ' + response.status);
        const digest = response.headers.get('X-Hub-Preview-Digest');
        if (revision && !tokenPattern.test(digest)) throw new Error('Invalid preview digest');
        if (response.status === 204 && (!reuse || previewCache.get(id) !== lease ||
            lease.expiresAt <= performance.now())) {
          if (previewCache.get(id) === lease) dropCachedPreview(id);
          previewLoads.delete(img);
          return;
        }
        const blob = response.status === 204 ? lease.blob : await response.blob();
        if (current.controller.signal.aborted || !img.isConnected) return;
        await mountPreparedPreview(img, current, digest, blob);
      } catch {
        failPreview(img, current);
      }
    }

    function suspendPreviews() {
      for (const img of previewLoads.keys()) clearPreview(img);
      clearPreviewCache();
    }

    // 初始化加载
    window.addEventListener('DOMContentLoaded', () => {
      loadSession();
      window.addEventListener('hashchange', loadSession);
      window.HubI18n.onChange(updateApplicationStatus);
      window.addEventListener('offline', showLocked);
      window.addEventListener('pagehide', suspendPreviews);
      window.addEventListener('pageshow', schedulePreviews);
      window.addEventListener('scroll', updateVisiblePreviews, { passive: true });
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) suspendPreviews();
        else schedulePreviews();
      });
      initSearch();
      initSliders();
      document.addEventListener('click', event => {
        const action = event.target.closest('[data-action]')?.dataset.action;
        if (action === 'refresh') fetchWallpapers(true);
        else if (action === 'close') closeDrawer();
        else if (action === 'reset' && inspectorReady) resetSliders();
        else if (action === 'apply') applyWallpaper();
        else if (action === 'open-folder') openCurrentDir();
        const filter = event.target.closest('[data-type]')?.dataset.type;
        if (filter) setFilter(filter);
        const id = event.target.closest('[data-wallpaper-id]')?.dataset.wallpaperId;
        if (id) openInspector(id);
      });
      document.addEventListener('input', event => {
        if (event.target.matches('input.hub-slider')) updatePreview();
      });
      document.addEventListener('error', event => {
        if (previewLoads.has(event.target)) showPreviewError(event.target, true);
      }, true);
    });

    async function fetchWallpapers(force = false) {
      if (!authSession) return showLocked();
      const load = ++listLoad;
      let application = applicationRevision;
      const initial = !force && allWallpapers.length === 0;
      loadingCatalogTail = false;
      let early = null;
      let earlyNodes = [];
      const grid = document.getElementById('grid');
      setStatus('status.scanning');
      try {
        let data;
        if (initial) {
          const prefixResponse = await authenticatedFetch('/api/wallpapers?initial=1');
          if (!prefixResponse.ok) throw new Error(serverMessage(await prefixResponse.json().catch(() => null), 'error.WORKSHOP_SCAN_FAILED'));
          const prefix = await prefixResponse.json();
          if (load !== listLoad) return;
          if (!prefix.partial) {
            data = prefix;
          } else if (currentFilter === 'all' && !document.getElementById('searchInput').value.trim() &&
                     window.scrollY === 0) {
            early = prefix;
            allWallpapers = early.wallpapers;
            if (application === applicationRevision) {
              activeResourceId = early.activeResourceId || '';
              application = ++applicationRevision;
            }
            loadingCatalogTail = true;
            renderGrid(0, true);
            earlyNodes = Array.from(grid.children);
            updateVisiblePreviews();
          }
        }
        if (!data) {
          const res = await authenticatedFetch('/api/wallpapers' + (force ? '?refresh=1' : ''));
          if (!res.ok) throw new Error(serverMessage(await res.json().catch(() => null), 'error.WORKSHOP_SCAN_FAILED'));
          data = await res.json();
        }
        if (load !== listLoad) return;
        const appendAfter = early && grid.childElementCount === earlyNodes.length &&
          earlyNodes.every((node, index) => grid.children[index] === node) &&
          (data.activeResourceId || '') === activeResourceId && currentFilter === 'all' &&
          !document.getElementById('searchInput').value.trim() &&
          JSON.stringify(data.wallpapers.slice(0, early.wallpapers.length)) === JSON.stringify(early.wallpapers)
          ? early.wallpapers.length : 0;
        loadingCatalogTail = false;
        allWallpapers = data.wallpapers || [];
        catalogLoaded = true;
        if (!appendAfter) {
          changedSources.clear();
          previewContent.clear();
          clearPreviewCache();
        }
        // The application may finish while the remainder of the catalog arrives.
        // 壁纸库剩余列表返回时，壁纸应用可能已经完成。
        const hasCurrentApplication = application === applicationRevision;
        if (hasCurrentApplication) {
          activeResourceId = data.activeResourceId || '';
          applicationRevision++;
        }

        // 更新统计计数
        document.getElementById('countAll').textContent = allWallpapers.length;
        document.getElementById('countScene').textContent = allWallpapers.filter(w => w.type === 'scene').length;
        document.getElementById('countVideo').textContent = allWallpapers.filter(w => w.type === 'video').length;
        document.getElementById('countWeb').textContent = allWallpapers.filter(w => w.type === 'web').length;
        setStatus('status.ready', { count: allWallpapers.length });

        renderGrid(appendAfter);
        if (selectedWp) {
          const refreshed = allWallpapers.find(item => item.resourceId === selectedWp.resourceId);
          if (refreshed) updateInspectorMedia(refreshed);
          else closeDrawer();
        }
        if (hasCurrentApplication && !watchedApplication) restoreApplicationStatus();
      } catch(e) {
        if (load === listLoad && authSession) {
          if (loadingCatalogTail) {
            loadingCatalogTail = false;
            allWallpapers = [];
            catalogLoaded = false;
            renderGrid();
          }
          setStatus('status.scanFailed', { detail: e.message });
        }
      }
    }

    function initSearch() {
      const input = document.getElementById('searchInput');
      input.addEventListener('input', () => renderGrid(0, false, true));
    }

    function setFilter(type) {
      currentFilter = type;
      document.querySelectorAll('.tab-btn').forEach(btn => {
        if (btn.dataset.type === type) {
          btn.classList.add('bg-blue-600', 'text-white');
          btn.classList.remove('bg-[#161c2a]', 'text-slate-300');
        } else {
          btn.classList.remove('bg-blue-600', 'text-white');
          btn.classList.add('bg-[#161c2a]', 'text-slate-300');
        }
      });
      renderGrid();
    }

    function renderGrid(appendAfter = 0, showPrefix = false, skipUnchangedSearch = false) {
      const query = document.getElementById('searchInput').value.trim().toLowerCase();
      const grid = document.getElementById('grid');
      const emptyTip = document.getElementById('emptyTip');
      if (loadingCatalogTail && !showPrefix) {
        clearGridPreviews(grid);
        renderedSearchGrid = null;
        grid.replaceChildren();
        emptyTip.classList.add('hidden');
        return;
      }

      let list = allWallpapers.filter(item => {
        // 类型过滤
        if (currentFilter === 'scene' && item.type !== 'scene') return false;
        if (currentFilter === 'video' && item.type !== 'video') return false;
        if (currentFilter === 'web' && item.type !== 'web') return false;
        if (currentFilter === 'active' && item.resourceId !== activeResourceId) return false;

        // 搜索关键词
        if (query) {
          return item.title.toLowerCase().includes(query) || item.id.includes(query);
        }
        return true;
      });

      if (skipUnchangedSearch && renderedSearchGrid?.session === authSession &&
          renderedSearchGrid.activeResourceId === activeResourceId &&
          renderedSearchGrid.catalogLoaded === catalogLoaded &&
          renderedSearchGrid.items.length === list.length &&
          list.every((item, index) => item === renderedSearchGrid.items[index])) {
        return;
      }
      if (!appendAfter) clearGridPreviews(grid);
      renderedSearchGrid = { items: list, session: authSession, activeResourceId, catalogLoaded };

      if (list.length === 0) {
        grid.innerHTML = '';
        emptyTip.classList.toggle('hidden', !catalogLoaded);
        if (catalogLoaded) {
          const key = allWallpapers.length ? 'empty.noMatch' : 'empty.noDownloads';
          emptyTip.firstElementChild.dataset.i18n = key;
          emptyTip.firstElementChild.textContent = t(key);
        }
        return;
      }

      emptyTip.classList.add('hidden');
      const renderCard = item => {
        const isActive = item.resourceId === activeResourceId;
        const typeColor = item.type === 'video' ? 'bg-purple-500/20 text-purple-300 border-purple-500/30' :
                         item.type === 'web' ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30' :
                         'bg-blue-500/20 text-blue-300 border-blue-500/30';
        const typeKey = wallpaperTypeKey(item.type);

        return `
          <div data-wallpaper-id="${item.resourceId}" class="group relative rounded-2xl bg-card border ${isActive ? 'border-emerald-500 ring-2 ring-emerald-500/30' : 'border-cardBorder hover:border-blue-500/60'} overflow-hidden cursor-pointer transition-all duration-200 hover:-translate-y-1 hover:shadow-xl hover:shadow-black/50 flex flex-col">
            <!-- 缩略图容器 -->
            <div class="relative aspect-video w-full overflow-hidden bg-black/30 card-zoom">
              <img data-preview="${item.hasPreview ? item.resourceId : ''}" data-preview-revision="${tokenPattern.test(item.previewRevision) ? item.previewRevision : ''}"
                  data-large-preview="${item.largePreview === true ? '1' : ''}"
                  data-animated-preview="${item.hasAnimated ? '1' : ''}" class="w-full h-full object-cover transition-transform duration-300" />
              <span data-preview-error hidden data-i18n="preview.failed" class="absolute bottom-2 left-2 text-xs text-slate-300">${t('preview.failed')}</span>

              <!-- 标签徽章 -->
              <div class="absolute top-2 right-2 flex items-center gap-1">
                ${item.hasAnimated ? '<span class="px-1.5 py-0.5 rounded-md bg-cyan-500/80 text-white font-mono text-[9px] shadow-sm font-bold" data-i18n="card.animated">' + t('card.animated') + '</span>' : ''}
                <span class="px-1.5 py-0.5 rounded-md text-[10px] font-medium border backdrop-blur-md ${typeColor}" data-i18n="${typeKey}">${t(typeKey)}</span>
              </div>

              ${isActive ? '<div class="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-emerald-500 text-black font-bold text-[10px] shadow-lg flex items-center gap-1"><span class="w-1.5 h-1.5 rounded-full bg-black animate-pulse"></span><span data-i18n="card.active">' + t('card.active') + '</span></div>' : ''}
            </div>

            <!-- 卡片文本 -->
            <div class="p-3 flex-1 flex flex-col justify-between">
              <h3 class="text-xs font-semibold text-slate-200 line-clamp-1 group-hover:text-blue-400 transition" title="${escapeHtml(item.title)}">${escapeHtml(item.title)}</h3>
              <div class="mt-2 flex items-center justify-between text-[10px] text-slate-500 font-mono">
                <span>ID: ${item.id}</span>
                <span class="text-blue-400/80 opacity-0 group-hover:opacity-100 transition" data-i18n="card.configure">${t('card.configure')}</span>
              </div>
            </div>
          </div>
        `;
      };
      const initialCardCount = 48;
      if (appendAfter) {
        grid.insertAdjacentHTML('beforeend', list.slice(appendAfter).map(renderCard).join(''));
      } else if (!grid.childElementCount && window.scrollY === 0 && list.length > initialCardCount) {
        // Start authorized previews while the rest of the first grid is being built.
        // 在继续构建首次网格的其余部分时，发出已授权的预览请求。
        grid.innerHTML = list.slice(0, initialCardCount).map(renderCard).join('');
        updateVisiblePreviews();
        grid.insertAdjacentHTML('beforeend', list.slice(initialCardCount).map(renderCard).join(''));
      } else {
        grid.innerHTML = list.map(renderCard).join('');
      }
      for (const card of Array.from(grid.children).slice(appendAfter)) {
        const img = card.querySelector('img[data-preview]');
        if (img?.dataset.preview) previewObserver.observe(img);
      }
    }

    function escapeHtml(str) {
      if (!str) return '';
      return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    const typeKeys = new Map([
      ['video', 'type.video'], ['web', 'type.web'], ['scene', 'type.scene'], ['image', 'type.image']
    ]);

    function wallpaperTypeKey(type) {
      return typeKeys.get(type) || 'type.other';
    }

    function updateInspectorMedia(wallpaper) {
      selectedWp = wallpaper;
      document.getElementById('drawerTitle').textContent = wallpaper.title;
      const typeBadge = document.getElementById('drawerTypeBadge');
      typeBadge.dataset.i18n = wallpaperTypeKey(wallpaper.type);
      window.HubI18n.apply(typeBadge);
      const preview = document.getElementById('drawerPreviewImg');
      clearPreview(preview);
      preview.dataset.largePreview = wallpaper.largePreview === true ? '1' : '';
      drawerPreview = wallpaper.hasPreview ? { img: preview, id: wallpaper.resourceId, revision: wallpaper.previewRevision } : null;
      if (changedSources.has(wallpaper.resourceId)) showPreviewError(preview, true, 'preview.sourceChanged');
      schedulePreviews();
      document.getElementById('steamLink').href = 'https://steamcommunity.com/sharedfiles/filedetails/?id=' + wallpaper.id;
    }

    function updateApplyAvailability() {
      document.getElementById('btnApply').disabled = !inspectorReady || submittingApplication;
    }

    function setInspectorReady(ready) {
      inspectorReady = ready;
      for (const input of document.querySelectorAll('input.hub-slider, [data-action="reset"]')) {
        input.disabled = !ready;
      }
      updateApplyAvailability();
    }

    async function openInspector(id) {
      const wallpaper = allWallpapers.find(item => item.resourceId === id);
      if (!wallpaper) return;
      const revision = ++inspectorRevision;
      setInspectorReady(false);
      resetSliders();
      updateInspectorMedia(wallpaper);
      document.getElementById('drawer').classList.remove('translate-x-full');

      try {
        const res = await authenticatedFetch('/api/config');
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const cfg = await res.json();
        if (revision !== inspectorRevision) return;
        if (id === cfg.activeResourceId) {
          document.getElementById('sliderOpacity').value = Math.round((cfg.opacity ?? 0.68) * 100);
          document.getElementById('sliderBlur').value = cfg.blur ?? 0;
          document.getElementById('sliderBrightness').value = cfg.brightness ?? 105;
          document.getElementById('sliderContrast').value = cfg.contrast ?? 110;
          document.getElementById('sliderSaturate').value = cfg.saturate ?? 110;
          document.getElementById('sliderDarken').value = cfg.darken ?? 18;
        }
      } catch (error) {
        if (revision !== inspectorRevision) return;
        console.warn('[Wallpapers] Config read failed:', error);
        showToast(t('config.readFailed'), 'error', 8000);
        return;
      }

      updatePreview();
      setInspectorReady(true);
    }

    function closeDrawer() {
      inspectorRevision++;
      setInspectorReady(false);
      selectedWp = null;
      drawerPreview = null;
      clearPreview(document.getElementById('drawerPreviewImg'));
      document.getElementById('drawer').classList.add('translate-x-full');
    }

    function resetSliders() {
      document.getElementById('sliderOpacity').value = 68;
      document.getElementById('sliderBlur').value = 0;
      document.getElementById('sliderBrightness').value = 105;
      document.getElementById('sliderContrast').value = 110;
      document.getElementById('sliderSaturate').value = 110;
      document.getElementById('sliderDarken').value = 18;
      updatePreview();
    }

    function updatePreview() {
      const op = document.getElementById('sliderOpacity').value;
      const blur = document.getElementById('sliderBlur').value;
      const br = document.getElementById('sliderBrightness').value;
      const ct = document.getElementById('sliderContrast').value;
      const sat = document.getElementById('sliderSaturate').value;
      const dark = document.getElementById('sliderDarken').value;

      document.getElementById('valOpacity').textContent = op + '%';
      document.getElementById('valBlur').textContent = blur + ' px';
      document.getElementById('valBrightness').textContent = br + '%';
      document.getElementById('valContrast').textContent = ct + '%';
      document.getElementById('valSaturate').textContent = sat + '%';
      document.getElementById('valDarken').textContent = dark + '%';

      // 实时更新每一个滑块的轨道着色进度百分比
      [document.getElementById('sliderOpacity'),
       document.getElementById('sliderBlur'),
       document.getElementById('sliderBrightness'),
       document.getElementById('sliderContrast'),
       document.getElementById('sliderSaturate'),
       document.getElementById('sliderDarken')].forEach(s => {
         if (!s) return;
         const min = parseFloat(s.min) || 0;
         const max = parseFloat(s.max) || 100;
         const pct = ((s.value - min) / (max - min)) * 100;
         s.style.setProperty('--progress', pct + '%');
       });

      const img = document.getElementById('drawerPreviewImg');
      const mask = document.getElementById('drawerMask');

      img.style.opacity = op / 100;
      img.style.filter = `blur(${blur}px) brightness(${br}%) contrast(${ct}%) saturate(${sat}%)`;
      mask.style.background = `radial-gradient(circle at center, rgba(10,13,20,${(dark/100)*0.4}) 0%, rgba(10,13,20,${Math.min(1, (dark/100)+0.35)}) 100%)`;
    }

    // 初始化滑块拖拽捕获与流畅度增强
    function initSliders() {
      const sliders = document.querySelectorAll('input[type="range"].hub-slider');
      sliders.forEach(slider => {
        slider.draggable = false;
        slider.addEventListener('dragstart', (e) => {
          e.preventDefault();
          e.stopImmediatePropagation();
        });

        // 增强指针拖拽支持：利用 PointerCapture 确保无论鼠标移得多快或移出元素，都能 100% 丝滑连续捕获拖拽
        const updateFromPointer = (e, revision) => {
          if (!inspectorReady || revision !== inspectorRevision) return;
          const rect = slider.getBoundingClientRect();
          if (rect.width <= 0) return;
          const min = parseFloat(slider.min) || 0;
          const max = parseFloat(slider.max) || 100;
          const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
          const step = parseFloat(slider.step) || 1;
          const rawVal = min + ratio * (max - min);
          const steppedVal = Math.round(rawVal / step) * step;
          if (String(slider.value) !== String(steppedVal)) {
            slider.value = steppedVal;
            slider.dispatchEvent(new Event('input', { bubbles: true }));
          }
        };

        slider.addEventListener('pointerdown', (e) => {
          if (e.button !== 0 || !inspectorReady) return;
          const revision = inspectorRevision;
          try { slider.setPointerCapture(e.pointerId); } catch(_) {}
          updateFromPointer(e, revision);

          const onPointerMove = (ev) => {
            if (ev.buttons === 1) {
              updateFromPointer(ev, revision);
            }
          };

          const onPointerUp = (ev) => {
            try { slider.releasePointerCapture(ev.pointerId); } catch(_) {}
            window.removeEventListener('pointermove', onPointerMove);
            window.removeEventListener('pointerup', onPointerUp);
            window.removeEventListener('pointercancel', onPointerUp);
          };

          window.addEventListener('pointermove', onPointerMove);
          window.addEventListener('pointerup', onPointerUp);
          window.addEventListener('pointercancel', onPointerUp);
        });
      });

      updatePreview();
    }

    let applicationMessages = [];

    function updateApplicationStatus() {
      document.getElementById('applyStatus').textContent = applicationMessages.map(key => t(key)).join(' ');
    }

    function showApplicationStatus(...keys) {
      applicationMessages = keys.filter(Boolean);
      updateApplicationStatus();
    }

    function applicationError(data, fallback) {
      const key = 'error.' + data?.code;
      return data?.code && window.HubI18n.has(key) ? key : fallback;
    }

    function showWatchedStatus(watch, key, warnings) {
      showApplicationStatus(watch.priorFailure, key, warnings?.length ? 'apply.coverWarning' : null);
    }

    function watchOperation(operation, priorFailure, followLatest = false, announceTerminal = true) {
      return { operationId: operation.operationId, resourceId: operation.resourceId,
        lookupUntil: Date.now() + 15000, priorFailure, followLatest, announceTerminal };
    }

    function syncActiveWallpaper(data) {
      if (!Object.hasOwn(data, 'activeResourceId')) return;
      const resourceId = data.activeResourceId || '';
      if (activeResourceId === resourceId) return;
      activeResourceId = resourceId;
      const showPrefix = loadingCatalogTail && currentFilter === 'all' &&
        !document.getElementById('searchInput').value.trim();
      renderGrid(0, showPrefix);
    }

    function consumeApplication(watch, data, fromStatusPoll = false) {
      if (watchedApplication !== watch) return;
      applicationRevision++;
      syncActiveWallpaper(data);
      let operation = data.operation;
      let latest = watch.followLatest && data.latestRequest;
      const replacement = data.latestRequest;
      const failedWatch = operation?.operationId === watch.operationId && operation.resourceId === watch.resourceId &&
        ['failed', 'unavailable'].includes(operation.status);
      if ((watch.followLatest || (fromStatusPoll && failedWatch)) && replacement?.status === 'visible' &&
          replacement.operationId !== watch.operationId && replacement.resourceId === data.activeResourceId) {
        watch = watchOperation(replacement, null, true, watch.announceTerminal);
        watchedApplication = watch;
        operation = replacement;
        latest = null;
      }
      if (['failed', 'unavailable'].includes(latest?.status) && latest.operationId !== watch.operationId) {
        watch.priorFailure = applicationError(latest, 'apply.recentFailed');
      } else if (watch.followLatest && operation?.status === 'visible' &&
          operation.operationId === watch.operationId && operation.resourceId === watch.resourceId) {
        watch.priorFailure = null;
      }
      if (!operation || operation.operationId !== watch.operationId || operation.resourceId !== watch.resourceId) {
        if (Date.now() < watch.lookupUntil) pollApplication(watch);
        else {
          watchedApplication = null;
          const failure = 'apply.unconfirmed';
          showWatchedStatus(watch, failure);
          continuePending(data, watch, watch.priorFailure || failure);
        }
        return;
      }
      if (operation.status === 'visible') {
        if (data.activeResourceId === watch.resourceId) {
          showWatchedStatus(watch, watch.priorFailure ? 'apply.previousVisible' : 'apply.visible', operation.warnings);
          if (watch.announceTerminal && !watch.priorFailure && latest?.status !== 'requested') showToast(t('apply.visible'), 'success');
        } else {
          showWatchedStatus(watch, 'apply.historicalVisible');
        }
        watchedApplication = null;
        continuePending(data, watch, watch.priorFailure);
      } else if (['failed', 'unavailable'].includes(operation.status)) {
        const retained = data.enabled === true && data.activeResourceId;
        const failure = applicationError(operation, retained ? 'apply.retained' : 'apply.failed');
        if (watch.announceTerminal) {
          showWatchedStatus(watch, failure);
          showToast(t(failure), 'error', 12000);
        } else {
          showApplicationStatus('apply.recentFailed', applicationError(operation, null),
            retained ? 'apply.previousVisible' : null);
        }
        watchedApplication = null;
        continuePending(data, watch, watch.priorFailure || failure);
      } else {
        const text = operation.phase === 'attempt-open' ? 'apply.attempt' :
          operation.manualStartRequired ? 'apply.manualStart' :
          operation.status === 'prepared' ? 'apply.prepared' : 'apply.preparing';
        showWatchedStatus(watch, watch.priorFailure && !operation.manualStartRequired ? 'apply.previousPending' : text,
          operation.warnings);
        watch.lookupUntil = Date.now() + 15000;
        pollApplication(watch);
      }
    }

    function continuePending(data, previous, priorFailure) {
      const latest = previous?.followLatest && data.latestRequest;
      const next = latest?.status === 'requested' ? latest : data.pendingOperation;
      if (!next || !['requested', 'prepared'].includes(next.status) || next.operationId === previous?.operationId) return;
      watchedApplication = watchOperation(next, priorFailure, true);
      consumeApplication(watchedApplication, { ...data, operation: next });
    }

    function acceptApplicationSnapshot(watch, revision) {
      if (watchedApplication !== watch) return false;
      if (revision === applicationRevision) return true;
      // A newer catalog snapshot may describe a different effective wallpaper.
      // 更新的壁纸库快照可能已记录不同的生效壁纸。
      if (Date.now() < watch.lookupUntil) pollApplication(watch);
      else {
        watchedApplication = null;
        restoreApplicationStatus(watch.priorFailure);
      }
      return false;
    }

    function pollApplication(watch) {
      clearTimeout(statusTimer);
      statusTimer = setTimeout(async () => {
        if (watchedApplication !== watch || !authSession) return;
        const revision = applicationRevision;
        try {
          const response = await authenticatedFetch('/api/application?operationId=' + watch.operationId);
          if (!response.ok) throw new Error('HTTP ' + response.status);
          const data = await response.json();
          if (acceptApplicationSnapshot(watch, revision)) consumeApplication(watch, data, true);
        } catch (error) {
          if (!acceptApplicationSnapshot(watch, revision)) return;
          showWatchedStatus(watch, 'apply.reconnecting');
          if (Date.now() < watch.lookupUntil) pollApplication(watch);
          else {
            watchedApplication = null;
            showWatchedStatus(watch, 'apply.disconnected');
            restoreApplicationStatus(watch.priorFailure);
          }
        }
      }, 1500);
    }

    async function restoreApplicationStatus(priorFailure) {
      const application = ++applicationRevision;
      try {
        const response = await authenticatedFetch('/api/application');
        if (!response.ok) throw new Error('HTTP ' + response.status);
        const data = await response.json();
        if (application !== applicationRevision || watchedApplication) return;
        const operation = data.pendingOperation || data.operation;
        if (!operation) {
          applicationRevision++;
          syncActiveWallpaper(data);
          showApplicationStatus(priorFailure);
          return;
        }
        const failed = entry => ['failed', 'unavailable'].includes(entry?.status);
        const latest = failed(data.latestRequest) ? data.latestRequest :
          failed(data.operation) && operation !== data.operation ? data.operation : null;
        const pending = ['requested', 'prepared'].includes(operation.status);
        const watch = watchOperation(operation, priorFailure || (latest ? applicationError(latest, 'apply.recentFailed') : null),
          true, pending);
        watchedApplication = watch;
        consumeApplication(watch, { ...data, operation });
      } catch (error) {
        if (application === applicationRevision && authSession && !watchedApplication) {
          showWatchedStatus({ priorFailure }, 'apply.statusError');
        }
      }
    }

    async function applyWallpaper() {
      if (!selectedWp || !inspectorReady || submittingApplication) return;
      const btn = document.getElementById('btnApply');
      const oldHtml = btn.innerHTML;
      submittingApplication = true;
      updateApplyAvailability();
      btn.innerHTML = '<span class="w-4 h-4 border-2 border-white/20 border-t-white rounded-full animate-spin"></span> <span data-i18n="action.applying"></span>';
      window.HubI18n.apply(btn);

      const payload = {
        workshopId: selectedWp.id,
        resourceId: selectedWp.resourceId,
        operationId: crypto.randomUUID().replaceAll('-', ''),
        opacity: parseInt(document.getElementById('sliderOpacity').value) / 100,
        blur: parseInt(document.getElementById('sliderBlur').value),
        brightness: parseInt(document.getElementById('sliderBrightness').value),
        contrast: parseInt(document.getElementById('sliderContrast').value),
        saturate: parseInt(document.getElementById('sliderSaturate').value),
        darken: parseInt(document.getElementById('sliderDarken').value),
        autoRestart: true
      };

      clearTimeout(statusTimer);
      const revision = ++applicationRevision;
      const watch = watchOperation(payload);
      watchedApplication = watch;
      showApplicationStatus('apply.submitting');
      try {
        const res = await authenticatedFetch('/api/apply', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (watchedApplication !== watch) return;
        if (res.ok || data.operation?.operationId === watch.operationId) {
          watch.lookupUntil = Date.now() + 15000;
          if (acceptApplicationSnapshot(watch, revision)) consumeApplication(watch, data);
        } else {
          watchedApplication = null;
          const failure = applicationError(data, 'apply.failed');
          showApplicationStatus(failure);
          restoreApplicationStatus(failure);
        }
      } catch (error) {
        if (watchedApplication !== watch) return;
        watch.lookupUntil = Date.now() + 15000;
        showApplicationStatus('apply.checking');
        pollApplication(watch);
      } finally {
        submittingApplication = false;
        updateApplyAvailability();
        btn.innerHTML = oldHtml;
        window.HubI18n.apply(btn);
      }
    }

    async function openCurrentDir() {
      if (!selectedWp?.resourceId) return;
      try {
        const response = await authenticatedFetch('/api/open-folder', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ resourceId: selectedWp.resourceId })
        });
        if (!response.ok) showToast(serverMessage(await response.json().catch(() => null), 'error.OPEN_FOLDER_FAILED'), 'error');
      } catch (error) {
        showToast(error.message, 'error');
      }
    }

    function showToast(text, type = 'success', duration = 4000) {
      const toast = document.getElementById('toast');
      toast.textContent = text;
      toast.className = 'fixed bottom-6 right-6 z-50 transition-all duration-300 px-4 py-3 rounded-xl text-sm font-semibold shadow-2xl flex items-center gap-2 ' +
        (type === 'success' ? 'bg-emerald-600 text-white shadow-emerald-500/20' : 'bg-red-600 text-white shadow-red-500/20');
      toast.classList.remove('translate-y-20', 'opacity-0');
      setTimeout(() => {
        toast.classList.add('translate-y-20', 'opacity-0');
      }, duration);
    }
