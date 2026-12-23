'use strict';

// F6 through the parts of the window, F11 from a terminal, and the line height of the
// terminals. All sessions of a folder are stopped, archived and brought back. How full a
// session was at its end, and its name and a fork from the Projects tab. Called by more.js, in
// its app.

const { row, shown, choose, talk, hasKeyboard, watchSent, toggleFilter, openOlder, running } = require('./checks');
const { waitFor, sleep } = require('./app');
const fs = require('fs');
const path = require('path');
const { encodeProjectPath } = require('../../encode-project-path');
const { makeTranscript } = require('./transcripts');

// In a folder of their own: in the others something else may run by now. Gone at the end.
const YARD = [
  { id: 'e0e0e0e0-0001-4000-8000-000000000001', title: 'Sweep the yard' },
  { id: 'e0e0e0e0-0002-4000-8000-000000000002', title: 'Lock the yard' },
];

function smallGets({ run, SESSIONS, headerOf, tab, open, page: now }) {
  const key = (name, modifiers = 0) => now().key(name, { keyCode: 111 + Number(name.slice(1)), modifiers });
  const SHIFT = 8;
  const yard = path.join(path.dirname(run.harbor), 'yard');
  const transcriptOf = ({ id }) => path.join(run.home, '.claude', 'projects', encodeProjectPath(yard), `${id}.jsonl`);

  return [
    ['F6 goes from the terminal to the list and back, and through the file panel when it is open', async (picture) => {
      const page = now();
      const { main, dashed } = SESSIONS;
      const inRow = (session) => `document.activeElement === document.querySelector(${JSON.stringify(row(session))})`;
      await tab('sessions');
      await open(dashed);
      await open(main);
      await watchSent(page);
      await key('F6');
      await page.waitFor('the row of the session on screen to have the keyboard', `(${inRow(main)}) && document.activeElement.matches(':focus-visible.has-keyboard')`);
      await picture();
      await page.key('ArrowUp', { keyCode: 38 });
      const moved = await page.eval(`document.activeElement.id`);
      await key('F6');
      await hasKeyboard(page, main.id, 'after F6');
      await key('F6', SHIFT);
      await page.waitFor('the row it was on', `document.activeElement.id === ${JSON.stringify(moved)}`);
      await key('F6', SHIFT);
      await hasKeyboard(page, main.id, 'after Shift+F6');

      await page.eval(`openFileBrowser(${JSON.stringify(main.id)}, '', { focus: false }); 1`);
      await page.waitFor('the files', shown('#file-panel.open [role="option"]'));
      await page.eval('focusTerminal(); 1');
      await hasKeyboard(page, main.id, 'beside the files');
      await key('F6');
      await page.waitFor('the list of files to have the keyboard', `document.activeElement.matches('#file-panel [role="listbox"]')`);
      await key('F6');
      await page.waitFor('the list of sessions', `!!document.activeElement.closest('#sidebar-content')`);
      await key('F6', SHIFT);
      await page.waitFor('the files again', `!!document.activeElement.closest('#file-panel')`);
      await key('F6', SHIFT);
      await hasKeyboard(page, main.id, 'from the files');
      await page.eval('handleClose(); 1');

      // The closed sidebar has its strip, and a page takes the place of the terminal.
      await page.eval(`document.getElementById('sidebar').classList.add('collapsed'); focusTerminal(); 1`);
      await key('F6');
      await page.waitFor('the closed sidebar', `!!document.activeElement.closest('#sidebar')`);
      await page.eval(`document.getElementById('sidebar').classList.remove('collapsed'); openSettingsViewer('global'); 1`);
      await page.waitFor('the settings', shown('#settings-filter'));
      await page.eval(`document.getElementById('waiting-count-btn').blur(); document.activeElement.blur(); 1`);
      await key('F6', SHIFT);
      await page.waitFor('the settings to have the keyboard', `!!document.activeElement.closest('#settings-viewer')`);
      await page.click('#sv-cancel-btn', 'Cancel');
      await hasKeyboard(page, main.id, 'after the settings');
      const sent = await page.eval('window.smokeSent');
      if (sent.length) throw new Error(`the session got ${JSON.stringify(sent)}`);
    }],

    ['F11 in a terminal is full screen, and the program gets it once the app has no key for that', async () => {
      const page = now();
      const { main } = SESSIONS;
      await open(main);
      await watchSent(page);
      // Without a window manager a window does not get larger: what main was asked is looked at.
      const size = '[innerWidth, innerHeight].join()';
      const before = await page.eval(size);
      await key('F11');
      await page.waitFor('the window to fill the screen', `${size} !== ${JSON.stringify(before)} || matchMedia('(display-mode: fullscreen)').matches`);
      await key('F11');
      await page.waitFor('the window as it was', `${size} === ${JSON.stringify(before)}`);
      if ((await page.eval('window.smokeSent')).length) throw new Error('the program got it too');
      await page.eval(`window.api.setAppKey('full-screen', '')`);
      await page.waitFor('no key', `AppKeys.keyOf('full-screen') === ''`);
      await key('F11');
      await page.waitFor('the program to get it', `window.smokeSent.includes('\\x1b[23~')`);
      if (await page.eval(size) !== before) throw new Error('the window changed too');
      await page.eval(`window.api.setAppKey('full-screen', null)`);
      await page.waitFor('the key again', `AppKeys.keyOf('full-screen') === 'F11'`);
      await page.enter();
      await talk(page, main.id, 'here');
    }],

    ['the line height of the terminals changes at once, and fewer rows fit', async (picture) => {
      const page = now();
      const { main } = SESSIONS;
      await open(main);
      const rows = `openSessions.get(${JSON.stringify(main.id)}).terminal.rows`;
      const before = await page.eval(rows);
      const set = async (value) => {
        await page.eval(`openSettingsViewer('global')`);
        await page.fill('#sv-terminal-line-height', value, 'the line height');
        await page.click('#sv-save-btn', 'Save');
      };
      await set('1.5');
      await page.waitFor('fewer rows', `${rows} < ${Math.ceil(before * 0.8)}`);
      await hasKeyboard(page, main.id);
      await talk(page, main.id, 'more room');
      await picture();
      await set('');
      await page.waitFor('as many rows as before', `${rows} === ${before}`);
    }],

    ['all sessions of a folder are stopped after one question, and come back out of the archive together', async (picture) => {
      const page = now();
      const { dashed } = SESSIONS;
      const away = () => page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1000, y: 650 }); // the list waits while the pointer is on it
      const both = YARD;
      const menu = async (label) => {
        await page.click(`${await headerOf(yard)} .project-more-btn`, 'the menu of the folder');
        await choose(page, label);
      };
      await tab('sessions');
      fs.mkdirSync(yard);
      fs.mkdirSync(path.dirname(transcriptOf(both[0])), { recursive: true });
      for (const one of both) fs.writeFileSync(transcriptOf(one), makeTranscript({ sessionId: one.id, cwd: yard, title: one.title, startMs: Date.now() - 3600000 }));
      await away();
      await page.waitFor('both to be known', both.map(({ id }) => `sessionMap.has(${JSON.stringify(id)})`).join(' && '), 15000);
      await openOlder(page);
      for (const session of [dashed, ...both]) await open(session);
      await away();
      await menu('Stop all sessions…');
      // A session that a schedule started may run there as well.
      const named = `[...document.querySelectorAll('.done-running-list .np-tree-item')].map((el) => el.textContent.split('  ')[0])`;
      await page.waitFor('the question with both names', `${JSON.stringify(both.map((one) => one.title))}.every((title) => ${named}.includes(title)) && !${named}.includes(${JSON.stringify(dashed.title)})`);
      await picture();
      await page.escape();
      await sleep(300);
      if (running(run).filter((one) => both.some(({ id }) => id === one.sessionId)).length !== 2) throw new Error('stopped without a yes');
      await menu('Stop all sessions…');
      await page.click('.ws-prompt .add-project-add-btn', 'Stop all');
      await waitFor('both programs to end', () => !running(run).some((one) => both.some(({ id }) => id === one.sessionId)));
      if (!running(run).some((one) => one.sessionId === dashed.id)) throw new Error('a session of another folder was stopped');
      await page.waitFor('the rows to know', both.map(({ id }) => `!isSessionRunning(${JSON.stringify(id)})`).join(' && '));

      const archived = (value) => both.map(({ id }) => `sessionMap.get(${JSON.stringify(id)})?.archived === ${value}`).join(' && ');
      await page.eval(`Promise.all(${JSON.stringify(both.map(({ id }) => id))}.map((id) => window.api.archiveSession(id, 1))).then(() => loadProjects())`);
      await toggleFilter(page, 'Archived');
      await away();
      await page.waitFor('both in the archive', archived(1));
      await menu('Unarchive all sessions');
      await page.waitFor('both back', archived(0));
      await page.waitFor('the line that says so', `/^Unarchived \\d+ sessions/.test(document.querySelector('#status-bar-note')?.textContent)`);
      await toggleFilter(page, 'Archived');
      await away();
      await openOlder(page);
      await page.waitFor('their rows', both.map((one) => `(${shown(row(one))})`).join(' && '));
    }],

    ['the card of a session that does not run says how full its context was at the end', async (picture) => {
      const page = now();
      const [ends] = YARD;
      if (running(run).some((one) => one.sessionId === ends.id)) throw new Error('it runs');
      fs.appendFileSync(transcriptOf(ends), JSON.stringify({
        type: 'assistant', isSidechain: false, sessionId: ends.id, cwd: yard, uuid: 'smoke-context-end', timestamp: new Date().toISOString(),
        message: { id: 'msg_smoke_context', role: 'assistant', model: 'claude-smoke', content: [{ type: 'text', text: 'Closed.' }], usage: { input_tokens: 10, cache_creation_input_tokens: 2000, cache_read_input_tokens: 150000, output_tokens: 5 } },
      }) + '\n');
      await tab('sessions');
      await openOlder(page);
      const at = await page.waitFor('its row', `(() => { const el = document.querySelector(${JSON.stringify(row(ends) + ' .session-summary')}); el?.scrollIntoView({ block: 'nearest' });
        const box = el?.getBoundingClientRect(); return box?.width && { x: box.left + 20, y: box.top + box.height / 2 }; })()`);
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at });
      await page.waitFor('the line in the card', `[...document.querySelectorAll('#sidebar-details-card:not([hidden]) > span')].find((el) => el.textContent === 'Context')?.nextSibling.textContent === '152,010 tokens at the end'`);
      await picture();
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1000, y: 650 });
      for (const one of YARD) fs.rmSync(transcriptOf(one), { force: true, maxRetries: 10, retryDelay: 100 });
      await page.waitFor('them to be gone', YARD.map(({ id }) => `!sessionMap.has(${JSON.stringify(id)})`).join(' && '), 15000);
    }],

    ['a session is renamed and forked from its menu on the Projects tab', async (picture) => {
      const page = now();
      const { main } = SESSIONS;
      const made = await page.eval(`window.api.createProject({ name: 'Smoke menu', folders: [{ path: ${JSON.stringify(run.harbor)}, mode: 'in-place' }] })`);
      if (made.error) throw new Error(made.error);
      const id = made.id || made.project?.id;
      const inPage = (name) => `[...document.querySelectorAll('#project-viewer .pane-title')].find((el) => el.textContent === ${JSON.stringify(name)})`;
      const menu = async (name, label) => {
        await page.waitFor(`"${name}" on the page`, `!!${inPage(name)}`);
        await page.eval(`(() => { const el = ${inPage(name)}; el.scrollIntoView({ block: 'center' }); const box = el.getBoundingClientRect();
          el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: box.left + 5, clientY: box.top + 5 })); })()`);
        await page.waitFor('its menu', '!!document.querySelector(".ctx-menu")');
        if (label === 'Fork') await picture();
        await choose(page, label);
      };
      const rename = async (from, to) => {
        await menu(from, 'Rename…');
        await page.waitFor('the field', 'document.activeElement.id === "ws-prompt-input"');
        await page.key('a', { code: 'KeyA', keyCode: 65, modifiers: 2 });
        await page.send('Input.insertText', { text: to });
        await page.enter();
        await page.waitFor('the new name on the page', `!!${inPage(to)} && !${inPage(from)}`);
      };
      let fork = null;
      try {
        await page.eval(`window.api.setSessionAssignment(${JSON.stringify(main.id)}, ${JSON.stringify(id)}, null).then(() => loadProjects())`);
        await tab('projects');
        await page.eval(`selectProject(${JSON.stringify(id)}, { tab: 'overview' }); 1`);
        await rename(main.title, 'Watch both gates');
        const before = running(run).map((one) => one.pid);
        await menu('Watch both gates', 'Fork');
        fork = await waitFor('the program of the fork', () => running(run).find((one) => !before.includes(one.pid)));
        const line = fork.args.join(' ');
        if (!line.includes('--fork-session') || !line.includes(main.id)) throw new Error(`the fork was started with ${line}`);
        await tab('projects');
        await page.eval(`selectProject(${JSON.stringify(id)}, { tab: 'overview' }); 1`);
        await rename('Watch both gates', main.title);
      } finally {
        const forked = await page.eval('activeSessionId');
        if (fork) await page.eval(`window.api.stopSession(${JSON.stringify(fork.sessionId)}, { wait: true }).then(() => window.api.stopSession(${JSON.stringify(forked)}, { wait: true }))`);
        await page.eval(`window.api.deleteProject(${JSON.stringify(id)}).then(() => loadProjects())`);
        await tab('sessions');
      }
    }],
  ];
}

module.exports = { smallGets };
