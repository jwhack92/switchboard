'use strict';

// A set of its own with `--all`: how far the branches are behind, "Fetch", and "Bring in
// main…" out of the Git tab, the Worktrees view, the page of a session's work, the menu of
// a session and the dialog of a pull request. Alone: npm run smoke -- --catch-up
//
// Nothing leaves this computer: origin is a bare repository on the disk. The rules
// themselves: test/branch-behind.test.js, test/git-land.test.js.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { App, waitFor, sleep } = require('./app');
const { row, shown, choose, openOlder, screenOf, says, hasKeyboard, createChecks } = require('./checks');
const { encodeProjectPath } = require('../../encode-project-path');
const { makeTranscript } = require('./transcripts');

const SESSIONS = {
  pier: { id: 'e1111111-1111-4111-8111-111111111111', project: 'pier', title: 'Build the pier' },
  buoy: { id: 'e2222222-2222-4222-8222-222222222222', project: 'buoy', title: 'Lay the buoy' },
};
const { pier, buoy } = SESSIONS;
const BRANCHES = { pier: 'claude/build-the-pier', buoy: 'claude/lay-the-buoy', crane: 'claude/raise-the-crane' };

const gitIn = (run, dir, ...args) => execFileSync('git', ['-c', 'core.longpaths=true', '-c', 'user.name=Smoke', '-c', 'user.email=smoke@example.invalid', ...args], { cwd: dir, env: run.env, stdio: 'pipe' }).toString().trim();
function commit(run, dir, name, message, text = `${name}\n`) {
  fs.writeFileSync(path.join(dir, name), text);
  gitIn(run, dir, 'add', '.');
  gitIn(run, dir, 'commit', '-q', '-m', message);
}

/** Three worktrees. The pier fits, the buoy does not, and the crane has no commit of its own. */
function fill(run) {
  const { harbor, origin, far } = run;
  gitIn(run, harbor, 'init', '-q', '-b', 'main');
  for (const [key, value] of [['user.name', 'Smoke'], ['user.email', 'smoke@example.invalid'], ['commit.gpgSign', 'false'], ['remote.origin.url', origin], ['remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*']]) gitIn(run, harbor, 'config', key, value);
  commit(run, harbor, 'README.md', 'Open the harbor');
  gitIn(run, origin, 'init', '-q', '--bare', '-b', 'main');
  gitIn(run, harbor, 'push', '-q', 'origin', 'main');
  for (const [name, branch] of Object.entries(BRANCHES)) {
    fs.rmdirSync(run[name]); // empty: git makes it
    gitIn(run, harbor, 'worktree', 'add', '-q', '-b', branch, run[name]);
  }
  commit(run, run.pier, 'pier.js', 'Drive the posts in');
  commit(run, run.buoy, 'tide.js', 'Lay the buoy', 'let tide = "mine";\n');
  gitIn(run, far, 'clone', '-q', origin, '.');
  for (const session of Object.values(SESSIONS)) {
    const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(run[session.project]));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${session.id}.jsonl`), makeTranscript({ sessionId: session.id, cwd: run[session.project], title: session.title, startMs: Date.now() - 3600000 }));
  }
}

async function runChecks(run, out, results) {
  let app = null;
  let page = null;
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });
  const head = (name) => gitIn(run, run[name], 'rev-parse', 'HEAD');
  const saysIn = (what, selector, text) => page.waitFor(what, `[...document.querySelectorAll(${JSON.stringify(selector)})].some((one) => one.offsetParent && one.textContent.includes(${JSON.stringify(text)}))`, 20000);
  /** By the name a screen reader hears, or else its text. With the keyboard. */
  const press = async (name) => {
    const find = `[...document.querySelectorAll('button')].filter((one) => one.offsetParent && !one.disabled && one.getAttribute('aria-disabled') !== 'true' && (one.getAttribute('aria-label') || one.textContent) === ${JSON.stringify(name)}).at(-1)`;
    await page.waitFor(`"${name}"`, `!!${find}`, 20000);
    await page.eval(`${find}.focus()`);
    await page.enter();
  };
  /** Behind the dots of the view, with the keyboard. */
  const fetchNow = async (view) => {
    await press(`More for the ${view}`);
    await page.waitFor('Fetch, with when that was last', `(() => { const row = [...document.querySelectorAll('.ctx-item')].find((el) => el.querySelector('.ctx-label').textContent === 'Fetch'); row?.focus(); return /last fetched/.test(row?.textContent); })()`);
    await page.enter();
  };
  const hasGone = () => page.waitFor('the dialog to close', `!document.querySelector('.gl-dialog')`);
  const pictures = async (name) => {
    try {
      for (const [label, width, scale] of [['100', 1280, 1], ['200', 1280, 2], ['800-at-100', 800, 1], ['800-at-200', 800, 2]]) {
        await page.send('Emulation.setDeviceMetricsOverride', { width, height: 700, deviceScaleFactor: scale, mobile: false });
        await sleep(250);
        if (await page.eval(`[...document.querySelectorAll('.gl-dialog, .bb-line, .wt')].some((one) => one.offsetParent && (one.scrollWidth > one.clientWidth + 1 || one.getBoundingClientRect().right > innerWidth))`)) throw new Error(`it is wider than its place at ${label}`);
        await page.screenshot(path.join(out, `catch-up-${name}-${label}.png`));
      }
    } finally { await page.send('Emulation.clearDeviceMetricsOverride'); }
  };
  const projectOf = async (name, folder) => {
    const made = await page.eval(`window.api.createProject({ name: ${JSON.stringify(name)}, folders: [{ path: ${JSON.stringify(folder)}, mode: 'in-place' }] })`);
    if (made.error) throw new Error(made.error);
    await page.eval('loadProjects()');
    return made.id || made.project?.id;
  };
  const showGit = async (project) => {
    await page.click('.sidebar-tab[data-tab="projects"]', 'the Projects tab');
    await page.eval(`selectProject(${JSON.stringify(project)}, { tab: 'git' }); 1`);
  };

  await check('the app starts for the branches that are behind', async () => {
    app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log') });
    [page] = await app.windows(1);
    await openOlder(page);
    for (const session of Object.values(SESSIONS)) await page.waitFor(`"${session.title}" in the list`, shown(row(session)), 15000);
  });
  if (results.at(-1).outcome !== 'PASS') return;

  // git merge-tree --write-tree, by which the app sees whether two branches fit, came with Git 2.38.
  const [, major, minor] = /(\d+)\.(\d+)/.exec(gitIn(run, run.harbor, '--version')).map(Number);
  if (major < 2 || (major === 2 && minor < 38)) {
    await check('with a Git before 2.38 the app says which one it takes, and brings nothing in', async () => {
      const project = await projectOf('Smoke pier', run.pier);
      commit(run, run.far, 'tide.js', 'Read the tide', 'let tide = 1;\n');
      gitIn(run, run.far, 'push', '-q', 'origin', 'main');
      const was = head('pier');
      await showGit(project);
      await fetchNow('changes');
      await saysIn('how far it is behind', '.bb-text', '1 commit behind origin/main');
      await press(`Bring origin/main into ${BRANCHES.pier}`);
      await saysIn('which Git it takes', '.gl-dialog *', `takes Git 2.38 or newer. This computer has: git version ${major}.${minor}`);
      if (!await page.eval(`[...document.querySelectorAll('.gl-dialog button')].find((one) => one.textContent === 'Bring in')?.matches(':disabled, [aria-disabled="true"]')`)) throw new Error('it can be brought in all the same');
      await page.escape();
      await hasGone();
      if (head('pier') !== was) throw new Error('something was brought in');
    });
    console.log(`     the other checks of this set need Git 2.38 or newer, this computer has ${major}.${minor}: not run`);
    return;
  }

  await check('the Git tab says how far a branch is behind; Fetch gets the rest, and the main branch comes in and goes out again', async () => {
    const project = await projectOf('Smoke pier', run.pier);
    for (const [text, message] of [['1', 'Read the tide'], ['2', 'Read it again']]) commit(run, run.far, 'tide.js', message, `let tide = ${text};\n`);
    gitIn(run, run.far, 'push', '-q', 'origin', 'main');
    const was = head('pier');
    await showGit(project);
    await page.waitFor('the page', `!!document.querySelector('[aria-label="More for the changes"]')?.offsetParent`, 20000);
    if (await page.eval(`!!document.querySelector('.bb-line')?.offsetParent`)) throw new Error('there is a line that says nothing');
    if (await page.eval(`[...document.querySelectorAll('.bb-line button')].some((one) => one.offsetParent && one.textContent.startsWith('Bring'))`)) throw new Error('it offers to bring in nothing');
    await fetchNow('changes');
    await saysIn('how far it is behind', '.bb-text', '2 commits behind origin/main, last fetched just now');
    await pictures('git-tab');
    await press(`Bring origin/main into ${BRANCHES.pier}`);
    await saysIn('that it fits', '.gl-verdict', 'Fits: 2 commits, 1 file.');
    await saysIn('which folder changes', '.gl-note', `The files change in ${run.pier}`);
    await saysIn('what Undo takes back', '.gl-undo', `Undo takes just this out of “${BRANCHES.pier}”`);
    if (head('pier') !== was) throw new Error('the look changed something');
    await pictures('dialog');
    await picture();
    await press('Bring in');
    await saysIn('that it is in', '.gl-status', `“origin/main” is merged into “${BRANCHES.pier}”.`);
    if (!fs.existsSync(path.join(run.pier, 'tide.js'))) throw new Error('the files did not come');
    await press(`Undo the merge into ${BRANCHES.pier}`);
    await saysIn('that it is undone', '.gl-status', 'is where it was before the merge');
    if (head('pier') !== was || fs.existsSync(path.join(run.pier, 'tide.js'))) throw new Error('it is not as it was');
    await page.escape();
    await hasGone();
    await saysIn('that it is behind again', '.bb-text', '2 commits behind origin/main');
    gitIn(run, run.harbor, 'remote', 'set-url', 'origin', path.join(run.harbor, 'nowhere'));
    await fetchNow('changes');
    await saysIn('why not', '.bb-said', 'The remote “origin” could not be read.');
    await pictures('no-answer');
    gitIn(run, run.harbor, 'remote', 'set-url', 'origin', run.origin);
  });

  await check('several worktrees are brought up to date from the list, and the one that does not fit is named and stays', async () => {
    const project = await projectOf('Smoke harbor', run.harbor);
    const was = head('buoy');
    await showGit(project);
    await page.click('#git-workspace-worktrees-tab', 'Worktrees');
    await saysIn('how many are behind', '.wt-base', '4 worktrees are behind origin/main');
    await page.eval(`(() => { const box = document.querySelector('[aria-label="Choose crane"]'); box.focus(); box.click(); })()`);
    await saysIn('one that is chosen', '.wt-base', 'Bring main into 1…');
    await press('Choose all 4 worktrees that are behind');
    await pictures('list');
    await press('Bring origin/main into the 4 chosen');
    await pictures('several');
    await press('Bring in');
    await saysIn('the end, with the one that is left', '.gl-status', `3 branches are up to date. Not brought up to date: “${BRANCHES.buoy}”.`);
    await saysIn('the file', '.gl-verdict', 'Left as it was. 1 file would have a conflict: tide.js.');
    await pictures('several-done');
    await picture();
    const main = gitIn(run, run.harbor, 'rev-parse', 'origin/main');
    if (head('crane') !== main || head('harbor') !== main || head('buoy') !== was || gitIn(run, run.buoy, 'status', '--porcelain')) throw new Error('the branches are not where they should be');
    await page.escape();
    await hasGone();
    await page.waitFor('the keyboard in the view', `!!document.activeElement?.closest('.wt')`);
    await saysIn('who is still behind', '.wt-base', '1 worktree is behind origin/main');
    await pictures('list-after');
  });

  await check('out of the menu of a session: what does not fit goes to it as a next message', async () => {
    await page.click('.sidebar-tab[data-tab="sessions"]', 'the Sessions tab');
    await page.click(`${row(buoy)} .session-summary`, 'the row');
    await says(page, buoy.id, 'stand-in ready');
    await hasKeyboard(page, buoy.id);
    await page.typeLine('box');
    await says(page, buoy.id, '\u276f');
    // Text at its prompt: the message waits in the list, and is not typed over it.
    await page.send('Input.insertText', { text: 'mine' });
    // What main says is there the next time, when the menu was opened too fast for it.
    await waitFor('the entry in the menu', async () => {
      await page.click(`${row(buoy)} .session-more-btn`, 'the menu of the row');
      await sleep(400);
      await page.eval(`[...document.querySelectorAll('.ctx-menu .ctx-item')].find((el) => el.querySelector('.ctx-label').textContent === 'More')?._openSub()`);
      if (await page.eval(`[...document.querySelectorAll('.ctx-submenu .ctx-label')].some((el) => el.textContent === 'Bring in main…')`)) return true;
      await page.escape();
      await page.escape();
      return false;
    }, 15000);
    await page.screenshot(path.join(out, 'catch-up-menu.png'));
    await choose(page, 'Bring in main…');
    await saysIn('the file that does not fit', '.gl-conflicts', 'tide.js');
    await pictures('conflict');
    await press('Ask the session to solve it');
    await saysIn('where the message is', '.gl-ask', `The message is in the next messages of “${buoy.title}”.`);
    await press('Show the list');
    await hasGone();
    await saysIn('the message', '.nm-text', `Merge origin/main into this branch (${BRANCHES.buoy}), then run the tests.`);
    await saysIn('the file in it', '.nm-text', '- tide.js');
    await picture();
    if ((await page.eval(screenOf(buoy.id))).includes('Merge origin')) throw new Error('it was typed over the text at the prompt');
    await page.eval(`window.api.nextMessages('list', ${JSON.stringify(buoy.id)}).then((v) => Promise.all(v.items.map((one) => window.api.nextMessages('remove', v.id, one.id))))`);
    await page.escape();
  });

  await check('the page of the work of a session has the line too', async () => {
    await page.eval(`openSessionWork(${JSON.stringify(buoy.id)})`);
    await saysIn('how far it is behind', '.wp-view .bb-text', '2 commits behind origin/main');
    await pictures('work');
    await press(`Bring origin/main into ${BRANCHES.buoy}`);
    await saysIn('the dialog over it', '.gl-verdict', 'Does not fit');
    await page.escape();
    await hasGone();
    await page.escape();
  });
}

module.exports = { projects: { harbor: 'harbor', origin: 'origin.git', far: 'far', pier: 'pier', buoy: 'buoy', crane: 'crane' }, fill, runChecks, totalMs: 150000 };
