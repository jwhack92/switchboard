'use strict';
// Are lines lost when a terminal gets another size while its program prints? For Windows.
//
//   node scripts/console-at-new-size.js [<times>]
//
// After a new size the console of Windows draws its whole screen again. It can be some
// lines further on by then than the terminal in the app, and those lines are drawn over
// before anybody can scroll to them. How far depends on the moment and on the Windows, so
// this measures it: numbered.js prints 3,000 lines into a console as the app starts it,
// which gets one new size meanwhile, and xterm gets its output at the sizes the app has.
//
// It only measures: it ends with 0 also when lines are lost. It opens no window, writes no
// file, and is over in less than a minute.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, fork } = require('child_process');
const { Terminal } = require('@xterm/xterm');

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
const TIMES = Math.min(Number(process.argv[2]) || 4, 8);
const TO_MAIN_MS = 3;   // from the new size in the page to the one of the console
const BACK_MS = 50;     // main's own two steps
const MOST_MS = 20000;
const HOME = /\x1b\[(?:1;1)?H/; // eslint-disable-line no-control-regex
const ESCAPES = /\x1b(?:\][^\x07\x1b]*(?:\x07|\x1b\\)|\[[0-9;?]*[A-Za-z])/g; // eslint-disable-line no-control-regex

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/**
 * Starts the program, gives it the sizes, and tells what comes, in order. In a process of
 * its own: with five consoles in one, node crashed in the only run (exit code 139). The cause
 * is unknown.
 */
async function recordHere(sizes, at) {
  const tell = (event) => { if (process.connected) process.send(event); };
  const program = require('node-pty').spawn(process.execPath, [path.join(__dirname, 'smoke', 'numbered.js'), '1', String(LINES), '4'],
    { name: 'xterm-256color', cols: START[0], rows: START[1], cwd: ROOT, env: process.env });
  let hasEnded = false;
  const end = () => { if (!hasEnded) try { process.kill(program.pid); } catch { /* it has ended */ } };
  process.on('exit', end);
  process.on('disconnect', () => process.exit()); // the one that asked is gone
  program.onData((data) => tell({ data }));
  const ended = new Promise((done) => program.onExit(() => { hasEnded = true; done(); }));
  await sleep(at);
  for (const size of sizes) {
    // The page knows only its own size: main's step to 161 columns passes it by.
    if (sizes.length === 1) { tell({ size }); await sleep(TO_MAIN_MS); }
    tell({ told: size });
    if (!hasEnded) program.resize(...size);
    if (sizes.length > 1) await sleep(BACK_MS);
  }
  await Promise.race([ended, sleep(MOST_MS)]);
  await sleep(200); // the last of it can come after the end
  if (process.connected) process.send({ over: true }, () => process.exit());
}

/** What the console gave, in order: { data }, { size } where the page got a new one, { told } where the console did. */
function record(sizes, at) {
  return new Promise((done) => {
    const events = [];
    const child = fork(__filename, ['--record', JSON.stringify(sizes), String(at)], { stdio: 'ignore' });
    child.on('message', (event) => { if (!event.over) events.push(event); });
    child.on('error', () => done(events));
    child.on('exit', () => done(events));
  });
}

const numbersIn = (text) => [...text.replace(/\s+/g, '').matchAll(/#(\d+):/g)].map((found) => Number(found[1]));
const short = (text) => (/#\d+:/.exec(text)?.[0].slice(0, -1) || JSON.stringify(text.slice(0, 12)));

/** The same output in the terminal of the app. */
async function replay(events) {
  const terminal = new Terminal({
    cols: START[0], rows: START[1], scrollback: 10000, allowProposedApi: true, convertEol: false,
    windowsPty: { backend: 'winpty', buildNumber: 26200 }, // as in public/terminal-manager.js
  });
  // The parts of the page that change what stays in the buffer.
  for (const file of ['line-ends.js']) if (fs.existsSync(path.join(ROOT, 'public', file))) require(`../public/${file}`).attach(terminal);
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
  const inBuffer = numbersIn(Array.from({ length: normal.length }, (_, y) => normal.getLine(y).translateToString(true)).join(''));
  terminal.dispose();
  return { inBuffer, drawn };
}

/** 7, 12-15, 40 */
function ranges(numbers) {
  const parts = [];
  for (const n of numbers) { const last = parts.at(-1); if (last && last[1] === n - 1) last[1] = n; else parts.push([n, n]); }
  return parts.map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(', ') || '-';
}

async function main() {
  if (process.platform !== 'win32') { console.log('This is about the console of Windows.'); return; }
  require('node-pty'); // says here what is wrong with it
  let commit = 'unknown';
  try { commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { /* no repository */ }
  console.log(`${os.version()}, build ${os.release()}; node ${process.versions.node}; commit ${commit}; ${LINES} lines at ${START.join('x')}\n`);
  const rows = [['size while it prints', 'at ms', 'given', 'in buffer', 'missing', 'twice', 'drawn again from / our top row']];
  const sum = {};
  const each = { missing: 0, runs: 0 };
  for (let time = 0; time < TIMES; time++) {
    // All five at once: one after the other they would take minutes.
    const at = 500 + Math.round((time + 0.5) * 2400 / TIMES);
    const recorded = await Promise.all(Object.entries(KINDS).map(async ([kind, sizes]) => [kind, await record(sizes, at)]));
    for (const [kind, events] of recorded) {
      const given = new Set(numbersIn(events.map(({ data = '' }) => data).join('').replace(ESCAPES, '')));
      const { inBuffer, drawn } = await replay(events);
      const there = new Set(inBuffer);
      const missing = [...given].filter((n) => !there.has(n)).sort((a, b) => a - b);
      const twice = [...there].filter((n) => inBuffer.indexOf(n) !== inBuffer.lastIndexOf(n)).sort((a, b) => a - b);
      rows.push([kind, KINDS[kind].length ? String(at) : '-', String(given.size), String(there.size), ranges(missing), ranges(twice), drawn.map(([its, ours]) => `${its} / ${ours}`).join('; ') || '-']);
      const all = sum[kind] ||= { ...each };
      all.runs++;
      if (missing.length) all.missing++;
    }
  }
  const widths = rows[0].map((_, i) => Math.min(40, Math.max(...rows.map((row) => row[i].length))));
  rows.sort((a, b) => (a === rows[0] ? -1 : 0) || Object.keys(KINDS).indexOf(a[0]) - Object.keys(KINDS).indexOf(b[0]));
  for (const row of rows) console.log(row.map((cell, i) => cell.padEnd(widths[i])).join('  ').trimEnd());
  console.log(`\nRuns with missing lines: ${Object.entries(sum).map(([kind, { missing, runs }]) => `${kind} ${missing} of ${runs}`).join(', ')}`);
}

if (process.argv[2] === '--record') recordHere(JSON.parse(process.argv[3]), Number(process.argv[4]));
else main().catch((err) => { console.log(`It did not work: ${String(err && err.message).split('\n')[0]}`); process.exitCode = 1; });
