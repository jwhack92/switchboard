'use strict';

// The pure parts of the bench (scripts/bench): its options, its numbers and the
// invented data. The bench itself needs a screen and is started with `npm run bench`.

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseOptions, DEFAULTS } = require('../scripts/bench/options');
const { summarize, longestPerWindow, quietAt, formatTable } = require('../scripts/bench/numbers');
const { holdsOf, groupHolds } = require('../scripts/bench/holds');
const { planData, transcriptChunks, seededRandom, RARE_WORD } = require('../scripts/bench/data');

test('bench options: the defaults are those of a heavy user, and a number replaces one', () => {
  assert.deepEqual(parseOptions([]), DEFAULTS);
  const { projects, transcripts, big, bigMb, memories, sessions, printing } = DEFAULTS;
  assert.deepEqual([projects, transcripts, big, bigMb, memories, sessions, printing], [25, 1200, 3, 60, 300, 8, 4]);
  const some = parseOptions(['--transcripts', '40', '--big-mb', '5', '--app', '/somewhere']);
  assert.deepEqual([some.transcripts, some.bigMb, some.app, some.projects], [40, 5, '/somewhere', 25]);
});

test('bench options: what is unknown, no number or does not fit together is refused', () => {
  assert.throws(() => parseOptions(['--transcript', '40']), /unknown option --transcript/);
  assert.throws(() => parseOptions(['--runs']), /--runs needs a value/);
  for (const bad of ['many', '-1', '1.5', '']) assert.throws(() => parseOptions(['--runs', bad]), /--runs needs a whole number/);
  assert.throws(() => parseOptions(['--runs', '0']), /at least 1/);
  assert.equal(parseOptions(['--only', 'sessions']).only, 'sessions');
  assert.throws(() => parseOptions(['--only', 'search']), /--only can be: sessions/);
  assert.equal(parseOptions(['--only', 'grid', '--sessions', '11', '--printing', '10']).printEvery, 16);
  assert.throws(() => parseOptions(['--only', 'grid', '--sessions', '10', '--printing', '10']), /more than --printing/);
  assert.throws(() => parseOptions(['--writing', '9']), /not more than --sessions/);
  assert.throws(() => parseOptions(['--printing', '9']), /not more than --sessions/);
  assert.throws(() => parseOptions(['--transcripts', '10', '--big', '3', '--sessions', '8']), /--transcripts/);
});

test('bench numbers: the median of an even and an odd count, and the spread', () => {
  assert.deepEqual(summarize([3, 1, 2]), { median: 2, min: 1, max: 3, count: 3 });
  assert.deepEqual(summarize([4, 1, 2, 10]), { median: 3, min: 1, max: 10, count: 4 });
  assert.equal(summarize([]), null);
  assert.equal(summarize([10, 9, 100]).median, 10); // compared as numbers, not as text
});

test('bench numbers: the longest pause of each window, 0 where there was none', () => {
  const pauses = [{ at: 5, ms: 90 }, { at: 100, ms: 30 }, { at: 1500, ms: 50 }, { at: 1900, ms: 40 }, { at: 3000, ms: 900 }];
  assert.deepEqual(longestPerWindow(pauses, { from: 50, to: 3000, windows: 3 }), [30, 50, 0]);
});

test('bench numbers: a pause counts in the window it ends in, also when it began before the first', () => {
  assert.deepEqual(longestPerWindow([{ at: 120, ms: 500 }], { from: 100, to: 200, windows: 1 }), [500]);
});

test('bench numbers: quiet is the start of the first long enough stretch without work', () => {
  const at = (from, to, cores) => Array.from({ length: (to - from) / 250 }, (_, i) => ({ from: from + i * 250, to: from + (i + 1) * 250, cores }));
  const samples = [...at(0, 1000, 1), ...at(1000, 2000, 0.01), ...at(2000, 3000, 0.8), ...at(3000, 7000, 0.02)];
  assert.equal(quietAt(samples, { stretchMs: 3000 }), 3000);
  assert.equal(quietAt(samples, { stretchMs: 1000 }), 1000);
  assert.equal(quietAt(samples, { stretchMs: 6000 }), null);
  // Small work all the time is not quiet, though no single sample stands out.
  assert.equal(quietAt(at(0, 8000, 0.12), { stretchMs: 3000 }), null);
});

test('bench numbers: quiet is found with samples that do not come at even times', () => {
  const samples = Array.from({ length: 40 }, (_, i) => ({ from: i * 253, to: (i + 1) * 253, cores: i < 4 ? 1 : 0.02 }));
  assert.equal(quietAt(samples, { stretchMs: 3500 }), 4 * 253);
});

test('bench numbers: the table has the name, the median, the spread and the count of each number', () => {
  const lines = formatTable([
    { name: 'first window', unit: 'ms', samples: [412.4, 390, 450] },
    { name: 'memory', unit: 'MB', samples: [210.26] },
    { name: 'a search', unit: 'ms', samples: [], missing: 'no answer in 20 s' },
  ]);
  assert.match(lines[1], /^first window +412 ms +390 – 450 +3$/);
  assert.match(lines[2], /^memory +210 MB +– +1$/);
  assert.match(lines[3], /^a search +not measured: no answer in 20 s$/);
});

const small = { ...DEFAULTS, projects: 4, transcripts: 60, big: 2, bigMb: 1, subagents: 9, memories: 11, sessions: 5, printing: 2 };
const nowMs = Date.UTC(2026, 0, 31);

test('bench numbers: a number that is sometimes missing says how often and why', () => {
  assert.match(formatTable([{ name: 'x', unit: 'ms', samples: [5], misses: 2, missing: 'no answer' }])[1], /5 ms .* 1 \(and 2 missing: no answer\)$/);
});

test('bench data: as many of everything as was asked for, and the same on every run', () => {
  const plan = planData(small, nowMs);
  assert.equal(plan.transcripts.length, 60);
  assert.equal(new Set(plan.transcripts.map((t) => t.id)).size, 60);
  assert.equal(plan.transcripts.filter((t) => t.role === 'big').length, 2);
  assert.ok(plan.transcripts.filter((t) => t.role === 'big').every((t) => t.bytes === 1024 * 1024));
  assert.equal(plan.transcripts.filter((t) => t.role === 'session').length, 5);
  assert.equal(plan.subagents.length, 9);
  assert.equal(plan.memories.length, 11);
  assert.deepEqual(new Set(plan.transcripts.map((t) => t.project)), new Set([0, 1, 2, 3]));
  assert.deepEqual(planData(small, nowMs), plan);
});

test('bench data: what the run clicks on is recent enough to be on screen, and few enough per project', () => {
  const plan = planData(DEFAULTS, nowMs);
  const used = plan.transcripts.filter((t) => t.role);
  assert.ok(used.every((t) => nowMs - t.modifiedMs < 86400000));
  const others = plan.transcripts.filter((t) => !t.role);
  const newestOther = Math.max(...others.map((t) => t.modifiedMs));
  assert.ok(used.every((t) => t.modifiedMs > newestOther));
  for (let project = 0; project < DEFAULTS.projects; project++) assert.ok(used.filter((t) => t.project === project).length <= 10);
});

test('bench data: a transcript has its size, valid records, and the rare word only where it is planned', () => {
  const plan = planData(small, nowMs);
  for (const t of [plan.transcripts.find((x) => x.rare), plan.transcripts.find((x) => !x.rare && !x.role)]) {
    const text = [...transcriptChunks(t, '/work/p')].join('');
    assert.ok(text.length >= t.bytes && text.length < t.bytes + 40000, `${text.length} for ${t.bytes}`);
    const records = text.trimEnd().split('\n').map((line) => JSON.parse(line));
    assert.equal(records[0].message.content.startsWith(t.title), true);
    assert.ok(records.every((r) => r.sessionId === t.id && r.cwd === '/work/p'));
    assert.equal(records.at(-1).timestamp, new Date(t.modifiedMs).toISOString());
    // The search index holds the beginning of a transcript only.
    assert.equal(text.slice(0, 3000).includes(RARE_WORD), !!t.rare);
    assert.ok(records.some((r) => r.message.usage && r.message.id));
  }
});

test('bench data: the random numbers are those of the seed', () => {
  const a = seededRandom(7), b = seededRandom(7);
  const drawn = Array.from({ length: 50 }, a);
  assert.deepEqual(drawn, Array.from({ length: 50 }, b));
  assert.ok(drawn.every((n) => n >= 0 && n < 1) && new Set(drawn).size > 45);
});

test('bench holds: a stretch without a break is one hold, with the app code that led to it', () => {
  const node = (id, functionName, url, children = []) => ({ id, callFrame: { functionName, url, lineNumber: id * 10 - 1 }, children });
  const profile = {
    nodes: [node(1, '(root)', '', [2, 3, 6]), node(2, '(idle)', ''), node(3, 'onRead', 'file:///app/main.js', [4, 5]),
      node(4, 'all', '/app/node_modules/sqlite/index.js'), node(5, 'sort', '/app/list.js'), node(6, '(program)', '')],
    //            idle  onRead  all   sort  sort  program  sort  idle
    samples: /**/[2, /**/3, /**/4, /**/5, /**/5, /**/6, /**/5, /**/2],
    timeDeltas: [0, 1000, 2000, 3000, 4000, 5000, 1000, 6000],
  };
  const holds = holdsOf(profile, { fromMs: 8, appDir: '/app' });
  assert.equal(holds.length, 1, 'what comes after the break is too short');
  assert.deepEqual([holds[0].at, holds[0].ms], [1, 14]);
  assert.deepEqual(holds[0].path, ['main.js:30 onRead', 'list.js:50 sort']);
  assert.deepEqual(holds[0].self, ['list.js:50 sort 9.0', 'all 3.0', 'main.js:30 onRead 2.0']);
  assert.equal(holdsOf(profile, { fromMs: 5, appDir: '/app' }).length, 2);
});

test('bench holds: the same work is one line, what costs most in all comes first', () => {
  const hold = (what, ms) => ({ ms, path: [what], self: [`${what} ${ms}`] });
  const [first, second] = groupHolds([hold('a', 30), hold('b', 20), hold('b', 25)]);
  assert.deepEqual([first.what, first.count, first.total, first.longest, first.self], ['b', 2, 45, 25, ['b 25']]);
  assert.equal(second.what, 'a');
});
