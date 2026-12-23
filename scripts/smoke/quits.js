'use strict';

// Starts the app and closes it many times with sessions running, and counts how it
// ended: npm run smoke -- --quits 100. Not part of --all. Every round prints one line.

const fs = require('fs');
const path = require('path');
const { App, waitFor, sleep } = require('./app');
const { openOlder, says } = require('./checks');
const { encodeProjectPath } = require('../../encode-project-path');
const { makeTranscript } = require('./transcripts');

const SESSIONS = Array.from({ length: 9 }, (_, i) => ({ id: `e${i + 1}111111-1111-4111-8111-111111111111`, title: `Coil rope number ${i + 1}` }));
/** How many run at the quit, and whether one of them prints all the time. */
const KINDS = [[9, false], [3, true], [0, false], [9, true]];

function fill(run) {
  const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(run.harbor));
  fs.mkdirSync(path.join(run.home, '.claude', 'sessions'), { recursive: true });
  fs.mkdirSync(dir, { recursive: true });
  for (const { id, title } of SESSIONS) fs.writeFileSync(path.join(dir, `${id}.jsonl`), makeTranscript({ sessionId: id, cwd: run.harbor, title, startMs: Date.now() - 3600000 }));
}

async function runChecks(run, out, results) {
  const { quits } = run.endurance;
  const bad = [];
  let slowest = 0;
  let counted = 0;
  for (let round = 1; round <= quits; round += 1) {
    const [count, prints] = KINDS[round % KINDS.length];
    const logFile = path.join(out, `quit-${String(round).padStart(3, '0')}.log`);
    const app = run.app = new App({ env: run.env, userData: run.userData, logFile });
    const [page] = await app.windows(1);
    await page.eval(`window.api.mergeSetting('global', { askBeforeQuit: false, restoreOnStartup: 'off' })`);
    if (count) await openOlder(page);
    for (const { id, title } of SESSIONS.slice(0, count)) {
      await page.click(`.session-item[data-session-id="${id}"] .session-summary`, title);
      await says(page, id, 'stand-in ready', 20000);
    }
    if (prints) await page.typeLine('run');
    await sleep(100 + (round * 137) % 900); // not always at the same moment
    const from = Date.now();
    await app.closeWindow(page);
    await waitFor('the app to end', () => app.exit, 30000);
    const ms = Date.now() - from;
    slowest = Math.max(slowest, ms);
    counted += 1;
    await sleep(100); // its last words
    const isGood = app.exit.code === 0;
    if (isGood) fs.rmSync(logFile, { force: true }); else bad.push(round);
    app.takeErrors();
    console.log(`quit ${round}: ${count} sessions${prints ? ', one prints' : ''}, ${ms} ms, ${isGood ? 'good' : `code ${app.exit.code === null ? app.exit.signal : `0x${(app.exit.code >>> 0).toString(16)}`}, ${logFile}`}`);
  }
  results.push({ name: 'quits', outcome: bad.length ? 'FAIL' : 'PASS' });
  console.log(`${bad.length ? 'FAIL' : 'PASS'} ${counted} quits, ${bad.length} of them bad${bad.length ? ` (${bad.join()})` : ''}, the slowest took ${slowest} ms`);
}

module.exports = { projects: { harbor: 'harbor' }, fill, runChecks, totalMs: 0 };
