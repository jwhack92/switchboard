#!/usr/bin/env node
'use strict';

// How long the main thread of the REAL app stands still while the app starts other programs,
// each start slowed down inside the call as a virus scanner does it on Windows.
//
//   node scripts/bench/slow-starts.js [--app <dir>]... [--ms 700]
//   on Linux without a screen: xvfb-run -a node scripts/bench/slow-starts.js
//
// --app: a checkout with its own node_modules and `npm run bundle:codemirror`; more than one to compare.
// --ms 0: nothing is slowed down. For Windows, where the starts are slow by themselves.
//
// Each app starts twice. The first start makes the database; the second is measured: it opens a
// session again, which can go on without the app (so its holder is started), and the tidy-up of
// the token store is due. Then a drive is asked about, twice with a quiet time between.
// Temporary folders, invented transcripts and a stand-in for claude, as in run.js. It has no limits
// and says nothing about right or wrong.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { App, waitFor, sleep } = require('../smoke/app');
const { smokeEnv } = require('../smoke/folders');
const { makeRunFolder, cleanUp, heldBy } = require('../smoke/run-folder');
const { writeStandin, pathDirs, proveStandin } = require('../smoke/standin');
const { DEFAULTS } = require('./options');
const { writeData } = require('./data');
const { pageProbeText } = require('./page-probe');

const PROBE = path.join(__dirname, 'slow-starts-probe.js');

function readOptions(argv) {
  const options = { apps: [], ms: 700 };
  for (let i = 0; i < argv.length; i += 2) {
    if (argv[i] === '--app' && argv[i + 1]) options.apps.push(path.resolve(argv[i + 1]));
    else if (argv[i] === '--ms' && /^\d+$/.test(argv[i + 1])) options.ms = Number(argv[i + 1]);
    else throw new Error(`unknown option ${argv[i]}`);
  }
  if (!options.apps.length) options.apps.push(path.join(__dirname, '..', '..'));
  return options;
}

/** An expression in the main process, where main.js can load its files. */
async function inMain(main, expression) {
  const { result, exceptionDetails: thrown } = await main.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, 60000);
  if (thrown) throw new Error(thrown.exception?.description || thrown.text);
  return result.value;
}

async function close(app, page) {
  await app.closeWindow(page);
  await waitFor('the app to end', () => app.exit, 30000);
}

async function measure(run, dir, at, ms) {
  const env = { ...run.env, SWITCHBOARD_DATA_DIR: at.data };
  const base = { userData: at.userData, appDir: dir, logFile: path.join(run.root, 'app.log'), inspect: true };
  const logged = () => fs.readFileSync(path.join(run.root, 'app.log'), 'utf8');
  let app = run.app = new App({ ...base, env });
  let [page] = await app.windows(1);
  await page.waitFor('the sessions', `cachedAllProjects.reduce((n, p) => n + p.sessions.length, 0) >= ${run.sessions.length}`, 60000);
  await page.eval(`window.api.getSetting('global').then((all) => window.api.setSetting('global', { ...all, restoreOnStartup: 'auto', keepSessionsRunning: false, askBeforeQuit: false }))`);
  await page.value(pageProbeText);
  await page.value('__bench.openOlder()');
  const { id } = run.sessions[0];
  await page.click(`.session-item[data-session-id="${id}"] ${await page.value('__bench.rowPart()')}`);
  await page.waitFor('the session', `__bench.showsText(${JSON.stringify(id)})`, 20000);
  await waitFor('the token store to have read everything, before which it is not tidied', () => /backfill done/.test(logged()), 40000);
  await page.eval(`window.api.getSetting('global').then((all) => window.api.setSetting('global', { ...all, keepSessionsRunning: true }))`);
  await sleep(1000); // its indexes come after that, without a word in the log. Without them it is not tidied either
  await close(app, page);
  // As a month later. By Electron, for which better-sqlite3 was built.
  execFileSync(require(require.resolve('electron', { paths: [dir] })), ['-e', `const db = new (require('better-sqlite3'))(${JSON.stringify(path.join(at.data, 'token-usage.db'))});
    if (db.prepare("SELECT value FROM meta WHERE key = 'indexes_built'").pluck().get() !== '1') throw new Error('the first start ended before the indexes of the token store were there');
    db.exec("DELETE FROM meta WHERE key = 'last_tidy'")`],
    { cwd: dir, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });

  app = run.app = new App({ ...base, env: { ...env, SLOW_START_MS: String(ms) }, extraArgs: ['--require', PROBE] });
  [page] = await app.windows(1);
  const main = await app.main();
  await page.value(pageProbeText);
  await page.waitFor('the session', `__bench.showsText(${JSON.stringify(id)})`, 30000);
  if (!/\[terminals\] started/.test(logged())) throw new Error('the holder was not started');
  const start = await inMain(main, 'slowStarts.taken()');
  await waitFor('the tidy-up of the token store', () => /\[token-usage\] tidied/.test(logged()), 40000);
  const tidy = await inMain(main, 'slowStarts.taken()');
  // As the app does on Windows, where alone it asks. The quiet minute is one second here.
  const drive = await inMain(main, `(async () => {
    const look = process.mainModule.require('./drive-look').createDriveLook({ quietMs: 1000 });
    const root = process.platform === 'win32' ? process.env.SystemDrive + '\\\\' : '/';
    await look.behind(root);
    await new Promise((resolve) => setTimeout(resolve, 2500));
    slowStarts.taken();
    const from = performance.now();
    await look.behind(root);
    const answered = performance.now() - from;
    await new Promise((resolve) => setTimeout(resolve, 100));
    look.end();
    return { ...slowStarts.taken(), answered };
  })()`);
  main.ws.terminate();
  await close(app, page);
  return { start, tidy, drive };
}

const say = ({ holds, starts }) => `longest ${Math.round(Math.max(0, ...holds.map((hold) => hold.ms)))} ms; `
  + `programs started on the main thread: ${starts.map((one) => `${one.what} ${Math.round(one.ms)} ms`).join(', ') || 'none'}`;

async function main() {
  const { apps, ms } = readOptions(process.argv.slice(2));
  const run = makeRunFolder('switchboard-slow-', (at) => ({
    home: at('home'), data: at('data'), userData: at('user-data'), bin: at('home', 'bench-bin'), runDir: at('programs'), work: at('work'),
  }));
  process.once('SIGINT', () => cleanUp(run).then(() => process.exit(2)));
  try {
    run.word = 'start';
    run.env = { ...smokeEnv(process.env, { ...run, pathDirs: pathDirs(process.env.PATH, run.bin) }), BENCH_TRANSCRIPTS: '40' };
    writeStandin(run);
    proveStandin(run);
    run.sessions = writeData({ ...DEFAULTS, transcripts: 40, projects: 4, big: 0, subagents: 0, memories: 0, sessions: 2 }, run, Date.now()).transcripts;
    for (const [i, dir] of apps.entries()) {
      const at = { data: path.join(run.data, String(i)), userData: path.join(run.userData, String(i)) };
      for (const folder of Object.values(at)) fs.mkdirSync(folder);
      fs.rmSync(path.join(run.root, 'app.log'), { force: true });
      const { start, tidy, drive } = await measure(run, dir, at, ms).finally(async () => {
        await run.app?.kill().catch(() => {}); // it can be running still when something failed
        const holder = heldBy(at);
        if (holder) try { process.kill(holder); } catch { /* it has just ended */ }
      });
      console.log(`${dir}, each start of a program ${ms} ms slower`);
      console.log(`  start of the app until a session shows its text, with the holder: ${say(start)}`);
      console.log(`  after that, with the tidy-up: ${say(tidy)}`);
      console.log(`  a drive after a quiet time: ${say(drive)}; answered after ${Math.round(drive.answered)} ms`);
    }
  } catch (err) {
    try { console.log(fs.readFileSync(path.join(run.root, 'app.log'), 'utf8').split('\n').slice(-25).join('\n')); } catch {}
    throw err;
  } finally { await cleanUp(run); }
}

main().then(() => process.exit(0), (err) => { console.log(`FAIL ${err.stack}`); process.exit(2); });
