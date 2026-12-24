/**
 * @file core/storage.js
 * @description Promise-based wrapper around `chrome.storage.local` for UniKit PK.
 * Manages user settings, cached attendance subjects, and Batch Survey state.
 * Shared safely between popup and content scripts (isolated world).
 * Zero external requests; 100% local persistence.
 */

(function initUniKitStorage(globalScope) {
  'use strict';

  /**
   * @typedef {'naturalPositive'|'balancedMix'|'stronglyAgree'|'agreeOnly'|'neutral'} RatingProfile
   * @typedef {'smart'|'short'|'custom'|'skip'} CommentMode
   * @typedef {'dark'|'light'} UiTheme
   *
   * @typedef {Object} UniKitSettings
   * @property {UiTheme} theme - Synced Light/Dark theme for popup & injected cards.
   * @property {RatingProfile} ratingProfile - Semantic survey rating profile.
   * @property {number} preferredRating - Fallback numeric rating (1..5) for legacy adapters.
   * @property {CommentMode} commentMode - Comment filling strategy.
   * @property {string} customComment - User text used when `commentMode === 'custom'`.
   * @property {number} submitDelayMs - Delay before submit countdown (1000..4000 ms).
   * @property {boolean} autoSubmitSingle - Optional auto-submit in Single Mode (default `false`).
   * @property {boolean} invertedSafety - Skip and highlight negatively worded survey questions.
   * @property {boolean} darkMode - Apply lightweight dark mode filter on legacy portals.
   * @property {boolean} showFloatingBadge - Show draggable floating badge inside supported portals.
   * @property {number} attendanceThreshold - Minimum attendance threshold (70/75/80/85, default 75).
   * @property {boolean} leaveAsPresent - Count approved Leave classes as Present in Safe-Bunk math.
   * @property {Object.<string, {left: number, top: number}>} badgePositions - Saved badge coords per host.
   *
   * @typedef {Object} CachedSubject
   * @property {string} courseKey - Deduplicated key (course code or stable URL path).
   * @property {string} universityId - Registered university slug (e.g., `kfueit`).
   * @property {string} code - Optional course code (e.g., `CS-301`).
   * @property {string} title - Display course title.
   * @property {string} url - Canonical same-origin course URL.
   * @property {number} present - Attended classes count.
   * @property {number} absent - Absent classes count.
   * @property {number} leave - Leave classes count.
   * @property {number} total - Total classes conducted.
   * @property {string} source - Parser source (`metric-card`, `logs-table`, `generic-summary`).
   * @property {number} updatedAt - Epoch ms timestamp.
   *
   * @typedef {Object} BatchSurveyState
   * @property {boolean} active - Whether Batch Mode is currently running.
   * @property {string} universityId - University ID owning the batch run.
   * @property {string} dashboardUrl - Return URL (`/dashboard/student/surveys/links`).
   * @property {Array<{key: string, title: string, url: string, retries: number}>} queue - Pending surveys.
   * @property {number} currentIndex - Index of the survey currently being processed.
   * @property {number} completedCount - Completed survey count.
   * @property {number} failedCount - Failed/skipped survey count after retries.
   * @property {string[]} skippedKeys - Keys excluded by user "Skip" checkboxes.
   * @property {number} startedAt - Epoch ms when batch started.
   * @property {number} maxRetries - Max retries per survey before skipping (default 2).
   */

  const STORAGE_KEY = 'unikit_settings';
  const CACHE_KEY = 'unikit_attendance_cache';
  const BATCH_KEY = 'unikit_batch_state';

  const VALID_PROFILES = ['naturalPositive', 'balancedMix', 'stronglyAgree', 'agreeOnly', 'neutral'];
  const VALID_COMMENT_MODES = ['smart', 'short', 'custom', 'skip'];

  /** @type {Readonly<UniKitSettings>} */
  const DEFAULT_SETTINGS = Object.freeze({
    theme: 'dark',
    ratingProfile: 'naturalPositive',
    preferredRating: 5,
    commentMode: 'smart',
    customComment: '',
    submitDelayMs: 1800,
    autoSubmitSingle: false,
    invertedSafety: true,
    darkMode: false,
    showFloatingBadge: true,
    attendanceThreshold: 75,
    leaveAsPresent: false,
    badgePositions: {}
  });

  function hasChromeStorage() {
    return typeof chrome !== 'undefined' && Boolean(chrome.storage) && Boolean(chrome.storage.local);
  }

  function clampNumber(value, min, max, fallback) {
    const num = Number(value);
    if (!Number.isFinite(num)) return fallback;
    return Math.min(max, Math.max(min, Math.round(num)));
  }

  /**
   * Normalizes partial or stored settings against `DEFAULT_SETTINGS`.
   * @param {Partial<UniKitSettings>|null|undefined} raw
   * @returns {UniKitSettings}
   */
  function normalizeSettings(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const positions =
      src.badgePositions && typeof src.badgePositions === 'object' && !Array.isArray(src.badgePositions)
        ? { ...src.badgePositions }
        : {};

    const ratingProfile = VALID_PROFILES.includes(src.ratingProfile)
      ? src.ratingProfile
      : DEFAULT_SETTINGS.ratingProfile;

    const commentMode = VALID_COMMENT_MODES.includes(src.commentMode)
      ? src.commentMode
      : DEFAULT_SETTINGS.commentMode;

    return {
      theme: src.theme === 'light' ? 'light' : 'dark',
      ratingProfile,
      preferredRating: clampNumber(src.preferredRating, 1, 5, DEFAULT_SETTINGS.preferredRating),
      commentMode,
      customComment: typeof src.customComment === 'string' ? src.customComment.slice(0, 600) : '',
      submitDelayMs: clampNumber(src.submitDelayMs, 1000, 4000, DEFAULT_SETTINGS.submitDelayMs),
      autoSubmitSingle:
        typeof src.autoSubmitSingle === 'boolean'
          ? src.autoSubmitSingle
          : DEFAULT_SETTINGS.autoSubmitSingle,
      invertedSafety:
        typeof src.invertedSafety === 'boolean' ? src.invertedSafety : DEFAULT_SETTINGS.invertedSafety,
      darkMode: typeof src.darkMode === 'boolean' ? src.darkMode : DEFAULT_SETTINGS.darkMode,
      showFloatingBadge:
        typeof src.showFloatingBadge === 'boolean'
          ? src.showFloatingBadge
          : DEFAULT_SETTINGS.showFloatingBadge,
      attendanceThreshold: clampNumber(
        src.attendanceThreshold,
        50,
        99,
        DEFAULT_SETTINGS.attendanceThreshold
      ),
      leaveAsPresent:
        typeof src.leaveAsPresent === 'boolean' ? src.leaveAsPresent : DEFAULT_SETTINGS.leaveAsPresent,
      badgePositions: positions
    };
  }

  function storageGet(keys) {
    if (!hasChromeStorage()) return Promise.resolve({});
    return new Promise((resolve) => {
      try {
        chrome.storage.local.get(keys, (res) => {
          if (chrome.runtime && chrome.runtime.lastError) {
            resolve({});
            return;
          }
          resolve(res || {});
        });
      } catch (_err) {
        resolve({});
      }
    });
  }

  function storageSet(payload) {
    if (!hasChromeStorage()) return Promise.resolve();
    return new Promise((resolve, reject) => {
      try {
        chrome.storage.local.set(payload, () => {
          if (chrome.runtime && chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
            return;
          }
          resolve();
        });
      } catch (err) {
        reject(err);
      }
    });
  }

  /** @returns {Promise<UniKitSettings>} */
  async function getSettings() {
    const res = await storageGet([STORAGE_KEY]);
    return normalizeSettings(res[STORAGE_KEY]);
  }

  /**
   * @param {Partial<UniKitSettings>} patch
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
    await storageSet({ [STORAGE_KEY]: merged });
    return merged;
  }

  /** @returns {Promise<UniKitSettings>} */
  async function resetSettings() {
    const defaults = normalizeSettings(null);
    await storageSet({ [STORAGE_KEY]: defaults });
    return defaults;
  }

  /**
   * @param {string} hostname
   * @param {{left: number, top: number}} position
   * @returns {Promise<UniKitSettings>}
   */
  async function saveBadgePosition(hostname, position) {
    if (!hostname || !position) return getSettings();
    return updateSettings({
      badgePositions: {
        [hostname]: {
          left: Math.max(8, Math.round(Number(position.left) || 0)),
          top: Math.max(8, Math.round(Number(position.top) || 0))
        }
      }
    });
  }

  /**
   * @param {string} hostname
   * @returns {Promise<{left: number, top: number}|null>}
   */
  async function getBadgePosition(hostname) {
    const settings = await getSettings();
    const pos = settings.badgePositions[hostname];
    if (pos && Number.isFinite(pos.left) && Number.isFinite(pos.top)) return pos;
    return null;
  }

  /**
   * Reads the local attendance cache map keyed by `courseKey`.
   * @returns {Promise<Object.<string, CachedSubject>>}
   */
  async function getAttendanceCache() {
    const res = await storageGet([CACHE_KEY]);
    const cache = res[CACHE_KEY];
    return cache && typeof cache === 'object' && !Array.isArray(cache) ? cache : {};
  }

  /**
   * Inserts or updates one cached subject record.
   * @param {CachedSubject} subject
   * @returns {Promise<Object.<string, CachedSubject>>}
   */
  async function upsertAttendanceSubject(subject) {
    if (!subject || !subject.courseKey) return getAttendanceCache();
    const cache = await getAttendanceCache();
    cache[subject.courseKey] = {
      ...subject,
      present: Math.max(0, Math.round(Number(subject.present) || 0)),
      absent: Math.max(0, Math.round(Number(subject.absent) || 0)),
      leave: Math.max(0, Math.round(Number(subject.leave) || 0)),
      total: Math.max(0, Math.round(Number(subject.total) || 0)),
      updatedAt: Date.now()
    };
    await storageSet({ [CACHE_KEY]: cache });
    return cache;
  }

  /**
   * Replaces or merges multiple cached subjects in one write.
   * @param {CachedSubject[]} subjects
   * @returns {Promise<Object.<string, CachedSubject>>}
   */
  async function upsertAttendanceBatch(subjects) {
    const cache = await getAttendanceCache();
    const now = Date.now();
    for (const subject of Array.isArray(subjects) ? subjects : []) {
      if (!subject || !subject.courseKey) continue;
      cache[subject.courseKey] = {
        ...subject,
        present: Math.max(0, Math.round(Number(subject.present) || 0)),
        absent: Math.max(0, Math.round(Number(subject.absent) || 0)),
        leave: Math.max(0, Math.round(Number(subject.leave) || 0)),
        total: Math.max(0, Math.round(Number(subject.total) || 0)),
        updatedAt: now
      };
    }
    await storageSet({ [CACHE_KEY]: cache });
    return cache;
  }

  /**
   * Clears all cached attendance records (optionally scoped to one `universityId`).
   * @param {string} [universityId]
   * @returns {Promise<Object.<string, CachedSubject>>}
   */
  async function clearAttendanceCache(universityId) {
    if (!universityId) {
      await storageSet({ [CACHE_KEY]: {} });
      return {};
    }
    const cache = await getAttendanceCache();
    /** @type {Object.<string, CachedSubject>} */
    const next = {};
    for (const [key, item] of Object.entries(cache)) {
      if (item && item.universityId !== universityId) {
        next[key] = item;
      }
    }
    await storageSet({ [CACHE_KEY]: next });
    return next;
  }

  /** @returns {Promise<BatchSurveyState|null>} */
  async function getBatchState() {
    const res = await storageGet([BATCH_KEY]);
    const val = res[BATCH_KEY];
    return val && typeof val === 'object' ? val : null;
  }

  /**
   * @param {BatchSurveyState|null} nextState
   * @returns {Promise<void>}
   */
  async function setBatchState(nextState) {
    await storageSet({ [BATCH_KEY]: nextState || null });
  }

  /** @returns {Promise<void>} */
  async function clearBatchState() {
    await storageSet({ [BATCH_KEY]: null });
  }

  function makeStorageWatcher(key, transform) {
    return function subscribe(callback) {
      if (!hasChromeStorage() || !chrome.storage.onChanged || typeof callback !== 'function') {
        return () => {};
      }
      const listener = (changes, areaName) => {
        if (areaName !== 'local' || !changes[key]) return;
        callback(transform(changes[key].newValue));
      };
      chrome.storage.onChanged.addListener(listener);
      return () => chrome.storage.onChanged.removeListener(listener);
    };
  }

  const onSettingsChange = makeStorageWatcher(STORAGE_KEY, normalizeSettings);
  const onCacheChange = makeStorageWatcher(CACHE_KEY, (v) =>
    v && typeof v === 'object' && !Array.isArray(v) ? v : {}
  );
  const onBatchChange = makeStorageWatcher(BATCH_KEY, (v) => (v && typeof v === 'object' ? v : null));

  const storageApi = Object.freeze({
    STORAGE_KEY,
    CACHE_KEY,
    BATCH_KEY,
    DEFAULT_SETTINGS,
    normalizeSettings,
    getSettings,
    updateSettings,
    resetSettings,
    saveBadgePosition,
    getBadgePosition,
    getAttendanceCache,
    upsertAttendanceSubject,
    upsertAttendanceBatch,
    clearAttendanceCache,
    getBatchState,
    setBatchState,
    clearBatchState,
    onSettingsChange,
    onCacheChange,
    onBatchChange
  });

  globalScope.UniKit = globalScope.UniKit || {};
  globalScope.UniKit.storage = storageApi;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = storageApi;
  }
})(globalThis);