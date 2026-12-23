'use strict';
// Are lines lost when a terminal gets another size while its program prints? For Windows.
//
//   node scripts/console-at-new-size.js [<times>] [--keep <folder>]
//   node scripts/console-at-new-size.js --sizes <part> [--keep <folder>]
//
// After a new size the console of Windows draws its whole screen again. It can be some
// lines further on by then than the terminal in the app, and those lines are drawn over
// before anybody can scroll to them. How far depends on the moment and on the Windows, so
// this measures it: numbered.js prints 3,000 lines into a console as the app starts it,
// which gets one new size meanwhile, and xterm gets its output at the sizes the app has.
//
// Where the page has a repair for it (public/console-redraw.js), the same output also goes
// into a terminal with that, and both are in the table.
//
// --sizes is for that repair: 51 consoles with new sizes of any width and height, always
// the same ones, in the parts 1 to 5, a minute each. How many of the sizes come while there
// is still output depends on the computer; only those are counted.
//
// It only measures: it ends with 0 also when lines are lost. It opens no window, is over in
// less than a minute without --sizes, and writes no file unless --keep says where to put
// what the consoles gave. The title is taken out of that: Windows puts a path in it.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, fork } = require('child_process');
const { Terminal } = require('@xterm/xterm');
const { contentOf, bare } = require('./smoke/numbered');
const { createRandom } = require('./random-user/steps');

const ROOT = path.join(__dirname, '..');
const LINES = 3000;
const START = [160, 51];
const KINDS = {
  'no change': [],
  '2 rows more': [[160, 53]],
  'narrower': [[129, 51]],
  'less narrow': [[145, 51]],
  '161 and back': [[161, 51], [160, 51]], // as main does after a reload
};
const after = (flag) => (process.argv.includes(flag) ? process.argv[process.argv.indexOf(flag) + 1] : null);
const TIMES = Math.min(Number(process.argv[2]) || 4, 8);
const KEEP = after('--keep');
const SEEDS = [7, 8, 9, 15, ...Array.from({ length: 47 }, (_, i) => 18 + i)];
const PARTS = 5;
const REPAIR = path.join(ROOT, 'public', 'console-redraw.js');
const HAS_REPAIR = fs.existsSync(REPAIR);
const TO_MAIN_MS = 3;   // from the new size in the page to the one of the console
const BACK_MS = 50;     // main's own two steps
const MOST_MS = 20000;
const HOME = /\x1b\[(?:1;1)?H/; // eslint-disable-line no-control-regex
const ESCAPES = /\x1b(?:\][^\x07\x1b]*(?:\x07|\x1b\\)|\[[0-9;?]*[A-Za-z])/g; // eslint-disable-line no-control-regex

const TITLES = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\|$)/g; // eslint-disable-line no-control-regex

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** One run: numbered.js with so many lines, a piece every ms, and what happens to its size. wait: before it; lag: until the console has it. */
function planOf(sizes, at) {
  // The page knows only its own size: main's step to 161 columns passes it by.
  const ofPage = sizes.length === 1;
  return { start: START, count: LINES, ms: 4, steps: sizes.map((size, i) => ({ size, wait: i ? BACK_MS : at, lag: ofPage ? TO_MAIN_MS : 0, ofPage })) };
}

/** The same one for the same seed. */
function anyPlan(seed) {
  const random = createRandom(seed);
  const between = (from, to) => from + Math.floor(random() * (to - from + 1));
  const size = () => [between(75, 190), between(18, 60)];
  const count = random() < 0.4 ? between(2500, 5000) : between(100, 500);
  const start = size();
  const ms = between(0, 6);
  const steps = Array.from({ length: between(2, 9) }, () => ({ wait: between(30, 350), size: size(), lag: between(0, 25), ofPage: true }));
  return { start, count, ms, steps };
}

/**
 * Starts the program, gives it the sizes, and tells what comes, in order. In a process of
 * its own: with five consoles in one, node crashed in the only run (exit code 139). The cause
 * is unknown.
 */
async function recordHere({ start, count, ms, steps }) {
  const tell = (event) => { if (process.connected) process.send(event); };
  const program = require('node-pty').spawn(process.execPath, [path.join(__dirname, 'smoke', 'numbered.js'), '1', String(count), String(ms)],
    { name: 'xterm-256color', cols: start[0], rows: start[1], cwd: ROOT, env: process.env });
  let hasEnded = false;
  const end = () => { if (!hasEnded) try { process.kill(program.pid); } catch { /* it has ended */ } };
  process.on('exit', end);
  process.on('disconnect', () => process.exit()); // the one that asked is gone
  program.onData((data) => tell({ data }));
  const ended = new Promise((done) => program.onExit(() => { hasEnded = true; done(); }));
  for (const { wait, size, lag, ofPage } of steps) {
    await sleep(wait);
    if (ofPage) tell({ size });
    if (lag) await sleep(lag);
    if (hasEnded) continue;
    try { program.resize(...size); } catch { continue; } // it has just ended, and onExit has yet to say so
    tell({ told: size });
  }
  await Promise.race([ended, sleep(MOST_MS)]);
  await sleep(200); // the last of it can come after the end
  if (process.connected) process.send({ over: true }, () => process.exit());
}

/** Without the titles, which can come in pieces. */
function withoutTitles(events) {
  const cuts = [...events.map(({ data = '' }) => data).join('').matchAll(TITLES)].map((found) => [found.index, found.index + found[0].length]);
  let at = 0;
  return events.map((event) => {
    if (!event.data) return event;
    const from = at;
    at += event.data.length;
    let data = '';
    let next = from;
    for (const [a, b] of cuts) {
      if (b <= next || a >= at) continue;
      data += event.data.slice(next - from, Math.max(next, a) - from);
      next = Math.min(b, at);
    }
    return { ...event, data: data + event.data.slice(next - from) };
  }).filter((event) => event.data !== '');
}

/** What the console gave, in order: { data }, { size } where the page got a new one, { told } where the console did. */
function record(plan) {
  return new Promise((done) => {
    const events = [];
    const child = fork(__filename, ['--record', JSON.stringify(plan)], { stdio: 'ignore' });
    child.on('message', (event) => { if (!event.over) events.push(event); });
    const over = () => done(withoutTitles(events));
    child.on('error', over);
    child.on('exit', over);
  });
}

/** Nothing but the lines of numbered.js may be in it: they have no slash, a path and a message of node do. */
function keep(name, { start }, events) {
  if (!KEEP) return;
  const text = events.map(({ data = '' }) => data).join('');
  const plain = text.replace(ESCAPES, '');
  const names = [os.userInfo().username, os.hostname()].filter((one) => one.length > 3);
  const isForeign = /[\\/]/.test(plain) || /\x1b[\]PX^_]/.test(text) || names.some((one) => plain.toLowerCase().includes(one.toLowerCase())); // eslint-disable-line no-control-regex
  if (isForeign) { console.log(`${name}: not kept, there is more in it than the lines`); return; }
  fs.mkdirSync(KEEP, { recursive: true });
  fs.writeFileSync(path.join(KEEP, `${name}.json`), JSON.stringify([{ size: start }, ...events]));
}

/** The sizes the page got while there was still output to come: a later one can lose nothing. */
const sizesIn = (events) => events.slice(0, events.findLastIndex(({ data }) => data)).filter(({ size }) => size).length;

const numbersIn = (text) => [...text.replace(/\s+/g, '').matchAll(/#(\d+):/g)].map((found) => Number(found[1]));
const short = (text) => (/#\d+:/.exec(text)?.[0].slice(0, -1) || JSON.stringify(text.slice(0, 12)));

/** The same output in the terminal of the app, with the repair or without. */
async function replay({ start }, events, withRepair = false) {
  const terminal = new Terminal({
    cols: start[0], rows: start[1], scrollback: 10000, allowProposedApi: true, convertEol: false,
    windowsPty: { backend: 'winpty', buildNumber: 26200 }, // as in public/terminal-manager.js
  });
  // The parts of the page that change what stays in the buffer.
  for (const file of ['line-ends.js']) if (fs.existsSync(path.join(ROOT, 'public', file))) require(`../public/${file}`).attach(terminal);
  if (withRepair && require(REPAIR).attach(terminal) === false) throw new Error('the repair does not fit this xterm');
  const write = (text) => new Promise((done) => terminal.write(text, done));
  const drawn = [];
  let text = '';
  let toDraw = 0;
  const flush = async () => {
    while (toDraw && HOME.test(text)) {
      const at = HOME.exec(text);
      await write(text.slice(0, at.index));
      text = text.slice(at.index);
      const { active } = terminal.buffer;
      drawn.push([short(text.slice(at[0].length).replace(ESCAPES, '').split('\r\n')[0]), short(active.getLine(active.baseY).translateToString(true))]);
      toDraw--;
      await write(text.slice(0, at[0].length));
      text = text.slice(at[0].length);
    }
    await write(text);
    text = '';
  };
  for (const { data, size, told } of events) {
    if (data) { text += data; continue; }
    await flush();
    if (size) terminal.resize(...size);
    if (told) toDraw++;
  }
  await flush();
  const { normal } = terminal.buffer;
  const kept = Array.from({ length: normal.length }, (_, y) => normal.getLine(y).translateToString(true)).join('');
  terminal.dispose();
  const given = new Set(numbersIn(events.map(({ data = '' }) => data).join('').replace(ESCAPES, '')));
  const inBuffer = numbersIn(kept);
  const there = new Set(inBuffer);
  const inOrder = (list) => [...new Set(list)].sort((x, y) => x - y);
  return {
    given, there, drawn,
    missing: inOrder([...given].filter((n) => !there.has(n))),
    twice: inOrder(inBuffer.filter((n, i) => inBuffer.indexOf(n) !== i)),
    changed: inOrder([...bare(kept).matchAll(/#(\d+):([^#~]*)~/g)].filter(([, n, content]) => content !== bare(contentOf(Number(n)))).map(([, n]) => Number(n))),
  };
}

/** 7, 12-15, 40 */
function ranges(numbers) {
  const parts = [];
  for (const n of numbers) { const last = parts.at(-1); if (last && last[1] === n - 1) last[1] = n; else parts.push([n, n]); }
  return parts.map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(', ') || '-';
}

function printTable(rows) {
  const widths = rows[0].map((_, i) => Math.min(40, Math.max(...rows.map((row) => row[i].length))));
  for (const row of rows) console.log(row.map((cell, i) => cell.padEnd(widths[i])).join('  ').trimEnd());
}

/** The five kinds, some times each. */
async function measureKinds() {
  const rows = [];
  const sum = {};
  for (let time = 0; time < TIMES; time++) {
    // All five at once: one after the other they would take minutes.
    const at = 500 + Math.round((time + 0.5) * 2400 / TIMES);
    const recorded = await Promise.all(Object.entries(KINDS).map(async ([kind, sizes]) => { const plan = planOf(sizes, at); return [kind, plan, await record(plan)]; }));
    for (const [kind, plan, events] of recorded) {
      keep(`${kind.replace(/ /g, '-')}-${at}`, plan, events);
      const { given, there, missing, twice, drawn } = await replay(plan, events);
      const repaired = HAS_REPAIR ? await replay(plan, events, true) : null;
      rows.push([kind, KINDS[kind].length ? String(at) : '-', String(given.size), String(there.size), ranges(missing), ranges(twice),
        ...(repaired ? [ranges(repaired.missing), ranges(repaired.twice)] : []), drawn.map(([its, ours]) => `${its} / ${ours}`).join('; ') || '-']);
      const all = sum[kind] ||= { runs: 0, missing: 0, repaired: 0 };
      all.runs++;
      if (missing.length) all.missing++;
      if (repaired?.missing.length) all.repaired++;
    }
  }
  rows.sort((a, b) => Object.keys(KINDS).indexOf(a[0]) - Object.keys(KINDS).indexOf(b[0]));
  printTable([['size while it prints', 'at ms', 'given', 'in buffer', 'missing', 'twice', ...(HAS_REPAIR ? ['missing, repaired', 'twice, repaired'] : []), 'drawn again from / our top row'], ...rows]);
  const runs = (key) => Object.entries(sum).map(([kind, all]) => `${kind} ${all[key]} of ${all.runs}`).join(', ');
  console.log(`\nRuns with missing lines: ${runs('missing')}`);
  if (HAS_REPAIR) console.log(`With the repair: ${runs('repaired')}`);
}

/** One part of the consoles with sizes of any kind, one after the other: how busy the computer is decides what is lost. */
async function measureSizes(part) {
  const rows = [['console', 'sizes', 'given', 'missing', 'twice', 'changed', ...(HAS_REPAIR ? ['missing, repaired', 'twice, repaired', 'changed, repaired', 'right without it alone'] : [])]];
  const sum = rows[0].map(() => 0);
  const startedAt = Date.now();
  for (const seed of SEEDS.filter((_, i) => i % PARTS === part - 1)) {
    const plan = anyPlan(seed);
    const events = await record(plan);
    keep(`sizes-${seed}`, plan, events);
    const plain = await replay(plan, events);
    const counts = [sizesIn(events), plain.given.size, plain.missing.length, plain.twice.length, plain.changed.length];
    const row = [seed, ...counts].map(String);
    if (HAS_REPAIR) {
      const repaired = await replay(plan, events, true);
      // A line that the console damaged and then drew over is missing without the repair, and there, but changed, with it.
      const wrong = ({ missing, twice, changed }) => [...missing, ...twice, ...changed];
      const only = wrong(repaired).filter((n) => !wrong(plain).includes(n)).sort((a, b) => a - b);
      counts.push(repaired.missing.length, repaired.twice.length, repaired.changed.length, only.length);
      row.push(ranges(repaired.missing), ranges(repaired.twice), ranges(repaired.changed), ranges(only));
    }
    counts.forEach((count, i) => { sum[i + 1] += count; });
    rows.push(row);
  }
  printTable([...rows, ['together', ...sum.slice(1).map(String)]]);
  console.log(`\nPart ${part} of ${PARTS}, ${Math.round((Date.now() - startedAt) / 1000)} s`);
}

async function main() {
  if (process.platform !== 'win32') { console.log('This is about the console of Windows.'); return; }
  require('node-pty'); // says here what is wrong with it
  const part = process.argv.includes('--sizes') ? Number(after('--sizes')) : 0;
  if (process.argv.includes('--sizes') && !(Number.isInteger(part) && part >= 1 && part <= PARTS)) { console.log(`--sizes takes a part, 1 to ${PARTS}.`); process.exitCode = 2; return; }
  if (process.argv.includes('--keep') && (!KEEP || KEEP.startsWith('--'))) { console.log('--keep takes a folder.'); process.exitCode = 2; return; }
  let commit = 'unknown';
  try { commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { /* no repository */ }
  console.log(`${os.version()}, build ${os.release()}; node ${process.versions.node}; commit ${commit}; ${part ? 'sizes of any kind' : `${LINES} lines at ${START.join('x')}`}\n`);
  await (part ? measureSizes(part) : measureKinds());
}

if (process.argv[2] === '--record') recordHere(JSON.parse(process.argv[3]));
else main().catch((err) => { console.log(`It did not work: ${String(err && err.message).split('\n')[0]}`); process.exitCode = 1; });
