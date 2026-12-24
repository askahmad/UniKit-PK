/**
 * @file adapters/template-adapter.js
 * @description Well-commented boilerplate adapter for UniKit PK contributors.
 * Copy this file to `adapters/<uni-id>.js`, fill in `SELECTORS` and metadata,
 * register it inside `registry.json`, and open a Pull Request!
 *
 * SAFETY RULES (Required for PR approval):
 * 1. Zero external network requests (no fetch/XHR to third-party APIs).
 * 2. Zero credential/password reading or storage.
 * 3. Never auto-click final Submit buttons by default.
 * 4. Always run `dom.isInvertedQuestion(questionText)` when `options.invertedSafety` is true.
 *
 * @typedef {Object} AdapterContext
 * @property {typeof globalThis.UniKit.dom} dom - Safe DOM helpers and event dispatchers.
 * @property {typeof globalThis.UniKit.storage} storage - Local chrome.storage wrapper.
 * @property {typeof globalThis.UniKit.ui} ui - Shadow-DOM toast, badge, and modal API.
 * @property {Object} settings - Snapshot of current user settings.
 */

/**
 * Customize these CSS selectors and URL patterns after inspecting your portal
 * in Chrome DevTools (`Right-click -> Inspect`).
 */
const SELECTORS = {
  // Survey / Evaluation page selectors
  surveyContainer: 'form[action*="survey"], form[action*="eval"], .survey-form',
  questionRows: 'tr[data-question], .question-row, .survey-question',
  questionText: '.question-text, td:first-child, label.question-label',
  radioInputs: 'input[type="radio"]',
  selectInputs: 'select',
  commentFields: 'textarea',

  // Attendance page selectors (optional)
  attendanceTable: 'table.attendance-table, table[id*="attendance" i]',
  attendanceRows: 'tbody tr',

  // Elements to hide during Clean Print / PDF export
  hideOnPrint: ['.sidebar', '.top-navbar', '.breadcrumb']
};

/**
 * Maps a numeric rating (1–5) to a zero-based radio button index for standard
 * left-to-right Likert scales (adjust `reversed` if your portal orders 5 -> 1).
 * @param {HTMLInputElement[]} radios - Radio buttons belonging to one question.
 * @param {number} rating - Preferred rating (1..5).
 * @param {Object} dom - UniKit DOM helper API.
 * @param {boolean} [leftIsHighest=false] - Set `true` if first radio is "Strongly Agree".
 * @returns {HTMLInputElement|null}
 */
function pickRadioForRating(radios, rating, dom, leftIsHighest = false) {
  if (!radios.length) return null;

  // Prefer matching explicit value or associated label text when available.
  const labelPattern = dom.getRatingLabelPattern(rating);
  const byLabel = radios.find((radio) => {
    if (String(radio.value).trim() === String(rating)) return true;
    const label =
      (radio.id && document.querySelector(`label[for="${CSS.escape(radio.id)}"]`)) ||
      radio.closest('label');
    return label ? labelPattern.test(dom.normalizeText(label.textContent)) : false;
  });
  if (byLabel) return byLabel;

  // Fallback to positional index on standard 5-point scales.
  const clamped = Math.min(5, Math.max(1, Math.round(Number(rating) || 5)));
  const ratio = (clamped - 1) / 4;
  const targetIndex = leftIsHighest
    ? Math.round((1 - ratio) * (radios.length - 1))
    : Math.round(ratio * (radios.length - 1));

  return radios[targetIndex] || null;
}

/**
 * Example standardized UniKit PK University Adapter.
 */
const templateAdapter = {
  /** Unique lowercase slug matching `registry.json` (`id`). */
  id: 'template',

  /** Full official university name. */
  name: 'Example Pakistani University',

  /** Base domains handled by this adapter (matches exact domain + subdomains). */
  domains: ['example.edu.pk'],

  /** Declare which UniKit PK features this adapter implements. */
  features: {
    autoSurvey: true,
    attendanceCalculator: false,
    cleanExport: true
  },

  /**
   * Inspects the current URL and DOM to classify the active portal page.
   * Must be fast, synchronous, and free of side effects.
   * @returns {{pageType: 'survey'|'attendance'|'transcript'|'portal'|'unknown', label: string, supportedActions: string[], details?: string}}
   */
  detectPage() {
    const path = location.pathname.toLowerCase();
    const isSurvey =
      path.includes('survey') ||
      path.includes('eval') ||
      Boolean(document.querySelector(SELECTORS.surveyContainer));

    if (isSurvey) {
      return {
        pageType: 'survey',
        label: 'Survey Page',
        supportedActions: ['autoSurvey', 'cleanExport']
      };
    }

    const isAttendance =
      this.features.attendanceCalculator &&
      (path.includes('attendance') || Boolean(document.querySelector(SELECTORS.attendanceTable)));

    if (isAttendance) {
      return {
        pageType: 'attendance',
        label: 'Attendance Page',
        supportedActions: ['attendanceCalculator', 'cleanExport']
      };
    }

    return {
      pageType: 'portal',
      label: 'Portal Ready',
      supportedActions: ['cleanExport']
    };
  },

  /**
   * Executes a requested UniKit PK feature on the current page.
   * @param {'autoSurvey'|'attendanceCalculator'|'cleanExport'} featureName - Feature key to execute.
   * @param {Object} options - Merged user options (`preferredRating`, `invertedSafety`, `customComment`, etc.).
   * @param {AdapterContext} context - Injected UniKit core APIs.
   * @returns {Promise<{ok: boolean, message: string, stats?: Object, warnings?: string[]}>}
   */
  async run(featureName, options, context) {
    const { dom } = context;

    if (featureName === 'cleanExport') {
      dom.cleanPrint(SELECTORS.hideOnPrint);
      return { ok: true, message: 'Opened clean print/PDF view.' };
    }

    if (featureName === 'autoSurvey') {
      dom.clearReviewFlags(document);
      const rows = Array.from(document.querySelectorAll(SELECTORS.questionRows));
      if (!rows.length) {
        return {
          ok: false,
          message: 'No survey questions found. Update SELECTORS in your adapter.'
        };
      }

      let filled = 0;
      let flaggedInverted = 0;
      let skipped = 0;
      /** @type {string[]} */
      const warnings = [];

      for (const row of rows) {
        if (!(row instanceof HTMLElement)) continue;
        const textEl = row.querySelector(SELECTORS.questionText);
        const questionText = dom.normalizeText(textEl ? textEl.textContent : row.textContent);

        if (options.invertedSafety) {
          const check = dom.isInvertedQuestion(questionText);
          if (check.inverted) {
            dom.flagForReview(row, check.reason || 'Possible inverted question');
            flaggedInverted += 1;
            continue;
          }
        }

        const radios = Array.from(row.querySelectorAll(SELECTORS.radioInputs)).filter(
          (el) => el instanceof HTMLInputElement && !el.disabled
        );
        const selectEl = row.querySelector(SELECTORS.selectInputs);

        if (radios.length > 0) {
          const target = pickRadioForRating(radios, options.preferredRating, dom, false);
          if (target && dom.setChecked(target, true)) {
            filled += 1;
            await dom.randomDelay(40, 110);
          } else {
            skipped += 1;
          }
        } else if (selectEl instanceof HTMLSelectElement) {
          const matched = dom.selectOption(selectEl, dom.getRatingLabelPattern(options.preferredRating));
          if (matched) {
            filled += 1;
            await dom.randomDelay(40, 110);
          } else {
            skipped += 1;
          }
        } else {
          skipped += 1;
        }
      }

      // Optional user-configured comment (never auto-submitted).
      if (options.customComment && options.customComment.trim()) {
        const textareas = document.querySelectorAll(SELECTORS.commentFields);
        for (const area of textareas) {
          if (area instanceof HTMLTextAreaElement && !area.value.trim()) {
            dom.setNativeValue(area, options.customComment.trim());
          }
        }
      }

      if (flaggedInverted > 0) {
        warnings.push(`${flaggedInverted} question(s) flagged amber for manual review.`);
      }

      return {
        ok: filled > 0 || flaggedInverted > 0,
        message: `Filled ${filled} item(s)${flaggedInverted ? `, flagged ${flaggedInverted} inverted` : ''}. Review & submit manually.`,
        stats: { total: rows.length, filled, flaggedInverted, skipped },
        warnings
      };
    }

    return {
      ok: false,
      message: `Feature "${featureName}" is not implemented in this adapter.`
    };
  }
};

export default templateAdapter;