/**
 * @file core/survey-engine.js
 * @description Reusable semantic survey engine for UniKit PK adapters.
 * Provides:
 * - 5 rating profiles (`naturalPositive`, `balancedMix`, `stronglyAgree`, `agreeOnly`, `neutral`).
 * - Semantic Likert label scorer handling normal, reversed, and numeric scales.
 * - Context-aware comment classifier & duplicate-free pool (`smart`, `short`, `custom`, `skip`).
 * - Metadata and pre-filled input guards so personal/existing data is never overwritten.
 * - Login / session-expiry page detector for safe Batch Mode automation.
 *
 * Works both inside Chrome content scripts (`globalThis.UniKit.survey`) and
 * directly under Node.js (`module.exports`) for unit testing.
 */

(function initUniKitSurveyEngine(globalScope) {
  'use strict';

  /** @type {ReadonlyArray<{id: string, label: string, description: string}>} */
  const RATING_PROFILES = Object.freeze([
    { id: 'naturalPositive', label: 'Natural Positive Mix', description: 'Mixes Strongly Agree & Agree' },
    { id: 'balancedMix', label: 'Balanced Mix', description: '85% positive / 15% neutral' },
    { id: 'stronglyAgree', label: 'Strongly Agree', description: 'Highest rating (5)' },
    { id: 'agreeOnly', label: 'Agree Only', description: 'Consistent Agree (4)' },
    { id: 'neutral', label: 'Neutral / Avg', description: 'Balanced midpoint (3)' }
  ]);

  /**
   * Semantic pools for context-aware survey comments (all unique, natural student voice).
   * @type {Object.<string, string[]>}
   */
  const COMMENT_POOLS = Object.freeze({
    improvement: [
      'More practical examples and short recaps before exams would make the course even stronger.',
      'Adding a few extra problem-solving sessions during the semester would help reinforce key topics.',
      'Sharing summarized slides or practice questions a little earlier would improve preparation.',
      'Slightly more time for hands-on lab or case-study discussion would be very beneficial.'
    ],
    bestFeatures: [
      'Clear explanations, organized lecture flow, and approachable communication during class.',
      'Good balance between core theory and practical examples that made complex topics easier.',
      'Well-structured course outline and supportive attitude when answering student questions.',
      'Consistent pacing and engaging classroom delivery kept the material easy to follow.'
    ],
    assessments: [
      'Quizzes and assignments were fair, relevant to lectures, and returned in a reasonable time.',
      'Assessments aligned well with the syllabus and clearly tested conceptual understanding.',
      'Grading felt transparent and consistent with the topics covered in class.',
      'The difficulty level of exams and assignments was balanced and helped reinforce learning.'
    ],
    general: [
      'Overall a well-conducted course with a clear syllabus and helpful instruction.',
      'Very informative course experience; the lectures were well prepared and easy to follow.',
      'Positive learning environment throughout the semester with steady academic progress.',
      'Satisfied with the overall teaching quality and course organization.'
    ],
    short: [
      'Good overall experience.',
      'Well organized and clear.',
      'Satisfied with the course.',
      'Helpful and well structured.'
    ]
  });

  const METADATA_FIELD_PATTERN =
    /\b(name|student|roll|reg(?:istration)?|cnic|email|e-mail|phone|mobile|cell|contact|address|city|date|dob|section|semester|department|faculty|program|password|otp|code|id\s*number|subject\s*code|course\s*code)\b/i;

  /**
   * Normalizes whitespace and lowercases a string for matching.
   * @param {string|null|undefined} text
   * @returns {string}
   */
  function cleanText(text) {
    return String(text || '').replace(/\s+/g, ' ').trim();
  }

  /**
   * Scores a Likert scale label semantically from `1` (most negative) to `5` (most positive).
   * Returns `null` when the label cannot be classified semantically.
   * @param {string} rawLabel - Option text, `aria-label`, `title`, or `value`.
   * @returns {number|null}
   */
  function scoreOptionLabel(rawLabel) {
    const text = cleanText(rawLabel).toLowerCase();
    if (!text) return null;

    // Explicit numeric scores like "5", "4/5", "5 - Strongly Agree", "1 (Poor)"
    const leadingNum = text.match(/^\s*([1-5])(?:\s*\/\s*5|\b)/);
    if (leadingNum && /^\s*[1-5]\s*$/.test(text)) {
      return Number(leadingNum[1]);
    }

    // Order matters: check "strongly disagree" / "very poor" before "agree" / "poor"
    if (/\b(strongly\s+disagree|completely\s+disagree|totally\s+disagree|very\s+dissatisfied|highly\s+dissatisfied|very\s+poor|unsatisfactory|never|definitely\s+not|not\s+at\s+all)\b/.test(text)) {
      return 1;
    }
    if (/\b(strongly\s+agree|completely\s+agree|totally\s+agree|very\s+satisfied|highly\s+satisfied|excellent|outstanding|exceptional|always|definitely\s+yes)\b/.test(text)) {
      return 5;
    }
    if (/\b(somewhat\s+disagree|slightly\s+disagree|disagree|dissatisfied|below\s+average|poor|weak|rarely|seldom|needs\s+improvement|bad)\b/.test(text)) {
      return 2;
    }
    if (/\b(very\s+good|above\s+average|mostly\s+agree|somewhat\s+agree|agree|satisfied|good|often|usually|mostly)\b/.test(text)) {
      return 4;
    }
    if (/\b(neutral|uncertain|undecided|neither|average|moderate|fair|sometimes|occasionally|acceptable|satisfactory|ok|okay|n\/?a|not\s+applicable)\b/.test(text)) {
      return 3;
    }

    if (leadingNum) {
      return Number(leadingNum[1]);
    }

    return null;
  }

  /**
   * Resolves a target numeric rating (1..5) from a rating profile.
   * Accepts an optional `rng` function `() => number` in `[0, 1)` for deterministic tests.
   * @param {string} profile - One of `RATING_PROFILES`.
   * @param {() => number} [rng=Math.random]
   * @returns {number}
   */
  function pickTargetRating(profile, rng = Math.random) {
    const roll = Math.max(0, Math.min(0.999999, Number(rng()) || 0));
    switch (profile) {
      case 'stronglyAgree':
        return 5;
      case 'agreeOnly':
        return 4;
      case 'neutral':
        return 3;
      case 'balancedMix':
        // 85% positive (4 or 5), 15% neutral (3)
        if (roll < 0.45) return 5;
        if (roll < 0.85) return 4;
        return 3;
      case 'naturalPositive':
      default:
        // Natural positive distribution: ~60% Strongly Agree (5), ~40% Agree (4)
        return roll < 0.6 ? 5 : 4;
    }
  }

  /**
   * Selects the best matching option from a list of `{ label, value }` descriptors
   * using semantic scoring first, then falling back to positional Likert inference
   * (automatically handling normal AND reversed Likert order!).
   * @param {Array<{label?: string, value?: string}>} options - Radio/select options for one question.
   * @param {number} targetScore - Desired semantic score from `1` to `5`.
   * @returns {number} Index into `options`, or `-1` if `options` is empty.
   */
  function selectBestOptionIndex(options, targetScore) {
    if (!Array.isArray(options) || options.length === 0) return -1;
    const target = Math.min(5, Math.max(1, Math.round(Number(targetScore) || 5)));

    const scored = options.map((opt, index) => {
      const byLabel = scoreOptionLabel(opt.label || '');
      const byValue = byLabel === null ? scoreOptionLabel(opt.value || '') : byLabel;
      return { index, score: byValue };
    });

    const validScored = scored.filter((item) => item.score !== null);

    // Semantic match: pick exact or closest semantic score.
    if (validScored.length >= Math.min(2, options.length)) {
      let best = validScored[0];
      let bestDiff = Math.abs(best.score - target);

      for (const candidate of validScored) {
        const diff = Math.abs(candidate.score - target);
        if (diff < bestDiff) {
          best = candidate;
          bestDiff = diff;
        }
      }
      return best.index;
    }

    // Positional fallback: check if first/last option gives scale direction hint.
    const firstScore = scored[0].score;
    const lastScore = scored[scored.length - 1].score;
    const isReversed =
      (firstScore !== null && lastScore !== null && firstScore > lastScore) ||
      (firstScore !== null && firstScore >= 4 && lastScore === null) ||
      (lastScore !== null && lastScore <= 2 && firstScore === null);

    const ratio = (target - 1) / 4;
    return isReversed
      ? Math.round((1 - ratio) * (options.length - 1))
      : Math.round(ratio * (options.length - 1));
  }

  /**
   * Classifies a free-text survey comment prompt into a semantic category.
   * @param {string} promptText - Associated label/heading/placeholder text.
   * @returns {'improvement'|'bestFeatures'|'assessments'|'general'}
   */
  function classifyCommentPrompt(promptText) {
    const text = cleanText(promptText).toLowerCase();
    if (!text) return 'general';

    if (/\b(improv|suggest|recommend|weakness|weak|lack|missing|dislik|worst|change|better|problem|issue|difficult|concern|complaint|challenge|drawback|need(?:s|ed)?\s+to)\b/.test(text)) {
      return 'improvement';
    }
    if (/\b(best|strength|strong|like(?:d)?\s+most|favorite|favourite|enjoy|appreciat|positive|highlight|stand\s*out|effective|well\s+done)\b/.test(text)) {
      return 'bestFeatures';
    }
    if (/\b(assess|exam|quiz|assignment|grading|grade|mark|evaluat|test|midterm|final|project|lab|homework|task)\b/.test(text)) {
      return 'assessments';
    }
    return 'general';
  }

  /**
   * Chooses a comment string according to the user's `commentMode`, preventing
   * duplicates within a single survey run via `usedComments`.
   * @param {Object} params
   * @param {'smart'|'short'|'custom'|'skip'} params.commentMode
   * @param {string} [params.promptText='']
   * @param {string} [params.customComment='']
   * @param {Set<string>} [params.usedComments=new Set()]
   * @param {() => number} [params.rng=Math.random]
   * @returns {string|null} Comment to write, or `null` to skip.
   */
  function pickComment({ commentMode, promptText = '', customComment = '', usedComments = new Set(), rng = Math.random }) {
    if (commentMode === 'skip') return null;

    if (commentMode === 'custom') {
      const text = cleanText(customComment);
      return text || null;
    }

    const category = commentMode === 'short' ? 'short' : classifyCommentPrompt(promptText);
    const pool = COMMENT_POOLS[category] || COMMENT_POOLS.general;
    const unused = pool.filter((item) => !usedComments.has(item));

    if (unused.length > 0) {
      const idx = Math.floor(Math.max(0, Math.min(0.999999, rng())) * unused.length);
      const chosen = unused[idx];
      usedComments.add(chosen);
      return chosen;
    }

    // Fallback to unused general comment to avoid duplicating across prompts.
    const fallbackUnused = COMMENT_POOLS.general.filter((item) => !usedComments.has(item));
    if (fallbackUnused.length > 0) {
      const chosen = fallbackUnused[0];
      usedComments.add(chosen);
      return chosen;
    }

    return null;
  }

  /**
   * Guards metadata, identity, disabled, readonly, and already-filled fields
   * so comment auto-fill never overwrites student info or existing answers.
   * @param {Object} fieldMeta
   * @param {string} [fieldMeta.tagName='textarea']
   * @param {string} [fieldMeta.type='text']
   * @param {string} [fieldMeta.name='']
   * @param {string} [fieldMeta.id='']
   * @param {string} [fieldMeta.placeholder='']
   * @param {string} [fieldMeta.labelText='']
   * @param {string} [fieldMeta.value='']
   * @param {boolean} [fieldMeta.disabled=false]
   * @param {boolean} [fieldMeta.readOnly=false]
   * @returns {{protected: boolean, reason: string|null}}
   */
  function isProtectedTextField(fieldMeta) {
    if (!fieldMeta || typeof fieldMeta !== 'object') {
      return { protected: true, reason: 'invalid-field' };
    }
    if (fieldMeta.disabled) return { protected: true, reason: 'disabled' };
    if (fieldMeta.readOnly) return { protected: true, reason: 'readonly' };

    const type = String(fieldMeta.type || '').toLowerCase();
    if (['password', 'email', 'number', 'tel', 'url', 'date', 'hidden', 'search', 'file'].includes(type)) {
      return { protected: true, reason: `input-type-${type}` };
    }

    if (cleanText(fieldMeta.value).length > 0) {
      return { protected: true, reason: 'already-filled' };
    }

    const metaText = cleanText(
      `${fieldMeta.name || ''} ${fieldMeta.id || ''} ${fieldMeta.placeholder || ''} ${fieldMeta.labelText || ''}`
    );
    if (METADATA_FIELD_PATTERN.test(metaText.replace(/[_-]+/g, " "))) {
      return { protected: true, reason: 'metadata-field' };
    }

    return { protected: false, reason: null };
  }

  /**
   * Detects login or session-expiry pages so Batch Mode stops safely instead of looping.
   * @param {Object} pageInfo
   * @param {string} [pageInfo.url='']
   * @param {string} [pageInfo.bodyText='']
   * @param {boolean} [pageInfo.hasPasswordInput=false]
   * @returns {boolean}
   */
  function isLoginOrSessionExpired(pageInfo) {
    if (!pageInfo || typeof pageInfo !== 'object') return false;
    if (pageInfo.hasPasswordInput) return true;
    const url = String(pageInfo.url || '').toLowerCase();
    if (/\/(login|signin|sign-in|auth|session-expired|logout)\b/.test(url)) return true;
    const text = cleanText(pageInfo.bodyText || '').toLowerCase();
    return /\b(session\s+(?:has\s+)?expired|please\s+log\s*in\s+again|unauthorized|sign\s+in\s+to\s+continue)\b/.test(
      text
    );
  }

  const surveyApi = Object.freeze({
    RATING_PROFILES,
    COMMENT_POOLS,
    scoreOptionLabel,
    pickTargetRating,
    selectBestOptionIndex,
    classifyCommentPrompt,
    pickComment,
    isProtectedTextField,
    isLoginOrSessionExpired
  });

  globalScope.UniKit = globalScope.UniKit || {};
  globalScope.UniKit.survey = surveyApi;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = surveyApi;
  }
})(globalThis);