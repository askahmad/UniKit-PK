/**
 * @file adapters/kfueit.js
 * @description Production KFUEIT adapter for Khwaja Fareed University of Engineering
 * & Information Technology (`my.kfueit.edu.pk` & `survey.kfueit.edu.pk`).
 *
 * Module 1 — Survey Auto-Completer:
 * - Single Mode (Mode A): semantic rating profiles, reversed Likert support,
 *   context-aware duplicate-free comments, inverted-question guard, metadata
 *   overwrite protection, configurable countdown, AbortController Stop, and
 *   optional `autoSubmitSingle` (OFF by default).
 * - Batch Mode (Mode B): detects `/dashboard/student/surveys/links`, adds per-row
 *   Skip checkboxes + control bar, runs pending surveys sequentially with session
 *   expiry guard, max 2 retries, confirmation return, and completion modal.
 *
 * Module 2 — Attendance & "Safe-Bunk" Predictor:
 * - Per-subject course route (`/dashboard/student/course/<uuid>`): strict
 *   priority parser (metric card -> logs table -> generic summary), auto-cache,
 *   and full-width Shadow DOM Safe-Bunk card injected ABOVE metric `.col-*` rows.
 * - Course list pages: inline Green/Amber/Red cached pills + polite Auto-Sync bar
 *   (same-origin fetch, max 2 concurrent, 300ms delay, login/429 guard, Stop).
 */

const KFUEIT_ROUTES = {
  surveyLinks: /^\/dashboard\/student\/surveys\/links\/?$/i,
  courseDetail: /^\/dashboard\/student\/course\/([a-f0-9-]{8,})\/?$/i,
  courseList: /^\/dashboard\/student\/(courses|my-courses|course-list|enrollment|dashboard)\/?$/i
};

const SAFE_BUNK_HOST_ID = 'unikit-kfueit-safebunk-host';
const BATCH_BAR_HOST_ID = 'unikit-kfueit-batch-host';
const SYNC_BAR_HOST_ID = 'unikit-kfueit-sync-host';

/** @type {AbortController|null} */
let activeAbortController = null;
/** @type {Set<string>} */
let batchSkippedKeys = new Set();

function isSurveyLinksPage() {
  return KFUEIT_ROUTES.surveyLinks.test(location.pathname);
}

function isCourseDetailPage() {
  return KFUEIT_ROUTES.courseDetail.test(location.pathname);
}

function isSurveyHost() {
  return location.hostname.toLowerCase().includes('survey.kfueit.edu.pk');
}

function isConfirmationPage(dom) {
  const text = dom.normalizeText(document.body?.textContent || '').toLowerCase();
  const hasInputs = document.querySelectorAll('input[type="radio"], select').length > 0;
  if (hasInputs) return false;
  return /\b(thank\s+you|already\s+(?:submitted|completed)|response\s+(?:has\s+been\s+)?recorded|survey\s+submitted|submission\s+successful|feedback\s+submitted)\b/.test(text);
}

function isLoginPage(survey) {
  return survey.isLoginOrSessionExpired({
    url: location.href,
    bodyText: document.body?.textContent?.slice(0, 1500) || '',
    hasPasswordInput: Boolean(document.querySelector('input[type="password"]'))
  });
}

function findSubmitButton(dom) {
  const candidates = Array.from(document.querySelectorAll('button[type="submit"], input[type="submit"], button.btn-primary, button.btn-success, button'));
  return (
    candidates.find((btn) => {
      if (btn.disabled || !dom.isVisible(btn)) return false;
      const label = dom.normalizeText(btn.textContent || btn.value || '').toLowerCase();
      if (/^(reset|cancel|back|clear|close|logout|sign\s*out|search|filter)$/.test(label)) return false;
      return /\b(submit|save\s*&\s*next|finish|complete\s+survey|send\s+feedback)\b/.test(label);
    }) || null
  );
}

function getFieldLabelText(field, dom) {
  if (field.id) {
    const lbl = document.querySelector(`label[for="${CSS.escape(field.id)}"]`);
    if (lbl) return dom.normalizeText(lbl.textContent);
  }
  const closestLabel = field.closest('label');
  if (closestLabel) return dom.normalizeText(closestLabel.textContent);
  const group = field.closest('.form-group, .mb-3, .question-row, tr, fieldset, div');
  if (group) {
    const heading = group.querySelector('label, legend, th, td:first-child, h4, h5, h6, strong');
    if (heading) return dom.normalizeText(heading.textContent);
  }
  return dom.normalizeText(field.getAttribute('aria-label') || field.placeholder || '');
}

function extractRadioLabel(radio, dom) {
  if (radio.id) {
    const lbl = document.querySelector(`label[for="${CSS.escape(radio.id)}"]`);
    if (lbl) return dom.normalizeText(lbl.textContent);
  }
  const wrapped = radio.closest('label');
  if (wrapped) return dom.normalizeText(wrapped.textContent);
  if (radio.getAttribute('aria-label')) return dom.normalizeText(radio.getAttribute('aria-label'));
  if (radio.getAttribute('title')) return dom.normalizeText(radio.getAttribute('title'));

  // Handle table-column Likert headers (e.g., radio sits in <td> matching <th> column index).
  const cell = radio.closest('td');
  const row = radio.closest('tr');
  const table = radio.closest('table');
  if (cell && row && table) {
    const colIdx = Array.from(row.children).indexOf(cell);
    const headerRow = table.querySelector('thead tr, tr:first-child');
    if (headerRow && headerRow.children[colIdx]) {
      const headerLabel = dom.normalizeText(headerRow.children[colIdx].textContent);
      if (headerLabel) return headerLabel;
    }
  }
  return dom.normalizeText(radio.parentElement?.textContent || radio.value || '');
}

function collectSurveyGroups(dom) {
  const groups = [];
  const seenNames = new Set();

  // 1) Named radio groups (most reliable for KFUEIT Likert tables & dynamic forms).
  const radios = Array.from(document.querySelectorAll('input[type="radio"]')).filter(
    (el) => el instanceof HTMLInputElement && !el.disabled
  );
  /** @type {Map<string, HTMLInputElement[]>} */
  const byName = new Map();
  for (const r of radios) {
    const key = r.name || '';
    if (!key) continue;
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key).push(r);
  }

  for (const [name, inputs] of byName.entries()) {
    if (inputs.length < 2) continue;
    seenNames.add(name);
    const row = inputs[0].closest('tr, .survey-question, .eval-row, .form-group, fieldset') || inputs[0].parentElement;
    let promptText = '';
    if (row) {
      const firstCell = row.querySelector('td:first-child, th:first-child, .question-text, .q-text, legend, label');
      promptText = dom.normalizeText(firstCell ? firstCell.textContent : row.textContent);
    }
    groups.push({ kind: 'radio', container: row, promptText, inputs });
  }

  // 2) Select dropdowns (fallback for dropdown-based surveys).
  const selects = Array.from(document.querySelectorAll('select')).filter(
    (el) => el instanceof HTMLSelectElement && !el.disabled && el.options.length >= 2
  );
  for (const select of selects) {
    const row = select.closest('tr, .form-group, .survey-question, fieldset') || select.parentElement;
    const promptText = getFieldLabelText(select, dom);
    groups.push({ kind: 'select', container: row, promptText, select });
  }

  return groups;
}

async function abortableCountdown(ms, labelPrefix, ui, signal) {
  const totalMs = Math.max(0, Number(ms) || 0);
  if (totalMs === 0) return true;
  const endAt = Date.now() + totalMs;

  while (Date.now() < endAt) {
    if (signal && signal.aborted) return false;
    const remainingSec = Math.max(0.1, (endAt - Date.now()) / 1000).toFixed(1);
    ui.showProgress(`${labelPrefix} (${remainingSec}s)…`, () => {
      if (activeAbortController) activeAbortController.abort();
    });
    await new Promise((r) => setTimeout(r, 150));
  }
  return !(signal && signal.aborted);
}

/**
 * Fills the active KFUEIT survey page using semantic rating profiles,
 * inverted-question safety, and context-aware duplicate-free comments.
 */
async function fillActiveSurvey(options, context, forceAutoSubmit = false) {
  const { dom, survey, ui } = context;

  if (isLoginPage(survey)) {
    return {
      ok: false,
      reason: 'login',
      message: 'Session expired or login page detected. Please log in again before running UniKit PK.'
    };
  }

  activeAbortController = new AbortController();
  const { signal } = activeAbortController;
  dom.clearReviewFlags(document);

  const groups = collectSurveyGroups(dom);
  if (!groups.length) {
    return {
      ok: false,
      reason: 'no-questions',
      message: 'No survey questions detected on this page.'
    };
  }

  const profile = options.ratingProfile || 'naturalPositive';
  let filled = 0;
  let flaggedInverted = 0;
  let skipped = 0;
  const warnings = [];

  ui.showProgress(`Filling ${groups.length} survey item(s)…`, () => {
    activeAbortController?.abort();
  });

  try {
    for (const group of groups) {
      if (signal.aborted) {
        return { ok: false, reason: 'aborted', message: 'Stopped by user.' };
      }

      if (options.invertedSafety && group.promptText) {
        const inv = dom.isInvertedQuestion(group.promptText);
        if (inv.inverted && group.container instanceof HTMLElement) {
          dom.flagForReview(group.container, inv.reason || 'Possible inverted question');
          flaggedInverted += 1;
          continue;
        }
      }

      const targetScore = survey.pickTargetRating(profile);

      if (group.kind === 'radio') {
        const descriptors = group.inputs.map((radio) => ({
          label: extractRadioLabel(radio, dom),
          value: radio.value
        }));
        const chosenIdx = survey.selectBestOptionIndex(descriptors, targetScore);
        const chosen = group.inputs[chosenIdx];
        if (chosen && dom.setChecked(chosen, true)) {
          filled += 1;
          await dom.randomDelay(35, 95);
        } else {
          skipped += 1;
        }
      } else if (group.kind === 'select') {
        const descriptors = Array.from(group.select.options).map((opt) => ({
          label: dom.normalizeText(opt.textContent),
          value: opt.value
        }));
        const chosenIdx = survey.selectBestOptionIndex(descriptors, targetScore);
        const chosenOpt = group.select.options[chosenIdx];
        if (chosenOpt && !chosenOpt.disabled && dom.setNativeValue(group.select, chosenOpt.value)) {
          filled += 1;
          await dom.randomDelay(35, 95);
        } else {
          skipped += 1;
        }
      }
    }

    // Context-aware comment filling with metadata & pre-filled protection.
    const usedComments = new Set();
    let commentsFilled = 0;
    const textFields = Array.from(document.querySelectorAll('textarea, input[type="text"]'));
    for (const field of textFields) {
      if (signal.aborted) break;
      const isTextarea = field instanceof HTMLTextAreaElement;
      const labelText = getFieldLabelText(field, dom);
      const guard = survey.isProtectedTextField({
        tagName: field.tagName.toLowerCase(),
        type: isTextarea ? 'textarea' : field.type,
        name: field.name,
        id: field.id,
        placeholder: field.placeholder,
        labelText,
        value: field.value,
        disabled: field.disabled,
        readOnly: field.readOnly
      });
      if (guard.protected) continue;

      // Only populate <input type="text"> if its prompt clearly asks for feedback/comment.
      if (!isTextarea && !/\b(comment|feedback|remark|suggest|opinion|reason)\b/i.test(`${labelText} ${field.placeholder || ''}`)) {
        continue;
      }

      const comment = survey.pickComment({
        commentMode: options.commentMode || 'smart',
        promptText: `${labelText} ${field.placeholder || ''}`,
        customComment: options.customComment || '',
        usedComments
      });

      if (comment && dom.setNativeValue(field, comment)) {
        commentsFilled += 1;
        await dom.randomDelay(40, 100);
      }
    }

    if (flaggedInverted > 0) {
      warnings.push(`${flaggedInverted} negative/inverted question(s) skipped & highlighted amber.`);
    }

    const shouldSubmit = forceAutoSubmit || (Boolean(options.autoSubmitSingle) && flaggedInverted === 0);
    if (shouldSubmit) {
      const submitBtn = findSubmitButton(dom);
      if (submitBtn) {
        const delayMs = Math.min(4000, Math.max(1000, Number(options.submitDelayMs) || 1800));
        const proceed = await abortableCountdown(delayMs, 'Submitting survey in', ui, signal);
        if (!proceed) {
          return { ok: false, reason: 'aborted', message: 'Submission cancelled before countdown finished.' };
        }
        submitBtn.click();
        return {
          ok: true,
          submitted: true,
          message: `Filled ${filled} rating(s), ${commentsFilled} comment(s), and submitted.`,
          stats: { filled, commentsFilled, flaggedInverted, skipped },
          warnings
        };
      }
      warnings.push('Could not locate a safe Submit button — please click Submit manually.');
    }

    return {
      ok: filled > 0 || commentsFilled > 0 || flaggedInverted > 0,
      submitted: false,
      message: `KFUEIT: filled ${filled} rating(s)${commentsFilled ? `, ${commentsFilled} comment(s)` : ''}${flaggedInverted ? `, flagged ${flaggedInverted} inverted` : ''}. Review & submit manually.`,
      stats: { filled, commentsFilled, flaggedInverted, skipped },
      warnings
    };
  } finally {
    ui.hideProgress();
    activeAbortController = null;
  }
}
/**
 * Finds pending survey links on `/dashboard/student/surveys/links`.
 */
function discoverSurveyLinks(dom) {
  const rows = Array.from(document.querySelectorAll('table tbody tr'));
  const items = [];
  const seen = new Set();

  for (const row of rows) {
    const link = row.querySelector('a[href]');
    if (!(link instanceof HTMLAnchorElement)) continue;
    const href = link.href;
    if (!href || seen.has(href)) continue;

    const rowText = dom.normalizeText(row.textContent).toLowerCase();
    if (/\b(completed|submitted|done|closed|expired)\b/.test(rowText) && !/\b(pending|start|fill|open)\b/.test(rowText)) {
      continue;
    }

    const title = dom.normalizeText(row.querySelector('td')?.textContent || link.textContent || 'Survey');
    const key = href;
    seen.add(key);
    items.push({ key, title: title.slice(0, 80), url: href, row });
  }

  return items;
}

function injectSkipCheckboxes(surveyItems) {
  for (const item of surveyItems) {
    if (item.row.querySelector('.unikit-skip-wrap')) continue;
    const targetCell = item.row.querySelector('td:last-child') || item.row.querySelector('td');
    if (!targetCell) continue;

    const label = document.createElement('label');
    label.className = 'unikit-skip-wrap';
    label.style.display = 'inline-flex';
    label.style.alignItems = 'center';
    label.style.gap = '4px';
    label.style.marginLeft = '8px';
    label.style.fontSize = '11px';
    label.style.fontWeight = '600';
    label.style.cursor = 'pointer';

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = batchSkippedKeys.has(item.key);
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) batchSkippedKeys.add(item.key);
      else batchSkippedKeys.delete(item.key);
    });

    const span = document.createElement('span');
    span.textContent = 'Skip';
    label.appendChild(checkbox);
    label.appendChild(span);
    targetCell.appendChild(label);
  }
}

function mountBatchControlBar(surveyItems, context) {
  const { storage, ui } = context;
  let host = document.getElementById(BATCH_BAR_HOST_ID);
  if (host) host.remove();

  host = document.createElement('div');
  host.id = BATCH_BAR_HOST_ID;
  host.setAttribute('data-unikit-shadow', 'true');
  host.style.margin = '12px 0';
  host.style.width = '100%';

  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = `
    .bar {
      display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px;
      padding: 12px 16px; border-radius: 12px; border: 1px solid rgba(16,185,129,0.45);
      background: #0f172a; color: #f1f5f9; font-family: system-ui, -apple-system, sans-serif;
      box-shadow: 0 8px 24px rgba(0,0,0,0.2);
    }
    .info { font-size: 13px; font-weight: 700; }
    .sub { font-size: 11px; color: #94a3b8; font-weight: 400; margin-left: 8px; }
    .btns { display: flex; gap: 8px; }
    button {
      padding: 7px 14px; border-radius: 8px; font-size: 12px; font-weight: 700; cursor: pointer;
      border: 1px solid #334155; background: #1e293b; color: #f8fafc;
    }
    .primary { background: #10b981; border-color: #34d399; color: #022c22; }
    .danger { background: rgba(239,68,68,0.16); border-color: rgba(239,68,68,0.5); color: #fca5a5; }
  `;
  shadow.appendChild(style);

  const bar = document.createElement('div');
  bar.className = 'bar';
  const info = document.createElement('div');
  info.className = 'info';
  info.textContent = `UniKit PK · ${surveyItems.length} pending survey(s)`;
  const sub = document.createElement('span');
  sub.className = 'sub';
  sub.textContent = 'Check "Skip" on any row you want excluded.';
  info.appendChild(sub);

  const btns = document.createElement('div');
  btns.className = 'btns';

  const startBtn = document.createElement('button');
  startBtn.type = 'button';
  startBtn.className = 'primary';
  startBtn.textContent = 'Start Batch Mode';
  startBtn.addEventListener('click', async () => {
    const queue = surveyItems
      .filter((item) => !batchSkippedKeys.has(item.key))
      .map((item) => ({ key: item.key, title: item.title, url: item.url, retries: 0 }));
    if (!queue.length) {
      ui.toast('No surveys selected to run (all skipped).', 'warning');
      return;
    }
    await storage.setBatchState({
      active: true,
      universityId: 'kfueit',
      dashboardUrl: location.href,
      queue,
      currentIndex: 0,
      completedCount: 0,
      failedCount: 0,
      skippedKeys: [...batchSkippedKeys],
      startedAt: Date.now(),
      maxRetries: 2
    });
    location.href = queue[0].url;
  });

  const stopBtn = document.createElement('button');
  stopBtn.type = 'button';
  stopBtn.className = 'danger';
  stopBtn.textContent = 'Stop';
  stopBtn.addEventListener('click', async () => {
    await storage.clearBatchState();
    ui.hideProgress();
    ui.toast('Batch Mode stopped.', 'info');
  });

  btns.appendChild(startBtn);
  btns.appendChild(stopBtn);
  bar.appendChild(info);
  bar.appendChild(btns);
  shadow.appendChild(bar);

  const table = document.querySelector('table');
  if (table && table.parentElement) {
    table.parentElement.insertBefore(host, table);
  } else {
    document.body.prepend(host);
  }
}

async function advanceBatchQueue(batch, storage, ui, failed = false) {
  const updated = { ...batch };
  if (failed) updated.failedCount = (updated.failedCount || 0) + 1;
  else updated.completedCount = (updated.completedCount || 0) + 1;
  updated.currentIndex = (updated.currentIndex || 0) + 1;

  if (updated.currentIndex >= updated.queue.length) {
    const elapsedSec = Math.max(1, Math.round((Date.now() - (updated.startedAt || Date.now())) / 1000));
    await storage.clearBatchState();
    ui.hideProgress();
    ui.showCompletionModal({
      title: 'Batch Surveys Completed',
      message: 'All queued KFUEIT surveys have been processed locally.',
      stats: [
        { label: 'Completed', value: updated.completedCount },
        { label: 'Skipped/Failed', value: updated.failedCount },
        { label: 'Duration', value: `${elapsedSec}s` }
      ]
    });
    if (!isSurveyLinksPage() && updated.dashboardUrl) {
      setTimeout(() => { location.href = updated.dashboardUrl; }, 2200);
    }
    return;
  }

  await storage.setBatchState(updated);
  location.href = updated.queue[updated.currentIndex].url;
}

async function handleBatchContinuation(context) {
  const { storage, survey, dom, ui, settings } = context;
  const batch = await storage.getBatchState();
  if (!batch || !batch.active || batch.universityId !== 'kfueit') return;

  if (isLoginPage(survey)) {
    await storage.clearBatchState();
    ui.hideProgress();
    ui.toast('Session expired — Batch Mode stopped safely. Please log in again.', 'error', 6000);
    return;
  }

  const currentItem = batch.queue[batch.currentIndex];
  if (!currentItem) {
    await advanceBatchQueue(batch, storage, ui, true);
    return;
  }

  if (isConfirmationPage(dom)) {
    await advanceBatchQueue(batch, storage, ui, false);
    return;
  }

  if (isSurveyLinksPage()) {
    location.href = currentItem.url;
    return;
  }

  // On a survey page during Batch Mode: fill & auto-submit with retry safeguard.
  const res = await fillActiveSurvey(settings, context, true);
  if (res.reason === 'aborted' || res.reason === 'login') {
    await storage.clearBatchState();
    ui.hideProgress();
    return;
  }

  if (!res.ok) {
    const retries = (currentItem.retries || 0) + 1;
    if (retries <= (batch.maxRetries || 2)) {
      batch.queue[batch.currentIndex].retries = retries;
      await storage.setBatchState(batch);
      ui.toast(`Retry ${retries}/${batch.maxRetries || 2} for "${currentItem.title}"…`, 'warning');
      setTimeout(() => location.reload(), 1200);
      return;
    }
    await advanceBatchQueue(batch, storage, ui, true);
    return;
  }

  // If confirmation doesn't auto-navigate within 4s, advance cleanly.
  setTimeout(async () => {
    const fresh = await storage.getBatchState();
    if (fresh && fresh.active && fresh.currentIndex === batch.currentIndex) {
      await advanceBatchQueue(fresh, storage, ui, false);
    }
  }, 4000);
}

/**
 * Extracts course code & title from a `/dashboard/student/course/<uuid>` page.
 */
function extractCourseMeta(doc, url, dom) {
  const heading = doc.querySelector('h1, h2, h3, .page-title, .course-title');
  const rawTitle = dom.normalizeText(heading?.textContent || doc.title || 'Course');
  const codeMatch = rawTitle.match(/\b([A-Z]{2,6}[\s-]?\d{3,4}[A-Z]?)\b/);
  return {
    code: codeMatch ? codeMatch[1].replace(/\s+/g, '-') : '',
    title: rawTitle.replace(/\s*\|\s*KFUEIT.*/i, '').slice(0, 90) || 'Course',
    url
  };
}

/**
 * Finds the parent row containing portal metric cards so the full-width Safe-Bunk
 * card is injected ABOVE it (never trapped inside a narrow Bootstrap `.col-*`!).
 */
function findMetricRowAnchor() {
  const metricCandidates = Array.from(document.querySelectorAll('.card, .stat-card, .metric-card'));
  const hit = metricCandidates.find((el) => /present\s*[:\-]?\s*\d+\s*\/\s*\d+/i.test(el.textContent || ''));
  if (hit) {
    const row = hit.closest('.row');
    if (row && row.parentElement) return row;
    if (hit.parentElement) return hit;
  }
  return document.querySelector('main .container, main .container-fluid, main, .content-wrapper, .page-content') || document.body.firstElementChild;
}

/**
 * Injects the full-width Shadow DOM Safe-Bunk Predictor card on course detail pages.
 */
function renderSafeBunkCard(subject, context) {
  const { attendance, storage } = context;
  let host = document.getElementById(SAFE_BUNK_HOST_ID);
  if (host) host.remove();

  host = document.createElement('div');
  host.id = SAFE_BUNK_HOST_ID;
  host.setAttribute('data-unikit-shadow', 'true');
  host.style.display = 'block';
  host.style.width = '100%';
  host.style.margin = '12px 0 18px 0';
  host.style.gridColumn = '1 / -1';

  const shadow = host.attachShadow({ mode: 'open' });
  let threshold = context.settings.attendanceThreshold || 75;
  let leaveAsPresent = Boolean(context.settings.leaveAsPresent);
  let deltaAttend = 0;
  let deltaSkip = 0;

  const paint = () => {
    const theme = context.settings.theme === 'light' ? 'light' : 'dark';
    host.setAttribute('data-theme', theme);
    const sim = attendance.simulateWhatIf(subject, { deltaAttend, deltaSkip, threshold, leaveAsPresent });
    const m = sim.after;
    const tierColor = m.tier === 'safe' ? '#10b981' : m.tier === 'edge' ? '#f59e0b' : '#ef4444';
    const headline =
      m.tier === 'danger'
        ? `At Risk — Attend next ${m.mustAttend} class${m.mustAttend === 1 ? '' : 'es'}`
        : m.safeSkips >= 2
          ? `Safe — You can bunk ${m.safeSkips} class${m.safeSkips === 1 ? '' : 'es'}`
          : m.safeSkips === 1
            ? 'On Edge — Max 1 bunk remaining'
            : 'On Edge — Do not miss next class';

    shadow.textContent = '';
    const style = document.createElement('style');
    style.textContent = `
      :host { all: initial; display: block; width: 100%; font-family: system-ui, -apple-system, sans-serif; }
      .card {
        width: 100%; box-sizing: border-box; padding: 16px 20px; border-radius: 14px;
        border: 1px solid ${theme === 'light' ? '#cbd5e1' : '#24324d'};
        background: ${theme === 'light' ? '#ffffff' : '#0f172a'};
        color: ${theme === 'light' ? '#0f172a' : '#f1f5f9'};
        box-shadow: 0 10px 28px rgba(0,0,0,0.16);
      }
      .top { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; margin-bottom: 12px; }
      .title { font-size: 14px; font-weight: 800; }
      .badge { font-size: 11px; font-weight: 700; padding: 4px 10px; border-radius: 9999px; background: ${tierColor}22; color: ${tierColor}; border: 1px solid ${tierColor}66; }
      .bar-wrap { position: relative; height: 10px; border-radius: 9999px; background: ${theme === 'light' ? '#e2e8f0' : '#1e293b'}; overflow: visible; margin: 10px 0 14px; }
      .bar-fill { height: 100%; border-radius: 9999px; width: ${Math.min(100, m.percentage)}%; background: ${tierColor}; transition: width 180ms ease; }
      .marker { position: absolute; top: -4px; bottom: -4px; left: ${threshold}%; width: 2px; background: ${theme === 'light' ? '#0f172a' : '#f8fafc'}; }
      .chips { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; }
      .chip { padding: 5px 10px; border-radius: 8px; font-size: 11.5px; font-weight: 600; background: ${theme === 'light' ? '#f1f5f9' : '#131c31'}; border: 1px solid ${theme === 'light' ? '#e2e8f0' : '#24324d'}; }
      .controls { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; padding-top: 10px; border-top: 1px solid ${theme === 'light' ? '#e2e8f0' : '#1e293b'}; }
      .group { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
      button {
        padding: 5px 10px; border-radius: 7px; font-size: 11.5px; font-weight: 700; cursor: pointer;
        border: 1px solid ${theme === 'light' ? '#cbd5e1' : '#334155'};
        background: ${theme === 'light' ? '#f8fafc' : '#1e293b'};
        color: ${theme === 'light' ? '#0f172a' : '#e2e8f0'};
      }
      button.active { background: #10b981; border-color: #34d399; color: #022c22; }
      .sim-note { font-size: 11px; color: ${theme === 'light' ? '#475569' : '#94a3b8'}; }
    `;
    shadow.appendChild(style);

    const card = document.createElement('div');
    card.className = 'card';

    const top = document.createElement('div');
    top.className = 'top';
    const title = document.createElement('div');
    title.className = 'title';
    title.textContent = `UniKit Safe-Bunk Predictor · ${m.percentage}%${deltaAttend || deltaSkip ? ` (${sim.deltaPercentage >= 0 ? '+' : ''}${sim.deltaPercentage}%)` : ''}`;
    const badge = document.createElement('span');
    badge.className = 'badge';
    badge.textContent = headline;
    top.appendChild(title);
    top.appendChild(badge);

    const barWrap = document.createElement('div');
    barWrap.className = 'bar-wrap';
    const barFill = document.createElement('div');
    barFill.className = 'bar-fill';
    const marker = document.createElement('div');
    marker.className = 'marker';
    marker.title = `Target threshold: ${threshold}%`;
    barWrap.appendChild(barFill);
    barWrap.appendChild(marker);

    const chips = document.createElement('div');
    chips.className = 'chips';
    for (const label of [
      `Present: ${subject.present}`,
      `Absent: ${subject.absent}`,
      `Leave: ${subject.leave}`,
      `Total: ${subject.total}`,
      `Source: ${subject.source}`
    ]) {
      const c = document.createElement('span');
      c.className = 'chip';
      c.textContent = label;
      chips.appendChild(c);
    }

    const controls = document.createElement('div');
    controls.className = 'controls';

    const threshGroup = document.createElement('div');
    threshGroup.className = 'group';
    for (const preset of attendance.THRESHOLD_PRESETS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = `${preset}%`;
      if (preset === threshold) b.className = 'active';
      b.addEventListener('click', () => {
        threshold = preset;
        storage.updateSettings({ attendanceThreshold: preset }).catch(() => {});
        paint();
      });
      threshGroup.appendChild(b);
    }

    const leaveBtn = document.createElement('button');
    leaveBtn.type = 'button';
    leaveBtn.textContent = `Leave = Present: ${leaveAsPresent ? 'ON' : 'OFF'}`;
    if (leaveAsPresent) leaveBtn.className = 'active';
    leaveBtn.addEventListener('click', () => {
      leaveAsPresent = !leaveAsPresent;
      storage.updateSettings({ leaveAsPresent }).catch(() => {});
      paint();
    });
    threshGroup.appendChild(leaveBtn);

    const simGroup = document.createElement('div');
    simGroup.className = 'group';
    const simAttend = document.createElement('button');
    simAttend.type = 'button';
    simAttend.textContent = `+1 Attend (${deltaAttend})`;
    simAttend.addEventListener('click', () => { deltaAttend += 1; paint(); });
    const simSkip = document.createElement('button');
    simSkip.type = 'button';
    simSkip.textContent = `+1 Skip (${deltaSkip})`;
    simSkip.addEventListener('click', () => { deltaSkip += 1; paint(); });
    const simReset = document.createElement('button');
    simReset.type = 'button';
    simReset.textContent = 'Reset';
    simReset.addEventListener('click', () => { deltaAttend = 0; deltaSkip = 0; paint(); });
    simGroup.appendChild(simAttend);
    simGroup.appendChild(simSkip);
    simGroup.appendChild(simReset);

    controls.appendChild(threshGroup);
    controls.appendChild(simGroup);

    card.appendChild(top);
    card.appendChild(barWrap);
    card.appendChild(chips);
    card.appendChild(controls);
    shadow.appendChild(card);
  };

  paint();

  const anchor = findMetricRowAnchor();
  if (anchor && anchor.parentElement && anchor !== document.body) {
    anchor.parentElement.insertBefore(host, anchor);
  } else {
    document.body.prepend(host);
  }
}

async function handleCourseDetailPage(context) {
  const { attendance, storage, dom } = context;
  const parsed = attendance.parseSubjectAttendance(document);
  if (!parsed) return;

  const meta = extractCourseMeta(document, location.href, dom);
  const courseKey = attendance.normalizeCourseKey(meta);
  const record = {
    courseKey,
    universityId: 'kfueit',
    code: meta.code,
    title: meta.title,
    url: meta.url,
    ...parsed
  };

  await storage.upsertAttendanceSubject(record);
  renderSafeBunkCard(record, context);
}

function getCourseLinksOnPage(dom) {
  const links = Array.from(document.querySelectorAll('a[href*="/dashboard/student/course/"]'));
  const unique = [];
  const seen = new Set();
  for (const link of links) {
    if (!(link instanceof HTMLAnchorElement)) continue;
    try {
      const u = new URL(link.href, location.origin);
      if (u.origin !== location.origin) continue;
      if (!KFUEIT_ROUTES.courseDetail.test(u.pathname)) continue;
      if (seen.has(u.href)) continue;
      seen.add(u.href);
      unique.push({ url: u.href, title: dom.normalizeText(link.textContent || 'Course'), el: link });
    } catch (_err) {
      // Ignore malformed hrefs.
    }
  }
  return unique;
}

function paintInlineCoursePills(links, cache, context) {
  const { attendance, settings } = context;
  const threshold = settings.attendanceThreshold || 75;
  const leaveAsPresent = Boolean(settings.leaveAsPresent);

  for (const item of links) {
    const existing = item.el.parentElement?.querySelector('.unikit-inline-att-pill');
    if (existing) existing.remove();

    const key = attendance.normalizeCourseKey({ url: item.url, title: item.title });
    const record = cache[key] || Object.values(cache).find((r) => r && r.url === item.url);
    if (!record) continue;

    const m = attendance.calculateSafeBunk({ ...record, threshold, leaveAsPresent });
    const color = m.tier === 'safe' ? '#10b981' : m.tier === 'edge' ? '#f59e0b' : '#ef4444';

    const pill = document.createElement('span');
    pill.className = 'unikit-inline-att-pill';
    pill.textContent = `${m.percentage}% · ${m.tier === 'danger' ? `-${m.mustAttend}` : `+${m.safeSkips}`}`;
    pill.title =
      m.tier === 'danger'
        ? `Attend next ${m.mustAttend} class(es) to reach ${threshold}%`
        : `Safe to skip ${m.safeSkips} class(es) at ${threshold}%`;
    pill.style.display = 'inline-block';
    pill.style.marginLeft = '8px';
    pill.style.padding = '2px 7px';
    pill.style.borderRadius = '9999px';
    pill.style.fontSize = '11px';
    pill.style.fontWeight = '700';
    pill.style.color = color;
    pill.style.backgroundColor = `${color}20`;
    pill.style.border = `1px solid ${color}66`;
    pill.style.verticalAlign = 'middle';
    item.el.insertAdjacentElement('afterend', pill);
  }
}

/**
 * Polite Auto-Sync: same-origin fetch, max 2 concurrent workers, 300ms delay,
 * login/429 guard, and emergency Stop via AbortController.
 */
async function syncAllCourseAttendance(links, context) {
  const { attendance, storage, survey, ui, dom } = context;
  if (!links.length) {
    return { ok: false, message: 'No KFUEIT course links found on this page.' };
  }

  activeAbortController = new AbortController();
  const { signal } = activeAbortController;
  let completed = 0;
  let synced = 0;
  let abortedReason = null;
  let cursor = 0;
  const collected = [];

  const updateProgress = () => {
    ui.showProgress(`Syncing attendance ${completed}/${links.length}…`, () => {
      activeAbortController?.abort();
    });
  };
  updateProgress();

  async function worker() {
    while (cursor < links.length && !signal.aborted && !abortedReason) {
      const idx = cursor++;
      const item = links[idx];
      try {
        const resp = await fetch(item.url, { credentials: 'same-origin', signal });
        if (resp.status === 429) {
          abortedReason = 'Rate limited (HTTP 429). Sync paused safely.';
          activeAbortController?.abort();
          break;
        }
        if (!resp.ok) {
          completed += 1;
          updateProgress();
          continue;
        }
        const html = await resp.text();
        const doc = new DOMParser().parseFromString(html, 'text/html');
        if (
          survey.isLoginOrSessionExpired({
            url: resp.url || item.url,
            bodyText: doc.body?.textContent?.slice(0, 1000) || '',
            hasPasswordInput: Boolean(doc.querySelector('input[type="password"]'))
          })
        ) {
          abortedReason = 'Session expired during sync. Please log in again.';
          activeAbortController?.abort();
          break;
        }

        const parsed = attendance.parseSubjectAttendance(doc);
        if (parsed) {
          const meta = extractCourseMeta(doc, item.url, dom);
          const courseKey = attendance.normalizeCourseKey({ code: meta.code, url: item.url, title: meta.title || item.title });
          collected.push({
            courseKey,
            universityId: 'kfueit',
            code: meta.code,
            title: meta.title || item.title,
            url: item.url,
            ...parsed
          });
          synced += 1;
        }
      } catch (err) {
        if (signal.aborted) break;
      } finally {
        completed += 1;
        updateProgress();
        if (cursor < links.length && !signal.aborted) {
          await dom.sleep(300);
        }
      }
    }
  }

  try {
    await Promise.all([worker(), worker()]);
    if (collected.length > 0) {
      const updatedCache = await storage.upsertAttendanceBatch(collected);
      paintInlineCoursePills(links, updatedCache, context);
    }
    if (abortedReason) {
      return { ok: false, message: abortedReason };
    }
    if (signal.aborted) {
      return { ok: false, message: `Sync stopped after caching ${synced} subject(s).` };
    }
    return {
      ok: synced > 0,
      message: `Synced ${synced}/${links.length} KFUEIT subject(s) locally.`
    };
  } finally {
    ui.hideProgress();
    activeAbortController = null;
  }
}

function mountSyncControlBar(links, context) {
  const { storage, ui } = context;
  let host = document.getElementById(SYNC_BAR_HOST_ID);
  if (host) host.remove();

  host = document.createElement('div');
  host.id = SYNC_BAR_HOST_ID;
  host.setAttribute('data-unikit-shadow', 'true');
  host.style.margin = '12px 0';
  host.style.width = '100%';

  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = `
    .bar {
      display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px;
      padding: 10px 16px; border-radius: 12px; border: 1px solid rgba(16,185,129,0.4);
      background: #0f172a; color: #f1f5f9; font-family: system-ui, -apple-system, sans-serif;
    }
    .title { font-size: 12.5px; font-weight: 700; }
    .btns { display: flex; gap: 8px; }
    button {
      padding: 6px 12px; border-radius: 8px; font-size: 11.5px; font-weight: 700; cursor: pointer;
      border: 1px solid #334155; background: #1e293b; color: #e2e8f0;
    }
    .primary { background: #10b981; border-color: #34d399; color: #022c22; }
  `;
  shadow.appendChild(style);

  const bar = document.createElement('div');
  bar.className = 'bar';
  const title = document.createElement('div');
  title.className = 'title';
  title.textContent = `UniKit Safe-Bunk · ${links.length} course(s) detected`;

  const btns = document.createElement('div');
  btns.className = 'btns';
  const syncBtn = document.createElement('button');
  syncBtn.type = 'button';
  syncBtn.className = 'primary';
  syncBtn.textContent = 'Sync All Attendance';
  syncBtn.addEventListener('click', async () => {
    syncBtn.disabled = true;
    const res = await syncAllCourseAttendance(links, context);
    ui.toast(res.message, res.ok ? 'success' : 'warning');
    syncBtn.disabled = false;
  });

  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.textContent = 'Clear Cache';
  clearBtn.addEventListener('click', async () => {
    await storage.clearAttendanceCache('kfueit');
    document.querySelectorAll('.unikit-inline-att-pill').forEach((el) => el.remove());
    ui.toast('Cleared cached KFUEIT attendance.', 'info');
  });

  btns.appendChild(syncBtn);
  btns.appendChild(clearBtn);
  bar.appendChild(title);
  bar.appendChild(btns);
  shadow.appendChild(bar);

  const firstListParent = links[0]?.el.closest('table, .row, .list-group, section, main') || document.body.firstElementChild;
  if (firstListParent && firstListParent.parentElement && firstListParent !== document.body) {
    firstListParent.parentElement.insertBefore(host, firstListParent);
  } else {
    document.body.prepend(host);
  }
}

async function handleCourseListPage(context) {
  const { dom, storage } = context;
  const links = getCourseLinksOnPage(dom);
  if (!links.length) return;
  const cache = await storage.getAttendanceCache();
  paintInlineCoursePills(links, cache, context);
  mountSyncControlBar(links, context);
}

const kfueitAdapter = {
  id: 'kfueit',
  name: 'Khwaja Fareed University of Engineering & Information Technology',
  domains: ['kfueit.edu.pk'],
  features: {
    autoSurvey: true,
    attendanceCalculator: true,
    cleanExport: true
  },

  detectPage() {
    if (isSurveyLinksPage()) {
      return { pageType: 'survey', label: 'Survey Links', supportedActions: ['autoSurvey', 'cleanExport'] };
    }
    if (isCourseDetailPage()) {
      return { pageType: 'attendance', label: 'Course Attendance', supportedActions: ['attendanceCalculator', 'cleanExport'] };
    }
    if (isSurveyHost() || /survey|evaluation|qec|feedback/i.test(location.pathname)) {
      return { pageType: 'survey', label: 'Survey Form', supportedActions: ['autoSurvey', 'cleanExport'] };
    }
    if (document.querySelector('a[href*="/dashboard/student/course/"]')) {
      return { pageType: 'attendance', label: 'Course List', supportedActions: ['attendanceCalculator', 'cleanExport'] };
    }
    return { pageType: 'portal', label: 'KFUEIT Portal', supportedActions: ['autoSurvey', 'attendanceCalculator', 'cleanExport'] };
  },

  async onLoad(context) {
    await handleBatchContinuation(context);

    if (isSurveyLinksPage()) {
      const items = discoverSurveyLinks(context.dom);
      if (items.length > 0) {
        injectSkipCheckboxes(items);
        mountBatchControlBar(items, context);
      }
      return;
    }

    if (isCourseDetailPage()) {
      await handleCourseDetailPage(context);
      return;
    }

    await handleCourseListPage(context);
  },

  async onRouteChange(context) {
    if (isCourseDetailPage() && !document.getElementById(SAFE_BUNK_HOST_ID)) {
      await handleCourseDetailPage(context);
    } else if (isSurveyLinksPage() && !document.getElementById(BATCH_BAR_HOST_ID)) {
      const items = discoverSurveyLinks(context.dom);
      if (items.length > 0) {
        injectSkipCheckboxes(items);
        mountBatchControlBar(items, context);
      }
    }
  },

  async onSettingsChange(context) {
    if (isCourseDetailPage()) {
      await handleCourseDetailPage(context);
    } else {
      const links = getCourseLinksOnPage(context.dom);
      if (links.length) {
        const cache = await context.storage.getAttendanceCache();
        paintInlineCoursePills(links, cache, context);
      }
    }
  },

  async stop(context) {
    if (activeAbortController) {
      activeAbortController.abort();
      activeAbortController = null;
    }
    await context.storage.clearBatchState();
    context.ui.hideProgress();
    context.ui.toast('Stopped active UniKit PK run.', 'info');
    return { ok: true, message: 'Stopped active run.' };
  },

  async run(featureName, options, context) {
    const { dom, attendance, storage, ui } = context;

    if (featureName === 'cleanExport') {
      dom.cleanPrint(['.main-sidebar', '.sidebar-menu', '.main-header', '.navbar', '.breadcrumb', `#${SAFE_BUNK_HOST_ID}`, `#${BATCH_BAR_HOST_ID}`, `#${SYNC_BAR_HOST_ID}`]);
      return { ok: true, message: 'Prepared clean print/PDF view.' };
    }

    if (featureName === 'autoSurvey') {
      if (isSurveyLinksPage()) {
        const items = discoverSurveyLinks(dom);
        if (!items.length) {
          return { ok: false, message: 'No pending surveys found on this dashboard page.' };
        }
        injectSkipCheckboxes(items);
        mountBatchControlBar(items, context);
        const queue = items
          .filter((item) => !batchSkippedKeys.has(item.key))
          .map((item) => ({ key: item.key, title: item.title, url: item.url, retries: 0 }));
        if (!queue.length) {
          return { ok: false, message: 'All surveys are marked Skip.' };
        }
        await storage.setBatchState({
          active: true,
          universityId: 'kfueit',
          dashboardUrl: location.href,
          queue,
          currentIndex: 0,
          completedCount: 0,
          failedCount: 0,
          skippedKeys: [...batchSkippedKeys],
          startedAt: Date.now(),
          maxRetries: 2
        });
        location.href = queue[0].url;
        return { ok: true, message: `Starting Batch Mode (${queue.length} surveys)…` };
      }

      return fillActiveSurvey(options, context, false);
    }

    if (featureName === 'attendanceCalculator') {
      if (isCourseDetailPage()) {
        await handleCourseDetailPage(context);
        return { ok: true, message: 'Updated Safe-Bunk predictor card & cached subject.' };
      }

      const links = getCourseLinksOnPage(dom);
      if (links.length > 0) {
        return syncAllCourseAttendance(links, context);
      }

      const cache = await storage.getAttendanceCache();
      const sorted = attendance.sortSubjectsWorstFirst(
        Object.values(cache),
        options.attendanceThreshold || 75,
        Boolean(options.leaveAsPresent)
      );
      if (!sorted.length) {
        return { ok: false, message: 'No attendance data found here. Visit a course page or course list first.' };
      }
      ui.showAttendanceModal(
        sorted.map((s) => ({ course: s.title, ...s.metrics })),
        'KFUEIT Safe-Bunk Summary',
        options.attendanceThreshold || 75
      );
      return { ok: true, message: `Loaded ${sorted.length} cached subject(s).` };
    }

    return { ok: false, message: `Unsupported KFUEIT feature: ${featureName}` };
  }
};

export default kfueitAdapter;