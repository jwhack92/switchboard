'use strict';

// Deleting a session for good, the options a session starts again with, a file that is
// written under its diff, the hints of the status bar, and the branches of a
// project. Called by more.js, in its app.

const fs = require('fs');
const path = require('path');
const { row, shown, rowMenu, programOf, says, hasKeyboard, toggleFilter, openOlder, running } = require('./checks');
const { waitFor, sleep } = require('./app');
const { makeTranscript } = require('./transcripts');
const { encodeProjectPath } = require('../../encode-project-path');

const DOOMED = { id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', title: 'Sink the old boat' };
const BRANCH = 'paint/the-long-pier-with-all-its-lamps';

function smallGets({ run, out, outsideDir, outside, SESSIONS, tab, open, page: now, git }) {
  const projects = path.join(run.home, '.claude', 'projects');
  const menuItem = (label) => `[...document.querySelectorAll('.ctx-item')].find((el) => el.textContent.trim().startsWith(${JSON.stringify(label)}))`;
  /** The window at 800 pixels, once at 100 and once at 200 percent. */
  const narrow = async (name, what) => {
    const page = now();
    try {
      for (const [percent, deviceScaleFactor] of [[100, 1], [200, 2]]) {
        await page.send('Emulation.setDeviceMetricsOverride', { width: 800, height: 600, deviceScaleFactor, mobile: false });
        await sleep(300);
        await page.eval(`document.querySelector(${JSON.stringify(what)})?.scrollIntoView({ block: 'center' })`);
        const cut = await page.eval(`[...document.querySelectorAll(${JSON.stringify(what)})].filter((el) => { const b = el.getBoundingClientRect(); return b.width && (b.right > innerWidth + 1 || b.left < -1); }).length`);
        if (cut) throw new Error(`${cut} parts stand out of a window 800 wide`);
        await page.screenshot(path.join(out, `gets-${name}-800-at-${percent}.png`));
      }
    } finally { await page.send('Emulation.clearDeviceMetricsOverride'); }
  };

  return [
    ['an archived session is deleted for good: asked for, and into the recycle bin', async (picture) => {
      const page = now();
      const earlier = outside().length;
      await tab('sessions');
      const file = path.join(projects, encodeProjectPath(run.harbor), `${DOOMED.id}.jsonl`);
      fs.writeFileSync(file, makeTranscript({ sessionId: DOOMED.id, cwd: run.harbor, title: DOOMED.title, startMs: Date.now() - 60000 }));
      fs.mkdirSync(path.join(run.home, '.claude', 'file-history', DOOMED.id), { recursive: true });
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1000, y: 650 }); // the list waits while the pointer is on it
      await page.waitFor('it to be known', `sessionMap.has(${JSON.stringify(DOOMED.id)})`, 15000);
      await openOlder(page);
      await page.waitFor('it in the list', shown(row(DOOMED)));
      await page.click(`${row(DOOMED)} .session-more-btn`, 'its menu');
      await page.waitFor('the menu', `!!(${menuItem('Archive')})`);
      if (await page.eval(`!!(${menuItem('Delete for good')})`)) throw new Error('it is offered for one that is not archived');
      await page.escape();
      await page.eval(`window.api.archiveSession(${JSON.stringify(DOOMED.id)}, 1).then(() => loadProjects())`);
      await toggleFilter(page, 'Archived');
      await openOlder(page);
      await page.waitFor('it among the archived', `(${shown(row(DOOMED))}) && sessionMap.get(${JSON.stringify(DOOMED.id)}).archived === 1`);
      const ask = async () => {
        await rowMenu(page, DOOMED, 'Delete for good');
        await page.waitFor('the question', `document.querySelector('.app-dialog-message')?.textContent.startsWith('Delete “${DOOMED.title}”?')`);
        await sleep(400); // a key sooner than this is no answer (dialogs.js)
      };
      await ask();
      await narrow('delete', '.app-dialog, .app-dialog *');
      await picture();
      await page.escape();
      await sleep(200);
      if (!fs.existsSync(file)) throw new Error('it was deleted without a yes');
      await ask();
      const before = outside().length; // other checks have binned something too
      await page.enter();
      await page.waitFor('it to leave the list', `!document.querySelector(${JSON.stringify(row(DOOMED))}) && !sessionMap.has(${JSON.stringify(DOOMED.id)})`);
      await page.waitFor('the line that says so', `document.querySelector('#status-bar-note')?.textContent.startsWith('Deleted “${DOOMED.title}”')`);
      const binned = outside().filter((entry) => entry.what === 'binned' && path.basename(entry.file).startsWith(DOOMED.id)).map((entry) => path.basename(path.dirname(entry.file)));
      if (binned.join() !== `${encodeProjectPath(run.harbor)},file-history`) throw new Error(`in the bin: ${binned.join()}`);
      await toggleFilter(page, 'Archived');
    }],

    ['a session starts again with what was chosen for it, and its menu says so', async (picture) => {
      const page = now();
      const { read } = SESSIONS;
      const stop = async () => {
        await page.eval(`window.api.stopSession(${JSON.stringify(read.id)}, { wait: true })`);
        await waitFor('its program to end', () => !running(run).some((p) => p.sessionId === read.id));
        await page.waitFor('its row to know', `!isSessionRunning(${JSON.stringify(read.id)})`);
      };
      await stop();
      await rowMenu(page, read, 'Resume with options');
      await page.click('.permission-option[data-permission="plan"]', 'Plan mode');
      await page.click('.session-config-more-toggle', 'More options');
      await page.fill('[data-config-field="model"] input', 'opus', 'the model');
      await page.click('.new-session-dialog .new-session-start-btn', 'Resume');
      const chosen = async (when) => {
        const { args } = await programOf(run, read.id);
        const line = args.join(' ');
        if (!line.includes('--permission-mode plan') || !line.includes('--model opus') || !line.includes('--resume')) throw new Error(`${when} it was started with ${line}`);
        await says(page, read.id, 'stand-in ready');
      };
      await chosen('from the dialog');
      await stop();
      await open(read);
      await chosen('from its row');
      await stop();
      // The lists are read again a moment later, and a menu that is open stays as it was made.
      await page.waitFor('the row to know what was chosen', `sessionMap.get(${JSON.stringify(read.id)}).startOptions?.model === 'opus'`);
      await page.click(`${row(read)} .session-more-btn`, 'its menu');
      await page.waitFor('the menu to say it', `(${menuItem('Started with:')})?.textContent === 'Started with: Plan mode, opus'`);
      await narrow('options', '.ctx-menu, .ctx-menu *');
      await picture();
      await page.eval(`(${menuItem('Started with:')}).click()`);
      await page.waitFor('the dialog with both', `document.querySelector('.permission-option.selected')?.dataset.permission === 'plan' && document.querySelector('[data-config-field="model"] input').value === 'opus'`);
      await page.click('.new-session-dialog .new-session-cancel-btn', 'Cancel');
      // Back to the settings: nothing is kept.
      await page.eval(`window.api.keepStartOptions(${JSON.stringify(read.id)}, null)`);
      await page.waitFor('the row without it', `!sessionMap.get(${JSON.stringify(read.id)}).startOptions`);
    }],

    ['a file that is written while its diff is open: the diff says so, and can be compared with it', async (picture) => {
      const page = now();
      const { special } = SESSIONS;
      const file = path.join(run.special, 'gate.txt');
      fs.writeFileSync(file, 'The gate is red.\nIt is high.\n');
      await open(special);
      await page.eval(`openDiffTab(${JSON.stringify(special.id)}, 'smoke-diff', { oldFilePath: ${JSON.stringify(file)}, tabName: 'gate.txt', oldContent: 'The gate is red.\\nIt is high.\\n', newContent: 'The gate is blue.\\nIt is high.\\n' }); 1`);
      await page.waitFor('the diff', shown('#file-panel-diff .cm-editor'));
      const bar = '#file-panel-diff .viewer-notice';
      await sleep(500);
      if (await page.eval(shown(bar))) throw new Error('it says so before anything was written');
      fs.writeFileSync(file, 'The gate is red.\nIt is low.\n');
      await page.waitFor('the bar', shown(bar));
      await narrow('diff', `${bar}, ${bar} *`);
      await picture();
      await page.click('.file-panel-accept-btn', 'Accept');
      await page.waitFor('the question', `document.querySelector('.app-dialog h3')?.textContent === 'File changed'`);
      await sleep(400);
      await page.escape();
      await page.click(`${bar} .viewer-notice-action`, 'Compare with the file now');
      await page.waitFor('the file on the left', `!(${shown(bar)}) && document.querySelector('#file-panel-body').textContent.includes('It is low.') && document.querySelector('#file-panel-body').textContent.includes('The gate is blue.')`);
      await page.eval(`closeAllDiffs(${JSON.stringify(special.id)}); 1`);
      if (fs.readFileSync(file, 'utf8') !== 'The gate is red.\nIt is low.\n') throw new Error('the file was replaced');
      await page.eval('focusTerminal(); 1');
      await hasKeyboard(page, special.id);
    }],

    ['little memory and a full disk are said in the status bar, with who uses the most', async (picture) => {
      const page = now();
      const tell = (what) => fs.writeFileSync(path.join(outsideDir, 'memory'), JSON.stringify(what));
      const most = { sessionId: SESSIONS.special.id, bytes: 2.1e9 };
      const usual = { bytes: 3e9, processes: 9, sessions: 2, low: null, disk: null };
      tell({ ...usual, low: { freeBytes: 8e8, totalBytes: 16e9, most }, disk: { drive: 'C:', freeBytes: 3.2e9, totalBytes: 500e9, transcripts: { bytes: 9e9, most: { ...most, sessionId: SESSIONS.words.id } } } });
      await page.waitFor('both', `document.getElementById('session-memory-low').textContent === 'Low memory: “${SESSIONS.special.title}” uses the most'
        && document.getElementById('session-disk-low').textContent === 'C: nearly full: “${SESSIONS.words.title}” takes the most'`);
      await picture();
      await narrow('status', '#status-bar > *');
      tell(usual);
      await page.waitFor('them to go', `!(${shown('#session-memory-low')}) && !(${shown('#session-disk-low')})`);
    }],

    ['the page of a project lists the branches that are not merged, with the session of the last commit', async (picture) => {
      const page = now();
      const { main } = SESSIONS;
      const head = String(git('rev-parse', '--abbrev-ref', 'HEAD')).trim();
      const tree = String(git('rev-parse', 'HEAD^{tree}')).trim();
      const commit = (branch, subject) => {
        const hash = String(git('commit-tree', tree, '-p', 'HEAD', '-m', subject)).trim();
        git('update-ref', `refs/heads/${branch}`, hash);
        return hash;
      };
      commit('lamp', 'Light the <b>lamp</b>');
      const hash = commit(BRANCH, 'Paint the pier');
      fs.appendFileSync(path.join(projects, encodeProjectPath(run.harbor), `${main.id}.jsonl`), JSON.stringify({
        type: 'user', isSidechain: false, sessionId: main.id, cwd: run.harbor, timestamp: new Date().toISOString(),
        message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_smoke_commit', content: `[${BRANCH} ${hash.slice(0, 7)}] Paint the pier\n 1 file changed` }] },
      }) + '\n');
      await page.waitFor('main to have read it', `Date.now() - Date.parse(sessionMap.get(${JSON.stringify(main.id)}).modified) < 60000`, 15000);
      const made = await page.eval(`window.api.createProject({ name: 'Smoke branches', folders: [{ path: ${JSON.stringify(run.harbor)}, mode: 'in-place' }] })`);
      if (made.error) throw new Error(made.error);
      const id = made.id || made.project?.id;
      try {
        await page.eval('loadProjects()');
        await tab('projects');
        await page.eval(`selectProject(${JSON.stringify(id)}, { tab: 'overview' }); 1`);
        await page.waitFor(`the branches that are not in ${head}`, `[...document.querySelectorAll('#ws-branches .pb-name')].map((el) => el.textContent).sort().join() === 'lamp,${BRANCH}'`);
        await page.waitFor('the session', `document.querySelector('#ws-branches .pb-session')?.textContent === ${JSON.stringify(main.title)} && document.querySelectorAll('#ws-branches .pb-session').length === 1`);
        if (await page.eval(`!!document.querySelector('#ws-branches b')`)) throw new Error('a subject became markup');
        await page.eval(`document.getElementById('ws-branches').scrollIntoView({ block: 'center' })`);
        await picture();
        await narrow('branches', '#ws-branches, #ws-branches *');
        await page.click('#ws-branches .pb-name', 'the branch');
        await page.waitFor('the history', `document.querySelector('#git-workspace-history-tab')?.getAttribute('aria-selected') === 'true'`);
      } finally {
        await page.eval(`window.api.deleteProject(${JSON.stringify(id)}).then(() => loadProjects())`);
        for (const branch of ['lamp', BRANCH]) git('branch', '-D', branch);
        await tab('sessions');
      }
    }],
  ];
}

module.exports = { smallGets };
