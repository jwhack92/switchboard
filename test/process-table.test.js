const test = require('node:test');
const assert = require('node:assert/strict');

const { parseWindowsSample, parsePsSample, linuxCpuMs, cpuPercents, processTree, measureSessions } = require('../process-table');

// The pure half of the process view: reading a process list, finding the
// processes of one session in it, and turning two samples into CPU percent.

const SEC = 1000;
const row = (pid, ppid, startMs, more = {}) => ({ pid, ppid, startMs, memoryBytes: 10, cpuMs: 0, name: `p${pid}`, ...more });
const sample = (rows, more = {}) => ({ atMs: 100 * SEC, slackMs: 0, rows, ...more });
const pids = (tree) => tree.map((p) => p.pid);

// --- Reading the lists ---

test('windows: tab-separated whole numbers, times in 100 ns, the name last', () => {
  const s = parseWindowsSample([
    'T\t134000000100000000',
    '10\t4\t134000000000000000\t2097152\t150000\t50000\tclaude.exe',
    '11\t10\t134000000010000000\t4096\t0\t0\tname with spaces.exe',
  ].join('\r\n'));
  assert.equal(s.slackMs, 0);
  assert.equal(s.atMs, 1755526410000, 'counted from 1970, as Date.now() does');
  assert.equal(s.atMs - s.rows[0].startMs, 10 * SEC);
  assert.equal(s.rows[1].startMs - s.rows[0].startMs, 1 * SEC);
  assert.deepEqual({ ...s.rows[0], startMs: 0 }, { pid: 10, ppid: 4, startMs: 0, memoryBytes: 2097152, cpuMs: 20, name: 'claude.exe' });
  assert.equal(s.rows[1].name, 'name with spaces.exe');
});

test('windows: a row with no start time (access denied) is kept, with a null start and no zero invented', () => {
  const s = parseWindowsSample('T\t5\n4\t0\t\t\t\t\tSystem\n');
  assert.deepEqual(s.rows, [{ pid: 4, ppid: 0, startMs: null, memoryBytes: 0, cpuMs: null, name: 'System' }]);
});

test('windows: broken lines are skipped, and a list without its time line is refused', () => {
  const s = parseWindowsSample('T\t5\nhello\n1\t2\n1.234\t2\t3\t4\t5\t6\tx\n-1\t2\t3\t4\t5\t6\tx\n7\t2\t3\t4\t5\t6\tok\n');
  assert.deepEqual(s.rows.map((r) => r.pid), [7]);
  assert.throws(() => parseWindowsSample('7\t2\t3\t4\t5\t6\tok\n'), /no time/);
  assert.throws(() => parseWindowsSample('T\t5\n'), /empty/);
});

test('windows: the reason the helper gives is the error', () => {
  assert.throws(() => parseWindowsSample('E\tAccess denied\n'), /^Error: Access denied$/);
});

test('ps: ages and CPU times in every form, on Linux and macOS, with point or comma', () => {
  const s = parsePsSample([
    '  10     1 1-02:03:04  2048 S    01:00:00 claude',
    '  11    10      00:05  1024 R+    0:12.50 /usr/local/bin/node',
    '  12    10      00:05  1024 R+    0:12,50 my tool',
    '  13    10      00:05     0 Z    00:00:00 gone <defunct>',
    'rubbish',
  ].join('\n'), 1000 * SEC);
  assert.deepEqual(s.rows.map((r) => [r.pid, r.ppid, r.memoryBytes, r.cpuMs, r.name]), [
    [10, 1, 2048 * 1024, 3600 * SEC, 'claude'],
    [11, 10, 1024 * 1024, 12500, 'node'],
    [12, 10, 1024 * 1024, 12500, 'my tool'],
  ], 'an ended process (Z) holds nothing and is left out');
  assert.equal(s.rows[0].startMs, 1000 * SEC - (26 * 3600 + 3 * 60 + 4) * SEC);
  assert.equal(s.rows[1].startMs, 995 * SEC);
  assert.ok(s.slackMs >= 1 * SEC, 'ps gives whole seconds, so start times are only that exact');
  assert.throws(() => parsePsSample('', 1), /empty/);
});

// --- One session's processes ---

test('tree: the root and everything under it, the heaviest first among siblings', () => {
  const s = sample([
    row(1, 0, 1), row(10, 1, 2), row(11, 10, 3, { memoryBytes: 5 }), row(12, 10, 3, { memoryBytes: 50 }),
    row(13, 11, 4), row(20, 1, 2),
  ]);
  assert.deepEqual(processTree(s, 10).map((p) => [p.pid, p.depth]), [[10, 0], [12, 1], [11, 1], [13, 2]]);
});

test('tree: a reused pid: a process older than its supposed parent is not its child', () => {
  // 11 was started by an earlier process 10. Windows gave 10 to our session.
  const s = sample([row(10, 1, 500), row(11, 10, 100), row(12, 11, 600), row(13, 10, 500)]);
  assert.deepEqual(pids(processTree(s, 10)), [10, 13], 'neither 11 nor what is under it; the same moment is fine');
});

test('tree: with whole-second start times a child may look a little older than its parent', () => {
  const rows = [row(10, 1, 5000), row(11, 10, 4000), row(12, 10, 1000)];
  assert.deepEqual(pids(processTree(sample(rows, { slackMs: 2000 }), 10)), [10, 11]);
});

test('tree: a process without a start time is not counted as a child; as the root it still counts itself', () => {
  assert.deepEqual(pids(processTree(sample([row(10, 1, 5), row(11, 10, null), row(12, 11, 9)]), 10)), [10]);
  assert.deepEqual(pids(processTree(sample([row(10, 1, null), row(11, 10, 9)]), 10)), [10]);
});

test('tree: a missing root gives nothing, also when processes still name it as their parent', () => {
  const s = sample([row(11, 10, 5)]);
  for (const root of [10, 0, null, undefined]) assert.deepEqual(processTree(s, root), []);
});

test('tree: a cycle ends', () => {
  const s = sample([row(10, 12, 5), row(11, 10, 5), row(12, 11, 5), row(13, 13, 5), row(0, 0, 5)]);
  assert.deepEqual(pids(processTree(s, 10)), [10, 11, 12]);
  assert.deepEqual(pids(processTree(s, 13)), [13]);
});

// --- CPU ---

test('linux: user and system time from /proc/<pid>/stat, whatever the process is called', () => {
  const rest = 'S 1 10 10 0 -1 4194304 7 8 9 10 123 45 600 700 20 0 1 0 5 1000 1\n';
  assert.equal(linuxCpuMs(`10 (node) ${rest}`), 1680, 'without the ended children (600 and 700)');
  assert.equal(linuxCpuMs(`10 (a) b (c 1 2) ${rest}`), 1680);
  for (const bad of ['', '10 (node) S 1', '10 node S']) assert.equal(linuxCpuMs(bad), null);
});

test('cpu: share of the whole computer between two samples: 100 is every core busy', () => {
  const before = sample([row(10, 1, 5, { cpuMs: 1000 }), row(11, 1, 5, { cpuMs: 0 })], { atMs: 10 * SEC });
  const after = sample([row(10, 1, 5, { cpuMs: 3000 }), row(11, 1, 5, { cpuMs: 8000 })], { atMs: 12 * SEC });
  const cpu = cpuPercents(before, after, 4);
  assert.equal(cpu.get(10), 25, 'one core of four, all the time');
  assert.equal(cpu.get(11), 100, 'all four');
});

test('cpu: the first sample has none', () => {
  assert.equal(cpuPercents(null, sample([row(10, 1, 5)]), 4).size, 0);
});

test('cpu: none for a new process, for a reused pid, without a start or CPU time, or when the clock went back', () => {
  const before = sample([row(10, 1, 5), row(12, 1, null), row(13, 1, 5, { cpuMs: null })], { atMs: 10 * SEC });
  const rows = [row(10, 1, 9, { cpuMs: 500 }), row(11, 1, 9, { cpuMs: 500 }), row(12, 1, null, { cpuMs: 500 }), row(13, 1, 5, { cpuMs: 500 })];
  assert.equal(cpuPercents(before, sample(rows, { atMs: 12 * SEC }), 4).size, 0);
  assert.equal(cpuPercents(before, sample([row(10, 1, 5, { cpuMs: 9 })], { atMs: 10 * SEC }), 4).size, 0);
  assert.equal(cpuPercents(before, sample([row(10, 1, 5, { cpuMs: 9 })], { atMs: 9 * SEC }), 4).size, 0);
});

test('cpu: stays within 0 and 100, and a start time that wobbles inside the slack is the same process', () => {
  const before = sample([row(10, 1, 5000, { cpuMs: 100 }), row(11, 1, 5000, { cpuMs: 100 })], { atMs: 10 * SEC, slackMs: 2000 });
  const after = sample([row(10, 1, 6000, { cpuMs: 50 }), row(11, 1, 5000, { cpuMs: 90000 })], { atMs: 11 * SEC, slackMs: 2000 });
  const cpu = cpuPercents(before, after, 1);
  assert.equal(cpu.get(10), 0);
  assert.equal(cpu.get(11), 100);
});

// --- The list of sessions ---

test('sessions: sums over the tree, the heaviest first, and one that cannot be measured last', () => {
  const before = sample([row(10, 1, 5), row(11, 10, 6), row(20, 1, 5)], { atMs: 0 });
  const now = sample([
    row(10, 1, 5, { memoryBytes: 100, cpuMs: 100 }), row(11, 10, 6, { memoryBytes: 50, cpuMs: 200 }), row(12, 10, 900),
    row(20, 1, 5, { memoryBytes: 400 }),
  ], { atMs: 1000 });
  const list = measureSessions([{ sessionId: 'a', pid: 10 }, { sessionId: 'gone', pid: 99 }, { sessionId: 'b', pid: 20 }], before, now, 1);
  assert.deepEqual(list.map((s) => [s.sessionId, s.memoryBytes, s.cpu, s.processCount]),
    [['b', 400, 0, 1], ['a', 160, 30, 3], ['gone', null, null, 0]]);
  assert.deepEqual(list[1].processes.map((p) => [p.pid, p.name, p.memoryBytes, p.cpu, p.depth]),
    [[10, 'p10', 100, 10, 0], [11, 'p11', 50, 20, 1], [12, 'p12', 10, null, 1]]);
  assert.ok(!('pid' in list[0]), 'the page gets no root pid to act on');
});

test('sessions: with no sample at all every session is still listed, without numbers', () => {
  assert.deepEqual(measureSessions([{ sessionId: 'a', pid: 10, projectPath: 'x' }], null, null, 4),
    [{ sessionId: 'a', projectPath: 'x', memoryBytes: null, cpu: null, processCount: 0, processes: [] }]);
});
