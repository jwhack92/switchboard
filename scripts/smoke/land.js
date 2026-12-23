'use strict';

// "Merge into…" of the Worktrees view in the real app: a merge with its hook and
// Undo, all from the keyboard; two branches that do not fit with each other; and the
// message for the session of the one that does not fit, which is never sent. The
// rules themselves are tested in test/git-land.test.js. Called by more.js, in its app.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { sleep, waitFor } = require('./app');
const { programOf } = require('./checks');

async function checkLand({ page, run, out, tab, picture }) {
  const at = (name) => path.join(path.dirname(run.harbor), name);
  const repo = at('dry dock é');
  const [pier, crane, buoy] = ['dock pier', 'dock crane', 'dock buoy'].map(at);
  const write = (dir, name, text, options) => { fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true }); fs.writeFileSync(path.join(dir, name), text, options); };
  const git = (dir, ...args) => execFileSync('git', args, { cwd: dir, env: run.env, stdio: 'pipe' }).toString().trim();
  const commit = (dir, message, files) => { for (const [name, text] of Object.entries(files)) write(dir, name, text); git(dir, 'add', '.'); git(dir, 'commit', '-q', '-m', message); };
  fs.mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  for (const [key, value] of [['user.name', 'Smoke'], ['user.email', 'smoke@example.invalid'], ['commit.gpgSign', 'false']]) git(repo, 'config', key, value);
  commit(repo, 'Dig the dock', { 'gate.js': 'let gate = 1;\n', 'pumps/größe.txt': 'one\n' });
  for (const [dir, branch] of [[pier, 'work/pier'], [crane, 'work/crane'], [buoy, 'work/buoy']]) git(repo, 'worktree', 'add', '-q', '-b', branch, dir);
  commit(pier, 'Build the pier', { 'pier.js': 'let pier = 1;\n' });
  commit(pier, 'Paint the gate', { 'gate.js': 'let gate = 2;\n', 'pumps/größe.txt': 'one\ntwo\n' });
  commit(crane, 'Raise the crane', { 'gate.js': 'let gate = 3;\n' });
  commit(buoy, 'Lay the buoy', { 'buoy.js': 'let buoy = 1;\n' });
  write(repo, '.git/hooks/pre-merge-commit', '#!/bin/sh\necho ran > .git/hook-ran\n', { mode: 0o755 });
  const head = (name) => git(repo, 'rev-parse', name);
  const start = head('main');

  const says = (what, selector, text) => page.waitFor(what, `(document.querySelector(${JSON.stringify(selector)})?.textContent || '').includes(${JSON.stringify(text)})`, 15000);
  const press = async (name) => {
    const selector = `.wt [aria-label="${name}"], .gl-dialog [aria-label="${name}"]`;
    await page.waitFor(`"${name}"`, `document.querySelector(${JSON.stringify(selector)})?.disabled === false`, 15000);
    await page.eval(`document.querySelector(${JSON.stringify(selector)}).focus()`);
    await page.enter();
  };
  const pictures = async (name) => {
    for (const [label, width, scale] of [['100', 1280, 1], ['200', 1280, 2], ['800-at-100', 800, 1], ['800-at-200', 800, 2]]) {
      await page.send('Emulation.setDeviceMetricsOverride', { width, height: 640, deviceScaleFactor: scale, mobile: false });
      await sleep(250);
      if (await page.eval(`(() => { const d = document.querySelector('.gl-dialog') || document.querySelector('.wt'); return d.scrollWidth > d.clientWidth; })()`)) throw new Error(`it is wider than its place at ${label}`);
      await page.screenshot(path.join(out, `land-${name}-${label}.png`));
    }
    await page.send('Emulation.clearDeviceMetricsOverride');
  };
  const goButton = '.gl-dialog .add-project-add-btn';
  const isReady = (text) => page.waitFor(`the button "${text}"`, `(() => { const b = document.querySelector('${goButton}'); return b && !b.disabled && b.textContent === ${JSON.stringify(text)}; })()`, 15000);

  const made = await page.eval(`window.api.createProject({ name: 'Smoke dry dock', folders: [{ path: ${JSON.stringify(repo)}, mode: 'in-place' }] })`);
  if (made.error) throw new Error(made.error);
  const id = JSON.stringify(made.id || made.project?.id);
  let session = null;
  try {
    await page.eval('loadProjects()');
    await tab('projects');
    await page.eval(`selectProject(${id}, { tab: 'git' }); 1`);
    await page.click('#git-workspace-worktrees-tab', 'Worktrees');

    // One that fits: what comes, then the merge in the main folder, with the hook.
    await press('Merge work/pier into another branch');
    const version = git(repo, '--version');
    const [, major, minor] = /(\d+)\.(\d+)/.exec(version).map(Number);
    if (major < 2 || (major === 2 && minor < 38)) {
      await says('why not', '.gl-dialog', 'takes Git 2.38 or newer');
      if (await page.eval(`!document.querySelector('${goButton}').disabled`)) throw new Error('it offers a merge that this git cannot try');
      await picture();
      console.log(`  not tried any further: this computer has ${version}`);
      await page.escape();
      await page.waitFor('the dialog to be gone', `!document.querySelector('.gl-dialog')`);
      return;
    }
    await isReady('Merge');
    await says('what comes', '.gl-verdict', 'Fits: 2 commits, 3 files.');
    if (await page.eval(`document.querySelector('.gl-dialog select').value`) !== 'main') throw new Error('main is not chosen first');
    if (head('main') !== start || git(repo, 'status', '--porcelain')) throw new Error('the look changed something');
    await page.eval(`document.querySelectorAll('.gl-fold summary').forEach((one) => one.click())`);
    await says('a file', '.gl-dialog', 'pumps/größe.txt');
    await says('a commit', '.gl-dialog', 'Paint the gate');
    await pictures('fits');
    await picture();
    await page.eval(`document.querySelector('.gl-text').focus(); document.querySelector('.gl-text').select()`);
    await page.send('Input.insertText', { text: 'Open the pier' });
    await page.eval(`document.querySelector('${goButton}').focus()`);
    await page.enter();
    await says('that it is merged', '.gl-dialog', '“work/pier” is merged into “main”.');
    if (git(repo, 'log', '-1', '--format=%s %P', 'main') !== `Open the pier ${start} ${head('work/pier')}`) throw new Error(`another commit: ${git(repo, 'log', '-1', '--format=%s %P')}`);
    if (!fs.existsSync(path.join(repo, '.git/hook-ran')) || !fs.existsSync(path.join(repo, 'pier.js'))) throw new Error('not merged in the folder, or without the hook');
    await pictures('done');
    await page.waitFor('the offer to remove the worktree', `!!document.querySelector('.gl-dialog [aria-label="Remove the worktree dock pier"]')`);
    await page.escape();
    await page.waitFor('the dialog to close', `!document.querySelector('.gl-dialog')`);
    await says('what can be undone', '.wt-landed', '“work/pier” is merged into “main”.');
    await pictures('list');

    // One that does not fit any more, beside one that does.
    await press('Merge work/crane into another branch');
    await says('that it does not fit', '.gl-verdict', 'Does not fit with “main”. 1 file would have a conflict.');
    await page.eval(`(() => { const add = document.querySelector('.gl-add'); add.value = 'work/buoy'; add.onchange(); })()`);
    await isReady('Merge');
    await says('what is left out', '.gl-status', '1 branch can be merged, 1 is left out.');
    await pictures('one-does-not');
    await page.escape();

    // Undo, from the list.
    await press('Undo the merge into main');
    await page.waitFor('the line to go', `!document.querySelector('.wt-landed')`, 15000);
    if (head('main') !== start || git(repo, 'status', '--porcelain') || fs.existsSync(path.join(repo, 'pier.js'))) throw new Error('main is not as it was');

    // Several from the list: those that fit go in one after the other, and each has its line at the end.
    for (const name of ['dock pier', 'dock crane', 'dock buoy']) await page.eval(`(() => { const box = document.querySelector('.wt [aria-label="Choose ${name}"]'); box.focus(); box.click(); })()`);
    await pictures('chosen');
    await press('Merge the 3 chosen branches into another branch');
    await isReady('Merge 2 branches');
    await page.eval(`document.querySelector('${goButton}').focus()`);
    await page.enter();
    await page.waitFor('a line for each', `[...document.querySelectorAll('.gl-ends li')].map((row) => [...row.children].map((part) => part.textContent).join(' ')).join('|') === 'work/buoy Merged.|work/crane Merged.|work/pier Left out. Does not fit with “work/crane”. 1 file would have a conflict.'`, 15000);
    if (git(repo, 'rev-list', '--count', '--merges', `${start}..main`) !== '2' || !fs.existsSync(path.join(repo, 'buoy.js'))) throw new Error('not both are merged');
    await pictures('several-done');
    await page.eval(`document.querySelector('.gl-dialog [aria-label="Undo the merge into main"]').focus()`); // the list below has one too
    await page.enter();
    await says('that all of it is undone', '.gl-status', 'is where it was before the merge');
    if (head('main') !== start || git(repo, 'status', '--porcelain')) throw new Error('main is not as it was after several');
    await page.escape();
    await page.waitFor('the dialog to close', `!document.querySelector('.gl-dialog')`);
    await page.waitFor('nothing to be chosen', `!!document.querySelector('.wt') && !document.querySelector('.wt-choose:checked')`, 15000);
    await page.waitFor('the keyboard to be in the list', `document.querySelector('.wt').contains(document.activeElement)`);

    // Stop while the hook after the first merge runs: that one is merged, and the other was not tried.
    write(repo, '.git/hooks/post-merge', '#!/bin/sh\ntouch .git/after-began\nsleep 60\n', { mode: 0o755 });
    for (const name of ['dock crane', 'dock buoy']) await page.eval(`document.querySelector('.wt [aria-label="Choose ${name}"]').click()`);
    await press('Merge the 2 chosen branches into another branch');
    await isReady('Merge 2 branches');
    await page.eval(`document.querySelector('${goButton}').focus()`);
    await page.enter();
    await waitFor('the hook after the merge', () => fs.existsSync(path.join(repo, '.git/after-began')), 15000);
    await page.enter(); // Stop has the keyboard
    await page.waitFor('what became of both', `[...document.querySelectorAll('.gl-ends li .gl-verdict')].map((one) => one.textContent).join('|') === 'Merged, but a hook that runs after it did not end well.|Not tried.'`, 15000);
    await says('why', '.gl-problem', '“work/buoy” is merged, and the hook that runs after it was stopped.');
    await pictures('stopped');
    if (git(repo, 'rev-list', '--count', '--merges', `${start}..main`) !== '1' || git(repo, 'status', '--porcelain') || fs.existsSync(path.join(repo, '.git/MERGE_HEAD'))) throw new Error('the merge is not whole');
    fs.rmSync(path.join(repo, '.git/hooks/post-merge'));
    await page.eval(`document.querySelector('.gl-dialog [aria-label="Undo the merge into main"]').focus()`);
    await page.enter();
    await says('that it is undone', '.gl-status', 'is where it was before the merge');
    if (head('main') !== start) throw new Error('main is not as it was after the stop');
    await page.escape();
    await page.waitFor('the dialog to close', `!document.querySelector('.gl-dialog')`);
    await page.waitFor('nothing to be chosen after the stop', `!!document.querySelector('.wt') && !document.querySelector('.wt-choose:checked')`, 15000);

    // Two that fit with main and not with each other: the session of the second one is asked.
    await press('Merge work/pier into another branch');
    await isReady('Merge');
    await page.eval(`(() => { const add = document.querySelector('.gl-add'); add.value = 'work/crane'; add.onchange(); })()`);
    await says('which one it is', '.gl-branch:nth-of-type(2) .gl-verdict', 'Does not fit with “work/pier”.');
    await press('Merge work/crane earlier');
    await says('the other way round', '.gl-branch:nth-of-type(2) .gl-name', '2. work/pier');
    await press('Merge work/crane later');
    await says('and back', '.gl-branch:nth-of-type(2) .gl-name', '2. work/crane');
    await press('Ask a session to make work/crane fit');
    session = await page.waitFor('a session in its folder', `activeSessionId && sessionMap.get(activeSessionId)?.projectPath === ${JSON.stringify(crane)} && activeSessionId`, 20000);
    await programOf(run, session);
    await page.typeLine('box');
    const box = `(window.PromptScreen.promptBox(handoffScreenRead(${JSON.stringify(session)})) || '').replace(/\\s/g, '')`;
    await page.waitFor('the message at its prompt', `${box}.includes('Mergethelocalbranchwork/pierintothisbranch(work/crane)') && ${box}.includes('-gate.js')`, 20000);
    await page.screenshot(path.join(out, 'land-asked.png'));
    await sleep(1500);
    if (!await page.eval(`${box}.includes('Mergethelocal')`)) throw new Error('it was sent');
    if (git(crane, 'status', '--porcelain') || head('main') !== start) throw new Error('something was merged');
  } finally {
    await page.send('Emulation.clearDeviceMetricsOverride').catch(() => {});
    if (session) await page.eval(`window.api.stopSession(${JSON.stringify(session)}, { wait: true })`).catch(() => {});
    await page.eval(`window.api.deleteProject(${id}).then(() => loadProjects())`);
    await tab('sessions');
  }
}

module.exports = { checkLand };
