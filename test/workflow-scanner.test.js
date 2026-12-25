// The one main-process timer that counts each live session's running workflows
// from Claude Code's journals (workflow-scanner.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { createWorkflowScanner, countLines, BACKSTOP_MS, SCAN_EVERY_MS, QUIET_SCAN_MS } = require('../workflow-scanner');

const started = (n, from = 0) => Array.from({ length: n }, (_, i) => ({ type: 'started', key: `v2:k${from + i}`, agentId: `a${from + i}` }));
const result = (n, from = 0) => Array.from({ length: n }, (_, i) => ({ type: 'result', key: `v2:k${from + i}`, agentId: `a${from + i}` }));
const failed = (n, from = 0) => Array.from({ length: n }, (_, i) => ({ type: 'failed', key: `v2:k${from + i}`, agentId: `a${from + i}` }));
const lines = (items) => items.map((item) => JSON.stringify(item) + '\n').join('');

/** The counts alone: since when it runs and who is at work has tests of its own. */
const plain = (list) => list.map(({ startedMs, running, ...counts }) => counts);

const record = (extra) => ({
  projectFolder: 'C--work-demo', _openedAt: Date.now() - 5000, exited: false, isPlainTerminal: false, ...extra,
});

function rig(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-wf-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const h = { dir, changed: [], ticks: 0, ahead: 0, bytes: 0 };
  h.rec = record();
  h.map = new Map([['s1', h.rec]]);
  h.now = () => Date.now() + h.ahead;
  h.fs = {
    ...fs,
    readSync: (...args) => {
      const n = fs.readSync(...args);
      h.bytes += n;
      return n;
    },
  };
  h.scanner = (extra) => createWorkflowScanner({
    projectsDir: dir, activeSessions: h.map, fs: h.fs, now: h.now,
    onChange: (key) => h.changed.push(key), onTick: () => { h.ticks += 1; }, ...extra,
  });
  h.sc = h.scanner();
  h.file = (id, wf) => path.join(dir, 'C--work-demo', id, 'subagents', 'workflows', wf, 'journal.jsonl');
  h.write = (id, wf, items) => {
    const file = h.file(id, wf);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, lines(items));
    return file;
  };
  h.counts = (key = 's1', session = h.rec) => h.sc.countsFor(key, session);
  h.pill = () => {
    const c = h.counts();
    return c ? [c.finished, c.started] : null;
  };
  return h;
}

test('the constants: a 5 s scan and a 2 hour backstop', () => {
  assert.equal(SCAN_EVERY_MS, 5000);
  assert.equal(BACKSTOP_MS, 2 * 60 * 60 * 1000);
});

test('countLines adds the keys of complete lines and hands back the unfinished one', () => {
  const acc = countLines(lines([{ type: 'launched' }, ...started(2), ...result(1), ...failed(1, 1)]) + '{"type":"resu');
  assert.deepEqual([...acc.started], ['v2:k0', 'v2:k1']);
  assert.deepEqual([...acc.results], ['v2:k0']);
  assert.deepEqual([...acc.failed], ['v2:k1']);
  assert.equal(acc.rest, '{"type":"resu');
  countLines('null\n7\n{"type":"started","key":5}\n', acc);
  assert.equal(acc.started.size, 2);
});

test('the name it was started with comes first, also when it is known only later', (t) => {
  const h = rig(t);
  const told = {};
  h.sc = h.scanner({ nameOf: (session, id) => (session === h.rec && told[id]) || '' });
  h.write('s1', 'wf_a', started(2));
  h.sc.scanOnce();
  assert.equal(h.counts().list[0].name, undefined);
  told.wf_a = 'read-check-all';
  h.changed.length = 0;
  h.sc.scanOnce();
  assert.equal(h.counts().list[0].name, 'read-check-all');
  assert.deepEqual(h.changed, ['s1'], 'the list is told');
});

test('a workflow is called as its script is, which is looked for once', (t) => {
  const h = rig(t);
  const scripts = path.join(h.dir, 'C--work-demo', 's1', 'workflows', 'scripts');
  fs.mkdirSync(scripts, { recursive: true });
  fs.writeFileSync(path.join(scripts, 'paint-the-gate-wf_a.js'), '');
  let looks = 0;
  h.fs.readdirSync = (dir, ...args) => { if (dir === scripts) looks += 1; return fs.readdirSync(dir, ...args); };
  h.write('s1', 'wf_a', started(2));
  h.write('s1', 'wf_b', started(1));
  for (let i = 0; i < 3; i++) h.sc.scanOnce();
  assert.deepEqual(plain(h.counts().list), [{ id: 'wf_a', name: 'paint-the-gate', started: 2, finished: 0 }, { id: 'wf_b', started: 1, finished: 0 }]);
  assert.equal(looks, 2, 'once for each');
});

test('counts the distinct started and result keys of a journal made after the spawn: wf 3/8', (t) => {
  const h = rig(t);
  h.write('s1', 'wf_a', [...started(8), ...result(3)]);
  h.sc.scanOnce();
  assert.deepEqual({ ...h.counts(), list: plain(h.counts().list) }, { count: 1, started: 8, finished: 3, list: [{ id: 'wf_a', started: 8, finished: 3 }] });
});

test('two live workflows add up and are listed by id', (t) => {
  const h = rig(t);
  h.write('s1', 'wf_b', [...started(2)]);
  h.write('s1', 'wf_a', [...started(3), ...result(1)]);
  h.sc.scanOnce();
  assert.deepEqual({ ...h.counts(), list: plain(h.counts().list) }, {
    count: 2, started: 5, finished: 1,
    list: [{ id: 'wf_a', started: 3, finished: 1 }, { id: 'wf_b', started: 2, finished: 0 }],
  });
});

test('a journal created before the PTY was spawned is not counted, nor read', (t) => {
  const h = rig(t);
  h.write('s1', 'wf_a', started(2));
  h.rec._openedAt = Date.now() + 60000;
  h.sc.scanOnce();
  assert.equal(h.counts(), null);
  assert.equal(h.bytes, 0);
});

test('a workflow counted before stops counting for a terminal opened after its journal was made', (t) => {
  const h = rig(t);
  h.write('s1', 'wf_a', started(2));
  h.sc.scanOnce();
  assert.deepEqual(h.pill(), [0, 2]);
  h.rec._openedAt = Date.now() + 60000;
  assert.equal(h.counts(), null, 'already read, so only the count can leave it out');
});

test('a file system that keeps no creation time is judged by the last change', (t) => {
  const h = rig(t);
  h.write('s1', 'wf_a', started(2));
  h.fs.statSync = (file) => {
    const st = fs.statSync(file);
    return { size: st.size, mtimeMs: st.mtimeMs, birthtimeMs: 0 };
  };
  h.sc = h.scanner();
  h.sc.scanOnce();
  assert.deepEqual(h.pill(), [0, 2]);
  h.rec._openedAt = Date.now() + 60000;
  h.sc.scanOnce();
  assert.equal(h.counts(), null);
});

test('a finished workflow (every started key has a result) is not counted', (t) => {
  const h = rig(t);
  h.write('s1', 'wf_a', [...started(4), ...result(4)]);
  h.sc.scanOnce();
  assert.equal(h.counts(), null);
});

test('a started line repeated for one key counts once: 9 started lines over 8 keys and 8 results is finished', (t) => {
  const h = rig(t);
  h.write('s1', 'wf_a', [...started(8), ...started(1, 3), ...result(8)]);
  h.sc.scanOnce();
  assert.equal(h.counts(), null);
  h.write('s1', 'wf_b', [...started(3), ...started(1, 0), ...result(1)]);
  h.sc.scanOnce();
  assert.deepEqual(plain(h.counts().list), [{ id: 'wf_b', started: 3, finished: 1 }]);
});

test('a failed agent has ended: a workflow whose other agents have results is over', (t) => {
  const h = rig(t);
  h.write('s1', 'wf_a', [...started(3), ...result(2), ...failed(1, 2)]);
  h.sc.scanOnce();
  assert.equal(h.counts(), null);
  h.write('s1', 'wf_b', [...started(3), ...failed(1, 0)]);
  h.sc.scanOnce();
  assert.deepEqual(h.pill(), [1, 3]);
});

test('a workflow Claude Code has written its record for has ended, whatever the journal lacks; a resume makes the journal the newer one again', (t) => {
  const h = rig(t);
  const journal = h.write('s1', 'wf_a', [...started(8), ...result(3)]);
  h.write('s1', 'wf_b', started(2));
  h.sc.scanOnce();
  assert.equal(h.counts().count, 2);
  h.changed.length = 0;

  const record = path.join(h.dir, 'C--work-demo', 's1', 'workflows', 'wf_a.json');
  fs.mkdirSync(path.dirname(record), { recursive: true });
  fs.writeFileSync(record, '{"status":"killed"}');
  const at = Date.now() / 1000;
  fs.utimesSync(journal, at, at);
  fs.utimesSync(record, at, at);
  h.sc.scanOnce();
  assert.deepEqual(h.counts().list.map((w) => w.id), ['wf_b']);
  assert.deepEqual(h.changed, ['s1']);

  fs.appendFileSync(journal, lines(started(1, 8)));
  fs.utimesSync(journal, at + 5, at + 5);
  h.sc.scanOnce();
  assert.deepEqual(h.counts().list.map((w) => [w.id, w.finished, w.started]), [['wf_a', 3, 9], ['wf_b', 0, 2]]);
});

test('a failed agent that is started again is unfinished again', (t) => {
  const h = rig(t);
  h.write('s1', 'wf_a', [...started(2), ...failed(1), ...result(1, 1), ...started(1)]);
  h.sc.scanOnce();
  assert.deepEqual(h.pill(), [1, 2]);
  fs.appendFileSync(h.file('s1', 'wf_a'), lines(result(1)));
  h.sc.scanOnce();
  assert.equal(h.counts(), null);
});

test('a journal unchanged for 2 hours is dropped; one changed 1h59m ago still counts', (t) => {
  const h = rig(t);
  h.write('s1', 'wf_a', started(2));
  h.sc.scanOnce();
  h.ahead = BACKSTOP_MS - 60000;
  assert.deepEqual(h.pill(), [0, 2]);
  h.ahead = BACKSTOP_MS + 1000;
  assert.equal(h.counts(), null);
});

test('the backstop passing is reported by the next scan', (t) => {
  const h = rig(t);
  h.write('s1', 'wf_a', started(2));
  h.sc.scanOnce();
  h.changed.length = 0;
  h.ahead = BACKSTOP_MS + 1000;
  h.sc.scanOnce();
  assert.deepEqual(h.changed, ['s1']);
});

test('reads on from the last offset: appended lines are added and no byte is read twice', (t) => {
  const h = rig(t);
  const file = h.write('s1', 'wf_a', started(3));
  h.sc.scanOnce();
  fs.appendFileSync(file, lines(result(2)));
  h.sc.scanOnce();
  h.sc.scanOnce();
  assert.deepEqual(h.pill(), [2, 3]);
  assert.equal(h.bytes, fs.statSync(file).size);
});

test('a partial last line is held until its newline arrives', (t) => {
  const h = rig(t);
  const file = h.write('s1', 'wf_a', started(2));
  fs.appendFileSync(file, '{"type":"result","key":"v2:k0","result":"caf');
  h.sc.scanOnce();
  assert.deepEqual(h.pill(), [0, 2]);
  fs.appendFileSync(file, Buffer.from([0xc3]));               // half of a two-byte letter
  h.sc.scanOnce();
  fs.appendFileSync(file, Buffer.concat([Buffer.from([0xa9]), Buffer.from('"}\n')]));
  h.sc.scanOnce();
  assert.deepEqual(h.pill(), [1, 2]);
});

test('a journal that shrank is read again from the start', (t) => {
  const h = rig(t);
  const file = h.write('s1', 'wf_a', [...started(9), ...result(1)]);
  h.sc.scanOnce();
  fs.writeFileSync(file, lines([...started(2), ...result(1)]));
  h.sc.scanOnce();
  assert.deepEqual(h.pill(), [1, 2]);
});

test('finished never shows above started: a result for a key never started is not counted', (t) => {
  const h = rig(t);
  h.write('s1', 'wf_a', [...started(2), ...result(3)]);
  h.sc.scanOnce();
  assert.equal(h.counts(), null);
  h.write('s1', 'wf_b', [...started(2), ...result(1, 5)]);
  h.sc.scanOnce();
  assert.deepEqual(plain(h.counts().list), [{ id: 'wf_b', started: 2, finished: 0 }]);
});

test('a bad line counts as nothing, an unreadable file or a missing folder is no workflow', (t) => {
  const h = rig(t);
  const file = h.write('s1', 'wf_a', started(2));
  fs.appendFileSync(file, 'not json\n{"type":"started"}\n');
  fs.mkdirSync(path.dirname(h.file('s1', 'wf_empty')), { recursive: true });
  h.sc.scanOnce();
  assert.deepEqual(h.pill(), [0, 2]);
  assert.equal(h.counts().count, 1);
  assert.equal(h.counts('nofolder', record({ projectFolder: 'C--nowhere' })), null);
  const broken = h.scanner({ fs: { ...fs, readSync: () => { throw new Error('EBUSY'); } } });
  assert.doesNotThrow(() => broken.scanOnce());
  assert.equal(broken.countsFor('s1', h.rec), null);
});

test('prior ids: workflows under a prior id count for the record, until another record takes the id', (t) => {
  const h = rig(t);
  const recA = record({ priorIds: ['X'] });
  h.map.clear();
  h.map.set('A', recA);
  h.write('X', 'wf_a', started(2));
  h.sc.scanOnce();
  assert.equal(h.counts('A', recA).count, 1);
  recA.priorIds = [];
  const recB = record();
  h.map.set('X', recB);
  h.sc.scanOnce();
  assert.equal(h.counts('A', recA), null);
  assert.equal(h.counts('X', recB).count, 1);
});

test('the id the session has now is scanned even while the record sits under another key', (t) => {
  const h = rig(t);
  h.rec.realSessionId = 'real';
  h.write('real', 'wf_a', started(2));
  h.sc.scanOnce();
  assert.equal(h.counts().count, 1);
});

test('plain terminals and exited records are neither scanned nor counted', (t) => {
  const h = rig(t);
  h.write('s1', 'wf_a', started(2));
  for (const extra of [{ isPlainTerminal: true }, { exited: true }]) {
    const rec = { ...h.rec, ...extra };
    h.map.set('s1', rec);
    h.sc.scanOnce();
    assert.equal(h.bytes, 0);
    assert.equal(h.counts('s1', rec), null);
  }
});

test('onChange is called once with the key when its counts change, not when they stay; onTick after every scan', (t) => {
  const h = rig(t);
  h.map.set('quiet', record());
  const file = h.write('s1', 'wf_a', started(2));
  h.sc.scanOnce();
  h.sc.scanOnce();
  fs.appendFileSync(file, lines(result(1)));
  h.sc.scanOnce();
  assert.deepEqual(h.changed, ['s1', 's1']);
  assert.equal(h.ticks, 3);
  fs.appendFileSync(file, lines(result(1, 1)));
  h.sc.scanOnce();
  assert.deepEqual(h.changed, ['s1', 's1', 's1'], 'the end of a workflow is a change too');
});

test('a record that moves to a new key is reported under the new key', (t) => {
  const h = rig(t);
  h.write('s1', 'wf_a', started(2));
  h.sc.scanOnce();
  h.map.delete('s1');
  h.rec.priorIds = ['s1'];
  h.map.set('s2', h.rec);
  h.sc.scanOnce();
  assert.deepEqual(h.changed, ['s1', 's2']);
});

test('start arms one unreferenced timer that scans; stop clears it', (t) => {
  const h = rig(t);
  const timers = [];
  const cleared = [];
  let unrefs = 0;
  const sc = h.scanner({
    setTimer: (fn, ms) => {
      const timer = { fn, ms, unref: () => { unrefs += 1; } };
      timers.push(timer);
      return timer;
    },
    clearTimer: (timer) => cleared.push(timer),
  });
  sc.start();
  sc.start();
  assert.deepEqual([timers.length, timers[0].ms, unrefs], [1, SCAN_EVERY_MS, 1]);
  timers[0].fn();
  assert.equal(h.ticks, 1);
  sc.stop();
  assert.deepEqual(cleared, [timers[0]]);
});

// main.js cannot be loaded here, so what it hands the two modules is read as text.
const mainSource = () => fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
const callIn = (src, name) => {
  const at = src.indexOf(name + '({');
  assert.ok(at > 0, name + ' is called in main.js');
  return src.slice(at, src.indexOf('});', at));
};

test('main.js: the scanner tick reads the turn markers that are due, all of them while nothing is told, brings back what was set aside and updates the taskbar, and the watch on the hook\'s folder says which', () => {
  const src = mainSource();
  assert.match(callIn(src, 'createWorkflowScanner'), /onTick: \(\) => \{\s+if \(ctxWatch\.blind\(\)\) sessionSignals\.refreshTurns\(\); else sessionSignals\.refreshDueTurns\(\);\s+if \(!keptReturn\?\.isBusy\(\)\) sessionAside\.look\(\);\s+keptSessions\.touchAll\(\);\s+taskbar\.update\(sessionSignals\.snapshot\(\)\);/);
  assert.match(callIn(src, 'createCtxWatch'), /sessionSignals\.noteMarkers\(change\.all \? null : change\.states\)/);
  assert.match(src, /ctxWatch\.start\(\);/);
  assert.match(src, /ctxWatch\.close\(\);/);
});

test('main.js: the watch on the projects folder tells the scanner of every change, and of missed ones', () => {
  const src = mainSource();
  assert.match(callIn(src, 'createWorkflowScanner'), /changesKnown: \(\) => !!projectsWatcher && projectsWatcher\.running\(\)/);
  const call = src.slice(src.indexOf('watchProjects({\n'));
  assert.match(call, /noteTranscript: \(filename\) => \{\s+workflowScanner\.noteChanged\(filename\);/);
  assert.match(call, /recover: .*\(\) => \{\s*workflowScanner\.noteChanged\(null\);/);
});

/** A scanner that is told of changes; `listed()` gives the folders read since the last call. */
function toldRig(t) {
  const h = rig(t);
  const dirs = [];
  h.known = true;
  h.fs.readdirSync = (dir, ...args) => { if (path.basename(dir) !== 'scripts') dirs.push(path.relative(h.dir, dir).split(path.sep)[1]); return fs.readdirSync(dir, ...args); }; // where the names are
  h.sc = h.scanner({ changesKnown: () => h.known });
  h.listed = () => dirs.splice(0);
  h.note = (id, wf) => h.sc.noteChanged(path.relative(h.dir, h.file(id, wf)));
  return h;
}

test('a quiet session is listed once and then once a minute, while every change is told', (t) => {
  const h = toldRig(t);
  h.map.set('s2', record());
  h.sc.scanOnce();
  assert.deepEqual(h.listed(), ['s1', 's2']);
  for (let i = 0; i < 5; i++) { h.ahead += SCAN_EVERY_MS; h.sc.scanOnce(); }
  assert.deepEqual(h.listed(), []);
  assert.equal(h.ticks, 6, 'the turn markers still have their tick');
  h.ahead += QUIET_SCAN_MS;
  h.sc.scanOnce();
  assert.deepEqual(h.listed(), ['s1', 's2']);
  h.known = false;
  h.sc.scanOnce();
  assert.deepEqual(h.listed(), ['s1', 's2'], 'the watch has failed: every scan looks');
});

test('a new workflow is counted at the next scan, and its session is listed for as long as it runs', (t) => {
  const h = toldRig(t);
  h.sc.scanOnce();
  h.listed();
  h.write('s1', 'wf_a', started(2));
  h.note('s1', 'wf_a');
  h.sc.scanOnce();
  assert.deepEqual([h.listed(), h.pill()], [['s1'], [0, 2]]);
  // Written without a word: a running one is looked at anyway.
  h.write('s1', 'wf_a', [...started(2), ...result(1)]);
  h.sc.scanOnce();
  assert.deepEqual(h.pill(), [1, 2]);
  h.write('s1', 'wf_a', [...started(2), ...result(2)]);
  h.sc.scanOnce();
  assert.equal(h.pill(), null);
  h.listed();
  h.sc.scanOnce();
  assert.deepEqual(h.listed(), []);
});

test('a change of another letter case is the same folder, one elsewhere in the session is no reason, and missed changes are looked for', (t) => {
  const h = toldRig(t);
  h.sc.scanOnce();
  h.listed();
  h.sc.noteChanged(path.join('C--work-demo', 's1.jsonl'));
  h.sc.noteChanged(path.join('C--work-demo', 's1', 'subagents', 'agent-1.jsonl'));
  h.sc.scanOnce();
  assert.deepEqual(h.listed(), []);
  h.sc.noteChanged(path.join('c--Work-Demo', 's1', 'subagents', 'workflows', 'wf_a', 'journal.jsonl'));
  h.sc.scanOnce();
  assert.deepEqual(h.listed(), ['s1']);
  h.sc.noteChanged(null);
  h.sc.scanOnce();
  assert.deepEqual(h.listed(), ['s1']);
});

test('main.js: the signals ask the scanner for counts, the scanner tells them of a change, and it is started', () => {
  const src = mainSource();
  assert.match(callIn(src, 'createSessionSignals'),
    /workflowsOf: \(key, session\) => \(workflowScanner \? workflowScanner\.countsFor\(key, session\) : null\)/);
  const call = callIn(src, 'createWorkflowScanner');
  assert.match(call, /projectsDir: PROJECTS_DIR/);
  assert.match(call, /onChange: \(key\) => sessionSignals\.changed\(key\)/);
  assert.equal(src.split('workflowScanner.start()').length - 1, 1);
});

test('who is at work: three at most, those that began last first, by the label of the journal and since their transcript is there', (t) => {
  const h = rig(t);
  const items = [...started(1, 9), ...started(5)].map((item) => ({ ...item, label: `paint gate ${item.agentId.slice(1)}` }));
  const file = h.write('s1', 'wf_a', [...items, ...result(1, 4), ...failed(1, 3)]);
  const agent = (i) => path.join(path.dirname(file), `agent-a${i}.jsonl`);
  for (const i of [0, 1]) { fs.writeFileSync(agent(i), ''); fs.utimesSync(agent(i), Date.now() / 1000 + 600, Date.now() / 1000 + 600); } // written later than made
  const looked = [];
  h.fs.statSync = (at) => { if (path.basename(at).startsWith('agent-')) looked.push(path.basename(at)); return fs.statSync(at); };
  h.sc.scanOnce();
  const [flow] = h.counts().list;
  assert.deepEqual(flow.running.map(({ name }) => name), ['paint gate 2', 'paint gate 1', 'paint gate 0'], 'the fourth is too much');
  assert.deepEqual(flow.running.slice(1).map(({ sinceMs }) => sinceMs), [1, 0].map((i) => Math.round(fs.statSync(agent(i)).birthtimeMs)));
  assert.ok(Math.abs(flow.running[0].sinceMs - Date.now()) < 60000, 'without a transcript: when the journal was written');
  assert.equal(flow.startedMs, Math.round(fs.statSync(file).birthtimeMs));

  // It fails and is started again: now it is the last one.
  fs.appendFileSync(file, lines([...failed(1), { ...started(1)[0], agentId: 'b0', label: 'paint gate 0' }]));
  h.sc.scanOnce();
  assert.deepEqual(h.counts().list[0].running.map(({ name }) => name), ['paint gate 0', 'paint gate 2', 'paint gate 1']);
  assert.deepEqual(looked, ['a2', 'a1', 'a0', 'b0', 'a2'].map((id) => `agent-${id}.jsonl`), 'one that is there is looked at once');
});

test('an agent whose transcript is not there yet runs since the transcript is, once it is', (t) => {
  const h = rig(t);
  const file = h.write('s1', 'wf_a', started(1));
  fs.utimesSync(file, Date.now() / 1000 - 600, Date.now() / 1000 - 600);
  const since = () => { h.sc.scanOnce(); return h.counts().list[0].running[0].sinceMs; };
  const first = since();
  assert.equal(first, Math.round(fs.statSync(file).mtimeMs));
  fs.appendFileSync(file, lines(started(1, 1)));
  h.sc.scanOnce();
  assert.equal(h.counts().list[0].running[1].sinceMs, first, 'it does not begin anew with each line of the journal');
  const agent = path.join(path.dirname(file), 'agent-a0.jsonl');
  fs.writeFileSync(agent, '');
  h.sc.scanOnce();
  assert.equal(h.counts().list[0].running[1].sinceMs, Math.round(fs.statSync(agent).birthtimeMs));
});

test('an agent that was cut off, and so has long written nothing, is not among those at work, until it writes again', (t) => {
  const h = rig(t);
  const silent = new Set(['a3', 'a1']);
  let dir;
  h.sc = h.scanner({ tokens: { look() {}, of: () => 0, isSilent: (at, id) => at === dir && silent.has(id) } });
  dir = path.dirname(h.write('s1', 'wf_a', started(5).map((item) => ({ ...item, label: item.agentId }))));
  const names = () => { h.sc.scanOnce(); return h.counts().list[0].running.map(({ name }) => name); };
  assert.deepEqual(names(), ['a4', 'a2', 'a0']);
  assert.deepEqual(h.pill(), [0, 5], 'it has not ended all the same');
  silent.delete('a3');
  assert.deepEqual(names(), ['a4', 'a3', 'a2'], 'without a new line in the journal');
});

test('an agent that is started again for a step that had answered is at work', (t) => {
  const h = rig(t);
  let told;
  h.sc = h.scanner({ tokens: { look: (list) => { told = list; }, of: () => 0, isSilent: () => false } });
  const file = h.write('s1', 'wf_a', [...started(1), ...result(1), { ...started(1)[0], agentId: 'b0', label: 'paint again' }]);
  h.sc.scanOnce();
  assert.deepEqual(h.pill(), [0, 1]);
  assert.deepEqual(h.counts().list[0].running.map(({ name }) => name), ['paint again']);
  assert.deepEqual(told[0].agents, [{ id: 'a0', isEnded: true }, { id: 'b0', isEnded: false }]);
  fs.appendFileSync(file, lines(result(1)));
  h.sc.scanOnce();
  assert.equal(h.counts(), null);
});

test('a label is one plain line, and an agent without one is an agent; an id that is no name of a file is not looked for', (t) => {
  const h = rig(t);
  h.write('s1', 'wf_a', [
    { type: 'started', key: 'k1', agentId: '../../x', label: 7 },
    { type: 'started', key: 'k2', agentId: 'a2', label: `red\n\u001b[31m${'gate '.repeat(40)}` },
  ]);
  const told = [];
  h.sc = h.scanner({ tokens: { look: (list) => told.push(...list), of: () => 0, isSilent: () => false } });
  h.sc.scanOnce();
  const [long, none] = h.counts().list[0].running;
  assert.match(long.name, /^red gate gate /);
  assert.ok([...long.name].length <= 60);
  assert.equal(none.name, 'Agent');
  assert.deepEqual(told[0].agents, [{ id: 'a2', isEnded: false }]);
});

test('the tokens are asked for at each scan with every agent that began, and what is known then is told with the counts', (t) => {
  const h = rig(t);
  const looks = [];
  let sum = 0;
  h.sc = h.scanner({ tokens: { look: (list) => looks.push(list), of: () => sum, isSilent: () => false } });
  const file = h.write('s1', 'wf_a', [...started(2), ...result(1), ...failed(1, 1), { ...started(1, 1)[0], agentId: 'b1' }]);
  h.write('s1', 'wf_over', [...started(1), ...result(1)]);
  h.sc.scanOnce();
  assert.deepEqual(looks, [[{ dir: path.dirname(file), agents: [{ id: 'a1', isEnded: true }, { id: 'a0', isEnded: true }, { id: 'b1', isEnded: false }] }]]);
  assert.equal('tokens' in h.counts().list[0], false, 'not known yet');
  sum = 55200000;
  assert.equal('tokens' in h.counts().list[0], false, 'only a scan brings them');
  h.changed.length = 0;
  h.sc.scanOnce();
  assert.equal(h.counts().list[0].tokens, 55200000);
  h.sc.scanOnce();
  assert.deepEqual(h.changed, ['s1'], 'told once');
  fs.appendFileSync(file, lines(result(1, 1)));
  h.sc.scanOnce();
  assert.deepEqual(looks.at(-1), [], 'nothing runs');
});

test('main.js: the tokens are read while a window is on the screen, and their thread ends with the app', () => {
  const src = mainSource();
  assert.match(callIn(src, 'createWorkflowScanner'), /tokens: workflowTokens,/);
  assert.match(callIn(src, "require('./workflow-tokens').createWorkflowTokens"), /isSeen: \(\) => registry\.allWindows\(\)\.some\(\(win\) => win\.isVisible\(\) && !win\.isMinimized\(\)\)/);
  assert.match(src, /app\.on\('before-quit', \(e\) => \{ if \(!e\.defaultPrevented\) workflowTokens\.shutdown\(\); \}\);/);
});
