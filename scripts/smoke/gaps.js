'use strict';

// Ways out of the app, ways back, and answers in the grid: what is mostly wiring
// between main and the page. Called by more.js, in its app.

const fs = require('fs');
const path = require('path');
const { shown, choose, screenOf, programs, programOf, says, talk } = require('./checks');
const { waitFor } = require('./app');

const SETTLE_MS = 700; // SETTLE_MS of answer-outside.js, and a bit

function gaps({ run, SESSIONS, tab, open, sleep, page: now }) {
  const key = (page, letter) => page.key(letter, { code: `Key${letter}`, keyCode: letter.charCodeAt(0), modifiers: 10 });
  const type = (page, text) => page.send('Input.insertText', { text });
  const note = `document.getElementById('status-bar-note')?.textContent || ''`;
  const undo = async (page, text) => {
    await page.waitFor(`the line "${text}"`, `(${note}).includes(${JSON.stringify(text)})`);
    await page.click('#status-bar-note button', 'Undo');
  };
  const stop = (page, id) => page.eval(`window.api.stopSession(${JSON.stringify(id)}, { wait: true }).then(() => window.api.archiveSession(${JSON.stringify(id)}, 1)).then(() => loadProjects())`);
  const menuOf = async (page, folder) => {
    const header = `#${await page.eval(`'ph-' + folderId(${JSON.stringify(folder)})`)}`;
    // A folder that has just got another place slides there: a click on the way hits nothing.
    const top = `Math.round(document.querySelector(${JSON.stringify(header)}).getBoundingClientRect().top)`;
    for (let was = null, is; (is = await page.eval(top)) !== was; was = is) await sleep(150);
    await page.click(`${header} .project-more-btn`, 'the menu of the folder');
  };
  const groups = `[...document.querySelectorAll('#sidebar-content > .project-group')].map((el) => el.dataset.projectPath)`;

  return [
    ['a new session gets a text at its prompt, not sent, once it shows one', async (picture) => {
      const page = now();
      await open(SESSIONS.main);
      const before = programs(run).length;
      await key(page, 'B');
      await page.waitFor('the field', 'document.activeElement?.matches(".start-box-text")');
      await type(page, 'mend the net');
      await picture();
      await page.key('Enter', { keyCode: 13, modifiers: 1 });
      const id = await page.waitFor('the new session', `activeSessionId !== ${JSON.stringify(SESSIONS.main.id)} && activeSessionId`);
      const program = await programOf(run, id);
      if (program.args.some((arg) => arg.includes('mend the net'))) throw new Error('it was started with the text');
      await says(page, id, 'stand-in ready');
      await sleep(500);
      if ((await page.eval(screenOf(id))).includes('mend the net')) throw new Error('it was typed before there was a prompt');
      await page.typeLine('box'); // from here on the stand-in shows a prompt as Claude Code draws it
      await says(page, id, '\u276f mend the net');
      await sleep(500);
      if ((await page.eval(screenOf(id))).includes('heard: "mend')) throw new Error('it was sent');
      if (programs(run).length !== before + 1) throw new Error('more than one was started');
      await stop(page, id);
    }],

    ['a star holds a folder at the top, and one that was hidden comes back with Undo', async (picture) => {
      const page = now();
      await tab('sessions');
      await open(SESSIONS.main); // a folder with an open session, which would stand first
      const last = await page.eval(`(${groups}).at(-1)`);
      if (last === await page.eval(`(${groups})[0]`)) throw new Error('there is one folder only');
      await menuOf(page, last);
      await choose(page, 'Star: keep at the top');
      await page.waitFor('it at the top', `(${groups})[0] === ${JSON.stringify(last)}`);
      await picture();
      await menuOf(page, last);
      await choose(page, 'Remove star');
      await page.waitFor('it below again', `(${groups})[0] !== ${JSON.stringify(last)}`);

      await menuOf(page, last);
      await choose(page, 'Folder settings');
      await page.click('#sv-remove-btn', 'Hide folder');
      await page.waitFor('it to leave the list', `!cachedAllProjects.some((p) => p.projectPath === ${JSON.stringify(last)})`);
      await undo(page, 'Hid the folder');
      await page.waitFor('it back in the list', `cachedAllProjects.some((p) => p.projectPath === ${JSON.stringify(last)})`);
    }],

    ['a project that was removed comes back with its track, and a folder is added by its path', async (picture) => {
      const page = now();
      const made = await page.eval(`window.api.createProject({ name: 'Smoke gaps' })`);
      const id = made.project.id;
      const ids = 'cachedProjectTreeAll.projects.map((p) => p.id)';
      await page.eval(`window.api.createTrack(${JSON.stringify(id)}, { name: 'Ropes' }).then(() => loadProjects())`);
      await tab('projects');
      await page.eval(`selectProject(${JSON.stringify(id)}, { tab: 'settings' }); 1`);
      await page.waitFor('its name in the title', `document.title.startsWith('Smoke gaps')`);
      await page.click('.ws-trow-delete', 'Delete track');
      await undo(page, 'Deleted the track');
      await page.waitFor('the track again', shown('.ws-trow-delete'));
      await page.click('#ws-set-remove', 'Remove project');
      await page.waitFor('what is lost', `document.querySelector('.app-dialog')?.textContent.includes('Its track is deleted')`);
      await sleep(700); // a click sooner than this is taken for a slip (dialogs.js)
      await page.sayYes();
      await page.waitFor('it to be gone', `!(${ids}).includes(${JSON.stringify(id)})`);
      await picture();
      await undo(page, 'Removed');
      await page.waitFor('it with its track', `cachedProjectTreeAll.projects.find((p) => p.id === ${JSON.stringify(id)})?.tracks[0]?.name === 'Ropes'`);
      await page.eval(`window.api.deleteProject(${JSON.stringify(id)}).then(() => loadProjects())`);
      await tab('sessions');

      const folder = path.join(run.harbor, '..', 'new pier');
      fs.mkdirSync(folder);
      await key(page, 'P');
      await page.waitFor('the quick switcher', shown('.quick-switch'));
      await type(page, `"${folder}"`);
      await page.waitFor('the row for it', `document.querySelector('.quick-switch-row.selected .quick-switch-name')?.textContent === 'Add folder'`);
      await page.enter();
      const started = await page.waitFor('a session in it', `cachedAllProjects.some((p) => p.projectPath === ${JSON.stringify(folder)}) && sessionMap.get(activeSessionId)?.projectPath === ${JSON.stringify(folder)} && activeSessionId`);
      await programOf(run, started);
      await stop(page, started);
      await page.eval(`window.api.removeProject(${JSON.stringify(folder)}).then(() => loadProjects())`);
    }],

    ['a file goes to an editor at the line in view', async (picture) => {
      const page = now();
      const told = path.join(run.home, 'editor-told');
      if (process.platform !== 'win32') { // there it is an .exe
        fs.writeFileSync(path.join(run.bin, 'code'), `#!/bin/sh\nprintf '%s\\n' "$@" > '${told}.new' && mv '${told}.new' '${told}'\n`, { mode: 0o755 });
      }
      const file = path.join(run.harbor, 'crew & boats.txt');
      fs.writeFileSync(file, Array.from({ length: 300 }, (_, i) => `sailor ${i + 1}\n`).join(''));
      await open(SESSIONS.main);
      await page.eval(`openFileInPanel(activeSessionId, ${JSON.stringify(file)}, { line: 150 })`);
      await page.waitFor('line 150 in view', 'fpViewerPanel.lineInView() === 150');
      await page.click('#file-panel-viewer .viewer-more-btn', 'More');
      await page.waitFor('its menu', `document.querySelector('.ctx-menu')?.textContent.includes('Show in folder')`);
      await picture();
      if (process.platform !== 'win32') {
        // With more than one on this computer they stand behind one row.
        if (!await page.eval(`[...document.querySelectorAll('.ctx-item')].some((el) => el.textContent.startsWith('Open in VS Code'))`)) await choose(page, 'Open in an editor');
        await page.click(await page.eval(`(() => { const el = [...document.querySelectorAll('.ctx-item')].find((one) => /^(Open in )?VS Code$/.test(one.textContent)); el.id = 'smoke-editor'; return '#smoke-editor'; })()`), 'VS Code');
        const args = await waitFor('the editor to be started', () => fs.existsSync(told) && fs.readFileSync(told, 'utf8').trim().split('\n'));
        if (args.join('|') !== `--goto|${file}:150`) throw new Error(`started with ${args.join('|')}`);
        fs.unlinkSync(path.join(run.bin, 'code'));
      } else await page.escape();
      await page.click('#file-panel-viewer .fp-close-btn', 'Close panel');
    }],

    ['a card of the grid that asks has the answers, and keeps its size', async (picture) => {
      const page = now();
      const { id } = SESSIONS.spaced;
      await open(SESSIONS.main);
      await open(SESSIONS.spaced);
      await page.typeLine('permit');
      await says(page, id, 'Do you want to proceed?');
      await key(page, 'G');
      const card = `.grid-card[data-session-id="${id}"]`;
      await page.waitFor('the three answers', `document.querySelectorAll('${card} .grid-answers .ao-choice').length === 3`);
      const rows = `window._openSessions.get(${JSON.stringify(id)}).terminal.rows`;
      const before = await page.eval(rows);
      await sleep(SETTLE_MS);
      await picture();
      await page.click(`${card} .ao-choice[data-n="3"]`, 'No');
      await says(page, id, 'answered: 3');
      await page.waitFor('the answers to go', `!document.querySelector('.grid-answers')`);
      if (await page.eval(rows) !== before) throw new Error('the terminal got another size');
      await page.click(`${card} .xterm-screen`, 'the terminal of the card');
      await talk(page, id, 'and on');
      await key(page, 'G');
      await page.waitFor('the grid to close', '!gridViewActive');
    }],

    ['at 800 pixels all of many answers are in the card, and the keyboard stays in it after one', async (picture) => {
      const page = now();
      const { id } = SESSIONS.spaced;
      await page.send('Emulation.setDeviceMetricsOverride', { width: 800, height: 600, deviceScaleFactor: 2, mobile: false });
      try {
        await open(SESSIONS.spaced);
        await page.typeLine('permit many');
        await says(page, id, 'Which harbor is next?');
        await key(page, 'G');
        const card = `.grid-card[data-session-id="${id}"]`;
        await page.waitFor('the seven answers', `document.querySelectorAll('${card} .grid-answers .ao-choice').length === 7`);
        await page.eval(`document.querySelector('${card}').scrollIntoView({ block: 'nearest' })`);
        await sleep(SETTLE_MS);
        await picture();
        const out = await page.eval(`(() => {
          const box = document.querySelector('${card}').getBoundingClientRect();
          return [...document.querySelectorAll('${card} .ao-choice')].filter((el) => { const at = el.getBoundingClientRect(); return at.right > box.right || at.width < 30; }).map((el) => el.textContent);
        })()`);
        if (out.length) throw new Error(`cut off: ${out}`);
        await page.eval(`document.querySelector('${card} .ao-choice[data-n="6"]').focus()`);
        await page.enter();
        await says(page, id, 'answered: 6');
        if (!await page.eval(`document.querySelector('${card}').contains(document.activeElement)`)) throw new Error('the keyboard left the card');
        await page.waitFor('the answers to go', `!document.querySelector('.grid-answers')`);
        if (!await page.eval(`document.activeElement === document.querySelector('${card}')`)) throw new Error('the keyboard left the card with the answers');
        await key(page, 'G');
        await page.waitFor('the grid to close', '!gridViewActive');
      } finally { await page.send('Emulation.clearDeviceMetricsOverride'); }
    }],
  ];
}

module.exports = { gaps };
