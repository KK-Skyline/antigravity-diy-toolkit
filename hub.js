let allWallpapers = [];
    let currentFilter = 'all';
    let selectedWp = null;
    let activeWorkshopId = '';
    const sessionStorageKey = 'wallpaper-hub-session';
    const t = (key, vars) => window.HubI18n.t(key, vars);
    const tokenPattern = /^[0-9a-f]{64}$/;
    let authSession = null;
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
      saveSession(null);
      allWallpapers = [];
      activeWorkshopId = '';
      selectedWp = null;
      const grid = document.getElementById('grid');
      clearGridPreviews(grid);
      grid.replaceChildren();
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
      if (!tokenPattern.test(ticket)) return showLocked();
      try {
        const response = await fetch('/_hub/session', {
          method: 'POST', mode: 'same-origin', credentials: 'omit', redirect: 'error', cache: 'no-store',
          headers: { Authorization: 'Bearer ' + ticket }
        });
        if (!response.ok) return showLocked();
        const { session } = await response.json();
        if (!tokenPattern.test(session)) return showLocked();
        saveSession(session);
        await fetchWallpapers();
      } catch {
        showLocked();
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

    const previewLoads = new WeakMap();
    const previewObserver = new IntersectionObserver(entries => {
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting) continue;
        previewObserver.unobserve(target);
        loadPreview(target, target.dataset.preview);
      }
    }, { rootMargin: '200px' });

    function clearPreview(img) {
      previewObserver.unobserve(img);
      const current = previewLoads.get(img);
      if (current) {
        current.controller.abort();
        if (current.url) URL.revokeObjectURL(current.url);
        previewLoads.delete(img);
      }
      img.removeAttribute('src');
    }

    function clearGridPreviews(grid) {
      for (const img of grid.querySelectorAll('img[data-preview]')) clearPreview(img);
    }

    async function loadPreview(img, id) {
      clearPreview(img);
      const current = { controller: new AbortController(), url: null };
      previewLoads.set(img, current);
      try {
        const response = await authenticatedFetch('/api/preview/' + id, { signal: current.controller.signal });
        if (!response.ok) return;
        const blob = await response.blob();
        if (current.controller.signal.aborted || !img.isConnected) return;
        current.url = URL.createObjectURL(blob);
        img.style.visibility = '';
        img.src = current.url;
      } catch {
        if (!current.controller.signal.aborted) img.style.visibility = 'hidden';
      }
    }

    // 初始化加载
    window.addEventListener('DOMContentLoaded', () => {
      loadSession();
      window.addEventListener('hashchange', loadSession);
      initSearch();
      initSliders();
      document.addEventListener('click', event => {
        const action = event.target.closest('[data-action]')?.dataset.action;
        if (action === 'refresh') fetchWallpapers(true);
        else if (action === 'close') closeDrawer();
        else if (action === 'reset') resetSliders();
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
        if (event.target.matches('img[data-preview]')) event.target.style.visibility = 'hidden';
      }, true);
    });

    async function fetchWallpapers(force = false) {
      if (!authSession) return showLocked();
      setStatus('status.scanning');
      try {
        const res = await authenticatedFetch('/api/wallpapers' + (force ? '?refresh=1' : ''));
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = await res.json();
        allWallpapers = data.wallpapers || [];
        activeWorkshopId = data.activeId || '';

        // 更新统计计数
        document.getElementById('countAll').textContent = allWallpapers.length;
        document.getElementById('countScene').textContent = allWallpapers.filter(w => w.type === 'scene').length;
        document.getElementById('countVideo').textContent = allWallpapers.filter(w => w.type === 'video').length;
        document.getElementById('countWeb').textContent = allWallpapers.filter(w => w.type === 'web').length;
        setStatus('status.ready', { count: allWallpapers.length });

        renderGrid();
      } catch(e) {
        if (authSession) setStatus('status.scanFailed', { detail: e.message });
      }
    }

    function initSearch() {
      const input = document.getElementById('searchInput');
      input.addEventListener('input', () => {
        renderGrid();
      });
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

    function renderGrid() {
      const query = document.getElementById('searchInput').value.trim().toLowerCase();
      const grid = document.getElementById('grid');
      clearGridPreviews(grid);
      const emptyTip = document.getElementById('emptyTip');

      let list = allWallpapers.filter(item => {
        // 类型过滤
        if (currentFilter === 'scene' && item.type !== 'scene') return false;
        if (currentFilter === 'video' && item.type !== 'video') return false;
        if (currentFilter === 'web' && item.type !== 'web') return false;
        if (currentFilter === 'active' && item.id !== activeWorkshopId) return false;

        // 搜索关键词
        if (query) {
          return item.title.toLowerCase().includes(query) || item.id.includes(query);
        }
        return true;
      });

      if (list.length === 0) {
        grid.innerHTML = '';
        emptyTip.classList.remove('hidden');
        return;
      }

      emptyTip.classList.add('hidden');
      grid.innerHTML = list.map(item => {
        const isActive = item.id === activeWorkshopId;
        const typeColor = item.type === 'video' ? 'bg-purple-500/20 text-purple-300 border-purple-500/30' :
                         item.type === 'web' ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30' :
                         'bg-blue-500/20 text-blue-300 border-blue-500/30';
        const typeKey = item.type === 'video' ? 'type.video' : item.type === 'web' ? 'type.web' : 'type.scene';

        return `
          <div data-wallpaper-id="${item.id}" class="group relative rounded-2xl bg-card border ${isActive ? 'border-emerald-500 ring-2 ring-emerald-500/30' : 'border-cardBorder hover:border-blue-500/60'} overflow-hidden cursor-pointer transition-all duration-200 hover:-translate-y-1 hover:shadow-xl hover:shadow-black/50 flex flex-col">
            <!-- 缩略图容器 -->
            <div class="relative aspect-video w-full overflow-hidden bg-black/30 card-zoom">
              <img data-preview="${item.hasPreview ? item.id : ''}" class="w-full h-full object-cover transition-transform duration-300" />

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
      }).join('');
      for (const img of grid.querySelectorAll('img[data-preview]')) {
        if (img.dataset.preview) previewObserver.observe(img);
      }
    }

    function escapeHtml(str) {
      if (!str) return '';
      return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    // 打开参数调参抽屉
    async function openInspector(id) {
      selectedWp = allWallpapers.find(w => w.id === id);
      if (!selectedWp) return;

      document.getElementById('drawerTitle').textContent = selectedWp.title;
      const typeBadge = document.getElementById('drawerTypeBadge');
      typeBadge.dataset.i18n = selectedWp.type === 'video' ? 'type.video' : selectedWp.type === 'web' ? 'type.web' : 'type.scene';
      window.HubI18n.apply(typeBadge);
      const preview = document.getElementById('drawerPreviewImg');
      if (selectedWp.hasPreview) loadPreview(preview, selectedWp.id);
      else clearPreview(preview);
      document.getElementById('steamLink').href = 'https://steamcommunity.com/sharedfiles/filedetails/?id=' + selectedWp.id;

      // 读取并还原当前配置
      try {
        const res = await authenticatedFetch('/api/config');
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const cfg = await res.json();
        if (selectedWp?.id !== id) return;
        if (selectedWp.id === cfg.workshopId) {
          document.getElementById('sliderOpacity').value = Math.round((cfg.opacity ?? 0.68) * 100);
          document.getElementById('sliderBlur').value = cfg.blur ?? 0;
          document.getElementById('sliderBrightness').value = cfg.brightness ?? 105;
          document.getElementById('sliderContrast').value = cfg.contrast ?? 110;
          document.getElementById('sliderSaturate').value = cfg.saturate ?? 110;
          document.getElementById('sliderDarken').value = cfg.darken ?? 18;
        } else {
          resetSliders();
        }
      } catch(e) {
        if (selectedWp?.id !== id) return;
        resetSliders();
      }

      updatePreview();
      document.getElementById('drawer').classList.remove('translate-x-full');
    }

    function closeDrawer() {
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
        const updateFromPointer = (e) => {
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
          if (e.button !== 0) return; // 仅左键响应
          try { slider.setPointerCapture(e.pointerId); } catch(_) {}
          updateFromPointer(e);

          const onPointerMove = (ev) => {
            if (ev.buttons === 1) {
              updateFromPointer(ev);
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

    // 一键应用壁纸
    async function applyWallpaper() {
      if (!selectedWp) return;
      const btn = document.getElementById('btnApply');
      const oldHtml = btn.innerHTML;
      btn.disabled = true;
      btn.innerHTML = '<span class="w-4 h-4 border-2 border-white/20 border-t-white rounded-full animate-spin"></span> <span data-i18n="action.applying"></span>';
      window.HubI18n.apply(btn);

      const payload = {
        workshopId: selectedWp.id,
        opacity: parseInt(document.getElementById('sliderOpacity').value) / 100,
        blur: parseInt(document.getElementById('sliderBlur').value),
        brightness: parseInt(document.getElementById('sliderBrightness').value),
        contrast: parseInt(document.getElementById('sliderContrast').value),
        saturate: parseInt(document.getElementById('sliderSaturate').value),
        darken: parseInt(document.getElementById('sliderDarken').value),
        autoRestart: true
      };

      try {
        const res = await authenticatedFetch('/api/apply', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        const data = await res.json().catch(() => null);
        if (data?.success && data.substituted) {
          // 引擎拒绝了所选壁纸（低清预览/视频未下载完），实际生效的是上一张
          showToast(t('toast.substituted'), 'error', 12000);
        } else if (data?.success) {
          activeWorkshopId = selectedWp.id;
          renderGrid();
          showToast(t(payload.autoRestart ? 'toast.applied.restart' : 'toast.applied.manual'), 'success');
        } else {
          showToast(t('toast.applyFailed', { detail: serverMessage(data, 'error.unknown') }), 'error');
        }
      } catch(e) {
        if (payload.autoRestart && e instanceof TypeError) {
          // 自动重启时，连接被客户端重载瞬间掐断属于预期情况
          activeWorkshopId = selectedWp.id;
          renderGrid();
          showToast(t('toast.restarting'), 'success');
        } else {
          showToast(t('toast.requestFailed', { detail: e.message }), 'error');
        }
      } finally {
        btn.disabled = false;
        btn.innerHTML = oldHtml;
        window.HubI18n.apply(btn);
      }
    }

    async function openCurrentDir() {
      if (!selectedWp?.id) return;
      try {
        const response = await authenticatedFetch('/api/open-folder', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: selectedWp.id })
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
