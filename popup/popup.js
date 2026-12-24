/**
 * @file popup/popup.js
 * @description Popup UI controller for UniKit PK.
 * Reads local preferences via `core/storage.js`, queries the active browser tab
 * for matched university adapter status, gracefully injects core content scripts
 * if a `.edu.pk` tab was opened before extension installation/reload, and
 * dispatches user-initiated portal actions.
 */

(function initPopup() {
  'use strict';

  const { storage } = globalThis.UniKit || {};

  /** @type {Object.<number, string>} */
  const RATING_LABELS = {
    1: '1 · Strongly Disagree',
    2: '2 · Disagree',
    3: '3 · Neutral',
    4: '4 · Agree',
    5: '5 · Strongly Agree'
  };

  /** @type {number|null} */
  let activeTabId = null;

  /**
   * DOM element references cached once after load.
   */
  const el = {
    statusDot: document.getElementById('statusDot'),
    statusText: document.getElementById('statusText'),
    pageChip: document.getElementById('pageChip'),
    uniName: document.getElementById('uniName'),
    uniHost: document.getElementById('uniHost'),
    btnAutoSurvey: document.getElementById('btnAutoSurvey'),
    btnAttendance: document.getElementById('btnAttendance'),
    btnCleanExport: document.getElementById('btnCleanExport'),
    clearFlagsBtn: document.getElementById('clearFlagsBtn'),
    resultBanner: document.getElementById('resultBanner'),
    ratingLabel: document.getElementById('ratingLabel'),
    ratingButtons: Array.from(document.querySelectorAll('.rating-btn')),
    toggleInverted: document.getElementById('toggleInverted'),
    toggleBadge: document.getElementById('toggleBadge'),
    toggleDarkMode: document.getElementById('toggleDarkMode'),
    contributeCard: document.getElementById('contributeCard'),
    versionText: document.getElementById('versionText')
  };

  /**
   * Shows a status banner message inside the popup.
   * @param {string} message - Plain text feedback message.
   * @param {'info'|'success'|'warning'|'error'} [tone='info']
   */
  function showBanner(message, tone = 'info') {
    el.resultBanner.textContent = message;
    el.resultBanner.className = `result-banner ${tone}`;
    el.resultBanner.classList.remove('hidden');
  }

  /**
   * Hides the feedback banner.
   */
  function hideBanner() {
    el.resultBanner.classList.add('hidden');
    el.resultBanner.textContent = '';
  }

  /**
   * Checks whether a hostname belongs to the `.edu.pk` domain space.
   * @param {string} hostname
   * @returns {boolean}
   */
  function isEduPkHost(hostname) {
    const clean = String(hostname || '').toLowerCase().replace(/\.$/, '');
    return clean === 'edu.pk' || clean.endsWith('.edu.pk');
  }

  /**
   * Queries the currently active tab in the focused Chrome window.
   * @returns {Promise<chrome.tabs.Tab|null>}
   */
  async function getActiveTab() {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    return tabs && tabs.length ? tabs[0] : null;
  }

  /**
   * Sends a message to a tab's content script safely, returning `null` if no receiver exists.
   * @param {number} tabId
   * @param {Object} payload
   * @returns {Promise<Object|null>}
   */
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

  /**
   * Programmatically injects core scripts into an already-open `.edu.pk` tab
   * (uses the minimal `scripting` + `host_permissions` granted by manifest).
   * @param {number} tabId
   * @returns {Promise<boolean>}
   */
  async function injectCoreScripts(tabId) {
    if (!chrome.scripting || typeof chrome.scripting.executeScript !== 'function') {
      return false;
    }
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: [
          'core/storage.js',
          'core/dom-helpers.js',
          'core/ui-injector.js',
          'core/loader.js'
        ]
      });
      return true;
    } catch (_err) {
      return false;
    }
  }

  /**
   * Updates the segmented rating picker and its caption label.
   * @param {number} rating - Integer from 1 to 5.
   */
  function renderRating(rating) {
    const safeRating = Math.min(5, Math.max(1, Math.round(Number(rating) || 5)));
    el.ratingLabel.textContent = RATING_LABELS[safeRating] || RATING_LABELS[5];
    for (const btn of el.ratingButtons) {
      const value = Number(btn.getAttribute('data-rating'));
      btn.classList.toggle('active', value === safeRating);
      btn.setAttribute('aria-checked', String(value === safeRating));
    }
  }

  /**
   * Loads saved user settings from `chrome.storage.local` into popup controls.
   */
  async function loadPreferences() {
    if (!storage) return;
    const settings = await storage.getSettings();
    renderRating(settings.preferredRating);
    el.toggleInverted.checked = Boolean(settings.invertedSafety);
    el.toggleBadge.checked = Boolean(settings.showFloatingBadge);
    el.toggleDarkMode.checked = Boolean(settings.darkMode);
  }

  /**
   * Renders the unsupported/non-portal UI state cleanly.
   * @param {string} title
   * @param {string} hostText
   * @param {string} statusLabel
   * @param {boolean} showContribute
   */
  function renderUnsupported(title, hostText, statusLabel, showContribute = true) {
    el.statusDot.className = 'status-dot warn';
    el.statusText.textContent = statusLabel;
    el.pageChip.classList.add('hidden');
    el.uniName.textContent = title;
    el.uniHost.textContent = hostText || '—';
    el.btnAutoSurvey.disabled = true;
    el.btnAttendance.disabled = true;
    el.btnCleanExport.disabled = true;
    el.clearFlagsBtn.classList.add('hidden');
    el.contributeCard.classList.toggle('hidden', !showContribute);
  }

  /**
   * Applies the active university status returned by `core/loader.js`.
   * @param {Object} status
   */
  function renderSupportedStatus(status) {
    const { university, pageInfo, hostname } = status;
    el.statusDot.className = 'status-dot online';
    el.statusText.textContent = 'Adapter Active';
    el.uniName.textContent = university.name;
    el.uniHost.textContent = university.city
      ? `${hostname} · ${university.city}`
      : hostname;

    el.pageChip.textContent = pageInfo && pageInfo.label ? pageInfo.label : 'Portal Ready';
    el.pageChip.classList.remove('hidden');

    const features = university.features || {};
    el.btnAutoSurvey.disabled = !features.autoSurvey;
    el.btnAttendance.disabled = !features.attendanceCalculator;
    el.btnCleanExport.disabled = !features.cleanExport;
    el.clearFlagsBtn.classList.toggle('hidden', !features.autoSurvey);
    el.contributeCard.classList.add('hidden');
  }

  /**
   * Inspects the active tab and populates popup state.
   */
  async function syncActiveTab() {
    hideBanner();

    let tab = null;
    try {
      tab = await getActiveTab();
    } catch (_err) {
      renderUnsupported('Unable to inspect active tab', '—', 'Unavailable', false);
      return;
    }

    if (!tab || typeof tab.id !== 'number' || !tab.url) {
      renderUnsupported('Open a University Portal', 'No active webpage', 'Standby', true);
      return;
    }

    let parsedUrl = null;
    try {
      parsedUrl = new URL(tab.url);
    } catch (_err) {
      renderUnsupported('Restricted Browser Page', tab.url, 'Standby', false);
      return;
    }

    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      renderUnsupported('Restricted Browser Page', parsedUrl.protocol, 'Standby', false);
      return;
    }

    activeTabId = tab.id;
    const hostname = parsedUrl.hostname.toLowerCase();

    if (!isEduPkHost(hostname)) {
      renderUnsupported('Not a .edu.pk Portal', hostname, 'Inactive', true);
      return;
    }

    let status = await sendTabMessage(activeTabId, { type: 'UNIKIT_GET_STATUS' });

    // If the tab was opened before extension install/reload, inject core scripts once.
    if (!status) {
      const injected = await injectCoreScripts(activeTabId);
      if (injected) {
        status = await sendTabMessage(activeTabId, { type: 'UNIKIT_GET_STATUS' });
      }
    }

    if (!status || !status.ok) {
      renderUnsupported(
        'Reload Tab to Activate',
        hostname,
        'Needs Reload',
        false
      );
      showBanner('Please refresh this portal tab once so UniKit PK can connect.', 'warning');
      return;
    }

    if (!status.supported || !status.university) {
      renderUnsupported(
        'University Not Added Yet',
        hostname,
        'No Adapter',
        true
      );
      return;
    }

    renderSupportedStatus(status);
  }

  /**
   * Executes a feature inside the active tab's loaded university adapter.
   * @param {'autoSurvey'|'attendanceCalculator'|'cleanExport'} featureName
   * @param {HTMLButtonElement} buttonEl
   */
  async function runAction(featureName, buttonEl) {
    if (typeof activeTabId !== 'number') return;

    const originalDisabled = buttonEl.disabled;
    buttonEl.disabled = true;
    showBanner('Running action locally…', 'info');

    try {
      const response = await sendTabMessage(activeTabId, {
        type: 'UNIKIT_RUN_ACTION',
        featureName
      });

      if (!response) {
        showBanner('Could not reach the portal tab. Please refresh and try again.', 'error');
        return;
      }

      const tone = !response.ok
        ? 'error'
        : response.warnings && response.warnings.length > 0
          ? 'warning'
          : 'success';
      showBanner(response.message || 'Done.', tone);
    } finally {
      buttonEl.disabled = originalDisabled;
    }
  }

  /**
   * Wires all interactive popup controls to `chrome.storage.local` and tab messaging.
   */
  function bindEvents() {
    el.btnAutoSurvey.addEventListener('click', () => runAction('autoSurvey', el.btnAutoSurvey));
    el.btnAttendance.addEventListener('click', () => runAction('attendanceCalculator', el.btnAttendance));
    el.btnCleanExport.addEventListener('click', () => runAction('cleanExport', el.btnCleanExport));

    el.clearFlagsBtn.addEventListener('click', async () => {
      if (typeof activeTabId !== 'number') return;
      const res = await sendTabMessage(activeTabId, { type: 'UNIKIT_CLEAR_FLAGS' });
      if (res && res.ok) {
        showBanner('Cleared review highlights from the page.', 'info');
      }
    });

    for (const btn of el.ratingButtons) {
      btn.addEventListener('click', async () => {
        const rating = Number(btn.getAttribute('data-rating'));
        renderRating(rating);
        if (storage) {
          await storage.updateSettings({ preferredRating: rating });
        }
      });
    }

    el.toggleInverted.addEventListener('change', async () => {
      if (storage) {
        await storage.updateSettings({ invertedSafety: el.toggleInverted.checked });
      }
    });

    el.toggleBadge.addEventListener('change', async () => {
      if (storage) {
        await storage.updateSettings({ showFloatingBadge: el.toggleBadge.checked });
      }
    });

    el.toggleDarkMode.addEventListener('change', async () => {
      if (storage) {
        await storage.updateSettings({ darkMode: el.toggleDarkMode.checked });
      }
    });
  }

  /**
   * Reads version string from manifest.json for the popup footer.
   */
  function renderVersion() {
    try {
      const manifest = chrome.runtime.getManifest();
      if (manifest && manifest.version) {
        el.versionText.textContent = `v${manifest.version} · Open Source`;
      }
    } catch (_err) {
      // Keep default text from HTML.
    }
  }

  async function bootstrap() {
    renderVersion();
    bindEvents();
    await loadPreferences();
    await syncActiveTab();
  }

  document.addEventListener('DOMContentLoaded', bootstrap);
})();