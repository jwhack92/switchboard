'use strict';
// Pin tests (relaunch work, Phase 1b): working, finished and "needs you" in the
// window, with the speech that goes with them. They record the behaviour of
// public/app.js as it is today, so that a later fix cannot change it unnoticed.
//
// Four pieces of public/app.js are cut out by marker strings and run together
// in one vm context against fakes (test-support/source-cut.js): the activity
// state with setActivity, the spoken-name rule, the notification listener and
// the busy listener. The tests drive them the way main does, through the two
// listeners. cleanDisplayName is the real one, cut from public/utils.js.
//
// Speech is a recorder in most cases, so a case shows exactly which call the
// page made. One case per pin runs the real public/speech.js against a fake
// voice, so "speaks" also means words reached the voice.

const test = require('node:test');
const assert = require('node:assert/strict');

const { cut, load, peek } = require('../test-support/source-cut');
const claude = require('../harnesses/claude');

const APP = 'public/app.js';
const SPEECH = 'public/speech.js';

const ACTIVITY = cut(APP, '// --- Activity tracking ---', '// Terminal themes, utils');
const SPOKEN_NAME = cut(APP, 'const SPOKEN_NAME_MAX = 48;', "const speechEl = document.getElementById('status-bar-speech');");
const NOTIFICATION = cut(APP, 'window.api.onTerminalNotification((sessionId, message, notice) => {', '// --- CLI busy state');
const RELEASE = cut(APP, 'window.api.onReleaseSession((sessionId) => {', 'window.api.onSessionOwnerChanged(');
const OWNERS = cut(APP, 'let myWindowId = null;', '// Bridge functions for settings-panel.js');
const OWNER_LISTENER = cut(APP, 'window.api.onSessionOwnerChanged(', 'window.api.onWindowsChanged(');
const REKEY = cut(APP, 'function rekeySessionMaps(oldId, newId) {', 'window.api.onSessionForked(');
const BUSY_LISTENER = cut(APP, 'window.api.onCliBusyState((sessionId, busy) => {', '// --- Single entry point for all sidebar renders ---');
const CLEAN_NAME = cut('public/utils.js', 'function cleanDisplayName(name) {', 'function formatDate(date) {');
const PAGE = [OWNERS, ACTIVITY, CLEAN_NAME, SPOKEN_NAME, NOTIFICATION, BUSY_LISTENER, RELEASE, OWNER_LISTENER, REKEY].join('\n');
// The whole speech module, from its first line.
const QUEUE_FILE = cut('public/voice-queue.js', '// One voice for all windows');
const SPEECH_FILE = cut(SPEECH, '// Decides what gets said, and for which session.');

test('a name cannot turn the words around it: what changes the direction of writing is taken out, other writing stays', () => {
  const { cleanDisplayName } = load(CLEAN_NAME, { file: 'public/utils.js' });
  assert.equal(cleanDisplayName('\u202Egnp.x\u2066 a'), 'gnp.x a');
  // Begun with a command that only sets something, whole or cut off in the middle.
  const command = (name) => `<command-name>/${name}</command-name>\n            <command-message>${name}</command-message>`;
  for (const raw of [command('login'), command('effort').slice(0, 45), '<command-message>clear</command-message>\n<command-name>/clear</command-name>']) assert.equal(cleanDisplayName(raw), 'New session', raw);
  assert.deepEqual([command('review'), command('login-page'), '/login does not work', 'Repair <command-name>/login</command-name>'].map(cleanDisplayName), ['/review review', '/login-page login-page', '/login does not work', 'Repair /login']);
  assert.equal(cleanDisplayName('שלום \u{1F468}\u200D\u{1F469} & "b"'), 'שלום \u{1F468}\u200D\u{1F469} & "b"');
});

const T0 = 1800000000000;   // the fake clock; no test reads the real one

// The four messages the CLI sends when it wants something, and what the real
// speech module makes of each.
const ATTENTION = [
  { message: 'Claude Code needs your attention', spoken: 'needs you' },
  { message: 'Claude Code needs your approval for the plan', spoken: 'needs plan approval' },
  { message: 'Claude needs your permission to use Bash', spoken: 'needs permission' },
  { message: 'Claude Code wants to enter plan mode', spoken: 'wants to enter plan mode' },
];
const WAITING = 'Claude is waiting for your input';

const settle = async () => { for (let i = 0; i < 12; i++) await new Promise((resolve) => setImmediate(resolve)); };

/** A sidebar row: only its classes matter here. */
function fakeRow() {
  const classes = new Set();
  return {
    classList: {
      add: (...names) => names.forEach((n) => classes.add(n)),
      remove: (...names) => names.forEach((n) => classes.delete(n)),
      toggle: (name, force) => {
        const on = force === undefined ? !classes.has(name) : !!force;
        if (on) classes.add(name); else classes.delete(name);
        return on;
      },
      contains: (name) => classes.has(name),
    },
    classes: () => [...classes].sort(),
  };
}

/**
 * The page pieces in a context of its own. Two sessions: 'back' ("Review
 * Pass") and 'front' ("Phase 7"); `onScreen` is the one the user looks at.
 *   speech    'recorder' (default), 'real' (public/speech.js with a fake voice)
 *             or 'none' (speech.js not loaded)
 *   voiceOn   real speech only: the status-bar speech switch
 *   rows      the ids that have a row in the sidebar
 *   more      further sessions the window knows (they have no sidebar row)
 *   focused   whether the user is at this window; page.focus() and page.blur() change it
 *   covered   whether another view (Stats, a project page) hides the terminal; page.cover()
 *             and page.uncover() change it
 *   hold      true: a "finished" alert is held back until page.passHold(). Otherwise its
 *             wait is over as soon as the event is in.
 * counts.dots is the number of times the Projects tab's dots were redrawn.
 */
function bootPage({ onScreen = 'front', speech = 'recorder', voiceOn = true, rows = ['back', 'front'], more = [], focused = true, covered = false, hold = false } = {}) {
  const clock = { now: T0 };
  class FakeDate extends Date {
    constructor(...args) { if (args.length) super(...args); else super(clock.now); }
    static now() { return clock.now; }
  }
  const listeners = {};
  const agents = {};      // how many go on, by session id: signals-client.js has it from main
  const said = [];       // recorder: [method, ...arguments]
  const spoken = [];     // real speech: the texts handed to the voice
  const asked = [];      // real speech: the reads of the transcript's new text
  const refreshes = [];
  const counts = { dots: 0 };
  const items = new Map(rows.map((id) => [id, fakeRow()]));
  const sessionMap = new Map([
    ['back', { sessionId: 'back', name: 'Review Pass', modified: '2026-01-01T00:00:00.000Z' }],
    ['front', { sessionId: 'front', name: 'Phase 7', modified: '2026-01-01T00:00:00.000Z' }],
    ...more.map((session) => [session.sessionId, session]),
  ]);
  const api = {
    onTerminalNotification: (cb) => { listeners.notify = cb; },
    onCliBusyState: (cb) => { listeners.busy = cb; },
    onSessionSignals: (cb) => { listeners.signals = cb; },
    onReleaseSession: (cb) => { listeners.release = cb; },
    onSessionOwnerChanged: (cb) => { listeners.owner = cb; },
  };
  const page = { focused, covered };
  const held = new Map();   // the timers of the page: id → callback
  let timers = 0;
  const passHold = () => { for (const [id, run] of [...held]) { held.delete(id); run(); } };
  const terminal = { element: { getClientRects: () => (page.covered ? [] : [{}]) } };
  const window = { api, addEventListener: (type, cb) => { listeners[type] = cb; } };
  if (speech === 'recorder') {
    const record = (method) => (...args) => { said.push([method, ...args]); };
    window.speech = {
      announceFinished: record('announceFinished'),
      announceAttention: record('announceAttention'),
      // page.replies = false: the setting that has replies read aloud is off
      speakReply: (id, whenOff) => { if (page.replies === false && whenOff) whenOff(); else said.push(['speakReply', id]); },
      warmUp: () => { said.push(['warmUp']); },
      rekey() {},
      isReadingReply: (id) => id === page.reading,
    };
  }
  if (speech === 'real') {
    api.getEffectiveSettings = async () => ({ speakReplies: 'focused' });
    api.speechNewText = async (id, from) => { asked.push([id, from]); return { bytes: 120, text: 'The build passed.' }; };
    window.localStorage = { getItem: (key) => (key === 'speechEnabled' ? JSON.stringify(voiceOn) : null), setItem() {} };
    window.tts = { isAvailable: () => true, speak: (text, { onend }) => { spoken.push(text); page.endVoice = onend; if (!page.voiceHolds) onend(); return true; }, cancel() {} };
    // The fitting rule has its own tests; here every reply fits as it is.
    window.speechText = { wordsForSeconds: () => 75, fitOrSummarize: (text) => ({ needsSummary: false, speak: text }) };
    load(QUEUE_FILE, { file: 'public/voice-queue.js', globals: { window, setTimeout: () => 0, clearTimeout() {} } });
    load(SPEECH_FILE, { file: SPEECH, globals: { window } });
    assert.equal(typeof window.speech.announceFinished, 'function', 'speech.js gives the page window.speech');
  }
  const header = { textContent: '', style: { display: 'none' } };
  const ctx = load(PAGE, {
    file: APP,
    globals: {
      window,
      document: {
        get hidden() { return page.hidden === true; },
        addEventListener: (type, cb) => { listeners[type] = cb; },
        hasFocus: () => page.focused,
        querySelector: (selector) => {
          const m = /^\.session-item\[data-session-id="([^"]*)"\]$/.exec(selector);
          return (m && items.get(m[1])) || null;
        },
      },
      Date: FakeDate,
      setTimeout: (run) => { held.set(++timers, run); return timers; },
      clearTimeout: (id) => { held.delete(id); },
      ResizeObserver: class { constructor(cb) { listeners.resized = cb; } observe() {} },
      terminalArea: {},
      openSessions: new Map([[onScreen, terminal]]),
      sessionMap, SessionChains: require('../test-support/no-session-chains'), listReleasedSession() {},
      activeSessionId: onScreen,
      // Named by the release and re-key code only.
      gridCards: new Map(), terminalWriteBuffers: new Map(), gridFocusedSessionId: null,
      projectsLoadedOnce: false, sessionRestore: { check() {} },
      setActiveSession: (id) => { ctx.activeSessionId = id; },
      stateForId: (id) => ({ agents: agents[id] || 0 }),
      releaseSessionView() {}, refreshSidebar() {}, updateRunningIndicators() {}, checkSessionsSoon() {},
      gridViewActive: true,
      terminalHeaderPtyTitle: header,
      refreshProjectViews: (how) => { refreshes.push({ ...how }); },
      updateProjectStatusDots: () => { counts.dots++; },
    },
  });
  assert.equal(typeof listeners.busy, 'function', 'the block registers the busy listener');
  assert.equal(typeof listeners.notify, 'function', 'the block registers the notification listener');
  return {
    ctx, clock, said, spoken, asked, refreshes, counts, header,
    busy: (id, on) => { listeners.busy(id, on); if (!hold) passHold(); },
    // As main sends it: the message with what the harness makes of it.
    notify: (id, message, about) => { listeners.notify(id, message, claude.classifyNotification(message, about)); if (!hold) passHold(); },
    passHold,
    agents: (id, n) => { agents[id] = n; listeners.signals(id); },
    release: (id) => listeners.release(id),
    owner: (sessionId, windowId) => listeners.owner({ sessionId, windowId }),
    cover: () => { page.covered = true; listeners.resized(); },
    uncover: () => { page.covered = false; listeners.resized(); },
    page,
    focus: () => { page.focused = true; listeners.focus(); },
    blur: () => { page.focused = false; },
    hide: () => { page.hidden = true; listeners.visibilitychange(); },
    show: () => { page.hidden = false; listeners.visibilitychange(); },
    window,
    classes: (id) => items.get(id).classes(),
    needsYou: peek(ctx, 'attentionSessions'),
    ready: peek(ctx, 'responseReadySessions'),
    working: peek(ctx, 'sessionBusyState'),
    eventTimes: peek(ctx, 'sessionEventTimes'),
  };
}

test('app activity (pin): working then finished on a background session speaks once and marks the row; on the session on screen the reply is read; finished without working says nothing', async (t) => {
  await t.test('background: working shows the spinner and is silent; finished speaks once and marks the row', () => {
    const page = bootPage({ onScreen: 'front' });

    page.busy('back', true);
    assert.deepEqual(page.classes('back'), ['cli-busy']);
    assert.equal(page.working.get('back'), true);
    assert.deepEqual(page.said, [], 'working says nothing, and a background session warms nothing up');
    assert.equal(page.counts.dots, 1, 'working redraws the Projects tab dots');
    assert.equal(page.eventTimes.get('back'), new Date('2026-01-01T00:00:00.000Z').getTime(), 'a turn that starts pins the row at the time it had, the transcript\'s last message, so it does not move while it works');
    assert.deepEqual(page.refreshes, [], 'starting to work is not an event the Projects tab re-sorts on');

    page.busy('back', true);   // main may say it again
    assert.deepEqual(page.said, []);
    assert.equal(page.counts.dots, 2, 'every working signal redraws the dots');

    page.clock.now = T0 + 60000;
    page.busy('back', false);
    assert.deepEqual(page.said, [['announceFinished', 'back', 'Review Pass']], 'one alert, by the row\'s name');
    assert.deepEqual(page.classes('back'), ['response-ready'], 'the spinner goes, "response ready" comes');
    assert.equal(page.ready.has('back'), true);
    assert.equal(page.working.get('back'), false);
    assert.equal(page.eventTimes.get('back'), T0 + 60000, 'the end of a turn is the time the Projects tab sorts by');
    assert.deepEqual(page.classes('front'), [], 'the other row is untouched');
    assert.equal(page.counts.dots, 3, 'finished redraws the Projects tab dots');

    // Finished again, with nothing in between: nothing more is said.
    page.busy('back', false);
    page.busy('back', false);
    assert.deepEqual(page.said.length, 1, 'spoken once');
    assert.deepEqual(page.classes('back'), ['response-ready']);
    assert.equal(page.counts.dots, 3, 'a row that is already "response ready" redraws nothing more');
  });

  await t.test('background: working again clears "response ready", and the next finish speaks again', () => {
    const page = bootPage({ onScreen: 'front' });
    page.busy('back', true);
    page.busy('back', false);
    assert.deepEqual(page.classes('back'), ['response-ready']);

    page.busy('back', true);
    assert.deepEqual(page.classes('back'), ['cli-busy'], 'straight back to working');
    assert.equal(page.ready.has('back'), false);
    assert.equal(page.working.get('back'), true);
    assert.equal(page.said.length, 1, 'starting to work says nothing');

    page.busy('back', false);
    assert.deepEqual(page.said, [
      ['announceFinished', 'back', 'Review Pass'],
      ['announceFinished', 'back', 'Review Pass'],
    ], 'one alert per finished turn');
    assert.deepEqual(page.classes('back'), ['response-ready']);
  });

  await t.test('background: a session without a sidebar row, or without a known name, is still marked and spoken for', () => {
    const page = bootPage({ onScreen: 'front', rows: ['front'] });
    page.busy('back', true);
    page.busy('back', false);
    assert.deepEqual(page.said, [['announceFinished', 'back', 'Review Pass']]);
    assert.equal(page.ready.has('back'), true);

    page.busy('nobody-knows', true);
    page.busy('nobody-knows', false);
    assert.deepEqual(page.said[1], ['announceFinished', 'nobody-knows', 'a session']);
    assert.equal(page.ready.has('nobody-knows'), true);
  });

  await t.test('background: the alert names the session by its name, else its AI title, else its summary, else its slug, and cuts a long name at 48 characters', () => {
    const LONG = 'Refactor the invoice export so that totals reconcile with the ledger';
    const cases = [
      [{ name: 'Given Name', aiTitle: 'AI Title', summary: 'The Summary', slug: 'the-slug' }, 'Given Name', 'the name comes first'],
      [{ aiTitle: 'AI Title', summary: 'The Summary', slug: 'the-slug' }, 'AI Title', 'then the AI title'],
      [{ summary: 'The Summary', slug: 'the-slug' }, 'The Summary', 'then the summary'],
      [{ slug: 'the-slug' }, 'the-slug', 'then the slug'],
      [{}, 'a session', 'a row with none of them'],
      [{ name: '<command>', slug: 'the-slug' }, 'the-slug', 'a name that is only a tag cleans to nothing: the slug'],
      [{ name: '  Padded   Name  ' }, 'Padded Name', 'spaces are collapsed and trimmed'],
      [{ name: 'Refactor the invoice export so that totals match' }, 'Refactor the invoice export so that totals match', 'exactly 48 characters are spoken whole'],
      [{ name: LONG }, 'Refactor the invoice export so that totals', 'longer: cut back to the last whole word within 48 characters'],
      [{ name: 'A'.repeat(60) }, 'A'.repeat(48), 'longer and without a space: the first 48 characters'],
      [{ name: 'Short head ' + 'B'.repeat(50) }, 'Short head ' + 'B'.repeat(37), 'longer, its only space within the first 16 characters: the first 48 characters'],
      [{ name: '<command>', aiTitle: 'AI Title', slug: 'the-slug' }, 'the-slug', 'a name that cleans to nothing goes to the slug, not on to the AI title'],
      [{ name: 'Refactor the invoice export so that totals match.' }, 'Refactor the invoice export so that totals', 'one character over 48 is already cut'],
      [{ name: 'C'.repeat(16) + ' ' + 'D'.repeat(40) }, 'C'.repeat(16) + ' ' + 'D'.repeat(31), 'longer, its last space at index 16: the first 48 characters'],
      [{ name: 'E'.repeat(17) + ' ' + 'F'.repeat(40) }, 'E'.repeat(17), 'longer, its last space at index 17: cut back to it'],
    ];
    assert.equal(LONG.length > 48, true);
    const more = cases.map(([fields], i) => ({ sessionId: `n${i}`, modified: '2026-01-01T00:00:00.000Z', ...fields }));
    const page = bootPage({ onScreen: 'front', more });
    cases.forEach(([, spokenAs, why], i) => {
      page.busy(`n${i}`, true);
      page.busy(`n${i}`, false);
      assert.deepEqual(page.said.at(-1), ['announceFinished', `n${i}`, spokenAs], why);
    });
    assert.equal(page.said.length, cases.length, 'one alert per session');
  });

  await t.test('on screen: working warms the summarizer up once; finished reads the reply and marks nothing', () => {
    const page = bootPage({ onScreen: 'front' });

    page.busy('front', true);
    assert.deepEqual(page.said, [['warmUp']]);
    assert.deepEqual(page.classes('front'), ['cli-busy']);
    page.busy('front', true);
    assert.deepEqual(page.said, [['warmUp']], 'not warmed up again while it is working');

    page.clock.now = T0 + 5000;
    page.busy('front', false);
    assert.deepEqual(page.said, [['warmUp'], ['speakReply', 'front']], 'the reply is read; there is no "finished" alert');
    assert.deepEqual(page.classes('front'), [], 'no spinner and no "response ready" on the row you are looking at');
    assert.equal(page.ready.has('front'), false);
    assert.equal(page.working.get('front'), false);
    assert.equal(page.eventTimes.get('front'), T0 + 5000);

    page.busy('front', false);
    assert.equal(page.said.length, 2, 'read once');
  });

  await t.test('finished without working says nothing and marks nothing', () => {
    const page = bootPage({ onScreen: 'front' });
    page.busy('back', false);
    page.busy('front', false);
    page.busy('back', false);
    assert.deepEqual(page.said, []);
    assert.deepEqual(page.classes('back'), []);
    assert.deepEqual(page.classes('front'), []);
    assert.equal(page.ready.size, 0);
    assert.equal(page.eventTimes.size, 0, 'no turn ended, so nothing moves in the Projects tab');
    assert.deepEqual(page.refreshes, []);
  });

  await t.test('without the speech module the rows are marked the same and nothing throws', () => {
    const page = bootPage({ onScreen: 'front', speech: 'none' });
    page.busy('back', true);
    page.busy('back', false);
    page.busy('front', true);
    page.busy('front', false);
    assert.deepEqual(page.classes('back'), ['response-ready']);
    assert.deepEqual(page.classes('front'), []);
  });

  await t.test('with the real speech module: the background alert is "<name> finished." once, the reply on screen reaches the voice, and with speech off nothing is said', async () => {
    const page = bootPage({ onScreen: 'front', speech: 'real' });
    await settle();
    page.busy('back', true);
    page.busy('back', false);
    page.busy('back', false);
    await settle();
    assert.deepEqual(page.spoken, ['Review Pass finished.']);
    assert.deepEqual(page.asked, [['back', undefined]], 'of a background session only the place is noted where its turn begins');

    page.busy('front', true);
    page.busy('front', false);
    await settle();
    assert.deepEqual(page.asked.slice(1), [['front', undefined], ['front', 120]], 'the new text of the session on screen is asked for once');
    assert.deepEqual(page.spoken, ['Review Pass finished.', 'The build passed.']);

    const off = bootPage({ onScreen: 'front', speech: 'real', voiceOn: false });
    await settle();
    off.busy('back', true);
    off.busy('back', false);
    off.busy('front', true);
    off.busy('front', false);
    await settle();
    assert.deepEqual(off.spoken, []);
    assert.deepEqual(off.asked, []);
    assert.deepEqual(off.classes('back'), ['response-ready'], 'the row is marked whether or not speech is on');
  });
});

test('app activity: "needs you" on the session on screen, its end, and its place beside "finished"', async (t) => {
  const ASKS = 'Claude Code · Review Pass: Which color should the button be';
  const JUST_IDLE = { title: 'Review Pass', titleBusy: false, idleMs: 6000 };
  const LONG_IDLE = { ...JUST_IDLE, idleMs: 60000 };

  await t.test('a question takes the place of the "finished" mark its idle title left, and working again ends it', () => {
    const page = bootPage();
    page.busy('back', true);
    page.busy('back', false);
    assert.deepEqual(page.classes('back'), ['response-ready']);
    page.notify('back', ASKS, JUST_IDLE);
    assert.deepEqual(page.classes('back'), ['needs-attention']);
    assert.equal(page.ready.has('back'), false);
    assert.deepEqual(page.said.at(-1), ['announceAttention', 'back', 'Review Pass', 'Which color should the button be']);

    page.busy('back', true);
    assert.deepEqual(page.classes('back'), ['cli-busy']);
    assert.equal(page.needsYou.size, 0);
    page.busy('back', false);
    assert.deepEqual(page.classes('back'), ['response-ready'], 'the next turn finishes as usual');
  });

  await t.test('a question just ahead of the idle title stays a question', () => {
    const page = bootPage();
    page.busy('back', true);
    page.notify('back', ASKS, { title: 'Review Pass', titleBusy: true });
    page.busy('back', false);
    assert.deepEqual(page.classes('back'), ['needs-attention']);
    assert.deepEqual(page.said.map(([what]) => what), ['announceAttention'], 'no "finished" after it');
  });

  await t.test('the reminder of an ordinary finished turn is no alarm, read or unread, in this window or not', () => {
    for (const focused of [true, false]) {
      const page = bootPage({ focused });
      page.busy('back', true);
      page.busy('back', false);
      page.busy('front', true);
      page.busy('front', false);
      const before = page.said.length;
      page.notify('back', ASKS, LONG_IDLE);
      page.notify('front', ASKS, LONG_IDLE);
      assert.equal(page.needsYou.size, 0);
      assert.deepEqual([page.classes('back'), page.classes('front')], [['response-ready'], focused ? [] : ['response-ready']]);
      assert.equal(page.said.length, before);
    }
  });

  await t.test('on screen: marked and spoken for while the user is away from the window, until he comes back', () => {
    const page = bootPage({ focused: false });
    page.notify('front', ASKS, JUST_IDLE);
    page.notify('back', ASKS, JUST_IDLE);
    assert.deepEqual(page.classes('front'), ['needs-attention']);
    assert.deepEqual(page.said.map(([what, id]) => [what, id]), [['announceAttention', 'front'], ['announceAttention', 'back']]);
    const dots = page.counts.dots;
    page.focus();
    assert.deepEqual(page.classes('front'), []);
    assert.deepEqual([...page.needsYou], ['back'], 'the others keep theirs');
    assert.equal(page.counts.dots, dots + 1);
    page.focus();
    assert.equal(page.counts.dots, dots + 1, 'nothing to clear, nothing redrawn');
  });

  await t.test('on screen and answered from elsewhere: working again ends the mark without a focus', () => {
    const page = bootPage({ focused: false });
    page.notify('front', ASKS, JUST_IDLE);
    page.busy('front', true);
    assert.deepEqual(page.classes('front'), ['cli-busy']);
    assert.equal(page.needsYou.size, 0);
  });

  await t.test('on screen: the alert does not cut off a reply that is being read', () => {
    const page = bootPage({ focused: false });
    page.page.reading = 'front';
    page.notify('front', ASKS, JUST_IDLE);
    assert.deepEqual(page.classes('front'), ['needs-attention']);
    assert.deepEqual(page.said, []);
    page.notify('back', ASKS, JUST_IDLE);
    assert.equal(page.said.length, 1, 'a background session interrupts as before');
  });

  await t.test('on screen but behind Stats or a project page: marked, and coming to the window does not clear it; the terminal coming back does', () => {
    const page = bootPage({ covered: true });
    page.notify('front', ASKS, JUST_IDLE);
    assert.deepEqual(page.classes('front'), ['needs-attention'], 'the window has the focus, the session is not to be seen');
    assert.deepEqual(page.said.map(([what]) => what), ['announceAttention']);
    page.blur();
    page.focus();
    assert.deepEqual(page.classes('front'), ['needs-attention']);
    page.blur();
    page.uncover();
    assert.deepEqual(page.classes('front'), ['needs-attention'], 'shown again in a window nobody is at');
    page.cover();
    page.focus();
    page.uncover();
    assert.deepEqual(page.classes('front'), []);
  });

  await t.test('on screen but behind the History panel or the process view: marked and spoken for until the view closes', () => {
    for (const view of ['historyPanel', 'processView']) {
      const page = bootPage();
      page.ctx[view] = {};
      page.notify('front', ASKS, JUST_IDLE);
      assert.deepEqual(page.classes('front'), ['needs-attention'], view);
      assert.deepEqual(page.said.map(([what]) => what), ['announceAttention']);
      page.focus();
      assert.deepEqual(page.classes('front'), ['needs-attention']);
      page.ctx[view] = null;
      page.ctx.sessionOnScreenSeen();   // what closing the view runs
      assert.deepEqual(page.classes('front'), []);
    }
  });

  await t.test('on screen and finished while the user is away: marked until he comes back, and the reply is still read', () => {
    const page = bootPage({ focused: false });
    page.busy('front', true);
    page.busy('front', false);
    assert.deepEqual(page.classes('front'), ['response-ready']);
    assert.deepEqual(page.said, [['warmUp'], ['speakReply', 'front']]);
    page.focus();
    assert.deepEqual(page.classes('front'), []);

    // Marked unread by hand: coming to the window does not undo that.
    page.ctx.markUnread('front');
    page.blur();
    page.focus();
    assert.deepEqual(page.classes('front'), ['response-ready']);
  });

  await t.test('on screen and finished while the user is away, with replies not read: the short alert instead of silence', () => {
    const page = bootPage({ focused: false });
    page.page.replies = false;
    page.busy('front', true);
    page.busy('front', false);
    assert.deepEqual(page.said, [['warmUp'], ['announceFinished', 'front', 'Phase 7']]);
    page.focus();
    page.busy('front', true);
    page.busy('front', false);
    assert.deepEqual(page.said.slice(2), [['warmUp'], ['speakReply', 'front']], 'at the window: as before');
  });

  await t.test('"finished" is held back a moment, and a question, new work or the user opening the session takes its place', () => {
    const finish = (page) => { page.busy('back', true); page.busy('back', false); };
    const page = bootPage({ hold: true });
    finish(page);
    assert.deepEqual(page.classes('back'), ['response-ready'], 'the mark does not wait');
    assert.deepEqual(page.said, []);
    page.passHold();
    assert.deepEqual(page.said, [['announceFinished', 'back', 'Review Pass']]);

    const asked = bootPage({ hold: true });
    finish(asked);
    asked.notify('back', ASKS, JUST_IDLE);
    asked.passHold();
    assert.deepEqual(asked.said.map(([what]) => what), ['announceAttention']);

    const goesOn = bootPage({ hold: true });
    finish(goesOn);
    finish(goesOn);
    goesOn.passHold();
    assert.equal(goesOn.said.length, 1, 'one alert for the last end');

    const opened = bootPage({ hold: true });
    finish(opened);
    opened.ctx.clearNotifications('back');
    opened.passHold();
    assert.deepEqual(opened.said, []);

    const renamed = bootPage({ hold: true, more: [{ sessionId: 'back-2', name: 'Review Pass', modified: '2026-01-01T00:00:00.000Z' }] });
    finish(renamed);
    renamed.ctx.rekeySessionMaps('back', 'back-2');
    renamed.passHold();
    assert.deepEqual(renamed.said, [['announceFinished', 'back-2', 'Review Pass']], 'follows a new id');
  });

  await t.test('"finished" waits for the agents that go on after the turn, and is said once', () => {
    const finish = (page) => { page.busy('back', true); page.agents('back', 2); page.busy('back', false); page.passHold(); };
    const page = bootPage({ hold: true });
    finish(page);
    page.agents('back', 1);
    page.passHold();
    assert.deepEqual(page.said, []);
    page.agents('back', 0);
    assert.deepEqual(page.said, [], 'their end mostly begins the next turn');
    page.passHold();
    page.agents('back', 0);
    page.passHold();
    assert.deepEqual(page.said, [['announceFinished', 'back', 'Review Pass']]);

    const goesOn = bootPage({ hold: true });
    finish(goesOn);
    goesOn.agents('back', 0);
    goesOn.busy('back', true);
    goesOn.passHold();
    assert.deepEqual(goesOn.said, []);

    const opened = bootPage({ hold: true });
    finish(opened);
    opened.ctx.clearNotifications('back');
    opened.agents('back', 0);
    opened.passHold();
    assert.deepEqual(opened.said, []);
  });

  await t.test('the real speech module: a muted session stays muted under its new id, its reply stays its own, and the new transcript is read from its own start', async () => {
    const page = bootPage({ speech: 'real' });
    await settle();
    const stored = [];
    page.window.localStorage.setItem = (key, value) => { stored.push([key, value]); };
    page.window.speech.toggleMuted('back');
    page.ctx.rekeySessionMaps('back', 'back-2');
    assert.equal(page.window.speech.isMuted('back-2'), true);
    assert.equal(page.window.speech.isMuted('back'), false);
    assert.deepEqual(stored.at(-1), ['speechMutedSessions', '["back-2"]'], 'also after a restart');
    page.notify('back-2', ASKS, JUST_IDLE);
    assert.deepEqual(page.spoken, []);

    const count = stored.length;
    page.page.voiceHolds = true;
    await page.window.speech.speakReply('front');
    await settle();
    page.ctx.rekeySessionMaps('front', 'front-2');
    assert.equal(page.window.speech.isReadingReply('front-2'), true);
    await page.window.speech.speakReply('front-2');
    assert.deepEqual(page.asked.slice(1), [['front', undefined], ['front-2', undefined], ['front-2', 120]], 'the offset was a place in the old transcript');
    assert.equal(stored.length, count, 'one that is not muted writes nothing');
  });

  await t.test('the real speech module: a mute set in another window stays, whatever this window changes', async () => {
    const page = bootPage({ speech: 'real' });
    await settle();
    let stored = '[]';
    page.window.localStorage.getItem = () => stored;
    page.window.localStorage.setItem = (_key, value) => { stored = value; };
    const { speech } = page.window;
    speech.toggleMuted('back');
    stored = '["back","theirs"]';
    speech.toggleMuted('front');
    assert.deepEqual(JSON.parse(stored), ['back', 'theirs', 'front']);
    stored = '["back","theirs","front","later"]';
    speech.toggleMuted('back');
    assert.deepEqual(JSON.parse(stored), ['theirs', 'front', 'later']);
    stored = '["front","moved"]';
    page.ctx.rekeySessionMaps('moved', 'moved-2');
    assert.deepEqual(JSON.parse(stored), ['front', 'moved-2'], 'one that was muted in the window it came from');
    assert.equal(speech.isMuted('moved-2'), true);
    stored = '["front","moved-2","back"]';
    assert.equal(speech.toggleMuted('back'), true, 'the button showed it unmuted here, so the click mutes it');
    assert.deepEqual(JSON.parse(stored), ['front', 'moved-2', 'back']);
  });

  await t.test('another window takes the session: its marks go, for the answer is given there', () => {
    const page = bootPage({ more: [] });
    page.ctx.openSessions.set('back', {});
    page.notify('back', ASKS, JUST_IDLE);
    page.release('back');
    assert.deepEqual(page.classes('back'), []);
    assert.equal(page.needsYou.size, 0);
  });

  await t.test('another window opens a session this one does not show: the marks left here go, for it is read there', () => {
    const page = bootPage();
    const byHand = peek(page.ctx, 'unreadByHand');
    peek(page.ctx, 'myWindowId = 1');
    page.ctx.markUnread('back');
    page.owner('back', null);
    page.owner('back', 1);
    assert.deepEqual(page.classes('back'), ['response-ready'], 'no other window has it');
    page.owner('back', 2);
    assert.deepEqual(page.classes('back'), []);
    assert.deepEqual([page.ready.size, byHand.size], [0, 0]);

    // It ended there, which main does not say, and is opened there once more.
    page.ctx.markUnread('back');
    page.owner('back', 2);
    assert.deepEqual(page.classes('back'), []);

    // A question from before this window closed its view of the session.
    page.owner('back', 1);
    page.notify('back', ASKS, JUST_IDLE);
    page.owner('back', null);
    assert.deepEqual(page.classes('back'), ['needs-attention']);
    page.owner('back', 2);
    assert.deepEqual(page.classes('back'), []);
    assert.equal(page.needsYou.size, 0);
  });

  await t.test('a working session marked unread by hand still works, and its finish is announced once and leaves the mark', () => {
    const page = bootPage();
    page.busy('back', true);
    page.ctx.markUnread('back');
    assert.deepEqual(page.classes('back'), ['cli-busy', 'response-ready']);
    assert.equal(page.working.get('back'), true);

    page.clock.now = T0 + 5000;
    page.busy('back', false);
    assert.deepEqual(page.said, [['announceFinished', 'back', 'Review Pass']]);
    assert.deepEqual(page.classes('back'), ['response-ready']);
    assert.equal(page.working.get('back'), false);
    assert.equal(page.eventTimes.get('back'), T0 + 5000);
    page.busy('back', false);
    assert.equal(page.said.length, 1);
  });

  await t.test('marked unread and read again while it works: the row goes on working, and the finish is announced', () => {
    const page = bootPage();
    page.busy('back', true);
    page.ctx.markUnread('back');
    page.ctx.clearUnread('back');
    assert.deepEqual(page.classes('back'), ['cli-busy']);
    page.busy('back', false);
    assert.deepEqual(page.said, [['announceFinished', 'back', 'Review Pass']]);
    assert.deepEqual(page.classes('back'), ['response-ready']);
  });

  await t.test('a mark set by hand is known as one until it is read, or the session works or asks', () => {
    const page = bootPage();
    const byHand = peek(page.ctx, 'unreadByHand');
    const mark = () => { page.ctx.markUnread('back'); assert.deepEqual([...byHand], ['back']); };
    mark();
    page.ctx.clearUnread('back');
    assert.equal(byHand.size, 0, 'read');
    mark();
    page.busy('back', true);
    assert.equal(byHand.size, 0, 'works again');
    page.busy('back', false);
    assert.equal(byHand.size, 0, 'finished: the mark is that of the turn');
    page.ctx.markUnread('back');
    assert.equal(byHand.size, 0, 'marked already');
    page.ctx.clearUnread('back');
    mark();
    page.notify('back', ASKS, JUST_IDLE);
    assert.equal(byHand.size, 0, 'asks');
    page.ctx.clearNotifications('back');
    mark();
    page.ctx.rekeySessionMaps('back', 'back2');
    assert.deepEqual([...byHand], ['back2'], 'follows a new id');
  });

  await t.test('on screen and marked unread by hand: a finish leaves that mark, seen or not', () => {
    for (const away of [false, true]) {
      const page = bootPage();
      page.busy('front', true);
      page.ctx.markUnread('front');
      if (away) page.blur();
      page.busy('front', false);
      page.focus();
      assert.deepEqual(page.classes('front'), ['response-ready'], `away: ${away}`);
      assert.deepEqual(page.said, [['warmUp'], ['speakReply', 'front']]);
    }
  });

  await t.test('another window takes a working session: the spinner goes with it, and no finish is announced here', () => {
    // 'back' is open in this window; or this window reloaded and has not opened it again.
    for (const opened of [true, false]) {
      const page = bootPage();
      if (opened) page.ctx.openSessions.set('back', {});
      page.busy('back', true);
      page.release('back');
      page.passHold();
      assert.deepEqual(page.classes('back'), [], `opened: ${opened}`);
      assert.equal(page.working.get('back'), undefined);
      assert.equal(page.ready.size, 0);
      assert.deepEqual(page.said, []);
    }
  });

  await t.test('the real speech module: a question is not spoken over its own reply, and is once that has been read', async () => {
    const page = bootPage({ speech: 'real', focused: false });
    await settle();
    page.notify('back', ASKS, JUST_IDLE);
    page.notify('front', ASKS, JUST_IDLE);
    await settle();
    assert.equal(page.spoken.length, 2, 'the question of another session is spoken');
    page.page.voiceHolds = true;
    page.busy('front', true);
    page.busy('front', false);
    await settle();
    assert.equal(page.spoken.at(-1), 'The build passed.');
    page.notify('front', ASKS, JUST_IDLE);
    await settle();
    page.page.endVoice();
    await settle();
    assert.equal(page.spoken.length, 3);
    page.notify('front', ASKS, JUST_IDLE);
    await settle();
    assert.equal(page.spoken.at(-1), 'Phase 7 needs you.');
  });

  await t.test('the real speech module: the short permission sentence, old and new form, and a question', async () => {
    const page = bootPage({ speech: 'real' });
    await settle();
    page.notify('back', 'Claude needs your permission');
    await settle();
    page.notify('back', 'Claude Code · Review Pass: Claude needs your permission: Bash', { title: 'Review Pass' });
    await settle();
    page.notify('back', 'Claude Code · Review Pass: Is the approval for the plan still open', JUST_IDLE);
    await settle();
    assert.deepEqual(page.spoken, ['Review Pass needs permission.', 'Review Pass needs permission.', 'Review Pass needs you.']);
  });
});

test('app activity (pin): the four attention wordings mark and speak for a background session only; \'waiting for your input\' counts as finished', async (t) => {
  await t.test('each of the four wordings marks the background row and speaks, and does not end its turn', () => {
    assert.equal(ATTENTION.length, 4);
    for (const { message } of ATTENTION) {
      const page = bootPage({ onScreen: 'front' });
      page.busy('back', true);
      page.clock.now = T0 + 30000;
      assert.equal(page.counts.dots, 1, message + ': one redraw of the dots so far, for the working signal');
      page.notify('back', message);

      assert.equal(page.counts.dots, 2, message + ': the mark redraws the Projects tab dots once');
      assert.equal(page.needsYou.has('back'), true, message);
      assert.deepEqual(page.classes('back'), ['cli-busy', 'needs-attention'], message + ': marked, and still working');
      assert.deepEqual(page.said, [['announceAttention', 'back', 'Review Pass', message]], message + ': one alert, with the message');
      assert.equal(page.ready.has('back'), false, message + ': it is not "response ready"');
      assert.equal(page.working.get('back'), true, message + ': the turn has not ended');
      assert.equal(page.eventTimes.get('back'), T0 + 30000, message + ': asking is an event the Projects tab sorts by');
      assert.deepEqual(page.refreshes.at(-1), { reason: 'sessions' }, message);
      assert.equal(page.header.textContent, '', message + ': the header belongs to the session on screen');
      assert.equal(page.header.style.display, 'none', message);
      assert.deepEqual(page.classes('front'), [], message);
    }

    // The match does not depend on letter case, and an idle session is marked too.
    const idle = bootPage({ onScreen: 'front' });
    idle.notify('back', 'CLAUDE NEEDS YOUR PERMISSION TO USE BASH');
    assert.deepEqual(idle.classes('back'), ['needs-attention']);
    assert.equal(idle.said.length, 1);
    assert.equal(idle.said[0][0], 'announceAttention');
    assert.equal(idle.counts.dots, 1);
  });

  await t.test('the pattern is wider than the four wordings: each of its other four words marks a background session on its own', () => {
    // The fifth, "wants to enter", is the fourth wording itself.
    const ALONE = ['Your attention, please', 'Plan approval is pending', 'Permission required', 'Claude needs your answer'];
    for (const message of ALONE) {
      const page = bootPage({ onScreen: 'front' });
      page.notify('back', message);
      assert.equal(page.needsYou.has('back'), true, message);
      assert.deepEqual(page.classes('back'), ['needs-attention'], message);
      assert.deepEqual(page.said, [['announceAttention', 'back', 'Review Pass', message]], message);

      page.notify('front', message);
      assert.equal(page.needsYou.has('front'), false, message + ': never the session on screen');
      assert.equal(page.said.length, 1, message);
    }
  });

  await t.test('on the session on screen the four wordings mark nothing and say nothing; the header shows the message', () => {
    for (const { message } of ATTENTION) {
      const page = bootPage({ onScreen: 'front' });
      page.busy('front', true);
      page.said.length = 0;   // the warm-up of a working session on screen is the other pin's
      page.notify('front', message);

      assert.equal(page.needsYou.size, 0, message);
      assert.deepEqual(page.classes('front'), ['cli-busy'], message + ': no mark');
      assert.deepEqual(page.said, [], message + ': nothing is said');
      assert.equal(page.eventTimes.get('front'), new Date('2026-01-01T00:00:00.000Z').getTime(), message + ': no event; the time is the one the turn began with');
      assert.equal(page.header.textContent, message, message);
      assert.equal(page.header.style.display, '', message + ': the header line is shown');
      assert.equal(page.counts.dots, 1, message + ': the dots were redrawn for the working signal only');
    }
  });

  await t.test('"waiting for your input" counts as finished: a working background session is marked "response ready" and announced once, not marked as needing you', () => {
    const page = bootPage({ onScreen: 'front' });
    page.busy('back', true);
    page.notify('back', WAITING);

    assert.deepEqual(page.said, [['announceFinished', 'back', 'Review Pass']]);
    assert.deepEqual(page.classes('back'), ['response-ready']);
    assert.equal(page.ready.has('back'), true);
    assert.equal(page.working.get('back'), false);
    assert.equal(page.needsYou.size, 0, 'it is not an attention mark');
    assert.equal(page.header.textContent, '', 'not the session on screen');
    assert.equal(page.counts.dots, 2, 'the dots are redrawn as for any finished turn');

    // The finished event that follows from main adds nothing.
    page.busy('back', false);
    page.notify('back', WAITING);
    assert.equal(page.said.length, 1, 'announced once');

    // A session that was not working: nothing to finish.
    const idle = bootPage({ onScreen: 'front' });
    idle.notify('back', WAITING);
    assert.deepEqual(idle.said, []);
    assert.deepEqual(idle.classes('back'), []);
    assert.equal(idle.ready.size, 0);

    // On screen and working: the reply is read, as for any finished turn.
    const front = bootPage({ onScreen: 'front' });
    front.busy('front', true);
    front.notify('front', 'claude is WAITING FOR YOUR INPUT');
    assert.deepEqual(front.said, [['warmUp'], ['speakReply', 'front']]);
    assert.deepEqual(front.classes('front'), []);
    assert.equal(front.header.textContent, 'claude is WAITING FOR YOUR INPUT');
  });

  await t.test('any other message marks nothing and says nothing', () => {
    const page = bootPage({ onScreen: 'front' });
    page.busy('back', true);
    page.notify('back', 'Build finished');
    assert.deepEqual(page.said, []);
    assert.deepEqual(page.classes('back'), ['cli-busy']);
    assert.equal(page.needsYou.size, 0);
    assert.equal(page.ready.size, 0);
    assert.equal(page.header.textContent, '');
    assert.equal(page.counts.dots, 1, 'no redraw of the dots for a message that marks nothing');

    page.notify('front', 'Build finished');
    assert.deepEqual(page.said, []);
    assert.equal(page.header.textContent, 'Build finished', 'the header of the session on screen shows any message');
  });

  await t.test('with the real speech module each wording is spoken by the row\'s name, and nothing for the session on screen', async () => {
    const page = bootPage({ onScreen: 'front', speech: 'real' });
    await settle();
    for (const { message } of ATTENTION) { page.notify('back', message); await settle(); }
    for (const { message } of ATTENTION) page.notify('front', message);
    await settle();
    assert.deepEqual(page.spoken, ATTENTION.map(({ spoken }) => `Review Pass ${spoken}.`));

    // "waiting for your input" on a working background session is the finished alert.
    page.busy('back', true);
    page.notify('back', WAITING);
    await settle();
    assert.equal(page.spoken.at(-1), 'Review Pass finished.');
    assert.equal(page.spoken.length, ATTENTION.length + 1);
  });
});

test('the session on screen in a window that is not focused: the four wordings mark it and speak', () => {
  for (const { message } of ATTENTION) {
    const page = bootPage({ onScreen: 'front', focused: false });
    page.notify('front', message);
    assert.deepEqual(page.said, [['announceAttention', 'front', 'Phase 7', message]], message);
    assert.equal(page.needsYou.has('front'), true, message);
  }
  const page = bootPage({ onScreen: 'front', focused: true });
  page.notify('front', ATTENTION[0].message);
  assert.deepEqual(page.said, []);
});

test('app activity: what is told outside the app comes with the same events as the voice, and needs no voice', () => {
  const boot = (options) => {
    const page = bootPage({ hold: true, ...options });
    page.told = [];
    page.window.sessionAlerts = Object.fromEntries(['question', 'finished', 'seen', 'rekey']
      .map((what) => [what, (...args) => { if (what !== 'seen') page.told.push([what, ...args.slice(0, 2)]); if (what === 'question') page.byVoice = args[2].byVoice; }]));
    return page;
  };
  for (const speech of ['recorder', 'none']) {
    const page = boot({ speech });
    page.busy('back', true);
    page.busy('back', false);
    assert.deepEqual(page.told, [], 'held back like the voice');
    page.passHold();
    assert.deepEqual(page.told, [['finished', 'back']]);
    page.busy('back', true);
    page.busy('back', false);
    page.notify('back', 'Claude needs your permission to use Bash');
    page.passHold();
    assert.deepEqual(page.told.slice(1), [['question', 'back', 'Claude needs your permission to use Bash']], 'it was not finished, it asks');
    if (speech === 'none') assert.equal(page.byVoice, false, 'so there is a sound');
  }

  // On screen: nothing while the user looks. While he is away the voice reads the reply, and the notification comes all the same.
  const page = boot();
  page.busy('front', true);
  page.busy('front', false);
  page.notify('front', 'Claude needs your permission to use Bash');
  page.passHold();
  assert.deepEqual(page.told, []);
  page.blur();
  page.busy('front', true);
  page.busy('front', false);
  page.ctx.rekeySessionMaps('front', 'front-2');
  page.passHold();
  assert.deepEqual(page.told, [['rekey', 'front', 'front-2'], ['finished', 'front-2']]);
  assert.equal(page.said.filter(([what]) => what === 'announceFinished').length, 0, 'the voice has read the reply');

  // Replies are not read aloud: one alert of each kind, not two.
  const quiet = boot({ focused: false });
  quiet.page.replies = false;
  quiet.busy('front', true);
  quiet.busy('front', false);
  quiet.passHold();
  assert.deepEqual([quiet.told.length, quiet.said.filter(([what]) => what === 'announceFinished').length], [1, 1]);
});

test('app activity: a window that is hidden and still says that it has the focus tells of the session on screen, until it is seen again', () => {
  const page = bootPage({ onScreen: 'front', focused: true });
  page.hide();
  page.notify('front', 'Claude needs your permission');
  assert.ok(page.needsYou.has('front'));
  assert.deepEqual(page.said.map(([what, id]) => [what, id]), [['announceAttention', 'front']]);
  page.show();
  assert.ok(!page.needsYou.has('front'), 'seen without a focus event');
});
