/**
 * @file core/ui-injector.js
 * @description Shadow-DOM-isolated UI manager for UniKit PK.
 * Provides:
 * - Draggable floating quick-action pill/badge (remembers position per hostname).
 * - Synced Light/Dark theme (`setTheme`).
 * - Toast notifications (`toast`).
 * - Floating live progress/countdown bar with Emergency Stop button (`showProgress`).
 * - Centered completion modal (`showCompletionModal`) & attendance summary modal (`showAttendanceModal`).
 * - Lightweight portal dark mode filter (`applyDarkMode`).
 * Zero unsafe `innerHTML`; strictly uses `createElement` + `textContent`.
 */

(function initUniKitUiInjector(globalScope) {
  'use strict';

  const HOST_ID = 'unikit-pk-host';
  const DARK_STYLE_ID = 'unikit-pk-dark-mode-style';

  /** @type {HTMLElement|null} */
  let hostEl = null;
  /** @type {ShadowRoot|null} */
  let shadowRoot = null;
  /** @type {HTMLElement|null} */
  let panelEl = null;
  /** @type {HTMLElement|null} */
  let badgeBtn = null;
  /** @type {HTMLElement|null} */
  let pageLabelEl = null;
  /** @type {HTMLElement|null} */
  let actionsContainer = null;
  /** @type {HTMLElement|null} */
  let toastContainer = null;
  /** @type {HTMLElement|null} */
  let progressEl = null;
  /** @type {HTMLElement|null} */
  let modalOverlay = null;
  let panelOpen = false;
  let resizeHandlerAttached = false;
  let currentTheme = 'dark';

  function getShadowStyles() {
    return `
      :host {
        all: initial;
        font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        --uk-bg: rgba(11, 15, 25, 0.94);
        --uk-surface: rgba(15, 23, 42, 0.97);
        --uk-surface-2: #131c31;
        --uk-border: #24304a;
        --uk-text: #f8fafc;
        --uk-muted: #94a3b8;
        --uk-accent: #10b981;
        --uk-accent-text: #6ee7b7;
        color: var(--uk-text);
        z-index: 2147483640;
      }
      :host([data-theme="light"]) {
        --uk-bg: rgba(255, 255, 255, 0.95);
        --uk-surface: rgba(255, 255, 255, 0.98);
        --uk-surface-2: #f1f5f9;
        --uk-border: #cbd5e1;
        --uk-text: #0f172a;
        --uk-muted: #475569;
        --uk-accent: #059669;
        --uk-accent-text: #047857;
      }
      .uk-widget {
        position: fixed;
        right: 20px;
        bottom: 20px;
        z-index: 2147483645;
        display: flex;
        flex-direction: column;
        align-items: flex-end;
        gap: 8px;
        user-select: none;
        touch-action: none;
      }
      .uk-pill {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        padding: 8px 14px;
        border-radius: 9999px;
        border: 1px solid rgba(16, 185, 129, 0.5);
        background: var(--uk-bg);
        backdrop-filter: blur(12px);
        color: var(--uk-text);
        font-size: 12px;
        font-weight: 600;
        cursor: grab;
        box-shadow: 0 10px 25px rgba(0, 0, 0, 0.25);
        transition: border-color 150ms ease, box-shadow 150ms ease;
      }
      .uk-pill:hover { border-color: var(--uk-accent); }
      .uk-pill:active { cursor: grabbing; }
      .uk-dot {
        width: 8px;
        height: 8px;
        border-radius: 9999px;
        background: #10b981;
        box-shadow: 0 0 8px rgba(16, 185, 129, 0.85);
      }
      .uk-uni { color: var(--uk-accent-text); font-weight: 700; }
      .uk-sep { color: var(--uk-muted); }
      .uk-panel {
        width: 248px;
        padding: 12px;
        border-radius: 14px;
        border: 1px solid var(--uk-border);
        background: var(--uk-surface);
        backdrop-filter: blur(14px);
        box-shadow: 0 18px 40px rgba(0, 0, 0, 0.35);
        display: none;
        flex-direction: column;
        gap: 10px;
      }
      .uk-panel.open { display: flex; }
      .uk-panel-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        border-bottom: 1px solid var(--uk-border);
        padding-bottom: 8px;
      }
      .uk-panel-title { font-size: 12px; font-weight: 700; color: var(--uk-text); }
      .uk-page-tag {
        font-size: 10px;
        font-weight: 600;
        padding: 2px 7px;
        border-radius: 9999px;
        background: rgba(16, 185, 129, 0.14);
        color: var(--uk-accent-text);
        border: 1px solid rgba(16, 185, 129, 0.3);
        white-space: nowrap;
      }
      .uk-actions { display: flex; flex-direction: column; gap: 6px; }
      .uk-action-btn {
        display: flex;
        align-items: center;
        justify-content: space-between;
        width: 100%;
        padding: 8px 10px;
        border-radius: 9px;
        border: 1px solid var(--uk-border);
        background: var(--uk-surface-2);
        color: var(--uk-text);
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
        text-align: left;
      }
      .uk-action-btn:hover:not(:disabled) { border-color: var(--uk-accent); }
      .uk-action-btn:disabled { opacity: 0.45; cursor: not-allowed; }
      .uk-panel-note { font-size: 10px; color: var(--uk-muted); line-height: 1.4; }
      .uk-progress {
        position: fixed;
        bottom: 20px;
        left: 20px;
        z-index: 2147483646;
        display: none;
        align-items: center;
        gap: 10px;
        padding: 10px 14px;
        border-radius: 12px;
        background: var(--uk-surface);
        border: 1px solid var(--uk-accent);
        box-shadow: 0 14px 32px rgba(0, 0, 0, 0.35);
        color: var(--uk-text);
        font-size: 12px;
        max-width: 360px;
      }
      .uk-progress.open { display: flex; }
      .uk-progress-text { font-weight: 600; line-height: 1.35; }
      .uk-stop-btn {
        border: 1px solid rgba(239, 68, 68, 0.6);
        background: rgba(239, 68, 68, 0.16);
        color: #fca5a5;
        border-radius: 8px;
        padding: 5px 10px;
        font-size: 11px;
        font-weight: 700;
        cursor: pointer;
        white-space: nowrap;
      }
      :host([data-theme="light"]) .uk-stop-btn { color: #b91c1c; }
      .uk-toasts {
        position: fixed;
        top: 16px;
        right: 16px;
        z-index: 2147483647;
        display: flex;
        flex-direction: column;
        gap: 8px;
        pointer-events: none;
        max-width: 340px;
      }
      .uk-toast {
        padding: 10px 14px;
        border-radius: 10px;
        font-size: 12px;
        font-weight: 500;
        line-height: 1.45;
        color: var(--uk-text);
        background: var(--uk-surface);
        border: 1px solid var(--uk-border);
        box-shadow: 0 12px 28px rgba(0, 0, 0, 0.3);
        opacity: 0;
        transform: translateY(-6px);
        transition: opacity 180ms ease, transform 180ms ease;
      }
      .uk-toast.show { opacity: 1; transform: translateY(0); }
      .uk-toast.success { border-color: rgba(16, 185, 129, 0.7); }
      .uk-toast.warning { border-color: rgba(245, 158, 11, 0.8); }
      .uk-toast.error { border-color: rgba(239, 68, 68, 0.8); }
      .uk-modal-backdrop {
        position: fixed;
        inset: 0;
        z-index: 2147483646;
        background: rgba(2, 6, 23, 0.7);
        backdrop-filter: blur(4px);
        display: none;
        align-items: center;
        justify-content: center;
        padding: 20px;
      }
      .uk-modal-backdrop.open { display: flex; }
      .uk-modal {
        width: min(680px, 95vw);
        max-height: 85vh;
        display: flex;
        flex-direction: column;
        border-radius: 16px;
        border: 1px solid var(--uk-border);
        background: var(--uk-surface);
        color: var(--uk-text);
        box-shadow: 0 24px 60px rgba(0, 0, 0, 0.45);
        overflow: hidden;
      }
      .uk-modal-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 14px 18px;
        border-bottom: 1px solid var(--uk-border);
      }
      .uk-modal-title { font-size: 14px; font-weight: 700; }
      .uk-close-btn {
        border: 1px solid var(--uk-border);
        background: var(--uk-surface-2);
        color: var(--uk-text);
        border-radius: 8px;
        padding: 5px 12px;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
      }
      .uk-modal-body { padding: 16px 18px; overflow-y: auto; }
      .uk-summary-grid {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 10px;
        margin-bottom: 14px;
      }
      .uk-stat-card {
        background: var(--uk-surface-2);
        border: 1px solid var(--uk-border);
        border-radius: 10px;
        padding: 10px 12px;
      }
      .uk-stat-label { font-size: 10px; color: var(--uk-muted); text-transform: uppercase; letter-spacing: 0.05em; }
      .uk-stat-val { font-size: 18px; font-weight: 700; margin-top: 2px; color: var(--uk-text); }
      .uk-table { width: 100%; border-collapse: collapse; font-size: 12px; }
      .uk-table th, .uk-table td { padding: 8px 10px; text-align: left; border-bottom: 1px solid var(--uk-border); }
      .uk-table th { color: var(--uk-muted); font-weight: 600; font-size: 11px; }
      .uk-status-safe { color: #10b981; font-weight: 700; }
      .uk-status-edge, .uk-status-borderline { color: #f59e0b; font-weight: 700; }
      .uk-status-danger, .uk-status-short { color: #ef4444; font-weight: 700; }
    `;
  }

  function ensureShadowHost() {
    if (hostEl && hostEl.isConnected && shadowRoot) {
      return shadowRoot;
    }

    hostEl = document.getElementById(HOST_ID);
    if (!hostEl) {
      hostEl = document.createElement('div');
      hostEl.id = HOST_ID;
      document.documentElement.appendChild(hostEl);
    }
    hostEl.setAttribute('data-theme', currentTheme);

    shadowRoot = hostEl.shadowRoot || hostEl.attachShadow({ mode: 'open' });
    shadowRoot.textContent = '';

    const style = document.createElement('style');
    style.textContent = getShadowStyles();
    shadowRoot.appendChild(style);

    toastContainer = document.createElement('div');
    toastContainer.className = 'uk-toasts';
    shadowRoot.appendChild(toastContainer);

    progressEl = document.createElement('div');
    progressEl.className = 'uk-progress';
    shadowRoot.appendChild(progressEl);

    modalOverlay = document.createElement('div');
    modalOverlay.className = 'uk-modal-backdrop';
    modalOverlay.addEventListener('click', (event) => {
      if (event.target === modalOverlay) modalOverlay.classList.remove('open');
    });
    shadowRoot.appendChild(modalOverlay);

    return shadowRoot;
  }

  function setTheme(theme) {
    currentTheme = theme === 'light' ? 'light' : 'dark';
    if (hostEl) hostEl.setAttribute('data-theme', currentTheme);
  }

  function clampToViewport(widget, left, top) {
    const rect = widget.getBoundingClientRect();
    const maxLeft = Math.max(8, window.innerWidth - rect.width - 8);
    const maxTop = Math.max(8, window.innerHeight - rect.height - 8);
    return {
      left: Math.min(maxLeft, Math.max(8, Math.round(left))),
      top: Math.min(maxTop, Math.max(8, Math.round(top)))
    };
  }

  function toast(message, type = 'info', durationMs = 4200) {
    ensureShadowHost();
    if (!toastContainer) return;

    const item = document.createElement('div');
    item.className = `uk-toast ${type}`;
    item.textContent = message;
    toastContainer.appendChild(item);

    requestAnimationFrame(() => item.classList.add('show'));
    setTimeout(() => {
      item.classList.remove('show');
      setTimeout(() => item.remove(), 220);
    }, Math.max(1500, durationMs));
  }

  function showProgress(message, onStop) {
    ensureShadowHost();
    if (!progressEl) return;
    progressEl.textContent = '';

    const text = document.createElement('span');
    text.className = 'uk-progress-text';
    text.textContent = message;
    progressEl.appendChild(text);

    if (typeof onStop === 'function') {
      const stopBtn = document.createElement('button');
      stopBtn.type = 'button';
      stopBtn.className = 'uk-stop-btn';
      stopBtn.textContent = 'Stop';
      stopBtn.addEventListener('click', () => {
        stopBtn.disabled = true;
        onStop();
      });
      progressEl.appendChild(stopBtn);
    }

    progressEl.classList.add('open');
  }

  function hideProgress() {
    if (!progressEl) return;
    progressEl.classList.remove('open');
    progressEl.textContent = '';
  }

  function showCompletionModal({ title = 'Completed', message = '', stats = [] }) {
    ensureShadowHost();
    if (!modalOverlay) return;
    modalOverlay.textContent = '';

    const modal = document.createElement('div');
    modal.className = 'uk-modal';
    modal.style.width = 'min(440px, 94vw)';

    const head = document.createElement('div');
    head.className = 'uk-modal-head';
    const titleEl = document.createElement('div');
    titleEl.className = 'uk-modal-title';
    titleEl.textContent = title;
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'uk-close-btn';
    closeBtn.textContent = 'Close';
    closeBtn.addEventListener('click', () => modalOverlay.classList.remove('open'));
    head.appendChild(titleEl);
    head.appendChild(closeBtn);

    const body = document.createElement('div');
    body.className = 'uk-modal-body';

    if (stats.length > 0) {
      const grid = document.createElement('div');
      grid.className = 'uk-summary-grid';
      for (const s of stats) {
        const card = document.createElement('div');
        card.className = 'uk-stat-card';
        const lbl = document.createElement('div');
        lbl.className = 'uk-stat-label';
        lbl.textContent = s.label;
        const val = document.createElement('div');
        val.className = 'uk-stat-val';
        val.textContent = String(s.value);
        card.appendChild(lbl);
        card.appendChild(val);
        grid.appendChild(card);
      }
      body.appendChild(grid);
    }

    if (message) {
      const p = document.createElement('p');
      p.style.fontSize = '12.5px';
      p.style.color = 'var(--uk-muted)';
      p.style.lineHeight = '1.5';
      p.textContent = message;
      body.appendChild(p);
    }

    modal.appendChild(head);
    modal.appendChild(body);
    modalOverlay.appendChild(modal);
    modalOverlay.classList.add('open');
  }

  function mountBadge({ university, pageInfo, onAction, savedPosition = null, onPositionSave }) {
    const root = ensureShadowHost();
    const existing = root.querySelector('.uk-widget');
    if (existing) existing.remove();

    const widget = document.createElement('div');
    widget.className = 'uk-widget';

    panelEl = document.createElement('div');
    panelEl.className = 'uk-panel';

    const header = document.createElement('div');
    header.className = 'uk-panel-header';
    const title = document.createElement('div');
    title.className = 'uk-panel-title';
    title.textContent = `${university.shortName || university.id.toUpperCase()} Toolkit`;
    pageLabelEl = document.createElement('span');
    pageLabelEl.className = 'uk-page-tag';
    pageLabelEl.textContent = pageInfo.label || 'Portal Ready';
    header.appendChild(title);
    header.appendChild(pageLabelEl);

    actionsContainer = document.createElement('div');
    actionsContainer.className = 'uk-actions';

    const note = document.createElement('div');
    note.className = 'uk-panel-note';
    note.textContent = '100% local execution. Review before final submit.';

    panelEl.appendChild(header);
    panelEl.appendChild(actionsContainer);
    panelEl.appendChild(note);

    badgeBtn = document.createElement('button');
    badgeBtn.type = 'button';
    badgeBtn.className = 'uk-pill';
    badgeBtn.setAttribute('aria-label', 'Toggle UniKit PK quick actions');
    const dot = document.createElement('span');
    dot.className = 'uk-dot';
    const brand = document.createElement('span');
    brand.textContent = 'UniKit';
    const sep = document.createElement('span');
    sep.className = 'uk-sep';
    sep.textContent = '·';
    const uniSpan = document.createElement('span');
    uniSpan.className = 'uk-uni';
    uniSpan.textContent = university.shortName || university.id.toUpperCase();
    badgeBtn.appendChild(dot);
    badgeBtn.appendChild(brand);
    badgeBtn.appendChild(sep);
    badgeBtn.appendChild(uniSpan);

    widget.appendChild(panelEl);
    widget.appendChild(badgeBtn);
    root.appendChild(widget);

    updateBadge(pageInfo, university.features, onAction);

    if (savedPosition && Number.isFinite(savedPosition.left) && Number.isFinite(savedPosition.top)) {
      widget.style.right = 'auto';
      widget.style.bottom = 'auto';
      requestAnimationFrame(() => {
        const clamped = clampToViewport(widget, savedPosition.left, savedPosition.top);
        widget.style.left = `${clamped.left}px`;
        widget.style.top = `${clamped.top}px`;
      });
    }

    let dragging = false;
    let moved = false;
    let startX = 0;
    let startY = 0;
    let originLeft = 0;
    let originTop = 0;

    badgeBtn.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      dragging = true;
      moved = false;
      const rect = widget.getBoundingClientRect();
      startX = event.clientX;
      startY = event.clientY;
      originLeft = rect.left;
      originTop = rect.top;
      badgeBtn.setPointerCapture(event.pointerId);
    });

    badgeBtn.addEventListener('pointermove', (event) => {
      if (!dragging) return;
      const dx = event.clientX - startX;
      const dy = event.clientY - startY;
      if (!moved && Math.hypot(dx, dy) > 5) {
        moved = true;
        widget.style.right = 'auto';
        widget.style.bottom = 'auto';
      }
      if (moved) {
        const clamped = clampToViewport(widget, originLeft + dx, originTop + dy);
        widget.style.left = `${clamped.left}px`;
        widget.style.top = `${clamped.top}px`;
      }
    });

    const endDrag = (event) => {
      if (!dragging) return;
      dragging = false;
      if (badgeBtn.hasPointerCapture && badgeBtn.hasPointerCapture(event.pointerId)) {
        badgeBtn.releasePointerCapture(event.pointerId);
      }
      if (moved) {
        const rect = widget.getBoundingClientRect();
        if (typeof onPositionSave === 'function') {
          onPositionSave({ left: Math.round(rect.left), top: Math.round(rect.top) });
        }
      } else {
        panelOpen = !panelOpen;
        panelEl.classList.toggle('open', panelOpen);
      }
    };

    badgeBtn.addEventListener('pointerup', endDrag);
    badgeBtn.addEventListener('pointercancel', endDrag);

    if (!resizeHandlerAttached) {
      resizeHandlerAttached = true;
      window.addEventListener('resize', () => {
        const currentWidget = shadowRoot && shadowRoot.querySelector('.uk-widget');
        if (!currentWidget || currentWidget.style.right !== 'auto') return;
        const rect = currentWidget.getBoundingClientRect();
        const clamped = clampToViewport(currentWidget, rect.left, rect.top);
        currentWidget.style.left = `${clamped.left}px`;
        currentWidget.style.top = `${clamped.top}px`;
      });
    }
  }

  function updateBadge(pageInfo, features, onAction) {
    if (!pageLabelEl || !actionsContainer) return;
    pageLabelEl.textContent = pageInfo.label || 'Portal Ready';
    actionsContainer.textContent = '';

    const defs = [
      { key: 'autoSurvey', label: 'Auto-Fill Survey', icon: '⚡' },
      { key: 'attendanceCalculator', label: 'Attendance / Safe-Bunk', icon: '📊' },
      { key: 'cleanExport', label: 'Clean Print / PDF', icon: '🖨️' }
    ];

    for (const def of defs.filter((item) => Boolean(features && features[item.key]))) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'uk-action-btn';
      btn.disabled = !pageInfo.supportedActions.includes(def.key) && def.key !== 'cleanExport';
      const textSpan = document.createElement('span');
      textSpan.textContent = def.label;
      const iconSpan = document.createElement('span');
      iconSpan.textContent = def.icon;
      btn.appendChild(textSpan);
      btn.appendChild(iconSpan);
      btn.addEventListener('click', () => {
        panelOpen = false;
        if (panelEl) panelEl.classList.remove('open');
        onAction(def.key);
      });
      actionsContainer.appendChild(btn);
    }
  }

  function unmountBadge() {
    if (!shadowRoot) return;
    const widget = shadowRoot.querySelector('.uk-widget');
    if (widget) widget.remove();
    panelOpen = false;
    panelEl = null;
    badgeBtn = null;
    pageLabelEl = null;
    actionsContainer = null;
  }

  function showAttendanceModal(rows, titleText = 'Attendance Summary', threshold = 75) {
    ensureShadowHost();
    if (!modalOverlay) return;
    modalOverlay.textContent = '';

    const modal = document.createElement('div');
    modal.className = 'uk-modal';

    const head = document.createElement('div');
    head.className = 'uk-modal-head';
    const title = document.createElement('div');
    title.className = 'uk-modal-title';
    title.textContent = `${titleText} (Threshold: ${threshold}%)`;
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'uk-close-btn';
    closeBtn.textContent = 'Close';
    closeBtn.addEventListener('click', () => modalOverlay.classList.remove('open'));
    head.appendChild(title);
    head.appendChild(closeBtn);

    const body = document.createElement('div');
    body.className = 'uk-modal-body';

    const totalCourses = rows.length;
    const shortCount = rows.filter((r) => (r.tier || r.status) === 'danger' || r.status === 'short').length;
    const avgPct =
      totalCourses > 0
        ? (rows.reduce((sum, r) => sum + (Number(r.percentage) || 0), 0) / totalCourses).toFixed(1)
        : '0.0';

    const grid = document.createElement('div');
    grid.className = 'uk-summary-grid';
    for (const stat of [
      { label: 'Subjects', value: String(totalCourses) },
      { label: 'Average %', value: `${avgPct}%` },
      { label: `Below ${threshold}%`, value: String(shortCount) }
    ]) {
      const card = document.createElement('div');
      card.className = 'uk-stat-card';
      const lbl = document.createElement('div');
      lbl.className = 'uk-stat-label';
      lbl.textContent = stat.label;
      const val = document.createElement('div');
      val.className = 'uk-stat-val';
      val.textContent = stat.value;
      card.appendChild(lbl);
      card.appendChild(val);
      grid.appendChild(card);
    }

    const table = document.createElement('table');
    table.className = 'uk-table';
    const thead = document.createElement('thead');
    const hr = document.createElement('tr');
    for (const col of ['Course', 'P / T', '%', 'Guidance']) {
      const th = document.createElement('th');
      th.textContent = col;
      hr.appendChild(th);
    }
    thead.appendChild(hr);

    const tbody = document.createElement('tbody');
    for (const row of rows) {
      const tr = document.createElement('tr');
      const statusClass = row.tier || row.status || 'edge';
      const tdC = document.createElement('td');
      tdC.textContent = row.course || row.title || 'Course';
      const tdP = document.createElement('td');
      tdP.textContent = `${row.effectivePresent ?? row.attended ?? row.present} / ${row.total}`;
      const tdPct = document.createElement('td');
      tdPct.textContent = `${row.percentage}%`;
      tdPct.className = `uk-status-${statusClass}`;
      const tdG = document.createElement('td');
      const skips = row.safeSkips ?? row.canMiss ?? 0;
      const must = row.mustAttend ?? 0;
      tdG.textContent =
        must > 0
          ? `Attend next ${must}`
          : skips >= 2
            ? `Can skip ${skips}`
            : skips === 1
              ? 'Edge · skip 1 max'
              : 'Edge · do not miss';
      tr.appendChild(tdC);
      tr.appendChild(tdP);
      tr.appendChild(tdPct);
      tr.appendChild(tdG);
      tbody.appendChild(tr);
    }
    table.appendChild(thead);
    table.appendChild(tbody);

    body.appendChild(grid);
    body.appendChild(table);
    modal.appendChild(head);
    modal.appendChild(body);
    modalOverlay.appendChild(modal);
    modalOverlay.classList.add('open');
  }

  function applyDarkMode(enabled) {
    const existing = document.getElementById(DARK_STYLE_ID);
    if (!enabled) {
      if (existing) existing.remove();
      return;
    }
    if (existing) return;
    const style = document.createElement('style');
    style.id = DARK_STYLE_ID;
    style.textContent = `
      html {
        filter: invert(0.92) hue-rotate(180deg) !important;
        background: #0b0f19 !important;
      }
      img, video, picture, canvas, iframe, #${HOST_ID}, [data-unikit-shadow="true"] {
        filter: invert(1) hue-rotate(180deg) !important;
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  const uiApi = Object.freeze({
    setTheme,
    toast,
    showProgress,
    hideProgress,
    showCompletionModal,
    mountBadge,
    updateBadge,
    unmountBadge,
    showAttendanceModal,
    applyDarkMode
  });

  globalScope.UniKit = globalScope.UniKit || {};
  globalScope.UniKit.ui = uiApi;
})(globalThis);