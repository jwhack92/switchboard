'use strict';

// A set of its own with `--all`: the page of a project says what is so and no more, the first
// changed file is on a small screen, and what is not on the page is behind its menus, with
// the keyboard too. Alone: npm run smoke -- --calm-projects

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { App, sleep } = require('./app');
const { shown, choose, createChecks } = require('./checks');
const { encodeProjectPath } = require('../../encode-project-path');
const { makeTranscript } = require('./transcripts');

const SESSIONS = Array.from({ length: 8 }, (_, i) => ({ id: `cb${i}11111-1111-4111-8111-111111111111`, title: `Paint boat ${i + 1}` }));
const SIZES = [[1382, 827], [1268, 663], [951, 491], [800, 600]];

function fill(run) {
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Smoke', '-c', 'user.email=smoke@example.invalid', ...args], { cwd, env: run.env, stdio: 'pipe' });
  for (const dir of [run.harbor, run.pier]) {
    fs.writeFileSync(path.join(dir, 'gate.js'), 'const gate = "red";\n');
    git(dir, 'init', '-q', '-b', 'main');
    git(dir, 'add', '.');
    git(dir, 'commit', '-q', '-m', 'Open the harbor');
  }
  fs.writeFileSync(path.join(run.harbor, 'gate.js'), 'const gate = "green";\n');
  fs.writeFileSync(path.join(run.harbor, 'crew.log'), 'invented\n');
  git(run.pier, 'worktree', 'add', '-q', '-b', 'lamp', path.join(path.dirname(run.pier), 'lamp'));
  const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(run.harbor));
  fs.mkdirSync(dir, { recursive: true });
  for (const [i, { id, title }] of SESSIONS.entries()) fs.writeFileSync(path.join(dir, `${id}.jsonl`), makeTranscript({ sessionId: id, cwd: run.harbor, title, startMs: Date.now() - (i + 1) * 3600000 }));
}

async function runChecks(run, out, results) {
  const app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log') });
  let page = null;
  let project = null;
  const js = JSON.stringify;
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });
  const same = (what, is, should) => { if (js(is) !== js(should)) throw new Error(`${what}: ${js(is)}, not ${js(should)}`); };
  const size = ([width, height]) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  const open = (tab, view = 'changes') => page.eval(`setProjectGitView(${js(project)}, ${js(view)}); selectProject(${js(project)}, { tab: ${js(tab)} }); 1`);
  const labels = () => page.eval(`[...document.querySelectorAll('.ctx-menu:not(.ctx-submenu) .ctx-label')].map((el) => el.textContent)`);
  /** Opens a menu with the keyboard, says what is in it, and closes it. */
  const menuOf = async (selector) => {
    await page.waitFor(selector, shown(selector), 15000);
    await page.eval(`document.querySelector(${js(selector)}).focus(); 1`);
    await page.enter();
    await page.waitFor(`the menu of ${selector}`, '!!document.querySelector(".ctx-menu")');
    const found = await labels();
    await page.escape();
    await page.waitFor('the keyboard to be back', `document.activeElement === document.querySelector(${js(selector)})`);
    return found;
  };

  await check('a project of two folders without tracks, tasks or a plan has nothing on its page that says so', async () => {
    [page] = await app.windows(1);
    await page.waitFor('the lists', 'typeof cachedProjectTreeAll !== "undefined" && !!cachedProjectTreeAll && cachedAllProjects.length > 0', 15000);
    project = await page.eval(`window.api.createProject(${js({ name: 'Harbor', folders: [run.harbor, run.pier].map((at) => ({ path: at, mode: 'in-place' })) })}).then((made) => made.project?.id || Promise.reject(new Error(made.error)))`);
    for (const { id } of SESSIONS) await page.eval(`window.api.setSessionAssignment(${js(id)}, ${js(project)}, null)`);
    await page.eval('loadProjects()');
    await page.click('.sidebar-tab[data-tab="projects"]', 'the Projects tab');
    await open('overview');
    await page.waitFor('its sessions and its files', `document.querySelectorAll('.tcard-session').length === 8 && !!document.querySelector('#ws-todos')`);
    const said = await page.eval(`document.getElementById('project-viewer').innerText`);
    for (const word of [/No plan/, /General/, /Nothing open/, /\d messages/, /Scheduled/, /\bTasks\b/, /Drop them/, /Attach folder/]) if (word.test(said)) throw new Error(`the page says ${word}`);
    for (const at of SIZES) {
      await size(at);
      const { height, out: wide } = await page.eval(`(() => { const box = document.querySelector('.ws-header').getBoundingClientRect(); return { height: box.height, out: [...document.querySelectorAll('.ws-header button')].filter((el) => el.checkVisibility() && el.getBoundingClientRect().right > box.right).length }; })()`);
      if (height > 110 || wide) throw new Error(`at ${at} the head is ${height} high, with ${wide} buttons outside`);
    }
    await size(SIZES[0]);
    await picture();
  });
  if (results.at(-1).outcome !== 'PASS') return;

  await check('what is not on the page is behind its dots, and Tasks is a button once there is one', async () => {
    const found = await menuOf('#ws-more');
    for (const label of ['New track…', 'Rename…', 'Tasks…', 'More', 'Mark as done', 'Remove project…']) if (!found.includes(label)) throw new Error(`no "${label}" in ${found}`);
    for (const label of ['New session', 'Project settings']) if (found.includes(label)) throw new Error(`"${label}" is beside the button and behind it`);
    await page.click('#ws-more', 'More');
    await choose(page, 'Tasks…');
    await page.waitFor('where tasks come from', `document.querySelector('.task-popover')?.textContent.includes('.vscode/tasks.json')`);
    await page.escape();
    await page.eval(`window.api.createSchedule(${js({ name: 'Morning', prompt: 'Look at the tide', every: 'day', atHour: 9, atMinute: 0, projectId: project, trackId: null, enabled: false, catchUp: false, cli: null, sessionConfig: {} })}).then(() => refreshSchedules())`);
    await page.waitFor('the scheduled task', 'cachedSchedules.length === 1');
    await page.click('#ws-more', 'More');
    for (const label of ['More', 'Scheduled tasks']) await page.eval(`[...document.querySelectorAll('.ctx-item')].find((el) => el.querySelector('.ctx-label').textContent === '${label}')._openSub(); 1`);
    same('behind "Scheduled tasks"', await page.eval(`[...[...document.querySelectorAll('.ctx-submenu')].at(-1).querySelectorAll('.ctx-label')].map((el) => el.textContent)`), ['Morning', 'New scheduled task…', 'All scheduled tasks']);
    await picture();
    await page.eval('closeContextMenu()');
    fs.mkdirSync(path.join(run.harbor, '.vscode'));
    fs.writeFileSync(path.join(run.harbor, '.vscode', 'tasks.json'), js({ version: '2.0.0', tasks: [{ label: 'say hello', type: 'shell', command: 'echo hello' }] }));
    fs.appendFileSync(path.join(run.harbor, '.git', 'info', 'exclude'), '.vscode/\n');
    await page.eval('loadProjects()');
    await page.waitFor('the button', shown('#ws-tasks'), 15000);
    if ((await menuOf('#ws-more')).includes('Tasks…')) throw new Error('Tasks… is still behind the dots');
  });

  await check('the words about files to drop are there while files are dragged', async () => {
    const words = `document.querySelector('.ws-added-drop-label').checkVisibility()`;
    if (await page.eval(words)) throw new Error('they are there at rest');
    await page.eval(`(() => { const data = new DataTransfer(); data.items.add(new File(['x'], 'x.txt')); document.getElementById('project-viewer').dispatchEvent(new DragEvent('dragover', { bubbles: true, dataTransfer: data })); })()`);
    if (!await page.eval(words)) throw new Error('they do not come');
    await page.waitFor('them to go', `!(${words})`);
  });

  await check('on a small screen the changed files are in sight, and how they are shown is behind the dots', async () => {
    await open('git');
    await page.waitFor('the files', `document.querySelectorAll('.git-file-row').length === 2 && !!document.querySelector('.gd-row.add')`, 15000);
    for (const at of SIZES) {
      await size(at);
      await sleep(200);
      const top = await page.eval(`document.querySelector('.git-file-row').getBoundingClientRect().bottom`);
      if (top > at[1] - 25) throw new Error(`at ${at} the first file ends at ${top}`);
    }
    await size(SIZES[2]);
    await picture();
    await size(SIZES[0]);
    same('how', await menuOf('.gd-steps .gd-more'), ['One file', 'All files', 'Inline', 'Side by side', 'Wrap lines', 'By kind', 'By session', 'By folder', 'Refresh']);
    await page.click('.gd-steps .gd-more', 'How the changes are shown');
    await choose(page, 'Side by side');
    await page.waitFor('both sides', `!!document.querySelector('.gd.split')`);
    same('what is chosen', await page.eval(`(() => { document.querySelector('.gd-steps .gd-more').click(); return [...document.querySelectorAll('.ctx-item[aria-checked="true"] .ctx-label')].map((el) => el.textContent); })()`), ['One file', 'Side by side', 'Wrap lines', 'By kind']);
    await choose(page, 'Inline');
    await page.click('.git-file-row[title="crew.log"]', 'the new file');
    same('its menu', await menuOf('.gd-file [aria-label="More for crew.log"]'), ['Open file', 'Open outside Switchboard…', 'Copy path', 'Stage', 'Unstage', 'Add to .gitignore', 'Discard changes…']);
    await page.click('.gd-file [aria-label="More for crew.log"]', 'its menu');
    await choose(page, 'Open outside');
    await page.waitFor('the ways out', `[...document.querySelectorAll('.ctx-label')].some((el) => el.textContent === 'In its usual program')`, 15000);
    await page.escape();
  });

  await check('a folder without changes has no box for a message until the last commit is to be changed', async () => {
    await page.click(`.git-repo-option[title=${js(run.pier)}]`, 'the other repository');
    await page.waitFor('that nothing has changed', `document.querySelector('#git-workspace-view').innerText.includes('Nothing has changed since the last commit')`);
    if (!await page.eval(`document.querySelector('#git-workspace-view').innerText.includes('Open the harbor')`)) throw new Error('the last commit is not said');
    await page.waitFor('the way to change it', `document.getElementById('git-commit-amend').checkVisibility()`, 15000);
    if (await page.eval(`document.getElementById('git-commit-text').checkVisibility()`)) throw new Error('there is a box for a message');
    if (await page.eval(`document.querySelector('.gd-commit-sessions').checkVisibility()`)) throw new Error('there is an empty line for who else works here');
    await picture();
    await page.click('#git-commit-amend', 'Amend the last commit');
    await page.waitFor('its message', `document.getElementById('git-commit-text').checkVisibility() && document.getElementById('git-commit-text').value.startsWith('Open the harbor')`);
    await page.click('#git-commit-amend', 'Amend the last commit');
  });

  await check('the same repository is chosen in the three views, and a worktree says what is open and has the rest behind its dots', async () => {
    await page.click('#git-workspace-worktrees-tab', 'Worktrees');
    await page.waitFor('both', `document.querySelectorAll('.wt-row').length === 2 && !document.querySelector('.wt').textContent.includes('Reading its files')`, 15000);
    same('the repository', await page.eval(`[...document.querySelectorAll('.git-repo-option.active')].map((el) => el.title)`), [run.pier]);
    const said = await page.eval(`document.querySelector('.wt').innerText`);
    if (/No sessions|All files committed|No commits only here|Has all of/.test(said)) throw new Error(`it says what is not: ${said}`);
    same('behind the dots', await menuOf('.wt-row:last-child .wt-more'), ['Terminal', 'Open folder', 'Copy path', 'Size on disk', 'Remove…']);
    await picture();
    await page.click('#git-workspace-history-tab', 'History');
    await page.waitFor('the commits', `!!document.querySelector('.gg-row')`, 15000);
    same('the repository in History', await page.eval(`document.querySelector('.git-repo-option[aria-pressed="true"]').title`), run.pier);
  });
}

module.exports = { projects: { harbor: 'harbor', pier: 'pier' }, fill, runChecks, totalMs: 150000 };
