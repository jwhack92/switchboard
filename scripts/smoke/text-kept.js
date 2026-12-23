'use strict';

// A set of its own with `--all`: no line of a terminal is lost or changed, whatever is
// done around it. Alone: npm run smoke -- --text-kept [--seed <n>] [--steps <n>] [--go-on]
//
// Two sessions and a plain terminal print numbered lines (numbered.js). In an order that
// comes from the seed they are put behind each other and into the grid, sized, zoomed,
// hidden, packed, searched, moved to another window and back; their page is reloaded, it
// crashes, their window is closed and opened again; they go to the alternate screen and
// back. Half of that happens while they print. After every step all of the buffer is read:
//
//   - the numbered lines follow each other without a gap, each as it was printed;
//   - all that stood there before the step still does, in one piece.
//
// Only this may take text away: the program or the user clears it, and a full terminal
// (10,000 lines) lets go of its oldest. A crash of the page takes none (terminal-copy.js).
// And the console of Windows loses a letter at the edge at times (numbered.js): that is let
// through, with a NOTE.
//
// It stops at the first fault. With --go-on it writes each one down and goes on, and what
// that terminal had until then is not looked at again; it fails at the end all the same.

const path = require('path');
const fs = require('fs');
const { App, waitFor, sleep } = require('./app');
const { newWindow, openOlder, programOf, createChecks } = require('./checks');
const { createRandom } = require('../random-user/steps');
const { encodeProjectPath } = require('../../encode-project-path');
const { makeTranscript } = require('./transcripts');
const { look, bare, parted } = require('./numbered');

const BOATS = [
  { id: 'f1111111-1111-4111-8111-111111111111', title: 'Count the crates' },
  { id: 'f2222222-2222-4222-8222-222222222222', title: 'Count the gulls' },
];
const SCROLLBACK = 10000; // of a terminal (public/terminal-manager.js)
const ROWS_ON_SCREEN = 100; // at most: with fewer of them a full terminal has room for fewer lines
// What the stand-in prints on the other screen. The console of Windows 10 does not say that it is another one:
// what scrolls out of it stands between the lines from then on, also in the middle of a long one.
const ASIDE = process.platform === 'win32' ? /the tide comes in|on the other screen/g : /(?!)/g;
const ROWS_MOST = 12; // of a numbered line, in the narrowest terminal here
const option = (name, otherwise) => { const at = process.argv.indexOf(`--${name}`); return at > 0 ? Number(process.argv[at + 1]) : otherwise; };

function fill(run) {
  const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(run.harbor));
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.join(run.home, '.claude', 'sessions'), { recursive: true });
  // A long prompt takes two rows in a narrow terminal, and the shell then draws it over the line above.
  if (process.platform !== 'win32') fs.appendFileSync(path.join(run.home, '.bash_profile'), "PS1='$ '\n");
  for (const { id, title } of BOATS) fs.writeFileSync(path.join(dir, `${id}.jsonl`), makeTranscript({ sessionId: id, cwd: run.harbor, title, startMs: Date.now() - 3600000 }));
}

// The normal screen and all above it; what a wrapped row goes on with is put behind it.
const READ = (id) => `(() => {
  const entry = openSessions.get(${JSON.stringify(id)});
  if (!entry) return null;
  const { buffer: { normal }, rows, _core } = entry.terminal;
  let text = '';
  for (let y = 0; y < normal.length; y++) { const line = normal.getLine(y); text += (line.isWrapped ? '' : '\\n') + line.translateToString(true); }
  if (!entry.widthsHad) { const had = entry.widthsHad = new Set([entry.terminal.cols]); entry.terminal.onResize(({ cols }) => had.add(cols)); }
  return { text, widths: [...entry.widthsHad], length: normal.length, full: normal.length >= ${SCROLLBACK} + rows, waits: terminalWriteBuffers.has(${JSON.stringify(id)}) || _core._writeBuffer._pendingData > 0 };
})()`;

/** isFull: with full terminals, and no steps in a random order (full-terminal.js). */
async function runChecks(run, out, results, { isFull = false } = {}) {
  const seed = option('seed', 7), count = option('steps', 50);
  const random = createRandom(seed);
  const pick = (list) => list[Math.floor(random() * list.length)];
  const between = (low, high) => low + Math.floor(random() * (high - low + 1));
  let app = null, page = null, inMain = null;
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });
  /** One for each terminal: page, the window it is in; to, its last line; before, the text after the last step. */
  const all = [];

  const ready = (where) => where.waitFor('the page', 'document.readyState === "complete" && typeof projectsLoadedOnce !== "undefined" && projectsLoadedOnce && window._getMyWindowId() != null', 20000);
  const sized = async (where, change) => inMain(`(() => { const w = BrowserWindow.fromId(${await where.value('myWindowId')}); ${change}; return true; })()`);
  const show = (one) => one.page.eval(`openSessionHere(sessionMap.get(${JSON.stringify(one.id)})).then(() => 1)`);
  const type = (one, text) => one.page.eval(`window.api.sendInput(${JSON.stringify(one.id)}, ${JSON.stringify(`${text}\r`)})`);

  /** Starts to print and does not wait for it. */
  async function print(one, lines, ms) {
    await type(one, one.isPlain ? `node "${path.join(__dirname, 'numbered.js')}" ${one.to + 1} ${lines} ${ms}` : `lines ${lines} ${ms}`);
    one.to += lines;
  }

  /** The text once it has all that was printed and stands still. */
  async function read(one) {
    let last = null;
    let now = null;
    await waitFor(`line ${one.to} of ${one.name}`, async () => {
      now = await one.page.eval(READ(one.id));
      if (!now || now.waits || (one.to > one.wiped && !bare(now.text).includes(`printedto${one.to}.`))) return false;
      const still = now.text === last;
      last = now.text;
      return still;
    }, 20000).catch((err) => { throw new Error(`${err.message}; its text ends with ${JSON.stringify(now && now.text.slice(-300))}`); });
    return now;
  }

  const says = (id, text) => `!!${READ(id)}?.text.includes(${JSON.stringify(text)})`;

  async function verify(one, { cleared = false, rebuilt = false } = {}) {
    const { text: printed, length, full: isFull, widths } = await read(one);
    for (const cols of widths) one.widths.add(cols).add(cols + 1); // main gives the console a column more at times
    const whole = printed.replace(ASIDE, '');
    const text = one.from ? whole.slice(whole.includes(`#${one.from}:`) ? whole.indexOf(`#${one.from}:`) : whole.length) : whole;
    // Full before what it printed in this step, or by that: as many lines may be gone as came, and more where a long one takes several rows.
    // The terminal of another page can be wider and have room again, or narrower and hold fewer.
    const came = (one.to - one.seen) * ROWS_MOST;
    const full = isFull || one.length + came >= SCROLLBACK;
    const now = look(text, { wiped: one.wipes, atMost: ROWS_ON_SCREEN, widths: [...one.widths] });
    for (const [n, note] of now.notes) if (!one.noted.has(n)) { one.noted.add(n); console.log(`NOTE ${one.name}: ${note}`); }
    if (now.wrong) throw new Error(`${one.name}: ${now.wrong}`);
    if (!cleared && one.first !== null && !full && now.first > one.first) throw new Error(`${one.name}: its lines began at ${one.first} and now at ${now.first}, of ${one.to}`);
    const all = bare(text);
    if (!cleared && !rebuilt && one.first !== null && one.length >= SCROLLBACK && now.first > one.first + came + ROWS_ON_SCREEN) throw new Error(`${one.name}: its lines began at ${one.first} and now at ${now.first}, and only ${one.to - one.seen} came`);
    // The prompt of a shell is drawn again at each new size, so of a plain terminal only the numbered lines count.
    if (!cleared && !one.isPlain && one.before) {
      const from = full ? Math.max(0, one.before.indexOf(`#${now.first}:`)) : 0;
      const other = parted(one.before.slice(from), all);
      if (other) throw new Error(`${one.name}: the lines are there, but not all of the text around them: ${other}`);
    }
    one.before = all.replace(/>$/, ''); // back from the other screen the program writes over its own prompt, on Windows
    Object.assign(one, { first: now.first, length, seen: one.to });
  }

  // --- The steps. Each gets a terminal, and answers false when it cannot be done now. ---
  const CRASH_SPAN_MS = 125000;
  let crashes = []; // when
  const windowsOf = () => app.pages;
  const back = async (where) => { for (const one of all) if (one.page === where) await show(one); };
  const STEPS = {
    async print() { return true; }, // while nothing else happens
    show,
    async behind(one) { const other = all.find((o) => o !== one && o.page === one.page); return other ? show(other) : false; },
    async grid(one) { await one.page.eval('toggleGridView(); 1'); await sleep(between(0, 400)); },
    async size(one) { await sized(one.page, `w.setSize(${between(800, 1700)}, ${between(420, 1000)})`); await sleep(between(0, 300)); },
    async sizes(one) { for (let i = 0; i < 8; i++) { await sized(one.page, `w.setSize(${between(800, 1700)}, ${between(420, 1000)})`); await sleep(between(20, 160)); } },
    async zoom(one) { await sized(one.page, `w.webContents.zoomLevel = ${between(-2, 3) / 2}`); await sleep(100); },
    async hide(one) { await sized(one.page, 'w.hide()'); await sleep(between(100, 700)); await sized(one.page, 'w.showInactive()'); },
    async pack(one) { await one.page.eval('for (let i = 0; i < 40; i++) ScrollbackPack.work(); 1'); },
    async find(one) { await one.page.eval(`(() => { const e = openSessions.get(${JSON.stringify(one.id)}); e.openSearchBar(); e.searchAddon.findPrevious('crates'); e.closeSearchBar(); e.serializeAddon.serialize(); return 1; })()`); },
    async scroll(one) { await one.page.eval(`openSessions.get(${JSON.stringify(one.id)}).terminal.scrollLines(${between(-3000, 500)}); 1`); },
    async move(one) {
      let to = windowsOf().find((p) => p !== one.page);
      if (!to) {
        const known = [...windowsOf()];
        await newWindow(one.page);
        to = (await app.windows(2)).find((p) => !known.includes(p));
        await ready(to);
      }
      const { id } = one;
      await one.page.eval(`moveSessionTo(${JSON.stringify(id)}, ${await to.value('myWindowId')}).then(() => 1)`, 20000);
      await to.waitFor(`${one.name} in the other window`, `openSessions.has(${JSON.stringify(id)})`, 15000);
      one.page = to;
    },
    async tear(one) { // a new window that is not there yet
      if (windowsOf().length > 1) return false;
      const known = [...windowsOf()];
      await one.page.eval(`moveSessionTo(${JSON.stringify(one.id)}, null).then(() => 1)`, 20000);
      const to = (await app.windows(2)).find((p) => !known.includes(p));
      await ready(to);
      await to.waitFor(`${one.name} in the new window`, `openSessions.has(${JSON.stringify(one.id)})`, 15000);
      one.page = to;
    },
    async reload(one) {
      await one.page.eval('window.oldPage = true');
      await one.page.send('Page.reload');
      await one.page.waitFor('the new page', '!window.oldPage', 15000);
      await ready(one.page);
      await back(one.page);
    },
    async twice(one) { // the second one while the first page is still taking its sessions in
      await one.page.eval('window.oldPage = true');
      await one.page.send('Page.reload');
      await one.page.waitFor('the new page', '!window.oldPage && typeof openSessions !== "undefined"', 15000);
      await sleep(between(0, 400));
      return STEPS.reload(one);
    },
    async crash(one) {
      crashes = crashes.filter((at) => Date.now() - at < CRASH_SPAN_MS);
      if (crashes.length === 2) return false; // after the third in two minutes the app leaves the page as it is (main.js)
      crashes.push(Date.now());
      const old = one.page;
      await old.eval('window.oldPage = true');
      const next = await app.crash(old);
      for (const other of all) if (other.page === old) other.page = next;
      if (page === old) page = next;
      await next.waitFor('the new page', '!window.oldPage', 15000);
      await ready(next);
      await back(next);
    },
    async close(one) {
      if (windowsOf().length < 2) return false;
      const old = one.page;
      const stays = windowsOf().find((p) => p !== old);
      const known = windowsOf().filter((p) => p !== old);
      await app.closeWindow(old);
      if (page === old) page = stays;
      await sleep(between(0, 500));
      await stays.waitFor('the way back', `document.querySelector('#status-bar-note button')?.textContent === 'Open the window again'`);
      await stays.click('#status-bar-note button', 'Open the window again');
      const next = (await app.windows(2)).find((p) => !known.includes(p));
      await ready(next);
      for (const other of all) if (other.page === old) other.page = next;
      await back(next);
    },
    async other(one) { // the other screen of the terminal, for some steps
      if (one.isPlain) return false;
      await type(one, one.aside ? 'back' : 'aside');
      one.aside = !one.aside;
      const kind = one.aside ? 'alternate' : 'normal';
      if (process.platform !== 'win32') await one.page.waitFor(`the ${kind} screen`, `openSessions.get(${JSON.stringify(one.id)}).terminal.buffer.active.type === '${kind}'`);
    },
    async clear(one) { // by the user
      await one.page.eval(`(() => { const e = openSessions.get(${JSON.stringify(one.id)}); TerminalMenu.itemsFor(e).find((item) => item.label === 'Clear the scrollback')?.onClick(); return 1; })()`);
    },
    async wipe(one) {
      if (one.isPlain || one.aside) return false;
      await type(one, 'wipe');
      one.wiped = one.to;
      // The console of Windows 10 clears the screen, and does not say that all above it is to go as well (CSI 3 J).
      if (process.platform === 'win32') one.wipes.push(one.to);
      await sleep(300);
    },
  };
  const OFTEN = { print: 6, show: 3, behind: 3, grid: 3, size: 4, sizes: 2, zoom: 1, hide: 2, pack: 4, find: 2, scroll: 2, move: 5, tear: 2, reload: 3, twice: 2, crash: 1, close: 2, other: 3, clear: 1, wipe: 1 };
  const bag = Object.entries(OFTEN).flatMap(([kind, times]) => Array(times).fill(kind));
  const CLEARS = ['clear', 'wipe'];
  const REBUILDS = ['move', 'tear', 'reload', 'twice', 'crash', 'close'];

  await check('three terminals print lines that are known again', async () => {
    app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log'), inspect: true });
    const main = await app.main();
    inMain = (expression) => main.value(expression);
    [page] = await app.windows(1);
    await ready(page);
    await inMain(`Object.assign(globalThis, process.getBuiltinModule('module').createRequire(process.execPath)('electron')); 1`);
    await openOlder(page);
    for (const { id, title } of BOATS) all.push({ id, name: `"${title}"`, page, to: 0, wiped: 0, wipes: [], widths: new Set(), noted: new Set(), seen: 0, length: 0, first: null, before: '', isPlain: false, aside: false });
    for (const one of all) { await show(one); await programOf(run, one.id); }
    const known = await page.eval('[...openSessions.keys()]');
    await page.eval(`launchTerminalSession({ projectPath: ${JSON.stringify(run.harbor)} }).then(() => 1)`);
    const id = await page.waitFor('the plain terminal', `[...openSessions.keys()].find((id) => !${JSON.stringify(known)}.includes(id))`);
    all.push({ id, name: 'the plain terminal', page, to: 0, wiped: 0, wipes: [], widths: new Set(), noted: new Set(), seen: 0, length: 0, first: null, before: '', isPlain: true, aside: false });
    for (const one of all) { await print(one, 120, 0); await verify(one); }
    await picture();
  });
  if (results.at(-1).outcome !== 'PASS') return;

  if (isFull) {
    const two = [all[0], all[2]];
    await check('two terminals are filled until they let go of their oldest lines', async () => {
      for (const one of two) {
        await show(one);
        for (let i = 0; i < 3; i++) { await print(one, 4000, 0); await sleep(3000); await verify(one); }
        if (one.length < SCROLLBACK) throw new Error(`${one.name} has ${one.length} rows`);
      }
    });
    if (results.at(-1).outcome !== 'PASS') return;
    await check(`a full terminal keeps every line, in their order, when its page is new and the window gets other sizes while it prints (seed ${seed})`, async () => {
      for (let round = 1; round <= 8; round++) {
        const one = two[round % 2], kind = round % 4 ? 'reload' : 'crash';
        const say = (when) => (err) => { throw new Error(`round ${round}, ${when} a ${kind}, with ${one.length} rows: ${err.message}`); };
        await show(one);
        await STEPS[kind](one);
        await show(one);
        for (const each of all) await verify(each, { rebuilt: true }).catch(say('after'));
        await print(one, 1200, 3);
        for (const [w, h] of [[1300, 480], [1300, 980], [1650, 980], [1000, 620], [1500, 900], [1500, 500], [900, 1000], [1700, 1000]]) {
          await sized(one.page, `w.setSize(${w + between(-60, 60)}, ${h - between(0, 40)})`);
          await sleep(between(150, 500));
        }
        for (const each of all) await verify(each, { rebuilt: true }).catch(say('new sizes after'));
      }
      await picture();
    });
    return;
  }

  await check('after a reload a line is broken where it was and none is there twice, also in a session behind another, and its cursor is shown', async () => {
    const [one] = all;
    // The rows of the long line. What the program prints itself that looks like a size changes nothing.
    const rows = () => one.page.eval(`(() => {
      const buffer = openSessions.get(${JSON.stringify(one.id)})?.terminal.buffer.normal;
      const lines = Array.from({ length: buffer?.length || 0 }, (_, y) => buffer.getLine(y).translateToString(true));
      return lines.filter((line) => line.includes('the mast')).map((line) => line.length).join();
    })()`);
    await sized(page, 'w.setSize(1000, 700)');
    await show(one);
    await sleep(600);
    await type(one, 'sized');
    await page.waitFor('the long line', `${says(one.id, 'above the quay')}`);
    const before = await rows();
    await show(all[2]);
    await STEPS.reload(all[2]);
    await page.waitFor('the session behind', `activeSessionId !== ${JSON.stringify(one.id)} && ${says(one.id, 'above the quay')}`);
    await sleep(600); // a program that is asked to draw itself again has done so
    if (await page.eval(`openSessions.get(${JSON.stringify(one.id)}).terminal._core.coreService.isCursorHidden`)) throw new Error('the cursor of the session behind is hidden');
    const after = await rows();
    if (!before.includes(',') || after !== before) throw new Error(`the rows of the long line were ${before} long and are now ${after}`);
    // And at a size that it has got since.
    await sized(page, 'w.setSize(1500, 800)');
    await show(one);
    await sleep(600);
    const wide = await rows(); // the console of Windows 10 breaks it anew
    // Tab stops go only with the lines as they are: by the way as text, which nobody would notice, they are the usual ones again.
    const inTerminal = (does) => one.page.eval(`(() => { const { terminal } = openSessions.get(${JSON.stringify(one.id)}); const { buffers } = terminal._core._bufferService; ${does}; })()`);
    await inTerminal(`terminal.write('\\x1b[3g'); return 1`);
    await waitFor('no tab stops', () => inTerminal('return !Object.keys(buffers.normal.tabs).length'), 5000);
    await STEPS.reload(one);
    await page.waitFor('the long line again', says(one.id, 'above the quay'));
    await sleep(600);
    if (!await inTerminal('return !Object.keys(buffers.normal.tabs).length')) throw new Error('the terminal went to the next page as text, and not as it was');
    await inTerminal('buffers.setupTabStops(); return 1');
    const again = await rows();
    if (again !== wide) throw new Error(`in a wider window the rows of the long line were ${wide} long and are now ${again}`);
    for (const each of all) await verify(each, { rebuilt: true });
  });

  await check('after a crash of the page every line of a long session and of a plain terminal is there, also what came just before and while it was gone', async () => {
    const long = [all[0], all[2]];
    for (const one of long) { await print(one, 5000, 1); await verify(one); }
    await sleep(2000); // main is told of it
    for (const one of long) await print(one, 300, 8);
    await sleep(400);
    await STEPS.crash(all[0]);
    for (const each of all) await verify(each, { rebuilt: true });
    const [first] = long;
    if (first.first !== 1) throw new Error(`the first line is ${first.first}`);
  });

  await check(`nothing is lost in ${count} steps in the order of seed ${seed}`, async () => {
    const done = [], faults = [];
    try {
      for (let i = 0; i < count; i++) {
        const one = pick(all);
        const kind = pick(bag);
        const large = random() < option('large', 0.12);
        const prints = !one.aside && !CLEARS.includes(kind) && kind !== 'other' && (kind === 'print' || random() < 0.5);
        done.push(`${i + 1} ${kind} ${one.name}${prints ? ` while it prints${large ? ' a lot' : ''}` : ''}`);
        if (process.env.SMOKE_TELL) console.log(`  ${done.at(-1)}`);
        if (!await one.page.eval(`openSessions.has(${JSON.stringify(one.id)})`)) await show(one);
        if (prints) await print(one, large ? between(3000, 6000) : between(20, 400), large ? 1 : between(0, 12));
        if (prints && kind !== 'print') await sleep(between(0, 200));
        if (await STEPS[kind](one) === false) { done[done.length - 1] += ' (not possible)'; }
        for (const other of all) {
          // The console of Windows 10 draws the other screen over the normal one: there is nothing to compare until it is back.
          // Then it is looked at as after what happened meanwhile.
          other.rebuilt ||= REBUILDS.includes(kind);
          if (other.aside && process.platform === 'win32') continue;
          const { rebuilt } = other;
          other.rebuilt = false;
          await verify(other, { cleared: other === one && CLEARS.includes(kind), rebuilt }).catch((err) => {
            if (!process.argv.includes('--go-on')) throw err;
            faults.push(done.at(-1));
            console.log(`  fault ${faults.length}, after ${done.at(-1)}: ${err.message.slice(0, 500)}`);
            Object.assign(other, { from: other.to + 1, first: null, before: '', seen: other.to });
          });
        }
      }
      if (faults.length) throw new Error(`${faults.length} faults, after: ${faults.join('; ')}`);
    } catch (err) { throw new Error(`${err.message}. The last steps: ${done.slice(-6).join('; ')}`); }
  });
}

module.exports = { projects: { harbor: 'harbor' }, fill, runChecks, totalMs: 300000 };
