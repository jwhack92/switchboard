'use strict';

// A set of its own with `--all`, or alone: npm run smoke -- --page-crash
//
// The page of a window hangs, a session ends meanwhile, and the page crashes. What only the page
// knew is there again: where one had scrolled to, and that the text above was cleared. The session
// that ended is there with its last words, and all that is said about it stands in one line.

const path = require('path');
const fs = require('fs');
const { App, waitFor, sleep } = require('./app');
const { openOlder, programOf, clearScrollback, createChecks } = require('./checks');
const { encodeProjectPath } = require('../../encode-project-path');
const { makeTranscript } = require('./transcripts');

const ENDS = { id: 'f3333333-3333-4333-8333-333333333333', title: 'Load the last boat' };
const READ = { id: 'f4444444-4444-4444-8444-444444444444', title: 'Read the tide table' };
const CLEARED = { id: 'f5555555-5555-4555-8555-555555555555', title: 'Sweep the quay' };
const ALL = [READ, CLEARED, ENDS];
const q = JSON.stringify;

function fill(run) {
  const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(run.harbor));
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.join(run.home, '.claude', 'sessions'), { recursive: true });
  for (const { id, title } of ALL) fs.writeFileSync(path.join(dir, `${id}.jsonl`), makeTranscript({ sessionId: id, cwd: run.harbor, title, startMs: Date.now() - 3600000 }));
}

async function runChecks(run, out, results) {
  let app = null, page = null, main = null;
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });
  const ready = (where) => where.waitFor('the page', 'document.readyState === "complete" && typeof projectsLoadedOnce !== "undefined" && projectsLoadedOnce && window._getMyWindowId() != null', 20000);
  const show = ({ id }) => page.eval(`openSessionHere(sessionMap.get(${q(id)})).then(() => 1)`);
  const type = ({ id }, text) => page.eval(`window.api.sendInput(${q(id)}, ${q(`${text}\r`)})`);
  const at = ({ id }) => page.eval(`(() => { const e = openSessions.get(${q(id)}); if (!e || e.history) return null; const { baseY, viewportY, length } = e.terminal.buffer.normal; return { baseY, viewportY, length, rows: e.terminal.rows }; })()`);
  const text = ({ id }) => `(() => { const b = openSessions.get(${q(id)})?.terminal.buffer.normal; return Array.from({ length: b?.length || 0 }, (_, y) => b.getLine(y).translateToString(true)).join('\\n'); })()`;
  const note = `document.querySelector('#status-bar-note .status-note-text')?.textContent || ''`;

  await check('a page that hangs while a session ends, and crashes: that is said once in one line, and nobody has lost a place or a word', async () => {
    app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'page-crash.log'), inspect: true });
    main = await app.main();
    await main.value(`Object.assign(globalThis, process.getBuiltinModule('module').createRequire(process.execPath)('electron')); 1`);
    [page] = await app.windows(1);
    await ready(page);
    await openOlder(page);
    for (const one of ALL) {
      await show(one);
      await programOf(run, one.id);
      await type(one, 'lines 400 0');
      await page.waitFor(`the lines of "${one.title}"`, `${text(one)}.includes('#400:')`);
    }
    await type(ENDS, 'leave');
    await sleep(3000); // main is told of all of it, and then nothing is printed any more
    await page.eval(`openSessions.get(${q(READ.id)}).terminal.scrollLines(-150); 1`);
    const place = await at(READ);
    await sleep(5000);
    await page.eval(`(${clearScrollback})(${q(CLEARED.id)})`);
    if ((await at(CLEARED)).baseY !== 0) throw new Error('the text above the screen was not cleared');
    await sleep(100);

    const leave = path.join(run.runDir, '..', 'leave'); // the stand-in waits for it, and takes it away
    await page.eval('window.oldPage = true; setTimeout(() => { for (;;); }); 1');
    fs.writeFileSync(leave, '');
    await waitFor('the session to end', () => !fs.existsSync(leave), 10000);
    await sleep(700);
    const hung = page;
    main.value('BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer(); 1').catch(() => {});
    await waitFor('the hung page to end', () => hung.closed || hung.ws.readyState !== 1, 3000).catch(() => {});
    hung.ws.terminate();
    app.pages.length = 0;
    await sleep(1000);
    [page] = await app.windows(1);
    await page.waitFor('the new page', '!window.oldPage', 15000);
    await ready(page);
    await page.waitFor('a line about it', note, 15000);
    const said = await page.eval(note);
    if (said !== `This window crashed. Ended meanwhile: ${ENDS.title}`) throw new Error(`the line says: ${said}`);
    await page.waitFor('the last words of the session that ended', `${text(ENDS)}.includes('the boats have left') && ${text(ENDS)}.includes('#1:') && ${text(ENDS)}.includes('ended while this window was down (code 4)')`);
    if (await page.eval(`activeSessionId !== ${q(ENDS.id)} || document.querySelectorAll('dialog[open]').length > 0`)) throw new Error('another session is on screen, or something is asked');
    await picture();
    for (const one of [READ, CLEARED]) await waitFor(`"${one.title}"`, () => at(one), 10000);
    const now = await at(READ);
    if (now.baseY !== place.baseY || now.viewportY !== place.viewportY) throw new Error(`one was at line ${place.viewportY} of ${place.baseY}, and is at ${now.viewportY} of ${now.baseY}`);
    if ((await at(CLEARED)).baseY > 0) throw new Error('what was cleared is there again');
    await page.click('#status-bar-note button', 'Dismiss');
    const more = await page.eval(note);
    if (more) throw new Error(`more is said: ${more}`);
  });
}

module.exports = { projects: { harbor: 'harbor' }, fill, runChecks, totalMs: 120000 };
