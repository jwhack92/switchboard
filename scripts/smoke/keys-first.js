'use strict';

// `npm run smoke -- --keys-first`: what stands between a key and the screen. On Windows the app's own
// processes, the one that keeps terminals and Claude Code come before the work that sessions start
// (keys-first.js), also after a window was away. And a folder that is deleted while the app watches it
// does not keep the main thread at work (folder-watch.js). Part of `--all`.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { App, waitFor, sleep } = require('./app');
const { says, createChecks, openOlder, row, running } = require('./checks');
const { heldBy } = require('./run-folder');
const { fill, SESSIONS } = require('./quits');

const ABOVE = os.constants.priority.PRIORITY_ABOVE_NORMAL;
const LOOK_MS = 2000;
const WAY = process.env.WAY || 'asis'; // asis, late, nodebug, noreload
const MOST = 0.3; // of one core. With the fault it is 0.6 to 0.95 for each folder, for as long as the app runs.

async function runChecks(run, out, results) {
  const js = JSON.stringify;
  const [one, two] = SESSIONS;
  const gone = path.join(run.root, 'gone');
  let app = null;
  let page = null;
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });
  // The connection goes at once: with it the process would not end.
  const inMain = async (expression) => {
    const main = await app.main();
    try { return await main.eval(`((require) => ${expression})((name) => process.mainModule.require(name))`); } finally { main.ws.terminate(); }
  };
  const start = async () => {
    app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'keys-first.log'), inspect: WAY !== 'nodebug' });
    [page] = await app.windows(1);
    await openOlder(page);
  };
  const quit = async () => {
    await app.closeWindow(page);
    await waitFor('the app to end', () => app.exit, 30000);
    if (app.exit.code !== 0) throw new Error(`it ended with code ${app.exit.code}, signal ${app.exit.signal}`);
  };
  const isFirst = (pid) => os.getPriority(pid) === ABOVE;
  const pageFirst = async (when) => {
    if (WAY === 'nodebug') return;
    const pid = await inMain(`require('electron').BrowserWindow.getAllWindows()[0].webContents.getOSProcessId()`);
    await waitFor(`the page to come first ${when}`, () => isFirst(pid), 8000);
  };

  if (process.platform === 'win32') {
    await check('the app, its page, the terminals and Claude Code come before what sessions start', async () => {
      await start();
      await page.eval(`window.api.mergeSetting('global', { askBeforeQuit: false, restoreOnStartup: 'off', keepSessionsRunning: true })`);
      if (WAY !== 'nodebug' && !isFirst(await inMain('process.pid'))) throw new Error('the main process has the usual priority');
      await pageFirst('after the start');
      for (const { id, title } of [one, two]) {
        await page.click(`${row({ id })} .session-summary`, title);
        await says(page, id, 'stand-in ready', 25000); // the first waits for the copy of the program that keeps terminals
        await page.typeLine('work'); // it runs behind claude.cmd, and says in its status file who it is
      }
      await page.eval(`window.api.openTerminal('5e111111-1111-4111-8111-111111111111', ${js(run.harbor)}, true, { type: 'terminal' })`);
      const claudes = running(run).filter((p) => [one.id, two.id].includes(p.sessionId));
      if (claudes.length !== 2) throw new Error(`${claudes.length} stand-ins run, not 2`);
      for (const { pid } of claudes) await waitFor(`Claude Code ${pid} to come first`, () => isFirst(pid), 8000);
      const holder = heldBy(run);
      if (!holder) throw new Error('no process keeps the terminals');
      if (!isFirst(holder)) throw new Error(`what keeps the terminals has the priority ${os.getPriority(holder)}`);
      await picture();
    });

    await check('a page that was away comes first again when it is back, and after a reload', async () => {
      // With the focus of the debugger (app.js) a page counts as seen, whatever its window does.
      await page.send('Emulation.setFocusEmulationEnabled', { enabled: false });
      if (WAY === 'nodebug') { await page.send('Emulation.setFocusEmulationEnabled', { enabled: true }); await page.send('Page.reload'); await sleep(1500); return; }
      await inMain(`require('electron').BrowserWindow.getAllWindows()[0].minimize()`);
      await waitFor('the page to be out of sight', () => page.eval('document.hidden'), 8000);
      await sleep(500);
      await inMain(`require('electron').BrowserWindow.getAllWindows()[0].restore()`);
      await waitFor('the page to be in sight', () => page.eval('!document.hidden'), 8000);
      await page.send('Emulation.setFocusEmulationEnabled', { enabled: true });
      await pageFirst('when it is back');
      await sleep(500); // and it stays so
      await pageFirst('a while later');
      if (WAY !== 'noreload') await inMain(`void require('electron').BrowserWindow.getAllWindows()[0].webContents.reload()`);
      await sleep(1500);
      await pageFirst('after a reload');
    });
  }

  await check('a folder that is deleted while the app watches it does not keep the main thread at work', async () => {
    if (!app) await start();
    if (WAY !== 'nofolder') for (const name of ['a', 'b']) {
      fs.mkdirSync(path.join(gone, name, '.vscode'), { recursive: true });
      fs.writeFileSync(path.join(gone, name, '.vscode', 'tasks.json'), '{ "version": "2.0.0", "tasks": [{ "label": "row", "type": "shell", "command": "echo row" }] }');
      const { tasks } = await page.eval(`window.api.listProjectTasks(${js(path.join(gone, name))})`);
      if (!tasks.length) throw new Error('its tasks were not read, so nothing is watched');
    }
    if (WAY !== 'nofolder') for (const name of ['a', 'b']) fs.rmSync(path.join(gone, name), { recursive: true, force: true, maxRetries: 5 });
    await sleep(1000);
    if (WAY === 'nodebug') { await sleep(LOOK_MS); await picture(); await quit(); return; }
    const used = await inMain(`new Promise((done) => { const from = process.cpuUsage(); setTimeout(() => { const { user, system } = process.cpuUsage(from); done((user + system) / 1000 / ${LOOK_MS}); }, ${LOOK_MS}); })`);
    console.log(`     the main process used ${used.toFixed(2)} of a core`);
    if (!(used < MOST)) throw new Error(`the main process uses ${used.toFixed(2)} of a core after two folders were deleted`);
    await picture();
    if (WAY === 'late') await sleep(4000);
    await quit();
  });
}

module.exports = { projects: { harbor: 'harbor' }, fill, runChecks, totalMs: 120000 };
