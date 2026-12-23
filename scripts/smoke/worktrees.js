'use strict';

// The Worktrees view of the Git tab in the real app: the list, why one stays,
// the way out of one, "Clean up…" and a new one with a session in it. The rules
// themselves are tested in test/git-worktrees.test.js. Called by more.js, once
// the project with the folder "harbor" is there.

const fs = require('fs');
const path = require('path');
const { programOf, shown, choose } = require('./checks');

async function checkWorktrees({ page, run, out, tab, picture, sleep, git }) {
  const at = (name) => path.join(path.dirname(run.harbor), name);
  const [plain, kept, linked, gone] = ['berth-plain', 'berth-kept', 'berth-linked', 'berth-gone'].map(at);
  for (const place of [plain, kept, linked, gone]) git('worktree', 'add', '-q', '-b', path.basename(place).replace('-', '/'), place);
  fs.writeFileSync(path.join(kept, 'cargo.txt'), 'invented\n');
  fs.mkdirSync(at('shared'));
  fs.writeFileSync(path.join(at('shared'), 'keep.txt'), 'invented\n');
  fs.symlinkSync(at('shared'), path.join(linked, 'node_modules'), 'junction');
  fs.appendFileSync(path.join(run.harbor, '.git', 'info', 'exclude'), 'node_modules\n*.tmp\n');
  fs.writeFileSync(path.join(plain, 'scratch.tmp'), 'invented\n');
  fs.rmSync(gone, { recursive: true });

  const rowOf = (place) => `[...document.querySelectorAll('.wt-row')].find((el) => el.dataset.path === ${JSON.stringify(place)})`;
  // By its name, which says of which worktree it is. The rows are written anew when something is known of them.
  const press = async (name) => {
    const selector = `.wt [aria-label="${name}"], .wt-dialog [aria-label="${name}"]`;
    await page.waitFor(`"${name}"`, `document.querySelector(${JSON.stringify(selector)})?.disabled === false`, 15000);
    await page.click(selector, name);
  };
  /** One of the entries behind the dots of a worktree. */
  const more = async (name, label) => {
    await press(`More of ${name}`);
    await page.waitFor('its menu', '!!document.querySelector(".ctx-menu")');
    await choose(page, label);
  };
  const says = (what, selector, text) => page.waitFor(what, `(document.querySelector(${JSON.stringify(selector)})?.textContent || '').includes(${JSON.stringify(text)})`, 15000);

  await tab('projects');
  await page.click('#git-workspace-worktrees-tab', 'Worktrees');
  await page.waitFor('what each one holds', `document.querySelectorAll('.wt-row').length === 5 && !document.querySelector('.wt').textContent.includes('Reading its files')`, 15000);
  await page.waitFor('what one still has', `${rowOf(kept)}.querySelector('.wt-facts').textContent.includes('1 file not committed')`);
  await picture();
  for (const [name, width, scale] of [['100', 1280, 1], ['200', 1280, 2], ['800-at-100', 800, 1], ['800-at-200', 800, 2]]) {
    await page.send('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: scale, mobile: false });
    await sleep(300);
    if (await page.eval(`document.querySelector('.git-workspace-view').scrollWidth > document.querySelector('.git-workspace-view').clientWidth`)) throw new Error(`it is wider than its view at ${name}`);
    await page.screenshot(path.join(out, `worktrees-${name}.png`));
  }
  await page.send('Emulation.clearDeviceMetricsOverride');

  // Why not, with the keyboard; the keyboard is back at the button afterwards.
  await page.eval(`${rowOf(linked)}.querySelector('.wt-more').focus()`);
  await page.enter();
  await page.waitFor('its menu', '!!document.querySelector(".ctx-menu")');
  await page.key('ArrowUp', { keyCode: 38 }); // the last one
  await page.enter();
  await says('the link', '.app-dialog-message', 'link that leads out of it: node_modules');
  await sleep(700);
  await page.enter();
  await page.waitFor('the keyboard to be back at its row', `!document.querySelector('.app-dialog') && ${rowOf(linked)}?.contains(document.activeElement)`);
  if (!fs.existsSync(path.join(at('shared'), 'keep.txt'))) throw new Error('what was behind the link is gone');

  // Its size, and its changes.
  await more('berth-plain', 'Size on disk');
  await page.waitFor('the size', `${rowOf(plain)}.textContent.includes(' on disk')`, 15000);
  await press('Changes in berth-kept');
  await page.waitFor('the open file of that worktree', `document.querySelector('.gg-panel')?.textContent.includes('cargo.txt')`, 15000);
  await page.escape();
  await page.waitFor('the panel to close', `!document.querySelector('.gg-panel')`);

  // The one without a folder.
  await press('Take worktrees without a folder off the list');
  await says('its path', '.app-dialog-message', 'berth-gone');
  await sleep(700);
  await page.sayYes();
  await page.waitFor('it to leave the list', `!${rowOf(gone)} && document.querySelectorAll('.wt-row').length === 4`, 15000);

  // Clean up: nothing is chosen, and nothing goes before it is.
  await press('More for the worktrees');
  await choose(page, 'Clean up…');
  await page.waitFor('the one that can go, and those that stay', `document.querySelectorAll('.wt-clean-row').length === 1 && document.querySelectorAll('.wt-clean-stay').length === 2`, 15000);
  await page.waitFor('nothing chosen', `!document.querySelector('.wt-clean-row input').checked && document.querySelector('.wt-clean .add-project-add-btn').disabled`);
  await says('the ignored file', '.wt-clean-note', 'scratch.tmp');
  await page.screenshot(path.join(out, 'worktrees-clean.png'));
  await page.eval(`document.querySelector('.wt-clean-row input').click()`);
  await press('Remove 1 worktree');
  await says('it to be done', '.wt-clean-note', 'Removed.');
  if (fs.existsSync(plain)) throw new Error('its folder is still there');
  if (!git('branch', '--list', 'berth/plain').toString().trim()) throw new Error('its branch is gone');
  await page.escape();
  await page.waitFor('it to leave the list', `!document.querySelector('.wt-clean') && !${rowOf(plain)}`, 15000);

  // A new one, and a session in it.
  await press('New worktree');
  await page.waitFor('a branch to start from', `document.querySelector('.wt-new select').value.startsWith('refs/heads/')`, 15000);
  await page.send('Input.insertText', { text: 'berth new' });
  await says('what is wrong with the name', '.wt-problem', 'cannot have spaces');
  await page.eval(`(() => { const el = document.querySelector('.wt-new input'); el.value = ''; el.focus(); })()`);
  await page.send('Input.insertText', { text: 'berth/new' });
  const made = await page.eval(`[...document.querySelectorAll('.wt-new input[type=text]')].at(-1).value`);
  if (path.basename(made) !== 'berth-new') throw new Error(`the folder is ${made}`);
  await page.screenshot(path.join(out, 'worktrees-new.png'));
  await page.enter();
  const id = await page.waitFor('the session', `activeSessionId && sessionMap.get(activeSessionId)?.projectPath === ${JSON.stringify(made)} && activeSessionId`, 20000);
  const program = await programOf(run, id);
  if (fs.realpathSync.native(program.cwd) !== fs.realpathSync.native(made)) throw new Error(`it runs in ${program.cwd}`);
  await page.waitFor('its terminal', shown(`.terminal-container.visible`));

  // It stays while the session runs.
  const project = await page.eval('selectedProject().id');
  const ask = (action, ...args) => page.eval(`window.api.gitWorktrees(${[action, project, run.harbor, ...args].map((one) => JSON.stringify(one)).join()})`);
  const running = await ask('check', made);
  if (running.stays?.[0] !== 'A session is running in it.') throw new Error(`with a session in it: ${JSON.stringify(running)}`);
  await page.eval(`window.api.stopSession(${JSON.stringify(id)}, { wait: true })`);
  await tab('projects');
  // A commit made on no branch, and an ignored file: the question names both.
  git('-C', made, 'checkout', '-q', '--detach');
  git('-C', made, 'commit', '-q', '--allow-empty', '-m', 'Lose the anchor');
  git('-C', made, 'checkout', '-q', 'berth/new');
  fs.writeFileSync(path.join(made, 'chart.tmp'), 'invented\n');
  await page.eval(`GitWorktrees.changed(); selectProject(${JSON.stringify(project)}, { tab: 'git' })`);
  await more('berth-new', 'Remove');
  await says('the question', '.app-dialog h3', 'Remove the worktree “berth-new”?');
  await says('the commit that goes', '.app-dialog-message', '1 older commit that no branch has goes with it: ');
  await says('its text', '.app-dialog-message', 'Lose the anchor');
  await says('the ignored file', '.app-dialog-message', 'chart.tmp');
  await page.screenshot(path.join(out, 'worktrees-remove.png'));
  await sleep(700);
  await page.sayYes();
  await page.waitFor('it to leave the list', `!${rowOf(made)} && document.querySelectorAll('.wt-row').length === 3`, 15000);
  if (fs.existsSync(made)) throw new Error('its folder is still there');
  await page.click('#git-workspace-changes-tab', 'Changes');
  await tab('sessions');
}

module.exports = { checkWorktrees };
