'use strict';

module.exports = function mountLauncher(labels, showShortcut) {
    if (window.top !== window) return;
    const { ipcRenderer } = require('electron');
    const isMac = process.platform === 'darwin';
    const MENUBAR_SELECTOR = '[data-testid="title-menu-bar"], .agy-titlebar';
    const MENU_ITEM_SELECTOR = '[data-testid="title-menu-bar-item"], [data-testid="title-menu-bar"] button, [data-testid="title-menu-bar"] [role="menuitem"], .agy-titlebar button, .agy-titlebar [role="menuitem"]';
    const PRIMARY_ANCHOR_RE = /^(帮助|說明|Help|窗口|視窗|Window)$/i;
    const SECONDARY_MENU_RE = /^(视图|檢視|View|工作区|工作區|Workspace|文件|檔案|File|编辑|編輯|Edit)$/i;
    const titlebarControls = '[data-testid*="sidebar-toggle"], header button, header a, [role="toolbar"] button, [class*="titlebar"] button';
    const SIDEBAR_NAV_SELECTOR = '[data-testid="sidebar-navigation-items"]';
    const SIDEBAR_SHELL_SELECTOR = '.bg-sidebar, .agy-inset-shell, [data-testid="sidebar-toggle"], [data-peek-surface]';
    const PLUGINS_ITEM_RE = /^(?:插件|外掛|Plugins?)$/i;
    const AUTOMATIONS_ITEM_RE = /^(?:自动化|自動化|Automations?)$/i;
    const HISTORY_ITEM_RE = /^(?:历史|歷史|History)$/i;
    const NEW_CHAT_RE = /^(?:新建会话|新建对话|新對話|New Conversation|New Session|New Chat)$/i;
    const SIDEBAR_ANCHOR_RE = /^(?:插件|外掛|Plugins?|自动化|自動化|Automations?|新建会话|新建对话|新對話|New Conversation|New Session|New Chat)$/i;

    let button;
    let observedBody;
    let observedNav;
    let observedMenuBar;
    let toastTimer;
    let pollTimer = null;
    let pollMs = 0;
    let pollStartedAt = 0;
    let rafId = 0;

    function normMenuText(str) {
        return (str || '').replace(/\(&[a-z]\)|&/gi, '').replace(/\s+/g, ' ').trim();
    }

    function showError(message) {
        let toast = document.getElementById('ag-hub-launcher-toast');
        if (!toast) {
            toast = document.createElement('div');
            toast.id = 'ag-hub-launcher-toast';
            toast.setAttribute('role', 'alert');
            toast.setAttribute('translate', 'no');
            toast.className = 'notranslate';
            document.body.appendChild(toast);
        }
        toast.textContent = message;
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => toast.remove(), 4000);
    }

    function isVisibleBox(el) {
        if (!el || el === button || button?.contains?.(el)) return false;
        const r = el.getBoundingClientRect?.();
        return Boolean(r && r.width > 0 && r.height > 0);
    }

    function directChildContaining(container, descendant) {
        let cur = descendant;
        while (cur && cur.parentElement && cur.parentElement !== container) {
            cur = cur.parentElement;
        }
        return cur && cur.parentElement === container ? cur : null;
    }

    function isForeignInjected(el) {
        return el?.id === 'ag-weather-sidebar-btn' || Boolean(el?.hasAttribute?.('data-ob-owned'));
    }

    function findSidebarTarget() {
        let nav = document.querySelector?.(SIDEBAR_NAV_SELECTOR) || null;
        if (!nav || !isVisibleBox(nav)) {
            const sidebar = document.querySelector?.('.bg-sidebar') || null;
            if (!sidebar) return null;
            const btns = Array.from(sidebar.querySelectorAll?.('button, [role="button"], a') || []);
            const anchorBtn = btns.find(el => {
                if (isForeignInjected(el) || !isVisibleBox(el)) return false;
                const tid = el.getAttribute?.('data-testid') || '';
                if (tid === 'plugins-button' || tid === 'automations-button') return true;
                return SIDEBAR_ANCHOR_RE.test(normMenuText(el.textContent));
            });
            if (!anchorBtn) return null;
            let container = anchorBtn.parentElement;
            if (container && container !== sidebar) {
                const siblingBtns = Array.from(container.querySelectorAll?.('button, [role="button"], a') || [])
                    .filter(el => el !== button && !isForeignInjected(el) && isVisibleBox(el));
                if (siblingBtns.length <= 1 && container.parentElement && container.parentElement !== sidebar) {
                    container = container.parentElement;
                }
            }
            if (!container || container === document.body) return null;
            nav = container;
        }

        const navBtns = Array.from(nav.querySelectorAll?.('button, [role="button"], a') || [])
            .filter(el => el !== button && !isForeignInjected(el) && isVisibleBox(el));
        if (!navBtns.length) return null;

        const matchBy = (re, tid) => navBtns.find(el => {
            const id = el.getAttribute?.('data-testid') || '';
            return (tid && id === tid) || re.test(normMenuText(el.textContent));
        });

        const pluginsBtn = matchBy(PLUGINS_ITEM_RE, 'plugins-button');
        const automationsBtn = matchBy(AUTOMATIONS_ITEM_RE, 'automations-button');
        const historyBtn = matchBy(HISTORY_ITEM_RE, 'history-button');
        const neutralBtn = navBtns.find(el => {
            const id = el.getAttribute?.('data-testid') || '';
            return id !== 'new-conversation-button' && !NEW_CHAT_RE.test(normMenuText(el.textContent));
        });

        const styleRef = pluginsBtn || automationsBtn || historyBtn || neutralBtn || navBtns[0];
        const anchorForOrder = pluginsBtn || automationsBtn || navBtns[navBtns.length - 1];
        const insertAfter = directChildContaining(nav, anchorForOrder);
        if (!insertAfter) return null;

        return { nav, styleRef, insertAfter };
    }

    function hasSidebarShell() {
        return Boolean(document.querySelector?.(SIDEBAR_SHELL_SELECTOR));
    }

    function syncSidebarMetrics(btn, styleRef) {
        btn.style.removeProperty?.('top');
        btn.style.removeProperty?.('left');
        btn.style.removeProperty?.('height');
        if (!btn.style.removeProperty) {
            btn.style.top = '';
            btn.style.left = '';
            btn.style.height = '';
        }
        btn.style.removeProperty?.('--ag-hub-btn-fg');

        const rect = styleRef.getBoundingClientRect?.();
        if (rect && rect.height >= 24 && rect.height <= 44) {
            btn.style.setProperty('--ag-hub-height', Math.round(rect.height) + 'px');
        }
        const cs = typeof window.getComputedStyle === 'function' ? window.getComputedStyle(styleRef) : null;
        if (cs) {
            if (cs.paddingLeft && cs.paddingLeft !== '0px') btn.style.setProperty('--ag-hub-px-l', cs.paddingLeft);
            if (cs.paddingRight && cs.paddingRight !== '0px') btn.style.setProperty('--ag-hub-px-r', cs.paddingRight);
            if (cs.columnGap && cs.columnGap !== 'normal') btn.style.setProperty('--ag-hub-gap', cs.columnGap);
            else if (cs.gap && cs.gap !== 'normal') btn.style.setProperty('--ag-hub-gap', cs.gap);
            if (cs.fontSize) btn.style.setProperty('--ag-hub-font-size', cs.fontSize);
            if (cs.fontWeight) btn.style.setProperty('--ag-hub-font-weight', cs.fontWeight);
            if (cs.borderRadius && cs.borderRadius !== '0px') btn.style.setProperty('--ag-hub-radius', cs.borderRadius);
            if (cs.color) btn.style.setProperty('--ag-hub-fg', cs.color);
        }
        const refIcon = styleRef.querySelector?.('svg');
        const iconRect = refIcon?.getBoundingClientRect?.();
        if (iconRect && iconRect.width >= 12 && iconRect.width <= 20) {
            btn.style.setProperty('--ag-hub-icon-size', Math.round(iconRect.width) + 'px');
        }
    }

    function collectTopBarCandidates() {
        const candidates = new Set();
        const selectorHits = new Set();
        const add = el => {
            if (!el || el === button || button?.contains?.(el)) return false;
            candidates.add(el);
            return true;
        };

        for (const el of document.querySelectorAll(MENU_ITEM_SELECTOR)) {
            if (add(el)) selectorHits.add(el);
        }

        if (typeof document.elementsFromPoint === 'function') {
            const visitedRoots = new Set();
            const hitPoint = (root, x, y) => {
                if (!root || visitedRoots.has(root) || typeof root.elementsFromPoint !== 'function') return;
                visitedRoots.add(root);
                for (const el of root.elementsFromPoint(x, y)) {
                    add(el);
                    if (el?.shadowRoot?.elementsFromPoint) hitPoint(el.shadowRoot, x, y);
                }
            };
            const maxX = Math.min(560, Math.floor(window.innerWidth * 0.65));
            for (const y of [12, 18, 26]) {
                for (let x = 16; x <= maxX; x += 24) {
                    visitedRoots.clear();
                    hitPoint(document, x, y);
                }
            }
        }

        if (document.body) {
            const stack = [document.body];
            let visited = 0;
            while (stack.length && visited < 400) {
                const node = stack.pop();
                if (!node || node === button || button?.contains?.(node)) continue;
                visited++;
                if (node !== document.body) {
                    const r = node.getBoundingClientRect?.();
                    if (r && r.height > 0 && (r.top > 48 || (r.top >= 26 && r.height > 60))) continue;
                    if (r && r.width > 0 && r.width <= 200 && r.height >= 12 && r.height <= 44 &&
                        r.top >= -6 && r.bottom <= 52 && r.left < window.innerWidth * 0.7) {
                        candidates.add(node);
                    }
                }
                const shadowChildren = node.shadowRoot?.children;
                if (shadowChildren) {
                    for (let i = shadowChildren.length - 1; i >= 0; i--) stack.push(shadowChildren[i]);
                }
                const children = node.children;
                if (children) {
                    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
                }
            }
        }

        return { candidates, selectorHits };
    }

    function liftToMenuBox(el, targetText) {
        let cur = el;
        while (cur) {
            const parent = cur.parentElement || cur.getRootNode?.()?.host || null;
            if (!parent || parent === document.body) break;
            if (normMenuText(parent.textContent) !== targetText) break;
            const pr = parent.getBoundingClientRect?.();
            if (!pr || pr.width <= 0 || pr.width > 200 || pr.height > 44 || pr.top < -6 || pr.bottom > 52) break;
            cur = parent;
        }
        return cur;
    }

    function findMenuAnchor() {
        const { candidates, selectorHits } = collectTopBarCandidates();
        const seen = new Set();
        const visible = [];
        for (const rawEl of candidates) {
            const text = normMenuText(rawEl.textContent);
            if (!text || text.length > 20) continue;
            const el = liftToMenuBox(rawEl, text);
            if (seen.has(el)) continue;
            seen.add(el);
            const rect = el.getBoundingClientRect?.();
            if (!rect || rect.width <= 0 || rect.width > 200 || rect.height < 12 || rect.height > 44 ||
                rect.top < -6 || rect.bottom > 52 || rect.left >= window.innerWidth * 0.7) {
                continue;
            }
            visible.push({ el, rect, text, isSelectorHit: selectorHits.has(rawEl) || selectorHits.has(el) });
        }
        if (!visible.length) return null;

        const pickRightmost = list => list.reduce((best, cur) => (cur.rect.right > best.rect.right ? cur : best));
        const primary = visible.filter(item => PRIMARY_ANCHOR_RE.test(item.text));
        const secondary = primary.length ? [] : visible.filter(item => SECONDARY_MENU_RE.test(item.text));
        const fallback = (primary.length || secondary.length) ? [] : visible.filter(item => item.isSelectorHit);
        const match = primary.length
            ? pickRightmost(primary)
            : secondary.length
                ? pickRightmost(secondary)
                : fallback.length
                    ? pickRightmost(fallback)
                    : null;
        if (!match) return null;

        let menuBar = match.el.closest?.(MENUBAR_SELECTOR);
        if (!menuBar) {
            let p = match.el.parentElement || match.el.getRootNode?.()?.host || null;
            while (p && p !== document.body) {
                const pr = p.getBoundingClientRect?.();
                if (!pr || pr.top < -6 || pr.bottom > 56 || pr.height > 52) break;
                menuBar = p;
                p = p.parentElement || p.getRootNode?.()?.host || null;
            }
        }
        return { menuBar, anchor: match.el, rect: match.rect };
    }

    function positionTopbarButton() {
        button.dataset.agLauncherMode = 'topbar';
        const info = findMenuAnchor();
        if (info) {
            const { anchor, rect } = info;
            const h = rect.height >= 18 && rect.height <= 32 ? Math.round(rect.height) : 24;
            button.style.height = h + 'px';
            button.style.top = Math.max(2, Math.round(rect.top + (rect.height - h) / 2)) + 'px';
            const rawLeft = Math.round(rect.right + 8);
            const btnWidth = button.offsetWidth || 64;
            const maxLeft = Math.max(10, window.innerWidth - btnWidth - 140);
            button.style.left = Math.min(rawLeft, maxLeft) + 'px';
            const cs = typeof window.getComputedStyle === 'function' ? window.getComputedStyle(anchor) : null;
            if (cs?.color) button.style.setProperty('--ag-hub-btn-fg', cs.color);
            if (cs?.fontSize) button.style.fontSize = cs.fontSize;
            return info.menuBar;
        }
        button.style.height = '24px';
        button.style.top = '6px';
        let left = isMac ? 78 : 10;
        const controls = document.querySelectorAll(titlebarControls);
        const rects = Array.from(controls, el => el.getBoundingClientRect())
            .filter(r => r.width && r.bottom > 7 && r.top < 33)
            .sort((a, b) => a.left - b.left);
        for (const r of rects) {
            if (r.left < left + 30 && r.right > left - 4) left = Math.ceil(r.right) + 4;
        }
        button.style.left = Math.min(left, Math.max(0, window.innerWidth - 30)) + 'px';
        return document.querySelector(MENUBAR_SELECTOR);
    }

    function placeButton() {
        const body = document.body;
        if (!body || !button) return { nav: null, menuBar: null };

        const target = findSidebarTarget();
        if (target) {
            const { nav, styleRef, insertAfter } = target;
            button.dataset.agLauncherMode = 'sidebar';
            if (button.parentElement !== nav || button.previousElementSibling !== insertAfter) {
                if (typeof nav.insertBefore === 'function') {
                    nav.insertBefore(button, insertAfter.nextSibling || null);
                } else {
                    nav.appendChild(button);
                }
            }
            syncSidebarMetrics(button, styleRef);
            return { nav, menuBar: null };
        }

        // Wait for sidebar hydration or re-expand instead of popping a floating topbar pill.
        // 侧栏折叠或尚未挂载时不退回顶栏悬浮按钮，避免闪出漂浮胶囊。
        if (hasSidebarShell()) {
            if (button.isConnected) {
                if (typeof button.remove === 'function') button.remove();
                else button.parentElement?.removeChild?.(button);
            }
            return { nav: null, menuBar: null };
        }

        if (button.parentElement !== body) body.appendChild(button);
        const menuBar = positionTopbarButton();
        return { nav: null, menuBar };
    }

    function createButton() {
        const btn = document.createElement('button');
        btn.id = 'ag-hub-launcher-btn';
        btn.type = 'button';
        btn.className = 'notranslate';
        btn.setAttribute('translate', 'no');
        btn.dataset.agHubLauncher = 'true';
        btn.dataset.agLauncherMode = 'sidebar';
        btn.setAttribute('aria-label', labels.open);
        btn.title = labels.open + (showShortcut ? (isMac ? ' (Cmd+Alt+W)' : ' (Ctrl+Alt+W)') : '');

        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('aria-hidden', 'true');
        const frame = document.createElementNS(svg.namespaceURI, 'rect');
        frame.setAttribute('x', '3');
        frame.setAttribute('y', '4');
        frame.setAttribute('width', '18');
        frame.setAttribute('height', '16');
        frame.setAttribute('rx', '2.5');
        const sun = document.createElementNS(svg.namespaceURI, 'circle');
        sun.setAttribute('cx', '9');
        sun.setAttribute('cy', '10');
        sun.setAttribute('r', '1.5');
        const ridge = document.createElementNS(svg.namespaceURI, 'path');
        ridge.setAttribute('d', 'M21 15.5l-4.5-4.5-6.5 6.5');
        svg.appendChild(frame);
        svg.appendChild(sun);
        svg.appendChild(ridge);
        btn.appendChild(svg);

        const labelSpan = document.createElement('span');
        labelSpan.className = 'ag-hub-launcher-label';
        labelSpan.textContent = labels.short || 'Wallpaper';
        btn.appendChild(labelSpan);

        btn.addEventListener('click', async event => {
            if (!event.isTrusted || btn.disabled) return;
            btn.disabled = true;
            btn.setAttribute('aria-busy', 'true');
            try {
                const result = await ipcRenderer.invoke('antigravity:open-wallpaper-hub');
                if (!result?.ok) showError(result?.message || labels.failure);
            } catch (error) {
                console.error('[Wallpaper Hub] IPC invoke failed:', error);
                showError(labels.failure);
            } finally {
                btn.disabled = false;
                btn.removeAttribute('aria-busy');
            }
        });
        return btn;
    }

    const navObserver = new MutationObserver(() => {
        if (!button?.isConnected || observedNav && !observedNav.isConnected) {
            ensureLauncherBtn();
        } else {
            schedulePosition();
        }
    });
    const menubarObserver = new MutationObserver(schedulePosition);
    const resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(schedulePosition) : null;
    const MENU_OBS_OPTS = { childList: true, subtree: true, characterData: true };

    function syncObservers({ nav, menuBar }) {
        if (observedNav && !observedNav.isConnected) observedNav = null;
        if (observedMenuBar && !observedMenuBar.isConnected) observedMenuBar = null;

        if (nav !== observedNav) {
            navObserver.disconnect();
            if (observedNav) resizeObserver?.unobserve?.(observedNav);
            observedNav = nav || null;
            if (nav) {
                navObserver.observe(nav, { childList: true });
                resizeObserver?.observe?.(nav);
            }
        }
        if (menuBar !== observedMenuBar) {
            menubarObserver.disconnect();
            if (observedMenuBar) resizeObserver?.unobserve?.(observedMenuBar);
            observedMenuBar = menuBar || null;
            if (menuBar) {
                menubarObserver.observe(menuBar, MENU_OBS_OPTS);
                resizeObserver?.observe?.(menuBar);
            }
        }
    }

    function schedulePosition() {
        if (rafId) return;
        const schedule = typeof requestAnimationFrame === 'function'
            ? requestAnimationFrame
            : fn => setTimeout(fn, 16);
        rafId = schedule(() => {
            rafId = 0;
            if (!button) return;
            const targets = placeButton();
            syncObservers(targets);
            scheduleKeepAlive();
        });
    }

    function stopPolling() {
        if (pollTimer) {
            clearInterval(pollTimer);
            pollTimer = null;
            pollMs = 0;
        }
    }

    function scheduleKeepAlive() {
        const anchored = Boolean(observedNav?.isConnected || observedMenuBar?.isConnected);
        let targetMs;
        if (!anchored) {
            if (!pollStartedAt) pollStartedAt = Date.now();
            targetMs = (Date.now() - pollStartedAt) > 60000 ? 2500 : 500;
        } else {
            pollStartedAt = 0;
            targetMs = 2500;
        }
        if (pollMs === targetMs && pollTimer) return;
        stopPolling();
        pollMs = targetMs;
        pollTimer = setInterval(() => {
            const targetAnchored = Boolean(observedNav?.isConnected || observedMenuBar?.isConnected);
            const expectedMounted = Boolean(observedNav?.isConnected || (!hasSidebarShell() && observedMenuBar?.isConnected));
            if ((expectedMounted && !button?.isConnected) || !targetAnchored) {
                ensureLauncherBtn();
            } else {
                scheduleKeepAlive();
            }
        }, targetMs);
        pollTimer?.unref?.();
    }

    const observer = new MutationObserver(() => {
        if (!button?.isConnected || document.body !== observedBody) {
            ensureLauncherBtn();
        }
    });

    function ensureLauncherBtn() {
        const body = document.body;
        if (!body) return;
        if (body !== observedBody) {
            observer.disconnect();
            observer.observe(document.documentElement, { childList: true });
            observer.observe(body, { childList: true, subtree: false });
            observedBody = body;
        }
        if (!button) {
            button = document.getElementById('ag-hub-launcher-btn') || createButton();
        }
        const targets = placeButton();
        syncObservers(targets);
        scheduleKeepAlive();
    }

    document.addEventListener('DOMContentLoaded', ensureLauncherBtn);
    window.addEventListener('load', ensureLauncherBtn);
    window.addEventListener('resize', ensureLauncherBtn);
    for (const ms of [150, 400, 1100, 3100, 6200]) setTimeout(ensureLauncherBtn, ms);
    ensureLauncherBtn();
};
