'use strict';

// Four parts of day.js. All change the version as the user does: in one folder, whose files are
// replaced, so that what was kept of the program (compile-cache.js) meets the other files under the same names.
//
//   texts    texts that were typed and not sent, the size of each terminal, how the limits rose, and
//            the store of the pages: the older version, this one, the older one, this one
//   atonce   the older version quits with sessions that work, and this one is started at once and twice;
//            then it is killed while it reopens the sessions, and started again
//   full     the first start on a disk that is full, with Chromium's files on it too, as on the drive of a user
//   time     how long the first start works, against one of the older version on the same data, and what is on screen then

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { App, Page, waitFor, sleep } = require('../smoke/app');
const { screenOf } = require('../smoke/checks');
const { running, isAlive } = require('../smoke/run-folder');
const { differences } = require('./look');
const data = require('./real-data');
const day = require('./day-data');
const { ASKED, LISTED, start, keep, putBack } = require('./start');

const js = JSON.stringify;
const LIMITS = [['week', 1000, 2000, 41.5, 9e12], ['five', 3000, 4000, 7, null]];
const MESSAGE = 'Mend the harbor wall';

/** The files of a version, as a checkout leaves them: the packages stay. from: a folder with the packages in it too. */
function putVersion(from, app) {
  fs.mkdirSync(app, { recursive: true });
  for (const name of fs.readdirSync(app)) if (name !== 'node_modules') fs.rmSync(path.join(app, name), { recursive: true, force: true });
  const names = fs.readdirSync(from).filter((name) => !['node_modules', '.git'].includes(name));
  execFileSync('cp', ['-r', ...names.map((name) => path.join(from, name)), app]);
  if (!fs.existsSync(path.join(app, 'node_modules'))) execFileSync('cp', ['-a', path.join(from, 'node_modules'), app]);
}

const storeOf = (page) => page.eval('Object.fromEntries(Object.keys(localStorage).sort().map((key) => [key, localStorage.getItem(key)]))');

async function reopen(at) {
  await at.page.waitFor('the question', "!!document.querySelector('.restore-bar')", 20000);
  await at.page.click('.restore-bar-btn--primary', 'Reopen');
  await at.app.windows(3);
  await allOpen(at.app);
}
const allOpen = (app) => waitFor('all twenty', async () => (await Promise.all(app.pages.map((page) => page.eval('window._openSessions?.size || 0')))).reduce((a, b) => a + b, 0) >= day.OPEN.length, 90000);
const isIn = (page, id) => page.eval(`window._openSessions.has('${id}')`);
async function pageOf(app, id) { for (const page of app.pages) if (await isIn(page, id)) return page; throw new Error(`no window has ${id}`); }

/** The field at `selector` once `open` has run, and what stands in it. */
async function field(page, open, selector) {
  await page.eval(`${open}, 1`);
  await page.waitFor(selector, `!!document.querySelector(${js(selector)})?.getClientRects().length`, 15000);
  await sleep(400); // a text that is put back
  return page.eval(`document.querySelector(${js(selector)}).value ?? document.querySelector(${js(selector)}).textContent`);
}
const write = async (page, selector, text) => { await page.fill(selector, text); await sleep(200); };

function partsOf({ oldDir, newDir, out, say, note, fill, held, kept, quitAll, sizes }) {
  async function texts(run) {
    const app = path.join(run.root, 'app'), limits = path.join(run.data, 'token-usage.db');
    const file = path.join(run.f0, 'src', 'a.js');
    const git = (...args) => execFileSync('git', ['-c', 'user.name=Smoke', '-c', 'user.email=smoke@example.invalid', ...args], { cwd: run.f0, env: run.env, stdio: 'pipe' });
    const sql = (code, ...values) => JSON.parse(execFileSync(require('electron'), ['-e', `const db = new (require(process.argv[2]))(process.argv[1]); const values = JSON.parse(process.argv[3]); process.stdout.write(JSON.stringify((() => { ${code} })() ?? null)); db.close();`,
      limits, path.join(newDir, 'node_modules', 'better-sqlite3'), js(values)], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8' }));
    await quitAll(await fill(run));
    git('init', '-q', '-b', 'main'); git('add', '.'); git('commit', '-q', '-m', 'Open the harbor');
    fs.writeFileSync(path.join(run.f0, 'new.txt'), 'new\n');
    const go = async (from) => { putVersion(from, app); return start(run, app, { out }); };
    const project = (page) => page.eval("cachedProjectTreeAll.projects.find((p) => p.folders.length && p.folders.some((f) => /harbor|web.shop/.test(f.path)) && p.status === 'active').id");
    const commit = async (page) => { await page.eval("clickTab('projects'), 1"); return field(page, `selectProject(${js(await project(page))}, { tab: 'git' })`, '#git-commit-text'); };
    const [drafted, other] = [day.OPEN[4], day.OPEN[5]];
    const next = (page, id) => field(page, `clickTab('sessions'), window.NextMessages.open('${id}')`, '.nm-form .nm-field');
    const begin = (page) => field(page, `showNewSessionDialog({ projectPath: ${js(run.f1)} })`, '.sp-first-message');
    const edit = (page) => field(page, `showSession('${drafted}'), openFileInPanel('${drafted}', ${js(file)})`, '#file-panel-viewer .cm-content');

    // The older version.
    let at = await go(oldDir);
    await reopen(at);
    await commit(at.page);
    await write(at.page, '#git-commit-text', MESSAGE);
    await sleep(6000); // Chromium by itself writes the store after five seconds
    const before = await storeOf(at.page);
    await quitAll(at);

    // This one.
    at = await go(newDir);
    await reopen(at);
    const store = await storeOf(at.page);
    say('texts: this version has the store of the pages as it was', differences(before, store));
    say('texts: the message of a commit from the older version stands in its field', differences(MESSAGE, await commit(at.page)));
    await write(at.page, '#git-commit-text', `${MESSAGE}, and the gate`);
    let page = await pageOf(at.app, drafted);
    const first = at.page;
    await next(page, drafted); await write(page, '.nm-form .nm-field', 'Then paint it'); await page.escape(); await sleep(200);
    await edit(page); await write(page, '#file-panel-viewer .cm-content', '2; // mine');
    await begin(first); await write(first, '.sp-first-message', 'Count the stones'); // stays open: a quit must keep it too
    await sleep(1500);
    await page.screenshot(path.join(out, 'texts-new.png'));
    await day.call(first, "await ok('settings', api.mergeSetting('global', { riseNotice: false }))"); // one that only this version has
    const errors = at.app.takeErrors();
    await quitAll(at);
    const record = held(run).rows.settings.sessionRestore.value.windows.flatMap((w) => w.sessions);
    say('texts: the record has the size of each of the twenty terminals', [...differences(day.OPEN.length, record.length), ...record.filter((one) => !(one.cols >= 20 && one.rows >= 5)).map((one) => js(one))]);
    sql("const add = db.prepare('INSERT INTO limit_readings (limit_key, at_ms, seen_ms, percent, resets_ms) VALUES (?, ?, ?, ?, ?)'); for (const one of values) add.run(...one.map((v, i) => (i === 1 || i === 2 ? Date.now() - 7200000 + v : v)));", ...LIMITS);
    const rose = () => sql("return db.prepare('SELECT * FROM limit_readings ORDER BY limit_key, at_ms').all()");
    const readings = rose();
    const between = held(run);

    // The older one again: it goes on with the commit, and the file is changed by somebody else.
    at = await go(oldDir);
    const kept1 = await storeOf(at.page);
    await reopen(at);
    say('texts: back, the message of the commit is the newer one', differences(`${MESSAGE}, and the gate`, await commit(at.page)));
    await write(at.page, '#git-commit-text', 'x'); await at.page.key('Backspace', { keyCode: 8 });
    await at.page.waitFor('the field to be empty', "!document.querySelector('#git-commit-text').value");
    fs.writeFileSync(file, '3; // from outside\n');
    await day.call(at.page, "await openSettingsViewer('global'); (document.getElementById('sv-save-btn') || document.getElementById('settings-close')).click(); await new Promise((done) => setTimeout(done, 1200)); closeSettingsViewer();");
    await sleep(9000); // and its token store is open for a while
    const old = await storeOf(at.page);
    const typed = (from) => Object.fromEntries(Object.entries(from).filter(([key]) => key.startsWith('typed|')));
    say('texts: back, what was typed in this version is kept', [...(Object.keys(typed(kept1)).length === 3 ? [] : [`${Object.keys(typed(kept1))} is there`]), ...differences(typed(kept1), typed(old))]);
    errors.push(...at.app.takeErrors());
    await quitAll(at);
    say('texts: back, the limits are kept', differences(readings, rose()));
    // It writes the record of the open sessions without the sizes, which it does not know, and the project page was on screen.
    // Its search index was empty for it, and it has filled it beside the one of this version (docs/upgrade.md).
    say('texts: back, the databases hold what they held', kept(between, held(run)).filter((line) => !/^searchTitles: |^settings > sessionRestore > value > windows > \d+ > (sessions > \d+ > (cols|rows)|activeSessionId): /.test(line)));

    // And this one.
    at = await go(newDir);
    await reopen(at);
    page = await pageOf(at.app, drafted);
    say('texts: forward again, a message that was taken away in the older version stays away', differences('', await commit(at.page)));
    // Which window has what a closed one left is the one that asks first.
    say('texts: forward again, the next message', differences('Then paint it', await next(page, drafted)));
    await page.screenshot(path.join(out, 'texts-next.png'));
    await page.escape(); await sleep(200);
    say('texts: forward again, another session has none', differences('', await next(await pageOf(at.app, other), other)));
    say('texts: forward again, the first message of a new session', differences('Count the stones', await begin(at.page)));
    await at.page.screenshot(path.join(out, 'texts-begin.png'));
    const shown = await edit(page);
    say('texts: forward again, the text in the file, and what is on the disk is not replaced by it', [...(shown.includes('// mine') ? [] : [`it shows ${shown}`]), ...differences('3; // from outside\n', fs.readFileSync(file, 'utf8'))]);
    await page.screenshot(path.join(out, 'texts-file.png'));
    say('texts: no error', [...errors, ...at.app.takeErrors()]);
    await quitAll(at);
    say('texts: forward again, the limits', differences(readings, rose()));
    note(`texts: ${sizes(run)}, ${fs.readdirSync(run.data).join(' ')}`);
  }

  async function atonce(run) {
    if (process.platform !== 'linux') { console.log('NOTE atonce: not tried, it reads /proc'); return; }
    const app = path.join(run.root, 'app');
    await quitAll(await fill(run));
    const mains = () => fs.readdirSync('/proc').filter((pid) => /^\d+$/.test(pid)).filter((pid) => {
      try { const args = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0'); return args.includes(`--user-data-dir=${run.userData}`) && args.includes(app) && !args.some((arg) => arg.startsWith('--type=')) && !args[0].endsWith('prlimit'); } catch { return false; }
    }).map(Number);
    putVersion(oldDir, app);
    let at = await start(run, app, { out });
    await reopen(at);
    for (const page of at.app.pages) await page.eval(`(${js(day.OPEN)}).filter((id) => window._openSessions.has(id)).slice(0, 3).forEach((id) => window.api.sendInput(id, 'work\\r'))`);
    await sleep(2000);
    const programsBefore = running(run).filter((p) => day.OPEN.includes(p.sessionId)).map((p) => p.pid);
    putVersion(newDir, app);
    const logs = path.join(out, 'app.log'), old = at.app;
    const logged = fs.statSync(logs).size;
    const launch = () => new App({ env: run.env, userData: run.userData, logFile: logs, appDir: app });
    await at.main.value("void setTimeout(() => process.mainModule.require('electron').app.quit(), 0)");
    at.main.ws.terminate();
    await sleep(60);
    launch(); await sleep(150); launch();
    await waitFor('the older version to end', () => old.exit, 30000);
    for (const page of old.pages) page.ws.terminate();
    // It may be one that the older version started itself. Each says its port, also one that ends at once.
    const windowsOf = async (port) => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).filter((t) => t.type === 'page' && t.url.endsWith('/public/index.html'));
    let list = [];
    await waitFor('one app that has a window', async () => {
      const ports = [...fs.readFileSync(logs).subarray(logged).toString().matchAll(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/g)].map((one) => one[1]);
      list = (await Promise.all(ports.map((port) => windowsOf(port).catch(() => [])))).flat();
      return mains().length === 1 && list.length;
    }, 30000);
    await sleep(1000);
    const pids = mains();
    const left = programsBefore.filter((pid) => isAlive(pid));
    const errors = [], page = await new Page(list[0], (text) => errors.push(text)).open();
    await page.waitFor('the list', LISTED, 30000);
    const asks = await page.eval("document.querySelector('.restore-bar-text')?.textContent || ''");
    const isNew = await page.eval("typeof TypedDrafts !== 'undefined'");
    await page.screenshot(path.join(out, 'atonce.png'));
    say('atonce: one app is there, it is the new version, and it offers the twenty', [...(pids.length === 1 ? [] : [`${pids.length} apps`]), ...(list.length === 1 ? [] : [`${list.length} windows`]), ...(isNew ? [] : ['it is the older one']),
      ...(/20 sessions/.test(asks) ? [] : [`it asks: ${asks}`]), ...left.map((pid) => `the program ${pid} still runs`), ...errors]);

    // Killed while it reopens them.
    await page.click('.restore-bar-btn--primary', 'Reopen');
    await waitFor('some of them to run', () => running(run).filter((p) => day.OPEN.includes(p.sessionId)).length >= 4, 20000);
    const some = running(run).filter((p) => day.OPEN.includes(p.sessionId)).length;
    page.ws.terminate();
    const [pid] = mains();
    try { process.kill(-pid, 'SIGKILL'); } catch { process.kill(pid, 'SIGKILL'); }
    await waitFor('it to end', () => !mains().length);
    await waitFor('the programs to end', () => !running(run).some((p) => day.OPEN.includes(p.sessionId)), 15000).catch(() => {});
    at = await start(run, app, { out });
    const again = await at.page.waitFor('the question', "document.querySelector('.restore-bar-text')?.textContent", 20000);
    await reopen(at);
    const inWindows = await Promise.all(at.app.pages.map((one) => one.eval('[...window._openSessions.keys()].sort().join()')));
    const text = await (await pageOf(at.app, day.PAUSED)).eval(`${screenOf(day.PAUSED)}.includes('stand-in ready')`);
    say(`atonce: killed with ${some} of them open again, it offers all twenty, in their windows`, [...(/20 sessions/.test(again) ? [] : [again]), ...differences(day.WINDOWS.map((ids) => [...ids].sort().join()).sort(), inWindows.sort()), ...(text ? [] : ['a session has no text'])]);
    note(`atonce: it says ${js((await at.page.eval(ASKED)))}`);
    await quitAll(at);
  }

  /** The CPU time of the app and all its programs so far, in ms. */
  function cpuOf(run) {
    let ticks = 0;
    for (const pid of fs.readdirSync('/proc').filter((name) => /^\d+$/.test(name))) {
      try {
        if (!fs.readFileSync(`/proc/${pid}/environ`, 'utf8').includes(`HOME=${run.home}`)) continue;
        const [utime, stime] = fs.readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' ').slice(11, 13).map(Number);
        ticks += utime + stime;
      } catch { /* it has just ended */ }
    }
    return ticks * 10;
  }
  const ON_SCREEN = `[document.getElementById('status-bar')?.innerText.replace(/\\s+/g, ' '), ...[...document.querySelectorAll('.has-news, [class*="-dot"]')].filter((el) => el.offsetParent).map((el) => el.id || el.className), ...${ASKED}]`;

  async function time(run) {
    if (process.platform !== 'linux') { console.log('NOTE time: not tried, it reads /proc'); return; }
    const app = path.join(run.root, 'app'), WATCH_MS = 32000;
    await quitAll(await fill(run));
    putVersion(oldDir, app);
    // So that all the older version makes once is there: what V8 made of it, and the text of all conversations for the search.
    const used = await start(run, app, { out });
    await sleep(18000);
    let before = 0;
    await waitFor('the older version to rest', async () => { const now = cpuOf(run), rests = now - before < 100; before = now; await sleep(2000); return rests; }, 120000);
    await quitAll(used);
    keep(run, 'old');
    for (const [name, from, isAgain] of [['older', oldDir], ['new, first', newDir], ['new, second', newDir, true], ['older', oldDir], ['new, first', newDir]]) {
      if (!isAgain) { putBack(run, 'old'); putVersion(from, app); }
      const began = Date.now(), at = await start(run, app, { out });
      const list = Date.now() - began, shown = new Map(), work = [];
      const early = cpuOf(run);
      let last = early, lastAt = Date.now(), quiet = list;
      while (Date.now() - began < WATCH_MS) {
        await sleep(500);
        const now = cpuOf(run), nowAt = Date.now(), share = (now - last) / (nowAt - lastAt);
        if (share > 0.1) quiet = nowAt - began;
        work.push(Math.round(share * 100));
        [last, lastAt] = [now, nowAt];
        for (const text of await at.page.eval(ON_SCREEN)) if (!shown.has(text)) shown.set(text, nowAt - began);
      }
      note(`${name}: list after ${list} ms, last work after ${quiet} ms, ${early} ms of CPU until then and ${last} ms in ${WATCH_MS / 1000} s; % of a core each half second: ${work.join(' ')}`);
      for (const [text, ms] of shown) console.log(`     ${ms} ms: ${text}`);
      await at.page.screenshot(path.join(out, `time-${name.replace(/\W+/g, '-')}.png`));
      await quitAll(at);
    }
  }

  /** Everything the app writes is on one small disk: without any room, and with 1 MB, which lets the window open. */
  async function full(run) {
    if (process.getuid?.() !== 0) { console.log('NOTE full: not tried, it needs root on Linux'); return; }
    await quitAll(await fill(run));
    const before = held(run);
    keep(run, 'old');
    for (const free of [0, 1e6]) {
      putBack(run, 'old');
      await onFullDisk(run, free, before);
    }
  }

  async function onFullDisk(run, free, before) {
    const what = `full, ${free / 1e6} MB left`;
    const disk = path.join(run.root, 'disk'), places = { data: run.data, userData: run.userData };
    const bytes = Object.values(places).reduce((sum, dir) => sum + Number(execFileSync('du', ['-sb', dir], { encoding: 'utf8' }).split('\t')[0]), 0);
    fs.mkdirSync(disk, { recursive: true });
    execFileSync('mount', ['-t', 'tmpfs', '-o', `size=${Math.ceil(bytes * 1.02 + 3e7)}`, 'tmpfs', disk]);
    try {
      for (const [name, dir] of Object.entries(places)) { fs.cpSync(dir, path.join(disk, name), { recursive: true }); execFileSync('mount', ['--bind', path.join(disk, name), dir]); }
      const filler = path.join(disk, 'filler');
      const fd = fs.openSync(filler, 'w');
      try { for (;;) fs.writeSync(fd, Buffer.alloc(4096)); } catch { /* full */ } finally { fs.closeSync(fd); }
      if (free) fs.truncateSync(filler, fs.statSync(filler).size - free);
      const app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log'), appDir: newDir, inspect: true });
      await sleep(9000);
      const pages = await app.targets().then((list) => list.length).catch(() => 0);
      let isTyped = false;
      if (pages) {
        const [page] = await app.windows(pages);
        note(`${what}: it says ${js(await page.eval(ASKED))}`);
        await field(page, `showNewSessionDialog({ projectPath: ${js(run.f1)} })`, '.sp-first-message');
        await write(page, '.sp-first-message', 'Count the stones');
        isTyped = true;
        await sleep(1000);
        await page.screenshot(path.join(out, 'full.png'));
      } else note(`${what}: no window, it waits for room`);
      await app.kill();
      fs.rmSync(filler);
      const at = await start(run, newDir, { out });
      await sleep(3000);
      const text = await field(at.page, `showNewSessionDialog({ projectPath: ${js(run.f1)} })`, '.sp-first-message');
      if (isTyped) note(`${what}: after a kill the text that was typed then is ${text ? 'there' : 'gone'}`);
      const store = await storeOf(at.page);
      const errors = at.app.takeErrors();
      await quitAll(at);
      say(`${what}, and then room again: nothing is lost`, [...errors, ...kept(before, held(run)), ...(store.filePanelWidth === '612' ? [] : ['the store of the pages is empty'])]);
    } finally {
      await run.app.kill().catch(() => {});
      for (const dir of [...Object.values(places), disk]) try { execFileSync('umount', ['-l', dir]); } catch { /* it was not mounted */ }
    }
  }

  return { texts, atonce, full, time };
}

module.exports = { partsOf };
