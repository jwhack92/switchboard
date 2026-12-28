#!/usr/bin/env node
'use strict';

// The two things a user feels every day, in the REAL app and in several checkouts of it:
// how long until the window shows the list, and how long until a press does something.
//
//   node scripts/bench/day-start.js --against <folder> [options]
//   on Linux without a screen: xvfb-run -a -s "-screen 0 1920x1200x24 -noreset" node ...
//
//   --against <dir>   an earlier version: a checkout with its own npm ci and `npm run bundle:codemirror`; may be there several times
//   --app <dir>       the later one (default: this folder)
//   --data <file>     where the data folder is noted. It is made when the file is not there, and used
//                     again when it is: making it takes a minute. Without it, it is deleted at the end.
//   --visit           --app opens the made data once more before it is measured: after a change of what it keeps between two starts
//   --only <part>     start, idle, press; several with commas
//   --runs 3          of each part and version, in turn, so that a computer that gets slower slows all
//   --idle-seconds 60 how long nothing is done after the list stands
//   --presses 10      of each kind
//   --only-press <names>  some of the presses, with a ; between them
//   --stacks          the idle part once, and who set each timer, read each file and started each program
//   --profile <dir>   processor profiles: of main for start and idle, of the first window for each press
//   --json <file>     all numbers
//
// The data is that of real-data.js: 3,000 sessions in 60 folders and projects, 20 schedules,
// and 2,000 notes in three knowledge folders. This version makes it, then each version
// opens it once, and what is there then is put back before each start of it.
// A press is a real mouse click or key; its time runs from the event to the first frame that
// shows what it opens. Five windows are open then. A session is a stand-in for claude.
//
// Not a test: it judges nothing.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { App, waitFor, sleep } = require('../smoke/app');
const { cleanUp } = require('../smoke/run-folder');
const { makeRun, start, quit, settled, LISTED } = require('../upgrade/start');
const real = require('../upgrade/real-data');
const { pageProbeText } = require('./page-probe');
const { createProfiler } = require('./profiler');
const { summarize } = require('./numbers');

const REPO = path.join(__dirname, '..', '..');
const q = JSON.stringify;
const PARTS = ['start', 'idle', 'press'];
const NOTES = 2000;

function parse(argv) {
  const options = { against: [], app: REPO, data: null, visit: false, only: PARTS.join(), runs: 3, 'idle-seconds': 60, presses: 10, 'only-press': null, stacks: false, profile: null, json: null };
  for (let i = 0; i < argv.length; i++) {
    const name = argv[i].replace(/^--/, '');
    if (!(name in options)) throw new Error(`unknown option ${argv[i]}`);
    if (['stacks', 'visit'].includes(name)) { options[name] = true; continue; }
    const value = argv[++i];
    if (value === undefined) throw new Error(`--${name} needs a value`);
    if (name === 'against') options.against.push(path.resolve(value));
    else options[name] = typeof options[name] === 'number' ? Number(value) : name.startsWith('only') ? value : path.resolve(value);
  }
  options.only = options.only.split(',');
  const wrong = options.only.find((part) => !PARTS.includes(part));
  if (wrong) throw new Error(`--only can be: ${PARTS.join(', ')}; not ${wrong}`);
  return options;
}

const from = Date.now();
const say = (text) => console.log(`${String(Math.round((Date.now() - from) / 1000)).padStart(5)} s  ${text}`);

// --- The data ---

function writeNotes(run) {
  const words = 'tide lamp rope hull crate gate mast chart crew storm anchor signal keel cargo buoy deck'.split(' ');
  run.notes = ['harbor-book', 'ship-log', 'papers'].map((name) => path.join(run.root, 'work', name));
  for (let n = 0; n < NOTES; n++) {
    const file = path.join(run.notes[n % 3], `part ${n % 24}`, `${words[n % 16]} ${n}.md`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const links = [3, 48, 600].map((step) => `[[${words[(n + step) % NOTES % 16]} ${(n + step) % NOTES}]]`).join(', ');
    const body = Array.from({ length: 6 + n % 20 }, (_, i) => `The ${words[(n + i) % 16]} of the ${words[(n * 3 + i) % 16]} is looked at each day, and what is seen there is written down.`).join('\n\n');
    fs.writeFileSync(file, `# About the ${words[n % 16]} ${n}\n\nSee ${links}.\n\n## What is known\n\n${body}\n`);
  }
}

function makeRepositories(run) {
  for (const [key, dir] of Object.entries(run.folders)) {
    if (key === real.GONE) continue;
    const git = (...args) => execFileSync('git', ['-c', 'user.name=Bench', '-c', 'user.email=bench@example.invalid', '-c', 'gc.auto=0', ...args], { cwd: dir, env: run.env, stdio: 'pipe' });
    git('init', '-q');
    for (let i = 0; i < 30; i++) { fs.mkdirSync(path.join(dir, 'lib'), { recursive: true }); fs.writeFileSync(path.join(dir, 'lib', `part-${i}.js`), `exports.part = ${i};\n`.repeat(20)); }
    git('add', '.');
    git('commit', '-q', '-m', 'Open the harbor');
    for (let i = 0; i < 6; i++) fs.appendFileSync(path.join(dir, 'lib', `part-${i}.js`), '// one more line\n');
  }
}

/** The setting as the folder picker writes it. Only while no app runs. */
function chooseNotes(run) {
  const code = `const db = require(${q(path.join(REPO, 'db.js'))}); db.setSetting('knowledgeFolders', ${q(run.notes)}); db.closeDb();`;
  const done = spawnSync(require('electron'), ['-e', code], { cwd: REPO, env: { ...run.env, SWITCHBOARD_DATA_DIR: run.data, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8' });
  if (done.status) throw new Error(done.stderr);
}

const KEPT = ['home', 'userData'];
const copyOf = (run, label, key) => path.join(run.root, `kept-${label}-${key}`);
function keep(run, label) {
  for (const key of KEPT) { fs.rmSync(copyOf(run, label, key), { recursive: true, force: true }); execFileSync('cp', ['-a', run[key], copyOf(run, label, key)]); }
}
function putBack(run, label) {
  for (const key of KEPT) { fs.rmSync(run[key], { recursive: true, force: true }); execFileSync('cp', ['-a', copyOf(run, label, key), run[key]]); }
}

async function makeData(run) {
  real.writeFiles(run);
  writeNotes(run);
  makeRepositories(run);
  say('the files are written');
  let at = await start(run, REPO, { out: run.root });
  await waitFor('all sessions', async () => (await at.page.eval('cachedAllProjects.flatMap((p) => p.sessions).length')) >= real.COUNT - 200, 90000);
  await real.use(at.page, run);
  await sleep(1500);
  await quit(at);
  real.age(run);
  chooseNotes(run);
  keep(run, 'made');
  say('the data is made');
}

/** Each version reads the folder in its own way the first time. What it leaves is what its later starts find. */
async function firstVisit(run, dir, label) {
  putBack(run, 'made');
  const at = await start(run, dir, { out: run.root });
  await at.page.waitFor('the list', LISTED, 60000);
  await sleep(25000); // the search of whole conversations begins 15 s after the start, the backup after 20
  await waitFor('a quiet processor', async () => {
    const used = async () => (await at.main.value(`process.mainModule.require('electron').app.getAppMetrics().reduce((sum, p) => sum + p.cpu.cumulativeCPUUsage, 0)`));
    const before = await used();
    await sleep(3000);
    return await used() - before < 0.3;
  }, 90000).catch((err) => say(`NOTE ${err.message}`));
  if (dir === REPO) await settled(run);
  await quit(at);
  keep(run, label);
  say(`${label}: opened once`);
}

// --- One start ---

const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

async function launch(run, version, { click, profile = null, stacks = false, idleMs = 60000 }) {
  putBack(run, version.label);
  const file = path.join(run.root, 'start.json');
  fs.rmSync(file, { force: true });
  const env = { ...run.env, BENCH_START_FILE: file, BENCH_IDLE_MS: String(idleMs), ...(profile && { BENCH_PROFILE: profile }), ...(click && { BENCH_CLICK: '1' }), ...(stacks && { BENCH_STACKS: '1' }) };
  const startedAt = Date.now();
  const app = run.app = new App({ env, userData: run.userData, appDir: version.dir, logFile: path.join(run.root, 'app.log'), extraArgs: ['--require', path.join(__dirname, 'day-start-probe.js')] });
  const until = async (name, ms) => {
    const marks = await waitFor(name, () => {
      if (app.exit) return { ended: true };
      const now = read(file);
      return (now[name] || now.looks[name]) && now;
    }, ms);
    if (marks.ended) app.assertRunning();
    return marks;
  };
  return { app, until, startedAt };
}

const sum = (list) => list.reduce((a, b) => a + b, 0);
/** How much of each kind the processes of a look have used, and own. */
const used = (look, type) => look.processes.filter((p) => p.type === type);

async function endApp(run, app) {
  await app.kill();
  run.app = null;
  await sleep(300);
}

/** Where the profile of main goes, with --profile. */
function profileOf(options, version, name) {
  if (!options.profile) return null;
  fs.mkdirSync(options.profile, { recursive: true });
  return path.join(options.profile, `${version.label}-${name}-main.cpuprofile`);
}

async function measureStart(run, version, add, options) {
  const { app, until, startedAt } = await launch(run, version, { click: true, profile: profileOf(options, version, 'start') });
  const marks = await until('drawn', 40000);
  await sleep(200);
  const { looks: { drawn } } = marks;
  const since = (at) => at - startedAt;
  add('start', 'the window is made', 'ms', since(marks.windowMade));
  add('start', 'the list stands', 'ms', since(marks.list));
  add('start', 'the first session takes the click', 'ms', since(marks.taken));
  add('start', 'the session is drawn', 'ms', since(marks.drawn));
  add('start', 'main, processor until then', 'ms', sum(used(drawn, 'Browser').map((p) => p.cpuMs)));
  add('start', 'main, own memory then', 'MB', sum(used(drawn, 'Browser').map((p) => p.ownMb)));
  add('start', 'first window, processor until then', 'ms', sum(used(drawn, 'Tab').map((p) => p.cpuMs)));
  add('start', 'first window, own memory then', 'MB', sum(used(drawn, 'Tab').map((p) => p.ownMb)));
  for (const [name, ms] of Object.entries(drawn.threads)) if (ms > 20) add('start', `threads of main: ${name}`, 'ms', ms);
  add('start', 'main stands still, together', 'ms', sum(drawn.pauses.map((p) => p.ms)));
  add('start', 'main stands still, longest', 'ms', Math.max(0, ...drawn.pauses.map((p) => p.ms)));
  await endApp(run, app);
}

async function measureIdle(run, version, add, options) {
  const { app, until, startedAt } = await launch(run, version, { click: false, profile: profileOf(options, version, 'idle'), stacks: options.stacks, idleMs: options['idle-seconds'] * 1000 });
  const marks = await until('minute', options['idle-seconds'] * 1000 + 40000);
  const { looks: { list, minute } } = marks;
  add('start', 'the list stands, without a click', 'ms', marks.list - startedAt);
  for (const [type, name] of [['Browser', 'main'], ['Tab', 'first window']]) {
    add('idle', `${name}, processor`, 'ms', sum(used(minute, type).map((p) => p.cpuMs)) - sum(used(list, type).map((p) => p.cpuMs)));
    add('idle', `${name}, own memory after it`, 'MB', sum(used(minute, type).map((p) => p.ownMb)));
  }
  for (const name of new Set([...Object.keys(minute.threads), ...Object.keys(list.threads)])) {
    const ms = (minute.threads[name] || 0) - (list.threads[name] || 0);
    if (ms > 20) add('idle', `threads of main: ${name}`, 'ms', ms);
  }
  add('idle', 'main reads', 'MB', minute.io.mb - list.io.mb);
  add('idle', 'main reads, calls', '', minute.io.calls - list.io.calls);
  const pauses = minute.pauses.filter((p) => p.at > list.at);
  add('idle', 'main stands still, together', 'ms', sum(pauses.map((p) => p.ms)));
  add('idle', 'main stands still, longest', 'ms', Math.max(0, ...pauses.map((p) => p.ms)));
  const total = (what) => sum(Object.values(minute.counts[what])) - sum(Object.values(list.counts[what]));
  add('idle', 'questions of the page', '', total('asked'));
  add('idle', 'messages to the page', '', total('told'));
  add('idle', 'programs started, from the start on', '', sum(Object.values(minute.counts.programs)));
  version.idle = { list, minute, startedAt, loaded: marks.loaded };
  await endApp(run, app);
}

// --- The presses ---

/** In the page, beside page-probe.js. */
function pressPart() {
  const probe = window.__bench;
  probe.shown = (selector) => [...document.querySelectorAll(selector)].some((el) => el.getClientRects().length > 0);
  probe.rows = () => [...document.querySelectorAll('#sidebar-content .session-item[data-session-id]')].filter((el) => el.getClientRects().length).map((el) => el.dataset.sessionId);
}

async function measurePress(run, version, add, options) {
  const { app, until } = await launch(run, version, { click: true });
  await until('drawn', 40000);
  const [page] = await app.windows(1);
  for (let n = 2; n <= real.WINDOWS.length; n++) { await page.eval('window.api.newWindow() && 0'); await app.windows(n); }
  for (const one of app.pages) await one.waitFor('the list', LISTED, 30000);
  await sleep(20000); // what a start does by itself is over
  await page.value(pageProbeText);
  await page.value(`(${pressPart})()`);
  const profiler = createProfiler(options.profile && path.join(options.profile, version.label));

  const wants = (name) => !options['only-press'] || options['only-press'].split(';').includes(name);
  /** act: does the press with the real mouse or keys; event: the kind that starts the clock. test: code for the page. */
  async function press(name, { event, act, test, after }) {
    await page.value(`__bench.after(${q(event)}, () => (${test}), 4000)`);
    await act();
    const ms = await page.eval('__bench.waiting', 5000).catch(async (err) => { throw new Error(`${err.message.split('\n')[0]}; on screen: ${await page.value('document.body.innerText.replace(/\\s+/g, " ").slice(-300)')}`); });
    if (wants(name)) add('press', name, 'ms', ms);
    if (after) await after();
    await sleep(350);
  }
  const click = (selector) => page.click(selector);
  const tab = (name) => `.sidebar-tab[data-tab="${name}"]`;
  const letter = (key, modifiers = 0) => page.key(key, { code: `Key${key.toUpperCase()}`, keyCode: key.toUpperCase().charCodeAt(0), modifiers, ...(modifiers ? {} : { text: key }) });
  const many = async (names, body) => {
    if (!names.some(wants)) return;
    try {
      if (options.profile) await profiler.begin('page', page);
      for (let i = 0; i < options.presses; i++) await body(i);
    } catch (err) { say(`NOTE ${version.label}, ${names[0]}: ${err.message.split('\n')[0]}`); }
    if (options.profile) await profiler.end(names[0].replace(/\W+/g, '-'));
    await page.value(`document.querySelector('${tab('sessions')}').click()`);
    await sleep(500);
  };

  const part = await page.value('__bench.rowPart()');
  // What is in the list of both versions: the pinned ones.
  const pinned = (await page.value('__bench.rows()')).filter((id) => real.STARRED.map(real.id).includes(id)).slice(1, options.presses + 1);
  const row = (id) => `#sidebar-content .session-item[data-session-id="${id}"] ${part}`;
  let next = 0;
  const openSession = async (name) => { const id = pinned[next++ % pinned.length]; await press(name, { event: 'click', act: () => click(row(id)), test: `__bench.showsText(${q(id)})` }); };
  const [OPEN, SWITCH] = ['a session is opened', 'an open session is gone to'];
  // The other parts need open sessions, whichever of them are asked for.
  if (options.profile) await profiler.begin('page', page);
  for (const _ of pinned) await openSession(OPEN);
  if (options.profile) await profiler.end('open');
  await many([SWITCH], () => openSession(SWITCH));

  await many(['the tab Projects'], () => press('the tab Projects', { event: 'click', act: () => click(tab('projects')), test: `__bench.shown('#projects-content > *')`, after: async () => { await click(tab('sessions')); await sleep(200); } }));
  await many(['back to the tab Sessions'], async () => {
    await click(tab('projects'));
    await sleep(400);
    await press('back to the tab Sessions', { event: 'click', act: () => click(tab('sessions')), test: `__bench.rows().length > 0` });
  });
  await many(['the grid'], () => press('the grid', { event: 'keydown', act: async () => {
    const key = await page.value('!!window.SidebarModel') ? 'G' : 'g'; // the earlier version looks for the small letter
    await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code: 'KeyG', windowsVirtualKeyCode: 71, modifiers: 10 });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'G', code: 'KeyG', windowsVirtualKeyCode: 71, modifiers: 10 });
  }, test: `__bench.shown('.grid-card')`, after: async () => { await page.value('toggleGridView()'); await sleep(500); } }));
  await many(['Git of a project'], async (i) => {
    if (!i) {
      await page.value(`document.querySelector('${tab('projects')}').click()`);
      await sleep(500);
      await page.eval(`(() => { const p = cachedProjectTreeAll.projects.find((p) => p.name === 'Work 6'); selectProject(p.id, { tab: 'overview' }); })()`);
    }
    await page.waitFor('the project', `__bench.shown('.ws-tab[data-tab="git"]')`);
    await press('Git of a project', { event: 'click', act: () => click('.ws-tab[data-tab="git"]'), test: `__bench.shown('.git-file-row')`, after: async () => { await click('.ws-tab[data-tab="overview"]'); await sleep(300); } });
  });
  await many(['the search, four letters'], async () => {
    await click('#search-input');
    await press('the search, four letters', { event: 'keydown', act: async () => { for (const ch of 'tide') await letter(ch); }, test: `searchMatchIds !== null && document.getElementById('search-input').value === 'tide' && __bench.rows().length > 0`, after: async () => { await page.value(`document.getElementById('search-clear').click()`); await sleep(400); } });
  });
  await many(['the tab Memory'], () => press('the tab Memory', { event: 'click', act: () => click(tab('memory')), test: `__bench.shown('#memory-content .memory-item, #memory-content .project-header')`, after: async () => { await sleep(300); await click(tab('sessions')); await sleep(200); } }));
  // The version of before has no kinds.
  const kind = (name) => page.value(`void document.querySelector('#note-kinds [data-kind="${name}"]')?.click()`);
  await many(['an agent file'], async (i) => {
    if (!i) { await click(tab('memory')); await kind('memory'); await sleep(1500); }
    const files = await page.value(`[...document.querySelectorAll('#memory-content .memory-item')].filter((el) => el.getClientRects().length && /CLAUDE/.test(el.dataset.filepath)).map((el) => el.dataset.filepath)`);
    // Those of the folders: each has a heading of its own.
    const heads = files.map((file) => ({ file, head: /^# (About \d+)/.exec(fs.readFileSync(file, 'utf8'))?.[1] })).filter(({ head }) => head);
    if (!heads.length) throw new Error('no file to open');
    const { file, head } = heads[i % heads.length];
    await press('an agent file', { event: 'click', act: () => click(`#memory-content .memory-item[data-filepath="${file}"] .session-summary`), test: `__bench.shown('#memory-viewer') && document.getElementById('memory-viewer').textContent.includes(${q(head)})` });
  });
  await many(['a note of a knowledge folder'], async (i) => {
    if (!i) {
      await click(tab('memory'));
      await kind('kb');
      await sleep(1500);
      const groups = `[...document.querySelectorAll('#memory-content .project-header[aria-expanded="false"]')].filter((el) => /harbor-book|part 0/.test(el.textContent) && el.getClientRects().length)`;
      if (!await page.value(`document.body.textContent.includes('harbor-book')`)) throw new Error('this version has no notes');
      for (let n = 0; n < 3; n++) { await page.value(`void ${groups}[0]?.click()`); await sleep(300); }
    }
    const file = path.join(run.notes[0], 'part 0', '');
    const files = await page.value(`[...document.querySelectorAll('#memory-content .memory-item')].filter((el) => el.getClientRects().length && el.dataset.filepath.includes('harbor-book')).map((el) => el.dataset.filepath)`);
    if (!files.length) throw new Error(`no note is shown, for instance of ${file}`);
    const one = files[i % files.length];
    const title = path.basename(one, '.md');
    await press('a note of a knowledge folder', { event: 'click', act: () => click(`#memory-content .memory-item[data-filepath="${one}"] .session-summary`), test: `__bench.shown('#memory-viewer') && document.getElementById('memory-viewer').textContent.includes(${q(`About the ${title}`)}) && document.getElementById('memory-viewer').textContent.includes('What is known')` });
  });
  const errors = app.takeErrors();
  if (errors.length) say(`NOTE ${version.label}: ${errors.length} errors, the first: ${errors[0].split('\n')[0]}`);
  await endApp(run, app);
}

// --- All of it ---

const commitOf = (dir) => { try { return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim(); } catch { return path.basename(dir); } };

function table(versions) {
  const names = new Map();
  for (const { numbers } of versions) for (const [key, one] of numbers) if (!names.has(key)) names.set(key, one);
  const lines = [`${''.padEnd(56)}${versions.map((v) => v.label.padStart(26)).join('')}`];
  for (const [key, { group, name, unit }] of [...names].sort((a, b) => PARTS.indexOf(a[1].group) - PARTS.indexOf(b[1].group))) {
    lines.push(`${`${group}: ${name}${unit ? `, ${unit}` : ''}`.padEnd(56)}${versions.map((v) => {
      const s = summarize(v.numbers.get(key)?.samples || []);
      return (s ? `${s.median.toFixed(0)} (${s.min.toFixed(0)} to ${s.max.toFixed(0)})` : '–').padStart(26);
    }).join('')}`);
  }
  return lines;
}

async function main() {
  const options = parse(process.argv.slice(2));
  const versions = [...options.against, options.app].map((dir) => ({ dir, label: commitOf(dir), numbers: new Map(), rounds: [] }));
  versions.forEach((v, i) => { if (versions.findIndex((o) => o.label === v.label) !== i) v.label += `-${i}`; });
  let run;
  const again = options.data && fs.existsSync(options.data);
  try {
    if (again) {
      run = read(options.data);
      for (const name of ['DISPLAY', 'XAUTHORITY']) run.env[name] = process.env[name]; // the screen is one of this run
    }
    else {
      run = makeRun(real.FOLDERS);
      await makeData(run);
    }
    run.visited ||= [];
    if (options.visit) run.visited = run.visited.filter((dir) => dir !== options.app);
    for (const v of versions) if (!run.visited.includes(v.dir)) { await firstVisit(run, v.dir, v.label); run.visited.push(v.dir); (run.labels ||= {})[v.dir] = v.label; }
    for (const v of versions) if (run.labels[v.dir] !== v.label) v.label = run.labels[v.dir]; // a later commit of the same folder
    if (options.data) fs.writeFileSync(options.data, JSON.stringify({ ...run, app: null }));
    for (let i = 0; i < (options.stacks ? 1 : options.runs); i++) {
      for (const v of versions) {
        const round = { load: os.loadavg()[0], numbers: {} };
        v.rounds.push(round);
        const add = (group, name, unit, value) => {
          const key = `${group}: ${name}`;
          if (!v.numbers.has(key)) v.numbers.set(key, { group, name, unit, samples: [] });
          v.numbers.get(key).samples.push(value);
          (round.numbers[key] ||= []).push(value);
        };
        say(`${v.label}: run ${i + 1}, load of the computer ${round.load.toFixed(1)}`);
        if (options.only.includes('start')) await measureStart(run, v, add, options);
        if (options.only.includes('idle')) await measureIdle(run, v, add, options);
        if (options.only.includes('press')) await measurePress(run, v, add, options);
      }
      if (options.json) fs.writeFileSync(options.json, JSON.stringify(versions.map((v) => ({ ...v, numbers: Object.fromEntries(v.numbers) })), null, 1));
    }
    console.log(`\n${os.cpus().length} processors. The middle (lowest to highest) of ${options.runs} runs\n${table(versions).join('\n')}`);
  } catch (err) {
    try { console.log(fs.readFileSync(path.join(run.root, 'app.log'), 'utf8').split('\n').slice(-15).join('\n')); } catch {}
    throw err;
  } finally { if (run) { if (options.data) await run.app?.kill?.(); else await cleanUp(run); } }
}

main().then(() => process.exit(0), (err) => { console.log(`FAIL ${err.stack}`); process.exit(2); });
