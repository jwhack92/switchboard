'use strict';
// Little space on a disk, in the status bar (disk-space.js): when it is said,
// how rarely it is looked at, and which session takes the most.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createDiskLow, measureTranscripts, LOOK_EVERY_MS, MEASURE_EVERY_MS } = require('../disk-space');
const { mostMemory } = require('../session-memory');
const { createProcessView, TOTAL_INTERVAL_MS } = require('../process-view');

const settled = () => new Promise((resolve) => { setImmediate(resolve); });
const GB = 1e9;

function setUp({ platform = 'win32', folders = ['C:\\work'] } = {}) {
  const t = { clock: 0, free: { 'C:': 100 * GB, 'D:': 100 * GB }, total: 500 * GB, asked: [], measured: 0, told: 0 };
  const ask = createDiskLow({
    projectsDir: 'C:\\home\\projects', folders: () => folders, platform, log: { warn() {} }, now: () => t.clock,
    statfs: async (folder) => { t.asked.push(folder); return { bavail: t.free[folder.slice(0, 2)], blocks: t.total, bsize: 1 }; },
    transcriptsOf: async () => { t.measured++; return { bytes: 9, most: { sessionId: 's1', bytes: 5 } }; },
  });
  t.look = ask;
  t.ask = async () => { ask(() => { t.told++; }); await settled(); await settled(); return ask(() => {}); };
  return t;
}

test('little is below 5 GB, and enough is above 6 GB: it does not come and go', async () => {
  const t = setUp();
  const said = [];
  for (const free of [100, 5.1, 4.9, 5.5, 6.1, 5.5]) {
    t.free['C:'] = free * GB;
    said.push((await t.ask())?.freeBytes || null);
    t.clock += LOOK_EVERY_MS;
  }
  assert.deepEqual(said, [null, null, 4.9 * GB, 5.5 * GB, null, null]);
  t.free['C:'] = 5 * GB;
  t.total = 20 * GB; // a small disk is not short of space with a quarter free
  assert.equal(await t.ask(), null);
});

test('looked at once in five minutes, a drive once, the transcripts once in half an hour and only when it is their disk', async () => {
  const t = setUp({ folders: ['C:\\work', 'D:\\a', 'd:\\b', '\\\\server\\share'] });
  for (let i = 0; i < 9; i++) { await t.ask(); t.clock += LOOK_EVERY_MS / 10; }
  assert.deepEqual(t.asked, ['C:\\home\\projects', 'D:\\a']);
  t.free['D:'] = GB;
  t.clock = LOOK_EVERY_MS;
  assert.deepEqual(await t.ask(), { drive: 'D:', freeBytes: GB, totalBytes: 500 * GB, transcripts: null });
  assert.equal(t.measured, 0);
  t.free['C:'] = GB / 2;
  t.clock += LOOK_EVERY_MS;
  assert.deepEqual((await t.ask()).transcripts.most, { sessionId: 's1', bytes: 5 });
  t.clock += LOOK_EVERY_MS;
  await t.ask();
  assert.equal(t.measured, 1);
  t.clock += MEASURE_EVERY_MS;
  await t.ask();
  assert.equal(t.measured, 2);
  assert.equal(t.told, 2, 'only when there is something else to say');
});

test('once a session was deleted, the hint does not name it any more, and looks again', async () => {
  const t = setUp();
  t.free['C:'] = GB;
  assert.equal((await t.ask()).transcripts.most.sessionId, 's1');
  t.look.forget();
  assert.equal(t.look(() => {}).transcripts, null, 'at once');
  await t.ask();
  assert.equal(t.measured, 2, 'not after half an hour');
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(main.slice(main.indexOf("require('./session-delete').registerSessionDelete(")), /^[^]{0,1200}diskLow\.forget\(\)/);
});

test('a folder that is gone, and a disk that says nothing, are no reason for a hint', async () => {
  const ask = createDiskLow({ projectsDir: '/gone', folders: () => ['/odd'], platform: 'linux', log: { warn() {} },
    statfs: async (folder) => { if (folder === '/gone') throw new Error('ENOENT'); return { bavail: 0, blocks: 0, bsize: 0 }; } });
  ask(() => {});
  await settled();
  assert.equal(ask(() => {}), null);
});

test('a transcript counts with what is beside it, and what belongs to no session does not', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-disk-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const [a, b] = ['aaaaaaaa-1', 'bbbbbbbb-1'];
  const write = (bytes, ...names) => { const file = path.join(dir, ...names); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, 'x'.repeat(bytes)); };
  write(10, 'one', `${a}.jsonl`);
  write(5, 'one', a, 'subagents', 'agent-1.jsonl');
  write(12, 'two', `${b}.jsonl`);
  write(500, 'one', 'memory', 'MEMORY.md');
  assert.deepEqual(await measureTranscripts(dir), { bytes: 27, most: { sessionId: a, bytes: 15 } });
});

test('the session that uses the most memory keeps its place until another uses clearly more', () => {
  const s = (sessionId, memoryBytes) => ({ sessionId, memoryBytes });
  assert.equal(mostMemory([s('a', null)]), null);
  const first = mostMemory([s('a', 100), s('b', 90)]);
  assert.deepEqual(first, { sessionId: 'a', bytes: 100 });
  assert.deepEqual(mostMemory([s('b', 110), s('a', 100)], first), { sessionId: 'a', bytes: 100 });
  assert.deepEqual(mostMemory([s('b', 130), s('a', 100)], first), { sessionId: 'b', bytes: 130 });
  assert.deepEqual(mostMemory([s('b', 1)], first), { sessionId: 'b', bytes: 1 });
});

test('the status bar is told when a look ends, and nothing is looked at while no window is seen', async () => {
  const sent = [];
  let clock = 0, timer = null, looks = 0, disk = null, changed = null;
  const view = createProcessView({
    registry: { windowIdOf: () => 1, sendTo: (_id, _channel, what) => sent.push(what && what.disk) }, sessions: new Map(), stopState: () => 'none', cores: 1,
    log: { warn() {} }, now: () => clock, memoryLow: () => null, diskLow: (tell) => { looks++; changed = tell; return disk; },
    setTimer: (fn, ms) => (timer = { fn, at: clock + ms }), clearTimer: () => { timer = null; }, createSampler: () => ({ sample: async () => null, stop() {} }),
  });
  const event = { sender: { on() {} } };
  const next = () => { const { fn, at } = timer; clock = at; timer = null; fn(); };
  view.watchTotal(event, 'visible');
  next();
  disk = { drive: 'C:' };
  changed();
  assert.deepEqual(sent, [null, { drive: 'C:' }]);
  view.watchTotal(event, 'hidden');
  assert.equal(timer, null);
  const before = looks;
  changed();
  assert.deepEqual([looks, sent.length], [before, 2]);
  assert.ok(TOTAL_INTERVAL_MS >= 30000);
});
