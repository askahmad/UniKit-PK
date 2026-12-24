/**
 * @file core/dom-helpers.js
 * @description Reusable DOM utilities for UniKit PK university adapters.
 * Provides framework-safe event dispatching (React, Angular, Vue, jQuery, ASP.NET, PHP),
 * MutationObserver helpers, human-like randomized delays, inverted survey question
 * detection, and safe print/export helpers.
 */

(function initUniKitDomHelpers(globalScope) {
  'use strict';

  /**
   * Common negative/inverted phrasing patterns found in Pakistani HEC/QEC
   * course and faculty evaluation surveys.
   * Matching questions are flagged for manual review when `invertedSafety` is enabled.
   * @type {RegExp[]}
   */
  const INVERTED_PATTERNS = [
    /\b(frequently|often|usually|always|repeatedly)\s+(absent|late|miss(?:ed|es|ing)?|cancel(?:led|ed|s)?|unprepared|rude|biased|discourag)/i,
    /\b(rarely|seldom|hardly|never)\s+(present|punctual|available|prepared|clear|helpful|on time|completed|answered|explained)/i,
    /\b(not|no|never|hardly|lacks?|lacking|missing|insufficient|inadequate|poor|weak|outdated|irrelevant|confusing|unclear|unfair|biased|unorganized|disorganized|unhelpful|unprofessional|unreasonable|difficult|too much|too many|waste of time|hard to understand|failed to)\b/i,
    /\b(did not|didn't|does not|doesn't|do not|don't|was not|wasn't|were not|weren't|is not|isn't|are not|aren't|cannot|can't|couldn't)\b/i,
    /\b(bias(?:ed)?|favoritism|favouritism|harass|humiliat|discriminat|demotivat|overburden|excessive workload|too fast|too slow)\b/i
  ];

  /**
   * High-confidence positive phrases that override false-positive matches such as
   * "no complaint" or "not only ... but also".
   * @type {RegExp[]}
   */
  const NEGATION_EXCEPTION_PATTERNS = [
    /\bno\s+bias\b/i,
    /\bnot\s+biased\b/i,
    /\bwithout\s+bias\b/i,
    /\bnot\s+only\b.*\bbut\s+also\b/i,
    /\bfree\s+of\s+bias\b/i
  ];

  /**
   * Sleeps for the specified duration in milliseconds.
   * @param {number} ms - Milliseconds to wait.
   * @returns {Promise<void>}
   */
  function sleep(ms) {
    const safeMs = Math.max(0, Number(ms) || 0);
    return new Promise((resolve) => setTimeout(resolve, safeMs));
  }

  /**
   * Waits for a randomized human-like duration between `minMs` and `maxMs`.
   * Helps avoid overwhelming legacy ASP.NET/PHP postbacks or reactive listeners.
   * @param {number} [minMs=45] - Minimum delay in milliseconds.
   * @param {number} [maxMs=140] - Maximum delay in milliseconds.
   * @returns {Promise<number>} Actual delay waited in milliseconds.
   */
  async function randomDelay(minMs = 45, maxMs = 140) {
    const min = Math.max(0, Number(minMs) || 0);
    const max = Math.max(min, Number(maxMs) || min);
    const duration = Math.floor(min + Math.random() * (max - min + 1));
    await sleep(duration);
    return duration;
  }

  /**
   * Checks whether an element is rendered and visible on screen.
   * @param {Element|null|undefined} el - DOM element to test.
   * @returns {boolean}
   */
  function isVisible(el) {
    if (!(el instanceof Element)) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  /**
   * Normalizes whitespace in extracted text for clean matching and logging.
   * @param {string|null|undefined} text - Raw text string.
   * @returns {string}
   */
  function normalizeText(text) {
    return String(text || '').replace(/\s+/g, ' ').trim();
  }

  /**
   * Detects whether a survey question appears negatively worded (inverted scale).
   * @param {string} questionText - Visible question prompt text.
   * @returns {{inverted: boolean, reason: string|null}}
   */
  function isInvertedQuestion(questionText) {
    const clean = normalizeText(questionText);
    if (!clean) return { inverted: false, reason: null };

    for (const exception of NEGATION_EXCEPTION_PATTERNS) {
      if (exception.test(clean)) {
        return { inverted: false, reason: null };
      }
    }

    for (const pattern of INVERTED_PATTERNS) {
      const match = clean.match(pattern);
      if (match) {
        return {
          inverted: true,
          reason: `Detected phrasing: "${match[0]}"`
        };
      }
    }

    return { inverted: false, reason: null };
  }

  /**
   * Visually flags a DOM row/container as needing manual review (e.g., inverted question).
   * Uses inline styles scoped with a `data-unikit-flagged` attribute to prevent duplicates.
   * @param {HTMLElement} container - Row or question wrapper element.
   * @param {string} [message='Review manually (possible inverted question)'] - Tooltip/badge text.
   */
  function flagForReview(container, message = 'Review manually (possible inverted question)') {
    if (!(container instanceof HTMLElement)) return;
    if (container.getAttribute('data-unikit-flagged') === 'true') return;

    container.setAttribute('data-unikit-flagged', 'true');
    container.style.outline = '2px solid #f59e0b';
    container.style.outlineOffset = '3px';
    container.style.backgroundColor = 'rgba(245, 158, 11, 0.10)';
    container.style.borderRadius = '6px';

    const badge = document.createElement('span');
    badge.className = 'unikit-review-badge';
    badge.textContent = `⚠ UniKit: ${message}`;
    badge.style.display = 'inline-block';
    badge.style.margin = '4px 0 4px 8px';
    badge.style.padding = '2px 8px';
    badge.style.fontSize = '11px';
    badge.style.fontWeight = '600';
    badge.style.lineHeight = '1.4';
    badge.style.color = '#fef3c7';
    badge.style.backgroundColor = '#92400e';
    badge.style.borderRadius = '9999px';
    badge.style.fontFamily = 'system-ui, -apple-system, sans-serif';
    badge.style.verticalAlign = 'middle';

    if (container.tagName === 'TR') {
      const targetCell = container.querySelector('td, th');
      if (targetCell) {
        targetCell.appendChild(badge);
        return;
      }
    }
    container.appendChild(badge);
  }

  /**
   * Clears previous UniKit manual-review highlights before re-running an action.
   * @param {ParentNode} [root=document] - Scope root.
   */
  function clearReviewFlags(root = document) {
    root.querySelectorAll('[data-unikit-flagged="true"]').forEach((el) => {
      if (el instanceof HTMLElement) {
        el.removeAttribute('data-unikit-flagged');
        el.style.outline = '';
        el.style.outlineOffset = '';
        el.style.backgroundColor = '';
        el.style.borderRadius = '';
      }
    });
    root.querySelectorAll('.unikit-review-badge').forEach((badge) => badge.remove());
  }

  /**
   * Dispatches standard lifecycle events so React, Angular, Vue, jQuery,
   * and vanilla JS listeners all detect programmatic changes.
   * @param {HTMLElement} el - Target form control.
   * @param {string[]} [eventNames=['input', 'change', 'blur']] - Events to dispatch.
   */
  function dispatchEvents(el, eventNames = ['input', 'change', 'blur']) {
    if (!(el instanceof Element)) return;
    for (const name of eventNames) {
      el.dispatchEvent(new Event(name, { bubbles: true, cancelable: true }));
    }
  }

  /**
   * Sets the value of an `<input>`, `<textarea>`, or `<select>` element safely across
   * React (controlled components via native prototype setter), Angular, Vue, and jQuery.
   * @param {HTMLInputElement|HTMLTextAreaElement|HTMLSelectElement} el - Form control element.
   * @param {string} value - Value to assign.
   * @returns {boolean} True when value was updated.
   */
  function setNativeValue(el, value) {
    if (!el || el.disabled || el.readOnly) return false;

    const strValue = String(value);
    let proto = null;

    if (el instanceof HTMLInputElement) {
      proto = HTMLInputElement.prototype;
    } else if (el instanceof HTMLTextAreaElement) {
      proto = HTMLTextAreaElement.prototype;
    } else if (el instanceof HTMLSelectElement) {
      proto = HTMLSelectElement.prototype;
    } else {
      return false;
    }

    el.dispatchEvent(new FocusEvent('focus', { bubbles: true }));

    const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
    if (descriptor && typeof descriptor.set === 'function') {
      descriptor.set.call(el, strValue);
    } else {
      el.value = strValue;
    }

    dispatchEvents(el, ['input', 'change', 'blur']);
    return true;
  }

  /**
   * Safely selects a radio button or checkbox and fires framework-compatible events.
   * @param {HTMLInputElement} input - Radio or checkbox element.
   * @param {boolean} [checked=true] - Desired checked state.
   * @returns {boolean} True when selection succeeded.
   */
  function setChecked(input, checked = true) {
    if (!(input instanceof HTMLInputElement) || input.disabled) return false;
    if (input.type !== 'radio' && input.type !== 'checkbox') return false;

    if (input.checked === checked) {
      dispatchEvents(input, ['input', 'change']);
      return true;
    }

    // Native click activates React synthetic handlers, jQuery delegated handlers, and ASP.NET postbacks.
    input.click();

    // Fallback for custom-wrapped inputs whose click handler was suppressed.
    if (input.checked !== checked) {
      const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'checked');
      if (descriptor && typeof descriptor.set === 'function') {
        descriptor.set.call(input, checked);
      } else {
        input.checked = checked;
      }
      dispatchEvents(input, ['input', 'change']);
    }

    return input.checked === checked;
  }

  /**
   * Selects an option inside a `<select>` element by matching value or normalized visible text.
   * @param {HTMLSelectElement} selectEl - Target select element.
   * @param {string|number|RegExp} matcher - Option value, label substring, or regex.
   * @returns {boolean} True if a matching option was selected.
   */
  function selectOption(selectEl, matcher) {
    if (!(selectEl instanceof HTMLSelectElement) || selectEl.disabled) return false;
    const options = Array.from(selectEl.options);

    const matched = options.find((opt) => {
      if (opt.disabled) return false;
      const optText = normalizeText(opt.textContent);
      if (matcher instanceof RegExp) {
        return matcher.test(opt.value) || matcher.test(optText);
      }
      const target = String(matcher).toLowerCase();
      return opt.value.toLowerCase() === target || optText.toLowerCase().includes(target);
    });

    if (!matched) return false;
    return setNativeValue(selectEl, matched.value);
  }

  /**
   * Maps a numeric rating (1–5) to common Likert scale text labels used on university surveys.
   * @param {number} rating - Rating from 1 (lowest) to 5 (highest).
   * @returns {RegExp}
   */
  function getRatingLabelPattern(rating) {
    const level = Math.min(5, Math.max(1, Math.round(Number(rating) || 5)));
    /** @type {Object.<number, RegExp>} */
    const map = {
      5: /\b(strongly\s+agree|excellent|very\s+satisfied|outstanding|always|5)\b/i,
      4: /\b(agree|good|very\s+good|satisfied|often|4)\b/i,
      3: /\b(neutral|uncertain|average|moderate|sometimes|fair|3)\b/i,
      2: /\b(disagree|below\s+average|dissatisfied|rarely|poor|2)\b/i,
      1: /\b(strongly\s+disagree|very\s+poor|unsatisfactory|never|very\s+dissatisfied|1)\b/i
    };
    return map[level];
  }

  /**
   * Waits for an element matching `selector` to appear in the DOM using `MutationObserver`.
   * Resolves to `null` if `timeoutMs` elapses first.
   * @param {string} selector - CSS selector to observe.
   * @param {Object} [options]
   * @param {ParentNode} [options.root=document.documentElement] - Observation root.
   * @param {number} [options.timeoutMs=8000] - Timeout in milliseconds.
   * @returns {Promise<Element|null>}
   */
  function waitForElement(selector, options = {}) {
    const { root = document.documentElement, timeoutMs = 8000 } = options;
    const existing = root.querySelector(selector);
    if (existing) return Promise.resolve(existing);

    return new Promise((resolve) => {
      let finished = false;

      const observer = new MutationObserver(() => {
        const found = root.querySelector(selector);
        if (found && !finished) {
          finished = true;
          clearTimeout(timer);
          observer.disconnect();
          resolve(found);
        }
      });

      const timer = setTimeout(() => {
        if (!finished) {
          finished = true;
          observer.disconnect();
          resolve(null);
        }
      }, timeoutMs);

      observer.observe(root, { childList: true, subtree: true });
    });
  }

  /**
   * Watches for DOM mutations and SPA route changes (`pushState`, `replaceState`, `popstate`, `hashchange`).
   * Useful for Angular/React/Vue university portals that swap views without full page reloads.
   * @param {() => void} onChange - Debounced callback triggered when the DOM or URL changes.
   * @param {number} [debounceMs=250] - Debounce window in milliseconds.
   * @returns {() => void} Disconnect/cleanup function.
   */
  function observePortalChanges(onChange, debounceMs = 250) {
    let timer = null;
    let lastHref = location.href;

    const trigger = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        onChange();
      }, debounceMs);
    };

    const isOwnNode = (node) =>
      node instanceof Element &&
      (node.id === 'unikit-pk-host' ||
        node.classList.contains('unikit-review-badge') ||
        Boolean(node.closest('#unikit-pk-host')));

    const observer = new MutationObserver((mutations) => {
      if (location.href !== lastHref) {
        lastHref = location.href;
        trigger();
        return;
      }

      const hasExternalChange = mutations.some((mutation) => {
        if (isOwnNode(mutation.target)) return false;
        const nodes = [...mutation.addedNodes, ...mutation.removedNodes];
        return nodes.some((node) => node instanceof Element && !isOwnNode(node));
      });

      if (hasExternalChange) {
        trigger();
      }
    });

    if (document.body) {
      observer.observe(document.body, { childList: true, subtree: true });
    }

    const handlePopOrHash = () => {
      if (location.href !== lastHref) {
        lastHref = location.href;
        trigger();
      }
    };

    window.addEventListener('popstate', handlePopOrHash);
    window.addEventListener('hashchange', handlePopOrHash);

    return () => {
      if (timer) clearTimeout(timer);
      observer.disconnect();
      window.removeEventListener('popstate', handlePopOrHash);
      window.removeEventListener('hashchange', handlePopOrHash);
    };
  }

  /**
   * Computes attendance health metrics based on the HEC minimum threshold (default 75%).
   * @param {number} attended - Number of classes attended.
   * @param {number} total - Total classes conducted.
   * @param {number} [threshold=75] - Minimum required percentage (e.g., 75).
   * @returns {{percentage: number, status: 'safe'|'borderline'|'short', canMiss: number, mustAttend: number}}
   */
  function calculateAttendance(attended, total, threshold = 75) {
    const safeAttended = Math.max(0, Number(attended) || 0);
    const safeTotal = Math.max(0, Number(total) || 0);
    const ratio = Math.min(0.99, Math.max(0.01, (Number(threshold) || 75) / 100));

    if (safeTotal === 0) {
      return { percentage: 0, status: 'borderline', canMiss: 0, mustAttend: 0 };
    }

    const percentage = Number(((safeAttended / safeTotal) * 100).toFixed(1));
    if (safeAttended / safeTotal >= ratio) {
      // Max consecutive misses while remaining >= threshold: attended / (total + m) >= ratio
      const canMiss = Math.max(0, Math.floor(safeAttended / ratio - safeTotal));
      return {
        percentage,
        status: canMiss > 0 ? 'safe' : 'borderline',
        canMiss,
        mustAttend: 0
      };
    }

    // Min consecutive classes to attend to reach threshold: (attended + k) / (total + k) >= ratio
    const mustAttend = Math.max(
      1,
      Math.ceil((ratio * safeTotal - safeAttended) / (1 - ratio))
    );
    return { percentage, status: 'short', canMiss: 0, mustAttend };
  }

  /**
   * Injects a lightweight print stylesheet that hides navigation chrome,
   * sidebars, and floating badges, then triggers `window.print()`.
   * @param {string[]} [hideSelectors=[]] - Extra portal-specific selectors to hide during print.
   */
  function cleanPrint(hideSelectors = []) {
    const styleId = 'unikit-pk-clean-print-style';
    let styleEl = document.getElementById(styleId);
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = styleId;
      document.head.appendChild(styleEl);
    }

    const defaultHide = [
      '#unikit-pk-host',
      '.unikit-review-badge',
      'header',
      'nav',
      'aside',
      '.sidebar',
      '.navbar',
      '.footer',
      'footer',
      '.no-print'
    ];
    const combined = [...new Set([...defaultHide, ...hideSelectors])].join(', ');

    styleEl.textContent = `
      @media print {
        ${combined} {
          display: none !important;
          visibility: hidden !important;
        }
        body, main, #content, .content, .main-content {
          margin: 0 !important;
          padding: 0 !important;
          width: 100% !important;
          max-width: 100% !important;
          background: #ffffff !important;
          color: #000000 !important;
          box-shadow: none !important;
        }
        table {
          width: 100% !important;
          border-collapse: collapse !important;
          page-break-inside: auto !important;
        }
        tr {
          page-break-inside: avoid !important;
        }
        a[href]::after {
          content: "" !important;
        }
      }
    `;

    window.print();
  }

  /**
   * Parses integer values safely from messy table cells (e.g., `"24 / 30"`, `"18 classes"`).
   * @param {string|null|undefined} text - Text to parse.
   * @returns {number[]} All extracted non-negative numbers.
   */
  function extractNumbers(text) {
    const matches = String(text || '').match(/\d+(?:\.\d+)?/g);
    return matches ? matches.map(Number).filter(Number.isFinite) : [];
  }

  const domApi = Object.freeze({
    sleep,
    randomDelay,
    isVisible,
    normalizeText,
    isInvertedQuestion,
    flagForReview,
    clearReviewFlags,
    dispatchEvents,
    setNativeValue,
    setChecked,
    selectOption,
    getRatingLabelPattern,
    waitForElement,
    observePortalChanges,
    calculateAttendance,
    cleanPrint,
    extractNumbers
  });

  globalScope.UniKit = globalScope.UniKit || {};
  globalScope.UniKit.dom = domApi;
})(globalThis);