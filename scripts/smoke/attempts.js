'use strict';

// A set of its own with `--all`: one task for several sessions. They are started from
// the + of a folder, stand together in every window, are compared, and one is kept.
// Alone: npm run smoke -- --attempts
//
// What goes and what stays is tested in test/session-attempts.test.js.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { App, waitFor, sleep } = require('./app');
const { row, shown, openOlder, newWindow, programs, isAlive, hasKeyboard, createChecks } = require('./checks');
const { encodeProjectPath } = require('../../encode-project-path');
const { makeTranscript } = require('./transcripts');
const { fillUsualDay2, checkUsualDay2 } = require('./usual-day-2');

const SESSION = { id: 'd1111111-1111-4111-8111-111111111111', title: 'Paint the pier' };
const TASK = 'Mend the net <b>today</b>\n\nIt has a hole at the left side.';
const NAME = 'Mend the net <b>today</b>';

const git = (run, cwd, ...args) => execFileSync('git', ['-c', 'user.name=Smoke', '-c', 'user.email=smoke@example.invalid', ...args], { cwd, env: run.env, stdio: 'pipe' });

function fill(run) {
  fs.writeFileSync(path.join(run.harbor, 'net.js'), Array.from({ length: 30 }, (_, i) => `const knot${i} = ${i};`).join('\n') + '\n');
  git(run, run.harbor, 'init', '-q', '-b', 'main');
  git(run, run.harbor, 'add', '.');
  git(run, run.harbor, 'commit', '-q', '-m', 'Tie the net');
  fs.writeFileSync(path.join(run.harbor, 'note.txt'), 'not committed\n');
  const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(run.harbor));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${SESSION.id}.jsonl`), makeTranscript({ sessionId: SESSION.id, cwd: run.harbor, title: SESSION.title, startMs: Date.now() - 3600000, turns: 3 }));
  fillUsualDay2(run, SESSION);
}

async function runChecks(run, out, results) {
  let app = null;
  let page = null;
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });
  await check('the app starts for a task with several attempts', async () => {
    if (run.over) throw new Error('the run is over');
    app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log') });
    [page] = await app.windows(1);
    await openOlder(page);
    await page.waitFor('the session in the list', shown(row(SESSION)), 15000);
  });
  if (results.at(-1).outcome !== 'PASS') return;

  const type = (text) => page.send('Input.insertText', { text });
  const says = (what, selector, text) => page.waitFor(what, `(document.querySelector(${JSON.stringify(selector)})?.textContent || '').includes(${JSON.stringify(text)})`, 15000);
  /** One picture for each size, and nothing may stand out of `box`. */
  const sizes = async (name, box) => {
    try {
      for (const [size, width, height, scale] of [['100', 1280, 800, 1], ['200', 1280, 800, 2], ['800-at-200', 800, 600, 2]]) {
        await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });
        await sleep(300);
        await page.screenshot(path.join(out, `attempts-${name}-${size}.png`));
        const wide = await page.eval(`(() => { const box = document.querySelector(${JSON.stringify(box)}); const at = box.getBoundingClientRect(); return at.left < 0 || at.right > innerWidth || box.scrollWidth > box.clientWidth + 1; })()`);
        if (wide) throw new Error(`${name} does not fit at ${size}`);
      }
    } finally { await page.send('Emulation.clearDeviceMetricsOverride'); }
  };
  const started = () => programs(run).filter((one) => one.args.at(-1) === TASK).sort((a, b) => (a.cwd < b.cwd ? -1 : 1));
  const button = (text) => `[...document.querySelectorAll('.at-column')].map((el) => [...el.querySelectorAll('button')].find((b) => b.textContent.startsWith(${JSON.stringify(text)})))`;
  let trees = [];

  await check('three sessions start with one task, each in a worktree of its own, and stand under its name', async () => {
    const head = `#${await page.eval(`'ph-' + folderId(${JSON.stringify(run.harbor)})`)}`;
    await page.click(`${head} .project-new-btn`, 'the + of the folder');
    await page.eval(`[...document.querySelectorAll('.popover-option')].find((el) => el.textContent.includes('Several attempts')).click()`);
    await page.waitFor('the keyboard in the text', `document.activeElement?.matches('.attempts-text')`);
    await says('what they start without', '.attempts-note', '1 file in this folder is not committed');
    await type(TASK);
    await page.eval(`document.querySelectorAll('.attempts-count input')[1].click()`);
    await page.eval(`document.querySelector('.attempts-row input').focus()`);
    await type('opus');
    await page.eval(`(() => { const el = document.querySelector('.attempts-row select'); el.value = 'high'; el.dispatchEvent(new Event('change')); })()`);
    await sizes('start', '.attempts-dialog');
    await page.eval(`document.querySelector('.attempts-text').focus()`);
    await page.key('Enter', { keyCode: 13, modifiers: 2 });
    await waitFor('three programs', () => started().length === 3, 30000);
    trees = started().map((one) => one.cwd);
    if (new Set(trees).size !== 3 || trees.some((tree) => !/mend-the-net-b-today-b-\d$/.test(tree))) throw new Error(`they run in ${trees.join()}`);
    const [first, second] = started().map((one) => one.args.join(' '));
    if (!first.includes('--model opus') || !first.includes('--effort high')) throw new Error(`the first was started with ${first}`);
    if (/--model|--effort|--worktree/.test(second)) throw new Error(`the second was started with ${second}`);
    await page.waitFor('the group', `document.querySelectorAll('.attempts-group .session-item').length === 3 && document.querySelector('.attempts-group .project-name').textContent === ${JSON.stringify(NAME)}`, 15000);
    await says('how the first was started', '.attempts-group .session-summary', 'Attempt 1 · opus, high effort');
    await page.waitFor('what each does', `[...document.querySelectorAll('.attempt-now')].every((el) => el.textContent)`);
    await picture();
  });

  await check('the group is the same in another window and after a reload, and its keys work', async () => {
    const before = [...app.pages];
    await newWindow(page);
    const other = (await app.windows(2)).find((one) => !before.includes(one));
    await other.waitFor('the group there', `document.querySelectorAll('.attempts-group .session-item').length === 3`, 20000);
    await other.eval('window.close()').catch(() => {});
    await waitFor('the window to close', () => other.closed);
    app.pages = app.pages.filter((one) => one !== other);
    await page.eval('window.smokeBefore = true; location.reload()').catch(() => {});
    await page.waitFor('the group after a reload', `!window.smokeBefore && document.querySelectorAll('.attempts-group .session-item').length === 3`, 20000);
    await page.eval(`document.querySelector('.attempts-header').focus()`);
    await page.key('ArrowLeft', { keyCode: 37 });
    await page.waitFor('it to be folded', `document.querySelector('.attempts-header').getAttribute('aria-expanded') === 'false' && !${shown('.attempts-group .session-item')}`);
    await page.key('ArrowRight', { keyCode: 39 });
    await page.waitFor('it to be open', shown('.attempts-group .session-item'));
    await page.eval(`ListViews.choose({ group: 'state' })`);
    await page.waitFor('it over the groups by state', `document.querySelector('#sidebar-content .project-group')?.matches('.attempts-group') && !!document.querySelector('.state-group, .attempts-group')`);
    await page.eval(`ListViews.choose({ group: 'folder' })`);
  });

  await check('the attempts are compared: what each did, and one file beside each other', async () => {
    fs.writeFileSync(path.join(trees[0], 'net.js'), fs.readFileSync(path.join(trees[0], 'net.js'), 'utf8').replace('knot3 = 3', 'knot3 = 33'));
    fs.writeFileSync(path.join(trees[0], 'test-of-the-net.js'), '// new\n// <img src=x onerror=alert(1)>\n');
    git(run, trees[0], 'add', '.');
    git(run, trees[0], 'commit', '-q', '-m', 'Mend it');
    fs.writeFileSync(path.join(trees[1], 'net.js'), 'const net = [];\n');
    await page.click('.attempts-compare-btn', 'Compare');
    await page.waitFor('three columns', `document.querySelectorAll('.at-column').length === 3 && !document.querySelector('.at-column[aria-busy]')`, 20000);
    const facts = await page.eval(`[...document.querySelectorAll('.at-column')].map((el) => [...el.querySelectorAll('dd')].slice(3).map((dd) => dd.textContent).join('|'))`);
    const wanted = ['1|2 +3 −1all committed', '0|1 +1 −301 not committed', '0|0\u00a0'];
    if (facts.join() !== wanted.join()) throw new Error(`they say ${facts.join()}`);
    await page.waitFor('the last answer', `[...document.querySelectorAll('.at-said')].every((el) => el.textContent.startsWith('heard: Mend the net <b>'))`, 15000);
    const list = await page.eval(`[...document.querySelectorAll('.at-file[data-path]')].map((el) => el.dataset.path).join()`);
    if (list !== 'net.js,test-of-the-net.js') throw new Error(`the files are ${list}`);
    await page.waitFor('the diffs', `document.querySelectorAll('.at-diff').length === 3 && document.querySelector('.at-diff .gg-line-add')?.textContent.includes('knot3 = 33') && document.querySelectorAll('.at-diff')[2].textContent.includes('Not changed')`, 15000);
    await picture();
    await sizes('compare', '.at-view');
    await page.eval(`document.querySelector('.at-file[data-path]').focus()`);
    await page.key('ArrowDown', { keyCode: 40 });
    await page.enter();
    await page.waitFor('the text of the new file as text', `document.querySelector('.at-diff .gg-line-add')?.parentElement.textContent.includes('<img src=x') && !document.querySelector('.at-diff img')`, 15000);
    // A session of it, and back.
    await page.eval(`${button('Open session')}[1].click()`);
    const second = started()[1].sessionId;
    await page.waitFor('the panel to be gone', `!document.querySelector('.gg-panel')`);
    await hasKeyboard(page, second);
  });

  await check('one is kept: the others stop, a worktree with open files stays, and nothing is merged', async () => {
    const [first, second, third] = started();
    await page.click('.attempts-compare-btn', 'Compare');
    await page.waitFor('the columns', `document.querySelectorAll('.at-column').length === 3`);
    await page.eval(`${button('Keep this one')}[0].click()`);
    await says('the question', '.app-dialog-message', '2 sessions of the other attempts are stopped.');
    await sleep(700); // a click sooner than this is taken for a slip (dialogs.js)
    await picture();
    await page.sayYes();
    await waitFor('the others to end', () => !isAlive(second.pid) && !isAlive(third.pid));
    await page.waitFor('what can go and what stays', `document.querySelectorAll('.wt-clean-row').length === 1 && document.querySelector('.wt-clean-stay')?.textContent.includes('1 file is not committed: net.js')`, 20000);
    await page.waitFor('its style sheet', `getComputedStyle(document.querySelector('.wt-clean-row')).display === 'grid'`);
    await sizes('others', '.wt-dialog');
    await page.eval(`document.querySelector('.wt-clean-row input').click()`);
    await page.click('.wt-clean .add-project-add-btn', 'Remove');
    await says('it to be done', '.wt-clean-note', 'Removed.');
    await page.escape();
    await page.waitFor('the group and the page to be gone', `!document.querySelector('.attempts-group') && !document.querySelector('.gg-panel') && !document.querySelector('.wt-clean')`, 15000);
    if (!isAlive(first.pid)) throw new Error('the one that was kept has ended');
    if (!fs.existsSync(trees[0]) || !fs.existsSync(path.join(trees[1], 'net.js')) || fs.existsSync(trees[2])) throw new Error('the wrong worktrees are there');
    const branches = git(run, run.harbor, 'branch', '--format=%(refname:short)').toString().trim().split('\n');
    if (branches.length !== 4) throw new Error(`the branches are ${branches.join()}`);
    if (git(run, run.harbor, 'log', '--format=%s', 'main').toString().trim() !== 'Tie the net') throw new Error('main has another commit');
    await hasKeyboard(page, first.sessionId, 'once it is the one that was kept');
    await page.waitFor('the one that was kept in the list', shown(`.session-item[data-session-id="${first.sessionId}"]`));
  });

  const [kept] = started();
  await checkUsualDay2({ page, run, check, picture, session: SESSION, kept, open: trees[1] });
}

module.exports = { projects: { harbor: 'harbor' }, fill, runChecks, totalMs: 180000 };
