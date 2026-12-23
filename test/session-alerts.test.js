'use strict';
// public/session-alerts.js: which sessions are told of outside the app, and that
// the voice (public/speech.js) goes by the same answer.

const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load } = require('../test-support/source-cut');
const { projectSnoozed } = require('../public/snooze');

const ALERTS = cut('public/session-alerts.js', '// Tells the user outside the app');
const QUEUE = cut('public/voice-queue.js', '// One voice for all windows');
const SPEECH = cut('public/speech.js', '// Decides what gets said, and for which session.');

const later = new Date(Date.now() + 3600000).toISOString();
const PROJECTS = { calm: { name: 'Calm', snoozedUntil: later }, woke: { name: 'Woke', snoozedUntil: '2020-01-01T00:00:00.000Z' } };

function boot({ focused = false, hidden = false, box = { top: 0, left: 0, bottom: 10, right: 10 }, uncovered = true } = {}) {
  const sent = [];
  const spoken = [];
  const store = { speechEnabled: 'true', speechMutedSessions: '["muted"]' };
  const sessions = [
    { sessionId: 'plain', projectPath: '/work/harbor' }, { sessionId: 'muted' }, { sessionId: 'old', archived: 1 },
    { sessionId: 'aside' }, { sessionId: 'calm', project: 'calm' }, { sessionId: 'woke', project: 'woke' },
  ];
  let unshown;
  const window = {
    innerHeight: 100, innerWidth: 100,
    localStorage: { getItem: (key) => store[key] ?? null, setItem() {} },
    tts: { isAvailable: () => true, speak: (text, { onend }) => { spoken.push(text); setImmediate(onend); return true; }, cancel() {} },
    api: {
      sessionAlert: (alert) => sent.push({ ...alert }), sessionAlertSeen: (id) => sent.push(id),
      onUnshownSessionAsks: (run) => { unshown = run; },
    },
  };
  load(QUEUE, { file: 'public/voice-queue.js', globals: { window, setTimeout, clearTimeout } });
  load(SPEECH, { file: 'public/speech.js', globals: { window, isSessionSetAside: (id) => id === 'aside' } });
  load(ALERTS, {
    file: 'public/session-alerts.js',
    globals: {
      window, projectSnoozed, Date, isSessionSetAside: (id) => id === 'aside',
      document: { hasFocus: () => focused, hidden },
      sessionMap: new Map(sessions.map((s) => [s.sessionId, s])),
      openSessions: new Map(sessions.map((s) => [s.sessionId, { element: { getBoundingClientRect: () => box } }])),
      isTerminalUncovered: () => uncovered,
      sessionNameOf: (id) => `Name ${id}`,
      projectForSession: (s) => (s.project ? { project: PROJECTS[s.project] } : null),
      pathBasename: (p) => String(p || '').split('/').pop(),
    },
  });
  return { sent, spoken, window, alerts: window.sessionAlerts, unshown: (...args) => unshown(...args) };
}

test('muted, archived, snoozed sessions and those set aside are told of neither outside nor aloud; the others are both', async () => {
  const page = boot();
  for (const id of ['plain', 'muted', 'old', 'aside', 'calm', 'woke']) {
    page.alerts.question(id, 'Which port?');
    page.alerts.finished(id);
    page.window.speech.announceAttention(id, id, 'Claude needs your permission');
    page.window.speech.announceFinished(id, id);
  }
  assert.deepEqual(page.sent.map((a) => [a.sessionId, a.kind, a.project]),
    [['plain', 'question', 'harbor'], ['plain', 'finished', 'harbor'], ['woke', 'question', 'Woke'], ['woke', 'finished', 'Woke']]);
  while (page.spoken.length < 4) await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(page.spoken, ['plain needs permission.', 'woke needs permission.', 'plain finished.', 'woke finished.']);
});

test('nothing for a session that is visible in the focused window, also as a card of the grid', () => {
  for (const [how, told] of [
    [{ focused: true }, 0], [{ focused: false }, 1], [{ focused: true, uncovered: false }, 1], [{ focused: true, hidden: true }, 1],
    [{ focused: true, box: { top: 200, left: 0, bottom: 300, right: 10 } }, 1],
  ]) {
    const page = boot(how);
    page.alerts.question('plain', 'x');
    assert.equal(page.sent.length, told, JSON.stringify(how));
  }
});

test('looking at a session is said to main once, and only when it was told of', () => {
  const page = boot();
  page.alerts.seen('plain');
  assert.deepEqual(page.sent, []);
  page.alerts.question('plain', 'x');
  page.alerts.rekey('plain', 'next');
  page.alerts.seen('next');
  page.alerts.seen('next');
  assert.deepEqual(page.sent.slice(1), ['next']);
});

test('main can ask this window to tell of a session that none shows', () => {
  const page = boot();
  page.unshown('stranger', '');
  assert.deepEqual(page.sent, [{ sessionId: 'stranger', kind: 'question', text: 'Claude has a question for you', name: 'Name stranger', project: '' }]);
});

test('the sound is for the sessions a notification is for, and is told when the voice says it', () => {
  for (const [how, id, rings] of [[{}, 'plain', true], [{}, 'muted', false], [{}, 'aside', false], [{ focused: true }, 'plain', false]]) {
    const page = boot(how);
    const asked = [];
    page.window.questionSound = { ask: (...args) => asked.push(args) };
    page.alerts.question(id, 'x', { byVoice: true });
    page.unshown(id, 'x');
    assert.deepEqual(JSON.parse(JSON.stringify(asked)), rings ? [[id, { byVoice: true }], [id, { byVoice: false }]] : [], id);
  }
});
