/**
 * @file core/loader.js
 * @description Content script bootstrapper for UniKit PK.
 * Detects the active `.edu.pk` hostname, resolves the matching adapter from
 * `registry.json` via strict subdomain validation, dynamically imports the
 * adapter ES module, invokes optional `adapter.onLoad(context)` hooks, wires
 * popup messaging, and mounts the optional draggable floating badge.
 */

(function initUniKitLoader(globalScope) {
  'use strict';

  if (globalScope.__UNIKIT_LOADER_INITIALIZED__) {
    return;
  }
  globalScope.__UNIKIT_LOADER_INITIALIZED__ = true;

  const { storage, dom, survey, attendance, ui } = globalScope.UniKit || {};
  if (!storage || !dom || !ui) {
    console.warn('[UniKit PK] Core utilities failed to initialize.');
    return;
  }

  const state = {
    initialized: false,
    hostname: location.hostname.toLowerCase(),
    entry: null,
    adapter: null,
    settings: null
  };

  /**
   * Strictly checks whether `hostname` equals or is a subdomain of `domain`.
   * @param {string} hostname
   * @param {string} domain
   * @returns {boolean}
   */
  function matchesDomain(hostname, domain) {
    const cleanHost = String(hostname || '').toLowerCase().replace(/\.$/, '');
    const cleanDomain = String(domain || '').toLowerCase().replace(/\.$/, '');
    if (!cleanHost || !cleanDomain) return false;
    return cleanHost === cleanDomain || cleanHost.endsWith(`.${cleanDomain}`);
  }

  /**
   * @param {string} hostname
   * @returns {Promise<Object|null>}
   */
  async function findUniversityEntry(hostname) {
    const registryUrl = chrome.runtime.getURL('registry.json');
    const response = await fetch(registryUrl);
    if (!response.ok) {
      throw new Error(`Failed to read registry.json (HTTP ${response.status})`);
    }
    const registry = await response.json();
    const list = Array.isArray(registry.universities) ? registry.universities : [];
    return (
      list.find(
        (uni) => Array.isArray(uni.domains) && uni.domains.some((d) => matchesDomain(hostname, d))
      ) || null
    );
  }

  function isValidAdapter(candidate) {
    if (!candidate || typeof candidate !== 'object') return false;
    return (
      typeof candidate.id === 'string' &&
      typeof candidate.name === 'string' &&
      Array.isArray(candidate.domains) &&
      candidate.features &&
      typeof candidate.features === 'object' &&
      typeof candidate.detectPage === 'function' &&
      typeof candidate.run === 'function'
    );
  }

  function buildContext(settingsSnapshot) {
    return {
      dom,
      storage,
      survey: survey || null,
      attendance: attendance || null,
      ui,
      settings: settingsSnapshot || state.settings
    };
  }

  function safeDetectPage() {
    if (!state.adapter) {
      return { pageType: 'unknown', label: 'Unsupported Portal', supportedActions: [] };
    }
    try {
      const detected = state.adapter.detectPage();
      if (detected && typeof detected === 'object') {
        return {
          pageType: detected.pageType || 'portal',
          label: detected.label || 'Portal Ready',
          supportedActions: Array.isArray(detected.supportedActions) ? detected.supportedActions : [],
          details: typeof detected.details === 'string' ? detected.details : ''
        };
      }
    } catch (err) {
      console.warn(`[UniKit PK] detectPage() failed for ${state.adapter.id}:`, err);
    }
    return { pageType: 'portal', label: 'Portal Ready', supportedActions: [] };
  }

  async function executeFeature(featureName, overrideOptions = {}) {
    if (!state.adapter) {
      return { ok: false, message: 'No adapter is loaded for this university portal.' };
    }

    const latestSettings = await storage.getSettings();
    state.settings = latestSettings;
    const options = { ...latestSettings, ...overrideOptions };

    // Built-in stop control for active survey/sync runs.
    if (featureName === 'stopRun') {
      if (typeof state.adapter.stop === 'function') {
        const res = await state.adapter.stop(buildContext(latestSettings));
        return res || { ok: true, message: 'Stopped active run.' };
      }
      await storage.clearBatchState();
      return { ok: true, message: 'Stopped active run.' };
    }

    if (!state.adapter.features[featureName]) {
      return {
        ok: false,
        message: `"${featureName}" is not supported by the ${state.adapter.id} adapter yet.`
      };
    }

    try {
      const result = await state.adapter.run(featureName, options, buildContext(latestSettings));
      const normalized = {
        ok: Boolean(result && result.ok),
        message: result && typeof result.message === 'string' ? result.message : 'Action completed.',
        stats: result && result.stats ? result.stats : undefined,
        warnings: result && Array.isArray(result.warnings) ? result.warnings : []
      };

      const toastType = !normalized.ok
        ? 'error'
        : normalized.warnings.length > 0
          ? 'warning'
          : 'success';
      ui.toast(normalized.message, toastType);
      return normalized;
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : 'Unexpected adapter error.';
      console.error(`[UniKit PK] Error running "${featureName}":`, err);
      ui.toast(errorMsg, 'error');
      return { ok: false, message: errorMsg };
    }
  }

  async function syncUiWithSettings() {
    if (!state.adapter || !state.entry || !state.settings) return;

    ui.setTheme?.(state.settings.theme || 'dark');
    ui.applyDarkMode(Boolean(state.settings.darkMode));

    if (!state.settings.showFloatingBadge) {
      ui.unmountBadge();
      return;
    }

    const pageInfo = safeDetectPage();
    const savedPos = await storage.getBadgePosition(state.hostname);

    ui.mountBadge({
      university: state.entry,
      pageInfo,
      savedPosition: savedPos,
      onPositionSave: (pos) => {
        storage.saveBadgePosition(state.hostname, pos).catch(() => {});
      },
      onAction: async (featureName) => {
        await executeFeature(featureName);
      }
    });
  }

  function registerMessageListener() {
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (!message || typeof message !== 'object') return false;

      if (message.type === 'UNIKIT_GET_STATUS') {
        initPromise
          .then(async () => {
            const batchState = await storage.getBatchState();
            sendResponse({
              ok: true,
              hostname: state.hostname,
              supported: Boolean(state.adapter && state.entry),
              university: state.entry
                ? {
                    id: state.entry.id,
                    name: state.entry.name,
                    shortName: state.entry.shortName || state.entry.id.toUpperCase(),
                    city: state.entry.city || '',
                    status: state.entry.status || 'community',
                    features: { ...state.adapter.features }
                  }
                : null,
              pageInfo: safeDetectPage(),
              settings: state.settings,
              batchActive: Boolean(batchState && batchState.active)
            });
          })
          .catch((err) => {
            sendResponse({
              ok: false,
              hostname: state.hostname,
              supported: false,
              error: err instanceof Error ? err.message : 'Initialization error.'
            });
          });
        return true;
      }

      if (message.type === 'UNIKIT_RUN_ACTION') {
        initPromise
          .then(() => executeFeature(message.featureName, message.options || {}))
          .then((result) => sendResponse(result))
          .catch((err) => {
            sendResponse({
              ok: false,
              message: err instanceof Error ? err.message : 'Failed to execute action.'
            });
          });
        return true;
      }

      if (message.type === 'UNIKIT_CLEAR_FLAGS') {
        dom.clearReviewFlags(document);
        ui.toast('Cleared UniKit review highlights.', 'info', 2500);
        sendResponse({ ok: true });
        return false;
      }

      return false;
    });
  }

  async function initialize() {
    try {
      const entry = await findUniversityEntry(state.hostname);
      if (!entry) {
        state.initialized = true;
        return;
      }

      const adapterUrl = chrome.runtime.getURL(entry.adapter);
      const moduleNs = await import(adapterUrl);
      const adapter = moduleNs && moduleNs.default ? moduleNs.default : null;

      if (!isValidAdapter(adapter)) {
        console.warn(`[UniKit PK] Adapter "${entry.adapter}" does not match the required interface.`);
        state.initialized = true;
        return;
      }

      state.entry = entry;
      state.adapter = adapter;
      state.settings = await storage.getSettings();
      state.initialized = true;

      await syncUiWithSettings();

      // Optional lifecycle hook for automatic in-page cards, pills, and Batch Mode continuation.
      if (typeof state.adapter.onLoad === 'function') {
        Promise.resolve(state.adapter.onLoad(buildContext(state.settings))).catch((err) => {
          console.warn(`[UniKit PK] onLoad() warning for ${state.adapter.id}:`, err);
        });
      }

      dom.observePortalChanges(() => {
        if (!state.adapter || !state.settings) return;
        const pageInfo = safeDetectPage();
        if (state.settings.showFloatingBadge) {
          ui.updateBadge(pageInfo, state.adapter.features, async (featureName) => {
            await executeFeature(featureName);
          });
        }
        if (typeof state.adapter.onRouteChange === 'function') {
          Promise.resolve(state.adapter.onRouteChange(buildContext(state.settings))).catch(() => {});
        }
      }, 350);

      storage.onSettingsChange((nextSettings) => {
        state.settings = nextSettings;
        syncUiWithSettings().catch(() => {});
        if (typeof state.adapter.onSettingsChange === 'function') {
          Promise.resolve(state.adapter.onSettingsChange(buildContext(nextSettings))).catch(() => {});
        }
      });
    } catch (err) {
      console.error('[UniKit PK] Loader initialization failed:', err);
      state.initialized = true;
    }
  }

  registerMessageListener();
  const initPromise = initialize();
})(globalThis);