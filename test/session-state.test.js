// public/session-state.js: the one answer to "what state is this session in",
// read by every window and by main.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const S = require('../public/session-state.js');
const { cut, load } = require('../test-support/source-cut.js');

const NOW = 1800000000000;
const MIN = 60000;

test('every state, strongest first', () => {
  const st = (signals, extra = {}) => S.sessionStateOf({ signals, alive: true, responseReady: false, nowMs: NOW, ...extra });
  assert.deepEqual([st({ exit: { code: 1, signal: 0 }, live: false }, { alive: false }).state, st({ exit: { code: 1, signal: 0 } }, { alive: false }).word], ['error', 'exited 1']);
  assert.equal(st({ exit: { code: 0, signal: 9 } }, { alive: false }).word, 'exited sig 9');
  assert.deepEqual([st({ stop: 'stalled' }).state, st({ stop: 'stalled' }).word], ['error', 'did not stop']);
  assert.deepEqual([st({ stop: 'failed' }).state, st({ stop: 'failed' }).word], ['error', 'did not stop']);
  assert.deepEqual([st({ faultId: 'f3' }).state, st({ faultId: 'f3' }).word], ['error', 'fault']);
  assert.equal(st({ faultId: 'f3', needsYou: true }).state, 'error');
  assert.equal(st({ needsYou: true, busy: true }).state, 'attention');
  assert.deepEqual([st({ busy: true, busySinceMs: NOW - 30 * MIN }).state, st({ busy: true, busySinceMs: NOW - 34 * MIN }).longMinutes], ['long', 34]);
  assert.equal(st({ busy: true, busySinceMs: NOW - (30 * MIN - 1) }).state, 'running');
  assert.equal(st({}, { responseReady: true }).state, 'ready');
  assert.equal(st({}).state, 'idle');
  assert.equal(S.sessionStateOf({ signals: null, alive: false, responseReady: false, nowMs: NOW }).state, '');
  assert.equal(st({ needsYou: true }).alarm, true);
  assert.equal(st({ busy: true, busySinceMs: NOW - 40 * MIN }).alarm, false);
});

test('the answer has one shape in every state: a word only for error, minutes only for a long turn', () => {
  assert.deepEqual(S.sessionStateOf({ signals: null, alive: false, responseReady: false, nowMs: NOW }),
    { state: '', alarm: false, word: '', longMinutes: null, workflows: null, waiting: false, aside: null, asideText: '', limitText: '', agents: 0, behind: false, work: null });
  assert.deepEqual(S.sessionStateOf({ signals: { busy: true, busySinceMs: NOW - 40 * MIN, needsYou: true }, alive: true, responseReady: false, nowMs: NOW }),
    { state: 'attention', alarm: true, word: '', longMinutes: null, workflows: null, waiting: false, aside: null, asideText: '', limitText: '', agents: 0, behind: false, work: null });
});

test('a busy session with no busy-since is working, never a long turn', () => {
  const x = S.sessionStateOf({ signals: { busy: true, busySinceMs: null }, alive: true, responseReady: false, nowMs: NOW });
  assert.deepEqual([x.state, x.longMinutes], ['running', null]);
});

test('errorWord: exit, then did not stop, then fault; nothing is empty', () => {
  assert.equal(S.errorWord({ exit: { code: 2, signal: 0 }, stop: 'failed', faultId: 'f1' }), 'exited 2');
  assert.equal(S.errorWord({ stop: 'failed', faultId: 'f1' }), 'did not stop');
  assert.equal(S.errorWord({ faultId: 'f1' }), 'fault');
  assert.equal(S.errorWord({}), '');
  assert.equal(S.errorWord(null), '');
});

test('a live session never shows an exit: alive is never an error from exit, whatever the entry still holds', () => {
  const st = (signals, alive) => S.sessionStateOf({ signals, alive, responseReady: false, nowMs: NOW });
  assert.equal(st({ live: true, exit: null }, true).state, 'idle');
  assert.equal(st({ live: false, exit: { code: 1, signal: 0, atMs: NOW } }, true).state, 'idle');   // resumed: the renderer saw it running before main's next snapshot
  assert.equal(st({ live: false, exit: { code: 1, signal: 0, atMs: NOW } }, false).state, 'error');
  assert.equal(st({ exit: { code: 1, signal: 0 }, faultId: 'f1' }, true).word, 'fault');           // nor does it lend the word
});

test('STATE_ORDER puts error first, and every state has a word', () => {
  assert.deepEqual(S.STATE_ORDER, ['error', 'attention', 'long', 'running', 'ready', 'idle', 'aside']);
  assert.deepEqual(S.STATE_ORDER.map((s) => S.STATE_LABEL[s]),
    ['Error', 'Needs you', 'Long turn', 'Working', 'Finished, not read yet', 'Idle', 'Set aside']);
  assert.equal(S.LONG_TURN_MS, 30 * MIN);
  assert.equal(S.TURN_LAG_MS, 2000);
});

test('isAlarm: error and needs you only', () => {
  assert.deepEqual(S.STATE_ORDER.concat('').filter(S.isAlarm), ['error', 'attention']);
});

test('groupStateOf: the strongest state; error beats needs you', () => {
  assert.equal(S.groupStateOf(['idle', 'attention', 'error']), 'error');
  assert.equal(S.groupStateOf(['ready', 'long']), 'long');
  assert.equal(S.groupStateOf(['', '']), '');
  assert.equal(S.groupStateOf([]), '');
});

test('a turn that the service ended is an error of a session that still runs, with what was said of it', () => {
  const st = S.sessionStateOf({ signals: { live: true, busy: false, failed: 'API Error: 529 Overloaded' }, alive: true, nowMs: 0 });
  assert.equal(st.state, 'error');
  assert.deepEqual(S.pillFor(st), { kind: 'error', text: 'turn failed' });
  assert.equal(S.stateText(st), 'Error: turn failed. API Error: 529 Overloaded');
  const aside = S.sessionStateOf({ signals: { live: true, failed: 'x', aside: { untilMs: null, error: 'turn failed' } }, alive: true, nowMs: 0 });
  assert.equal(aside.state, 'aside');
});

test('pills: error, needs you, long turn, then workflows', () => {
  assert.deepEqual(S.pillFor({ state: 'error', word: 'exited 1' }), { kind: 'error', text: 'exited 1' });
  assert.deepEqual(S.pillFor({ state: 'attention', workflows: { count: 1, started: 8, finished: 3 } }), { kind: 'attention', text: 'needs you' });
  assert.deepEqual(S.pillFor({ state: 'long', longMinutes: 34 }), { kind: 'long', text: 'working 34m' });
  assert.deepEqual(S.pillFor({ state: 'running', workflows: { count: 1, started: 8, finished: 3 } }), { kind: 'workflow', text: '3 agents done' });
  assert.equal(S.pillFor({ state: 'idle', workflows: null }), null);
  assert.equal(S.pillFor({ state: 'idle', workflows: { count: 0, started: 0, finished: 0 } }), null);
});

test('how far a workflow is: against what its session planned, else what is done and what runs', () => {
  const said = (wf) => { const { all, parts, words, short } = S.workflowProgress(wf); return [all, parts.join(' + '), words, short]; };
  assert.deepEqual(said({ started: 645, finished: 635, planned: 948 }), [948, '635/948', '635 of 948 agents done', '635 of 948 agents']);
  assert.deepEqual(said({ started: 645, finished: 635 }), [0, '635 done + 10 running', '635 agents done, 10 running', '635 agents done']);
  assert.deepEqual(said({ started: 1, finished: 0 }), [0, '1 running', '1 agent running', '1 agent running']);
  assert.deepEqual(said({ started: 4, finished: 4 }), [0, '4 done', '4 agents done', '4 agents done']);
  assert.deepEqual(said({ started: 0, finished: 0 }), [0, 'starting', 'starting', 'starting']);
  const both = { count: 2, started: 9, finished: 5 };
  assert.equal(said({ ...both, list: [{ planned: 10 }, { planned: 4 }] })[1], '5/14');
  assert.equal(said({ ...both, list: [{ planned: 10 }, {}] })[1], '5 done + 4 running', 'one of them did not say');
});

const flows = (count) => ({ count, started: 8, finished: 3, list: [] });
const counted = (state, extra = {}) => ({ state, workflows: null, waiting: false, ...extra });

test('countLine: which need the user, which work, which are done; zero parts left out, plurals', () => {
  const example = [
    counted('attention'), counted('error'), counted('long'),
    counted('running', { workflows: flows(1) }), counted('running', { workflows: flows(1) }), counted('running'),
    counted('ready'), counted('ready'), counted('idle'), counted('idle'),
  ];
  const line = S.countLine(example);
  assert.equal(line.text, '1 needs you · 1 error · 4 working · 2 finished', 'the four that work are one kind');
  assert.equal(line.all, line.text + ' · 2 idle', 'the tooltip has the rest');
  assert.deepEqual(line.parts.map((p) => [p.key, p.n]),
    [['attention', 1], ['error', 1], ['running', 4], ['ready', 2]]);
  assert.equal(line.parts.map((p) => p.text).join(' · '), line.text);
  assert.equal(S.countLine([counted('error'), counted('error', { workflows: flows(1) })]).text, '2 errors');
  assert.equal(S.countLine([counted('attention'), counted('attention')]).text, '2 need you');
  assert.deepEqual(S.countLine([{ state: 'yours' }, { state: 'yours' }, counted('running'), counted('idle')]).parts.map((part) => [part.key, part.text]), [['running', '1 working'], ['yours', '2 waiting for you']]);
  assert.deepEqual(S.countLine([]), { parts: [], text: 'Nothing running', all: 'Nothing running' });
  assert.equal(S.countLine([counted('idle'), counted('aside')]).text, '1 idle · 1 set aside', 'with nothing else to say, what there is');
  assert.equal(S.countLine([counted('')]).text, 'Nothing running');
});

test('rollupOf: the worst alarm and how many sessions are in it', () => {
  assert.deepEqual(S.rollupOf(['attention', 'idle']), { state: 'attention', count: 1 });
  assert.deepEqual(S.rollupOf(['error', 'attention', 'error']), { state: 'error', count: 2 });
  assert.equal(S.rollupOf(['running', 'long']), null);
});

test('snapshotAlarms: the alarms of a snapshot by the same rule as a row; long turn and finished are not alarms', () => {
  const snap = {
    e: { live: false, exit: { code: 1, signal: 0, atMs: NOW }, priorIds: ['e0'] },
    n: { live: true, needsYou: true, priorIds: [] },
    l: { live: true, busy: true, busySinceMs: NOW - 40 * MIN, priorIds: [] },
    f: { live: false, faultId: 'f1', priorIds: [] },
  };
  assert.deepEqual(S.snapshotAlarms(snap, NOW), [
    { id: 'e', state: 'error', priorIds: ['e0'] },
    { id: 'n', state: 'attention', priorIds: [] },
    { id: 'f', state: 'error', priorIds: [] },
  ]);
  for (const [id, e] of Object.entries(snap)) {
    assert.equal(S.snapshotAlarms({ [id]: e }, NOW).length === 1,
      S.isAlarm(S.sessionStateOf({ signals: e, alive: e.live, responseReady: false, nowMs: NOW }).state), id);
  }
});

// Minutes ago -> ms: turn(promptAgo, stopAgo); promptAgo null = no prompt yet.
const turn = (p, s) => ({ promptAtMs: p === null ? null : NOW - p * MIN, stopAtMs: NOW - s * MIN });
const wf = { count: 1, started: 12, finished: 11, list: [{ id: 'wf_a', started: 12, finished: 11 }] };
const st2 = (signals, extra = {}) => S.sessionStateOf({ signals: { spawnedAtMs: NOW - 120 * MIN, ...signals }, alive: true, responseReady: false, nowMs: NOW, ...extra });

test('turnOf: the marker decides when it is there; the title went busy after the stop also counts; no marker falls back to the title', () => {
  assert.deepEqual(S.turnOf({ busy: true, busySinceMs: NOW - MIN, turn: turn(2, 5), spawnedAtMs: NOW - 3600e3 }), { running: true, sinceMs: NOW - 2 * MIN, by: 'marker' });
  assert.deepEqual(S.turnOf({ busy: false, turn: turn(2, 5), spawnedAtMs: NOW - 3600e3 }), { running: false, sinceMs: null, by: 'marker' });             // interrupted: no Stop hook ran
  assert.deepEqual(S.turnOf({ busy: true, busySinceMs: NOW - 10 * MIN, turn: turn(10, 4) }), { running: false, sinceMs: null, by: 'marker' });         // spinner kept for a workflow
  assert.deepEqual(S.turnOf({ busy: true, busySinceMs: NOW - 1000, turn: turn(10, 4) }), { running: true, sinceMs: NOW - 1000, by: 'marker' });         // the hook lags the title (no read since the edge)
  assert.deepEqual(S.turnOf({ busy: true, busySinceMs: NOW - 1000, turn: { ...turn(10, 4), readAtMs: NOW } }), { running: true, sinceMs: NOW - 1000, by: 'marker' });   // read 1 s after the edge: inside TURN_LAG_MS
  assert.deepEqual(S.turnOf({ busy: true, busySinceMs: NOW - 3000, turn: { ...turn(10, 4), readAtMs: NOW } }), { running: false, sinceMs: null, by: 'marker' });       // read 3 s after the edge, still ended: the marker decides
  assert.deepEqual(S.turnOf({ busy: false, turn: turn(null, 1) }), { running: false, sinceMs: null, by: 'marker' });                                     // fresh session
  assert.deepEqual(S.turnOf({ busy: false, turn: turn(30, 40), spawnedAtMs: NOW - MIN }), { running: false, sinceMs: null, by: 'marker' });              // a turn begun before this PTY: crashed, then resumed
  assert.deepEqual(S.turnOf({ busy: true, busySinceMs: NOW - 1000, turn: null }), { running: true, sinceMs: NOW - 1000, by: 'title' });
  assert.deepEqual(S.turnOf({ busy: false, turn: null }), { running: false, sinceMs: null, by: 'title' });
  assert.deepEqual(S.turnOf(null), { running: false, sinceMs: null, by: 'title' });
});

test('long turn: the clock starts at last_prompt_at, not at busy-since; no marker keeps busy-since', () => {
  const a = st2({ busy: true, busySinceMs: NOW - 2 * MIN, turn: turn(34, 40) });          // a question answered 2 minutes ago, same turn
  assert.deepEqual([a.state, a.longMinutes], ['long', 34]);
  assert.equal(st2({ busy: true, busySinceMs: NOW - 40 * MIN, turn: turn(40, 39), workflows: wf }).state, 'idle');   // spinner 40 min, turn ended 39 min ago: never long
  const b = st2({ busy: true, busySinceMs: NOW - 34 * MIN, turn: null });
  assert.deepEqual([b.state, b.longMinutes], ['long', 34]);
  const c = st2({ busy: true, busySinceMs: NOW - 40 * MIN, turn: { ...turn(50, 45), readAtMs: NOW - 5000 } });   // a busy edge with no prompt, 40 min ago
  assert.deepEqual([c.state, c.longMinutes], ['idle', null]);
});

test('a turn the user interrupted is over when the title goes idle, though the hook wrote no stop', () => {
  const of = (busy, minutes) => st2({ busy, busySinceMs: busy ? NOW - minutes * MIN : null, turn: turn(minutes, 50) });
  assert.equal(of(true, 1).state, 'running');
  assert.equal(of(false, 1).state, 'idle');
  assert.equal(of(false, 41).state, 'idle');
  assert.deepEqual([st2({ busy: false, turn: turn(41, 50), workflows: wf }).waiting], [true]);
});

test('waiting on workflows: it works, as one whose agents do; never long, never idle in the count', () => {
  const w = st2({ busy: true, busySinceMs: NOW - 50 * MIN, turn: turn(50, 45), workflows: wf });
  assert.deepEqual([w.state, w.waiting, w.alarm], ['idle', true, false]);
  assert.deepEqual(S.pillFor(w), { kind: 'workflow', text: '11 agents done' });
  assert.deepEqual([S.shownState(w), S.stateText(w), S.countLine([w]).text], ['running', 'Working', '1 working']);
  const r = st2({ busy: true, busySinceMs: NOW - MIN, turn: turn(1, 5), workflows: wf });  // a turn running while the workflow runs
  assert.deepEqual([r.state, r.waiting], ['running', false]);
  assert.equal(S.countLine([r]).text, '1 working');
  const u = st2({ busy: true, busySinceMs: NOW - 50 * MIN, turn: turn(50, 45), workflows: wf }, { responseReady: true });
  assert.deepEqual([u.state, u.waiting], ['ready', true]);                                 // finished, not read: still waiting
  const n = st2({ needsYou: true, busy: false, turn: turn(50, 45), workflows: wf });
  assert.deepEqual([n.state, n.waiting], ['attention', false]);                            // an alarm is never "waiting"
  assert.equal(st2({ busy: true, busySinceMs: NOW - MIN, turn: null, workflows: wf }).state, 'running');   // no marker: as before
  assert.equal(S.countLine([w, u, st2({}), st2({}, { responseReady: true })]).text, '2 working · 1 finished');
});

test('main says that the turn is over: no turn runs, with a marker or without, and the list still says Working', () => {
  for (const marker of [null, turn(1, 5)]) {
    const signals = { busy: true, busySinceMs: NOW - 50 * MIN, turn: marker, workflows: wf, turnOverMs: NOW - MIN };
    assert.deepEqual(S.turnOf(signals), { running: false, sinceMs: null, by: 'transcript' });
    const st = st2(signals);
    assert.deepEqual([st.state, st.waiting, S.shownState(st), S.stateText(st)], ['idle', true, 'running', 'Working']);
    assert.equal(S.turnOf({ ...signals, turnOverMs: undefined, turnUnsure: true }).running, true);
  }
  // What keeps it busy is not seen here: it is no session at rest.
  const unseen = st2({ busy: true, busySinceMs: NOW - 50 * MIN, turn: null, turnOverMs: NOW - MIN });
  assert.deepEqual([unseen.state, unseen.longMinutes], ['running', null]);
});

test('the turn ended and the title still spins with no live workflow: idle, not working', () => {
  const x = st2({ busy: true, busySinceMs: NOW - 20 * MIN, turn: turn(20, 15), workflows: null });
  assert.deepEqual([x.state, x.waiting], ['idle', false]);
});

test('a stale marker cannot hide an exit or an alarm, and every state carries waiting', () => {
  assert.equal(st2({ exit: { code: 1, signal: 0 }, turn: turn(2, 5) }, { alive: false }).state, 'error');
  assert.equal(S.sessionStateOf({ signals: null, alive: false, responseReady: false, nowMs: NOW }).waiting, false);
});

test('in a page, with no module object, it is window.SessionState', () => {
  const window = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'session-state.js'), 'utf8'), { window });
  assert.deepEqual(Object.keys(window.SessionState).sort(), Object.keys(S).sort());
});

// --- The Projects tab reads the same answer ---

const PROJECTS = fs.readFileSync(path.join(__dirname, '..', 'public', 'projects-view.js'), 'utf8');

function bootProjectStates(states) {
  return load(cut('public/projects-view.js', 'function sessionState(session) {', "function stateDot(state, extraClass = '') {"), {
    file: 'public/projects-view.js',
    globals: {
      SessionState: S,
      stateForSession: (s) => ({ state: states[s.sessionId] || '', alarm: S.isAlarm(states[s.sessionId]) }),
      isSessionRunning: (id) => id !== 'gone' && !!states[id],
      projectWokeAt: () => null,
      projectSessionsAll: (p) => p.sessions,
    },
  });
}

test('projects-view: a session\'s activity and dot state come from stateForSession', () => {
  const ctx = bootProjectStates({ e: 'error', n: 'attention', l: 'long', w: 'running', r: 'ready', i: 'idle', gone: 'error' });
  const act = (id) => ctx.sessionActivity({ sessionId: id });
  assert.deepEqual(['e', 'n', 'l', 'w', 'r', 'i', 'x'].map(act), ['error', 'attention', 'long', 'running', 'ready', 'idle', '']);
  const dot = (id) => ctx.sessionState({ sessionId: id });
  assert.deepEqual(['e', 'n', 'l', 'w', 'r', 'i', 'x', 'gone'].map(dot), ['error', 'attention', 'running', 'running', 'running', 'running', '', 'error']);
});

test('projects-view: groupState puts error first; the snooze wake still asks for needs-you only', () => {
  const ctx = bootProjectStates({ e: 'error', n: 'attention', l: 'long', w: 'running' });
  const of = (...ids) => ids.map((sessionId) => ({ sessionId }));
  assert.equal(ctx.groupState(of('n', 'e')), 'error');
  assert.equal(ctx.groupState(of('w', 'n', 'l')), 'attention');
  assert.equal(ctx.groupState(of('w', 'l')), 'long');
  assert.equal(ctx.groupState([]), '');
  assert.equal(ctx.groupHas(of('n', 'e'), 'attention'), true);
  assert.equal(ctx.groupHas(of('e', 'w'), 'attention'), false);

  assert.doesNotMatch(PROJECTS, /groupState\(projectSessionsAll\(project\)\) === 'attention'/);
  assert.equal(PROJECTS.split("groupHas(projectSessionsAll(project), 'attention')").length - 1, 3);
  assert.match(PROJECTS, /if \(groupHas\(projectSessionsAll\(project\), 'attention'\)\) return 'needs you';/);
});

test('projects-view: the State grouping lists a session in error, so none drops out of the pane', () => {
  assert.match(PROJECTS, /const errored = all\.filter\(s => sessionState\(s\) === 'error'\);/);
  assert.match(PROJECTS, /\{ key: 'error', title: 'Error', color: '[^']+', sessions: errored \}/);
});

test('projects-view: the Projects tab row draws its working ring and needs-you from the one answer when stateForSession is there', () => {
  assert.ok(PROJECTS.includes("typeof stateForSession === 'function' ? ['running', 'long'].includes(stateForSession(session).state) : (typeof sessionBusyState !== 'undefined' && sessionBusyState.get(id) === true)"));
  assert.ok(!PROJECTS.includes("sessionBusyState.get(id) === true ? 'cli-busy'"));
  assert.ok(PROJECTS.includes("typeof stateForSession === 'function' ? stateForSession(session).state === 'attention' : (typeof attentionSessions !== 'undefined' && attentionSessions.has(id))"));
});

test('the dots have a look for error and long turn, and the rules that hide a stateless dot do not hide them', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
  assert.match(css, /\.proj-status > \.proj-dot:not\(\.running, \.ready, \.attention, \.idle, \.woke, \.error, \.long\)/);
  assert.match(css, /\.pane-dot:not\(\.running\):not\(\.needs-attention\):not\(\.error\) \{ display: none; \}/);
  for (const selector of ['.proj-dot.error', '.proj-dot.long', '.pane-dot.error', '.session-status-dot.error', '.grid-card-dot.attention', '.grid-card-dot.error']) {
    assert.ok(css.includes(selector), selector);
  }
});

test('agents that go on after the turn has ended: working, one pill, and in the count of the working ones', () => {
  const st = (signals, more) => S.sessionStateOf({ signals, alive: true, responseReady: false, nowMs: NOW, ...more });
  const work = { agents: 2, more: 0, list: [] };
  const w = st({ work });
  assert.deepEqual([w.state, w.behind, w.agents, w.longMinutes], ['running', true, 2, null]);
  assert.deepEqual(S.pillFor(w), { kind: 'agents', text: '2 agents' });
  assert.equal(S.pillFor(st({ work: { ...work, agents: 1 } })).text, '1 agent');
  assert.equal(S.countLine([w, st({})]).all, '1 working · 1 idle');
  assert.equal(st({ work }, { responseReady: true }).state, 'running');
  // Its own turn, a question and an error say more.
  assert.equal(st({ work, busy: true, busySinceMs: NOW - MIN }).behind, false);
  assert.equal(st({ work, busy: true, busySinceMs: NOW - 40 * MIN }).state, 'long');
  assert.equal(st({ work, needsYou: true }).state, 'attention');
  // Shells alone are no work: a server can run all day.
  assert.equal(st({ work: { agents: 0, more: 0, list: [{ kind: 'shell' }] } }).state, 'idle');
  assert.equal(S.sessionStateOf({ signals: { work }, alive: false, responseReady: false, nowMs: NOW }).state, '');
  // With a workflow the row still has one pill.
  assert.equal(S.pillFor(st({ work, workflows: { count: 1, started: 8, finished: 3 } })).kind, 'workflow');
});

test('text that was not sent shows while the session rests, and nowhere beside something more urgent', () => {
  const st = (signals, more) => S.sessionStateOf({ signals: { unsent: true, ...signals }, alive: true, responseReady: false, nowMs: NOW, ...more });
  assert.deepEqual(S.pillFor(st({})), { kind: 'unsent', text: 'not sent' });
  assert.deepEqual(S.pillFor(st({}, { responseReady: true })), { kind: 'unsent', text: 'not sent' });
  assert.equal(S.stateText(st({})), 'Idle · text at its prompt was not sent');
  for (const signals of [{ busy: true, busySinceMs: NOW }, { needsYou: true }, { aside: { untilMs: null } }, { faultId: 'f1' }]) assert.equal(st(signals).unsent, undefined, JSON.stringify(signals));
  assert.equal(st({}, { alive: false }).unsent, undefined);
});
