'use strict';

// With `--all`, or alone with --two-copies: two Switchboards at the same time, each with
// a data folder of its own, in one home. What one of them does, how it ends and that
// it crashed does not harm the other.

const fs = require('fs');
const path = require('path');
const { App, waitFor, sleep } = require('./app');
const { row, shown, isAlive, programs, running, programOf, says, openOlder, createChecks } = require('./checks');
const { smokeEnv } = require('./folders');
const { pathDirs } = require('./standin');
const { SESSIONS, writeTranscripts } = require('./transcripts');

const js = JSON.stringify;
const isWindows = process.platform === 'win32';

function fill(run) {
  writeTranscripts(run.home, run, Date.now());
  const commands = path.join(run.harbor, '.claude', 'commands');
  fs.mkdirSync(commands, { recursive: true });
  fs.writeFileSync(path.join(commands, 'schedule-look.md'), '---\nname: Nightly look\ncron: 0 3 * * *\n---\nLook around.\n');
  fs.mkdirSync(path.join(run.home, '.claude', 'sessions'), { recursive: true });
}

async function runChecks(run, out, results) {
  const { short, long } = SESSIONS;
  const driver = isWindows ? path.join(run.home, 'AppData', 'Local', 'switchboard-driver') : path.join(run.home, '.switchboard-driver');
  const ide = path.join(run.home, '.claude', 'ide');
  let first = null;
  let second = null;
  let shownApp = null;
  let page = null;
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app: shownApp, page }) });

  const start = (which) => new App({
    env: which === 1 ? run.env : smokeEnv(process.env, { home: run.home, data: run.data2, pathDirs: pathDirs(process.env.PATH, run.bin) }),
    userData: which === 1 ? run.userData : run.userData2,
    logFile: path.join(out, 'app.log'),
  });
  const ready = async (app) => {
    const [window] = await app.windows(1);
    await openOlder(window);
    await window.waitFor('the sessions', shown(row(short)), 20000);
    // Off by default: with it each session has a port, and a file in ~/.claude/ide.
    await window.eval(`window.api.getSetting('global').then((global) => window.api.setSetting('global', { ...global, mcpEmulation: true }))`);
    return window;
  };
  /** The process that writes itself down: prlimit becomes the app, so its number is the child's. */
  const holder = () => { try { return JSON.parse(fs.readFileSync(path.join(driver, 'LOCK'), 'utf8')).pid; } catch { return null; } };
  const open = async (window, session) => {
    await window.click(`${row(session)} .session-summary`, 'the row of the session');
    await programOf(run, session.id);
    await says(window, session.id, `stand-in ready ${run.word}`);
  };
  const quit = async (app) => {
    for (const window of [...app.pages]) await app.closeWindow(window);
    await waitFor('the app to end', () => app.exit, 20000);
    if (app.exit.code !== 0) throw new Error(`it ended with code ${app.exit.code}, signal ${app.exit.signal}`);
  };
  const lives = async (window, session, word) => {
    await window.eval(`window.api.sendInput(${js(session.id)}, ${js(`${word}\r`)})`);
    await says(window, session.id, `heard: ${word}`);
  };

  try {
    let one = null;
    let two = null;

    await check('a second copy started first leaves the scheduled tasks to the one that has some', async () => {
      shownApp = second = start(2);
      page = two = await ready(second);
      shownApp = first = run.app = start(1);
      page = one = await ready(first);
      if (holder() !== null) throw new Error(`${holder()} has the lock, and nobody has a task`);
      const made = await one.eval(`window.api.createSchedule({ name: 'Yearly', cwd: ${js(run.harbor)}, prompt: 'Look', every: 'cron', cron: '0 3 1 1 *', cli: 'claude', enabled: true })`);
      if (made.error) throw new Error(made.error);
      await waitFor('the lock to be taken', () => holder() === first.child.pid);
    });
    if (!one) return;

    await check('the second one says that it is the second, and what only one can do', async () => {
      const { where } = await two.eval('window.api.getProgramState()');
      if (!where.includes('only one of them starts scheduled tasks')) throw new Error(where);
      const made = await two.eval(`window.api.createSchedule({ name: 'Yearly too', cwd: ${js(run.harbor)}, prompt: 'Look', every: 'cron', cron: '0 3 1 1 *', cli: 'claude', enabled: true })`);
      if (made.error) throw new Error(made.error);
      const said = await waitFor('the notice in the second', () => two.eval(`document.getElementById('main-fault-notice')?.textContent`));
      if (!said.includes('because another Switchboard is running')) throw new Error(said);
      if (holder() !== first.child.pid) throw new Error('the lock went over');
      await picture(two);
      await two.eval(`window.api.getMainFaults().then((list) => Promise.all(list.map((f) => window.api.clearMainFault(f.id))))`);
    });

    await check('a session that runs in one is marked in the other', async () => {
      page = one;
      await open(one, short);
      await lives(one, short, 'rest'); // and it writes down that it runs
      await two.waitFor('the mark', `window.api.getSessionsElsewhere().then((list) => !!list[${js(short.id)}])`, 20000);
      await open(two, long);
    });

    let night = null;
    await check('the quit of one leaves the sessions, the scheduled run and the files of the other', async () => {
      // The stand-in's run goes on while there is this file (claude-standin.js).
      fs.writeFileSync(path.join(run.root, 'hold'), '');
      const started = await one.eval(`window.api.runScheduleNow(${js(path.join(run.harbor, '.claude', 'commands', 'schedule-look.md'))})`, 15000);
      if (!started.ok) throw new Error(started.error);
      night = await waitFor('its program', () => programs(run).find((p) => p.args.includes('-p') && p.sessionId === started.sessionId), 15000);
      const files = fs.readdirSync(ide);
      if (files.length !== 2) throw new Error(`${files.length} files for two sessions: ${files}`);
      const theirs = running(run).find((p) => p.sessionId === long.id);
      await sleep(700); // the record of the open sessions
      await quit(second);
      await waitFor('its program to end', () => !isAlive(theirs.pid), 10000);
      if (!isAlive(night.pid)) throw new Error('the scheduled run of the first was ended');
      if (holder() !== first.child.pid) throw new Error('the lock is gone');
      const left = fs.readdirSync(ide).map((name) => JSON.parse(fs.readFileSync(path.join(ide, name), 'utf8')).pid);
      if (js(left) !== js([first.child.pid])) throw new Error(`the files that are left are of ${left}`);
      await lives(one, short, 'after the quit');
    });

    await check('a crash of the one with the lock leaves the other whole, and its next start clears what was left', async () => {
      shownApp = second = start(2);
      page = two = await ready(second);
      await open(two, long);
      await first.kill();
      await lives(two, long, 'after the crash');
      shownApp = first = run.app = start(1);
      page = one = await ready(first);
      await waitFor('the run that was left to be ended', () => !isAlive(night.pid), 20000);
      // Either of them: the second asks once a minute, and it has a task too.
      const now = await waitFor('one of them to take the lock', () => [first, second].find((app) => app.child.pid === holder()));
      if (now === second) await one.waitFor('the notice in the first', `document.getElementById('main-fault-notice')?.textContent.includes('another Switchboard is running')`);
      await lives(two, long, 'after the next start');
      await one.eval(`window.api.getMainFaults().then((list) => Promise.all(list.map((f) => window.api.clearMainFault(f.id))))`);
    });

    await check('both end', async () => {
      page = one;
      await quit(second);
      await quit(first);
    });
  } finally {
    if (second && !second.exit) await second.kill().catch((err) => console.log(`NOTE ${err.message}`));
  }
}

module.exports = {
  projects: { harbor: 'harbor', lighthouse: 'lighthouse', data2: '../data-2', userData2: '../user-data-2' }, fill, runChecks, totalMs: 300000,
};
