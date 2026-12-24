/**
 * @file core/storage.js
 * @description Promise-based wrapper around `chrome.storage.local` for UniKit PK.
 * Shared safely between the extension popup and content scripts (isolated world).
 * Zero external requests; 100% local persistence.
 */

(function initUniKitStorage(globalScope) {
  'use strict';

  /**
   * Default user preferences stored in `chrome.storage.local`.
   * @typedef {Object} UniKitSettings
   * @property {number} preferredRating - Survey rating from 1 (lowest) to 5 (highest).
   * @property {boolean} invertedSafety - Skip and highlight negatively worded survey items.
   * @property {boolean} autoSubmit - Reserved safety flag; kept `false` by default for manual review.
   * @property {boolean} darkMode - Apply lightweight high-contrast dark theme overlay on supported portals.
   * @property {boolean} showFloatingBadge - Display the draggable floating badge inside supported portals.
   * @property {number} attendanceThreshold - Minimum required attendance percentage (HEC standard is 75).
   * @property {string} customComment - Optional feedback comment; left empty by default.
   * @property {Object.<string, {left: number, top: number}>} badgePositions - Saved badge coordinates keyed by hostname.
   */

  /** @type {Readonly<UniKitSettings>} */
  const DEFAULT_SETTINGS = Object.freeze({
    preferredRating: 5,
    invertedSafety: true,
    autoSubmit: false,
    darkMode: false,
    showFloatingBadge: true,
    attendanceThreshold: 75,
    customComment: '',
    badgePositions: {}
  });

  const STORAGE_KEY = 'unikit_settings';

  /**
   * Safely checks whether the `chrome.storage.local` API is available.
   * @returns {boolean}
   */
  function hasChromeStorage() {
    return (
      typeof chrome !== 'undefined' &&
      Boolean(chrome.storage) &&
      Boolean(chrome.storage.local)
    );
  }

  /**
   * Clamps a numeric setting within inclusive bounds.
   * @param {unknown} value - Raw input value.
   * @param {number} min - Minimum allowed number.
   * @param {number} max - Maximum allowed number.
   * @param {number} fallback - Fallback value if invalid.
   * @returns {number}
   */
  function clampNumber(value, min, max, fallback) {
    const num = Number(value);
    if (!Number.isFinite(num)) return fallback;
    return Math.min(max, Math.max(min, Math.round(num)));
  }

  /**
   * Normalizes and merges partial settings with `DEFAULT_SETTINGS`.
   * @param {Partial<UniKitSettings>|null|undefined} raw - Stored or partial settings object.
   * @returns {UniKitSettings}
   */
  function normalizeSettings(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const positions =
      src.badgePositions && typeof src.badgePositions === 'object' && !Array.isArray(src.badgePositions)
        ? { ...src.badgePositions }
        : {};

    return {
      preferredRating: clampNumber(src.preferredRating, 1, 5, DEFAULT_SETTINGS.preferredRating),
      invertedSafety:
        typeof src.invertedSafety === 'boolean' ? src.invertedSafety : DEFAULT_SETTINGS.invertedSafety,
      autoSubmit:
        typeof src.autoSubmit === 'boolean' ? src.autoSubmit : DEFAULT_SETTINGS.autoSubmit,
      darkMode:
        typeof src.darkMode === 'boolean' ? src.darkMode : DEFAULT_SETTINGS.darkMode,
      showFloatingBadge:
        typeof src.showFloatingBadge === 'boolean'
          ? src.showFloatingBadge
          : DEFAULT_SETTINGS.showFloatingBadge,
      attendanceThreshold: clampNumber(
        src.attendanceThreshold,
        50,
        100,
        DEFAULT_SETTINGS.attendanceThreshold
      ),
      customComment: typeof src.customComment === 'string' ? src.customComment.slice(0, 500) : '',
      badgePositions: positions
    };
  }

  /**
   * Reads the complete UniKit PK settings object from `chrome.storage.local`.
   * @returns {Promise<UniKitSettings>}
   */
  async function getSettings() {
    if (!hasChromeStorage()) {
      return normalizeSettings(null);
    }

    return new Promise((resolve) => {
      try {
        chrome.storage.local.get([STORAGE_KEY], (result) => {
          if (chrome.runtime && chrome.runtime.lastError) {
            resolve(normalizeSettings(null));
            return;
          }
          resolve(normalizeSettings(result ? result[STORAGE_KEY] : null));
        });
      } catch (_err) {
        resolve(normalizeSettings(null));
      }
    });
  }

  /**
   * Updates one or more setting keys in `chrome.storage.local` and returns the merged object.
   * @param {Partial<UniKitSettings>} patch - Partial settings to merge and save.
   * @returns {Promise<UniKitSettings>}
   */
  async function updateSettings(patch) {
    const current = await getSettings();
    const merged = normalizeSettings({
      ...current,
      ...(patch && typeof patch === 'object' ? patch : {}),
      badgePositions: {
        ...current.badgePositions,
        ...(patch && patch.badgePositions && typeof patch.badgePositions === 'object'
          ? patch.badgePositions
          : {})
      }
    });

    if (!hasChromeStorage()) {
      return merged;
    }

    return new Promise((resolve, reject) => {
      try {
        chrome.storage.local.set({ [STORAGE_KEY]: merged }, () => {
          if (chrome.runtime && chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
            return;
          }
          resolve(merged);
        });
      } catch (err) {
        reject(err);
      }
    });
  }

  /**
   * Resets all user settings back to `DEFAULT_SETTINGS`.
   * @returns {Promise<UniKitSettings>}
   */
  async function resetSettings() {
    const defaults = normalizeSettings(null);
    if (!hasChromeStorage()) {
      return defaults;
    }

    return new Promise((resolve, reject) => {
      try {
        chrome.storage.local.set({ [STORAGE_KEY]: defaults }, () => {
          if (chrome.runtime && chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
            return;
          }
          resolve(defaults);
        });
      } catch (err) {
        reject(err);
      }
    });
  }

  /**
   * Saves the dragged coordinates for the floating badge scoped to a specific hostname.
   * @param {string} hostname - Current portal hostname (e.g., `lms.kfueit.edu.pk`).
   * @param {{left: number, top: number}} position - Viewport pixel coordinates.
   * @returns {Promise<UniKitSettings>}
   */
  async function saveBadgePosition(hostname, position) {
    if (!hostname || !position) {
      return getSettings();
    }
    const left = Math.max(8, Math.round(Number(position.left) || 0));
    const top = Math.max(8, Math.round(Number(position.top) || 0));
    return updateSettings({
      badgePositions: {
        [hostname]: { left, top }
      }
    });
  }

  /**
   * Retrieves the saved badge coordinates for a hostname, or `null` if not set.
   * @param {string} hostname - Current portal hostname.
   * @returns {Promise<{left: number, top: number}|null>}
   */
  async function getBadgePosition(hostname) {
    const settings = await getSettings();
    const pos = settings.badgePositions[hostname];
    if (
      pos &&
      typeof pos.left === 'number' &&
      typeof pos.top === 'number' &&
      Number.isFinite(pos.left) &&
      Number.isFinite(pos.top)
    ) {
      return pos;
    }
    return null;
  }

  /**
   * Subscribes to live changes in UniKit PK settings across popup and tabs.
   * @param {(settings: UniKitSettings) => void} callback - Invoked with the updated normalized settings.
   * @returns {() => void} Unsubscribe function.
   */
  function onSettingsChange(callback) {
    if (!hasChromeStorage() || !chrome.storage.onChanged || typeof callback !== 'function') {
      return () => {};
    }

    /**
     * @param {Object.<string, chrome.storage.StorageChange>} changes
     * @param {string} areaName
     */
    const listener = (changes, areaName) => {
      if (areaName !== 'local' || !changes[STORAGE_KEY]) return;
      callback(normalizeSettings(changes[STORAGE_KEY].newValue));
    };

    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
  }

  const storageApi = Object.freeze({
    STORAGE_KEY,
    DEFAULT_SETTINGS,
    getSettings,
    updateSettings,
    resetSettings,
    saveBadgePosition,
    getBadgePosition,
    onSettingsChange
  });

  globalScope.UniKit = globalScope.UniKit || {};
  globalScope.UniKit.storage = storageApi;
})(globalThis);