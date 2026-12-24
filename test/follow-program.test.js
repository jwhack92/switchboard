'use strict';
// A terminal follows its program to another session, by the status file of the
// program alone and without the note of a hook: cli-status.js (onMoved) and
// session-transitions.js (followProgram) together, on real folders with the
// real watcher of the status files.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createCliStatus } = require('../cli-status');
const transitions = require('../session-transitions');
const { createSessionLinks, nearestParts } = require('../session-links');
const { chainsOf } = require('../public/session-chains');

const uuid = (digit) => [8, 4, 4, 4, 12].map((n) => String(digit).repeat(n)).join('-');
const [A, B, C, D, X] = [1, 2, 3, 4, 'e'].map(uuid);
const TAG = uuid('a');
const FOLDER = 'C--work-harbor';
const LONG_AGO = Date.now() - 86_400_000;

const until = async (fn, what) => {
  for (const end = Date.now() + 10_000; Date.now() < end;) { if (fn()) return; await new Promise((r) => setTimeout(r, 10)); }
  assert.fail('timed out: ' + (typeof what === 'function' ? what() : what));
};
/** Until all that was written is read, and nothing is to be looked at again (setup). What must not come would have come by then. */
let quiet;

const user = (id, at = Date.now(), extra) => ({ type: 'user', sessionId: id, timestamp: new Date(at).toISOString(), message: { role: 'user', content: 'hello' }, ...extra });
/** What Claude Code writes ahead of the first message, after a /clear. */
const derived = (id, from, via = 'clear') => ({ type: 'derived-from', v: 1, sessionId: id, sessions: [via, 'compact'].map((v) => ({ type: 'claude_code_session', id: from, via: v })) });

function setup(t, { notes = new Map(), meta = {}, linkParts } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'follow-program-'));
  const dir = path.join(root, 'sessions'), projects = path.join(root, 'projects');
  fs.mkdirSync(dir);
  const sessions = new Map(), told = [], calls = [], lines = [], owners = new Map();
  const log = {};
  for (const level of ['debug', 'info', 'warn', 'error']) log[level] = (...args) => { if (level !== 'debug') lines.push(level + ' ' + args.join(' ')); };
  const call = (name) => (oldId, newId) => { calls.push(`${name} ${oldId[0]}>${newId[0]}`); };
  transitions.init({
    PROJECTS_DIR: projects, activeSessions: sessions, log, rekeyMcpServer: call('mcp'),
    rekeyOwner: (oldId, newId) => { if (owners.has(oldId)) { owners.set(newId, owners.get(oldId)); owners.delete(oldId); } },
    sendToOwner: (id, channel, oldId, newId, kind, info) => { told.push([oldId[0] + '>' + newId[0], kind || 'same', info, owners.get(id)]); },
    copySessionAssignment: call('project'), rekeyPlanLinks: call('plan'), rekeyScheduleSession: call('schedule'),
    copyStar: call('star'), copyKeepCopy: call('keep'), copyLabels: call('labels'), rekeyAside: call('aside'), copyStartOptions: call('start'),
    copyHandoffOff: call('off'), resumed: call('resumed'), linkParts: linkParts || ((oldId, newId, kind) => call('link ' + kind)(oldId, newId)),
    getMeta: (id) => meta[id],
    readClearOrigin: (id) => notes.get(id) || null, setTimer: () => ({}), clearTimer: () => {},
  });
  // What this one reads and what it looks at once more, so that nobody has to wait blindly.
  let reads = 0;
  const looks = new Set();
  const counted = { ...fs, promises: { ...fs.promises, async readFile(...args) { reads++; try { return await fs.promises.readFile(...args); } finally { reads--; } } } };
  const later = (fn, ms) => { const timer = setTimeout(() => { looks.delete(timer); fn(); }, ms); looks.add(timer); return timer; };
  const status = createCliStatus({
    dir, sessions, log, onStatus() {}, fs: counted, setTimeout: later,
    idOf: (record) => transitions.keyOf(record),
    onMoved: (record, id, sinceMs) => transitions.followProgram(record, id, sinceMs),
  });
  // The events of a folder come in their order: when that of the mark is here, those before it are too.
  const seen = new Set();
  const watch = fs.watch(dir, (_event, name) => seen.add(String(name)));
  watch.on('error', () => {});
  let marks = 0;
  quiet = async () => {
    const mark = `mark-${++marks}`;
    fs.writeFileSync(path.join(dir, mark), '');
    await until(() => seen.has(mark), 'the watch of the test');
    const isBusy = () => reads > 0 || looks.size > 0;
    do {
      await until(() => !isBusy(), 'all to be read');
      await new Promise((r) => setTimeout(r, 40));
    } while (isBusy());
  };
  t.after(() => { watch.close(); status.stop(); fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
  const started = new Map();
  const file = (id, folder = FOLDER) => path.join(projects, folder, id + '.jsonl');
  const s = {
    sessions, told, calls, lines, owners, status, notes,
    write(id, entries, folder = FOLDER) {
      fs.mkdirSync(path.join(projects, folder), { recursive: true });
      fs.appendFileSync(file(id, folder), entries.map((e) => (typeof e === 'string' ? e : JSON.stringify(e) + '\n')).join(''));
    },
    detect: (folder = FOLDER) => transitions.detectSessionTransitions(folder),
    open(id, extra) {
      const record = {
        pty: { pid: 1 }, exited: false, isPlainTerminal: false, _openedAt: Date.now(), projectFolder: FOLDER, hostToken: TAG,
        knownJsonlFiles: new Set(fs.existsSync(path.join(projects, FOLDER)) ? fs.readdirSync(path.join(projects, FOLDER)) : []), ...extra,
      };
      sessions.set(id, record);
      return record;
    },
    /** The program with this pid says that it is on this session. */
    put(pid, sessionId, extra) {
      if (!started.has(pid)) started.set(pid, Date.now());
      fs.writeFileSync(path.join(dir, pid + '.json'), JSON.stringify({ pid, sessionId, kind: 'interactive', startedAt: started.get(pid), status: 'idle', statusUpdatedAt: Date.now(), ...extra }));
    },
    moved: (pid, id, extra) => s.put(pid, id, { sessionSince: Date.now(), ...extra }),
    /** A terminal on `id` whose program the app has seen there. The conversation is from yesterday. */
    async running(id, pid, extra) {
      if (!fs.existsSync(file(id))) s.write(id, [user(id, LONG_AGO)]);
      const record = s.open(id, extra);
      status.watch();
      s.put(pid, id);
      await until(() => record._cli?.on === id, 'the file of ' + pid);
      return record;
    },
    waits: (record, id) => until(() => record.movedTo?.id === id, () => `${id} seen, had ${JSON.stringify(record.movedTo)} ${lines}`),
    on: (record, id) => until(() => sessions.get(id) === record, () => `the terminal under ${id}, had ${[...sessions.keys()]} ${lines}`),
    kinds: () => told.map(([way, kind]) => `${way} ${kind}`),
  };
  return s;
}

test('/clear without a note: followed when the new conversation has its first message, as a clear', async (t) => {
  const s = setup(t);
  const a = await s.running(A, 700);
  s.owners.set(A, 7);
  const since = Date.now();
  s.moved(700, C, { sessionSince: since });
  await s.waits(a, C);
  s.detect();
  assert.equal(s.sessions.get(A), a, 'nothing is written: a restart opens the conversation that was cleared');
  assert.deepEqual(s.told, []);
  s.write(C, [derived(C, A)]);
  s.detect();
  assert.equal(s.sessions.get(A), a, 'the first message is still to come');
  s.owners.set(A, 8); // the session went to another window meanwhile
  s.write(C, [user(C)]);
  s.detect();
  assert.deepEqual([...s.sessions.keys()], [C]);
  assert.equal(s.sessions.get(C), a);
  assert.equal(a.realSessionId, C);
  assert.deepEqual(a.priorIds, [A]);
  assert.deepEqual(s.told, [['1>3', 'clear', { clearedAtMs: since }, 8]]);
  assert.deepEqual(s.calls, ['mcp', 'project', 'plan', 'schedule', 'star', 'keep', 'labels', 'aside', 'start', 'off', 'link clear'].map((name) => name + ' 1>3'));
  s.detect();
  assert.equal(s.told.length, 1, 'told once');
});

test('a /clear that was seen late, with its conversation on disk already, is still a clear', async (t) => {
  const s = setup(t);
  const a = await s.running(A, 700);
  const sessionSince = Date.now();
  s.write(C, [derived(C, A), user(C)]);
  s.detect();
  s.moved(700, C, { sessionSince });
  await s.on(a, C);
  assert.deepEqual(s.kinds(), ['1>3 clear']);
});

test('several /clear in a row, one of them with nothing written, then /resume back to the first', async (t) => {
  const s = setup(t);
  const a = await s.running(A, 700);
  s.moved(700, B); await s.waits(a, B);
  s.moved(700, C); await s.waits(a, C);
  s.write(C, [derived(C, B), user(C)]);
  s.detect();
  await s.on(a, C);
  s.moved(700, D); await s.waits(a, D);
  s.write(D, [derived(D, C), user(D)]);
  s.detect();
  await s.on(a, D);
  s.moved(700, A); await s.on(a, A);
  assert.deepEqual(s.kinds(), ['1>3 clear', '3>4 clear', '4>1 resume']);
  assert.deepEqual(a.priorIds, [C, D], 'the id it has is no earlier one');
  assert.deepEqual(a.leftByResume, [C, D]);
  // C once began with a /clear of A. Going back to it is no /clear, though its file still says so.
  s.moved(700, C, { sessionSince: Date.now() + 5000 }); await s.on(a, C);
  assert.equal(s.kinds().at(-1), '1>3 resume');
});

test('/clear and /resume back before anything was written changes nothing', async (t) => {
  const s = setup(t);
  const a = await s.running(A, 700);
  s.moved(700, C); await s.waits(a, C);
  s.moved(700, A); await until(() => a.movedTo === null, 'back');
  s.detect();
  assert.deepEqual(s.told, []);
  assert.deepEqual([...s.sessions.keys()], [A]);
});

test('/resume of an old conversation: followed at once, and nothing of the one that was left goes along', async (t) => {
  const s = setup(t);
  // It began with a /clear of A itself, long ago.
  s.write(X, [derived(X, A), user(X, LONG_AGO)]);
  const a = await s.running(A, 700);
  s.moved(700, X, { sessionSince: Date.now() + 5000 }); // the test has written "long ago" only now
  await s.on(a, X);
  assert.deepEqual(s.told, [['1>e', 'resume', undefined, undefined]]);
  assert.deepEqual(s.calls, ['mcp 1>e', 'resumed 1>e']);
  assert.deepEqual(a.leftByResume, [A], 'the one that was left does not go on here');
});

test('a piece of work stays one: each /clear is one more part of it, and /resume between its parts is none', async (t) => {
  const rows = new Map(), notes = new Map(), puts = [];
  const links = createSessionLinks({
    readNote: (id) => notes.get(id) || null, log: { info() {}, warn() {} }, sessions: () => [],
    db: {
      listSessionLinks: () => [...rows.values()], copyStar() {},
      putSessionLink: (sessionId, continues, kind) => { puts.push(`${continues[0]}>${sessionId[0]} ${kind}`); rows.set(sessionId, { sessionId, continues, kind }); },
    },
  });
  const s = setup(t, { notes, linkParts: links.moved });
  const a = await s.running(A, 700);
  const clear = async (from, to) => {
    s.moved(700, to); await s.waits(a, to);
    s.write(to, [derived(to, from), user(to)]);
    s.detect(); await s.on(a, to);
    // The hook has its say too, and later.
    notes.set(to, { v: 1, session_id: to, source: 'clear', host_token: TAG, cleared_from: from, prior: [], ts: Date.now() / 1000 });
    s.detect();
  };
  const resume = async (id) => { s.moved(700, id, { sessionSince: Date.now() + 5000 }); await s.on(a, id); };
  await clear(A, C);
  await resume(A);
  await resume(C);
  await clear(C, D);
  await resume(A);
  assert.deepEqual(s.kinds(), ['1>3 clear', '3>1 resume', '1>3 resume', '3>4 clear', '4>1 resume']);
  assert.deepEqual(puts, ['1>3 clear', '3>4 clear']);
  const goesOn = nearestParts([...rows.values()], () => true);
  const chain = chainsOf([A, C, D].map((sessionId, i) => ({ sessionId, created: `2026-12-2${i}`, goesOn: goesOn.get(sessionId) }))).get(A);
  assert.deepEqual(chain.map(({ sessionId }) => sessionId), [A, C, D]);
});

test('/resume of a fork made earlier is no fork', async (t) => {
  const s = setup(t);
  s.write(X, [user(X, LONG_AGO, { forkedFrom: { sessionId: A } })]);
  const a = await s.running(A, 700);
  s.moved(700, X, { sessionSince: Date.now() + 5000 });
  await s.on(a, X);
  assert.deepEqual(s.kinds(), ['1>e resume']);
});

test('a fork and an accepted plan are told as what they are, whether the status or the file is seen first', async (t) => {
  const plan = { planContent: '# Do it', slug: 'calm-river' };
  const headsNow = () => ({ // a message from before the move would be a session that was there already
    fork: [user(C, LONG_AGO, { forkedFrom: { sessionId: A } })],
    'fork that only its first line names': [derived(C, A, 'fork'), user(C)],
    'plan-accept': [derived(C, A), user(C, Date.now(), plan)],
  });
  for (const name of Object.keys(headsNow())) {
    for (const first of ['status', 'file']) {
      await t.test(`${name}, ${first} first`, async (t) => {
        const s = setup(t);
        const a = await s.running(A, 700);
        const sessionSince = Date.now();
        const head = headsNow()[name];
        if (first === 'status') { s.moved(700, C); await s.waits(a, C); s.write(C, head); s.detect(); }
        else { s.write(C, head); s.detect(); s.moved(700, C, { sessionSince }); }
        await s.on(a, C);
        await quiet();
        assert.deepEqual(s.kinds(), ['1>3 same']);
        const kind = name.split(' ')[0];
        assert.ok(s.lines.some((l) => l.endsWith(`(${kind})`)), s.lines.join('\n'));
      });
    }
  }
});

// Claude Code makes the message of an accepted plan, runs the SessionEnd hooks, and only then goes on to it.
test('an accepted plan is told as one when slow hooks ran in between, wherever it is seen first', async (t) => {
  for (const first of ['status', 'file', 'file, half written']) {
    await t.test(first, async (t) => {
      const s = setup(t);
      const a = await s.running(A, 700);
      const sessionSince = Date.now();
      const head = user(C, sessionSince - 240_000, { planContent: '# Do it', slug: 'calm-river' });
      if (first === 'status') { s.moved(700, C, { sessionSince }); await s.waits(a, C); }
      if (first === 'file, half written') { s.write(C, [{ type: 'mode', sessionId: C }]); s.detect(); }
      s.write(C, [head]);
      if (first === 'status') s.detect(); else s.moved(700, C, { sessionSince });
      await s.on(a, C);
      assert.deepEqual(s.kinds(), ['1>3 same']);
      assert.deepEqual(s.calls, ['mcp', 'project', 'plan', 'schedule', 'keep', 'labels', 'aside', 'start', 'off', 'link plan-accept'].map((name) => name + ' 1>3'));
    });
  }
});

test('/resume: the terminal is filed where its conversation is now', async (t) => {
  for (const [name, filed, expected] of [
    ['in no project', undefined, [null, null]],
    ['in another one', { projectId: 'P2', trackId: 'T2' }, ['P2', 'T2']],
    ['in a project, in no track', { projectId: 'P2', trackId: null }, ['P2', null]],
  ]) {
    await t.test(name, async (t) => {
      const s = setup(t, { meta: { [X]: filed } });
      s.write(X, [user(X, LONG_AGO)]);
      const a = await s.running(A, 700, { projectId: 'P1', trackId: 'T1' });
      s.moved(700, X, { sessionSince: Date.now() + 5000 });
      await s.on(a, X);
      assert.deepEqual([a.projectId, a.trackId], expected);
    });
  }
  const s = setup(t);
  const a = await s.running(A, 700, { projectId: 'P1', trackId: 'T1' });
  s.moved(700, C); await s.waits(a, C);
  s.write(C, [user(C)]); s.detect();
  assert.deepEqual([a.projectId, a.trackId], ['P1', 'T1'], 'a /clear goes on in its project');
});

test('/clear out of a conversation the terminal was not followed to takes nothing of the one it was on', async (t) => {
  const plan = { planContent: '# Do it', slug: 'calm-river' };
  for (const [name, folder, head] of [
    ['another terminal has it', FOLDER, [derived(D, B), user(D)]],
    ['another terminal has it, and nothing says where the new one is from', FOLDER, [user(D)]],
    ['another terminal has it, and a plan was accepted there', FOLDER, [user(D, Date.now(), plan)]],
    ['it is in another folder', 'C--work-lighthouse', [user(D)]],
  ]) {
    for (const again of [false, true]) {
      await t.test(name + (again ? ', and a second /clear' : ''), async (t) => {
        const s = setup(t);
        s.write(B, [user(B, LONG_AGO)], folder);
        const a = await s.running(A, 700);
        if (folder === FOLDER) await s.running(B, 701);
        s.moved(700, B); await s.waits(a, B);
        if (again) { s.moved(700, C); await s.waits(a, C); }
        s.moved(700, D); await s.waits(a, D);
        s.write(D, head); s.detect();
        assert.equal(s.sessions.get(D), a);
        assert.deepEqual(s.kinds(), ['1>4 resume']);
        assert.deepEqual(s.calls, ['mcp 1>4', 'resumed 1>4']);
      });
    }
  }
});

test('two quick /clear are a /clear of the first conversation, also when the one between has its message', async (t) => {
  for (const between of [[], [user(C)]]) {
    await t.test(between.length ? 'written' : 'not written', async (t) => {
      const s = setup(t);
      const a = await s.running(A, 700);
      s.moved(700, C); await s.waits(a, C);
      if (between.length) s.write(C, between);
      s.moved(700, D); await s.waits(a, D);
      s.write(D, [derived(D, C), user(D)]); s.detect();
      assert.deepEqual(s.kinds(), ['1>4 clear']);
    });
  }
});

test('neither a late note nor a late look at the files moves a terminal whose program has gone back', async (t) => {
  for (const [name, head] of [['clear', [derived(C, A), user(C)]], ['fork', [user(C, Date.now(), { forkedFrom: { sessionId: A } })]]]) {
    await t.test(name, async (t) => {
      const s = setup(t);
      const a = await s.running(A, 700);
      s.moved(700, C); await s.waits(a, C);
      s.write(C, head);
      s.moved(700, A); await until(() => a.movedTo === null, 'back');
      if (name === 'clear') s.notes.set(C, { v: 1, session_id: C, source: 'clear', host_token: TAG, cleared_from: A, prior: [], ts: Date.now() / 1000 });
      s.detect(); s.detect();
      assert.deepEqual([...s.sessions.keys()], [A]);
      assert.deepEqual(s.told, []);
      s.moved(700, C); await s.on(a, C); // it goes there once more
    });
  }
});

test('the note of a hook and the status file tell of one /clear once, whichever is first', async (t) => {
  const note = { v: 1, session_id: C, source: 'clear', host_token: TAG, cleared_from: A, prior: [], ts: Date.now() / 1000 };
  for (const first of ['note', 'status']) {
    await t.test(first, async (t) => {
      const s = setup(t);
      const a = await s.running(A, 700);
      if (first === 'status') { s.moved(700, C); await s.waits(a, C); }
      else s.notes.set(C, note);
      s.write(C, [derived(C, A), user(C)]);
      s.detect();
      await s.on(a, C);
      if (first === 'status') s.notes.set(C, note); else s.moved(700, C);
      await quiet();
      s.detect();
      assert.deepEqual(s.kinds(), ['1>3 clear']);
      assert.equal(a.movedTo ?? null, null);
    });
  }
});

test('at the start the file may name another session first: only a change away from the own one counts', async (t) => {
  const s = setup(t);
  s.write(A, [user(A, LONG_AGO)]);
  s.write(X, [user(X, LONG_AGO)]);
  const a = s.open(A, { pty: { pid: 700 } });
  s.status.watch();
  s.put(700, X);                       // before --resume has loaded the conversation
  await until(() => a._cli, 'the file');
  s.write(B, [user(B, LONG_AGO)]);
  s.put(700, B);
  await quiet();
  assert.deepEqual([...s.sessions.keys()], [A]);
  s.put(700, A);
  await until(() => a._cli.on === A, 'its own id');
  assert.deepEqual(s.told, []);
  s.moved(700, X);
  await s.on(a, X);
});

test('two terminals never end under one id', async (t) => {
  const s = setup(t);
  s.write(B, [user(B, LONG_AGO)]);
  s.write(X, [user(X, LONG_AGO)]);
  const a = await s.running(A, 700), b = await s.running(B, 701);
  s.moved(700, B); await s.waits(a, B);
  s.detect(); s.detect();
  assert.deepEqual([...s.sessions], [[A, a], [B, b]]);
  assert.equal(s.lines.filter((l) => l.startsWith('warn')).length, 1, 'one line, not one for every look');
  // The other one leaves: now the id is free, and the late Stop under it goes to nobody else.
  s.moved(701, X, { sessionSince: Date.now() + 5000 });
  await s.on(b, X);
  await s.on(a, B);
  assert.deepEqual(b.priorIds, []);
  assert.deepEqual(a.priorIds, [A]);
});

test('a conversation in the folder of another project is not followed, and one line says so', async (t) => {
  const s = setup(t);
  const a = await s.running(A, 700);
  s.moved(700, X); await s.waits(a, X);
  s.write(X, [user(X, LONG_AGO)], 'C--work-lighthouse');
  s.detect('C--work-lighthouse'); s.detect('C--work-lighthouse');
  assert.deepEqual([...s.sessions.keys()], [A]);
  assert.equal(s.lines.filter((l) => l.startsWith('warn') && l.includes('C--work-lighthouse')).length, 1);
});

test('a /clear before the first message in a new worktree is followed into its folder, an older conversation of another worktree is not', async (t) => {
  const s = setup(t);
  const TREE = FOLDER + '--claude-worktrees-tide', OTHER = FOLDER + '--claude-worktrees-old';
  s.status.watch();
  const a = s.open(A, { worktreeLaunch: true, hostToken: null });
  s.put(700, A); await until(() => a._cli?.on === A, 'the file');
  s.write(X, [user(X, LONG_AGO)], OTHER);
  s.moved(700, X, { sessionSince: Date.now() + 5000 }); await s.waits(a, X);
  s.detect(OTHER);
  assert.equal(a.projectFolder, FOLDER);
  s.moved(700, C); await s.waits(a, C);
  s.write(C, [derived(C, A), user(C)], TREE);
  s.detect(TREE);
  assert.equal(s.sessions.get(C), a);
  assert.equal(a.projectFolder, TREE);
  assert.deepEqual(s.kinds(), ['1>3 clear']);
});

test('what does not belong to the program of a terminal is not followed', async (t) => {
  const s = setup(t);
  s.write(X, [user(X, LONG_AGO)]);
  const a = await s.running(A, 700);
  const stays = async (what) => { await quiet(); assert.deepEqual([...s.sessions.keys()], [A], what); assert.deepEqual(s.told, [], what); };
  s.moved(700, X, { startedAt: Date.now() + 60_000 }); await stays('the pid of a program that has ended, given out again');
  s.moved(700, X, { kind: 'bg' }); await stays('in the background');
  s.put(700, A); s.moved(702, X); await stays('a program outside the app');
  s.moved(700, '../../' + X); await stays('no session id');
  a.exited = true;
  s.moved(700, X); await stays('the terminal has ended');
});

test('a plain terminal and one that shows a background session follow nothing', async (t) => {
  const s = setup(t);
  s.write(X, [user(X, LONG_AGO)]);
  s.status.watch();
  s.open(A, { isPlainTerminal: true, pty: { pid: 700 } });
  s.open(B, { attachedTo: 'job-1', pty: { pid: 701 } });
  s.put(700, A); s.put(701, B); await quiet();
  s.moved(700, X); s.moved(701, X); await quiet();
  assert.deepEqual([...s.sessions.keys()], [A, B]);
});

test('two programs on the session of a terminal: followed only if its own process is known', async (t) => {
  for (const [what, pid, ends] of [['behind a shell', 1, A], ['started by the terminal itself', 700, X]]) {
    await t.test(what, async (t) => {
      const s = setup(t);
      s.write(X, [user(X, LONG_AGO)]);
      const a = await s.running(A, 700, { pty: { pid } });
      s.put(705, A);
      await until(() => a._cli.shared, 'the second one');
      s.moved(700, X);
      await quiet();
      assert.deepEqual([...s.sessions.keys()], [ends]);
    });
  }
});
