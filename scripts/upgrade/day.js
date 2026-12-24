#!/usr/bin/env node
'use strict';

// The version in use to this one, with the data of a user at the end of a day: 1,500 sessions, 60 projects,
// 20 of them open in three windows, 800,000 answers in token-usage.db (docs/upgrade.md).
//
//   xvfb-run -a node scripts/upgrade/day.js <folder of the older version> [--only <part>] [--out <dir>] [--tokens <file>] [--answers <n>] [--to <folder of another newer version>] [--by <folder of a version between>]
//
// How to get that folder stands at the top of run.js; it needs a version with saved prompts and start sets.
// Parts, each on a data folder of its own, so that several can run at once:
//   starts   closed in the usual way; three starts of this version, the sessions reopened in the first; then back and forward
//   due      a scheduled task that was missed while the version was changed runs once
//   killed   all processes of the older version were killed
//   goon     sessions that go on without the app, over the change
//   kills    this version is killed at eleven moments while it makes the databases smaller
//   disk     how much room that takes, and what happens without it (Linux, as root)
//   texts    texts not sent, sizes of terminals, limits and the store of the pages, there, back and there (day-switch.js)
//   full     the first start on a full disk with Chromium's files on it too, and then with room (Linux, as root)
//   time     the first start against one of the older version, with the same data: the list, how long it works, and what is on screen (Linux)
//   atonce   this version is started twice while the older one still quits, and killed while it reopens the sessions (Linux)
//   moments  sessions that work at the quit, and the first start is killed at ten moments (day-switch.js)
//   onalone  the same with sessions that go on without the app, and what they did meanwhile: finished, asked, ended, failed
//   copies   more copies of sessions than their limit allows: the first start says that some go, the second deletes them (day-switch.js)
// --by: the parts starts and goon go through this version, one start of it, before they come to this one.
// --tokens: a token-usage.db made before, which saves a minute: ELECTRON_RUN_AS_NODE=1 SWITCHBOARD_DATA_DIR=<dir>
//   <electron> scripts/data-size.js --data-dir <dir> --make --app <older version> --older --sessions 1 --messages 800000
//
// --moments: some of the eleven of the part kills, 0-10.
//
// Prints PASS|FAIL <what> with each difference on a line, and NOTE with what was measured.

process.env.UPGRADE_SESSIONS ||= '1500';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { App, waitFor, sleep } = require('../smoke/app');
const { screenOf } = require('../smoke/checks');
const { cleanUp, programs, running, isAlive } = require('../smoke/run-folder');
const { look, differences } = require('./look');
const data = require('./real-data');
const day = require('./day-data');
const { REPO, ASKED, start, keep, putBack, makeRun, unexpected, quit, settled } = require('./start');

const args = process.argv.slice(2);
const option = (name, or) => (args.includes(name) ? args[args.indexOf(name) + 1] : or);
const PARTS = ['starts', 'due', 'killed', 'goon', 'kills', 'disk', 'texts', 'atonce', 'full', 'time', 'moments', 'onalone', 'copies'];
const oldDir = path.resolve(args[0] || '');
const newDir = path.resolve(option('--to', REPO));
const byDir = option('--by') && path.resolve(option('--by'));
const only = option('--only', PARTS.join(',')).split(',');
const out = path.resolve(option('--out', path.join(os.tmpdir(), 'upgrade-day-output')));
if (!args[0] || !fs.existsSync(path.join(oldDir, 'main.js')) || only.some((part) => !PARTS.includes(part))) {
  console.error(`usage: node scripts/upgrade/day.js <folder of the older version> [--only ${PARTS.join(',')}] [--out <dir>] [--tokens <file>]`);
  process.exit(2);
}

const DAY = 86400000;
const CATCH_UP_MS = 26000; // a missed task is made up for 20 seconds after a start
let failed = 0;
const from = Date.now();
const note = (text) => console.log(`NOTE ${((Date.now() - from) / 1000).toFixed(1)} s: ${text}`);
function say(what, wrong = []) {
  console.log(`${wrong.length ? 'FAIL' : 'PASS'} ${what}`);
  for (const line of wrong.slice(0, 30)) console.log(`     ${line.slice(0, 500)}`);
  if (wrong.length > 30) console.log(`     and ${wrong.length - 30} more`);
  if (wrong.length) failed++;
}
/** The process that keeps the sessions, or null. It is beside Chromium's files, as the user has it. */
function holderOf(run) {
  try { const { pid } = JSON.parse(fs.readFileSync(path.join(run.userData, 'terminals', 'holder.json'), 'utf8')); return isAlive(pid) ? pid : null; } catch { return null; }
}
const sizeOf = (file) => { try { return fs.statSync(file).size; } catch { return 0; } };
const mb = (bytes) => `${(bytes / 1e6).toFixed(1)} MB`;
const sizes = (run) => ['switchboard.db', 'token-usage.db'].map((f) => `${f} ${mb(sizeOf(path.join(run.data, f)))}`).join(', ');
const logText = () => { try { return fs.readFileSync(path.join(out, 'app.log'), 'utf8'); } catch { return ''; } };

// --- The folder ---

function change(run, code, ...values) {
  execFileSync(require('electron'), ['-e', `const db = new (require(process.argv[2]))(process.argv[1]); const values = JSON.parse(process.argv[3]); ${code}; db.close();`,
    path.join(run.data, 'switchboard.db'), path.join(REPO, 'node_modules', 'better-sqlite3'), JSON.stringify(values)], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: ['ignore', 'inherit', 'inherit'] });
}

function tokensFile() {
  const given = option('--tokens');
  if (given) return given;
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'switchboard-tokens-'));
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1', SWITCHBOARD_DATA_DIR: dir };
  // With its own Electron: better-sqlite3 of a version before Electron 44 loads in no other one.
  execFileSync(require(require.resolve('electron', { paths: [oldDir] })), [path.join(REPO, 'scripts', 'data-size.js'), '--data-dir', dir, '--make', '--app', oldDir, '--older', '--sessions', '1', '--messages', option('--answers', '800000')], { env, stdio: 'ignore' });
  return path.join(dir, 'token-usage.db');
}

/** Everything made by the older version, which is open then with the twenty sessions in it. */
async function fill(run, settings = {}) {
  data.writeFiles(run);
  fs.mkdirSync(path.join(run.home, '.claude', 'sessions'), { recursive: true }); // the stand-in says there what it does
  let at = await start(run, oldDir, { out });
  await waitFor('all sessions', async () => (await at.page.eval('cachedAllProjects.flatMap((p) => p.sessions).length')) >= data.COUNT * 0.9, 90000);
  await data.use(at.page, run);
  await day.useMore(at.page, run);
  await sleep(1500);
  await quit(at);
  data.age(run);
  // Not before: data.use has the token use read anew.
  for (const name of fs.readdirSync(run.data).filter((f) => f.startsWith('token-usage.db'))) fs.rmSync(path.join(run.data, name));
  fs.copyFileSync(tokensFile(), path.join(run.data, 'token-usage.db'));
  // Missed while nobody was there, or while the version is changed: made up for once.
  change(run, "db.prepare('UPDATE schedules SET lastRunAt = ?, enabled = (name = ?)').run(...values)", new Date(Date.now() - 60000).toISOString(), 'Task 0');
  fs.rmSync(path.join(out, 'app.log'), { force: true });
  at = await start(run, oldDir, { out });
  if (Object.keys(settings).length) await day.call(at.page, `await ok('settings', api.mergeSetting('global', ${JSON.stringify(settings)}))`);
  await day.openAll(at, run);
  await waitFor('the copies of the pinned sessions', async () => (await at.page.eval('window.api.sessionKeepOverview()')).count >= data.STARRED.length, 60000);
  await waitFor('the token use to be read', () => /(catch-up|backfill) done/.test(logText()), 90000);
  note(`the older version is open with ${day.OPEN.length} sessions`);
  return at;
}
const makeDue = (run) => change(run, "db.prepare('UPDATE schedules SET lastRunAt = ? WHERE enabled = 1').run(...values)", new Date(Date.now() - 1.5 * DAY).toISOString());
const dueRuns = (run) => programs(run).filter((p) => p.args.some((arg) => arg.includes('Look at the tide'))).length;

/** How many sessions the search finds, once the search index of all conversations is ready. */
async function findable(at) {
  const ask = () => at.page.eval("Promise.all(['anchor', 'the lamp', 'database'].map((q) => window.api.search('session', q, false).then((r) => (Array.isArray(r) ? r : r.ids).length)))", 30000);
  let last = '', same = 0;
  return waitFor('the search index', async () => { const now = JSON.stringify(await ask()); same = now === last ? same + 1 : 0; last = now; await sleep(1000); return same >= 6 && now; }, 60000);
}

/** What the app shows and what it holds. */
async function seen(run, at) {
  // harbor: the folder whose page is opened, one with limits of its own.
  return { ...await look(at.page, at.main, { ...run.folders, harbor: run.f0 }, data.id(0)), ...await at.page.eval(day.SEEN_MORE, 60000) };
}
const held = (run) => ({ rows: day.rowsOf(run.data), copies: day.filesOf(path.join(run.data, 'kept-sessions')) });

/** Which sessions were in which window. In what order they came back is no difference. */
function inOrder(held) {
  const sorted = structuredClone(held);
  const record = sorted.rows.settings.sessionRestore?.value;
  for (const w of record?.windows || []) { w.sessions.sort((a, b) => a.sessionId.localeCompare(b.sessionId)); w.kept?.sort(); }
  return sorted;
}
/** Notes of the app for itself, and what is read out of the transcripts anew. windowLayout: until the question is answered there is one window, in both versions. */
const kept = (before, after) => unexpected(differences(inOrder(before), inOrder(after)).map((line) => line.replace(/^rows > /, ''))).filter((line) => !/^settings > (\S+ > value > )?(sessionScanWanted|sessionRestore > value > savedAt|programCopies|dataTidied|global > value > windowLayout)|^schedule_watch|^cache_meta|^session_cache > \S+ > (fileMtime|headHash|indexedBytes)/.test(line));

const quitAll = async (at) => { const began = Date.now(); await at.main.value("void setTimeout(() => process.mainModule.require('electron').app.quit(), 0)"); at.main.ws.terminate(); await waitFor('the app to quit', () => at.app.exit, 60000); for (const page of at.app.pages) page.ws.terminate(); if (at.app.exit.code !== 0) note(`it did not end well: ${JSON.stringify(at.app.exit)}`); return Date.now() - began; };

// --- The parts ---

/** The older version once more on the folder: what it shows, as the measure for this one. */
async function measure(run) {
  putBack(run, 'old');
  const at = await start(run, oldDir, { out });
  await at.page.waitFor('the question', "!!document.querySelector('.restore-bar')", 20000);
  await sleep(9000); // the token store is opened some seconds after the start, and reads what is new
  await waitFor('the token use to be read', async () => (await at.page.eval('window.api.getTokenStatsSummary({})')).scan?.phase === 'idle', 60000);
  const shows = await seen(run, at);
  await at.page.screenshot(path.join(out, 'old.png'));
  await sleep(8000); // the whole conversations are read for the search from 15 seconds after a start
  const finds = await findable(at);
  await quitAll(at);
  return { shows, finds };
}

async function firstStart(run, name, old, { reopen = false, asks = true, dir = newDir } = {}) {
  fs.rmSync(path.join(out, 'app.log'), { force: true });
  const began = Date.now();
  const at = await start(run, dir, { out });
  const list = Date.now() - began;
  if (asks) await at.page.waitFor('the question', "!!document.querySelector('.restore-bar')", 20000);
  await settled(run);
  const read = Date.now() - began;
  await sleep(9000);
  await waitFor('the token use to be read', async () => (await at.page.eval('window.api.getTokenStatsSummary({})')).scan?.phase === 'idle', 90000);
  const ready = Date.now() - began;
  const shows = await seen(run, at);
  await at.page.screenshot(path.join(out, `${name}.png`));
  const errors = [...at.app.takeErrors(), ...await at.page.eval(ASKED)].filter((text) => !/^Reopen \d+ sessions/.test(text));
  if (old) say(`${name}: on screen as before`, differences(old.shows, shows));
  let gone = [];
  if (reopen) {
    await at.page.click('.restore-bar-btn--primary', 'Reopen');
    await at.app.windows(3);
    await waitFor('all twenty', async () => (await Promise.all(at.app.pages.map((page) => page.eval('window._openSessions?.size || 0')))).reduce((a, b) => a + b, 0) >= day.OPEN.length, 90000);
    const inWindows = await Promise.all(at.app.pages.map((page) => page.eval('[...window._openSessions.keys()].sort()')));
    gone = differences(day.WINDOWS.map((ids) => [...ids].sort().join()).sort(), inWindows.map((ids) => ids.filter((id) => day.OPEN.includes(id)).join()).sort());
    await waitFor('their programs', () => day.OPEN.every((id) => running(run).some((p) => p.sessionId === id)), 60000);
    say(`${name}: the twenty are in their three windows again`, gone);
  }
  return { at, shows, errors, list, read, ready };
}

async function starts(run) {
  const at = await fill(run);
  await quitAll(at);
  keep(run, 'old');
  const old = await measure(run);
  putBack(run, 'old');
  const before = held(run);
  note(`as the older version left it: ${sizes(run)}, ${JSON.stringify(before.rows.tokens)}`);
  const looks = [];
  if (byDir) {
    const one = await firstStart(run, 'the version between', old, { reopen: true, dir: byDir });
    say('the version between: no error', [...one.errors, ...one.at.app.takeErrors()]);
    await quitAll(one.at);
    note(`the version between: ${sizes(run)}`);
    say('the version between: both databases and the copies hold what they held', kept(before, held(run)));
  }
  for (let n = 1; n <= 3; n++) {
    const one = await firstStart(run, `start ${n}`, old, { reopen: n === 1 });
    const errors = [...one.errors, ...one.at.app.takeErrors()];
    if (n === 2 && !before.rows.settings.dataTidied?.value.tokens) await waitFor('the token use to be smaller, which the first close has cut', () => /tidied/.test(logText()), 60000);
    say(`start ${n}: no error, nothing asked but whether to reopen`, errors);
    if (n === 3) { await sleep(8000); const finds = await findable(one.at); say(`start ${n}: the search finds as many as before`, finds === old.finds ? [] : [`${old.finds} is now ${finds}`]); }
    const sized = sizes(run);
    const closed = await quitAll(one.at);
    note(`start ${n}: list ${one.list} ms, transcripts read ${one.read} ms, token use ready ${one.ready} ms, closed in ${closed} ms; before the close ${sized}, after it ${sizes(run)}`);
    for (const line of logText().split('\n').filter((l) => /\[data\]|tidied|smaller|last-run/.test(l))) note(`log: ${line.trim()}`);
    fs.copyFileSync(path.join(out, 'app.log'), path.join(out, `start-${n}.log`));
    const now = held(run);
    looks.push(now);
    say(`start ${n}: both databases and the copies hold what they held`, kept(before, now));
  }
  // Back, and forward again. What only this version has must outlive a form that the older one saves.
  const notes = path.join(run.root, 'my notes');
  fs.mkdirSync(notes);
  fs.writeFileSync(path.join(notes, 'tide.md'), '# Tide\n\nSee [[boats]].\n');
  change(run, `db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('knowledgeFolders', ?)").run(JSON.stringify(values))`, notes);
  fs.rmSync(path.join(out, 'app.log'), { force: true });
  const back = await start(run, oldDir, { out });
  const first = await back.page.eval('cachedAllProjects.flatMap((p) => p.sessions).length');
  await waitFor('the list of the older version', async () => (await back.page.eval('cachedAllProjects.flatMap((p) => p.sessions).length')) >= data.COUNT * 0.9, 60000);
  await sleep(9000);
  await waitFor('the token use to be read', async () => (await back.page.eval('window.api.getTokenStatsSummary({})')).scan?.phase === 'idle', 90000);
  say('back: the older version shows what it showed', differences(old.shows, await seen(run, back)));
  say('back: no error', [...back.app.takeErrors(), ...(await back.page.eval(ASKED)).filter((text) => !/^Reopen \d+ sessions/.test(text))]);
  await sleep(8000);
  const finds = await findable(back);
  say('back: the search finds as many as before', finds === old.finds ? [] : [`${old.finds} is now ${finds}`]);
  note(`back: the list has ${first} sessions as it appears; ${sizes(run)}`);
  await day.call(back.page, `await ok('name', api.renameSession('${data.id(101)}', 'Named on the way back')); await ok('prompt', api.savedPrompts('save', { name: 'Made on the way back', text: 'x' }));
    await openSettingsViewer('global'); (document.getElementById('sv-save-btn') || document.getElementById('settings-close')).click(); await new Promise((done) => setTimeout(done, 1200));`);
  data.writeOne(run, 101, { turns: 9, ageMs: 60000 });
  const answers = () => back.page.eval('window.api.getTokenStatsSummary({})', 30000).then((sums) => sums.totals.responses);
  const counted = await answers();
  await waitFor('the answers of the session that went on', async () => (await answers()) > counted, 60000);
  await quitAll(back);
  // The session that went on has five answers more, and the older version has its own search index beside this one's.
  const more = (then) => { const now = held(run), { tokens } = now.rows, was = looks[2].rows.tokens; return [...kept(looks[2], now).filter((line) => !line.includes(data.id(101)) && !/^tokens|^settings > global > value|^searchTitles/.test(line)),
    ...(tokens.answers === was.answers + 5 && tokens.output > was.output && !tokens.lost && tokens.check === 'ok' ? [] : [`${then}: ${JSON.stringify(tokens)} and not five more than ${JSON.stringify(was)}`]),
    ...(now.rows.settings.knowledgeFolders?.value?.[0] === notes ? [] : ['the knowledge folders are gone'])]; };
  say('back: nothing is lost in the databases', more('back'));
  const again = await firstStart(run, 'forward again', null);
  const list = again.shows.sessions[data.id(101)]?.name;
  say('forward again: as it was, with what was done meanwhile', [...differences(old.shows, again.shows).filter((line) => !line.includes(data.id(101)) && !/^(tokens|prompts|sidebar)/.test(line)), ...(list === 'Named on the way back' ? [] : [`the name is ${list}`])]);
  await quitAll(again.at);
  say('forward again: the databases', more('forward again'));
  note(`forward again: ${sizes(run)}`);
}

async function due(run) {
  await quitAll(await fill(run));
  makeDue(run);
  const before = dueRuns(run);
  for (const n of [1, 2, 3]) {
    const at = await start(run, newDir, { out });
    await sleep(CATCH_UP_MS);
    await quitAll(at);
    say(`start ${n}: the task that was missed has run once in all`, dueRuns(run) - before === 1 ? [] : [`${dueRuns(run) - before} runs`]);
  }
}

async function killed(run) {
  const at = await fill(run);
  // The last things before a power cut, more or less.
  await day.call(at.page, `await ok('name', api.renameSession('${data.id(101)}', 'Named at the last moment')); await ok('message', api.nextMessages('add', '${day.PAUSED}', 'the fourth'));`);
  // On Windows the app alone, as in a crash. With all that is below it the consoles go too: that is the second case.
  if (process.platform === 'win32') { process.kill(at.app.child.pid); await waitFor('the end', () => at.app.exit); } else await at.app.kill();
  await waitFor('every program to end', () => !running(run).some((p) => day.OPEN.includes(p.sessionId)), 15000).catch(() => {});
  const before = held(run);
  const one = await firstStart(run, 'after a kill', null, { reopen: true });
  say('after a kill: the name and the message of the last moment', [...(one.shows.sessions[data.id(101)]?.name === 'Named at the last moment' ? [] : ['the name is lost']), ...differences(['first of three', 'second <i>of</i> three', 'third', 'the fourth'], one.shows.lists[day.PAUSED].items)]);
  note(`after a kill it says: ${JSON.stringify(one.errors)}`);
  await quitAll(one.at);
  say('after a kill: both databases hold what they held', kept(before, held(run)));
  if (process.platform !== 'win32') return;
  const two = await firstStart(run, 'after a kill, once more', null, { reopen: true });
  await day.call(two.at.page, `await api.sendInput('${day.WAITS}', 'work\\r');`); // now a file says in which process it runs
  await sleep(1500);
  await two.at.app.kill();
  await waitFor('every program to end', () => !running(run).some((p) => day.OPEN.includes(p.sessionId)), 15000);
  const three = await firstStart(run, 'after the end of the whole process tree', null, { reopen: true });
  await quitAll(three.at);
  // One answer more in the session that was given work.
  const should = structuredClone(before), is = held(run);
  const { tokens } = is.rows, more = tokens.answers - before.rows.tokens.answers;
  should.rows.session_cache[day.WAITS] = is.rows.session_cache[day.WAITS];
  if (tokens.check === 'ok' && tokens.lost === before.rows.tokens.lost && (more === 0 || more === 1)) should.rows.tokens = tokens;
  say('after the end of the whole process tree: both databases hold what they held', [...(is.rows.session_cache[day.WAITS] ? [] : ['the session with the work is gone']), ...kept(should, is)]);
}

async function goon(run) {
  const at = await fill(run, { keepSessionsRunning: true });
  // Started before the setting was on, or after it? All were opened after it.
  const pids = Object.fromEntries(running(run).filter((p) => day.OPEN.includes(p.sessionId)).map((p) => [p.sessionId, p.pid]));
  await at.main.send('Runtime.evaluate', { expression: "void process.mainModule.require('electron').app.quit()" });
  at.main.ws.terminate();
  await waitFor('the app to quit', () => at.app.exit, 30000);
  const holder = holderOf(run);
  say('the older version quits and its sessions go on', holder && Object.keys(pids).length === day.OPEN.length ? [] : [`held by ${holder}, ${Object.keys(pids).length} programs`]);
  const before = held(run);
  for (const n of [...(byDir ? [0] : []), 1, 2, 3]) { // 0: the version between; the third time the older version again
    fs.rmSync(path.join(out, 'app.log'), { force: true });
    const began = Date.now(), app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log'), appDir: [byDir, newDir, newDir, oldDir][n], inspect: true });
    await app.windows(3);
    await waitFor('all twenty', async () => (await Promise.all(app.pages.map((page) => page.eval('window._openSessions?.size || 0')))).reduce((a, b) => a + b, 0) >= day.OPEN.length, 60000);
    note(`goon ${n}: all twenty are there after ${Date.now() - began} ms`);
    await sleep(3000);
    const inWindows = await Promise.all(app.pages.map((page) => page.eval('[...window._openSessions.keys()].sort()')));
    const now = Object.fromEntries(running(run).filter((p) => day.OPEN.includes(p.sessionId)).map((p) => [p.sessionId, p.pid]));
    const draft = (await Promise.all(app.pages.map((page) => page.eval(screenOf(day.DRAFT))))).join('');
    const texts = (await Promise.all(app.pages.map((page, i) => page.eval(`${JSON.stringify(day.OPEN)}.filter((id) => window._openSessions.has(id) && id !== '${day.DRAFT}' && !${screenOf('ID').replace('"ID"', 'id')}.includes('stand-in ready'))`)))).flat();
    say(`goon ${n}: the same programs in the same windows, each with its text`, [...differences(pids, now), ...differences(day.WINDOWS.map((ids) => [...ids].sort().join()).sort(), inWindows.map((ids) => ids.join()).sort()),
      ...(draft.includes(day.UNSENT) ? [] : ['the text nobody sent is gone']), ...texts.map((id) => `no text in ${id}`)]);
    const [{ lists }] = await Promise.all([app.pages[0].eval(day.SEEN_MORE, 60000)]);
    say(`goon ${n}: the messages that wait`, differences({ [day.PAUSED]: { items: ['first of three', 'second <i>of</i> three', 'third'], paused: true, count: 3 }, [day.WAITS]: { items: ['when it is done'], count: 1 } }, lists));
    say(`goon ${n}: no error`, app.takeErrors());
    await sleep(12000);
    note(`goon ${n}: closed in ${await quitAll({ app, main: await app.main() })} ms, ${sizes(run)}`);
    fs.copyFileSync(path.join(out, 'app.log'), path.join(out, `goon-${n}.log`));
  }
  say('goon: both databases hold what they held', kept(before, held(run)).filter((line) => !/^searchTitles/.test(line)));
}

/** Ends everything at once when when() says so. */
async function killWhen(at, when, ms = 60000, alone = false) {
  const until = Date.now() + ms;
  while (!at.app.exit && Date.now() < until) {
    if (when()) { try { process.kill(alone || process.platform === 'win32' ? at.app.child.pid : -at.app.child.pid, 'SIGKILL'); } catch {} await waitFor('the end', () => at.app.exit); return true; }
    await new Promise((done) => { setImmediate(done); });
  }
  await at.app.kill(); // else the next start would find it
  return false;
}

async function kills(run) {
  await quitAll(await fill(run));
  keep(run, 'old');
  const before = held(run);
  if (before.rows.settings.dataTidied?.value.tokens) { note('kills: the older version has made the databases smaller itself, so there is no such moment. run.js --only kills has others.'); return; }
  const files = (name) => [path.join(run.data, name), path.join(run.data, `${name}-wal`)];
  const [tokens, tokensWal] = files('token-usage.db'), [, listsWal] = files('switchboard.db');
  const some = option('--moments', '0-10').split('-').map(Number);
  let moment = 0;
  const skip = () => { const n = moment++; return n < some[0] || n > some[1]; };
  const begin = async () => { fs.rmSync(path.join(out, 'app.log'), { force: true }); const at = await start(run, newDir, { out }); return at; };
  const check = async (what, hit) => {
    const n = moment - 1;
    const left = held(run);
    const at = await begin();
    await sleep(14000);
    await waitFor('the token use to be read', async () => (await at.page.eval('window.api.getTokenStatsSummary({})')).scan?.phase === 'idle', 90000);
    if (n < 5) await waitFor('the token use to be smaller', () => sizeOf(tokens) < 400e6, 60000);
    const errors = at.app.takeErrors();
    await quitAll(at);
    say(`killed ${what}${hit ? '' : ' (NOT HIT)'}, started and closed again; ${sizes(run)}`, [...(hit ? [] : ['the moment was missed']), ...kept(before, left).map((line) => `right after it: ${line}`), ...kept(before, held(run)), ...errors]);
  };
  // In the background, while its own process works on token-usage.db.
  for (const [what, when, alone] of [
    ['as the tidying of the token use begins', () => sizeOf(tokensWal) > 1e5],
    ['in the middle of it', () => sizeOf(tokensWal) > 5e6],
    ['in its VACUUM', () => sizeOf(tokensWal) > 100e6],
    ['late in its VACUUM', () => sizeOf(tokensWal) > 200e6],
    ['in its VACUUM, but only the app: its process goes on, as on Windows', () => sizeOf(tokensWal) > 100e6, true],
  ]) {
    if (skip()) continue;
    putBack(run, 'old');
    const at = await begin();
    at.main.ws.terminate();
    await check(what, await killWhen(at, when, 30000, alone));
  }
  // At the first two closes. The size of the journal says how far it is.
  for (const [closes, what, bytes] of [[1, 'as the first close begins', 1], [1, 'in the first close', 1e5], [1, 'late in the first close', 3e5], [2, 'as the second close begins', 1], [2, 'in the second close', 3e6], [2, 'late in the second close', 5e6]]) {
    if (skip()) continue;
    putBack(run, 'old');
    let at = await begin();
    if (closes === 2) { await quitAll(at); at = await begin(); }
    await sleep(1000);
    await at.main.value("void setTimeout(() => process.mainModule.require('electron').app.quit(), 0)");
    at.main.ws.terminate();
    // The journal is emptied first, once the windows are closed. Then it grows with what the step writes.
    let emptied = false;
    await check(what, await killWhen(at, () => { const size = sizeOf(listsWal); emptied ||= size === 0 && at.app.pages.every((p) => p.closed); return emptied && size >= bytes; }));
  }
}

/** The data folder and the temporary one, each on a disk of its own with so much room. */
async function disk(run) {
  if (process.platform !== 'linux' || process.getuid() !== 0) { console.log('NOTE disk: not tried, it needs root on Linux'); return; }
  await quitAll(await fill(run));
  const before = held(run);
  keep(run, 'old');
  const need = Number(execFileSync('du', ['-sb', run.data], { encoding: 'utf8' }).split('\t')[0]);
  const temp = path.join(run.root, 'temp');
  fs.mkdirSync(temp);
  const used = (dir) => { const { blocks, bfree, bsize } = fs.statfsSync(dir); return (blocks - bfree) * bsize; };
  for (const [what, free, tempFree] of [['with room for all', 2e9, 2e9], ['with 100 MB', 1e8, 2e9], ['with 10 MB', 1e7, 2e9], ['with 2 MB', 2e6, 2e9], ['with a full folder for temporary files', 2e9, 1e6]]) {
    putBack(run, 'old');
    fs.rmSync(run.data, { recursive: true });
    fs.mkdirSync(run.data);
    execFileSync('mount', ['-t', 'tmpfs', '-o', `size=${Math.ceil(need * 1.01 + free)}`, 'tmpfs', run.data]);
    execFileSync('mount', ['-t', 'tmpfs', '-o', `size=${tempFree}`, 'tmpfs', temp]);
    try {
      execFileSync('cp', ['-a', `${path.join(run.root, 'old-home', '.switchboard')}/.`, run.data]);
      const env = { ...run.env, TMPDIR: temp };
      const wrong = [], said = [];
      for (const n of [1, 2]) {
        fs.rmSync(path.join(out, 'app.log'), { force: true });
        const base = used(run.data);
        let most = 0, mostTemp = 0;
        const timer = setInterval(() => { most = Math.max(most, used(run.data) - base); mostTemp = Math.max(mostTemp, used(temp)); }, 5);
        const at = await start({ ...run, env }, newDir, { out });
        run.app = at.app;
        await sleep(16000);
        const inStart = [most, mostTemp];
        const page = await at.page.eval(ASKED);
        most = 0; mostTemp = 0;
        const ms = await quitAll(at);
        clearInterval(timer);
        note(`${what}, start ${n}: at most ${mb(inStart[0])} more in the folder and ${mb(inStart[1])} temporary; at the close, after ${ms} ms, ${mb(most)} and ${mb(mostTemp)}; ${sizes(run)}`);
        said.push(...logText().split('\n').filter((l) => /full|smaller|tidied/.test(l)), ...page.filter((text) => !/^Reopen/.test(text)));
      }
      say(`${what}: nothing is lost`, [...wrong, ...kept(before, held(run))]);
      for (const line of new Set(said)) console.log(`     says: ${line.trim().slice(0, 300)}`);
    } finally {
      await run.app.kill().catch(() => {});
      execFileSync('umount', ['-l', run.data]);
      execFileSync('umount', ['-l', temp]);
    }
  }
}

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const { texts, atonce, full, time, moments, onalone, copies } = require('./day-switch').partsOf({ oldDir, newDir, out, say, note, fill, held, kept, quitAll, sizes });
  for (const [name, part] of Object.entries({ starts, due, killed, goon, kills, disk, texts, atonce, full, time, moments, onalone, copies })) {
    if (!only.includes(name)) continue;
    const run = makeRun(data.FOLDERS);
    try { await part(run); } catch (err) { say(`the part "${name}"`, [err.stack]); } finally { await cleanUp(run); }
  }
  process.exit(failed ? 1 : 0);
})();
