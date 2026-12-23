'use strict';
// test-support/waiting-text.js: a console that prints while the terminal of a page gets other
// sizes at any moment, and what the page still has to read then (public/terminal-queue.js).
//
//   planOf(seed, options)    { cols, rows, scrollback, isWindows, steps }. A step is a piece of output, { size },
//                            { expect } (main gives the console a size of its own), { nudge } (a column less and
//                            back), { over: size } (the history is in, and the terminal gets its own size),
//                            { wait } (the page gets time to read)
//   differenceOf(plan)       null when the terminal of the page is, cell for cell, one that read
//                            each piece at once; else { when, where, was, is }
//
// The page's half is the real one, cut out of terminal-manager.js, app.js and session-snapshot.js. It must
// stay free of node:test. test/terminal-queue-random.test.js has the seeds.

const { cut, load } = require('./source-cut');
const { openPage, stateOf, firstDifference } = require('./carried-terminals');
const { createRandom } = require('../scripts/random-user/steps');
const RealQueue = require('../public/terminal-queue');
const ConsoleRedraw = require('../public/console-redraw');
const ReplacedScreen = require('../public/replaced-screen');

const E = '\x1b';
const WORDS = ['the boat ', 'crates ', 'on the quay ', 'gulls, ', 'a', '\u6e2f\u53e3 ', '\u{1f6a2} ', '\u2500\u2500\u2500\u2500 ', `${E}[31mred${E}[0m `, '        ', 'e\u0301 '];
const widthOf = (char) => (/\p{Mn}/u.test(char) ? 0 : /[\u6e2f\u53e3\u{1f6a2}]/u.test(char) ? 2 : 1);

function planOf(seed, { isWindows = true, count = 40 } = {}) {
  const random = createRandom(seed);
  const pick = (n) => Math.floor(random() * n);
  const size = () => [20 + pick(70), 4 + pick(16)];
  const first = size();
  let [cols, rows] = first; // of the console
  let row = 0;
  let isSynced = false;
  const said = [];
  const due = []; // sizes the page has, and the console not yet
  const down = () => { row = Math.min(row + 1, rows - 1); return '\r\n'; };

  /** A line as the console of Windows 11 prints it: at the end of a full row a new line, back to that end by its number, and its last character again. */
  function printed(text) {
    if (!isWindows) return `${text}\r\n`;
    let out = '';
    let x = 0;
    let last = '';
    for (const part of text.split(/(\x1b\[\d+m)/)) { // eslint-disable-line no-control-regex
      if (part.startsWith(E)) { out += part; continue; }
      for (const char of part) {
        const width = widthOf(char);
        if (width && x + width > cols) {
          out += down();
          if (x === cols && last && widthOf(last) === 1) { row = Math.max(row - 1, 0); out += `${E}[${row + 1};${cols}H${last}`; down(); }
          x = 0;
        }
        out += char;
        x += width;
        if (width) last = char;
      }
    }
    return out + down();
  }
  const line = () => { said.push(`#${said.length}:${Array.from({ length: 1 + pick(pick(4) ? 6 : 30) }, () => WORDS[pick(WORDS.length)]).join('')}~`); return printed(said.at(-1)); };
  /** After a new size it draws its whole screen. */
  function drawing() {
    const shown = said.slice(-(rows - 1)).map((text) => [...text.replace(/\x1b\[\d+m/g, '')].slice(0, Math.floor(cols / 2)).join('')); // eslint-disable-line no-control-regex
    row = Math.min(shown.length, rows - 1);
    return `${pick(3) ? `${E}[?25l` : `${E}[25l`}${E}[H${shown.map((text) => `${text}${E}[K\r\n`).join('')}${E}[J${E}[?25h`;
  }

  const steps = [];
  const say = (text) => { // in pieces, cut anywhere but in a character
    while (text) {
      let at = pick(3) ? text.length : 1 + pick(text.length);
      if (/[\ud800-\udbff]/.test(text[at - 1])) at++;
      steps.push(text.slice(0, at));
      text = text.slice(at);
    }
  };
  const over = pick(3) ? -1 : pick(count);
  for (let i = 0; i < count; i++) {
    if (i === over) { const own = size(); due.push(own); steps.push({ over: own }); continue; }
    const n = random();
    if (n < 0.45) say(Array.from({ length: 1 + pick(5) }, line).join(''));
    else if (n < 0.55) { say(isSynced ? `${E}[?2026l` : `${E}[?2026h`); isSynced = !isSynced; }
    else if (n < 0.72) { const own = size(); due.push(own); steps.push({ size: own }); }
    else if (n < 0.75) steps.push({ expect: [cols + 1, rows] });
    else if (n < 0.78) steps.push({ nudge: true });
    else if (n < 0.88) steps.push({ wait: pick(3) });
    else if (due.length) { // the console hears of the last of them
      [cols, rows] = due.at(-1);
      due.length = 0;
      row = Math.min(row, rows - 1);
      if (isWindows) say(drawing());
    }
  }
  if (isSynced) say(`${E}[?2026l`);
  return { seed, cols: first[0], rows: first[1], scrollback: [20, 400][pick(2)], isWindows, steps };
}

const partsOfPage = () => cut('public/terminal-manager.js', 'function applyFit(', 'function scheduleFitRetry(')
  + cut('public/terminal-manager.js', 'function moveView(', 'function scheduleFitRetry(')
  + cut('public/terminal-manager.js', '// What a running session printed before', '// --- Stale-row repaint ---')
  + cut('public/terminal-manager.js', '// --- Terminal write buffering ---', '// --- Raw output recorder')
  + cut('public/terminal-manager.js', 'function windowIsHidden() {', '// --- Terminal lifecycle helpers ---')
  + cut('public/app.js', 'window.api.onTerminalData(', "// A session's id can change under us")
  + cut('public/session-snapshot.js', 'window.api.onConsoleSize?.(', '// The app ends and its sessions go on');
let source = null;

/** The page with its write buffer. isUnread: as it was before a size waited for anything. */
function pageOf(plan, { isUnread = false } = {}) {
  source ||= partsOfPage();
  const own = openPage(plan);
  const { terminal, entry } = own;
  const on = {};
  RealQueue.attach(terminal);
  const sessions = new Map([['s', entry]]);
  const context = load(source, { file: 'public/terminal-manager.js', globals: {
    console, setTimeout, clearTimeout, TerminalQueue: isUnread ? undefined : RealQueue, ...(plan.isWindows && { ConsoleRedraw, ReplacedScreen }),
    openSessions: sessions, activeSessionId: plan.seed % 2 ? 's' : null, gridViewActive: false, isAtBottom: ({ buffer: { active } }) => active.viewportY >= active.baseY,
    document: { hidden: false, addEventListener() {} }, scheduleSettledRepaint() {}, recordRaw() {}, noteOutputForCheck() {},
    markTopLine: () => null, requestAnimationFrame: (does) => setTimeout(does, 1), cancelAnimationFrame: clearTimeout,
    window: { api: { onTerminalData: (does) => { on.data = does; }, onConsoleSize: (does) => { on.size = does; }, resizeTerminal() {}, historyIn() {} } },
  } });
  const fit = ([cols, rows]) => context.applyFit(entry, { dims: { cols, rows }, rows, measured: true });
  return { ...own, context, on, fit };
}

const pause = (ms) => new Promise((done) => { setTimeout(done, ms); });

/**
 * How a text was cut can change what is kept behind the edge of a line, which nobody sees, also where nothing
 * ever waits. So a page is right when it is as one that read each piece at once, or all of them between two sizes.
 */
async function differenceOf(plan, options) {
  return await differenceFrom(plan, options, false) && differenceFrom(plan, options, true);
}

async function differenceFrom(plan, options, isJoined) {
  const page = pageOf(plan, options);
  const sure = openPage(plan);
  let joined = '';
  const readNow = (data) => { if (isJoined) joined += data; else sure.writeNow(data); };
  const readJoined = () => { if (joined) sure.writeNow(joined); joined = ''; };
  const { terminal, entry, context } = page;
  try {
    for (const [i, step] of plan.steps.entries()) {
      if (typeof step === 'string') { page.on.data('s', step, i + 1); readNow(step); continue; }
      if (step.over) {
        // It ends in the callback of a write, with whatever came by then behind it: only then has the terminal its own size.
        entry.history = { sized: true, sent: true };
        context.safeFit = () => page.fit(step.over);
        context.isPaneShown = () => true;
        const ending = new Promise((done) => { context.endHistory(entry, done); });
        for (const more of plan.steps.slice(i + 1, i + 3)) if (typeof more === 'string') { page.on.data('s', more, i); readNow(more); context.flushTerminalBuffer('s'); } else break;
        await ending;
        readJoined();
        sure.terminal.resize(...step.over);
        // Those pieces are read.
        const rest = plan.steps.slice(i + 1);
        const read = rest.slice(0, 2).findIndex((one) => typeof one !== 'string');
        return await goOn(rest.slice(read < 0 ? Math.min(2, rest.length) : read));
      }
      await one(step);
    }
    return await compare();
  } finally { page.close(); sure.close(); }

  async function one(step) {
    if (!('wait' in step)) readJoined();
    if (step.size) { page.fit(step.size); sure.terminal.resize(...step.size); }
    if (step.expect) { page.on.size('s', ...step.expect); sure.on.size('s', ...step.expect); }
    if (step.nudge) for (const { terminal: it } of [page, sure]) { const { cols, rows } = it; if (it === terminal) context.readBeforeSize(entry); it.resize(cols - 1, rows); it.resize(cols, rows); }
    if ('wait' in step) await pause(step.wait);
  }
  async function goOn(steps) {
    for (const step of steps) if (typeof step === 'string') { page.on.data('s', step, 1); readNow(step); } else await one(step);
    return compare();
  }
  async function compare() {
    context.flushTerminalBuffer('s');
    await page.write('');
    readJoined();
    return firstDifference(stateOf(sure), stateOf(page));
  }
}

module.exports = { planOf, differenceOf };
