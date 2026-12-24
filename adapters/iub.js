/**
 * @file adapters/iub.js
 * @description Starter adapter for The Islamia University of Bahawalpur
 * (IUB — `*.iub.edu.pk`, e.g., `lms.iub.edu.pk`, `eportal.iub.edu.pk`).
 * Supports:
 * - `autoSurvey`: Safe LMS/QEC feedback form auto-completion with inverted-question
 *   detection, randomized delays, and manual-submit safeguard.
 * - `cleanExport`: Removes portal navigation chrome for clean print/PDF export.
 *
 * MIGRATION TIP: Replace `IUB_SELECTORS` below with your exact DOM selectors
 * captured from the live IUB LMS/E-Portal pages.
 */

const IUB_SELECTORS = {
  // --- LMS Survey / Course Evaluation Selectors ---
  surveyForm: 'form[action*="survey" i], form[action*="feedback" i], form[action*="eval" i], .survey-container',
  questionRows: '.question-item, .survey-row, tr[data-question], table tbody tr',
  questionText: '.question-title, .question-text, td:first-child, legend, label',
  radioInputs: 'input[type="radio"]',
  selectInputs: 'select',
  commentFields: 'textarea',
  // Set `true` if IUB renders "Strongly Agree" on the LEFT side of the scale.
  leftIsHighest: false,

  // --- Clean Print / PDF ---
  hideOnPrint: [
    '.sidebar',
    '.left-side',
    '.main-header',
    '.navbar',
    '.page-footer',
    '.breadcrumb',
    '.dataTables_length',
    '.dataTables_filter'
  ]
};

/**
 * Selects the best-matching radio input for the target rating (1–5).
 * Checks explicit value & label text before falling back to positional index.
 * @param {HTMLInputElement[]} radios - Radio buttons in a single question group.
 * @param {number} rating - User's preferred rating (1..5).
 * @param {Object} dom - UniKit DOM helper API.
 * @returns {HTMLInputElement|null}
 */
function pickIubRadio(radios, rating, dom) {
  if (!radios.length) return null;

  const labelPattern = dom.getRatingLabelPattern(rating);
  const byLabel = radios.find((radio) => {
    if (String(radio.value).trim() === String(rating)) return true;
    const label =
      (radio.id && document.querySelector(`label[for="${CSS.escape(radio.id)}"]`)) ||
      radio.closest('label') ||
      radio.parentElement;
    return label ? labelPattern.test(dom.normalizeText(label.textContent)) : false;
  });
  if (byLabel) return byLabel;

  const clamped = Math.min(5, Math.max(1, Math.round(Number(rating) || 5)));
  const ratio = (clamped - 1) / 4;
  const idx = IUB_SELECTORS.leftIsHighest
    ? Math.round((1 - ratio) * (radios.length - 1))
    : Math.round(ratio * (radios.length - 1));

  return radios[idx] || null;
}

/**
 * Collects unique survey question blocks from IUB LMS pages.
 * Works with configured row selectors and falls back to grouping by radio `name`.
 * @param {Object} dom - UniKit DOM helper API.
 * @returns {Array<{container: HTMLElement, text: string, radios: HTMLInputElement[], select: HTMLSelectElement|null}>}
 */
function collectIubSurveyItems(dom) {
  /** @type {Array<{container: HTMLElement, text: string, radios: HTMLInputElement[], select: HTMLSelectElement|null}>} */
  const items = [];
  const seenNames = new Set();

  const rows = Array.from(document.querySelectorAll(IUB_SELECTORS.questionRows));
  for (const row of rows) {
    if (!(row instanceof HTMLElement)) continue;
    const radios = Array.from(row.querySelectorAll(IUB_SELECTORS.radioInputs)).filter(
      (el) => el instanceof HTMLInputElement && !el.disabled
    );
    const select = row.querySelector(IUB_SELECTORS.selectInputs);
    if (radios.length < 2 && !(select instanceof HTMLSelectElement)) continue;

    const uniqueNames = [...new Set(radios.map((r) => r.name).filter(Boolean))];
    if (uniqueNames.length > 1) continue;
    if (uniqueNames.length === 1) {
      if (seenNames.has(uniqueNames[0])) continue;
      seenNames.add(uniqueNames[0]);
    }

    const textEl = row.querySelector(IUB_SELECTORS.questionText);
    const text = dom.normalizeText(textEl ? textEl.textContent : row.textContent);
    if (!text) continue;

    items.push({
      container: row,
      text,
      radios,
      select: select instanceof HTMLSelectElement ? select : null
    });
  }

  // Fallback for non-table / dynamic ASP.NET or jQuery LMS forms.
  const remainingRadios = Array.from(document.querySelectorAll(IUB_SELECTORS.radioInputs)).filter(
    (el) => el instanceof HTMLInputElement && !el.disabled && el.name && !seenNames.has(el.name)
  );
  /** @type {Map<string, HTMLInputElement[]>} */
  const grouped = new Map();
  for (const radio of remainingRadios) {
    if (!grouped.has(radio.name)) grouped.set(radio.name, []);
    grouped.get(radio.name).push(radio);
  }

  for (const [, radios] of grouped.entries()) {
    if (radios.length < 2) continue;
    const container =
      radios[0].closest('tr, fieldset, .form-group, .question-item, div') || radios[0].parentElement;
    if (!(container instanceof HTMLElement)) continue;
    const text = dom.normalizeText(container.textContent);
    items.push({ container, text, radios, select: null });
  }

  return items;
}

/**
 * Standardized IUB LMS adapter object.
 */
const iubAdapter = {
  id: 'iub',
  name: 'The Islamia University of Bahawalpur',
  domains: ['iub.edu.pk'],
  features: {
    autoSurvey: true,
    attendanceCalculator: false,
    cleanExport: true
  },

  /**
   * Detects the active IUB portal view.
   * @returns {{pageType: 'survey'|'attendance'|'transcript'|'portal'|'unknown', label: string, supportedActions: string[], details?: string}}
   */
  detectPage() {
    const urlText = `${location.pathname} ${location.search} ${location.hash}`.toLowerCase();

    if (
      /survey|feedback|evaluation|qec/.test(urlText) ||
      Boolean(document.querySelector(IUB_SELECTORS.surveyForm))
    ) {
      return {
        pageType: 'survey',
        label: 'LMS Survey',
        supportedActions: ['autoSurvey', 'cleanExport']
      };
    }

    if (/transcript|result|grade|dmc/.test(urlText)) {
      return {
        pageType: 'transcript',
        label: 'Results / DMC',
        supportedActions: ['cleanExport']
      };
    }

    return {
      pageType: 'portal',
      label: 'IUB Portal',
      supportedActions: ['autoSurvey', 'cleanExport']
    };
  },

  /**
   * Executes a UniKit PK feature on the IUB portal.
   * @param {'autoSurvey'|'attendanceCalculator'|'cleanExport'} featureName
   * @param {Object} options
   * @param {{dom: Object, storage: Object, ui: Object, settings: Object}} context
   * @returns {Promise<{ok: boolean, message: string, stats?: Object, warnings?: string[]}>}
   */
  async run(featureName, options, context) {
    const { dom } = context;

    if (featureName === 'cleanExport') {
      dom.cleanPrint(IUB_SELECTORS.hideOnPrint);
      return {
        ok: true,
        message: 'Prepared IUB clean print/PDF view.'
      };
    }

    if (featureName === 'autoSurvey') {
      dom.clearReviewFlags(document);
      const items = collectIubSurveyItems(dom);
      if (!items.length) {
        return {
          ok: false,
          message: 'No survey questions found on this page. Open an IUB LMS survey or update IUB_SELECTORS.'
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
          const radio = pickIubRadio(item.radios, options.preferredRating, dom);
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

      if (options.customComment && options.customComment.trim()) {
        const textareas = document.querySelectorAll(IUB_SELECTORS.commentFields);
        for (const area of textareas) {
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
        message: `IUB: filled ${filled} item(s)${flaggedInverted ? `, flagged ${flaggedInverted} inverted` : ''}. Please review & submit manually.`,
        stats: { total: items.length, filled, flaggedInverted, skipped },
        warnings
      };
    }

    return {
      ok: false,
      message: `Feature "${featureName}" is not yet implemented for IUB.`
    };
  }
};

export default iubAdapter;