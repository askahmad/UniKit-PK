/**
 * @file adapters/kfueit.js
 * @description Starter adapter for Khwaja Fareed University of Engineering & IT
 * (KFUEIT — Rahim Yar Khan, `*.kfueit.edu.pk`).
 * Supports:
 * - `autoSurvey`: Safe Likert-scale survey auto-completion with inverted-question
 *   detection and manual-submit safeguard.
 * - `attendanceCalculator`: Parses course attendance tables and displays HEC
 *   75% threshold guidance (safe-to-miss vs. must-attend classes).
 * - `cleanExport`: Removes portal chrome for clean print/PDF saving.
 *
 * MIGRATION TIP: Update `KFUEIT_SELECTORS` below with your exact portal DOM
 * selectors inspected from the live KFUEIT CMS/LMS.
 */

const KFUEIT_SELECTORS = {
  // --- Survey / Teacher & Course Evaluation (QEC) ---
  surveyForm: 'form[action*="survey" i], form[action*="eval" i], form[id*="survey" i], .evaluation-form',
  questionRows: 'tr[class*="question" i], .survey-question, .eval-row, table tbody tr',
  questionText: '.question-text, .q-text, td:first-child, th:first-child, label',
  radioInputs: 'input[type="radio"]',
  selectInputs: 'select',
  commentFields: 'textarea',
  // Set `true` if KFUEIT renders "Strongly Agree" on the LEFT side of each row.
  leftIsHighest: false,

  // --- Attendance Summary ---
  attendanceTables: 'table[id*="attendance" i], table[class*="attendance" i], table',
  attendanceRows: 'tbody tr',
  // Adjust column indexes (0-based) if your attendance table order differs.
  attendanceCols: {
    course: 0,
    attended: 1,
    total: 2
  },

  // --- Clean Print / PDF ---
  hideOnPrint: [
    '.main-sidebar',
    '.sidebar-menu',
    '.main-header',
    '.navbar',
    '.breadcrumb',
    '.btn-group',
    '.dataTables_filter',
    '.dataTables_paginate'
  ]
};

/**
 * Picks the radio input matching the user's preferred rating (1–5).
 * @param {HTMLInputElement[]} radios - Radio buttons in a single question group.
 * @param {number} rating - Target rating (1..5).
 * @param {Object} dom - UniKit DOM helper API.
 * @returns {HTMLInputElement|null}
 */
function resolveTargetRadio(radios, rating, dom) {
  if (!radios.length) return null;

  const labelPattern = dom.getRatingLabelPattern(rating);
  const byMeta = radios.find((radio) => {
    if (String(radio.value).trim() === String(rating)) return true;
    const explicitLabel =
      (radio.id && document.querySelector(`label[for="${CSS.escape(radio.id)}"]`)) ||
      radio.closest('label') ||
      radio.parentElement;
    if (!explicitLabel) return false;
    return labelPattern.test(dom.normalizeText(explicitLabel.textContent));
  });
  if (byMeta) return byMeta;

  const clamped = Math.min(5, Math.max(1, Math.round(Number(rating) || 5)));
  const ratio = (clamped - 1) / 4;
  const idx = KFUEIT_SELECTORS.leftIsHighest
    ? Math.round((1 - ratio) * (radios.length - 1))
    : Math.round(ratio * (radios.length - 1));

  return radios[idx] || null;
}

/**
 * Collects unique radio-button question groups from the page.
 * Prefers configured `questionRows`, falling back to grouping by `input[name]`.
 * @param {Object} dom - UniKit DOM helper API.
 * @returns {Array<{container: HTMLElement, text: string, radios: HTMLInputElement[], select: HTMLSelectElement|null}>}
 */
function collectSurveyItems(dom) {
  /** @type {Array<{container: HTMLElement, text: string, radios: HTMLInputElement[], select: HTMLSelectElement|null}>} */
  const items = [];
  const seenNames = new Set();

  const rows = Array.from(document.querySelectorAll(KFUEIT_SELECTORS.questionRows));
  for (const row of rows) {
    if (!(row instanceof HTMLElement)) continue;
    const radios = Array.from(row.querySelectorAll(KFUEIT_SELECTORS.radioInputs)).filter(
      (el) => el instanceof HTMLInputElement && !el.disabled
    );
    const select = row.querySelector(KFUEIT_SELECTORS.selectInputs);
    if (radios.length < 2 && !(select instanceof HTMLSelectElement)) continue;

    // Avoid duplicating nested table rows containing multiple radio groups.
    const uniqueNames = [...new Set(radios.map((r) => r.name).filter(Boolean))];
    if (uniqueNames.length > 1) continue;
    if (uniqueNames.length === 1) {
      if (seenNames.has(uniqueNames[0])) continue;
      seenNames.add(uniqueNames[0]);
    }

    const textNode = row.querySelector(KFUEIT_SELECTORS.questionText);
    const text = dom.normalizeText(textNode ? textNode.textContent : row.textContent);
    if (!text) continue;

    items.push({
      container: row,
      text,
      radios,
      select: select instanceof HTMLSelectElement ? select : null
    });
  }

  // Fallback: group remaining named radio inputs when portal uses non-table markup.
  const allRadios = Array.from(document.querySelectorAll(KFUEIT_SELECTORS.radioInputs)).filter(
    (el) => el instanceof HTMLInputElement && !el.disabled && el.name
  );
  /** @type {Map<string, HTMLInputElement[]>} */
  const grouped = new Map();
  for (const radio of allRadios) {
    if (seenNames.has(radio.name)) continue;
    if (!grouped.has(radio.name)) grouped.set(radio.name, []);
    grouped.get(radio.name).push(radio);
  }

  for (const [, radios] of grouped.entries()) {
    if (radios.length < 2) continue;
    const container = radios[0].closest('tr, fieldset, .form-group, .question-block, div') || radios[0].parentElement;
    if (!(container instanceof HTMLElement)) continue;
    const text = dom.normalizeText(container.textContent);
    items.push({ container, text, radios, select: null });
  }

  return items;
}

/**
 * Parses course attendance rows from the first matching KFUEIT attendance table.
 * @param {Object} dom - UniKit DOM helper API.
 * @param {number} threshold - Minimum required attendance percentage (default 75).
 * @returns {Array<{course: string, attended: number, total: number, percentage: number, status: 'safe'|'borderline'|'short', canMiss: number, mustAttend: number}>}
 */
function parseAttendanceTable(dom, threshold) {
  const tables = Array.from(document.querySelectorAll(KFUEIT_SELECTORS.attendanceTables));

  for (const table of tables) {
    const headerText = dom.normalizeText(table.querySelector('thead, tr')?.textContent || '').toLowerCase();
    const looksLikeAttendance =
      table.matches('table[id*="attendance" i], table[class*="attendance" i]') ||
      (headerText.includes('course') && (headerText.includes('attend') || headerText.includes('present')));

    if (!looksLikeAttendance) continue;

    // Infer column indexes dynamically from header labels when present.
    const headers = Array.from(table.querySelectorAll('thead th, thead td, tr:first-child th')).map((h) =>
      dom.normalizeText(h.textContent).toLowerCase()
    );
    let courseIdx = KFUEIT_SELECTORS.attendanceCols.course;
    let attendedIdx = KFUEIT_SELECTORS.attendanceCols.attended;
    let totalIdx = KFUEIT_SELECTORS.attendanceCols.total;

    if (headers.length >= 3) {
      const foundCourse = headers.findIndex((h) => /course|subject|title/.test(h));
      const foundAttended = headers.findIndex((h) => /present|attended/.test(h));
      const foundTotal = headers.findIndex((h) => /total|conducted|held|delivered/.test(h));
      if (foundCourse >= 0) courseIdx = foundCourse;
      if (foundAttended >= 0) attendedIdx = foundAttended;
      if (foundTotal >= 0) totalIdx = foundTotal;
    }

    const rows = Array.from(table.querySelectorAll(KFUEIT_SELECTORS.attendanceRows));
    const parsed = [];

    for (const row of rows) {
      const cells = Array.from(row.querySelectorAll('td'));
      if (cells.length < 2) continue;

      const course = dom.normalizeText(cells[courseIdx]?.textContent || cells[0]?.textContent);
      const attendedNums = dom.extractNumbers(cells[attendedIdx]?.textContent);
      const totalNums = dom.extractNumbers(cells[totalIdx]?.textContent);

      if (!course || !attendedNums.length) continue;

      let attended = attendedNums[0];
      let total = totalNums.length ? totalNums[0] : 0;

      // Handle combined cells such as "22 / 28".
      if (total === 0 && attendedNums.length >= 2) {
        attended = attendedNums[0];
        total = attendedNums[1];
      }

      if (total <= 0 || attended > total) continue;

      const metrics = dom.calculateAttendance(attended, total, threshold);
      parsed.push({ course, attended, total, ...metrics });
    }

    if (parsed.length > 0) return parsed;
  }

  return [];
}

/**
 * Standardized KFUEIT adapter object.
 */
const kfueitAdapter = {
  id: 'kfueit',
  name: 'Khwaja Fareed University of Engineering & Information Technology',
  domains: ['kfueit.edu.pk'],
  features: {
    autoSurvey: true,
    attendanceCalculator: true,
    cleanExport: true
  },

  /**
   * Detects the active KFUEIT portal view.
   * @returns {{pageType: 'survey'|'attendance'|'transcript'|'portal'|'unknown', label: string, supportedActions: string[], details?: string}}
   */
  detectPage() {
    const urlText = `${location.pathname} ${location.search} ${location.hash}`.toLowerCase();

    if (
      /survey|evaluation|qec|feedback/.test(urlText) ||
      Boolean(document.querySelector(KFUEIT_SELECTORS.surveyForm))
    ) {
      return {
        pageType: 'survey',
        label: 'Survey / QEC',
        supportedActions: ['autoSurvey', 'cleanExport']
      };
    }

    if (/attendance|present|lecture/.test(urlText)) {
      return {
        pageType: 'attendance',
        label: 'Attendance',
        supportedActions: ['attendanceCalculator', 'cleanExport']
      };
    }

    if (/transcript|result|gpa|grade/.test(urlText)) {
      return {
        pageType: 'transcript',
        label: 'Results / Transcript',
        supportedActions: ['cleanExport']
      };
    }

    return {
      pageType: 'portal',
      label: 'KFUEIT Portal',
      supportedActions: ['autoSurvey', 'attendanceCalculator', 'cleanExport']
    };
  },

  /**
   * Executes a UniKit PK feature on the KFUEIT portal.
   * @param {'autoSurvey'|'attendanceCalculator'|'cleanExport'} featureName
   * @param {Object} options
   * @param {{dom: Object, storage: Object, ui: Object, settings: Object}} context
   * @returns {Promise<{ok: boolean, message: string, stats?: Object, warnings?: string[]}>}
   */
  async run(featureName, options, context) {
    const { dom, ui } = context;

    if (featureName === 'cleanExport') {
      dom.cleanPrint(KFUEIT_SELECTORS.hideOnPrint);
      return {
        ok: true,
        message: 'Prepared KFUEIT clean print/PDF view.'
      };
    }

    if (featureName === 'attendanceCalculator') {
      const threshold = Number(options.attendanceThreshold) || 75;
      const rows = parseAttendanceTable(dom, threshold);
      if (!rows.length) {
        return {
          ok: false,
          message: 'No attendance table detected here. Open your attendance page or update KFUEIT_SELECTORS.'
        };
      }

      ui.showAttendanceModal(rows, 'KFUEIT Attendance Summary', threshold);
      const shortCount = rows.filter((r) => r.status === 'short').length;
      return {
        ok: true,
        message: `Analyzed ${rows.length} course(s) against ${threshold}% threshold.`,
        stats: { courses: rows.length, shortCount },
        warnings: shortCount > 0 ? [`${shortCount} course(s) are below ${threshold}%.`] : []
      };
    }

    if (featureName === 'autoSurvey') {
      dom.clearReviewFlags(document);
      const items = collectSurveyItems(dom);
      if (!items.length) {
        return {
          ok: false,
          message: 'No survey questions found on this page. Open a KFUEIT survey or update KFUEIT_SELECTORS.'
        };
      }

      let filled = 0;
      let flaggedInverted = 0;
      let skipped = 0;
      /** @type {string[]} */
      const warnings = [];

      for (const item of items) {
        if (options.invertedSafety) {
          const check = dom.isInvertedQuestion(item.text);
          if (check.inverted) {
            dom.flagForReview(item.container, check.reason || 'Possible inverted question');
            flaggedInverted += 1;
            continue;
          }
        }

        if (item.radios.length > 0) {
          const radio = resolveTargetRadio(item.radios, options.preferredRating, dom);
          if (radio && dom.setChecked(radio, true)) {
            filled += 1;
            await dom.randomDelay(45, 125);
          } else {
            skipped += 1;
          }
        } else if (item.select) {
          const ok = dom.selectOption(item.select, dom.getRatingLabelPattern(options.preferredRating));
          if (ok) {
            filled += 1;
            await dom.randomDelay(45, 125);
          } else {
            skipped += 1;
          }
        } else {
          skipped += 1;
        }
      }

      // Optionally fill empty comment textareas only if user typed custom text.
      if (options.customComment && options.customComment.trim()) {
        const areas = document.querySelectorAll(KFUEIT_SELECTORS.commentFields);
        for (const area of areas) {
          if (area instanceof HTMLTextAreaElement && !area.value.trim()) {
            dom.setNativeValue(area, options.customComment.trim());
          }
        }
      }

      if (flaggedInverted > 0) {
        warnings.push(`${flaggedInverted} question(s) skipped and highlighted amber for manual review.`);
      }

      // SAFETY: Never auto-click final Submit buttons by default.
      return {
        ok: filled > 0 || flaggedInverted > 0,
        message: `KFUEIT: filled ${filled} item(s)${flaggedInverted ? `, flagged ${flaggedInverted} inverted` : ''}. Please review & submit manually.`,
        stats: { total: items.length, filled, flaggedInverted, skipped },
        warnings
      };
    }

    return {
      ok: false,
      message: `Unsupported KFUEIT feature: ${featureName}`
    };
  }
};

export default kfueitAdapter;