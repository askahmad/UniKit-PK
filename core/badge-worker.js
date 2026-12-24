/**
 * @file core/badge-worker.js
 * @description Lightweight Manifest V3 service worker for UniKit PK.
 * Updates the toolbar action badge based solely on local `chrome.storage.local` state:
 * - Active batch survey run: emerald badge showing progress (e.g., `2/5`).
 * - Cached subjects below attendance threshold: red alert badge (e.g., `2!`).
 * - Otherwise: clean empty badge.
 */

'use strict';

const SETTINGS_KEY = 'unikit_settings';
const CACHE_KEY = 'unikit_attendance_cache';
const BATCH_KEY = 'unikit_batch_state';

/**
 * Counts cached subjects strictly below threshold using exact integer math.
 * @param {Object.<string, {present: number, absent?: number, leave?: number, total: number}>} cache
 * @param {number} threshold
 * @param {boolean} leaveAsPresent
 * @returns {number}
 */
function countAtRiskSubjects(cache, threshold, leaveAsPresent) {
  if (!cache || typeof cache !== 'object') return 0;
  const k = Math.min(99, Math.max(1, Math.round(Number(threshold) || 75)));
  let atRisk = 0;

  for (const subject of Object.values(cache)) {
    if (!subject || typeof subject !== 'object') continue;
    const total = Math.max(0, Math.round(Number(subject.total) || 0));
    if (total <= 0) continue;
    const rawPresent = Math.max(0, Math.round(Number(subject.present) || 0));
    const leave = Math.max(0, Math.round(Number(subject.leave) || 0));
    const effectivePresent = Math.min(total, rawPresent + (leaveAsPresent ? leave : 0));

    if (100 * effectivePresent < k * total) {
      atRisk += 1;
    }
  }

  return atRisk;
}

/**
 * Reads local storage keys and updates the Chrome toolbar badge.
 * @returns {Promise<void>}
 */
async function refreshToolbarBadge() {
  if (typeof chrome === 'undefined' || !chrome.action || !chrome.storage || !chrome.storage.local) {
    return;
  }

  try {
    const data = await chrome.storage.local.get([SETTINGS_KEY, CACHE_KEY, BATCH_KEY]);
    const settings = data[SETTINGS_KEY] || {};
    const cache = data[CACHE_KEY] || {};
    const batch = data[BATCH_KEY] || null;

    if (batch && batch.active && Array.isArray(batch.queue) && batch.queue.length > 0) {
      const current = Math.min(batch.queue.length, (Number(batch.completedCount) || 0) + 1);
      await chrome.action.setBadgeText({ text: `${current}/${batch.queue.length}` });
      await chrome.action.setBadgeBackgroundColor({ color: '#10b981' });
      return;
    }

    const threshold = Number(settings.attendanceThreshold) || 75;
    const leaveAsPresent = Boolean(settings.leaveAsPresent);
    const riskCount = countAtRiskSubjects(cache, threshold, leaveAsPresent);

    if (riskCount > 0) {
      await chrome.action.setBadgeText({ text: `${riskCount}!` });
      await chrome.action.setBadgeBackgroundColor({ color: '#ef4444' });
      return;
    }

    await chrome.action.setBadgeText({ text: '' });
  } catch (_err) {
    // Ignore transient badge errors during service-worker lifecycle transitions.
  }
}

chrome.runtime.onInstalled.addListener(() => {
  refreshToolbarBadge();
});

chrome.runtime.onStartup.addListener(() => {
  refreshToolbarBadge();
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local') return;
  if (changes[SETTINGS_KEY] || changes[CACHE_KEY] || changes[BATCH_KEY]) {
    refreshToolbarBadge();
  }
});