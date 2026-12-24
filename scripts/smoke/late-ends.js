'use strict';

// `npm run smoke -- --late-ends`: a quit in which the ends of the terminals are told only after the
// databases are closed, as seen on Windows (late-ends-recorder.js). Nothing may use a closed database,
// nothing may be lost by it, and the next start says the same as after any other quit. Part of `--all`.

const fs = require('fs');
const path = require('path');
const { App, waitFor } = require('./app');
const { says, createChecks, openOlder, row } = require('./checks');
const { fill, SESSIONS } = require('./quits');

async function runChecks(run, out, results) {
  const js = JSON.stringify;
  const lateFile = path.join(run.home, 'late.jsonl');
  const logFile = path.join(out, 'late-ends.log');
  const [listed, sent, aside, still] = SESSIONS;
  let app = null;
  let page = null;
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });
  const start = async (extra) => {
    app = run.app = new App({ env: { ...run.env, ...(extra && { SMOKE_LATE: lateFile }) }, userData: run.userData, logFile, extraArgs: extra ? ['-r', path.join(__dirname, 'late-ends-recorder.js')] : [] });
    [page] = await app.windows(1);
    await openOlder(page);
  };
  const next = (...args) => page.eval(`window.api.nextMessages(${args.map((one) => js(one)).join(', ')})`);
  const quit = async () => {
    await app.closeWindow(page);
    await waitFor('the app to end', () => app.exit, 30000);
    if (app.exit.code !== 0) throw new Error(`it ended with code ${app.exit.code}, signal ${app.exit.signal}`);
  };

  await check('the ends of terminals that are told after the databases are closed write nothing and lose nothing', async () => {
    fs.writeFileSync(lateFile, '');
    fs.rmSync(logFile, { force: true }); // of an earlier run
    await start(true);
    await page.eval(`window.api.mergeSetting('global', { askBeforeQuit: false, restoreOnStartup: 'off' })`);
    for (const { id, title } of [listed, sent, aside, still]) {
      await page.click(`${row({ id })} .session-summary`, title);
      await says(page, id, 'stand-in ready', 20000);
    }
    await page.eval(`window.api.openTerminal('late-shell', ${js(run.harbor)}, true, { type: 'terminal' })`);
    for (const { id } of [listed, sent]) await page.eval(`window.api.sendInput(${js(id)}, 'work\\r')`);
    for (const { id } of [listed, sent]) await waitFor('it to work', async () => (await page.eval('window.api.getSessionSignals()'))[id]?.busy, 15000);
    for (const text of ['first', 'second']) await next('add', listed.id, text);
    await next('add', sent.id, 'only one');
    const before = await next('list', listed.id);
    if (before.paused || before.count !== 2) throw new Error(`the list is not one that goes on: ${js(before)}`);
    await quit();
    const lines = fs.readFileSync(lateFile, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
    const told = lines.find((line) => 'told' in line)?.told;
    if (!(told >= 5)) throw new Error(`${told} terminals were told of after the databases were closed, not 5: this shows nothing`);
    const used = lines.filter((line) => line.used);
    if (used.length) throw new Error(`${used.length} uses of a closed database: ${used.map(({ sql, used: at }) => `${sql} ${at.slice(0, 5).join(' < ')}`).join(' | ')}`);
    const late = /^.*(?:not saved|connection is not open).*$/m.exec(fs.readFileSync(logFile, 'utf8'));
    if (late) throw new Error(`the log says: ${late[0]}`);
  });

  await check('the next start has the lists whole, and says that the app was started again', async () => {
    await start(false);
    for (const [{ id }, texts] of [[listed, ['first', 'second']], [sent, ['only one']]]) {
      const list = await next('list', id);
      if (js(list.items.map((one) => one.text)) !== js(texts) || !list.paused || list.why !== 'Switchboard was started again.') throw new Error(js(list));
    }
    await picture();
    await quit();
  });
}

module.exports = { projects: { harbor: 'harbor' }, fill, runChecks, totalMs: 120000 };
