#!/usr/bin/env node
/**
 * @file scripts/add-university.mjs
 * @description Zero-dependency interactive CLI generator for UniKit PK contributors.
 * Usage:
 *   node scripts/add-university.mjs
 *
 * Prompts for university metadata, scaffolds `adapters/<slug>.js` from the
 * clean standardized interface (using shared `survey` and `attendance` engines!),
 * and automatically registers the university inside `registry.json`.
 */

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const registryPath = path.join(rootDir, 'registry.json');

function toSlug(raw) {
  return String(raw || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function cleanDomain(raw) {
  const value = String(raw || '').trim().toLowerCase();
  try {
    const withProto = value.includes('://') ? value : `https://${value}`;
    const host = new URL(withProto).hostname;
    // Strip common portal subdomains so `lms.uni.edu.pk` matches all `*.uni.edu.pk` portals.
    return host.replace(/^(www|lms|cms|my|eportal|portal|qalam|survey|student)\./, '');
  } catch {
    return value.replace(/^https?:\/\//, '').split('/')[0];
  }
}

function buildAdapterSource({ slug, fullName, shortName, domain, autoSurvey, attendanceCalculator, leftIsHighest }) {
  return `/**
 * @file adapters/${slug}.js
 * @description Community adapter for ${fullName} (${shortName} — \`*.${domain}\`).
 * Scaffolded automatically via \`node scripts/add-university.mjs\`.
 *
 * QUICK TUNE: Update \`SELECTORS\` below only if your portal uses custom markup.
 * The shared \`context.survey\` and \`context.attendance\` engines handle semantic
 * Likert scoring, inverted-question safety, comment protection, and HEC 75% math!
 */

const SELECTORS = {
  surveyUrlPattern: /survey|evaluation|qec|feedback/i,
  questionRows: 'tr[data-question], .survey-question, .eval-row, table tbody tr',
  questionText: '.question-text, .q-text, td:first-child, th:first-child, legend, label',
  radioInputs: 'input[type="radio"]',
  selectInputs: 'select',
  commentFields: 'textarea',
  leftIsHighest: ${leftIsHighest ? 'true' : 'false'},
  attendanceUrlPattern: /attendance|course|present|lecture/i,
  hideOnPrint: ['.sidebar', '.navbar', '.main-header', '.breadcrumb', 'footer']
};

function extractRadioLabel(radio, dom) {
  if (radio.id) {
    const lbl = document.querySelector(\`label[for="\${CSS.escape(radio.id)}"]\`);
    if (lbl) return dom.normalizeText(lbl.textContent);
  }
  const wrapped = radio.closest('label');
  if (wrapped) return dom.normalizeText(wrapped.textContent);
  return dom.normalizeText(radio.getAttribute('aria-label') || radio.parentElement?.textContent || radio.value || '');
}

const ${slug.replace(/-/g, '_')}Adapter = {
  id: '${slug}',
  name: ${JSON.stringify(fullName)},
  domains: ['${domain}'],
  features: {
    autoSurvey: ${autoSurvey ? 'true' : 'false'},
    attendanceCalculator: ${attendanceCalculator ? 'true' : 'false'},
    cleanExport: true
  },

  detectPage() {
    const urlText = \`\${location.pathname} \${location.search}\`;
    if (this.features.autoSurvey && SELECTORS.surveyUrlPattern.test(urlText)) {
      return { pageType: 'survey', label: 'Survey Page', supportedActions: ['autoSurvey', 'cleanExport'] };
    }
    if (this.features.attendanceCalculator && SELECTORS.attendanceUrlPattern.test(urlText)) {
      return { pageType: 'attendance', label: 'Attendance', supportedActions: ['attendanceCalculator', 'cleanExport'] };
    }
    return {
      pageType: 'portal',
      label: '${shortName} Portal',
      supportedActions: [
        ...(this.features.autoSurvey ? ['autoSurvey'] : []),
        ...(this.features.attendanceCalculator ? ['attendanceCalculator'] : []),
        'cleanExport'
      ]
    };
  },

  async run(featureName, options, context) {
    const { dom, survey, attendance, ui } = context;

    if (featureName === 'cleanExport') {
      dom.cleanPrint(SELECTORS.hideOnPrint);
      return { ok: true, message: 'Opened clean print/PDF view.' };
    }

    if (featureName === 'attendanceCalculator' && attendance) {
      const parsed = attendance.parseSubjectAttendance(document);
      if (!parsed) {
        return { ok: false, message: 'No attendance data detected here. Open a course attendance page.' };
      }
      const threshold = Number(options.attendanceThreshold) || 75;
      const metrics = attendance.calculateSafeBunk({
        ...parsed,
        threshold,
        leaveAsPresent: Boolean(options.leaveAsPresent)
      });
      ui.showAttendanceModal([{ course: document.title || '${shortName} Course', ...metrics }], '${shortName} Attendance', threshold);
      return { ok: true, message: \`Attendance: \${metrics.percentage}% (\${metrics.tier}).\` };
    }

    if (featureName === 'autoSurvey') {
      dom.clearReviewFlags(document);
      const radios = Array.from(document.querySelectorAll(SELECTORS.radioInputs)).filter((el) => !el.disabled);
      const byName = new Map();
      for (const r of radios) {
        if (!r.name) continue;
        if (!byName.has(r.name)) byName.set(r.name, []);
        byName.get(r.name).push(r);
      }

      if (byName.size === 0) {
        return { ok: false, message: 'No survey questions found on this page. Update SELECTORS if needed.' };
      }

      let filled = 0;
      let flaggedInverted = 0;
      const warnings = [];

      for (const [, inputs] of byName.entries()) {
        if (inputs.length < 2) continue;
        const container = inputs[0].closest('tr, .survey-question, .form-group, fieldset') || inputs[0].parentElement;
        const promptEl = container?.querySelector(SELECTORS.questionText);
        const promptText = dom.normalizeText(promptEl ? promptEl.textContent : container?.textContent || '');

        if (options.invertedSafety && promptText) {
          const check = dom.isInvertedQuestion(promptText);
          if (check.inverted && container instanceof HTMLElement) {
            dom.flagForReview(container, check.reason || 'Possible inverted question');
            flaggedInverted += 1;
            continue;
          }
        }

        const score = survey ? survey.pickTargetRating(options.ratingProfile || 'naturalPositive') : (options.preferredRating || 5);
        const idx = survey
          ? survey.selectBestOptionIndex(inputs.map((el) => ({ label: extractRadioLabel(el, dom), value: el.value })), score)
          : (SELECTORS.leftIsHighest ? 0 : inputs.length - 1);
        const target = inputs[idx];
        if (target && dom.setChecked(target, true)) {
          filled += 1;
          await dom.randomDelay(35, 95);
        }
      }

      if (flaggedInverted > 0) {
        warnings.push(\`\${flaggedInverted} inverted question(s) highlighted amber for manual review.\`);
      }

      // SAFETY: Never auto-click final Submit buttons by default.
      return {
        ok: filled > 0 || flaggedInverted > 0,
        message: \`${shortName}: filled \${filled} item(s)\${flaggedInverted ? \`, flagged \${flaggedInverted} inverted\` : ''}. Review & submit manually.\`,
        stats: { filled, flaggedInverted },
        warnings
      };
    }

    return { ok: false, message: \`Feature "\${featureName}" is not supported yet.\` };
  }
};

export default ${slug.replace(/-/g, '_')}Adapter;
`;
}

async function main() {
  const rl = readline.createInterface({ input, output });
  try {
    console.log('\n=== UniKit PK — Add University Wizard ===\n');
    const shortName = (await rl.question('1. Short name (e.g., NUST, FAST, UET): ')).trim();
    if (!shortName) throw new Error('Short name is required.');

    const fullName = (await rl.question('2. Full university name: ')).trim() || shortName;
    const city = (await rl.question('3. City (e.g., Islamabad, Lahore): ')).trim();
    const rawDomain = await rl.question('4. Portal domain or URL (e.g., qalam.nust.edu.pk): ');
    const domain = cleanDomain(rawDomain);
    if (!domain || !domain.endsWith('.edu.pk')) {
      console.warn(`Warning: "${domain}" does not end with .edu.pk — make sure it matches manifest host_permissions.`);
    }

    const surveyAns = (await rl.question('5. Enable Auto Survey? (Y/n): ')).trim().toLowerCase();
    const autoSurvey = surveyAns !== 'n' && surveyAns !== 'no';

    let leftIsHighest = false;
    if (autoSurvey) {
      const orderAns = (await rl.question('   Is "Strongly Agree" on the LEFT side? (y/N): ')).trim().toLowerCase();
      leftIsHighest = orderAns === 'y' || orderAns === 'yes';
    }

    const attAns = (await rl.question('6. Enable Attendance / Safe-Bunk Calculator? (Y/n): ')).trim().toLowerCase();
    const attendanceCalculator = attAns !== 'n' && attAns !== 'no';

    const slug = toSlug(shortName);
    const adapterRel = `adapters/${slug}.js`;
    const adapterAbs = path.join(rootDir, adapterRel);

    if (fs.existsSync(adapterAbs)) {
      throw new Error(`Adapter already exists at ${adapterRel}. Edit it directly instead.`);
    }

    const registry = JSON.parse(fs.readFileSync(registryPath, 'utf8'));
    if (registry.universities.some((u) => u.id === slug)) {
      throw new Error(`Registry already contains id "${slug}".`);
    }

    fs.writeFileSync(
      adapterAbs,
      buildAdapterSource({ slug, fullName, shortName: shortName.toUpperCase(), domain, autoSurvey, attendanceCalculator, leftIsHighest }),
      'utf8'
    );

    registry.universities.push({
      id: slug,
      name: fullName,
      shortName: shortName.toUpperCase(),
      city,
      domains: [domain],
      adapter: adapterRel,
      status: 'community',
      features: {
        autoSurvey,
        attendanceCalculator,
        cleanExport: true
      }
    });
    registry.updatedAt = new Date().toISOString().slice(0, 10);
    fs.writeFileSync(registryPath, JSON.stringify(registry, null, 2) + '\n', 'utf8');

    console.log(`\nDone! Created:`);
    console.log(`  - ${adapterRel}`);
    console.log(`  - Registered "${slug}" (${domain}) in registry.json`);
    console.log('\nNext steps:');
    console.log('  1. Reload UniKit PK in chrome://extensions and test on your portal.');
    console.log('  2. (Optional) Tighten SELECTORS inside ' + adapterRel + '.');
    console.log(`  3. Run: git checkout -b feat/adapter-${slug} && git add ${adapterRel} registry.json && git commit -m "feat(${slug}): add university adapter" && git push`);
    console.log('  4. Open a Pull Request — GitHub Actions will auto-validate it!\n');
  } finally {
    rl.close();
  }
}

main().catch((err) => {
  console.error('\nError:', err.message);
  process.exit(1);
});