// public/schedules.js: Save in the dialog, and what is said about a run that
// did not start.

const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load } = require('../test-support/source-cut');

const FILE = 'public/schedules.js';
const settle = () => new Promise(resolve => setImmediate(resolve));

test('Save pressed again while the first one is under way creates one schedule', async () => {
  const created = [];
  const errors = [];
  let answer;
  const field = { value: 'x', checked: true };
  const context = load(cut(FILE, '  let saving = false;', "  dialog.querySelector('.new-session-cancel-btn').onclick = leave;"), {
    file: FILE,
    globals: {
      configRequest: null, configReady: true, configs: {}, editing: false, isProject: false, projectId: null, cwd: '/p', schedule: null,
      dialog: { isConnected: true, querySelector: () => field },
      keepConfiguration() {}, currentTiming: () => ({ every: 'day' }), showError: (text) => errors.push(text),
      close() {}, refreshSchedules: async () => {},
      window: { api: { createSchedule: (spec) => { created.push(spec); return new Promise(resolve => { answer = resolve; }); } } },
    },
  });
  context.save();
  context.save();
  await settle();
  context.save();
  await settle();
  assert.equal(created.length, 1);
  answer({ error: 'Give the task a name.' });
  await settle();
  assert.deepEqual(errors, ['Give the task a name.']);
  context.save();
  await settle();
  assert.equal(created.length, 2, 'after a refusal it can be saved again');
});

/** The launch half of the file. `launched` is what launchNewSession does. */
function page(launched) {
  const h = { asked: [], said: [], reported: [], notes: [], went: [], due: null, entry: {} };
  const context = load(cut(FILE, '// --- Launching ---', 'async function toggleScheduleEnabled(schedule) {') + cut(FILE, '// --- Wiring ---'), {
    file: FILE,
    globals: {
      SessionConfig: { resolveOptions: () => ({}) }, launchNewSession: async () => launched(), openSessions: new Map([['session-id', h.entry]]), sayFailure: (what, err) => h.said.push(`${what}. ${err.message}`), console: { error() {} },
      showStatusNote: (note) => h.notes.push(note), clearStatusNote: (key) => { h.notes = h.notes.filter((note) => note.key !== key); }, sessionMap: new Map([['session-id', { sessionId: 'session-id' }]]), goToSession: (to) => h.went.push(to.session.sessionId),
      window: { api: {
        getEffectiveSettings: async () => ({}), startScheduleRun: async (...args) => { h.asked.push(args); return LAUNCH; },
        onScheduleDue: (fn) => { h.due = fn; }, reportScheduleNotStarted: (...args) => h.reported.push(args),
      } },
    },
  });
  h.runNow = (makesUp) => context.runScheduleNow(LAUNCH.schedule, makesUp);
  return h;
}
const LAUNCH = { schedule: { id: 's', name: 'Digest', prompt: 'p' }, target: { projectPath: '/p' }, runtime: 'claude', runId: 'r' };

test('a due run whose terminal did not open is reported, without a box over the page', async () => {
  for (const [launched, why] of [[() => null, /terminal could not be opened/], [() => { throw new Error('no reply'); }, /no reply/]]) {
    const h = page(launched);
    h.due(LAUNCH);
    await settle();
    assert.equal(h.reported.length, 1);
    assert.equal(h.reported[0][0], 'Digest');
    assert.match(h.reported[0][1], why);
    assert.equal(h.reported[0][2], 'r');
    assert.deepEqual(h.said, []);
  }
  const fine = page(() => 'session-id');
  fine.due(LAUNCH);
  await settle();
  assert.deepEqual(fine.reported, []);
  fine.entry.onNotStarted('error code: 193');
  assert.equal(fine.reported.length, 1, 'Windows refused the program after the terminal had opened');
  assert.match(fine.reported[0][1], /terminal could not be opened/);
});

test('Run now says so when the terminal did not open', async () => {
  const h = page(() => null);
  await h.runNow('missed');
  assert.deepEqual(h.asked, [['s', 'missed']]);
  assert.deepEqual(h.reported.map(([, , run, isTold]) => [run, isTold]), [['r', true]], 'the run has its reason, without a second notice');
  assert.equal(h.said.length, 1);
  assert.match(h.said[0], /Digest.*terminal could not be opened/);
});

test('Run now says that it started and leads to its session; a run that was due says nothing', async () => {
  const h = page(() => 'session-id');
  await h.runNow();
  assert.deepEqual(h.notes.map(({ text, action }) => [text, action.label]), [['“Digest” started.', 'Show']]);
  h.notes[0].action.run();
  assert.deepEqual(h.went, ['session-id']);
  h.entry.onNotStarted();
  assert.deepEqual(h.notes, [], 'it did not start after all');
  const due = page(() => 'session-id');
  due.due(LAUNCH);
  await settle();
  assert.deepEqual(due.notes, []);
});

test('the menu of a project lists every task under its track, whatever it is called, and ends with the page of all', () => {
  let shown;
  const context = load(cut(FILE, 'const allSchedulesItem = ', '/** Tint and badge for a clock button'), {
    file: FILE,
    globals: {
      PICONS: { clock() {}, pencil() {}, play() {}, check() {}, trash() {}, plus() {} }, window: {},
      schedulePauseLabel: () => '', scheduleNextRunLabel: () => '', describeTiming: () => '',
      schedulesForProject: (project) => project.schedules, schedulesForFolder: () => [], showContextMenu: (items) => { shown = items; },
    },
  });
  const task = (name, trackId = null) => ({ id: name, name, trackId, enabled: true });
  context.showProjectScheduleMenu({ id: 'p', tracks: [{ id: 't', name: 'Lamps' }], schedules: [task('All scheduled backups'), task('New scheduled thing', 't')] });
  assert.deepEqual(Array.from(shown, (item) => item.head || item.label || '-'),
    ['General', 'All scheduled backups', 'Lamps', 'New scheduled thing', '-', 'New scheduled task…', 'All scheduled tasks']);
});

test('the button "Scheduled tasks" of a project opens its menu, also when there is none yet', () => {
  let shown = null;
  let dialogs = 0;
  const context = load(cut(FILE, 'const allSchedulesItem = ', '/** Tint and badge for a clock button'), {
    file: FILE,
    globals: { PICONS: { clock() {}, plus() {} }, window: {}, schedulesForProject: () => [], showContextMenu: (items) => { shown = items; }, showScheduleDialog: () => { dialogs++; } },
  });
  context.showProjectScheduleMenu({ id: 'p', tracks: [] });
  assert.deepEqual([Array.from(shown, (item) => item.label || '-'), dialogs], [['New scheduled task…', 'All scheduled tasks'], 0]);
});
