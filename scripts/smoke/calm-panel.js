'use strict';

// A set of its own with `--all`: the Git tab, and the files and diffs beside the terminal. Nothing
// moves while Git answers or a page is read again, what is not needed each time is behind the "⋯",
// and Save is there once there is something to save. With real clicks and keys. Alone:
// npm run smoke -- --calm-panel

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { App, sleep, waitFor } = require('./app');
const { shown, choose, says, openOlder, createChecks } = require('./checks');
const { encodeProjectPath } = require('../../encode-project-path');
const { makeTranscript } = require('./transcripts');

const BOAT = { id: 'cc011111-1111-4111-8111-111111111111', title: 'Paint the boats' };
const planks = (color) => `${Array.from({ length: 150 }, (_, i) => `const plank${i} = "${i % 15 ? 'oak' : color}";`).join('\n')}\n`;

/** A git before the real one that sleeps two seconds when it counts how far branches are behind, while <bin>/slow is there. Not on Windows, where a script is no program. */
function slowGit(run) {
  if (process.platform === 'win32') return;
  const real = execFileSync('sh', ['-c', 'command -v git'], { env: { ...run.env, PATH: process.env.PATH } }).toString().trim();
  fs.writeFileSync(path.join(run.bin, 'git'), `#!/bin/sh\ncase "$*" in *ahead-behind*) [ -f '${path.join(run.bin, 'slow')}' ] && sleep 2;; esac\nexec '${real}' "$@"\n`, { mode: 0o755 });
}

function fill(run) {
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Smoke', '-c', 'user.email=smoke@example.invalid', ...args], { cwd, env: run.env, stdio: 'pipe' });
  git(run.origin, 'init', '-q', '--bare', '-b', 'main');
  git(run.harbor, 'init', '-q', '-b', 'main');
  for (let i = 0; i < 30; i++) fs.writeFileSync(path.join(run.harbor, `plank${String(i).padStart(2, '0')}.js`), planks('red'));
  fs.writeFileSync(path.join(run.harbor, 'README.md'), '# Harbor\n\nAn invented project.\n');
  git(run.harbor, 'add', '.');
  git(run.harbor, 'commit', '-q', '-m', 'Open the harbor');
  for (let i = 0; i < 40; i++) git(run.harbor, 'commit', '-q', '--allow-empty', '-m', `Day ${i}`);
  git(run.harbor, 'remote', 'add', 'origin', run.origin);
  git(run.harbor, 'push', '-q', '-u', 'origin', 'main');
  // One commit that only origin has: the branch is behind, and its line stands above the files.
  git(run.harbor, 'reset', '-q', '--hard', 'HEAD~1');
  for (let i = 0; i < 12; i++) git(run.harbor, 'worktree', 'add', '-q', '-b', `berth${i}`, path.join(path.dirname(run.harbor), `berth${i}`));
  for (let i = 0; i < 30; i++) fs.writeFileSync(path.join(run.harbor, `plank${String(i).padStart(2, '0')}.js`), planks('green'));
  slowGit(run);
  const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(run.harbor));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${BOAT.id}.jsonl`), makeTranscript({ sessionId: BOAT.id, cwd: run.harbor, title: BOAT.title, startMs: Date.now() - 3600000 }));
}

async function runChecks(run, out, results) {
  const app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log') });
  let page = null;
  let project = null;
  const js = JSON.stringify;
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });
  const same = (what, is, should) => { if (js(is) !== js(should)) throw new Error(`${what}: ${js(is)}, not ${js(should)}`); };
  const size = (width, height = 700, deviceScaleFactor = 1) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false });
  const labels = () => page.eval(`[...document.querySelectorAll('.ctx-menu:not(.ctx-submenu) .ctx-label')].map((el) => el.textContent)`);
  const menuOf = async (selector) => {
    await page.click(selector, 'its dots');
    await page.waitFor('the menu', '!!document.querySelector(".ctx-menu")');
    const found = await labels();
    await page.escape();
    await page.waitFor('the menu to close', '!document.querySelector(".ctx-menu")');
    return found;
  };
  /** Looks after every frame that was painted where the elements are, from when there is one. Until ended(). */
  const watch = (selector) => page.eval(`(() => {
    const seen = window.smokeSeen = new Set(); window.smokeWatch = true;
    const look = () => {
      const all = [...document.querySelectorAll(${js(selector)})].filter((el) => el.getClientRects().length).slice(0, 8);
      if (all.length) seen.add(all.map((el) => Math.round(el.getBoundingClientRect().top)).join());
      if (window.smokeWatch) requestAnimationFrame(() => { const after = new MessageChannel(); after.port1.onmessage = look; after.port2.postMessage(0); });
    };
    look();
  })()`);
  const ended = async (what) => {
    const places = await page.eval('(() => { window.smokeWatch = false; return [...window.smokeSeen]; })()');
    if (places.length !== 1) throw new Error(`${what}: the rows were at ${js(places)}`);
  };
  const VIEW = '#git-workspace-view';
  const f5 = () => page.key('F5', { keyCode: 116 });
  const fits = async (what, selector) => {
    if (await page.eval(`(() => { const el = document.querySelector(${js(selector)}); return el.scrollWidth > el.clientWidth + 1; })()`)) throw new Error(`${what} is wider than its place`);
  };

  await check('the changed files are at their place from the first look on, also in a narrow window, and stay there when they are read again', async () => {
    [page] = await app.windows(1);
    await page.waitFor('the lists', 'typeof cachedProjectTreeAll !== "undefined" && !!cachedProjectTreeAll && cachedAllProjects.length > 0', 20000);
    project = await page.eval(`window.api.createProject(${js({ name: 'Harbor', folders: [{ path: run.harbor, mode: 'in-place' }] })}).then((made) => made.project?.id || Promise.reject(new Error(made.error)))`);
    await page.eval('loadProjects()');
    await page.click('.sidebar-tab[data-tab="projects"]', 'the Projects tab');
    await size(800);
    await watch('.git-file-row');
    await page.eval(`setProjectGitView(${js(project)}, 'changes'); selectProject(${js(project)}, { tab: 'git' }); 1`);
    await page.waitFor('the diff', '!!document.querySelector(".gd-row.add")', 20000);
    await page.waitFor('how far it is behind', shown('.bb-line'));
    await sleep(800); // what comes late would come now
    await ended('the first look');
    await fits('the page', VIEW);
    await picture();
    await page.click('.git-file-row[title="plank03.js"]', 'the fourth file');
    await page.eval(`document.querySelector('${VIEW}').scrollTop = 60; document.getElementById('git-file-list').scrollTop = 40; 1`);
    await sleep(300);
    const place = () => page.eval(`[document.querySelector('${VIEW}').scrollTop, document.getElementById('git-file-list').scrollTop, document.querySelector('.git-file-row.selected').title]`);
    const before = await place();
    await watch('.git-file-row');
    await f5();
    await sleep(900);
    await ended('after F5');
    same('the place', await place(), before);
    await page.click('[aria-label="More for the changes"]', 'the dots');
    const [, inList, chosen] = await place(); // the click brought the dots into view
    await watch('.git-file-row');
    await choose(page, 'Refresh');
    await sleep(900);
    await ended('after Refresh');
    same('the place in the list', (await place()).slice(1), [inList, chosen]);
  });
  if (results.at(-1).outcome !== 'PASS') return;

  await check('Fetch is behind the dots of the changes, says when it was, and its answer stands beside the branch', async () => {
    const found = await menuOf('[aria-label="More for the changes"]');
    same('the end of the menu', found.slice(-2), ['Fetch', 'Refresh']);
    if (await page.eval(`[...document.querySelectorAll('.bb-line button')].some((el) => el.offsetParent && el.textContent === 'Fetch')`)) throw new Error('Fetch is there twice');
    await page.click('[aria-label="More for the changes"]', 'the dots');
    await choose(page, 'Fetch');
    await page.waitFor('what came of it', `document.querySelector('.bb-said')?.textContent === 'Fetched.'`, 20000);
  });

  await check('the history keeps its place and the chosen commit over F5, another view and back; the names of tags are behind the dots', async () => {
    await page.click('#git-workspace-history-tab', 'History');
    await page.waitFor('the commits', 'document.querySelectorAll(".gg-row").length > 20', 20000);
    same('its bar', await page.eval(`[...document.querySelectorAll('.gg-bar > *')].filter((el) => el.matches('select, input, button')).length`), 3);
    same('one line', await page.eval(`new Set([...document.querySelectorAll('.gg-bar > :is(select, input, button)')].map((el) => Math.round(el.getBoundingClientRect().top))).size`), 1);
    await page.click('.gg-row:nth-of-type(6)', 'a commit');
    await page.eval(`document.querySelector('.gg-list').scrollTop = 84; 1`);
    const place = () => page.eval(`[document.querySelector('.gg-list').scrollTop, document.querySelector('.gg-row.gg-chosen .gg-subject')?.textContent]`);
    const before = await place();
    if (!before[1]) throw new Error('no commit is chosen');
    await f5();
    await sleep(500);
    same('after F5', await place(), before);
    await page.click('#git-workspace-worktrees-tab', 'Worktrees');
    await page.click('#git-workspace-history-tab', 'History');
    await sleep(500);
    same('after another view', await place(), before);
    same('its menu', await menuOf('[aria-label="More for the history"]'), ['Remote branches', 'Tags', 'Refresh']);
    await picture();
  });

  await check('the worktrees are at their place from the first look on, and F5, another tab and back leave them there', async () => {
    await page.send('Page.reload');
    await page.waitFor('the page again', 'document.readyState === "complete" && typeof cachedProjectTreeAll !== "undefined" && !!cachedProjectTreeAll', 20000);
    await page.eval(`document.querySelector('.sidebar-tab[data-tab="projects"]').click(); 1`);
    await page.waitFor('the project in the list', `!!document.querySelector('.proj-row')`, 20000);
    await watch('.wt-row');
    await page.eval(`setProjectGitView(${js(project)}, 'worktrees'); selectProject(${js(project)}, { tab: 'git' }); 1`);
    await page.waitFor('what each holds', `document.querySelectorAll('.wt-row').length === 13 && !document.querySelector('.wt').textContent.includes('Reading its files')`, 25000);
    await page.waitFor('how many are behind', shown('.wt-base'));
    await sleep(500);
    await page.eval('window.smokeWatch = false; 1');
    same('the first row', await page.eval(`new Set([...window.smokeSeen].map((tops) => tops.split(',')[0])).size`), 1);
    await fits('the page', VIEW);
    await picture();
    same('above the list', await page.eval(`[...document.querySelectorAll('.wt-tools button')].filter((el) => el.offsetParent).map((el) => el.getAttribute('aria-label'))`), ['New worktree', 'More for the worktrees']);
    same('its menu', await menuOf('[aria-label="More for the worktrees"]'), ['Clean up…', 'Fetch', 'Refresh']);
    await page.eval(`document.querySelector('${VIEW}').scrollTop = 150; 1`);
    await sleep(200);
    const top = () => page.eval(`document.querySelector('${VIEW}').scrollTop`);
    const before = await top();
    if (before < 50) throw new Error('there is nothing to scroll');
    await f5();
    await sleep(700);
    same('after F5', await top(), before);
    await page.click('.ws-tab[data-tab="overview"], [data-ws-tab="overview"], .ws-tabs button', 'Overview');
    await sleep(200);
    await page.eval(`selectProject(${js(project)}, { tab: 'git' }); 1`);
    await sleep(500);
    same('after another tab', await top(), before);
  });

  if (process.platform !== 'win32') await check('a Git that is slow moves nothing either: a line is kept free for what comes after the files and the worktrees', async () => {
    await size(800);
    fs.writeFileSync(path.join(run.bin, 'slow'), '');
    try {
      for (const [view, rows, line] of [['changes', '.git-file-row', '.bb-line .behind'], ['worktrees', '.wt-row', '.wt-base .bb-text']]) {
        // Another commit at origin: what was counted between the same two is known, and would not be late.
        const git = (...args) => execFileSync('git', ['-c', 'user.name=Smoke', '-c', 'user.email=smoke@example.invalid', ...args], { cwd: run.harbor, env: run.env }).toString().trim();
        git('update-ref', 'refs/remotes/origin/main', git('commit-tree', '-p', 'refs/remotes/origin/main', '-m', `One more for ${view}`, 'refs/remotes/origin/main^{tree}'));
        await page.send('Page.reload');
        await page.waitFor('the page again', 'document.readyState === "complete" && typeof cachedProjectTreeAll !== "undefined" && !!cachedProjectTreeAll', 20000);
        await page.eval(`document.querySelector('.sidebar-tab[data-tab="projects"]').click(); 1`);
        // Again when the list of projects has come only now and has drawn its empty page over it.
        await page.waitFor('the project', `!!document.getElementById('git-workspace-view') || (setProjectGitView(${js(project)}, '${view}'), selectProject(${js(project)}, { tab: 'git' }), false)`, 20000);
        await page.waitFor('the rows', shown(rows), 20000);
        if (await page.eval(shown(line))) throw new Error('it was not late, so nothing was looked at');
        const top = () => page.eval(`Math.round(document.querySelector('${rows}').getBoundingClientRect().top)`);
        const before = await top();
        await page.waitFor('how far it is behind', shown(line), 20000);
        same(`the first row of ${view}`, await top(), before);
      }
      await picture();
    } finally { fs.rmSync(path.join(run.bin, 'slow')); }
  });

  await check('the quick switcher has Refresh, Fetch and Clean up for the page on screen', async () => {
    await page.key('P', { code: 'KeyP', keyCode: 80, modifiers: 10 });
    await page.waitFor('the quick switcher', shown('.quick-switch'));
    await page.send('Input.insertText', { text: 'clean up' });
    await page.waitFor('the entry', `document.querySelector('.quick-switch').textContent.includes('Clean up worktrees…')`);
    await page.enter();
    await page.waitFor('its dialog', shown('.wt-clean'), 15000);
    await page.escape();
    await page.waitFor('it to close', '!document.querySelector(".wt-clean")');
  });

  const FILE = '#file-panel-viewer';
  const controls = (at) => page.eval(`[...document.querySelectorAll(${js(`${at} .viewer-toolbar-controls button`)})].filter((el) => el.offsetParent).map((el) => [el.title, Math.round(el.getBoundingClientRect().left)])`);

  await check('a file beside the terminal has Save once there is something to save, and nothing else moves for it', async () => {
    await size(1280);
    await page.click('.sidebar-tab[data-tab="sessions"]', 'the Sessions tab');
    await openOlder(page);
    await page.click(`.session-item[data-session-id="${BOAT.id}"] .session-summary`, 'the session');
    await says(page, BOAT.id, 'stand-in ready');
    await page.eval(`openFileInPanel(activeSessionId, ${js(path.join(run.harbor, 'README.md'))}).then(() => 1)`);
    await page.waitFor('its text', `(${shown(FILE)}) && document.querySelector('${FILE} .cm-content')?.textContent.includes('An invented project')`, 15000);
    const rest = await controls(FILE);
    if (rest.some(([title]) => /^Save/.test(title))) throw new Error('Save is there with nothing to save');
    await page.click(`${FILE} .cm-line:last-child`, 'the text');
    await page.send('Input.insertText', { text: 'A line of mine.' });
    await page.waitFor('Save', shown(`${FILE} .fp-save-btn`));
    same('the others', (await controls(FILE)).slice(1), rest);
    await picture();
    await page.click(`${FILE} .fp-save-btn`, 'Save');
    await waitFor('the file on disk', () => fs.readFileSync(path.join(run.harbor, 'README.md'), 'utf8').includes('A line of mine.'));
    if (await page.eval(`document.activeElement === document.body`)) throw new Error('the keyboard is nowhere');
    await page.click(`${FILE} .cm-content`, 'the text');
    await page.waitFor('Save to go', `!(${shown(`${FILE} .fp-save-btn`)})`);
    const found = await menuOf(`${FILE} .viewer-more-btn`);
    for (const label of ['Show in folder', 'Copy path']) if (!found.includes(label)) throw new Error(`no "${label}" in ${found}`);
  });

  await check('a diff of a session has the toolbar of a file, and how it is shown is behind the dots', async () => {
    const file = path.join(run.harbor, 'plank00.js');
    await page.eval(`openDiffTab(activeSessionId, 'smoke-diff', ${js({ oldFilePath: file, newFilePath: file, oldContent: planks('green'), newContent: planks('blue'), tabName: 'plank00.js' })}); 1`);
    const DIFF = '#file-panel-diff';
    await page.waitFor('the diff', `(${shown(DIFF)}) && document.querySelectorAll('${DIFF} .cm-editor').length === 2`, 15000);
    same('its toolbar', (await controls(DIFF)).map(([title]) => title), ['More actions', 'Close panel and reject the change']);
    await page.click(`${DIFF} .viewer-more-btn`, 'the dots');
    await choose(page, 'Inline');
    await page.waitFor('one column', `document.querySelectorAll('${DIFF} .cm-editor').length === 1`);
    await page.eval(`document.querySelector('${DIFF} .cm-scroller').scrollTop = 200; 1`);
    await sleep(200);
    const top = () => page.eval(`document.querySelector('${DIFF} .cm-scroller').scrollTop`);
    const before = await top();
    await page.click(`${DIFF} .viewer-back-btn`, 'Back');
    await page.waitFor('the file', shown(FILE));
    await page.click('.fp-tab:last-child .fp-tab-name', 'its tab'); // a diff is not in the history
    await page.waitFor('the diff again', shown(DIFF));
    await sleep(200);
    if (Math.abs(await top() - before) > 2) throw new Error(`it was at ${before} and is at ${await top()}`);
    await page.click('.file-panel-accept-btn', 'Accept');
    await page.waitFor('it to be answered', `!(${shown('.file-panel-accept-btn')})`);
    await picture();
  });
}

module.exports = { projects: { harbor: 'harbor', origin: 'origin' }, fill, runChecks, totalMs: 180000 };
