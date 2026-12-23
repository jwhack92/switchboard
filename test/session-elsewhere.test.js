'use strict';
// Sessions that run in another program: which files count (session-elsewhere.js),
// what main does at a click, and the question of the page (public/session-elsewhere.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createSessionElsewhere, askClaude, isSameProcess, backgroundId } = require('../session-elsewhere');
const { cut, load } = require('../test-support/source-cut');
const { HISTORY_OVER } = require('../test-support/open-failure');
const { buildAttachArgs } = require('../harnesses/claude');

const NOW = 1_800_000_000_000;
const settled = () => new Promise((done) => setTimeout(done, 5));
const file = (pid, sessionId, more) => [pid, { pid, sessionId, startedAt: NOW, kind: 'interactive', ...more }];

/** processes: pid → when it started. broken: there is no process list. */
function setup(t, { files = [], processes = {}, broken = false, agents = '[]', here = [], was = [] } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'elsewhere-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const h = { files, processes, samples: 0, stopped: 0, told: [], asked: 0, signals: [] };
  h.write = () => { for (const [pid, data] of h.files) fs.writeFileSync(path.join(dir, `${pid}.json`), JSON.stringify(data)); };
  h.write();
  h.elsewhere = createSessionElsewhere({
    dir, outsiders: () => h.files, runsHere: (id) => here.includes(id), wasHere: (pid) => was.includes(pid),
    askAgents: async () => { h.asked++; if (agents instanceof Error) throw agents; return agents; },
    onChange: (list) => h.told.push(list), log: { info() {}, warn() {}, error(...a) { throw a[1] || a[0]; } },
    kill: (pid, signal) => { h.signals.push(signal); if (!(pid in h.processes)) throw Object.assign(new Error(), { code: 'ESRCH' }); if (h.processes[pid] === 'other user') throw Object.assign(new Error(), { code: 'EPERM' }); },
    createSampler: () => ({
      sample: async () => { h.samples++; if (broken) throw new Error('no list'); return { atMs: NOW, slackMs: 0, rows: Object.entries(h.processes).map(([pid, startMs]) => ({ pid: Number(pid), startMs: Number.isFinite(startMs) ? startMs : null })) }; },
      stop() { h.stopped++; },
    }),
    setTimeout: (run, ms) => (ms > 1000 ? setTimeout(run, ms).unref() : setTimeout(run, 0)),
  });
  h.look = async () => { h.elsewhere.changed(); await settled(); return h.elsewhere.snapshot(); };
  return h;
}

test('a process counts only when it was there before the file', () => {
  const sample = { slackMs: 2000, rows: [{ pid: 1, startMs: NOW - 3000 }, { pid: 2, startMs: NOW + 2900 }, { pid: 3, startMs: NOW + 60000 }, { pid: 4, startMs: null }] };
  assert.deepEqual([1, 2, 3, 4, 5].map((pid) => isSameProcess(sample, pid, NOW)), [true, true, false, null, false]);
});

test('the rows: a live one is marked, one that is gone or whose number another program has is not', async (t) => {
  const h = setup(t, {
    files: [file(10, 'live'), file(11, 'gone'), file(12, 'reused'), file(13, 'bg', { kind: 'bg' }), file(14, 'no time', { startedAt: undefined }), [15, null]],
    processes: { 10: NOW - 500, 12: NOW + 3_600_000, 13: NOW - 500, 14: NOW, 15: NOW },
  });
  assert.deepEqual(await h.look(), { live: { background: false }, bg: { background: true } });
  await h.look();
  assert.deepEqual([h.samples, h.told.length, h.stopped], [1, 1, 1], 'the same files are not looked at again, and nobody is told');
  delete h.processes[10];
  assert.deepEqual(await h.look(), { bg: { background: true } });
  assert.equal(h.samples, 1);
  assert.ok(h.signals.every((s) => s === 0), 'no process is ever ended');
});

test('a row in the background also says that it works or asks', async (t) => {
  const bg = (pid, id, status, more) => file(pid, id, { kind: 'bg', status, ...more });
  const h = setup(t, {
    files: [bg(10, 'busy', 'busy'), bg(11, 'asks', 'waiting', { waitingFor: 'permission prompt' }), bg(12, 'menu', 'waiting', { waitingFor: 'dialog open' }),
      bg(13, 'rests', 'idle'), bg(14, 'new word', 'constructor'), file(15, 'window', { status: 'busy' }), bg(16, 'both', 'waiting'), file(17, 'both', { status: 'busy' })],
    processes: Object.fromEntries([10, 11, 12, 13, 14, 15, 16, 17].map((pid) => [pid, NOW])),
  });
  const plain = { background: true };
  assert.deepEqual(await h.look(), {
    busy: { background: true, state: 'busy' }, asks: { background: true, state: 'waiting' }, menu: plain, rests: plain, 'new word': plain,
    window: { background: false }, both: { background: true, state: 'waiting' },
  });
  h.files[0][1].status = 'idle';
  assert.deepEqual((await h.look()).busy, plain);
  assert.deepEqual([h.samples, h.told.length], [1, 2], 'a new status needs no process list');
});

test('without a process list no row is marked, but a click asks', async (t) => {
  const h = setup(t, { files: [file(10, 'S')], processes: { 10: NOW }, broken: true });
  assert.deepEqual(await h.look(), {});
  assert.deepEqual(await h.elsewhere.check('S'), { background: false, canAttach: false });
});

test('a click reads the files again', async (t) => {
  const h = setup(t, { files: [file(10, 'S'), file(11, 'old')], processes: { 10: NOW, 11: NOW + 60000, 12: 'other user' } });
  assert.deepEqual(await h.elsewhere.check('S'), { background: false, canAttach: false });
  assert.equal(await h.elsewhere.check('old'), null, 'its number belongs to another program');
  const before = h.samples;
  assert.equal(await h.elsewhere.check('not there'), null);
  assert.equal(h.samples, before, 'no process list when no file names it');
  h.processes = {};
  assert.equal(await h.elsewhere.check('S'), null, 'it has ended since');
  await settled();
  assert.deepEqual(h.elsewhere.snapshot(), {});
  assert.equal(h.asked, 0);
});

test('one that was stopped here a moment ago gets time to end', async (t) => {
  const h = setup(t, { files: [file(10, 'S')], processes: { 10: NOW }, was: [10] });
  const answer = h.elsewhere.check('S');
  h.processes = {};
  assert.equal(await answer, null);
  h.processes = { 10: NOW };
  assert.deepEqual(await h.elsewhere.check('S'), { background: false, canAttach: false }, 'it did not end');
});

test('one that runs here, and no folder at all, ask nothing', async (t) => {
  const h = setup(t, { files: [file(10, 'S')], processes: { 10: NOW }, here: ['S'] });
  assert.equal(await h.elsewhere.check('S'), null);
  const none = createSessionElsewhere({ dir: path.join(os.tmpdir(), 'not', 'there'), outsiders: () => [], runsHere: () => false, log: {} });
  assert.equal(await none.check('S'), null);
});

test('a background session is attached to by the id that claude agents gives', async (t) => {
  const agents = `hello from .bashrc [1]\n${JSON.stringify([{ kind: 'interactive', sessionId: 'S', id: 'no' }, { kind: 'background', sessionId: 'S', id: '7c5dcf5d' }])}\n`;
  const options = { files: [file(10, 'S', { kind: 'bg' })], processes: { 10: NOW } };
  const h = setup(t, { ...options, agents });
  assert.equal(h.elsewhere.attachId('S'), null, 'not before it was asked');
  assert.deepEqual(await h.elsewhere.check('S'), { background: true, canAttach: true });
  assert.equal(h.elsewhere.attachId('S'), '7c5dcf5d');
  for (const no of ['[]', 'agent view is off', new Error('code 1')]) {
    const other = setup(t, { ...options, agents: no });
    assert.deepEqual(await other.elsewhere.check('S'), { background: true, canAttach: false });
    assert.equal(other.elsewhere.attachId('S'), null);
  }
  for (const id of ['--help', '$(x)', 'a b', '', 7, undefined]) assert.equal(backgroundId(JSON.stringify([{ kind: 'background', sessionId: 'S', id }]), 'S'), null, String(id));
  assert.deepEqual(buildAttachArgs('7c5dcf5d'), ['attach', '7c5dcf5d']);
});

test('the real process list knows this process, and not a file from before it', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'elsewhere-'));
  const child = spawn(process.execPath, ['-e', 'process.stdout.write(String(Date.now())); setInterval(() => {}, 1000)'], { stdio: ['ignore', 'pipe', 'ignore'] });
  t.after(() => { child.kill(); fs.rmSync(dir, { recursive: true, force: true }); });
  const startedAt = Number(await new Promise((done) => child.stdout.once('data', done)));
  const elsewhere = createSessionElsewhere({
    dir, outsiders: () => [], runsHere: () => false, log: { info() {}, warn(text) { throw new Error(text); } },
    // A click waits 6 s for the list. On Windows it takes 1.7 to 5.4 s while five other test files run, most
    // of it for PowerShell to start, and once took longer. Here only the answer counts; the sampler gives up after 20 s.
    setTimeout: (run, ms) => setTimeout(run, ms * 10),
  });
  const put = (at) => fs.writeFileSync(path.join(dir, `${child.pid}.json`), JSON.stringify({ sessionId: 'S', startedAt: at }));
  put(startedAt);
  assert.deepEqual(await elsewhere.check('S'), { background: false, canAttach: false });
  put(startedAt - 60000);
  assert.equal(await elsewhere.check('S'), null);
});

test('askClaude: what it prints, or why not', async () => {
  const run = (code) => askClaude({ how: 'shell', file: process.execPath, args: ['-e', code] }, { env: process.env, cwd: os.tmpdir() });
  assert.equal(await run('process.stdin.on("end", () => console.log("[]")).resume()'), '[]\n', 'its input is closed');
  await assert.rejects(run('process.exit(1)'));
  await assert.rejects(askClaude({ how: 'none', error: 'claude was not found' }, {}), /not found/);
});

// --- The page ---

test('the mark in the row: what it says, and nothing twice for one that is open here', () => {
  const ctx = load(fs.readFileSync(path.join(__dirname, '..', 'public', 'session-elsewhere.js'), 'utf8'), {
    file: 'page', globals: {
      activePtyIds: new Set(['open here']), activeSessionId: null,
      document: { querySelectorAll: () => [], getElementById: () => null, createElement: () => ({ dataset: {} }) },
    },
  });
  ctx.applySessionsElsewhere({
    busy: { background: true, state: 'busy' }, asks: { background: true, state: 'waiting' }, rests: { background: true },
    'open here': { background: true, state: 'waiting' }, window: { background: false },
  });
  const said = (id) => { const chip = ctx.buildElsewhereChip(id); return [chip.textContent, chip.dataset.state]; };
  assert.deepEqual(['busy', 'asks', 'rests', 'open here', 'window', 'none'].map(said), [
    ['background: works', 'busy'], ['background: asks', 'waiting'], ['background', ''], ['background', ''], ['elsewhere', ''], ['', ''],
  ]);
  assert.match(ctx.elsewhereTitle('asks'), /waits for your answer/);
});

function page(answers, found = null) {
  const calls = [];
  const ctx = load(fs.readFileSync(path.join(__dirname, '..', 'public', 'session-elsewhere.js'), 'utf8')
    + cut('public/open-failure.js', 'async function askForTerminal(', 'function openFailureReason(') + HISTORY_OVER
    + cut('public/app.js', '/** Takes away the terminal of a session main did not open.', '// --- The sessions of the last run ---'), {
    file: 'page',
    globals: {
      window: { api: { resizeTerminal() {}, openTerminal: async (_id, _path, _isNew, options) => {
        calls.push(['start', options.elsewhere || '']);
        return found && !options.elsewhere ? { ok: false, error: 'it runs in another program', elsewhere: found } : { ok: true };
      } } },
      confirmDialog: async (message, options) => { calls.push(['ask', options.title, options.confirm, options.other || '']); return answers.shift(); },
      showJsonlViewer: async (s) => { calls.push(['messages', s.sessionId]); },
      SessionChains: require('../test-support/no-session-chains'), openSessions: new Map(), sessionMap: new Map(), gridCards: new Map(), pendingSessions: new Map(), gridViewActive: false,
      activeSessionId: null, activePtyIds: new Set(), setActiveSession: (id) => { ctx.activeSessionId = id; }, terminalHeader: { style: {} }, placeholder: { style: {} },
      createTerminalEntry: (s) => { ctx.openSessions.set(s.sessionId, { session: s, terminal: { write() {} } }); return ctx.openSessions.get(s.sessionId); },
      destroySession: (id) => { calls.push(['drop']); ctx.openSessions.delete(id); },
      sessionStartOptions: async (_id, _path, chosen) => chosen || { model: 'm' },
      showSession: (id) => { calls.push(['show', id]); ctx.activeSessionId = id; }, sizeToStartWith: () => null, takeStartSize() {}, pollActiveSessions() {}, launchTerminalSession() {}, takeViewTurn: () => () => true, fitUnseen() {},
    },
  });
  return { calls, ctx, open: (...more) => ctx.openSession({ sessionId: 'S', summary: 'Pier', projectPath: '/p' }, ...more) };
}

test('a click on one that runs elsewhere: open it anyway, look at its messages, or nothing', async () => {
  const other = { background: false, canAttach: false };
  const ask = ['ask', 'Open “Pier” here too?', 'Message history', 'Open here anyway'];
  for (const [answer, ...then] of [['other', ['show', 'S'], ['start', 'open']], [true, ['messages', 'S']], [false]]) {
    const { calls, ctx, open } = page([answer], other);
    await open();
    assert.deepEqual(calls, [['show', 'S'], ['start', ''], ['drop'], ask, ...then]);
    assert.equal(ctx.openSessions.has('S'), answer === 'other');
  }
});

test('a click on one that went on and may still run: the same question in other words, and no way to attach', async () => {
  for (const kept of ['no-answer', 'other-version', 'in-use', 'late']) {
    const { calls, ctx, open } = page(['other'], { kept });
    const asked = [];
    const { confirmDialog } = ctx;
    ctx.confirmDialog = (message, options) => { asked.push(message); return confirmDialog(message, options); };
    await open();
    assert.deepEqual(calls.slice(3), [['ask', 'Open “Pier” here too?', 'Message history', 'Open here anyway'], ['show', 'S'], ['start', 'open']]);
    assert.match(asked[0], /(?:has it now|may still run)[^]*Two programs would write into one conversation/);
  }
});

test('a click on a background session: attach, messages, or nothing', async () => {
  const ask = ['ask', 'Attach “Pier”?', 'Attach', 'Message history'];
  for (const [answer, ...then] of [[true, ['show', 'S'], ['start', 'attach']], ['other', ['messages', 'S']], [false]]) {
    const { calls, open } = page([answer], { background: true, canAttach: true });
    await open();
    assert.deepEqual(calls, [['show', 'S'], ['start', ''], ['drop'], ask, ...then]);
  }
  const lost = page([true], { background: true, canAttach: false });
  await lost.open();
  assert.deepEqual(lost.calls.slice(3), [['ask', '“Pier” cannot be opened here', 'Message history', ''], ['messages', 'S']], 'no way to open it is offered');
});

test('the question does not come over a session that was clicked in the meantime', async () => {
  const { calls, ctx, open } = page(['other'], { background: false, canAttach: false });
  const notes = [];
  ctx.showStatusNote = (note) => notes.push(note);
  const opening = open();
  ctx.activeSessionId = 'another';
  await opening;
  assert.deepEqual(calls, [['show', 'S'], ['start', ''], ['drop']], 'nobody is asked');
  assert.equal(ctx.activeSessionId, 'another');
  assert.equal(notes[0].text, 'Pier was not opened: it runs in another program.');
  await notes[0].action.run();
  assert.deepEqual(calls.slice(3), [['ask', 'Open “Pier” here too?', 'Message history', 'Open here anyway'], ['show', 'S'], ['start', 'open']]);
});

test('the sessions of the last run are not asked about, and stay closed', async () => {
  const { calls, open } = page([], { background: false, canAttach: false });
  assert.equal((await open(null, { focus: false })).error, 'it runs in another program');
  assert.deepEqual(calls, [['start', ''], ['drop']]);
});

test('a file that a scanner holds, or that is half written, does not say that nobody runs the session', async (t) => {
  const h = setup(t, { files: [file(10, 'live')], processes: { 10: NOW - 500 } });
  const { readFile } = fs.promises;
  let held = 2;
  t.mock.method(fs.promises, 'readFile', async (...args) => {
    if (held-- <= 0) return readFile(...args);
    if (held) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
    return '{"pid":10,';
  });
  assert.deepEqual(await h.elsewhere.check('live'), { background: false, canAttach: false });
  held = Infinity;
  assert.deepEqual(await h.elsewhere.check('live'), { background: false, canAttach: false }, 'held for long: what it said before counts');
  assert.equal(await h.elsewhere.check('other'), null);
});

test('the sessions that may be open are known before anybody watches: those whose process is there', async (t) => {
  const h = setup(t, { files: [file(10, 'live'), file(11, 'gone'), file(12, 'other', {})], processes: { 10: NOW - 500, 12: 'other user' } });
  assert.deepEqual([...await h.elsewhere.maybeOpen()].sort(), ['live', 'other']);
  assert.deepEqual([h.elsewhere.snapshot(), h.samples], [{}, 0], 'no process list for that');
});
