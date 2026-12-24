'use strict';

// `npm run smoke -- --start-and-return [--say] [--windows 1] [--front <how>]`: the first minute after a start,
// with twelve sessions in three windows that went on, finished, failed, ended or asked while the app was
// away: after a quit, after the computer slept, and after the app was killed. Part of `--all`.
//
//   --say       writes down what each window says one second and five after it is there, for somebody to read
//   --minute    and after sixty
//   --windows   in so many windows (3)
//   --front     what the session on screen in the first window did: rest, ask, end, fail, error, work (rest)

const fs = require('fs');
const path = require('path');
const { encodeProjectPath } = require('../../encode-project-path');
const { App, waitFor, sleep } = require('./app');
const { row, openOlder, says, hasKeyboard, newWindow, isAlive, running, createChecks } = require('./checks');
const { makeTranscript } = require('./transcripts');

const REPOS = ['harbor', 'lighthouse', 'pier'];
const HOWS = ['rest', 'ask', 'end', 'fail', 'error', 'work'];
const TITLES = ['Paint the gate', 'Mend the lamp', 'Count the boats', 'Move the buoy', 'Write the tide table', 'Oil the crane', 'Check the ropes', 'Light the pier', 'Sort the crates', 'Clean the slip', 'Name the boats', 'Watch the fog'];
const ALL = TITLES.map((title, i) => ({ id: `7a${String(i).padStart(2, '0')}1111-1111-4111-8111-111111111111`, title, project: REPOS[i % 3], how: HOWS[i % 6] }));
const js = JSON.stringify;

function fill(run) {
  fs.mkdirSync(path.join(run.home, '.claude', 'sessions'), { recursive: true });
  for (const one of ALL) {
    const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(run[one.project]));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${one.id}.jsonl`), makeTranscript({ sessionId: one.id, cwd: run[one.project], title: one.title, startMs: Date.now() - 5 * 3600000 }));
  }
}

/** What a window says now, in the words of the screen. */
const SAYS = `(() => {
  const text = (selector) => [...document.querySelectorAll(selector)].filter((el) => el.offsetParent).map((el) => el.textContent.replace(/\\s+/g, ' ').trim()).filter(Boolean);
  const active = window._openSessions.get(activeSessionId);
  const buffer = active?.terminal.buffer.active;
  const lines = buffer ? Array.from({ length: buffer.length }, (_, i) => buffer.getLine(i).translateToString(true)).filter(Boolean).slice(-3) : [];
  return {
    rows: [...document.querySelectorAll('.session-item')].map((el) => [el.querySelector('.session-summary').textContent.slice(0, 22), stateForId(el.dataset.sessionId).state || '-',
      stateForId(el.dataset.sessionId).word, el.offsetParent ? '' : 'hidden', el.classList.contains('active') ? 'ACTIVE' : '', isOwnedElsewhere(el.dataset.sessionId) ? 'other window' : ''].filter(Boolean).join(' | ')),
    note: document.getElementById('status-bar-note')?.textContent, notes: statusNotes.map((n) => n.text),
    waiting: text('#waiting-count-btn')[0] || '', title: document.title, screen: lines, bars: text('.restore-bar, .app-dialog, .main-fault-notice'),
    header: text('#terminal-header')[0] || '', placeholder: text('#placeholder')[0] || '',
    keyboard: document.activeElement.className || document.activeElement.tagName,
  };
})()`;

async function runChecks(run, out, results) {
  const arg = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null);
  const count = Number(arg('--windows') || 3);
  const how = arg('--front') || 'rest';
  const file = path.join(run.root, 'away');
  let app = null, page = null;
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });
  const shares = Array.from({ length: count }, (_, w) => ALL.filter((_one, i) => Math.floor(i / 4) % count === w));
  // The one that was opened last is on screen. The other windows have one that asks and one that ends there.
  [how, 'ask', 'end'].slice(0, count).forEach((one, w) => shares[w].sort((a, b) => (a.how === one) - (b.how === one)));
  const fronts = shares.map((share) => share.at(-1));
  const inMain = async (expression) => {
    const main = await app.main();
    try { return await main.eval(expression.replace('electron.', `process.mainModule.require('electron').`)); } finally { main.ws.terminate(); }
  };
  const windowOf = (one) => one.eval('window._getMyWindowId()');
  const stateOf = (session, where = page) => where.eval(`(({ state, word }) => word || state)(stateForId(${js(session.id)}))`);
  const lines = async () => (await Promise.all(app.pages.map((one) => one.eval('statusNotes.map((n) => n.text)')))).flat();
  const news = () => page.eval('window.api.awayList()');
  const titled = (id) => ALL.find((one) => one.id === id)?.title;
  /** By the window that shows it: main takes no input from another. */
  const tell = async (one, line) => {
    for (const where of app.pages) if (await where.eval(`window._openSessions.has(${js(one.id)})`)) await where.eval(`window.api.sendInput(${js(one.id)}, ${js(`${line}\r`)})`);
  };

  /** page is then the first window of before, whatever the order in which the debugging port lists them. */
  async function start() {
    const began = Date.now();
    app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log'), inspect: true });
    await app.windows(count, { pointer: false }); // nobody has touched anything
    console.log(`     ${count} window(s) after ${Date.now() - began} ms`);
    page = await waitFor('the session of the first window', async () => {
      for (const one of app.pages) if (await one.eval(`activeSessionId === ${js(fronts[0].id)} && window._openSessions.has(activeSessionId)`)) return one;
      return null;
    }, 15000);
    console.log(`     its session is on screen after ${Date.now() - began} ms`);
    return began;
  }

  async function say(there) {
    if (!process.argv.includes('--say')) return;
    for (const at of [1000, 5000, ...(process.argv.includes('--minute') ? [60000] : [])]) {
      await sleep(Math.max(0, there + at - Date.now()));
      for (const one of app.pages) {
        const id = await windowOf(one);
        console.log(`-- window ${id} after ${at / 1000} s ${JSON.stringify(await one.eval(SAYS), null, 1).replace(/\n\s+/g, '\n   ')}`);
        await one.screenshot(path.join(out, `return-${id}-${at / 1000}.png`));
      }
    }
  }

  /** One line, in one window, and nothing that only the start has marked as seen. */
  async function saidOnce(text) {
    const first = await waitFor('the line in the status bar', async () => (await lines()).find((line) => /finished|wait|failed/.test(line)));
    await sleep(1500); // what is on screen is looked at a second after the window got the keyboard
    const all = await lines();
    if (first !== text || all.length !== 1) throw new Error(`the status bars say ${js(all)}, not only "${text}"`);
  }

  await check('twelve sessions run, and each has something to do', async () => {
    app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log'), inspect: true });
    [page] = await app.windows(1);
    await page.eval('window.api.mergeSetting("global", { keepSessionsRunning: true })');
    for (let w = 1; w < count; w++) { await newWindow(page); await app.windows(w + 1); }
    for (const [w, one] of app.pages.entries()) {
      await openOlder(one);
      for (const session of shares[w]) {
        await one.click(`${row(session)} .session-summary`, session.title);
        await says(one, session.id, 'stand-in ready', 25000);
        await hasKeyboard(one, session.id);
        await one.eval(`window.api.sendInput(${js(session.id)}, ${js(session.how === 'work' ? 'work\r' : `away ${session.how}\r`)})`);
        await says(one, session.id, 'heard:');
      }
    }
    await inMain(`electron.BrowserWindow.fromId(${await windowOf(page)}).focus()`); // the one the user is in when the app closes
    await sleep(1200);
  });
  if (results.at(-1).outcome !== 'PASS') return;

  await check('after a quit the first look says all that happened, once, and when', async () => {
    const pids = Object.fromEntries(running(run).map((p) => [p.sessionId, p.pid]));
    const main = await app.main();
    await main.send('Runtime.evaluate', { expression: `process.mainModule.require('electron').app.quit()` });
    main.ws.terminate(); // the app does not end while a debugger is connected
    const button = `[...document.querySelectorAll('dialog.quit-question button')].find((el) => el.textContent === 'Close, sessions go on')`;
    const asked = await waitFor('the question', async () => { for (const one of app.pages) if (await one.eval(`!!${button}`)) return one; return null; });
    await sleep(450); // a click sooner than this is taken for a slip
    await asked.eval(`${button}.click()`);
    await waitFor('the app to end', () => app.exit, 15000);
    app.pages = [];
    fs.writeFileSync(file, '');
    await waitFor('those that end to end', () => ALL.filter((one) => ['end', 'fail'].includes(one.how)).every((one) => !isAlive(pids[one.id])), 15000);
    await sleep(3000);
    const began = await start();
    await say(Date.now());
    await saidOnce('4 sessions finished, 2 wait, 4 failed');
    for (const session of ALL) {
      const state = await stateOf(session);
      const right = { ask: 'attention', fail: 'exited 4', error: 'turn failed', work: 'running' }[session.how];
      if (right && state !== right) throw new Error(`"${session.title}" is said to be "${state}", not "${right}"`);
    }
    // One that ended well stands in the list of its window until somebody has looked: not among the older ones.
    for (const session of ALL.filter((one) => one.how === 'end' && !fronts.includes(one))) {
      const isThere = await Promise.all(app.pages.map((one) => one.eval(`!!document.querySelector(${js(`${row(session)}.response-ready`)})?.offsetParent`)));
      if (isThere.filter(Boolean).length !== 1) throw new Error(`"${session.title}" is marked in ${isThere.filter(Boolean).length} windows`);
    }
    const told = await news();
    for (const { sessionId, state, at } of told) if (state !== 'works' && at > began) throw new Error(`"${titled(sessionId)}" (${state}) is said to be of ${at - began} ms after the start`);
    const left = ALL.filter((one) => one.how !== 'work' && !told.some((n) => n.sessionId === one.id));
    if (left.length) throw new Error(`nobody has looked, and it is no news any more: ${left.map((one) => one.title)}`);
    await picture();
  });

  await check('the keyboard is in the window and the session of before: no click before the first message', async () => {
    const front = await inMain('electron.BrowserWindow.getFocusedWindow()?.id ?? null');
    const mine = await windowOf(page);
    if (front !== mine) throw new Error(`the keyboard is in window ${front}, not in ${mine}`);
    if (how === 'end' || how === 'fail') return; // nothing runs there
    await hasKeyboard(page, fronts[0].id);
    await page.typeLine('on we go');
    await says(page, fronts[0].id, 'heard: on we go');
    if ((await news()).some((one) => one.sessionId === fronts[0].id)) throw new Error('it was typed into, and is still news');
  });

  const others = ALL.filter((one) => ['rest', 'error'].includes(one.how) && !fronts.includes(one));
  await check('after the computer slept, what the sessions did is said once', async () => {
    fs.rmSync(file);
    await page.eval(`window.api.awayMark(${js(ALL.map((one) => one.id))}, Date.now())`);
    for (const one of others) await tell(one, 'away rest');
    for (const one of others) await waitFor(`"${one.title}" to work`, async () => await stateOf(one) === 'running');
    await sleep(500);
    if (process.platform === 'win32') { // nothing there makes a whole program stand still: its main process does
      const still = inMain('Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3200)');
      await sleep(200);
      fs.writeFileSync(file, '');
      await still;
    } else {
      process.kill(-app.child.pid, 'SIGSTOP');
      try {
        fs.writeFileSync(file, '');
        await sleep(3000);
      } finally { process.kill(-app.child.pid, 'SIGCONT'); }
    }
    // On a slow computer an end can come after the user: the line counts those that it knows of then.
    for (const one of others) await waitFor(`"${one.title}" to have finished`, async () => await stateOf(one) !== 'running');
    for (const one of app.pages) await one.eval(`(() => { const now = Date.now; Date.now = () => now() + 11 * 60 * 1000; window.dispatchEvent(new Event('focus')); Date.now = now; })()`);
    await sleep(500);
    await page.eval(`(() => { const now = Date.now; Date.now = () => now() + 30 * 60 * 1000; window.dispatchEvent(new Event('focus')); Date.now = now; })()`);
    await say(Date.now());
    await saidOnce(`${others.length} sessions finished`);
    await picture();
  });

  if (how === 'end' || how === 'fail') return; // its text is gone with the app, and the first window shows none
  await check('after the app was killed, what nobody has looked at is marked still', async () => {
    await sleep(1200); // a crash loses what is not written yet
    await app.kill();
    app.pages = [];
    await start();
    await page.eval(`window.api.getMainFaults().then((list) => Promise.all(list.filter((f) => f.kind === 'last-run').map((f) => window.api.clearMainFault(f.id))))`);
    await say(Date.now());
    await sleep(1500);
    const told = await news();
    for (const one of others) if (told.find((n) => n.sessionId === one.id)?.state !== 'done') throw new Error(`"${one.title}" is no news any more`);
    if ((await inMain('electron.BrowserWindow.getFocusedWindow()?.id ?? null')) !== await windowOf(page)) throw new Error('the keyboard is in another window');
    await hasKeyboard(page, fronts[0].id);
  });
}

module.exports = { projects: { harbor: 'harbor', lighthouse: 'lighthouse', pier: 'pier' }, fill, runChecks, totalMs: 240000 };
