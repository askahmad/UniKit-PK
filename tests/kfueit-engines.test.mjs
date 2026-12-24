import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const survey = require('../core/survey-engine.js');
const attendance = require('../core/attendance-engine.js');

/**
 * Tiny DOM shim sufficient for testing parser priority logic without external deps.
 */
function makeMockElement({ textContent = '', tagName = 'DIV', children = [], queryMap = {} }) {
  return {
    tagName,
    textContent,
    children,
    querySelector(sel) {
      return (queryMap[sel] && queryMap[sel][0]) || null;
    },
    querySelectorAll(sel) {
      return queryMap[sel] || [];
    }
  };
}

test('rating label scorer handles normal, reversed, and numeric Likert scales', () => {
  assert.equal(survey.scoreOptionLabel('Strongly Disagree'), 1);
  assert.equal(survey.scoreOptionLabel('Disagree'), 2);
  assert.equal(survey.scoreOptionLabel('Neutral'), 3);
  assert.equal(survey.scoreOptionLabel('Agree'), 4);
  assert.equal(survey.scoreOptionLabel('Strongly Agree'), 5);
  assert.equal(survey.scoreOptionLabel('5'), 5);
  assert.equal(survey.scoreOptionLabel('1 - Very Poor'), 1);

  const normalOptions = [
    { label: 'Strongly Disagree', value: '1' },
    { label: 'Disagree', value: '2' },
    { label: 'Neutral', value: '3' },
    { label: 'Agree', value: '4' },
    { label: 'Strongly Agree', value: '5' }
  ];
  assert.equal(survey.selectBestOptionIndex(normalOptions, 5), 4);
  assert.equal(survey.selectBestOptionIndex(normalOptions, 4), 3);

  const reversedOptions = [...normalOptions].reverse();
  assert.equal(survey.selectBestOptionIndex(reversedOptions, 5), 0);
  assert.equal(survey.selectBestOptionIndex(reversedOptions, 4), 1);

  const numericUnlabeled = [
    { label: '5', value: '5' },
    { label: '4', value: '4' },
    { label: '3', value: '3' },
    { label: '2', value: '2' },
    { label: '1', value: '1' }
  ];
  assert.equal(survey.selectBestOptionIndex(numericUnlabeled, 5), 0);
  assert.equal(survey.selectBestOptionIndex(numericUnlabeled, 3), 2);
});

test('all 5 rating profiles produce expected distributions', () => {
  assert.equal(survey.pickTargetRating('stronglyAgree', () => 0.9), 5);
  assert.equal(survey.pickTargetRating('agreeOnly', () => 0.1), 4);
  assert.equal(survey.pickTargetRating('neutral', () => 0.5), 3);
  assert.equal(survey.pickTargetRating('naturalPositive', () => 0.2), 5);
  assert.equal(survey.pickTargetRating('naturalPositive', () => 0.8), 4);
  assert.equal(survey.pickTargetRating('balancedMix', () => 0.1), 5);
  assert.equal(survey.pickTargetRating('balancedMix', () => 0.6), 4);
  assert.equal(survey.pickTargetRating('balancedMix', () => 0.95), 3);
});

test('context-aware comment classifier routes prompts & prevents duplicates', () => {
  assert.equal(survey.classifyCommentPrompt('Suggest areas for improvement'), 'improvement');
  assert.equal(survey.classifyCommentPrompt('What did you like most / best features?'), 'bestFeatures');
  assert.equal(survey.classifyCommentPrompt('Comments about quizzes and grading'), 'assessments');
  assert.equal(survey.classifyCommentPrompt('Additional feedback'), 'general');

  const used = new Set();
  const c1 = survey.pickComment({ commentMode: 'smart', promptText: 'Any suggestions to improve?', usedComments: used, rng: () => 0 });
  const c2 = survey.pickComment({ commentMode: 'smart', promptText: 'Weaknesses or improvements?', usedComments: used, rng: () => 0 });
  assert.ok(c1 && c2);
  assert.notEqual(c1, c2);

  assert.equal(survey.pickComment({ commentMode: 'skip', promptText: 'General comments' }), null);
  assert.equal(survey.pickComment({ commentMode: 'custom', customComment: 'Great teacher!' }), 'Great teacher!');
});

test('protected text field guard blocks metadata, pre-filled, and disabled inputs', () => {
  assert.equal(survey.isProtectedTextField({ name: 'student_roll', value: '' }).protected, true);
  assert.equal(survey.isProtectedTextField({ placeholder: 'Enter CNIC', value: '' }).protected, true);
  assert.equal(survey.isProtectedTextField({ labelText: 'General feedback', value: 'Already written' }).protected, true);
  assert.equal(survey.isProtectedTextField({ labelText: 'Comments', disabled: true }).protected, true);
  assert.equal(survey.isProtectedTextField({ type: 'password', value: '' }).protected, true);
  assert.equal(survey.isProtectedTextField({ name: 'comments', placeholder: 'Your thoughts', labelText: 'Course feedback', value: '' }).protected, false);
});

test('login/session expiry guard detects auth redirects and expired messages', () => {
  assert.equal(survey.isLoginOrSessionExpired({ url: 'https://my.kfueit.edu.pk/login' }), true);
  assert.equal(survey.isLoginOrSessionExpired({ hasPasswordInput: true }), true);
  assert.equal(survey.isLoginOrSessionExpired({ bodyText: 'Your session has expired. Please log in again.' }), true);
  assert.equal(survey.isLoginOrSessionExpired({ url: 'https://my.kfueit.edu.pk/dashboard/student/surveys/links', bodyText: 'Pending Surveys' }), false);
});

test('exact integer Safe-Bunk engine avoids floating-point bugs', () => {
  // 24 / 30 = 80% @75%: safeSkips = floor((2400 - 2250)/75) = 2 -> safe
  const safe = attendance.calculateSafeBunk({ present: 24, absent: 6, leave: 0, threshold: 75 });
  assert.equal(safe.percentage, 80);
  assert.equal(safe.safeSkips, 2);
  assert.equal(safe.mustAttend, 0);
  assert.equal(safe.tier, 'safe');

  // 21 / 28 = 75% @75%: safeSkips = 0 -> edge
  const edge = attendance.calculateSafeBunk({ present: 21, absent: 7, leave: 0, threshold: 75 });
  assert.equal(edge.percentage, 75);
  assert.equal(edge.safeSkips, 0);
  assert.equal(edge.tier, 'edge');

  // 20 / 30 = 66.7% @75%: mustAttend = ceil((2250 - 2000)/25) = 10 -> danger
  const danger = attendance.calculateSafeBunk({ present: 20, absent: 10, leave: 0, threshold: 75 });
  assert.equal(danger.percentage, 66.7);
  assert.equal(danger.mustAttend, 10);
  assert.equal(danger.tier, 'danger');

  // Leave=Present toggle flips 20P/8A/2L (30 total) from danger to edge/safe
  const leaveOff = attendance.calculateSafeBunk({ present: 21, absent: 7, leave: 2, threshold: 75, leaveAsPresent: false });
  const leaveOn = attendance.calculateSafeBunk({ present: 21, absent: 7, leave: 2, threshold: 75, leaveAsPresent: true });
  assert.equal(leaveOff.tier, 'danger');
  assert.equal(leaveOn.effectivePresent, 23);
  assert.equal(leaveOn.tier, 'edge');
});

test('What-If simulation projects exact updated percentage and delta', () => {
  const sim = attendance.simulateWhatIf(
    { present: 24, absent: 6, leave: 0, total: 30 },
    { deltaSkip: 2, threshold: 75 }
  );
  assert.equal(sim.before.percentage, 80);
  assert.equal(sim.after.percentage, 75);
  assert.equal(sim.deltaPercentage, -5);
  assert.equal(sim.after.tier, 'edge');
});

test('course deduplication and worst-first sorting work accurately', () => {
  assert.equal(
    attendance.normalizeCourseKey({ code: 'CS-301', url: 'https://my.kfueit.edu.pk/dashboard/student/course/abc-123' }),
    'cs-301'
  );
  assert.equal(
    attendance.normalizeCourseKey({ title: 'Operating Systems SE302', url: 'https://my.kfueit.edu.pk/dashboard/student/course/xyz' }),
    'se-302'
  );
  assert.equal(
    attendance.normalizeCourseKey({ url: 'https://my.kfueit.edu.pk/dashboard/student/course/11111111-2222-3333/' }),
    '/dashboard/student/course/11111111-2222-3333'
  );

  const sorted = attendance.sortSubjectsWorstFirst([
    { title: 'Safe Course', present: 28, total: 30 },
    { title: 'Danger Course', present: 15, total: 30 },
    { title: 'Edge Course', present: 21, total: 28 }
  ], 75);
  assert.deepEqual(sorted.map((s) => s.title), ['Danger Course', 'Edge Course', 'Safe Course']);
});

test('KFUEIT priority parser picks metric card first and ignores sessional/marks noise', () => {
  const noisyCard = makeMockElement({ textContent: 'Sessional Marks Present 18 / 25 quiz' });
  const realCard = makeMockElement({ textContent: 'Attendance: Present 24 / 30 classes' });
  const doc1 = makeMockElement({
    queryMap: {
      '.card, .metric-card, .stat-card, [class*="col-"], section, div': [noisyCard, realCard]
    }
  });
  const res1 = attendance.parseSubjectAttendance(doc1);
  assert.deepEqual(res1, { present: 24, absent: 6, leave: 0, total: 30, source: 'metric-card' });

  // Priority 2: Attendance Logs table
  const makeRow = (status) => makeMockElement({ queryMap: { td: [makeMockElement({ textContent: '2026-12-01' }), makeMockElement({ textContent: status })] } });
  const logsTable = makeMockElement({
    queryMap: {
      thead: [makeMockElement({ textContent: 'Date Attendance Status' })],
      'tbody tr, tr': [makeRow('Present'), makeRow('Present'), makeRow('Absent'), makeRow('Leave')]
    }
  });
  const doc2 = makeMockElement({
    queryMap: {
      '.card, .metric-card, .stat-card, [class*="col-"], section, div': [],
      table: [logsTable]
    }
  });
  const res2 = attendance.parseSubjectAttendance(doc2);
  assert.deepEqual(res2, { present: 2, absent: 1, leave: 1, total: 4, source: 'logs-table' });
});