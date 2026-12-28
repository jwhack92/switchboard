'use strict';

// A set of its own with `--all`: the page Changes (public/changes-page.js), with real repositories, clicks and keys.
// Two folders have a file of the same name and one is all committed. What is staged, committed and discarded has to
// be in the folder that is open and nowhere else, and no project may be made for any of it.
// Alone: npm run smoke -- --changes-page

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { App, waitFor } = require('./app');
const { shown, createChecks } = require('./checks');
const { encodeProjectPath } = require('../../encode-project-path');
const { makeTranscript } = require('./transcripts');

const HOUR = 3600 * 1000;
const at = (n, title, where) => ({ id: `ac${n + 10}1111-1111-4111-8111-111111111111`, title, where });
const GATE = at(0, 'Paint the gate', 'harbor');
const LAMP = at(1, 'Oil the lamp', 'lighthouse');
const CRATES = at(2, 'Count the crates', 'pier');
const q = JSON.stringify;
const PAGE = '#changes-viewer';
const LIST = '#changes-content';
const FIELD = '#git-commit-text';
const BEFORE = 'one\ntwo\nthree\n';

const gitIn = (run, where, args, env = {}) => execFileSync('git', args, { cwd: run[where], env: { ...run.env, ...env }, stdio: 'pipe' }).toString().trim();

function fill(run) {
  for (const { id, title, where } of [GATE, LAMP, CRATES]) {
    const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(run[where]));
    fs.mkdirSync(dir, { recursive: true });
    const changed = where === 'harbor' ? [
      ['assistant', [{ type: 'tool_use', id: 'toolu_changes_1', name: 'Write', input: { file_path: path.join(run.harbor, 'notes.txt'), content: 'harbor\n' } }]],
      ['user', [{ type: 'tool_result', tool_use_id: 'toolu_changes_1', content: 'The file was written.' }]],
    ] : [];
    fs.writeFileSync(path.join(run[where], 'notes.txt'), BEFORE);
    fs.writeFileSync(path.join(run[where], 'other.txt'), BEFORE);
    gitIn(run, where, ['init', '-q', '-b', 'main']);
    for (const [key, value] of [['user.name', 'Smoke'], ['user.email', 'smoke@example.invalid'], ['commit.gpgSign', 'false']]) gitIn(run, where, ['config', key, value]);
    gitIn(run, where, ['add', '.']);
    // What a session changed before the last commit is committed: so the commit is older than the session.
    const date = new Date(Date.now() - 2 * HOUR).toISOString();
    gitIn(run, where, ['commit', '-q', '-m', 'Begin'], { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
    fs.writeFileSync(path.join(dir, `${id}.jsonl`), makeTranscript({ sessionId: id, cwd: run[where], title, startMs: Date.now() - 60000, blocks: changed }));
  }
  const write = (where, name, text, msAgo) => {
    fs.writeFileSync(path.join(run[where], name), text);
    fs.utimesSync(path.join(run[where], name), new Date(Date.now() - msAgo), new Date(Date.now() - msAgo));
  };
  write('lighthouse', 'notes.txt', 'lighthouse\n', HOUR);
  write('harbor', 'notes.txt', 'harbor\n', 120000);
  write('harbor', 'other.txt', 'harbor too\n', 180000);
}

async function runChecks(run, out, results) {
  const app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log'), activeOnTop: true });
  let page = null;
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });
  const same = (what, is, should) => { if (q(is) !== q(should)) throw new Error(`${what}: ${q(is)}, not ${q(should)}`); };
  const names = `[...document.querySelectorAll('${LIST} .cp-folder-name')].map((el) => el.textContent)`;
  const name = (where) => path.basename(run[where]);
  /** Clicks a button of the list or the page, found by what it is about. */
  const press = async (what, find) => {
    await page.waitFor(what, `(() => {
      document.querySelectorAll('[data-smoke-changes]').forEach((el) => el.removeAttribute('data-smoke-changes'));
      const el = ${find};
      el?.setAttribute('data-smoke-changes', '');
      return !!el?.checkVisibility();
    })()`);
    await page.click('[data-smoke-changes]', what);
  };
  const folder = (where) => press(`the folder ${where}`, `[...document.querySelectorAll('${LIST} .cp-folder')].find((el) => el.querySelector('.cp-folder-name').textContent === ${q(name(where))})`);
  const file = (where, title) => press(`${title} of ${where}`, `[...document.querySelectorAll('${LIST} .cp-part')].find((el) => el.querySelector('.cp-folder-name').textContent === ${q(name(where))})?.querySelector('.cp-file[title="${title}"]')`);
  const opened = (where, files) => page.waitFor(`${where} beside the list`, `ChangesPage.isOpen() && document.querySelector('${PAGE} .cp-title').textContent === ${q(name(where))}
    && [...document.querySelectorAll('${PAGE} .git-file-row')].map((el) => el.title).sort().join() === ${q(files.join())}`, 20000);
  const diff = (text) => page.waitFor(`the line "${text}"`, `[...document.querySelectorAll('${PAGE} .gd-row.add')].some((el) => el.textContent.includes(${q(text)}))`, 20000);
  const type = async (text) => { await page.click(FIELD, 'the message'); await page.key('a', { code: 'KeyA', keyCode: 65, modifiers: 2 }); await page.send('Input.insertText', { text }); };
  const log = (where) => gitIn(run, where, ['log', '--format=%s']).split('\n');
  const state = (where) => gitIn(run, where, ['status', '--porcelain']).split('\n').filter(Boolean).map((line) => line.trim());

  await check('the page Changes has each folder with changes, the newest on top, and none where all is committed', async () => {
    [page] = await app.windows(1);
    await page.waitFor('the line of all sessions', `!!document.querySelector('.others-head')`, 20000);
    await page.click('.sidebar-tab[data-tab="changes"]', 'the icon Changes');
    await page.waitFor('two folders', `${names}.length === 2`, 20000);
    same('the folders', await page.eval(names), [name('harbor'), name('lighthouse')]);
    await opened('harbor', ['notes.txt', 'other.txt']);
    await page.waitFor('the session that changed the file', `document.querySelector('${LIST} .cp-file[title="notes.txt"] .cp-by')?.textContent === ${q(GATE.title)}`, 20000);
    await picture();
  });
  if (results.at(-1).outcome !== 'PASS') return;

  await check('files of the same name in two folders are not confused, and each folder keeps its message', async () => {
    await file('harbor', 'notes.txt');
    await diff('harbor');
    await type('Paint it');
    await file('lighthouse', 'notes.txt');
    await opened('lighthouse', ['notes.txt']);
    await diff('lighthouse');
    same('the message of the other folder', await page.eval(`document.querySelector('${FIELD}').value`), '');
    await folder('harbor');
    await opened('harbor', ['notes.txt', 'other.txt']);
    await page.waitFor('its message again', `document.querySelector('${FIELD}').value === 'Paint it'`);
  });

  await check('a commit takes what was staged in the folder that is open, and nothing of the other', async () => {
    await file('harbor', 'notes.txt');
    await diff('harbor');
    await page.eval(`document.querySelector('${PAGE} .git-file-row[title="notes.txt"]').focus()`);
    await page.key('s', { code: 'KeyS', keyCode: 83 });
    await page.waitFor('one staged', `document.getElementById('git-commit-why')?.textContent.includes('1 file staged')`, 10000);
    same('the index of the other folder', gitIn(run, 'lighthouse', ['diff', '--cached', '--name-only']), '');
    await page.click(FIELD, 'the message');
    await page.key('Enter', { keyCode: 13, modifiers: 2 });
    await waitFor('the commit', () => log('harbor').length === 2, 20000);
    same('the commits here', log('harbor'), ['Paint it', 'Begin']);
    same('the commits there', log('lighthouse'), ['Begin']);
    same('what is left', [state('harbor'), state('lighthouse')], [['M other.txt'], ['M notes.txt']]);
    await page.waitFor('it to leave the list', `!document.querySelector('${LIST} .cp-part').querySelector('.cp-file[title="notes.txt"]')`, 10000);
    same('the folders are in their places', await page.eval(names), [name('harbor'), name('lighthouse')]);
    await picture();
  });

  await check('away and back: the page is a stop of Back, a search narrows the list, and no project was made', async () => {
    await page.fill('#search-input', 'lighthouse', 'the search');
    await page.waitFor('the one folder', `${names}.join() === ${q(name('lighthouse'))}`);
    await page.fill('#search-input', '', 'the search');
    await page.waitFor('both', `${names}.length === 2`);
    await page.click('.sidebar-tab[data-tab="stats"]', 'Stats');
    await page.waitFor('Stats', `(${shown('#stats-viewer')}) && !ChangesPage.isOpen()`);
    await page.eval('goInViewHistory(-1); 1');
    await opened('harbor', ['other.txt']);
    same('projects', await page.eval('cachedProjectTree.projects.length'), 0);
  });

  await check('once all is committed no file is left, and the page says so', async () => {
    for (const where of ['harbor', 'lighthouse']) gitIn(run, where, ['commit', '-qam', 'The rest']);
    await page.click('.sidebar-tab[data-tab="sessions"]', 'Sessions');
    await page.click('.sidebar-tab[data-tab="changes"]', 'the icon Changes');
    await page.waitFor('all committed', `!document.querySelector('${LIST} .cp-file') && /committed/.test(document.querySelector('${LIST}').textContent + document.querySelector('${PAGE}').textContent)`, 20000);
    await picture();
  });
}

module.exports = { projects: { harbor: 'harbor', lighthouse: 'lighthouse', pier: 'pier' }, fill, runChecks, totalMs: 180000 };
