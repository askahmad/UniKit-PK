/**
 * @file core/attendance-engine.js
 * @description Exact integer arithmetic "Safe-Bunk" attendance predictor and
 * smart per-subject parser for UniKit PK.
 *
 * ZERO FLOATING-POINT ROUNDING BUGS:
 * Given Present (P), Total (T), and threshold k (e.g., 75):
 * - Safe zone (100 * P >= k * T):
 *     safeSkips = floor((100 * P - k * T) / k)
 * - Danger zone (100 * P < k * T):
 *     mustAttend = ceil((k * T - 100 * P) / (100 - k))
 *
 * Status tiers:
 * - `safe`: >= 2 skips remaining (green)
 * - `edge`: 0–1 skips remaining (amber)
 * - `danger`: strictly below threshold (red)
 *
 * Dual-environment: works in Chrome content scripts (`globalThis.UniKit.attendance`)
 * and directly under Node.js (`module.exports`) for unit testing.
 */

(function initUniKitAttendanceEngine(globalScope) {
  'use strict';

  const THRESHOLD_PRESETS = Object.freeze([70, 75, 80, 85]);
  const NOISE_PATTERN = /\b(sessional|marks?|assignment|quiz(?:zes)?|gpa|cgpa|credit\s*hours?|grade|midterm|final\s*exam|weightage|obtained|percentage\s*of\s*marks)\b/i;

  function toNonNegInt(val) {
    const n = Math.floor(Number(val));
    return Number.isFinite(n) && n > 0 ? n : 0;
  }

  function cleanText(text) {
    return String(text || '').replace(/\s+/g, ' ').trim();
  }

  /**
   * Computes exact integer Safe-Bunk metrics with zero floating-point drift.
   * @param {Object} input
   * @param {number} input.present - Present classes count.
   * @param {number} [input.absent=0] - Absent classes count.
   * @param {number} [input.leave=0] - Approved leave classes count.
   * @param {number} [input.total] - Total conducted classes (defaults to `present + absent + leave`).
   * @param {number} [input.threshold=75] - Minimum required percentage `k` (`1..99`).
   * @param {boolean} [input.leaveAsPresent=false] - Whether Leave counts as Present.
   * @returns {{
   *   present: number,
   *   effectivePresent: number,
   *   absent: number,
   *   leave: number,
   *   total: number,
   *   threshold: number,
   *   percentage: number,
   *   safeSkips: number,
   *   mustAttend: number,
   *   tier: 'safe'|'edge'|'danger',
   *   isSafe: boolean
   * }}
   */
  function calculateSafeBunk(input) {
    const present = toNonNegInt(input && input.present);
    const absent = toNonNegInt(input && input.absent);
    const leave = toNonNegInt(input && input.leave);
    const rawTotal = input && input.total !== undefined ? toNonNegInt(input.total) : present + absent + leave;
    const total = Math.max(rawTotal, present);
    const k = Math.min(99, Math.max(1, Math.round(Number(input && input.threshold) || 75)));
    const leaveAsPresent = Boolean(input && input.leaveAsPresent);

    const effectivePresent = Math.min(total, present + (leaveAsPresent ? leave : 0));

    if (total === 0) {
      return {
        present,
        effectivePresent: 0,
        absent,
        leave,
        total: 0,
        threshold: k,
        percentage: 0,
        safeSkips: 0,
        mustAttend: 0,
        tier: 'edge',
        isSafe: true
      };
    }

    // Display percentage rounded strictly to 1 decimal using integer scaling.
    const percentage = Math.round((effectivePresent * 1000) / total) / 10;
    const lhs = 100 * effectivePresent;
    const rhs = k * total;

    if (lhs >= rhs) {
      const safeSkips = Math.floor((lhs - rhs) / k);
      return {
        present,
        effectivePresent,
        absent,
        leave,
        total,
        threshold: k,
        percentage,
        safeSkips,
        mustAttend: 0,
        tier: safeSkips >= 2 ? 'safe' : 'edge',
        isSafe: true
      };
    }

    // Integer ceiling: ceil(numerator / denominator) = Math.floor((num + den - 1) / den)
    const numerator = rhs - lhs;
    const denominator = 100 - k;
    const mustAttend = Math.floor((numerator + denominator - 1) / denominator);

    return {
      present,
      effectivePresent,
      absent,
      leave,
      total,
      threshold: k,
      percentage,
      safeSkips: 0,
      mustAttend,
      tier: 'danger',
      isSafe: false
    };
  }

  /**
   * Simulates attending `deltaAttend` and skipping `deltaSkip` future classes.
   * @param {{present: number, absent?: number, leave?: number, total: number}} base
   * @param {{deltaAttend?: number, deltaSkip?: number, threshold?: number, leaveAsPresent?: boolean}} sim
   * @returns {{before: ReturnType<typeof calculateSafeBunk>, after: ReturnType<typeof calculateSafeBunk>, deltaPercentage: number}}
   */
  function simulateWhatIf(base, sim = {}) {
    const threshold = Number(sim.threshold) || 75;
    const leaveAsPresent = Boolean(sim.leaveAsPresent);
    const attendMore = toNonNegInt(sim.deltaAttend);
    const skipMore = toNonNegInt(sim.deltaSkip);

    const before = calculateSafeBunk({ ...base, threshold, leaveAsPresent });
    const after = calculateSafeBunk({
      present: before.present + attendMore,
      absent: before.absent + skipMore,
      leave: before.leave,
      total: before.total + attendMore + skipMore,
      threshold,
      leaveAsPresent
    });

    const deltaPercentage = Math.round((after.percentage - before.percentage) * 10) / 10;
    return { before, after, deltaPercentage };
  }

  /**
   * Generates a stable deduplication key preferring an extracted course code
   * (e.g., `CS-301` -> `cs-301`) or a normalized URL path.
   * @param {{code?: string, url?: string, title?: string}} meta
   * @returns {string}
   */
  function normalizeCourseKey(meta) {
    const rawCode = cleanText(meta && meta.code).toUpperCase();
    const codeMatch = rawCode.match(/\b([A-Z]{2,6})[\s-]?(\d{3,4}[A-Z]?)\b/);
    if (codeMatch) {
      return `${codeMatch[1]}-${codeMatch[2]}`.toLowerCase();
    }

    const titleText = cleanText(meta && meta.title).toUpperCase();
    const titleCode = titleText.match(/\b([A-Z]{2,6})[\s-]?(\d{3,4}[A-Z]?)\b/);
    if (titleCode) {
      return `${titleCode[1]}-${titleCode[2]}`.toLowerCase();
    }

    if (meta && meta.url) {
      try {
        const parsed = new URL(meta.url, 'https://my.kfueit.edu.pk');
        const normalizedPath = parsed.pathname.toLowerCase().replace(/\/+$/, '');
        if (normalizedPath && normalizedPath !== '/') {
          return normalizedPath;
        }
      } catch (_err) {
        const fallbackPath = String(meta.url).toLowerCase().split('?')[0].replace(/\/+$/, '');
        if (fallbackPath) return fallbackPath;
      }
    }

    return cleanText(meta && meta.title).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'unknown-course';
  }

  /**
   * Sorts cached subjects worst-first (`danger` -> `edge` -> `safe`, then lowest percentage first).
   * @param {Array<Object>} subjects
   * @param {number} [threshold=75]
   * @param {boolean} [leaveAsPresent=false]
   * @returns {Array<Object>}
   */
  function sortSubjectsWorstFirst(subjects, threshold = 75, leaveAsPresent = false) {
    const tierWeight = { danger: 0, edge: 1, safe: 2 };
    return [...(Array.isArray(subjects) ? subjects : [])]
      .map((subject) => ({
        ...subject,
        metrics: calculateSafeBunk({ ...subject, threshold, leaveAsPresent })
      }))
      .sort((a, b) => {
        const tw = (tierWeight[a.metrics.tier] ?? 9) - (tierWeight[b.metrics.tier] ?? 9);
        if (tw !== 0) return tw;
        return a.metrics.percentage - b.metrics.percentage;
      });
  }

  /**
   * Extracts Priority 1 exact KFUEIT metric card phrasing: `"Present X / Y classes"`.
   * Ignores cards containing academic noise (Sessional/Marks/Assignment/Quiz/GPA/Credit).
   * @param {Document|Element} root
   * @returns {{present: number, absent: number, leave: number, total: number, source: 'metric-card'}|null}
   */
  function parseKfueitMetricCard(root) {
    if (!root || typeof root.querySelectorAll !== 'function') return null;

    const candidates = root.querySelectorAll('.card, .metric-card, .stat-card, [class*="col-"], section, div');
    for (const el of candidates) {
      // Skip large wrapper containers to prevent matching unrelated page copy.
      if (el.children && el.children.length > 8) continue;
      const text = cleanText(el.textContent);
      if (!text || text.length > 180) continue;
      if (NOISE_PATTERN.test(text)) continue;

      const match = text.match(/present\s*[:\-]?\s*(\d+)\s*(?:\/|of)\s*(\d+)\s*(?:class(?:es)?|lecture(?:s)?|sessions?)?/i);
      if (match) {
        const present = toNonNegInt(match[1]);
        const total = toNonNegInt(match[2]);
        if (total > 0 && present <= total) {
          return {
            present,
            absent: Math.max(0, total - present),
            leave: 0,
            total,
            source: 'metric-card'
          };
        }
      }
    }

    return null;
  }

  /**
   * Extracts Priority 2 exact counts by summing a row-by-row Attendance Logs table.
   * Counts rows labeled `Present` (or `P`), `Absent` (or `A`), and `Leave` (or `L`).
   * @param {Document|Element} root
   * @returns {{present: number, absent: number, leave: number, total: number, source: 'logs-table'}|null}
   */
  function parseKfueitAttendanceLogs(root) {
    if (!root || typeof root.querySelectorAll !== 'function') return null;

    const tables = root.querySelectorAll('table');
    for (const table of tables) {
      const headerText = cleanText(table.querySelector('thead')?.textContent || '').toLowerCase();
      if (NOISE_PATTERN.test(headerText) && !headerText.includes('attendance')) continue;

      const rows = table.querySelectorAll('tbody tr, tr');
      let present = 0;
      let absent = 0;
      let leave = 0;

      for (const row of rows) {
        const cells = row.querySelectorAll('td');
        if (!cells.length) continue;

        let rowStatus = null;
        for (const cell of cells) {
          const val = cleanText(cell.textContent).toLowerCase();
          if (/^(present|p)$/.test(val)) {
            rowStatus = 'present';
            break;
          }
          if (/^(absent|a)$/.test(val)) {
            rowStatus = 'absent';
            break;
          }
          if (/^(leave|excused|l)$/.test(val)) {
            rowStatus = 'leave';
            break;
          }
        }

        if (rowStatus === 'present') present += 1;
        else if (rowStatus === 'absent') absent += 1;
        else if (rowStatus === 'leave') leave += 1;
      }

      const total = present + absent + leave;
      if (total > 0) {
        return { present, absent, leave, total, source: 'logs-table' };
      }
    }

    return null;
  }

  /**
   * Priority 3 fallback: parses generic summary text while strictly ignoring
   * Sessional/Marks/Assignment/Quiz/GPA/Credit noise.
   * @param {Document|Element} root
   * @returns {{present: number, absent: number, leave: number, total: number, source: 'generic-summary'}|null}
   */
  function parseGenericAttendanceSummary(root) {
    if (!root || typeof root.querySelectorAll !== 'function') return null;

    const blocks = root.querySelectorAll('.card, .summary, .box, .panel, section, table');
    for (const block of blocks) {
      const text = cleanText(block.textContent);
      if (!text || text.length > 400) continue;
      if (!/attend|present/i.test(text)) continue;
      if (NOISE_PATTERN.test(text)) continue;

      const pMatch = text.match(/present\s*[:\-]?\s*(\d+)/i);
      const aMatch = text.match(/absent\s*[:\-]?\s*(\d+)/i);
      const lMatch = text.match(/leave\s*[:\-]?\s*(\d+)/i);
      const tMatch = text.match(/(?:total|conducted|held|delivered)\s*(?:class(?:es)?|lecture(?:s)?)?\s*[:\-]?\s*(\d+)/i);

      if (pMatch && (tMatch || aMatch)) {
        const present = toNonNegInt(pMatch[1]);
        const absent = aMatch ? toNonNegInt(aMatch[1]) : 0;
        const leave = lMatch ? toNonNegInt(lMatch[1]) : 0;
        const total = tMatch ? toNonNegInt(tMatch[1]) : present + absent + leave;
        if (total > 0 && present <= total) {
          return {
            present,
            absent: absent || Math.max(0, total - present - leave),
            leave,
            total,
            source: 'generic-summary'
          };
        }
      }
    }

    return null;
  }

  /**
   * Runs the strict 1 -> 2 -> 3 priority parser on a course page `Document`.
   * @param {Document|Element} root
   * @returns {{present: number, absent: number, leave: number, total: number, source: string}|null}
   */
  function parseSubjectAttendance(root) {
    return (
      parseKfueitMetricCard(root) ||
      parseKfueitAttendanceLogs(root) ||
      parseGenericAttendanceSummary(root)
    );
  }

  const attendanceApi = Object.freeze({
    THRESHOLD_PRESETS,
    NOISE_PATTERN,
    calculateSafeBunk,
    simulateWhatIf,
    normalizeCourseKey,
    sortSubjectsWorstFirst,
    parseKfueitMetricCard,
    parseKfueitAttendanceLogs,
    parseGenericAttendanceSummary,
    parseSubjectAttendance
  });

  globalScope.UniKit = globalScope.UniKit || {};
  globalScope.UniKit.attendance = attendanceApi;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = attendanceApi;
  }
})(globalThis);