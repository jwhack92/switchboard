'use strict';

// Starts the app and closes it many times with sessions running, and counts how it
// ended: npm run smoke -- --quits 100. Not part of --all. Every round prints one line.
// With --boxes the sessions wait for an answer, and the small window for answers was used.

const fs = require('fs');
const path = require('path');
const { App, waitFor, sleep } = require('./app');
const { openOlder, says } = require('./checks');
const { encodeProjectPath } = require('../../encode-project-path');
const { makeTranscript } = require('./transcripts');

const SESSIONS = Array.from({ length: 9 }, (_, i) => ({ id: `e${i + 1}111111-1111-4111-8111-111111111111`, title: `Coil rope number ${i + 1}` }));
/** How many run at the quit, whether one of them prints all the time, and how many ignore that they shall end. */
const KINDS = [[9, false], [3, true], [0, false], [9, true], [9, false, 2]];
const KEY = 'Ctrl+Alt+K';

function fill(run) {
  const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(run.harbor));
  fs.mkdirSync(path.join(run.home, '.claude', 'sessions'), { recursive: true });
  fs.mkdirSync(dir, { recursive: true });
  for (const { id, title } of SESSIONS) fs.writeFileSync(path.join(dir, `${id}.jsonl`), makeTranscript({ sessionId: id, cwd: run.harbor, title, startMs: Date.now() - 3600000 }));
}

async function runChecks(run, out, results) {
  const { quits, boxes } = run.endurance;
  const dir = path.join(run.home, 'outside');
  if (boxes) fs.mkdirSync(dir);
  const shownTimes = () => { try { return fs.readFileSync(path.join(dir, 'log'), 'utf8').split('"box-shown"').length - 1; } catch { return 0; } };
  const act = (name, text = '') => { fs.writeFileSync(path.join(dir, `${name}.part`), text); fs.renameSync(path.join(dir, `${name}.part`), path.join(dir, name)); };
  const bad = [];
  let slowest = 0;
  let counted = 0;
  for (let round = 1; round <= quits; round += 1) {
    const [count, prints, deaf = 0] = KINDS[round % KINDS.length];
    const logFile = path.join(out, `quit-${String(round).padStart(3, '0')}.log`);
    const app = run.app = new App({
      env: boxes ? { ...run.env, SMOKE_OUTSIDE: dir } : run.env, userData: run.userData, logFile, extraArgs: boxes ? ['-r', path.join(__dirname, 'outside-recorder.js')] : [],
    });
    const [page] = await app.windows(1);
    await page.eval(`window.api.mergeSetting('global', { askBeforeQuit: false, restoreOnStartup: 'off'${boxes ? `, answerKey: '${KEY}'` : ''} })`);
    if (count) await openOlder(page);
    for (const [i, { id, title }] of SESSIONS.slice(0, count).entries()) {
      await page.click(`.session-item[data-session-id="${id}"] .session-summary`, title);
      await says(page, id, 'stand-in ready', 20000);
      if (i < deaf) await page.typeLine('stay');
      if (boxes) await page.typeLine('permit twice');
    }
    if (prints && !boxes) await page.typeLine('run');
    if (boxes) {
      const before = shownTimes();
      await sleep(900); // sooner the key is taken for one held down
      act('away');
      await sleep(200);
      act('key', KEY);
      await waitFor('the small window', () => shownTimes() > before);
    }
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
    console.log(`quit ${round}: ${count} sessions${prints ? ', one prints' : ''}${deaf ? `, ${deaf} stay` : ''}, ${ms} ms, ${isGood ? 'good' : `code ${app.exit.code === null ? app.exit.signal : `0x${(app.exit.code >>> 0).toString(16)}`}, ${logFile}`}`);
  }
  results.push({ name: 'quits', outcome: bad.length ? 'FAIL' : 'PASS' });
  console.log(`${bad.length ? 'FAIL' : 'PASS'} ${counted} quits, ${bad.length} of them bad${bad.length ? ` (${bad.join()})` : ''}, the slowest took ${slowest} ms`);
}

module.exports = { projects: { harbor: 'harbor' }, fill, runChecks, totalMs: 0, SESSIONS };
