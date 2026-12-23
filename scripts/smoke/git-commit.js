'use strict';

// A commit from the Git tab with its hooks, and "Discard changes…" with the recycle
// bin of the system: the page, main, git and the shell together. Called by more.js,
// in its app.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { waitFor, sleep } = require('./app');
const { shown, choose } = require('./checks');

async function checkGitCommit({ page, run, out, tab, picture }) {
  const repo = path.join(path.dirname(run.harbor), 'ship yard');
  const write = (name, text, options) => { fs.mkdirSync(path.dirname(path.join(repo, name)), { recursive: true }); fs.writeFileSync(path.join(repo, name), text, options); };
  const read = (name) => fs.readFileSync(path.join(repo, name), 'utf8').replace(/\r\n/g, '\n'); // Git for Windows can write them (core.autocrlf)
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Smoke', '-c', 'user.email=smoke@example.invalid', '-c', 'commit.gpgSign=false', ...args], { cwd: repo, env: run.env, stdio: 'pipe' }).toString().trim();
  write('hull.js', 'let hull = 1;\n');
  write('mast.js', 'let mast = 1;\n');
  write('sail.js', 'let sail = 1;\n');
  git('init', '-q');
  for (const [key, value] of [['user.name', 'Smoke'], ['user.email', 'smoke@example.invalid'], ['commit.gpgSign', 'false']]) git('config', key, value);
  git('add', '.');
  git('commit', '-q', '-m', 'Lay the keel');
  // It waits for a file, and refuses a message with a certain word.
  write('.git/hooks/commit-msg', '#!/bin/sh\necho started > .git/hook-started\nwhile [ -f .git/hook-waits ]; do sleep 0.1; done\nif grep -q wrong "$1"; then echo "hull.js: this word is not wanted"; exit 1; fi\n', { mode: 0o755 });
  for (const name of ['hull', 'mast', 'sail']) write(`${name}.js`, `let ${name} = 2;\n`);
  write('new.txt', 'new\n');

  const press = (key, more) => page.key(key, { code: `Key${key.toUpperCase()}`, keyCode: key.toUpperCase().charCodeAt(0), ...more });
  const commitKey = () => page.key('Enter', { keyCode: 13, modifiers: 2 });
  const why = (text) => page.waitFor(`"${text}" beside the button`, `document.getElementById('git-commit-why')?.textContent.includes(${JSON.stringify(text)})`);
  const field = '#git-commit-text';
  const fileRow = (name) => `.git-file-row[title="${name}"]`;
  const type = async (text) => { await page.click(field, 'the message'); await press('a', { modifiers: 2 }); await page.send('Input.insertText', { text }); };
  const pictures = async (name) => {
    for (const [at, scale] of [['100', 1], ['200', 2]]) {
      await page.send('Emulation.setDeviceMetricsOverride', { width: 800, height: 600, deviceScaleFactor: scale, mobile: false });
      await sleep(400);
      await page.eval(`document.querySelector('.gd-commit').scrollIntoView({ block: 'nearest' })`);
      await page.screenshot(path.join(out, `commit-${name}-800-at-${at}.png`));
    }
    await page.send('Emulation.clearDeviceMetricsOverride');
    await sleep(200);
    await page.screenshot(path.join(out, `commit-${name}.png`));
  };
  const answerYes = async (what, text) => {
    await page.waitFor(what, `(${shown('.app-dialog')}) && document.querySelector('.app-dialog').textContent.includes(${JSON.stringify(text)})`);
    await sleep(700); // a key sooner than this is taken for a slip (dialogs.js)
  };

  const before = await page.eval(`JSON.stringify(['gitDiffScope', 'gitDiffGroups'].map((key) => [key, localStorage.getItem(key)]))`);
  await page.eval(`localStorage.setItem('gitDiffScope', 'one'); localStorage.removeItem('gitDiffGroups')`);
  const made = await page.eval(`window.api.createProject({ name: 'Smoke shipyard', folders: [{ path: ${JSON.stringify(repo)}, mode: 'in-place' }] })`);
  if (made.error) throw new Error(made.error);
  const id = JSON.stringify(made.id || made.project?.id);
  try {
    await page.eval('loadProjects()');
    await tab('projects');
    await page.eval(`selectProject(${id}, { tab: 'git' }); 1`);
    await why('Nothing is staged');
    await page.waitFor('the sessions of the files', `document.querySelector('.gd-by-hint')?.textContent.startsWith('Known from') && document.querySelectorAll('.git-file-row').length === 4`);

    // The message stays over another view and a load of the page. The first line is counted.
    await type(`Paint ${'the hull '.repeat(8)}`);
    await page.waitFor('the count of the first line', `/77 characters/.test(document.querySelector('.gd-commit-long').textContent)`);
    await page.click('#git-workspace-history-tab', 'History');
    await page.waitFor('the history', `!document.querySelector('${field}')`);
    await page.click('#git-workspace-changes-tab', 'Changes');
    await page.waitFor('the message again', `document.querySelector('${field}')?.value.startsWith('Paint the hull')`);
    if (!await page.eval(`localStorage.getItem('gitCommitText:' + gitTabState(${id}).repositories[0].root)?.includes('Paint the hull')`)) throw new Error('the message is not kept for after a restart');

    // Only what is staged, and the hook that refuses is heard.
    await page.eval(`window.api.projectGitStage(${id}, ${JSON.stringify(repo)}, ['hull.js'], true).then((answer) => showGitChanges(selectedProject(), ${JSON.stringify(repo)}, answer.changes))`);
    await why('1 file staged');
    await type('A wrong word');
    await commitKey();
    await page.waitFor('what the hook said', `document.querySelector('.gd-commit-output').textContent === 'hull.js: this word is not wanted'`);
    await pictures('refused');
    if (git('rev-list', '--count', 'HEAD') !== '1') throw new Error('there is a commit that the hook refused');

    // A hook that takes its time holds nobody: the page goes on, and a session is mentioned.
    write('.git/hook-waits', '');
    fs.rmSync(path.join(repo, '.git', 'hook-started'));
    await page.eval(`sessionMap.set('5a0e0000-0000-4000-8000-0000000000aa', { sessionId: '5a0e0000-0000-4000-8000-0000000000aa', name: 'Rigger', projectPath: ${JSON.stringify(repo)} }); applySessionSignal('5a0e0000-0000-4000-8000-0000000000aa', { live: true, busy: true, busySinceMs: Date.now() })`);
    await page.waitFor('the session that works here', `document.querySelector('.gd-commit-sessions').textContent.startsWith('A session is working in this folder, and may stage or commit too: “Rigger”')`);
    await type('Paint the hull\n\n# in green');
    await commitKey();
    await waitFor('the hook to run', () => fs.existsSync(path.join(repo, '.git', 'hook-started')));
    await why('may take a while');
    await page.click(fileRow('mast.js'), 'another file');
    await page.waitFor('its diff', `document.querySelector('.gd-file').getAttribute('aria-label') === 'mast.js' && !!document.querySelector('.gd-row.add')`);
    await pictures('running');
    fs.rmSync(path.join(repo, '.git', 'hook-waits'));
    await page.waitFor('the commit', `/^Committed [0-9a-f]{4,} Paint the hull$/.test(document.querySelector('.gd-commit-said').textContent)`);
    await page.waitFor('the new list', `document.querySelectorAll('.git-file-row').length === 3 && document.querySelector('${field}').value === ''`);
    await page.eval(`applySessionSignal('5a0e0000-0000-4000-8000-0000000000aa', null); sessionMap.delete('5a0e0000-0000-4000-8000-0000000000aa')`);
    if (git('log', '-1', '--format=%B') !== 'Paint the hull\n\n# in green' || git('show', '--format=', '--name-only', 'HEAD') !== 'hull.js') throw new Error('another commit than the one asked for');
    await pictures('made');

    // Amend, with the message filled in.
    await page.click('#git-commit-amend', 'Amend the last commit');
    await page.waitFor('its message', `document.querySelector('${field}').value === 'Paint the hull\\n\\n# in green'`);
    await type('Paint the hull green');
    await commitKey();
    await page.waitFor('the amended commit', `/^Amended [0-9a-f]{4,} Paint the hull green$/.test(document.querySelector('.gd-commit-said').textContent)`);
    if (git('log', '--format=%s') !== 'Paint the hull green\nLay the keel') throw new Error(`not amended: ${git('log', '--format=%s')}`);

    // It is pushed while the next words for it are written: they stay, for a commit of their own.
    await page.click('#git-commit-amend', 'Amend the last commit');
    await page.waitFor('its message', `document.querySelector('${field}').value === 'Paint the hull green'`);
    await type('Paint the hull green, twice');
    const branch = git('rev-parse', '--abbrev-ref', 'HEAD');
    for (const [key, value] of [['remote.origin.url', repo], ['remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*'], [`branch.${branch}.remote`, 'origin'], [`branch.${branch}.merge`, `refs/heads/${branch}`]]) git('config', key, value);
    git('update-ref', `refs/remotes/origin/${branch}`, 'HEAD');
    await page.eval(`renderProjectGitTab(selectedProject(), document.getElementById('git-workspace-view'))`);
    await page.waitFor('no more to amend, and the words still there', `document.querySelector('.gd-commit-amend').hidden && document.querySelector('${field}').value === 'Paint the hull green, twice'`);
    git('config', '--remove-section', 'remote.origin');
    git('config', '--remove-section', `branch.${branch}`);
    git('update-ref', '-d', `refs/remotes/origin/${branch}`);

    // The index changed behind the page: nothing is committed.
    await page.eval(`window.api.projectGitStage(${id}, ${JSON.stringify(repo)}, ['mast.js'], true).then((answer) => showGitChanges(selectedProject(), ${JSON.stringify(repo)}, answer.changes))`);
    await why('1 file staged');
    await type('Two files');
    // Not while a session of another check has the list read again: then the page knows.
    await page.eval(`window.smokeRefresh = refreshSideData; refreshSideData = () => {}; gitTabState(${id}).request++; 1`);
    git('add', 'sail.js');
    await commitKey();
    await page.waitFor('the reason', `document.querySelector('.gd-commit-failed-why').textContent.includes('not what was on screen')`);
    await page.eval('refreshSideData = window.smokeRefresh; 1');
    if (git('rev-list', '--count', 'HEAD') !== '2') throw new Error('what nobody saw was committed');
    await why('2 files staged');
    git('reset', '-q');

    // Several files, from the keyboard, and the question. On Linux without a bin all stays as it is.
    await page.eval(`renderProjectGitTab(selectedProject(), document.getElementById('git-workspace-view'))`);
    await why('Nothing is staged');
    await page.eval(`document.querySelector('${fileRow('mast.js')}').focus()`);
    await page.key('ArrowDown', { keyCode: 40, modifiers: 8 });
    await page.key('ArrowDown', { keyCode: 40, modifiers: 8 });
    await page.waitFor('three files selected', `document.querySelector('.gd-picked-count').textContent === '3 selected' && document.querySelectorAll('.git-file-row.picked[aria-description="Selected"]').length === 3`);
    await picture();
    await page.eval(`document.activeElement.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))`);
    await page.waitFor('the menu', `!!document.querySelector('.ctx-menu')`);
    await pictures('menu');
    await choose(page, 'Discard changes of 3 files…');
    await answerYes('the question', 'mast.js\nsail.js');
    await pictures('question');
    await page.sayYes();
    await page.waitFor('the clean list, and where the text is', `document.querySelector('.app-dialog')?.textContent.includes('recycle bin') || !!document.querySelector('#git-clean .gd-commit')`);
    if (await page.eval(shown('.app-dialog'))) {
      const text = await page.eval(`document.querySelector('.app-dialog').textContent`);
      if (process.platform !== 'linux' || read('mast.js') !== 'let mast = 2;\n' || read('new.txt') !== 'new\n') throw new Error(`not discarded: ${text}`);
      console.log(`  this computer has no recycle bin, and nothing was discarded: ${text}`);
      await sleep(700);
      await page.enter();
    } else {
      if (git('status', '--porcelain') || read('mast.js') !== 'let mast = 1;\n') throw new Error('the files are not as in the last commit');
      await page.waitFor('where the text is', `/^Discarded: 3 files\\. In the .+ship yard \\(discarded/.test(document.querySelector('.gd-commit-said').textContent)`);
      await pictures('clean');
    }
  } finally {
    await page.send('Emulation.clearDeviceMetricsOverride').catch(() => {});
    fs.rmSync(path.join(repo, '.git', 'hook-waits'), { force: true });
    await page.eval(`if (window.smokeRefresh) refreshSideData = window.smokeRefresh;
      for (const [key, value] of ${before}) { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); }
      sessionMap.delete('5a0e0000-0000-4000-8000-0000000000aa'); window.api.deleteProject(${id}).then(() => loadProjects())`);
    await tab('sessions');
  }
}

module.exports = { checkGitCommit };
