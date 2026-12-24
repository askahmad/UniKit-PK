/**
 * @file core/loader.js
 * @description Content script bootstrapper for UniKit PK.
 * Detects the current `.edu.pk` hostname, resolves the matching adapter from
 * `registry.json` using strict subdomain validation, dynamically imports the
 * adapter ES module inside the isolated world, wires popup messaging, and
 * mounts the optional floating badge.
 */

(function initUniKitLoader(globalScope) {
  'use strict';

  // Guard against duplicate execution if programmatically re-injected by popup fallback.
  if (globalScope.__UNIKIT_LOADER_INITIALIZED__) {
    return;
  }
  globalScope.__UNIKIT_LOADER_INITIALIZED__ = true;

  const { storage, dom, ui } = globalScope.UniKit || {};
  if (!storage || !dom || !ui) {
    console.warn('[UniKit PK] Core utilities failed to initialize.');
    return;
  }

  /**
   * Runtime state held inside the isolated content-script world.
   * @type {{
   *   initialized: boolean,
   *   hostname: string,
   *   entry: Object|null,
   *   adapter: Object|null,
   *   settings: Object|null
   * }}
   */
  const state = {
    initialized: false,
    hostname: location.hostname.toLowerCase(),
    entry: null,
    adapter: null,
    settings: null
  };

  /**
   * Strictly checks whether a hostname equals or is a subdomain of `domain`.
   * Prevents spoofing like `evil-kfueit.edu.pk` matching `kfueit.edu.pk`.
   * @param {string} hostname - Current `location.hostname` (lowercased).
   * @param {string} domain - Registered university domain (lowercased).
   * @returns {boolean}
   */
  function matchesDomain(hostname, domain) {
    const cleanHost = String(hostname || '').toLowerCase().replace(/\.$/, '');
    const cleanDomain = String(domain || '').toLowerCase().replace(/\.$/, '');
    if (!cleanHost || !cleanDomain) return false;
    return cleanHost === cleanDomain || cleanHost.endsWith(`.${cleanDomain}`);
  }

  /**
   * Loads `registry.json` from the extension package and returns the matching entry.
   * @param {string} hostname - Current portal hostname.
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
        (uni) =>
          Array.isArray(uni.domains) &&
          uni.domains.some((domain) => matchesDomain(hostname, domain))
      ) || null
    );
  }

  /**
   * Validates that an adapter module implements the required UniKit PK interface.
   * @param {unknown} candidate - Imported default export.
   * @returns {boolean}
   */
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

  /**
   * Runs `adapter.detectPage()` safely, catching unexpected DOM exceptions.
   * @returns {{pageType: string, label: string, supportedActions: string[], details?: string}}
   */
  function safeDetectPage() {
    if (!state.adapter) {
      return {
        pageType: 'unknown',
        label: 'Unsupported Portal',
        supportedActions: []
      };
    }

    try {
      const detected = state.adapter.detectPage();
      if (detected && typeof detected === 'object') {
        return {
          pageType: detected.pageType || 'portal',
          label: detected.label || 'Portal Ready',
          supportedActions: Array.isArray(detected.supportedActions)
            ? detected.supportedActions
            : [],
          details: typeof detected.details === 'string' ? detected.details : ''
        };
      }
    } catch (err) {
      console.warn(`[UniKit PK] detectPage() failed for ${state.adapter.id}:`, err);
    }

    return {
      pageType: 'portal',
      label: 'Portal Ready',
      supportedActions: []
    };
  }

  /**
   * Executes a feature on the loaded adapter using the latest local settings.
   * @param {string} featureName - Feature identifier (`autoSurvey`, `attendanceCalculator`, `cleanExport`).
   * @param {Object} [overrideOptions={}] - Optional per-run overrides from popup.
   * @returns {Promise<{ok: boolean, message: string, stats?: Object, warnings?: string[]}>}
   */
  async function executeFeature(featureName, overrideOptions = {}) {
    if (!state.adapter) {
      return { ok: false, message: 'No adapter is loaded for this university portal.' };
    }

    if (!state.adapter.features[featureName]) {
      return {
        ok: false,
        message: `"${featureName}" is not supported by the ${state.adapter.id} adapter yet.`
      };
    }

    const latestSettings = await storage.getSettings();
    state.settings = latestSettings;
    const options = { ...latestSettings, ...overrideOptions };
    const context = { dom, storage, ui, settings: latestSettings };

    try {
      const result = await state.adapter.run(featureName, options, context);
      const normalized = {
        ok: Boolean(result && result.ok),
        message:
          result && typeof result.message === 'string'
            ? result.message
            : 'Action completed.',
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

  /**
   * Synchronizes the floating portal badge and dark mode overlay with current settings.
   */
  async function syncUiWithSettings() {
    if (!state.adapter || !state.entry || !state.settings) return;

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

  /**
   * Registers message listeners used by `popup/popup.js`.
   */
  function registerMessageListener() {
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (!message || typeof message !== 'object') return false;

      if (message.type === 'UNIKIT_GET_STATUS') {
        initPromise
          .then(() => {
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
              settings: state.settings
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

  /**
   * Main initialization routine.
   * @returns {Promise<void>}
   */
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

      dom.observePortalChanges(() => {
        if (!state.adapter || !state.settings || !state.settings.showFloatingBadge) return;
        const pageInfo = safeDetectPage();
        ui.updateBadge(pageInfo, state.adapter.features, async (featureName) => {
          await executeFeature(featureName);
        });
      });

      storage.onSettingsChange((nextSettings) => {
        state.settings = nextSettings;
        syncUiWithSettings().catch(() => {});
      });
    } catch (err) {
      console.error('[UniKit PK] Loader initialization failed:', err);
      state.initialized = true;
    }
  }

  registerMessageListener();
  const initPromise = initialize();
})(globalThis);