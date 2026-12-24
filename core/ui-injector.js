/**
 * @file core/ui-injector.js
 * @description Injects a clean, draggable, Shadow-DOM-isolated floating pill/badge,
 * toast notifications, optional dark mode stylesheet, and attendance summary modal
 * inside supported `.edu.pk` university portals.
 * Uses only `createElement` + `textContent` (zero unsafe `innerHTML`) to prevent XSS.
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
  let modalOverlay = null;
  /** @type {boolean} */
  let panelOpen = false;
  /** @type {boolean} */
  let resizeHandlerAttached = false;

  /**
   * Builds the isolated CSS stylesheet inserted inside the Shadow DOM root.
   * @returns {string}
   */
  function getShadowStyles() {
    return `
      :host {
        all: initial;
        font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        color: #f1f5f9;
        z-index: 2147483640;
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
        border: 1px solid rgba(16, 185, 129, 0.45);
        background: rgba(11, 15, 25, 0.92);
        backdrop-filter: blur(12px);
        color: #f8fafc;
        font-size: 12px;
        font-weight: 600;
        cursor: grab;
        box-shadow: 0 10px 25px rgba(0, 0, 0, 0.35);
        transition: border-color 150ms ease, box-shadow 150ms ease;
      }
      .uk-pill:hover {
        border-color: #10b981;
        box-shadow: 0 12px 28px rgba(0, 0, 0, 0.45), 0 0 14px rgba(16, 185, 129, 0.25);
      }
      .uk-pill:active { cursor: grabbing; }
      .uk-dot {
        width: 8px;
        height: 8px;
        border-radius: 9999px;
        background: #10b981;
        box-shadow: 0 0 8px rgba(16, 185, 129, 0.85);
      }
      .uk-uni { color: #6ee7b7; font-weight: 700; }
      .uk-sep { color: #475569; }
      .uk-panel {
        width: 248px;
        padding: 12px;
        border-radius: 14px;
        border: 1px solid #1f2a44;
        background: rgba(15, 23, 42, 0.96);
        backdrop-filter: blur(14px);
        box-shadow: 0 18px 40px rgba(0, 0, 0, 0.5);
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
        border-bottom: 1px solid #1e293b;
        padding-bottom: 8px;
      }
      .uk-panel-title { font-size: 12px; font-weight: 700; color: #f8fafc; }
      .uk-page-tag {
        font-size: 10px;
        font-weight: 600;
        padding: 2px 7px;
        border-radius: 9999px;
        background: rgba(16, 185, 129, 0.14);
        color: #6ee7b7;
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
        border: 1px solid #26324d;
        background: #131c31;
        color: #e2e8f0;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
        text-align: left;
        transition: background 140ms ease, border-color 140ms ease;
      }
      .uk-action-btn:hover:not(:disabled) {
        background: #1a2844;
        border-color: #10b981;
        color: #ffffff;
      }
      .uk-action-btn:disabled { opacity: 0.45; cursor: not-allowed; }
      .uk-panel-note { font-size: 10px; color: #94a3b8; line-height: 1.4; }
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
        color: #f8fafc;
        background: rgba(15, 23, 42, 0.96);
        border: 1px solid #334155;
        box-shadow: 0 12px 28px rgba(0, 0, 0, 0.45);
        opacity: 0;
        transform: translateY(-6px);
        transition: opacity 180ms ease, transform 180ms ease;
      }
      .uk-toast.show { opacity: 1; transform: translateY(0); }
      .uk-toast.success { border-color: rgba(16, 185, 129, 0.65); }
      .uk-toast.warning { border-color: rgba(245, 158, 11, 0.75); }
      .uk-toast.error { border-color: rgba(239, 68, 68, 0.75); }
      .uk-modal-backdrop {
        position: fixed;
        inset: 0;
        z-index: 2147483646;
        background: rgba(2, 6, 23, 0.72);
        backdrop-filter: blur(4px);
        display: none;
        align-items: center;
        justify-content: center;
        padding: 20px;
      }
      .uk-modal-backdrop.open { display: flex; }
      .uk-modal {
        width: min(720px, 96vw);
        max-height: 85vh;
        display: flex;
        flex-direction: column;
        border-radius: 16px;
        border: 1px solid #26324d;
        background: #0f172a;
        color: #f1f5f9;
        box-shadow: 0 24px 60px rgba(0, 0, 0, 0.6);
        overflow: hidden;
      }
      .uk-modal-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 14px 18px;
        border-bottom: 1px solid #1e293b;
        background: #0b1120;
      }
      .uk-modal-title { font-size: 14px; font-weight: 700; }
      .uk-close-btn {
        border: 1px solid #334155;
        background: #1e293b;
        color: #e2e8f0;
        border-radius: 8px;
        padding: 4px 10px;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
      }
      .uk-close-btn:hover { border-color: #10b981; }
      .uk-modal-body { padding: 16px 18px; overflow-y: auto; }
      .uk-summary-grid {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 10px;
        margin-bottom: 14px;
      }
      .uk-stat-card {
        background: #131c31;
        border: 1px solid #1f2a44;
        border-radius: 10px;
        padding: 10px 12px;
      }
      .uk-stat-label { font-size: 10px; color: #94a3b8; text-transform: uppercase; letter-spacing: 0.05em; }
      .uk-stat-val { font-size: 18px; font-weight: 700; margin-top: 2px; color: #f8fafc; }
      .uk-table { width: 100%; border-collapse: collapse; font-size: 12px; }
      .uk-table th, .uk-table td { padding: 8px 10px; text-align: left; border-bottom: 1px solid #1e293b; }
      .uk-table th { color: #94a3b8; font-weight: 600; font-size: 11px; background: #0b1120; }
      .uk-status-safe { color: #34d399; font-weight: 700; }
      .uk-status-borderline { color: #fbbf24; font-weight: 700; }
      .uk-status-short { color: #f87171; font-weight: 700; }
    `;
  }

  /**
   * Ensures the Shadow DOM host container exists on `document.documentElement`.
   * @returns {ShadowRoot}
   */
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

    shadowRoot = hostEl.shadowRoot || hostEl.attachShadow({ mode: 'open' });
    shadowRoot.textContent = '';

    const style = document.createElement('style');
    style.textContent = getShadowStyles();
    shadowRoot.appendChild(style);

    toastContainer = document.createElement('div');
    toastContainer.className = 'uk-toasts';
    shadowRoot.appendChild(toastContainer);

    modalOverlay = document.createElement('div');
    modalOverlay.className = 'uk-modal-backdrop';
    modalOverlay.addEventListener('click', (event) => {
      if (event.target === modalOverlay) {
        modalOverlay.classList.remove('open');
      }
    });
    shadowRoot.appendChild(modalOverlay);

    return shadowRoot;
  }

  /**
   * Clamps coordinates inside the current browser viewport.
   * @param {HTMLElement} widget - Widget wrapper element.
   * @param {number} left - Desired left offset in pixels.
   * @param {number} top - Desired top offset in pixels.
   * @returns {{left: number, top: number}}
   */
  function clampToViewport(widget, left, top) {
    const rect = widget.getBoundingClientRect();
    const maxLeft = Math.max(8, window.innerWidth - rect.width - 8);
    const maxTop = Math.max(8, window.innerHeight - rect.height - 8);
    return {
      left: Math.min(maxLeft, Math.max(8, Math.round(left))),
      top: Math.min(maxTop, Math.max(8, Math.round(top)))
    };
  }

  /**
   * Displays a non-intrusive toast message in the top-right corner of the portal.
   * @param {string} message - Plain text notification message.
   * @param {'info'|'success'|'warning'|'error'} [type='info'] - Visual tone.
   * @param {number} [durationMs=4200] - Auto-dismiss delay in milliseconds.
   */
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

  /**
   * Renders the floating draggable UniKit PK badge and collapsible quick-action menu.
   * @param {Object} params
   * @param {{id: string, shortName?: string, name: string, features: Object}} params.university
   * @param {{pageType: string, label: string, supportedActions: string[]}} params.pageInfo
   * @param {(featureName: string) => Promise<void>} params.onAction
   * @param {{left: number, top: number}|null} [params.savedPosition=null]
   * @param {(pos: {left: number, top: number}) => void} [params.onPositionSave]
   */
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
    note.textContent = '100% local execution. Review before clicking final submit.';

    panelEl.appendChild(header);
    panelEl.appendChild(actionsContainer);
    panelEl.appendChild(note);

    badgeBtn = document.createElement('button');
    badgeBtn.type = 'button';
    badgeBtn.className = 'uk-pill';
    badgeBtn.setAttribute('aria-label', 'Toggle UniKit PK quick actions');
    badgeBtn.setAttribute('title', 'Click for quick actions · Drag to move');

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

    if (savedPosition && typeof savedPosition.left === 'number' && typeof savedPosition.top === 'number') {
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

  /**
   * Refreshes the quick-action buttons and page label inside the floating panel.
   * @param {{pageType: string, label: string, supportedActions: string[]}} pageInfo
   * @param {Object.<string, boolean>} features
   * @param {(featureName: string) => Promise<void>} onAction
   */
  function updateBadge(pageInfo, features, onAction) {
    if (!pageLabelEl || !actionsContainer) return;

    pageLabelEl.textContent = pageInfo.label || 'Portal Ready';
    actionsContainer.textContent = '';

    const defs = [
      { key: 'autoSurvey', label: 'Auto-Fill Survey', icon: '⚡' },
      { key: 'attendanceCalculator', label: 'Attendance Summary', icon: '📊' },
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

  /**
   * Removes the floating badge while keeping toast notifications active.
   */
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

  /**
   * Displays a Shadow-DOM-isolated modal containing calculated attendance metrics.
   * @param {Array<{course: string, attended: number, total: number, percentage: number, status: 'safe'|'borderline'|'short', canMiss: number, mustAttend: number}>} rows
   * @param {string} [titleText='Attendance Summary']
   * @param {number} [threshold=75]
   */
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
    const shortCount = rows.filter((r) => r.status === 'short').length;
    const avgPct =
      totalCourses > 0
        ? (rows.reduce((sum, r) => sum + r.percentage, 0) / totalCourses).toFixed(1)
        : '0.0';

    const summaryGrid = document.createElement('div');
    summaryGrid.className = 'uk-summary-grid';

    for (const stat of [
      { label: 'Courses Found', value: String(totalCourses) },
      { label: 'Average Attendance', value: `${avgPct}%` },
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
      summaryGrid.appendChild(card);
    }

    const table = document.createElement('table');
    table.className = 'uk-table';
    const thead = document.createElement('thead');
    const headRow = document.createElement('tr');
    for (const col of ['Course', 'Attended', '%', 'Guidance']) {
      const th = document.createElement('th');
      th.textContent = col;
      headRow.appendChild(th);
    }
    thead.appendChild(headRow);

    const tbody = document.createElement('tbody');
    for (const row of rows) {
      const tr = document.createElement('tr');
      const tdCourse = document.createElement('td');
      tdCourse.textContent = row.course;
      const tdCount = document.createElement('td');
      tdCount.textContent = `${row.attended} / ${row.total}`;
      const tdPct = document.createElement('td');
      tdPct.textContent = `${row.percentage}%`;
      tdPct.className = `uk-status-${row.status}`;
      const tdGuidance = document.createElement('td');
      tdGuidance.textContent =
        row.status === 'safe'
          ? `Safe · can miss ${row.canMiss}`
          : row.status === 'borderline'
            ? 'On edge · do not miss next'
            : `Short · attend next ${row.mustAttend}`;

      tr.appendChild(tdCourse);
      tr.appendChild(tdCount);
      tr.appendChild(tdPct);
      tr.appendChild(tdGuidance);
      tbody.appendChild(tr);
    }

    table.appendChild(thead);
    table.appendChild(tbody);
    body.appendChild(summaryGrid);
    body.appendChild(table);
    modal.appendChild(head);
    modal.appendChild(body);
    modalOverlay.appendChild(modal);
    modalOverlay.classList.add('open');
  }

  /**
   * Toggles a lightweight, non-destructive portal dark mode overlay.
   * Re-inverts media elements and the UniKit Shadow DOM host to preserve true colors.
   * @param {boolean} enabled
   */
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
      img, video, picture, canvas, iframe, #${HOST_ID} {
        filter: invert(1) hue-rotate(180deg) !important;
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  const uiApi = Object.freeze({
    toast,
    mountBadge,
    updateBadge,
    unmountBadge,
    showAttendanceModal,
    applyDarkMode
  });

  globalScope.UniKit = globalScope.UniKit || {};
  globalScope.UniKit.ui = uiApi;
})(globalThis);