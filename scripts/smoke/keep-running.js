'use strict';

// The set of checks for "Keep sessions running when Switchboard closes", with
// `--all` or alone with `--keep`: the app is closed and killed under sessions that
// go on, and the next start has them again, as if it had never been away.

const fs = require('fs');
const path = require('path');
const { App, waitFor, sleep } = require('./app');
const { row, shown, newWindow, openOlder, screenOf, isAlive, running, programOf, says, hasKeyboard, talk, createChecks } = require('./checks');
const { heldBy } = require('./run-folder');
const { encodeProjectPath } = require('../../encode-project-path');
const { SESSIONS, makeTranscript, writeTranscripts } = require('./transcripts');
const { checkLinkAgain } = require('./link-again');

const { short: asks, long: works, diagrams: ends, agents: calm } = SESSIONS;
const dusk = { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', project: 'lighthouse', title: 'Light the third lamp' }; // alone in the third window
const has = (id) => `window._openSessions.has(${JSON.stringify(id)})`;
const count = (text, part) => text.split(part).length - 1;

function fill(run) {
  fs.mkdirSync(path.join(run.home, '.claude', 'sessions'), { recursive: true }); // the stand-in keeps its status there
  writeTranscripts(run.home, run, Date.now());
  fs.writeFileSync(path.join(run.home, '.claude', 'projects', encodeProjectPath(run.lighthouse), `${dusk.id}.jsonl`),
    makeTranscript({ sessionId: dusk.id, cwd: run.lighthouse, title: dusk.title, startMs: Date.now() - 6 * 3600 * 1000 }));
}

async function runChecks(run, out, results) {
  let app = null;
  let page = null;
  let second = null;
  let third = null;
  let terminal = null; // the id of the plain terminal
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });

  /** The window that shows this session. */
  const having = async (id) => { for (const one of app.pages) if (await one.eval(has(id))) return one; return null; };
  const start = async (windows) => {
    if (run.over) throw new Error('the run is over');
    app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'keep.log'), inspect: true });
    await app.windows(windows, { pointer: false }); // over a session it says that somebody has seen what stands there
    for (const one of app.pages) await openOlder(one);
    // By what they show: the debugging port lists them in any order.
    if (windows === 1) { [page] = app.pages; return; }
    page = await waitFor('the first window', () => having(asks.id), 15000);
    second = await waitFor('the second window', () => having(calm.id), 15000);
    third = await waitFor('the third window', () => having(dusk.id), 15000);
    if (new Set([page, second, third]).size !== 3) throw new Error('sessions of two windows are in one');
  };
  const open = async (where, session, ms) => {
    await where.click(`${row(session)} .session-summary`, `the row of "${session.title}"`);
    await says(where, session.id, 'stand-in ready', ms);
    await hasKeyboard(where, session.id);
  };
  /** Ends the app as "Quit" does, and answers its question by the button with these words. */
  const quit = async (words) => {
    await sleep(700); // the record of the open sessions is written 0.5 s after a change
    await app.quit();
    const button = `[...document.querySelectorAll('dialog.quit-question button')].find((el) => el.textContent === ${JSON.stringify(words)})`;
    const asked = await waitFor('the question', async () => {
      for (const one of app.pages) if (await one.eval(`!!${button}`)) return one;
      return null;
    });
    await picture(asked);
    await sleep(450); // a click sooner than this is taken for a slip
    await asked.eval(`${button}.click()`);
    app.pages = [];
    await waitFor('the process of the app to end', () => app.exit, 15000);
    if (app.exit.code !== 0) throw new Error(`the app ended with code ${app.exit.code}, signal ${app.exit.signal}`);
  };
  /** After a kill the app says that it was not closed. That is right, and no fault of this run. */
  const forgetTheKill = () => page.eval(`window.api.getMainFaults().then((list) => Promise.all(list.filter((f) => f.kind === 'last-run').map((f) => window.api.clearMainFault(f.id))))`);
  const file = (name) => path.join(run.root, name);
  const pidsOf = () => Object.fromEntries(running(run).map((p) => [p.sessionId, p.pid]));

  /** Where the sessions look for the app's file view: { port: the process that is there }. */
  const servers = () => {
    const dir = path.join(run.home, '.claude', 'ide');
    return Object.fromEntries(fs.readdirSync(dir).map((name) => [name.split('.')[0], JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')).pid]));
  };

  /** Everything that has to be as it was. before: the programs of then; said: what each printed once, some of it while the app was away. */
  async function allIsThere(before, said) {
    for (const [where, ids] of [[page, [asks.id, works.id, terminal]], [second, [calm.id]], [third, [dusk.id]]]) {
      for (const id of ids) await where.waitFor(`${id.slice(0, 8)} in its window`, has(id), 15000);
    }
    // And in no other one: each window has its own, and nothing else.
    const running = [asks.id, works.id, terminal, calm.id, dusk.id];
    for (const [where, ids] of [[page, [asks.id, works.id, terminal]], [second, [calm.id]], [third, [dusk.id]]]) {
      const there = await where.eval(`${JSON.stringify(running)}.filter((id) => window._openSessions.has(id))`);
      if (there.join() !== ids.join()) throw new Error(`a window has ${there.map((id) => id.slice(0, 8))}, not ${ids.map((id) => id.slice(0, 8))}`);
    }
    for (const [where, id, texts] of said(page, second, third)) {
      for (const text of texts) {
        await says(where, id, text, 15000);
        const found = count(await where.eval(screenOf(id)), text);
        if (found !== 1) throw new Error(`"${text}" is ${found} times in ${id.slice(0, 8)}`);
      }
    }
    const now = pidsOf();
    for (const id of [asks.id, works.id, calm.id, dusk.id]) if (now[id] !== before[id] || !isAlive(now[id])) throw new Error(`the program of ${id.slice(0, 8)} is another one`);
    await page.waitFor('the one that waits for an answer to say so', `stateForId(${JSON.stringify(asks.id)}).state === 'attention'`);
    await page.waitFor('the one that works to say so', `stateForId(${JSON.stringify(works.id)}).state === 'running'`);
    for (const one of app.pages) if (await one.eval('!!document.querySelector(".restore-bar")')) throw new Error('it asks whether to reopen them');
  }

  await check('with the setting on, sessions and a plain terminal run in three windows', async () => {
    await start(1);
    await page.eval('window.api.mergeSetting("global", { keepSessionsRunning: true, mcpEmulation: true })');
    const began = Date.now();
    await open(page, asks, 25000); // it waits for the copy of the program, made once: READY_MS in kept-sessions.js
    console.log(`     the first session after the setting was turned on was there after ${Date.now() - began} ms`);
    await talk(page, asks.id, 'before');
    await page.typeLine('ask');
    await open(page, works);
    await talk(page, works.id, 'tide'); // it prints a line once the file is there
    await page.typeLine('work');
    await page.eval(`launchTerminalSession({ projectPath: ${JSON.stringify(run.harbor)} })`);
    terminal = await page.waitFor('the terminal', `![${JSON.stringify(asks.id)}, ${JSON.stringify(works.id)}].includes(activeSessionId) && activeSessionId`);
    await hasKeyboard(page, terminal);
    await sleep(1000); // on Linux the app types a line of its own first, and that clears the screen
    await page.typeLine('echo boats');
    await says(page, terminal, '\nboats');
    await newWindow(page);
    second = (await app.windows(2)).find((p) => p !== page);
    await openOlder(second);
    await open(second, ends);
    await talk(second, ends.id, 'leave'); // it ends once the file is there
    await open(second, calm);
    await talk(second, calm.id, 'calm');
    await newWindow(page);
    third = (await app.windows(3)).find((p) => p !== page && p !== second);
    await openOlder(third);
    await open(third, dusk);
    await talk(third, dusk.id, 'dusk'); // it works until the file is there
    await page.waitFor('it to work', `stateForId(${JSON.stringify(dusk.id)}).state === 'running'`);
    if (!heldBy(run)) throw new Error('nothing holds them');
  });
  if (results.at(-1).outcome !== 'PASS') return;

  await check('after a quit in which they go on, all of it is there again', async () => {
    const before = pidsOf();
    const ports = Object.keys(servers());
    await quit('Close, sessions go on');
    for (const pid of Object.values(before)) if (!isAlive(pid)) throw new Error('a session ended with the app');
    if (Object.keys(servers()).length) throw new Error('the servers of the app that ended are still listed');
    fs.writeFileSync(file('tide'), '');
    fs.writeFileSync(file('leave'), '');
    fs.writeFileSync(file('dusk'), '');
    await waitFor('one to end by itself', () => !isAlive(before[ends.id]));
    await waitFor('the other to print', () => !fs.existsSync(file('tide')));
    await waitFor('the third to finish its turn', () => !fs.existsSync(file('dusk')));
    await sleep(300);
    await start(3);
    await allIsThere(before, (one, two, three) => [
      [three, dusk.id, ['heard: dusk', 'the lamps are lit']],
      [one, asks.id, ['stand-in ready', 'heard: before']], [one, works.id, ['heard: tide', 'the tide is high']], [one, terminal, ['\nboats']], [two, calm.id, ['heard: calm']],
    ]);
    const back = servers();
    // Another program can have taken a port meanwhile. Then the session goes on without its server, and the app says so.
    const taken = (fs.readFileSync(path.join(out, 'keep.log'), 'utf8').match(/goes on without the app's files and diffs: .*EADDRINUSE/g) || []).length;
    if (Object.keys(back).length + taken !== 4 || !Object.entries(back).every(([port, pid]) => ports.includes(port) && pid === app.child.pid)) throw new Error(`the servers: ${JSON.stringify(back)}, before: ${ports}, taken: ${taken}`);
    await second.waitFor('word of the one that ended', `document.querySelector(${JSON.stringify(row(ends))})?.classList.contains('response-ready') && stateForId(${JSON.stringify(ends.id)}).word === 'exited 4'`);
    await waitFor('the line that counts it, in one of the windows', async () => (await Promise.all(app.pages.map((one) => one.eval('statusNotes.some((n) => /1 failed/.test(n.text))')))).filter(Boolean).length === 1);
    await picture(second);
    // It finished while the app was away: that is news, and not a session that still works.
    const news = await third.eval('window.api.awayList()');
    console.log(`     finished without the app: ${JSON.stringify(news.map(({ sessionId, state, windowId }) => [sessionId.slice(0, 8), state, windowId]))}, its row says ${JSON.stringify(await third.eval(`stateForId(${JSON.stringify(dusk.id)})`))}`);
    if (news.find(({ sessionId }) => sessionId === dusk.id)?.state !== 'done') throw new Error('the one that finished meanwhile is not told as finished');
    await picture(third);
  });

  await check('they take what is typed, and the question that was open is answered', async () => {
    await open(second, calm);
    await talk(second, calm.id, 'and on');
    await page.click(`.session-item[data-session-id="${terminal}"] .session-summary`, 'the row of the terminal');
    await hasKeyboard(page, terminal);
    await page.typeLine('echo crates');
    await says(page, terminal, '\ncrates');
    await open(page, asks);
    await talk(page, asks.id, 'yes');
    await page.waitFor('no question any more', `stateForId(${JSON.stringify(asks.id)}).state !== 'attention'`);
    await page.typeLine('ask');
    await page.waitFor('the next one', `stateForId(${JSON.stringify(asks.id)}).state === 'attention'`);
  });

  await check('after the app was killed all of it is there again', async () => {
    await sleep(1000); // a crash loses what is not written yet
    const before = pidsOf();
    await app.kill();
    app.pages = [];
    for (const pid of Object.values(before)) if (!isAlive(pid)) throw new Error('a session ended with the app');
    await start(3);
    await forgetTheKill();
    await allIsThere(before, (one, two, three) => [
      [three, dusk.id, ['heard: dusk', 'the lamps are lit']],
      [one, asks.id, ['heard: before', 'heard: yes']], [one, works.id, ['the tide is high']], [two, calm.id, ['heard: calm', 'heard: and on']],
    ]);
    await open(second, calm);
    await talk(second, calm.id, 'still here');
  });

  await check('when the process that keeps them is killed they say so, and the next start offers to reopen them', async () => {
    const before = Object.values(pidsOf());
    await app.closeWindow(second); // its session goes on, and comes back in a window of its own
    process.kill(heldBy(run), 'SIGKILL');
    await says(page, works.id, 'The part of Switchboard that keeps sessions running has ended', 15000);
    await waitFor('their programs to end', () => !before.some(isAlive));
    await sleep(1000);
    await app.kill();
    app.pages = [];
    await start(1);
    await forgetTheKill();
    await page.waitFor('the question', `document.querySelector('.restore-bar-text')?.textContent === 'Reopen 4 sessions in 3 windows from last time?'`);
    await picture(page);
    await page.click('.restore-bar-btn--primary', 'Reopen');
    await app.windows(3);
    second = await waitFor('the second window', () => having(calm.id), 15000);
    third = await waitFor('the third window', () => having(dusk.id), 15000);
    if (new Set([page, second, third]).size !== 3) throw new Error('sessions of two windows are in one');
    await page.waitFor('both in the first window', `${has(asks.id)} && ${has(works.id)}`, 15000);
    await waitFor('their programs', () => [asks.id, works.id, calm.id, dusk.id].every((id) => pidsOf()[id]), 15000);
    await openOlder(page);
    await open(page, works);
    await page.typeLine('work');
    await page.waitFor('it to work', `stateForId(${JSON.stringify(works.id)}).state === 'running'`);
  });

  await check('after a quit that ends them nothing is left running', async () => {
    const pids = [...Object.values(pidsOf()), heldBy(run)];
    if (pids.length < 5 || !pids.every(isAlive)) throw new Error(`they did not run: ${pids.join()}`);
    await quit('Close and stop them');
    await waitFor('every program to end', () => !pids.some(isAlive), 15000);
  });

  await checkLinkAgain({ out, check, picture, start, open, quit, file, servers, pageNow: () => page, idle: calm, drafting: works, working: dusk });
}

module.exports = { projects: { harbor: 'harbor', lighthouse: 'lighthouse' }, fill, runChecks, totalMs: 360000 };
