'use strict';

// A set of its own with `--all`: "Where is it now?" in Help is true. Each of its lines
// (public/moved-things.js) is gone after here, in the app: PLACES has one look for every id,
// and test/moved-things.test.js fails for a line without one. Then the old names, typed with
// real keys into the quick switcher, Help and the search of the settings, say the new place.
// Alone: npm run smoke -- --moved-things

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { App, sleep } = require('./app');
const { row, shown, openOlder, says, createChecks } = require('./checks');
const { encodeProjectPath } = require('../../encode-project-path');
const { makeTranscript } = require('./transcripts');
const { MOVED_THINGS } = require('../../public/moved-things');

const boat = { id: 'ad011111-1111-4111-8111-111111111111', title: 'Paint the boat' };
const gate = { id: 'ad022222-2222-4222-8222-222222222222', title: 'Oil the gate' };
const js = JSON.stringify;

function fill(run) {
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Smoke', '-c', 'user.email=smoke@example.invalid', ...args], { cwd: run.harbor, env: run.env, stdio: 'pipe' });
  fs.writeFileSync(path.join(run.harbor, 'gate.md'), '# Gate\n\nIt is red.\n');
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('commit', '-q', '-m', 'Open the harbor');
  git('remote', 'add', 'origin', 'https://github.com/example/harbor.git');
  git('worktree', 'add', '-q', '-b', 'side', path.join(path.dirname(run.harbor), 'side'));
  fs.appendFileSync(path.join(run.harbor, 'gate.md'), 'It squeaks.\n');
  fs.writeFileSync(path.join(run.harbor, 'crew.log'), 'invented\n');
  const claude = path.join(run.home, '.claude');
  const dir = path.join(claude, 'projects', encodeProjectPath(run.harbor));
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.join(claude, 'plans'));
  fs.writeFileSync(path.join(claude, 'plans', 'gate.md'), '# Plan of the gate\n\nOil it.\n');
  for (const { id, title } of [boat, gate]) fs.writeFileSync(path.join(dir, `${id}.jsonl`), makeTranscript({ sessionId: id, cwd: run.harbor, title, startMs: Date.now() - 3600000 }));
}

/**
 * What each line says, looked at. at: what the places have in common, made in runChecks:
 *   menu(button)     clicks it and answers the labels, one behind another as 'More > Fork'
 *   rightClick(on)   the same with the right button
 *   has(what, list, wanted)   throws when one is missing
 */
const PLACES = {
  async 'stop-last'({ rightClick, has }) {
    const labels = (await rightClick(row(boat))).filter((label) => !label.includes(' > '));
    has('the end of the menu', [labels.slice(-2).join()], ['Archive,Stop']);
  },
  async 'no-save'({ page, settings }) {
    await settings('global');
    const buttons = await page.eval(`[...document.querySelectorAll('#settings-viewer button')].map((el) => el.textContent.trim())`);
    if (buttons.includes('Save') || buttons.includes('Cancel')) throw new Error('there is a Save or a Cancel');
    await page.click('#sv-chrome + .settings-toggle-slider', 'Chrome');
    await page.waitFor('it to be saved', `document.getElementById('settings-said').textContent === 'Saved'`);
    await page.click('#settings-undo', 'Undo');
    await page.waitFor('it to be taken back', `!document.getElementById('sv-chrome').checked`);
  },
  async 'enter-cancels'({ page }) {
    const ask = () => page.eval(`window.smokeAnswer = null; confirmDialog('The gate is lost.', { title: 'Remove the gate?', confirm: 'Remove', danger: true }).then((yes) => { window.smokeAnswer = String(yes); }); 0`);
    await ask();
    await page.waitFor('the question', shown('.app-dialog'));
    await sleep(700); // a key that was meant for what was there before is not taken (dialogs.js)
    await page.enter();
    await page.waitFor('Cancel', `window.smokeAnswer === 'false'`);
    await ask();
    await page.waitFor('the question again', shown('.app-dialog'));
    await sleep(700);
    await page.key('Tab', { keyCode: 9 });
    await page.enter();
    await page.waitFor('yes', `window.smokeAnswer === 'true'`);
  },
  async handoff({ page, run, menu, has }) {
    // What the hook ctx-handoff writes about a session, where main looks for it.
    const hook = path.join(run.env.LOCALAPPDATA || path.join(run.home, 'AppData', 'Local'), 'claude-ctx');
    fs.mkdirSync(hook, { recursive: true });
    const tell = async (tokens, state) => {
      const now = Date.now() / 1000;
      fs.writeFileSync(path.join(hook, `${boat.id}.json`), js({ total_input_tokens: tokens, context_window_size: 1000000, used_percentage: tokens / 10000, ts: now }));
      fs.writeFileSync(path.join(hook, `${boat.id}.state.json`), js({ limit: 400000, rearm: 150000, next_trigger: 400000, last_stop_at: now, ...state }));
      await sleep(600); // no file is read sooner after the last time
      await page.eval(`handoffRefresh(${js(boat.id)}).then(() => handoffRenderHeader())`);
    };
    const inHeader = () => page.eval(`['handoff-primary-btn', 'handoff-ultracode-btn'].map((id) => document.getElementById(id).checkVisibility()).join()`);
    await tell(100000, { ultracode: false });
    has('far from the limit', await menu('#header-more-btn'), ['Hand off', 'Auto handoff', 'Ultracode']);
    has('the header then', [await inHeader()], ['false,false']);
    await tell(390000, { ultracode: true });
    has('the header near the limit', [await inHeader()], ['true,true']);
    const file = path.join(run.harbor, 'HANDOFF.md');
    fs.writeFileSync(file, '# Handoff\n');
    const now = Date.now() / 1000;
    await tell(410000, { ultracode: false, pending: false, crossed_at: now - 60, written_at: now - 30, written_tokens: 410000, handoff_path: file });
    has('once it is written', await menu('#header-more-btn'), ['Write the handoff again']);
  },
  async header({ page, menu, has }) {
    await page.eval(`getSessionState(${js(boat.id)}).mcpActive = true; 0`);
    has('the menu of the header', await menu('#header-more-btn'), ['Git history', 'Copy session ID', 'IDE emulation']);
    await page.eval(`getSessionState(${js(boat.id)}).mcpActive = false; 0`);
  },
  async details({ page, menu, rightClick, has }) {
    has('the menu of the session', await rightClick(row(boat)), ['Details']);
    has('the menu of the header', await menu('#header-more-btn', { choose: 'Details' }), ['Details']);
    await page.waitFor('what it said last', `document.getElementById('sidebar-details-card').innerText.includes('It said')`);
    await page.escape();
  },
  async 'grid-card'({ page, menu, has }) {
    await page.eval(`showGrid(${js(boat.id)}); 0`);
    const card = `.grid-card[data-session-id="${boat.id}"]`;
    await page.waitFor('the card', shown(`${card} .grid-card-menu-btn`));
    has('the end of its menu', [(await menu(`${card} .grid-card-menu-btn`)).filter((label) => !label.includes(' > ')).at(-1)], ['Stop']);
    const buttons = await page.eval(`[...document.querySelectorAll(${js(`${card} button`)})].map((el) => el.title)`);
    if (buttons.includes('Stop session')) throw new Error('the card has a button for it');
    await page.waitFor('how it stands, before its name', `document.querySelector(${js(`${card} .grid-card-dot`)}).getAttribute('aria-label')?.length > 2`);
    const order = await page.eval(`(() => { const card = document.querySelector(${js(card)}); return [!!(card.querySelector('.grid-card-dot').compareDocumentPosition(card.querySelector('.grid-card-name')) & 4), !!(card.querySelector('.grid-card-name').compareDocumentPosition(card.querySelector('.grid-card-word')) & 4)]; })()`);
    has('the sign, the name, the word', [order.join()], ['true,true']);
    await page.eval('toggleGridView(); 0');
  },
  async fork({ rightClick, has }) { has('the menu of the session', await rightClick(row(gate)), ['More > Fork', 'More > Move to project']); },
  async voice({ page, menu, has }) {
    has('the View menu', await menu('#view-menu-btn'), ['More > Voice']);
    const inBar = `[...document.querySelectorAll('#status-bar-speech button')].filter((el) => el.checkVisibility()).map((el) => el.textContent.trim()).join()`;
    has('the status bar while it is off', [await page.eval(inBar)], ['']);
    await page.eval('switchVoice()');
    await page.waitFor('the voice in the status bar', `/^Voice/.test(${inBar})`);
    await page.eval('switchVoice()');
  },
  async 'file-tools'({ page, run, menu, tab, has }) {
    const file = ['Open in its usual program', 'More > Go to symbol', 'More > Go to line', 'More > Do not wrap lines', 'Copy path'];
    await page.eval(`openFileInPanel(${js(boat.id)}, ${js(path.join(run.harbor, 'gate.md'))})`);
    await page.waitFor('the file', `fpViewerPanel.getContent().includes('Gate')`);
    has('over a file', await menu('#file-panel .viewer-more-btn'), file);
    await page.click('.fp-files-btn', 'Files');
    await tab('memory');
    await page.click('#note-kinds [data-kind="plan"]', 'the plans alone');
    await page.click('#memory-content .plan-item', 'a plan');
    has('over a plan', await menu('#plan-viewer .viewer-more-btn'), [...file, 'Copy the text']);
  },
  async 'diff-layout'({ page, run, has }) {
    const at = js(path.join(run.harbor, 'gate.md'));
    const labels = await page.eval(`diffItems({ type: 'diff', filePath: ${at}, editorView: {} }).map(({ label }) => label)`);
    has('the menu of a diff', labels, ['Side by side', 'Inline', 'Save changes']);
  },
  async 'claude-file'({ page, run }) {
    await page.eval(`openFileTab(${js(boat.id)}, { filePath: ${js(path.join(run.harbor, 'crew.log'))} }); 0`);
    await page.waitFor('a word of it', `document.getElementById('status-bar-note').textContent.startsWith('Claude opened crew.log')`);
    if (await page.eval(`document.getElementById('file-panel').classList.contains('open')`)) throw new Error('it came up by itself');
    await page.click('#status-bar-note button', 'Show');
    await page.waitFor('the file', `document.getElementById('file-panel').classList.contains('open') && fpViewerPanel.getContent().includes('invented')`);
    await page.click('.fp-files-btn', 'Files');
  },
  async changes({ git, menu, page, has }) {
    await git('changes');
    const button = '[aria-label="More for the changes"]';
    has('its menu', await menu(button), ['One file', 'All files', 'By kind', 'By session', 'By folder', 'Inline', 'Side by side', 'Wrap lines']);
    has('what stands before it', [await page.eval(`document.querySelector(${js(button)}).previousElementSibling.textContent.includes('Next')`)], [true]);
  },
  async 'changed-file'({ git, menu, page, has }) {
    await git('changes');
    await page.waitFor('the new file', shown('.gd-file [aria-label^="More for"], [aria-label="More for crew.log"]'));
    const all = await page.eval(`[...document.querySelectorAll('[aria-label^="More for "]')].map((el) => el.getAttribute('aria-label')).filter((one) => one !== 'More for the changes')`);
    const labels = [];
    for (const one of ['gate.md', 'crew.log']) {
      if (!all.includes(`More for ${one}`)) { await page.eval(`[...document.querySelectorAll('#git-workspace-view button')].find((el) => el.title === ${js(one)}).click()`); await page.waitFor(one, shown(`[aria-label="More for ${one}"]`)); }
      labels.push(...await menu(`[aria-label="More for ${one}"]`));
    }
    has('the menus of the files', labels, ['Open file', 'Open outside Switchboard…', 'Add to .gitignore']);
  },
  async 'git-history'({ git, menu, page, has }) {
    await git('history');
    has('its menu', await menu('[aria-label="More for the history"]'), ['Remote branches', 'Tags', 'Refresh']);
    await page.eval(`window.smokeRead = 0; document.querySelector('[aria-label="More for the history"]').focus(); new MutationObserver((all) => { if (all.some((one) => one.target.getAttribute('aria-busy') === 'true')) window.smokeRead++; }).observe(document.getElementById('project-viewer'), { subtree: true, attributeFilter: ['aria-busy'] }); 0`);
    await page.key('F5', { keyCode: 116 });
    await page.waitFor('F5 to read it again', 'window.smokeRead > 0');
  },
  async worktrees({ git, menu, has }) {
    await git('worktrees');
    has('the menu of one', await menu('[aria-label="More of side"]'), ['Terminal', 'Open folder', 'Size on disk', 'Remove…']);
  },
  async 'worktrees-all'({ git, menu, has }) {
    await git('worktrees');
    has('the menu over them', await menu('[aria-label="More for the worktrees"]'), ['Clean up…', 'Refresh', 'Fetch']);
  },
  async 'projects-tab'({ page, rightClick, tab, has }) {
    await tab('sessions');
    has('the menu of a folder', await rightClick('.project-header'), ['Open project page']);
    // Here one was made by hand.
    has('the tab', [await page.eval(shown('.sidebar-tab[data-tab="projects"]'))], [true]);
  },
  async 'plans'({ page, tab, has }) {
    await tab('memory');
    await page.click('#note-kinds [data-kind="plan"]', 'the plans alone');
    has('the plans', await page.eval(`[...document.querySelectorAll('#memory-content .session-summary')].map((el) => el.textContent)`), ['Plan of the gate']);
  },
  async 'agent-files'({ page, tab, has }) {
    await tab('memory');
    has('the kinds', await page.eval(`[...document.querySelectorAll('#note-kinds button')].map((el) => el.textContent)`), ['Memory', 'Handoffs', 'Knowledge']);
  },
  async 'project-page'({ page, project, menu, has }) {
    await page.eval(`document.querySelector('.sidebar-tab[data-tab="projects"]').click(); selectProject(${js(project())}, { tab: 'overview' }); 0`);
    has('its menu', await menu('#ws-more'), ['New track…', 'Tasks…', 'More > Attach folder…', 'More > New scheduled task…']);
    if (!await page.eval(`[...document.getElementById('ws-more').parentElement.querySelectorAll('button')].some((el) => el.textContent.trim() === 'New session')`)) throw new Error('New session is not beside it');
  },
  async 'folder-menu'({ rightClick, tab, has }) {
    await tab('sessions');
    has('its menu', await rightClick('.project-header'), ['New scheduled task…', 'Star: keep at the top', 'Color', 'Group…', 'Folder settings…', 'Open repository in the browser', 'Copy path'].map((label) => `More > ${label}`));
  },
  async 'terminal-menu'({ page, rightClick, has }) {
    await page.eval(`(() => { const { terminal } = openSessions.get(${js(boat.id)}); return new Promise((done) => terminal.write('a line\\r\\n'.repeat(terminal.rows * 2), done)); })()`);
    has('its menu', await rightClick('.terminal-container.visible .xterm-screen'), ['More > Select all', 'More > Repaint and save a report', 'More > Clear the scrollback']);
  },
  async 'message-history'({ page, menu, tab, has }) {
    await tab('sessions');
    await page.eval(`showJsonlViewer(sessionMap.get(${js(gate.id)})); 0`);
    has('its menu', await menu('#history-more-btn'), ['Export…', 'Bookmarks']);
    has('its header without a bookmark', [await page.eval(shown('#history-marks-btn'))], [false]);
    await page.click('#jsonl-viewer-body [aria-label="Bookmark"]', 'a bookmark');
    await page.waitFor('the button Bookmarks', shown('#history-marks-btn'));
    if (await page.eval(`!!document.querySelector('[aria-modal="true"], .ctx-menu')`)) await page.escape();
  },
  async tokens({ page, menu, tab, has }) {
    await tab('stats');
    await page.click('.stats-subtab[data-subtab="tokens"]', 'Tokens');
    has('its menu', await menu('.token-menu-btn'), ['Count again…', 'Turn off…']);
  },
  async 'settings-groups'({ page, settings, has }) {
    await settings('project');
    const folder = await page.eval(`[...document.querySelectorAll('.settings-section-title')].map((el) => el.textContent)`);
    await settings('global');
    const groups = await page.eval(`[...document.querySelectorAll('.settings-section-title')].map((el) => el.textContent)`);
    has('the groups', [...groups, ...folder], ['New sessions', 'List and folders', 'Notifications', 'Keys', 'Updates and data', 'Handoff']);
    // By each old name of a group the settings are found that were in it.
    for (const [name, id, scope] of [['Claude', 'sv-perm-mode'], ['Folders and shell', 'sv-shell-profile'], ['Folders and shell', 'sv-project-base'], ['From other programs', 'sv-trayIcon'], ['From other programs', 'sv-everywhereKey'],
      ['Another computer', 'sv-carry-export'], ['Updates and log', 'sv-log-show'], ['Context handoff', 'sv-ctx-limit', 'project']]) {
      await settings(scope || 'global');
      await page.fill('#settings-filter', name, 'the search of the settings');
      await page.waitFor(`${id} by ${name}`, `document.getElementById(${js(id)}).closest('.settings-field').checkVisibility()`);
    }
  },
  async totals({ page, tab }) {
    await tab('sessions');
    await page.waitFor('the numbers', `/\\d+ sessions · \\d+ folders?/.test(document.getElementById('sidebar-countline').title)`);
  },
  async 'start-unsent'({ page }) {
    await page.eval('window.StartBox.open(); 0');
    await page.waitFor('the button', `[...document.querySelectorAll('.start-box-overlay button')].some((el) => el.textContent === 'Start without sending')`);
    await page.escape();
  },
  async scratch({ page, has }) { has('the + over the list', [await page.eval(`document.getElementById('new-tmp-btn').getAttribute('aria-label')`)], ['New session without a project, in the folder Scratch']); },
  async 'group-apart'({ page, run, rightClick, has }) {
    await page.eval(`FolderGroups.put([${js(run.harbor)}], { name: 'Quay' }); 0`);
    has('its menu', await rightClick('.folder-group-header'), ['Take the group apart']);
  },
  async unarchive({ page }) {
    await page.eval('window.TidySessions.open(); 0');
    await page.waitFor('the button', `[...document.querySelectorAll('button')].some((el) => el.textContent.trim() === 'Unarchive' && el.checkVisibility())`);
    await page.escape();
  },
};

async function runChecks(run, out, results) {
  const app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log') });
  let page = null;
  let project = null;
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });
  const has = (what, list, wanted) => {
    const missing = wanted.filter((one) => !list.includes(one));
    if (missing.length) throw new Error(`${what} has no ${missing.join(', ')}, but: ${list.join(', ')}`);
  };

  /** The labels of the menu that is open, those of its submenus behind their entry; then it is closed, or one is chosen. */
  async function read(what, choose) {
    await page.waitFor(`the menu of ${what}`, '!!document.querySelector(".ctx-menu")');
    await sleep(500); // some entries come when Git or the disk has answered
    const labels = await page.eval(`(() => {
      const all = (menu, before) => [...menu.querySelectorAll('.ctx-item')].flatMap((el) => {
        const label = before + el.querySelector('.ctx-label').textContent;
        if (!el._openSub) return [label];
        el._openSub();
        const inside = all(el._sub, label + ' > ');
        el._closeSub();
        return [label, ...inside];
      });
      return all(document.querySelector('.ctx-menu'), '');
    })()`);
    if (choose) await page.eval(`[...document.querySelectorAll('.ctx-item')].find((el) => el.querySelector('.ctx-label').textContent === ${js(choose)}).click()`);
    else {
      await page.escape();
      await page.waitFor('the menu to close', '!document.querySelector(".ctx-menu")');
    }
    return labels;
  }
  const at = {
    page: null, run, has, project: () => project,
    async menu(button, { choose } = {}) { await page.click(button); return read(button, choose); },
    async rightClick(on) {
      const { x, y } = await page.pointAt(on);
      for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x, y, button: 'right', clickCount: 1 });
      return read(on);
    },
    tab: (name) => page.eval(`activeTab === ${js(name)} || document.querySelector('.sidebar-tab[data-tab="${name}"]').click(); 0`),
    async settings(scope) {
      await page.eval(`openSettingsViewer(${js(scope)}${scope === 'project' ? `, ${js(run.harbor)}` : ''})`);
      await page.waitFor('the settings', `(${shown('#settings-viewer .settings-form')}) && window._settingsOf?.scope === ${js(scope)}`);
    },
    async git(view) {
      await page.eval(`document.querySelector('.sidebar-tab[data-tab="projects"]').click(); setProjectGitView(cachedProjectTree.projects.find((one) => one.id === ${js(project)}), ${js(view)}); selectProject(${js(project)}, { tab: 'git' }); 0`);
      const more = { changes: 'More for the changes', history: 'More for the history', worktrees: 'More for the worktrees' }[view];
      await page.waitFor(`the ${view}`, shown(`[aria-label="${more}"]`), 15000);
    },
  };

  await check('the app opens, with nothing over the work by itself', async () => {
    [page] = await app.windows(1);
    at.page = page;
    await openOlder(page);
    project = await page.eval(`window.api.createProject({ name: 'Harbor', folders: [{ path: ${js(run.harbor)} }] }).then((made) => made.project?.id || Promise.reject(new Error(made.error)))`);
    await page.eval('loadProjects()');
    await page.click(`${row(boat)} .session-summary`, boat.title);
    await says(page, boat.id, 'stand-in ready');
    if (await page.eval('window.Help.isOpen()')) throw new Error('Help opened by itself');
  });
  if (results.at(-1).outcome !== 'PASS') return;

  await check('each thing is where "Where is it now?" says', async () => {
    const wrong = [];
    for (const { id } of MOVED_THINGS) {
      run.now = `moved-things: ${id}`;
      try {
        await page.eval(`(async () => { closeCoveringViews({ focus: false }); await SettingsFind.clear(); })()`);
        await at.tab('sessions');
        await page.eval(`openSessionHere(sessionMap.get(${js(boat.id)}))`);
        await PLACES[id](at);
      } catch (err) {
        wrong.push(`${id}: ${err.message.split('\n')[0]}`);
        for (let i = 0; i < 3; i++) await page.escape();
      }
    }
    if (wrong.length) throw new Error(wrong.join(' | '));
  });

  const type = (text) => page.send('Input.insertText', { text });
  await check('What is new leads to the list, and "Show me" from there to the place', async () => {
    await at.tab('sessions');
    await page.click('#help-btn', 'Help');
    await page.click('[aria-label^="Show me: Miss something"]', 'Show me');
    await page.waitFor('the heading to have the keyboard', `document.activeElement.matches('.help-title') && document.activeElement.textContent === 'Where is it now?'`);
    const seen = await page.eval(`(() => { const page = document.querySelector('.help-page').getBoundingClientRect(); const { top } = document.activeElement.getBoundingClientRect(); return top >= page.top - 1 && top < page.top + 60; })()`);
    if (!seen) throw new Error('the list is not in sight');
    await picture();
    await page.click('[aria-label^="Show me: One file"]', 'Show me of the changes');
    await page.waitFor('the changes', shown('[aria-label="More for the changes"]'), 15000);
  });

  await check('the quick switcher knows an old name, says where it is, and goes to its line in Help', async () => {
    await at.tab('sessions');
    await page.key('P', { code: 'KeyP', keyCode: 80, modifiers: 10 });
    await page.waitFor('the quick switcher', shown('.quick-switch-input'));
    await type('dissolve');
    await page.waitFor('the line', `document.querySelector('.quick-switch-row.is-moved .quick-switch-where')?.textContent.startsWith('Now: Take the group apart')`);
    const cut = await page.eval(`(() => { const el = document.querySelector('.is-moved .quick-switch-where'); return el.scrollWidth > el.clientWidth; })()`);
    if (cut) throw new Error('what it says is cut off');
    await picture();
    await page.enter();
    await page.waitFor('its line in Help, with the keyboard', `document.activeElement.matches('.help-row') && document.activeElement.textContent.includes('Dissolve the group')`);
    await page.escape();
    await page.waitFor('Help to close', '!window.Help.isOpen()');
  });

  await check('the search of Help and that of the settings know an old name', async () => {
    await page.click('#help-btn', 'Help');
    await page.fill('.help-search', 'take out of the archive', 'the search of Help');
    await page.waitFor('the line', `[...document.querySelectorAll('.help-row:not([hidden])')].some((el) => el.checkVisibility() && el.textContent.includes('Unarchive, at the same place'))`);
    await page.escape();
    await page.escape();
    await page.click('#global-settings-btn', 'the gear');
    await page.fill('#settings-filter', 'ultracode', 'the search of the settings');
    await page.waitFor('where it is', `document.querySelector('.settings-nothing:not([hidden])')?.textContent.includes('Behind … in the terminal header')`);
    await picture();
  });
}

module.exports = { PLACES, projects: { harbor: 'harbor' }, fill, runChecks, totalMs: 150000 };
