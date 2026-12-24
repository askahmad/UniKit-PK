/**
 * @file popup/popup.js
 * @description 2-tab popup controller for UniKit PK (Surveys | Attendance).
 * Connects cleanly to `core/storage.js`, `core/attendance-engine.js`, and
 * the active tab's `core/loader.js` message bridge.
 */

(function initPopup() {
  'use strict';

  const { storage, attendance } = globalThis.UniKit || {};

  let activeTabId = null;
  let currentSettings = null;
  let cachedSubjects = {};
  let simAttend = 0;
  let simSkip = 0;

  const el = {
    themeToggle: document.getElementById('themeToggle'),
    statusDot: document.getElementById('statusDot'),
    statusText: document.getElementById('statusText'),
    uniHost: document.getElementById('uniHost'),
    uniName: document.getElementById('uniName'),
    pageChip: document.getElementById('pageChip'),
    clearFlagsBtn: document.getElementById('clearFlagsBtn'),
    tabButtons: Array.from(document.querySelectorAll('.tab')),
    panelSurveys: document.getElementById('panelSurveys'),
    panelAttendance: document.getElementById('panelAttendance'),
    ratingProfile: document.getElementById('ratingProfile'),
    commentMode: document.getElementById('commentMode'),
    customCommentWrap: document.getElementById('customCommentWrap'),
    customComment: document.getElementById('customComment'),
    delaySlider: document.getElementById('delaySlider'),
    delayValue: document.getElementById('delayValue'),
    toggleInverted: document.getElementById('toggleInverted'),
    toggleAutoSubmit: document.getElementById('toggleAutoSubmit'),
    toggleBadge: document.getElementById('toggleBadge'),
    btnAutoSurvey: document.getElementById('btnAutoSurvey'),
    btnStopRun: document.getElementById('btnStopRun'),
    btnCleanExport: document.getElementById('btnCleanExport'),
    resultBanner: document.getElementById('resultBanner'),
    contributeCard: document.getElementById('contributeCard'),
    kpiSafe: document.getElementById('kpiSafe'),
    kpiEdge: document.getElementById('kpiEdge'),
    kpiDanger: document.getElementById('kpiDanger'),
    presetButtons: Array.from(document.querySelectorAll('.preset-btn')),
    toggleLeave: document.getElementById('toggleLeave'),
    btnSyncAttendance: document.getElementById('btnSyncAttendance'),
    btnClearCache: document.getElementById('btnClearCache'),
    cacheCount: document.getElementById('cacheCount'),
    subjectList: document.getElementById('subjectList'),
    calcPresent: document.getElementById('calcPresent'),
    calcAbsent: document.getElementById('calcAbsent'),
    calcLeave: document.getElementById('calcLeave'),
    calcPlusAttend: document.getElementById('calcPlusAttend'),
    calcPlusSkip: document.getElementById('calcPlusSkip'),
    calcReset: document.getElementById('calcReset'),
    calcResultBadge: document.getElementById('calcResultBadge'),
    calcSummary: document.getElementById('calcSummary'),
    versionText: document.getElementById('versionText')
  };

  function applyTheme(theme) {
    const clean = theme === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', clean);
    el.themeToggle.textContent = clean === 'light' ? '🌙' : '☀️';
  }

  function showBanner(message, tone = 'info') {
    el.resultBanner.textContent = message;
    el.resultBanner.className = `result-banner ${tone}`;
    el.resultBanner.classList.remove('hidden');
  }

  function hideBanner() {
    el.resultBanner.classList.add('hidden');
    el.resultBanner.textContent = '';
  }

  function switchTab(tabName) {
    for (const btn of el.tabButtons) {
      const active = btn.getAttribute('data-tab') === tabName;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    }
    el.panelSurveys.classList.toggle('active', tabName === 'surveys');
    el.panelAttendance.classList.toggle('active', tabName === 'attendance');
  }

  function isEduPkHost(hostname) {
    const clean = String(hostname || '').toLowerCase().replace(/\.$/, '');
    return clean === 'edu.pk' || clean.endsWith('.edu.pk');
  }

  function sendTabMessage(tabId, payload) {
    return new Promise((resolve) => {
      try {
        chrome.tabs.sendMessage(tabId, payload, (response) => {
          if (chrome.runtime.lastError) {
            resolve(null);
            return;
          }
          resolve(response || null);
        });
      } catch (_err) {
        resolve(null);
      }
    });
  }

  async function injectCoreScripts(tabId) {
    if (!chrome.scripting || typeof chrome.scripting.executeScript !== 'function') return false;
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: [
          'core/storage.js',
          'core/dom-helpers.js',
          'core/survey-engine.js',
          'core/attendance-engine.js',
          'core/ui-injector.js',
          'core/loader.js'
        ]
      });
      return true;
    } catch (_err) {
      return false;
    }
  }

  function renderCalculator() {
    if (!attendance || !currentSettings) return;
    const base = {
      present: Number(el.calcPresent.value) || 0,
      absent: Number(el.calcAbsent.value) || 0,
      leave: Number(el.calcLeave.value) || 0
    };
    const sim = attendance.simulateWhatIf(base, {
      deltaAttend: simAttend,
      deltaSkip: simSkip,
      threshold: currentSettings.attendanceThreshold || 75,
      leaveAsPresent: Boolean(currentSettings.leaveAsPresent)
    });
    const m = sim.after;
    el.calcPlusAttend.textContent = `+1 Attend (${simAttend})`;
    el.calcPlusSkip.textContent = `+1 Skip (${simSkip})`;
    el.calcResultBadge.textContent = `${m.percentage}%${simAttend || simSkip ? ` (${sim.deltaPercentage >= 0 ? '+' : ''}${sim.deltaPercentage}%)` : ''}`;
    el.calcResultBadge.className = `mono-val tier-${m.tier}`;

    el.calcSummary.textContent =
      m.tier === 'danger'
        ? `At Risk · Attend next ${m.mustAttend} class${m.mustAttend === 1 ? '' : 'es'} for ${m.threshold}%`
        : m.safeSkips >= 2
          ? `Safe · Can skip ${m.safeSkips} class${m.safeSkips === 1 ? '' : 'es'} above ${m.threshold}%`
          : m.safeSkips === 1
            ? `Edge · Max 1 skip remaining at ${m.threshold}%`
            : `Edge · Do not miss next class`;
  }

  function renderAttendanceCache() {
    if (!attendance || !currentSettings) return;
    const threshold = currentSettings.attendanceThreshold || 75;
    const leaveAsPresent = Boolean(currentSettings.leaveAsPresent);
    const sorted = attendance.sortSubjectsWorstFirst(Object.values(cachedSubjects), threshold, leaveAsPresent);

    let safeCount = 0;
    let edgeCount = 0;
    let dangerCount = 0;
    for (const s of sorted) {
      if (s.metrics.tier === 'safe') safeCount += 1;
      else if (s.metrics.tier === 'edge') edgeCount += 1;
      else dangerCount += 1;
    }

    el.kpiSafe.textContent = String(safeCount);
    el.kpiEdge.textContent = String(edgeCount);
    el.kpiDanger.textContent = String(dangerCount);
    el.cacheCount.textContent = `${sorted.length} saved`;

    el.subjectList.textContent = '';
    if (!sorted.length) {
      const empty = document.createElement('p');
      empty.className = 'empty-msg';
      empty.textContent = 'Visit any course page or click Sync All on your course list.';
      el.subjectList.appendChild(empty);
      return;
    }

    for (const item of sorted) {
      const rowBtn = document.createElement('button');
      rowBtn.type = 'button';
      rowBtn.className = 'subject-item';
      rowBtn.title = 'Click to load into Quick What-If Calculator';

      const name = document.createElement('span');
      name.className = 'subject-name';
      name.textContent = item.code ? `${item.code} · ${item.title}` : item.title;

      const pill = document.createElement('span');
      pill.className = `subject-pill tier-${item.metrics.tier}`;
      pill.textContent = `${item.metrics.percentage}% · ${item.metrics.tier === 'danger' ? `-${item.metrics.mustAttend}` : `+${item.metrics.safeSkips}`}`;

      rowBtn.appendChild(name);
      rowBtn.appendChild(pill);
      rowBtn.addEventListener('click', () => {
        el.calcPresent.value = String(item.present);
        el.calcAbsent.value = String(item.absent);
        el.calcLeave.value = String(item.leave);
        simAttend = 0;
        simSkip = 0;
        renderCalculator();
      });
      el.subjectList.appendChild(rowBtn);
    }
  }

  function renderSettings(settings) {
    currentSettings = settings;
    applyTheme(settings.theme);
    el.ratingProfile.value = settings.ratingProfile || 'naturalPositive';
    el.commentMode.value = settings.commentMode || 'smart';
    el.customComment.value = settings.customComment || '';
    el.customCommentWrap.classList.toggle('hidden', el.commentMode.value !== 'custom');
    el.delaySlider.value = String(settings.submitDelayMs || 1800);
    el.delayValue.textContent = `${((Number(settings.submitDelayMs) || 1800) / 1000).toFixed(1)}s`;
    el.toggleInverted.checked = Boolean(settings.invertedSafety);
    el.toggleAutoSubmit.checked = Boolean(settings.autoSubmitSingle);
    el.toggleBadge.checked = Boolean(settings.showFloatingBadge);
    el.toggleLeave.checked = Boolean(settings.leaveAsPresent);

    for (const btn of el.presetButtons) {
      btn.classList.toggle('active', Number(btn.getAttribute('data-threshold')) === Number(settings.attendanceThreshold || 75));
    }
    renderAttendanceCache();
    renderCalculator();
  }

  function renderUnsupported(title, hostText, statusLabel, showContribute = true) {
    el.statusDot.className = 'status-dot warn';
    el.statusText.textContent = statusLabel;
    el.uniName.textContent = title;
    el.uniHost.textContent = hostText || '—';
    el.pageChip.classList.add('hidden');
    el.btnAutoSurvey.disabled = true;
    el.btnCleanExport.disabled = true;
    el.btnSyncAttendance.disabled = true;
    el.clearFlagsBtn.classList.add('hidden');
    el.btnStopRun.classList.add('hidden');
    el.contributeCard.classList.toggle('hidden', !showContribute);
  }

  function renderSupportedStatus(status) {
    const { university, pageInfo, hostname, batchActive } = status;
    el.statusDot.className = 'status-dot online';
    el.statusText.textContent = 'Active';
    el.uniName.textContent = university.shortName || university.name;
    el.uniHost.textContent = hostname;
    el.pageChip.textContent = pageInfo && pageInfo.label ? pageInfo.label : 'Ready';
    el.pageChip.classList.remove('hidden');

    const features = university.features || {};
    el.btnAutoSurvey.disabled = !features.autoSurvey;
    el.btnCleanExport.disabled = !features.cleanExport;
    el.btnSyncAttendance.disabled = !features.attendanceCalculator;
    el.clearFlagsBtn.classList.toggle('hidden', !features.autoSurvey);
    el.btnStopRun.classList.toggle('hidden', !batchActive);
    el.contributeCard.classList.add('hidden');
  }

  async function syncActiveTab() {
    hideBanner();
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []);
    const tab = tabs && tabs.length ? tabs[0] : null;
    if (!tab || typeof tab.id !== 'number' || !tab.url) {
      renderUnsupported('Open a University Portal', 'No active webpage', 'Standby', true);
      return;
    }

    let parsedUrl = null;
    try {
      parsedUrl = new URL(tab.url);
    } catch (_err) {
      renderUnsupported('Restricted Page', tab.url, 'Standby', false);
      return;
    }
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      renderUnsupported('Restricted Page', parsedUrl.protocol, 'Standby', false);
      return;
    }

    activeTabId = tab.id;
    const hostname = parsedUrl.hostname.toLowerCase();
    if (!isEduPkHost(hostname)) {
      renderUnsupported('Not a .edu.pk Portal', hostname, 'Inactive', true);
      return;
    }

    let status = await sendTabMessage(activeTabId, { type: 'UNIKIT_GET_STATUS' });
    if (!status) {
      const injected = await injectCoreScripts(activeTabId);
      if (injected) status = await sendTabMessage(activeTabId, { type: 'UNIKIT_GET_STATUS' });
    }

    if (!status || !status.ok) {
      renderUnsupported('Reload Tab', hostname, 'Reload', false);
      showBanner('Please refresh this portal tab once to connect UniKit PK.', 'warning');
      return;
    }

    if (!status.supported || !status.university) {
      renderUnsupported('University Not Added Yet', hostname, 'No Adapter', true);
      return;
    }

    renderSupportedStatus(status);
  }

  async function runAction(featureName, buttonEl) {
    if (typeof activeTabId !== 'number') return;
    buttonEl.disabled = true;
    showBanner('Running locally…', 'info');
    try {
      const res = await sendTabMessage(activeTabId, { type: 'UNIKIT_RUN_ACTION', featureName });
      if (!res) {
        showBanner('Could not reach tab. Refresh portal and retry.', 'error');
        return;
      }
      const tone = !res.ok ? 'error' : res.warnings && res.warnings.length ? 'warning' : 'success';
      showBanner(res.message || 'Done.', tone);
      if (featureName === 'attendanceCalculator') {
        cachedSubjects = await storage.getAttendanceCache();
        renderAttendanceCache();
      }
    } finally {
      buttonEl.disabled = false;
    }
  }

  function bindEvents() {
    el.tabButtons.forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.getAttribute('data-tab')));
    });

    el.themeToggle.addEventListener('click', async () => {
      const next = currentSettings && currentSettings.theme === 'light' ? 'dark' : 'light';
      const updated = await storage.updateSettings({ theme: next });
      renderSettings(updated);
    });

    el.ratingProfile.addEventListener('change', async () => {
      renderSettings(await storage.updateSettings({ ratingProfile: el.ratingProfile.value }));
    });

    el.commentMode.addEventListener('change', async () => {
      renderSettings(await storage.updateSettings({ commentMode: el.commentMode.value }));
    });

    let commentTimer = null;
    el.customComment.addEventListener('input', () => {
      clearTimeout(commentTimer);
      commentTimer = setTimeout(async () => {
        await storage.updateSettings({ customComment: el.customComment.value });
      }, 250);
    });

    el.delaySlider.addEventListener('input', () => {
      el.delayValue.textContent = `${(Number(el.delaySlider.value) / 1000).toFixed(1)}s`;
    });
    el.delaySlider.addEventListener('change', async () => {
      renderSettings(await storage.updateSettings({ submitDelayMs: Number(el.delaySlider.value) }));
    });

    el.toggleInverted.addEventListener('change', async () => {
      renderSettings(await storage.updateSettings({ invertedSafety: el.toggleInverted.checked }));
    });
    el.toggleAutoSubmit.addEventListener('change', async () => {
      renderSettings(await storage.updateSettings({ autoSubmitSingle: el.toggleAutoSubmit.checked }));
    });
    el.toggleBadge.addEventListener('change', async () => {
      renderSettings(await storage.updateSettings({ showFloatingBadge: el.toggleBadge.checked }));
    });

    el.btnAutoSurvey.addEventListener('click', () => runAction('autoSurvey', el.btnAutoSurvey));
    el.btnCleanExport.addEventListener('click', () => runAction('cleanExport', el.btnCleanExport));
    el.btnStopRun.addEventListener('click', () => runAction('stopRun', el.btnStopRun));
    el.btnSyncAttendance.addEventListener('click', () => runAction('attendanceCalculator', el.btnSyncAttendance));

    el.clearFlagsBtn.addEventListener('click', async () => {
      if (typeof activeTabId !== 'number') return;
      await sendTabMessage(activeTabId, { type: 'UNIKIT_CLEAR_FLAGS' });
      showBanner('Cleared review highlights.', 'info');
    });

    el.presetButtons.forEach((btn) => {
      btn.addEventListener('click', async () => {
        const threshold = Number(btn.getAttribute('data-threshold'));
        renderSettings(await storage.updateSettings({ attendanceThreshold: threshold }));
      });
    });

    el.toggleLeave.addEventListener('change', async () => {
      renderSettings(await storage.updateSettings({ leaveAsPresent: el.toggleLeave.checked }));
    });

    el.btnClearCache.addEventListener('click', async () => {
      cachedSubjects = await storage.clearAttendanceCache();
      renderAttendanceCache();
    });

    [el.calcPresent, el.calcAbsent, el.calcLeave].forEach((input) => {
      input.addEventListener('input', () => renderCalculator());
    });
    el.calcPlusAttend.addEventListener('click', () => { simAttend += 1; renderCalculator(); });
    el.calcPlusSkip.addEventListener('click', () => { simSkip += 1; renderCalculator(); });
    el.calcReset.addEventListener('click', () => { simAttend = 0; simSkip = 0; renderCalculator(); });
  }

  function renderVersion() {
    try {
      const manifest = chrome.runtime.getManifest();
      if (manifest && manifest.version) {
        el.versionText.textContent = `v${manifest.version}`;
      }
    } catch (_err) {
      // Keep HTML default.
    }
  }

  async function bootstrap() {
    renderVersion();
    bindEvents();
    if (storage) {
      const [settings, cache] = await Promise.all([
        storage.getSettings(),
        storage.getAttendanceCache()
      ]);
      cachedSubjects = cache;
      renderSettings(settings);
      storage.onCacheChange((nextCache) => {
        cachedSubjects = nextCache;
        renderAttendanceCache();
      });
    }
    await syncActiveTab();
  }

  document.addEventListener('DOMContentLoaded', bootstrap);
})();