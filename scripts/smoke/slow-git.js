'use strict';

// `npm run smoke -- --slow-git [--quarter 1] [--rest <seconds>] [--calls] [--seconds 0.8]`: the app where each start of git takes
// most of a second, as on a computer whose security scanner looks at each program. Linux only.
//
// Goes through all that asks git, and prints for each how many gits that took, how many of them one after the
// other, how long until there was something to see, until it was right, and until the last git had ended. The times say something about the
// app and not about the computer: with a git that sleeps, nearly all of it is waiting for git.
// Not a part of --all: how long it takes is the point of it. Only `menus` is, what a menu says that is
// opened before git has answered: that hangs on the wiring of four files.
//
//   --quarter   only 1: the start and what looks, 2: commit, fetch and bring in, 3: merges, or 4: new worktrees
//   --rest      how long the list is watched at rest (20)
//   --calls     each call, with its arguments and who asked for it; also in <out>/slow-git.json
//   --seconds   what each git waits before it begins (0.8)

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { encodeProjectPath } = require('../../encode-project-path');
const { App, waitFor, sleep } = require('./app');
const { row, openOlder, says, running, createChecks } = require('./checks');
const { makeTranscript } = require('./transcripts');
const { slowGit, shapeOf } = require('./git-wrapper');

const js = JSON.stringify;
const COUNT = 12;
const TREES = Array.from({ length: COUNT }, (_, i) => `tree${String(i + 1).padStart(2, '0')}`);
const SESSIONS = TREES.map((project, i) => ({ id: `5c${String(i).padStart(2, '0')}1111-1111-4111-8111-111111111111`, project, title: `Berth ${i + 1}` }));
const WAIT_MS = 25_000;
const MENUS = 5;
const QUIET_MS = 1500; // so long no git runs and none starts: it is over
const numberAfter = (name, otherwise) => (process.argv.includes(name) ? Number(process.argv[process.argv.indexOf(name) + 1]) : otherwise);

function fill(run) {
  if (process.platform !== 'linux') throw new Error('--slow-git runs on Linux only');
  const real = execFileSync('sh', ['-c', 'command -v git'], { env: run.env }).toString().trim();
  run.real = real;
  const git = (dir, ...args) => execFileSync(real, args, { cwd: dir, env: run.env, stdio: 'pipe' }).toString().trim();
  run.git = git;
  const commit = (dir, name, message, text = `${name}\n`) => {
    fs.writeFileSync(path.join(dir, name), text);
    git(dir, 'add', '.');
    git(dir, 'commit', '-q', '-m', message);
  };
  run.commit = commit;
  git(run.home, 'config', '--global', 'user.name', 'Smoke');
  git(run.home, 'config', '--global', 'user.email', 'smoke@example.invalid');
  const { harbor, origin, far } = run;
  git(harbor, 'init', '-q', '-b', 'main');
  for (let i = 0; i < 5; i += 1) fs.writeFileSync(path.join(harbor, `boat${i}.js`), Array.from({ length: 40 }, (_, n) => `const plank${n} = ${n};`).join('\n') + '\n');
  commit(harbor, 'README.md', 'Open the harbor');
  git(origin, 'init', '-q', '--bare', '-b', 'main');
  git(harbor, 'remote', 'add', 'origin', origin);
  git(harbor, 'push', '-q', 'origin', 'main');
  for (const [i, name] of TREES.entries()) {
    git(harbor, 'worktree', 'add', '-q', '-b', `claude/${name}`, run[name], 'main');
    commit(run[name], `${name}.js`, `Work on ${name}`);
    const session = SESSIONS[i];
    const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(run[name]));
    fs.mkdirSync(dir, { recursive: true });
    const edit = (id, file) => [
      ['assistant', [{ type: 'tool_use', id, name: 'Edit', input: { file_path: file, old_string: 'a', new_string: 'b' } }]],
      ['user', [{ type: 'tool_result', tool_use_id: id, content: 'The file was updated.' }]],
    ];
    fs.writeFileSync(path.join(dir, `${session.id}.jsonl`), makeTranscript({ sessionId: session.id, cwd: run[name], title: session.title, startMs: Date.now() - 3600000,
      blocks: [...edit(`toolu_${i}_1`, path.join(run[name], 'boat1.js')), ...edit(`toolu_${i}_2`, path.join(run[name], 'boat2.js'))] }));
  }
  // Two files changed and one new, in the first worktree.
  const first = run[TREES[0]];
  for (const name of ['boat1.js', 'boat2.js']) fs.writeFileSync(path.join(first, name), fs.readFileSync(path.join(first, name), 'utf8').replace('plank7 = 7', 'plank7 = 77'));
  fs.writeFileSync(path.join(first, 'new.txt'), 'one\ntwo\n');
  git(far, 'clone', '-q', origin, '.');
  commit(far, 'tide.js', 'Read the tide', 'let tide = 1;\n');
  git(far, 'push', '-q', 'origin', 'main');
  fs.mkdirSync(path.join(run.home, '.claude', 'sessions'), { recursive: true });
  run.gits = slowGit({ dir: path.join(run.root, 'gits'), bin: run.bin, real, seconds: numberAfter('--seconds', 0.8) });
  Object.assign(run.env, run.gits.env);
}

async function runChecks(run, out, results, part = numberAfter('--quarter', 0)) {
  let app = null;
  let page = null;
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });
  const { gits } = run;
  const rows = [];
  const first = run[TREES[0]];

  /** Until no git runs, and none has begun for a while. */
  async function quiet(from) {
    await waitFor('all gits to end', () => {
      const calls = gits.calls().filter((call) => call.from >= from);
      const last = Math.max(from, ...calls.map((call) => call.to ?? Infinity));
      return Date.now() - last > QUIET_MS;
    }, WAIT_MS);
  }
  /** act() is the click; sees and right: what the page says then, as expressions, or functions. */
  async function measure(name, act, { sees, right = sees }) {
    await quiet(Date.now() - 1);
    const from = Date.now();
    const times = {};
    const ask = (what) => (typeof what === 'function' ? what() : page.eval(what));
    await act();
    for (const [key, what] of [['sees', sees], ['right', right]]) {
      await waitFor(`${name}: ${key}`, () => ask(what), WAIT_MS);
      times[key] = Date.now() - from;
    }
    await quiet(from);
    const calls = gits.calls().filter((call) => call.from >= from);
    rows.push({ name, ...times, over: calls.length ? Math.max(...calls.map(({ to }) => to)) - from : 0, ...shapeOf(calls), calls: calls.map(({ from: at, to, ...call }) => ({ at: Math.round(at - from), ms: Math.round(to - at), ...call })) });
  }
  const find = (name) => `[...document.querySelectorAll('button')].filter((one) => one.offsetParent && !one.disabled && one.getAttribute('aria-disabled') !== 'true' && (one.getAttribute('aria-label') || one.textContent) === ${js(name)}).at(-1)`;
  const press = async (name) => {
    await page.waitFor(`"${name}"`, `!!${find(name)}`, WAIT_MS);
    await page.eval(`${find(name)}.click()`);
  };
  const text = (selector, words) => `[...document.querySelectorAll(${js(selector)})].some((one) => one.offsetParent && one.textContent.includes(${js(words)}))`;
  const menuHas = (label) => `[...document.querySelectorAll('.ctx-menu .ctx-label')].some((one) => one.textContent === ${js(label)})`;
  const inMenu = async (label) => {
    await page.waitFor(`"${label}" in the menu`, menuHas(label), WAIT_MS);
    await page.eval(`[...document.querySelectorAll('.ctx-menu .ctx-item')].find((one) => one.querySelector('.ctx-label')?.textContent === ${js(label)}).click()`);
  };
  const projectOf = async (name, folder) => {
    const made = await page.eval(`window.api.createProject({ name: ${js(name)}, folders: [{ path: ${js(folder)}, mode: 'in-place' }] })`, WAIT_MS);
    if (made.error) throw new Error(made.error);
    await page.eval('loadProjects()', WAIT_MS);
    return made.id || made.project?.id;
  };
  const start = async () => {
    app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log'), inspect: true });
    [page] = await app.windows(1);
  };
  // Each quarter in an app of its own, so that all can run at the same time.
  const quarter = part;
  const before = results.length; // with --all others were before
  const isIn = (n) => !quarter || quarter === n;
  const step = async (n, name, body) => { if (isIn(n) && !results.slice(before).some(({ outcome }) => outcome === 'FAIL')) await check(name, body); };
  const refresh = () => page.eval(`GitPageMenu.actions().find((one) => one.id === 'git-refresh').run(); 1`);
  const isOver = '!document.querySelector(".gl-dialog, .wt-new, .attempts-dialog")';

  await step(quarter, quarter === MENUS ? 'the app starts for a slow git' : 'twelve sessions run in worktrees', async () => {
    await start();
    await page.eval('window.api.mergeSetting("global", { keepSessionsRunning: true })');
    await openOlder(page);
    for (const session of quarter === MENUS ? [] : SESSIONS) {
      await page.click(`${row(session)} .session-summary`, session.title);
      await says(page, session.id, 'stand-in ready', 25000);
    }
  });

  await step(1, 'they go on over a quit, and the start asks git for little', async () => {
    const main = await app.main();
    await main.send('Runtime.evaluate', { expression: `process.mainModule.require('electron').app.quit()` });
    main.ws.terminate();
    app.pages = [];
    await waitFor('the app to end', () => app.exit, 15000);
    if (running(run).length !== COUNT) throw new Error(`${running(run).length} sessions went on`);
    gits.on();
    await measure('Start, 12 sessions in worktrees', start, { sees: `!!document.querySelector('.session-item')`, right: `window._openSessions?.size === ${COUNT}` });
    await picture();
  });

  await step(1, 'the list at rest starts no git', async () => {
    const seconds = numberAfter('--rest', 20);
    await measure(`The list at rest, ${seconds} s`, () => sleep(seconds * 1000), { sees: 'true' });
    const { count } = rows.at(-1);
    if (count) throw new Error(`${count} gits`);
  });

  let project = null;
  await step(quarter, 'a project of one of the worktrees', async () => {
    gits.off();
    project = await projectOf('Smoke tree', first);
    await page.click('.sidebar-tab[data-tab="projects"]', 'the Projects tab');
    await sleep(QUIET_MS);
    gits.on();
  });

  await step(1, 'the Git tab', async () => {
    await measure('Changes', () => page.eval(`selectProject(${js(project)}, { tab: 'git' }); 1`), {
      sees: 'document.querySelectorAll(".git-file-row").length === 3',
      right: `!!window.BranchBehind.fetchState() && document.querySelectorAll('.gd-code').length > 0`,
    });
    await picture();
    await measure('Changes, Refresh', refresh, { sees: `!gitTabState(${js(project)}).reading` });
    await sleep(10_500); // what was seen of the list counts for ten seconds
    await measure('One diff, later', () => page.eval(`window.api.getProjectGitDiff(${js(project)}, ${js(first)}, 'boat1.js').then((one) => { window.smokeDiff = one; }); 1`), { sees: 'window.smokeDiff?.diff?.includes("plank7 = 77")' });
    await measure('History', () => page.click('#git-workspace-history-tab', 'History'), { sees: text('#git-workspace-view', `Work on ${TREES[0]}`) });
    await measure('History, one commit', () => page.eval(`[...document.querySelectorAll('.gg-row')].find((one) => one.textContent.includes('Work on ${TREES[0]}')).click()`), { sees: `!!document.querySelector('.gg-files .gg-file')`, right: `!!document.querySelector('.gg-line-add')` });
    await picture();
    await measure('Worktrees, 12', () => page.click('#git-workspace-worktrees-tab', 'Worktrees'), {
      sees: `document.querySelectorAll('.wt-row').length === ${COUNT + 1}`,
      right: `document.querySelectorAll('.wt-row').length === ${COUNT + 1} && !document.querySelector('.wt').textContent.includes('Reading its files')`,
    });
    await picture();
  });

  await step(1, 'a session: its changed files and its work', async () => {
    await measure('Changed files of a session', () => page.eval(`openSessionFiles(${js(SESSIONS[0].id)}); 1`), { sees: text('.gg-panel', 'boat1.js') });
    await page.escape();
    await measure('Work of a session', () => page.eval(`openSessionWork(${js(SESSIONS[0].id)}); 1`), { sees: `!!document.querySelector('.wp-view') && !document.querySelector('.wp-view').textContent.includes('Reading')` });
    await page.escape();
    await measure('The menu of a session', () => page.eval(`BranchBehind.addTo([{ label: 'More', submenu: [] }], sessionMap.get(${js(SESSIONS[1].id)})); PullMake.addTo([{ label: 'More', submenu: [] }], sessionMap.get(${js(SESSIONS[1].id)})); 1`), { sees: 'true' });
  });

  await step(2, 'stage, commit, fetch, bring in and undo', async () => {
    await page.eval(`setProjectGitView(${js(project)}, 'changes'); selectProject(${js(project)}, { tab: 'git' }); 1`);
    await page.waitFor('the list', 'document.querySelectorAll(".git-file-row").length === 3', WAIT_MS);
    await quiet(Date.now());
    await measure('Stage one file', () => page.eval(`window.api.projectGitStage(${js(project)}, ${js(first)}, ['boat1.js'], true).then((one) => { window.smokeStaged = one; }); 1`), { sees: 'window.smokeStaged?.ok' });
    await refresh();
    await page.waitFor('what is staged', text('.gd-commit-why', '1 file staged'), WAIT_MS);
    await page.eval(`(() => { const field = document.getElementById('git-commit-text'); field.value = 'Mend a plank'; field.oninput(); })()`);
    await measure('Commit', () => page.eval(`document.getElementById('git-commit-btn').click()`), { sees: text('.gd-commit-said', 'Mend a plank') });
    // What is left would be in the way of a merge.
    run.git(first, 'add', '.');
    run.git(first, 'commit', '-q', '-m', 'The rest');
    await refresh();
    await page.waitFor('a clean folder', '!!document.querySelector("#git-clean")', WAIT_MS);
    await quiet(Date.now());
    await page.eval(`document.querySelector('[aria-label="More for the changes"]').click()`);
    await measure('Fetch', () => inMenu('Fetch'), { sees: text('.bb-said', 'Asking origin'), right: text('.bb-text', '1 commit behind origin/main') });
    await measure('Bring in: the look', () => press(`Bring origin/main into claude/${TREES[0]}`), { sees: isOver.slice(1), right: text('.gl-verdict', 'Fits') });
    await picture();
    await measure('Bring in', () => press('Bring in'), { sees: text('.gl-status', 'Merging'), right: text('.gl-status', 'is merged into') });
    await measure('Undo of it', () => press(`Undo the merge into claude/${TREES[0]}`), { sees: text('.gl-status', 'is where it was before the merge') });
    await page.escape();
  });

  await step(3, 'merge into the main branch and undo', async () => {
    await page.eval(`GitLand.open({ place: { projectId: ${js(project)}, folderPath: ${js(first)} }, branch: 'claude/${TREES[1]}' }); 1`);
    await page.eval('document.querySelector(".gl-dialog .add-project-cancel-btn").click()');
    await measure('Merge: the look', () => page.eval(`GitLand.open({ place: { projectId: ${js(project)}, folderPath: ${js(first)} }, branch: 'claude/${TREES[1]}' }); 1`), { sees: isOver.slice(1), right: text('.gl-verdict', 'Fits') });
    await measure('Merge', () => press('Merge'), { sees: text('.gl-status', 'Merging'), right: text('.gl-status', 'is merged into') });
    await measure('Undo of a merge', () => press('Undo the merge into main'), { sees: text('.gl-status', 'is where it was before the merge') });
    await page.escape();
  });

  await step(4, 'a new worktree, and several attempts', async () => {
    await page.eval(`setProjectGitView(${js(project)}, 'worktrees'); selectProject(${js(project)}, { tab: 'git' }); 1`);
    await page.waitFor('the list', `document.querySelectorAll('.wt-row').length === ${COUNT + 1}`, WAIT_MS);
    await quiet(Date.now());
    await measure('New worktree: the dialog', () => press('New worktree'), { sees: `!!document.querySelector('.wt-new')`, right: `!!document.querySelector('.wt-new option[value^="refs/"]')` });
    await page.eval(`(() => { const [name] = document.querySelectorAll('.wt-new input[type=text]'); name.value = 'new-berth'; name.oninput(); document.querySelector('.wt-new input[type=checkbox]').checked = false; })()`);
    await measure('New worktree', () => press('Create'), { sees: isOver, right: `document.querySelectorAll('.wt-row').length === ${COUNT + 2}` });
    await measure('Several attempts: the dialog', () => page.eval(`AttemptsStart.open({ projectPath: ${js(first)}, projectName: 'tree' }); 1`), { sees: `!!document.querySelector('.attempts-dialog')`, right: `!!document.querySelector('.attempts-dialog option[value^="refs/heads/"]')` });
    await page.eval(`document.querySelector('.attempts-text').value = 'Mend the net'`);
    await measure('Several attempts: 2 are made', () => press('Start 2 sessions'), { sees: `document.querySelector('.attempts-dialog .add-project-add-btn')?.textContent.startsWith('Making') || ${isOver}`, right: () => running(run).filter((one) => one.args.at(-1) === 'Mend the net').length === 2 });
    await picture();
  });

  if (quarter === MENUS) await step(MENUS, 'a menu that is opened before git has answered says so, and then what came of it, in the same line', async () => {
    run.git(first, 'fetch', '-q', 'origin');
    gits.on();
    await page.click('.sidebar-tab[data-tab="sessions"]', 'the Sessions tab');
    await page.click(`${row(SESSIONS[1])} .session-more-btn`, 'the menu of the row');
    await page.eval(`[...document.querySelectorAll('.ctx-menu .ctx-item')].find((el) => el.querySelector('.ctx-label').textContent === 'More')._openSub()`);
    const lineOf = (label) => page.eval(`(() => { const el = [...document.querySelectorAll('.ctx-submenu .ctx-item')].find((one) => one.querySelector('.ctx-label').textContent === ${js(label)}); return el && { top: el.getBoundingClientRect().top, hint: el.querySelector('.ctx-hint')?.textContent, off: el.getAttribute('aria-disabled') }; })()`);
    const early = await lineOf('Bring in the main branch…');
    if (early?.hint !== 'looking…' || early.off !== 'true') throw new Error(`before the answer it says ${js(early)}`);
    await page.screenshot(path.join(out, 'slow-git-menu-early.png'));
    const late = await waitFor('the answer in the open menu', () => lineOf('Bring in main…'), WAIT_MS);
    if (late.hint !== '1 behind' || late.off || late.top !== early.top) throw new Error(`after it ${js(late)}, and before ${js(early)}`);
    await page.screenshot(path.join(out, 'slow-git-menu-late.png'));
    await page.eval(`[...document.querySelectorAll('.ctx-submenu .ctx-item')].find((one) => one.querySelector('.ctx-label').textContent === 'Bring in main…').click()`);
    await page.waitFor('its dialog', text('.gl-verdict', 'Fits'), WAIT_MS);
    await picture();
    await page.escape();
    await page.waitFor('the dialog to close', isOver);
    try {
      await page.send('Emulation.setDeviceMetricsOverride', { width: 800, height: 700, deviceScaleFactor: 2, mobile: false });
      await page.click(`${row(SESSIONS[2])} .session-more-btn`, 'the menu of another row');
      await page.eval(`[...document.querySelectorAll('.ctx-menu .ctx-item')].find((el) => el.querySelector('.ctx-label').textContent === 'More')._openSub()`);
      await waitFor('the answer there', () => lineOf('Bring in main…'), WAIT_MS);
      if (await page.eval(`[...document.querySelectorAll('.ctx-menu')].some((el) => { const at = el.getBoundingClientRect(); return at.left < 0 || at.right > innerWidth || at.bottom > innerHeight; })`)) throw new Error('at 800 pixels the menu does not fit any more');
      await page.screenshot(path.join(out, 'slow-git-menu-800-at-200.png'));
      await page.escape();
      await page.escape();
    } finally { await page.send('Emulation.clearDeviceMetricsOverride'); }
  });

  if (quarter === MENUS) await step(MENUS, 'the dialog for a new worktree says that it reads the branches, and then has them', async () => {
    await page.eval(`setProjectGitView(${js(project)}, 'worktrees'); 1`);
    await page.click('.sidebar-tab[data-tab="projects"]', 'the Projects tab');
    await page.eval(`selectProject(${js(project)}, { tab: 'git' }); 1`);
    await press('New worktree');
    const chosen = `document.querySelector('.wt-new select').selectedOptions[0]?.textContent`;
    if (await page.eval(chosen) !== 'Reading the branches…') throw new Error(`it says ${js(await page.eval(chosen))}`);
    await page.waitFor('the main branch', `${chosen} === 'main'`, WAIT_MS);
    await picture();
    await page.escape();
  });

  gits.off();
  if (!rows.length) return;
  fs.writeFileSync(path.join(out, 'slow-git.json'), JSON.stringify(rows, null, 1));
  console.log(`\n${'each git waits first'.padEnd(36)}${'gits'.padStart(6)}${'in a row'.padStart(10)}${'at once'.padStart(9)}${'sees, s'.padStart(9)}${'right, s'.padStart(10)}${'over, s'.padStart(9)}`);
  for (const one of rows) {
    console.log(`${one.name.padEnd(36)}${String(one.count).padStart(6)}${String(one.steps).padStart(10)}${String(one.atOnce).padStart(9)}${(one.sees / 1000).toFixed(1).padStart(9)}${(one.right / 1000).toFixed(1).padStart(10)}${(one.over / 1000).toFixed(1).padStart(9)}`);
    if (process.argv.includes('--calls')) for (const call of one.calls) console.log(`      ${String(call.at).padStart(6)} ${path.basename(call.cwd).padEnd(10)} ${call.args.slice(0, 110).padEnd(110)} ${call.asked}`);
  }
  console.log('');
}

const projects = { harbor: 'harbor', origin: 'origin.git', far: 'far', ...Object.fromEntries(TREES.map((name) => [name, name])) };
module.exports = {
  projects, fill, runChecks, totalMs: 900_000,
  menus: { projects, fill, runChecks: (run, out, results) => runChecks(run, out, results, MENUS), totalMs: 120_000 },
};
