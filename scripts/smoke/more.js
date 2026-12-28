'use strict';

// The second set of checks, `npm run smoke -- --all`: what the app promises
// beyond the main things in run.js. Its own folders, its own start of the app.
//
// A schedule runs at the full minute, so it is made first and looked at last:
// the other checks fill the wait. It can start its session during any of them.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawn } = require('child_process');
const { App, waitFor, sleep } = require('./app');
const { row, shown, choose, viewMessages, openGitHistory, newWindow, openOlder, screenOf, isAlive, programs, running, programOf, says, hasKeyboard, talk, createChecks, watchSent } = require('./checks');
const { checkLayers, checkListKeys } = require('./keyboard');
const { checkTogether } = require('./together');
const { checkMeetings } = require('./meetings');
const { checkCommands, checkLogDetail } = require('./own-keys');
const { checkSuggested } = require('./suggested');
const { smallThings } = require('./small-things');
const { gaps } = require('./gaps');
const { smallGets: smallGets3 } = require('./small-gets-3');
const { smallGets: smallGets4 } = require('./small-gets-4');
const { checkTidySessions } = require('./tidy-sessions');
const { checkWorkPage } = require('./work-page');
const { checkCloudSessions } = require('./cloud-sessions');
const { checkRemoteLink } = require('./remote-link');
const { checkModelChoice } = require('./model-choice');
const { checkPullChecks } = require('./pull-checks');
const { checkTerminalMenu, checkKeepAwake } = require('./terminal-menu');
const { checkAnswers } = require('./answers');
const { checkWhileAway } = require('./while-away');
const { checkFromAnywhere } = require('./from-anywhere');
const { checkPlanUse } = require('./plan-use');
const { checkAfterLimit } = require('./after-limit');
const { checkNameRoom } = require('./name-room');
const { checkSetAside, asideOverQuit, asideStill } = require('./set-aside');
const { checkAgents } = require('./agents');
const { checkMessageAll } = require('./message-all');
const { checkTasks, tasksStill, tasksHidden } = require('./tasks');
const { checkOneThread } = require('./one-thread');
const { checkListViews } = require('./list-views');
const { checkFolderGroups } = require('./folder-groups');
const { checkPinColors } = require('./pin-colors');
const { checkNextMessages, nextOverQuit, nextStill } = require('./next-messages');
const { checkSettingsCarry } = require('./settings-carry');
const { checkScheduleRuns } = require('./schedules');
const { checkFind } = require('./find');
const { checkFoundRows, checkGridPlace } = require('./found-rows');
const { writeFolded, checkFolded } = require('./folded');
const { checkTextLinks } = require('./text-links');
const { checkExpected } = require('./expected');
const { checkReplace } = require('./replace');
const { checkByHand } = require('./by-hand');
const { checkStartBox } = require('./start-box');
const { checkCompletePaths } = require('./complete-paths');
const { checkEase } = require('./ease');
const smallGets = require('./small-gets');
const { checkEditorChanges } = require('./editor-changes');
const { checkGitEdit } = require('./git-edit');
const { checkWorktrees } = require('./worktrees');
const { checkLand } = require('./land');
const { checkMenus } = require('./menus');
const { checkGitCommit } = require('./git-commit');
const { MORE_SESSIONS: SESSIONS, RARE_WORD, writeMoreTranscripts, appendEdit, appendTurn } = require('./transcripts');

const PROJECTS = {
  harbor: 'harbor', lighthouse: 'lighthouse', special: 'R & D, Inc (x)', spaced: 'my app', dashed: 'my-app', gone: 'gone',
};
const PLAN = '# Paint the pier\r\n\r\nFirst the left side.\r\n';

// A task that stays until it is stopped, or until the run has cleaned up.
const LAMP = `const fs = require('fs');
fs.writeFileSync('lamp.pid', String(process.pid));
console.log('the lamp is lit: ' + process.argv[2]);
setInterval(() => { if (!fs.existsSync('lamp.pid')) process.exit(0); }, 500);
`;

const inHarbor = (run, ...args) => execFileSync('git', ['-c', 'user.name=Smoke', '-c', 'user.email=smoke@example.invalid', ...args],
  { cwd: run.harbor, env: run.env, stdio: 'pipe' });

function fill(run) {
  fs.writeFileSync(path.join(run.harbor, 'README.md'), '# Harbor\n\nThe gate is red.\n');
  inHarbor(run, 'init', '-q');
  inHarbor(run, 'add', '.');
  inHarbor(run, 'commit', '-q', '-m', 'Open the harbor');
  fs.mkdirSync(path.join(run.lighthouse, '.vscode'));
  fs.writeFileSync(path.join(run.lighthouse, 'lamp.js'), LAMP);
  fs.writeFileSync(path.join(run.lighthouse, '.vscode', 'tasks.json'), JSON.stringify({
    version: '2.0.0', tasks: [{ label: 'Light the lamp', type: 'process', command: process.execPath, args: ['lamp.js', run.word] }],
  }));
  run.plan = path.join(run.home, '.claude', 'plans', 'pier.md');
  fs.mkdirSync(path.dirname(run.plan), { recursive: true });
  fs.writeFileSync(run.plan, PLAN);
  fs.mkdirSync(path.join(run.home, '.claude', 'sessions')); // the stand-in keeps its status there
  // The lock a Switchboard left that Windows ended, with a pid that is another program's now: this one's.
  const locks = process.platform === 'win32' ? path.join(run.env.LOCALAPPDATA, 'switchboard-driver') : path.join(run.home, '.switchboard-driver');
  fs.mkdirSync(locks, { recursive: true });
  fs.writeFileSync(path.join(locks, 'LOCK'), JSON.stringify({ pid: process.pid, startedAtMs: Date.now() - 86400000 }));
  writeMoreTranscripts(run.home, run, Date.now());
  writeFolded(run);
  fs.rmdirSync(run.gone); // its session cannot start
}

async function runChecks(run, out, results) {
  let app = null;
  let page = null;
  let second = null;
  let due = 0; // when the schedule runs
  let scheduled = null; // the row of the session it started
  // What the app would show outside its windows (outside-recorder.js).
  const outsideDir = path.join(run.home, 'outside');
  fs.mkdirSync(outsideDir);
  const outside = () => {
    try { return fs.readFileSync(path.join(outsideDir, 'log'), 'utf8').trim().split('\n').map((line) => JSON.parse(line)); } catch { return []; }
  };
  const start = async (options) => {
    if (run.over) throw new Error('the run is over');
    app = run.app = new App({
      env: { ...run.env, SMOKE_OUTSIDE: outsideDir }, userData: run.userData, logFile: path.join(out, 'app.log'),
      extraArgs: ['-r', path.join(__dirname, 'outside-recorder.js')], ...options,
    });
    [page] = await app.windows(1);
    await openOlder(page);
    for (const session of Object.values(SESSIONS)) await page.waitFor(`"${session.title}" in the list`, shown(row(session)), 15000);
  };
  const { check: checkOnly, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });
  const check = async (name, body, options) => {
    // One that failed may have left something open that would make the next ones fail too.
    if (results.at(-1).outcome === 'FAIL' && app.pages.includes(page)) {
      await page.eval(`(() => {
        document.querySelectorAll('.new-session-overlay, .task-confirm-overlay, .app-dialog-overlay').forEach((el) => el.remove());
        document.querySelector('.sidebar-tab[data-tab="sessions"]').click();
        clearSearch();
        hideAllViewers();
      })()`).catch(() => {});
    }
    await checkOnly(name, body, options);
  };

  const headerOf = async (folder) => `#${await page.eval(`'ph-' + folderId(${JSON.stringify(folder)})`)}`;
  const open = async (session) => {
    await page.click(`${row(session)} .session-summary`, `the row of "${session.title}"`);
    await says(page, session.id, 'stand-in ready');
    await hasKeyboard(page, session.id);
    return programOf(run, session.id);
  };
  const openSecond = async () => {
    const before = [...app.pages];
    await newWindow(page);
    const other = (await app.windows(before.length + 1)).find((p) => !before.includes(p));
    await openOlder(other);
    await other.waitFor('the list in the second window', `window._getMyWindowId() != null && (${shown(row(SESSIONS.main))})`, 15000);
    return other;
  };
  const startsOf = (id) => programs(run).filter((p) => p.sessionId === id).length;
  const openedOutside = () => outside().filter(({ what }) => what === 'opened').map(({ url }) => url);
  const sameFolder = (a, b) => fs.realpathSync.native(a) === fs.realpathSync.native(b);
  const tab = (name) => (name === 'projects' ? page.eval(`clickTab('projects'); 1`) : page.click(`.sidebar-tab[data-tab="${name}"]`, `the tab ${name}`));
  // '' when it does not ask. With what every other place says of it: main has one word for all.
  const chip = (session) => `(document.querySelector(${JSON.stringify(row(session) + ' .session-pill.attention .pill-text')})?.textContent ?? '')`;

  await checkOnly('the app starts for the second set', start);
  if (results.at(-1).outcome !== 'PASS') {
    await check('the rest of the second set', () => { throw new Error('not run: it needs the list'); });
    return;
  }

  await check('a schedule is made', async () => {
    const header = await headerOf(run.harbor);
    await page.click(`${header} .project-more-btn`, 'the menu of the folder');
    await choose(page, 'New scheduled task');
    await page.fill('#sd-name', 'Smoke round', 'the name');
    await page.eval(`document.querySelector('.sd-preset[data-every="30m"]').focus()`);
    await page.enter();
    if (await page.eval(`document.activeElement.matches('.sd-preset.selected') && document.activeElement.dataset.every`) !== '30m') throw new Error('the keyboard fell off the choice it pressed');
    const unnamed = await page.eval(`[...document.querySelectorAll('.schedule-dialog :is(input, select, textarea)')].filter((el) => !el.labels?.[0]?.textContent.trim() && !el.getAttribute('aria-label')).map((el) => el.id).join()`);
    if (unnamed) throw new Error(`fields without a name: ${unnamed}`);
    await page.click('.sd-preset[data-every="hour"]', 'every hour');
    await page.fill('#sd-prompt', 'walk the pier', 'the prompt');
    // The next full minute, or the one after when this one is nearly over.
    const minute = (Math.floor((Date.now() + 3000) / 60000) + 1) * 60000;
    await page.fill('#sd-minute', String(new Date(minute).getMinutes()), 'the minute');
    await picture();
    await page.click('.schedule-dialog .new-session-start-btn:not([disabled])', 'Create');
    await page.waitFor('it to be counted at the folder', `document.querySelector(${JSON.stringify(header + ' .schedule-count')})?.textContent === '1'`);
    if (Date.now() > minute) throw new Error('it was made too late to run at its minute');
    due = minute;
  });

  await check('folders whose names look alike are two projects', async () => {
    for (const [session, folder] of [[SESSIONS.spaced, run.spaced], [SESSIONS.dashed, run.dashed]]) {
      const title = await page.eval(`document.querySelector(${JSON.stringify(row(session))}).closest('.older-folder, .project-group').firstElementChild.title`);
      if (title !== folder) throw new Error(`"${session.title}" is listed under ${title}`);
      const { cwd } = await open(session);
      if (!sameFolder(cwd, folder)) throw new Error(`"${session.title}" was started in ${cwd}`);
    }
  });

  await check('a session of another program is marked, asks before it opens twice, and is attached to in the background', async () => {
    const { ends } = SESSIONS;
    const mark = `(document.querySelector(${JSON.stringify(row(ends) + ' .session-outside .mark-label')})?.textContent ?? '')`;
    const other = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true });
    const file = path.join(run.home, '.claude', 'sessions', `${other.pid}.json`);
    const put = (kind, startedAt = Date.now(), status = 'idle') => fs.writeFileSync(file, JSON.stringify({ pid: other.pid, sessionId: ends.id, startedAt, kind, status, statusUpdatedAt: Date.now() }));
    const question = async (button) => {
      await page.click(`${row(ends)} .session-summary`, 'its row');
      await page.waitFor('the question', shown('.app-dialog'));
      if (startsOf(ends.id)) throw new Error('it was started before the answer');
      const labels = await page.eval('[...document.querySelectorAll(".app-dialog button")].map((el) => el.textContent).join()');
      if (!labels.split(',').includes(button)) throw new Error(`the buttons are ${labels}`);
      await sleep(700); // a click sooner than this is taken for a slip (dialogs.js)
    };
    try {
      await sleep(1100); // its start is told in whole seconds
      put('interactive');
      await page.waitFor('the mark in its row', `${mark} === 'elsewhere'`);
      await question('Open here anyway');
      await picture();
      await page.enter(); // Message history
      await page.waitFor('its messages', shown('#jsonl-viewer'));
      await question('Message history');
      await page.escape();
      await page.waitFor('the question to go', `!(${shown('.app-dialog')})`);
      if (await page.eval(`window._openSessions.has(${JSON.stringify(ends.id)})`)) throw new Error('a terminal was left behind');

      put('bg');
      await page.waitFor('the mark of the background', `${mark} === 'background'`);
      fs.writeFileSync(path.join(run.runDir, '..', 'agents.json'), JSON.stringify([{ kind: 'background', sessionId: ends.id, id: '7c5dcf5d' }]));
      await question('Attach');
      await page.enter();
      const { args } = await programOf(run, '7c5dcf5d');
      if (args.join(' ') !== 'attach 7c5dcf5d') throw new Error(`started with ${args.join(' ')}`);
      await hasKeyboard(page, ends.id);
      await page.waitFor('the note in the header', 'document.getElementById("elsewhere-note")?.textContent === "In the background"');
      put('bg', Date.now(), 'waiting');
      await page.waitFor('its row to say that it asks', chip(ends));
      if (await page.eval(mark) !== 'background') throw new Error('the row says it twice');
      await page.eval(`window.api.stopSession(${JSON.stringify(ends.id)})`);
      await page.waitFor('it to have ended here', `!document.querySelector(${JSON.stringify(row(ends))}).classList.contains('has-running-pty')`);
      // Nobody has it in view now, and it goes on.
      await page.waitFor('the row to say that it still asks', `${mark} === 'asks'`);
      await picture();
      put('bg', Date.now(), 'busy');
      await page.waitFor('the row to say that it works', `${mark} === 'works'`);

      put('interactive', Date.now() - 3600000); // a file from before this process: its number was given out again
      await page.waitFor('the mark to go', `${mark} === ''`);
    } finally {
      other.kill();
      fs.rmSync(file, { force: true });
    }
    await open(ends); // no question
    await page.eval(`window.api.stopSession(${JSON.stringify(ends.id)})`);
    await page.waitFor('it to have ended', `!document.querySelector(${JSON.stringify(row(ends))}).classList.contains('has-running-pty')`);
  });

  await check('a session is found by its id, and by a pull request it names', async () => {
    const { special } = SESSIONS;
    await page.key('P', { code: 'KeyP', keyCode: 80, modifiers: 10 });
    await page.waitFor('the list', shown('.quick-switch-input'));
    await page.send('Input.insertText', { text: ` ${special.id.slice(0, 8)} ` });
    const names = '[...document.querySelectorAll(".quick-switch-name")].map((el) => el.textContent).join("|")';
    await page.waitFor('that session alone', `${names} === ${JSON.stringify(special.title)}`);
    await picture();
    await page.escape();
  });

  await check('rows behind "show all" come when it is clicked, and a change behind another page shows on the way back', () => checkFolded({ run, page, tab, picture }));

  await check('a session in a folder with special characters starts there', async () => {
    const { cwd } = await open(SESSIONS.special);
    if (!sameFolder(cwd, run.special)) throw new Error(`it was started in ${cwd}`);
    await talk(page, SESSIONS.special.id, 'here');
  });

  await check('two sessions that change one file are told, and the change is found in the history', async () => {
    const file = path.join(run.harbor, 'README.md');
    const note = '#session-files-note:not([hidden])';
    appendEdit(run.home, run, SESSIONS.special, file, 'toolu_smoke_special');
    appendEdit(run.home, run, SESSIONS.spaced, file, 'toolu_smoke_spaced');
    await page.waitFor('the note in the header', `document.querySelector(${JSON.stringify(note)})?.textContent === 'README.md also changed by \u201c${SESSIONS.spaced.title}\u201d'`, 10000);
    await page.click(note, 'the note');
    await page.waitFor('the file with the other session', `document.querySelector('.sf-shared .sf-others')?.textContent.includes(${JSON.stringify(SESSIONS.spaced.title)})`);
    await picture();
    await page.click('.sf-open', 'the file');
    await page.waitFor('its text', 'document.querySelector(".sf-viewer .cm-content")?.textContent.includes("The gate is red.")');
    await page.escape();
    await page.waitFor('the list again', `(${shown('.sf-list')}) && document.activeElement.classList.contains('sf-open')`);
    await page.click('.sf-more', 'Messages');
    await page.click('.sf-event', 'the change');
    await page.waitFor('its place in the history', `(${shown('#jsonl-viewer')}) && document.querySelector('.history-sought')?.dataset.toolUseId === 'toolu_smoke_special' && document.activeElement.className.includes('history-sought')`);
    await page.click(`${row(SESSIONS.special)} .session-summary`, 'the session');
    await hasKeyboard(page, SESSIONS.special.id);
  });

  await check('search finds a session by a word of its text', async () => {
    await page.fill('#search-input', RARE_WORD, 'the search field');
    await page.waitFor('only the session with the word', `(() => {
      const ids = [...document.querySelectorAll('#sidebar-content .session-item')].map((el) => el.dataset.sessionId);
      return ids.length === 1 && ids[0] === ${JSON.stringify(SESSIONS.words.id)};
    })()`);
    await picture();
    await page.click('#search-clear', 'Clear');
    await page.waitFor('the others to be back', shown(row(SESSIONS.main)));
  });

  await check('a found row out of view has the height it has in view', () => checkFoundRows({ page, picture }));

  await check('the message history finds a word', async () => {
    await viewMessages(page, SESSIONS.words);
    await page.waitFor('the history', `(${shown('#jsonl-viewer')}) && !!document.querySelector('.jsonl-slice > *')`);
    await page.click('#history-find-btn', 'Find');
    await page.send('Input.insertText', { text: RARE_WORD });
    // It is in the first message only, which is not loaded until something wants it.
    await page.waitFor('the one match', 'document.querySelector("#history-find .terminal-search-count").textContent === "1 of 1"');
    await page.waitFor('it to be marked and in view', `(() => {
      const [mark] = CSS.highlights.get('history-find-now') || [];
      const range = document.createRange();
      range.setStart(mark.startContainer, mark.startOffset);
      range.setEnd(mark.endContainer, mark.endOffset);
      const box = range.getBoundingClientRect(), view = document.getElementById('jsonl-viewer-body').getBoundingClientRect();
      return range.toString() === ${JSON.stringify(RARE_WORD)} && box.top >= view.top && box.bottom <= view.bottom;
    })()`);
    await picture();
    await page.escape();
    await page.click(`${row(SESSIONS.special)} .session-summary`, 'an open session');
    await hasKeyboard(page, SESSIONS.special.id);
  });

  await check('the message history is copied, unfolded and walked through', async () => {
    await viewMessages(page, SESSIONS.read);
    await page.waitFor('the history', `(${shown('#jsonl-viewer')}) && document.querySelectorAll('.jsonl-mine').length === 3`);
    // Not over the clipboard: it is the one of whoever runs this.
    await page.eval('window.smokeCopy = copyText; copyText = async (text) => { window.smokeCopied = text; return true; }; 0');
    const copied = (what, text) => page.waitFor(`${what} to be copied`, `window.smokeCopied === ${JSON.stringify(text)}`);
    await page.click('.jsonl-text .code-block-copy', 'Copy code');
    await copied('the code without its prompt', 'mend lamp');
    await page.eval('[...document.querySelectorAll(".jsonl-mine > .jsonl-copy")].at(-1).id = "smoke-copy"');
    await page.click('#smoke-copy', 'Copy message');
    await copied('the Markdown of the message', 'And **now**?');
    await page.eval('copyText = window.smokeCopy; 0');
    await picture();
    await page.click('.jsonl-folded .jsonl-fold-btn', 'Show all');
    await page.waitFor('the long result to be unfolded', '!document.querySelector(".jsonl-folded") && document.querySelector(".jsonl-fold-btn").textContent === "Show less"');

    const up = (modifiers) => page.key('ArrowUp', { keyCode: 38, modifiers });
    const at = (text) => page.waitFor(`the message "${text}" to have the keyboard`, `document.activeElement.matches('.jsonl-mine') && document.activeElement.textContent.includes(${JSON.stringify(text)})`)
      .then(() => page.eval('new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))')); // its place is set right with the next frame
    await page.eval('document.getElementById("jsonl-viewer-body").focus()');
    await page.key('End', { keyCode: 35 });
    await up(1);
    await waitFor('the first message', async () => {
      if (await page.eval(`document.activeElement.textContent.includes(${JSON.stringify(SESSIONS.read.title)})`)) return true;
      await up(1);
      return false;
    });
    await page.key('ArrowDown', { keyCode: 40, modifiers: 1 });
    await at('Question 2');
    await page.key('ArrowDown', { keyCode: 40, modifiers: 9 }); // Shift too: selects
    await at('And now?');
    const text = await page.eval(`(() => {
      const event = new ClipboardEvent('copy', { clipboardData: new DataTransfer(), bubbles: true, cancelable: true });
      document.activeElement.dispatchEvent(event);
      return event.clipboardData.getData('text/plain');
    })()`);
    const wanted = `Question 2 about the harbor\n\nAnswer 2.\n\nSo:\n\n$ mend lamp\n\nBash\n\ncount lamps\n\n${Array.from({ length: 40 }, (_, i) => `lamp ${i + 1}`).join('\n')}\n\nAnd now?`;
    if (text !== wanted) throw new Error(`the selection was copied as ${JSON.stringify(text)}`);

    await page.click('#history-more-btn', 'More of this conversation');
    await choose(page, 'Export');
    await page.waitFor('the choice of the selected part', `${shown('.history-save-go')} && document.querySelector('.history-panel:not([hidden])').textContent.includes('The selected part (5 messages)')`);
    // The system's dialog cannot be answered here. A session that is not there gets no dialog.
    const refused = await page.eval('window.api.exportHistory("no such session", {})');
    if (!/no longer there/.test(refused.error)) throw new Error(`the export answered ${JSON.stringify(refused)}`);
    await page.escape();
    await page.click('#history-mine-btn', 'My messages');
    await page.waitFor('the list of the own messages', 'document.querySelectorAll(".history-mine-list button").length === 3');
    await page.key('Home', { keyCode: 36 });
    await page.enter();
    await at(SESSIONS.read.title);
    await page.click(`${row(SESSIONS.special)} .session-summary`, 'an open session');
    await hasKeyboard(page, SESSIONS.special.id);
  });

  // The console of Windows 10 ends each row it has wrapped as if the program had.
  const oldConsole = process.platform === 'win32' && Number(os.release().split('.')[2]) < 21376;
  await check('a line that the terminal wrapped is copied as one line', async () => {
    const { id } = SESSIONS.special;
    const line = 'the rope is long and '.repeat(16) + 'ends';
    await page.typeLine(line);
    await page.waitFor('it whole in a copy', `(() => {
      const { terminal } = window._openSessions.get(${JSON.stringify(id)});
      terminal.selectAll();
      const text = terminal.getSelection();
      terminal.clearSelection();
      return terminal.cols < ${line.length} && text.split(/\\r?\\n/).includes(${JSON.stringify(`heard: ${line}`)});
    })()`);
  }, { known: oldConsole && 'it whole in a copy' });

  await check('a plan is saved, and a newer one on disk is not overwritten unasked', async () => {
    const onDisk = () => fs.readFileSync(run.plan, 'utf8');
    const notice = (text) => page.waitFor(`the notice "${text}"`, `document.querySelector('#plan-viewer .viewer-notice')?.textContent.includes(${JSON.stringify(text)})`);
    const save = () => page.key('s', { code: 'KeyS', keyCode: 83, modifiers: 2 });
    const typeAtEnd = async (text) => {
      await page.click('#plan-viewer .cm-content', 'the text of the plan');
      await page.key('End', { keyCode: 35, modifiers: 2 });
      await page.send('Input.insertText', { text });
    };
    await tab('memory');
    await page.click('#note-kinds [data-kind="plan"]', 'the plans alone');
    await page.click('.plan-item', 'the plan');
    await page.waitFor('its text', 'document.querySelector("#plan-viewer .cm-content")?.textContent.includes("First the left side.")');
    await typeAtEnd('Then the right side.');
    await save();
    await waitFor('the plan to be saved with its line ends', () => onDisk() === `${PLAN}Then the right side.`);
    await typeAtEnd(' Then rest.');
    const theirs = '# Paint the pier\r\n\r\nBlue, not green.\r\n';
    fs.writeFileSync(run.plan, theirs);
    await notice('changed on disk');
    await save();
    await notice('Not saved');
    if (onDisk() !== theirs) throw new Error('the newer plan was overwritten');
    if (!await page.eval('document.querySelector("#plan-viewer .cm-content").textContent.includes("Then rest.")')) throw new Error('the typed text is gone');
    await picture();
    await page.eval('[...document.querySelectorAll("#plan-viewer .viewer-notice button")].find((b) => b.textContent === "Save my text").id = "smoke-save"');
    await page.click('#smoke-save', 'Save my text');
    await waitFor('the plan to be replaced when asked', () => onDisk().endsWith('Then the right side. Then rest.'));
    // The button went with the notice: who typed there goes on typing.
    await page.waitFor('the keyboard in the text again', `!!document.activeElement.closest('#plan-viewer .cm-content')`);
    await tab('sessions');
  });

  await check('a changed file shows in the Git tab with its diff', async () => {
    fs.writeFileSync(path.join(run.harbor, 'README.md'), '# Harbor\n\nThe gate is green.\n');
    fs.writeFileSync(path.join(run.harbor, 'crew.log'), 'invented\n');
    const made = await page.eval(`window.api.createProject({ name: 'Smoke harbor', folders: [{ path: ${JSON.stringify(run.harbor)}, mode: 'in-place' }] })`);
    if (made.error) throw new Error(made.error);
    await page.eval('loadProjects()');
    await tab('projects');
    await page.click('#projects-content .proj-name', 'the project');
    await page.click('.ws-tab[data-tab="git"]', 'the tab Git');
    await page.click('.git-file-row[title="README.md"]', 'the changed file');
    await page.waitFor('its diff', `(() => {
      const lines = (kind) => [...document.querySelectorAll('.gd-row.' + kind + ' .gd-code')].map((el) => el.textContent).join();
      return lines('del') === 'The gate is red.' && lines('add') === 'The gate is green.';
    })()`);
    await page.waitFor('the word that changed to be marked', `document.querySelector('.gd-row.add .gd-word')?.textContent.includes('green')`);
    await page.waitFor('the colors of the language', `!!document.querySelector('.gd-code .tok-heading')`);
    await picture();
    await page.click('.git-file-row[title="crew.log"]', 'the new file');
    await page.click('.gd-file button[aria-label="More for crew.log"]', 'its menu');
    await choose(page, 'Add to .gitignore');
    await page.waitFor('the ignored file to go from the list', `!document.querySelector('.git-file-row[title="crew.log"]') && !!document.querySelector('.git-file-row[title=".gitignore"]')`);
    await tab('sessions');
  });

  await check('a word is found in the files of a folder, and the list stays for the next one', () => checkFind({
    page, harbor: run.harbor, session: SESSIONS.main, open, tab, picture,
  }));

  await check('a file named in a text opens at its line, from a preview, a code block and a message', () => checkTextLinks({
    page, run, harbor: run.harbor, session: SESSIONS.main, open, picture,
  }));

  await check('a second click takes the first back, a hit opens where it stands, and a look leaves the keyboard and typed text alone', () => checkExpected({
    page, run, harbor: run.harbor, session: SESSIONS.main, open, tab, picture,
  }));

  await check('a word is replaced in the files of a folder and in text that is not saved, and Undo takes it back', () => checkReplace({
    page, tab, picture,
  }));

  await check('files are renamed, made, moved, copied in and binned by hand, and a move is taken back', () => checkByHand({
    page, outsideFolder: run.home, tab, picture,
    hold: (on) => { const file = path.join(outsideDir, 'hold'); if (on) fs.writeFileSync(file, ''); else fs.rmSync(file, { force: true }); },
    binned: () => { try { return fs.readdirSync(path.join(outsideDir, 'bin')).map((name) => name.replace(/^\d+-/, '')); } catch { return []; } },
  }));

  await check('changes are reviewed from the keyboard, and a file that changes again loses its mark', async () => {
    const press = (key) => page.key(key, { code: `Key${key.toUpperCase()}`, keyCode: key.toUpperCase().charCodeAt(0), text: key });
    const countIs = (text) => page.waitFor(`"${text}"`, `document.querySelector('.gd-count')?.textContent === ${JSON.stringify(text)}`);
    const readme = `[...document.querySelectorAll('.gd-file')].find((el) => el.getAttribute('aria-label') === 'README.md')`;
    await tab('projects');
    await page.click('.gd-steps [aria-label="More for the changes"]', 'How the changes are shown');
    await choose(page, 'All files');
    await page.waitFor('both files below each other', `document.querySelectorAll('.gd-file').length === 2 && document.querySelectorAll('.gd-row.add').length === 2`);
    await press('n');
    await page.waitFor('the first change', `document.querySelector('.gd-row.current')?.closest('.gd-file') === ${readme}`);
    await press('o');
    await page.waitFor('the file at its line', `document.querySelector('.git-file-viewer .cm-activeLine')?.textContent === 'The gate is green.'`);
    await picture();
    await page.escape();
    await page.waitFor('the changes again', `!document.querySelector('.git-file-viewer')`);
    await countIs('2 changed files');
    await press('r');
    await countIs('1 of 2 reviewed');
    await page.waitFor('it to be folded', `${readme}.classList.contains('folded')`);
    // What a session's write does. Without a change the mark stays.
    const readAgain = async () => {
      await page.eval('window._smokeRepo = gitTabState(selectedProject().id).repositories; refreshSideData(selectedProject())');
      await page.waitFor('the list to be read again', 'gitTabState(selectedProject().id).repositories !== window._smokeRepo');
    };
    await readAgain();
    await countIs('1 of 2 reviewed');
    // Another window takes the mark off and sets it: this one shows both.
    await page.eval('window._smokeMark = gitTabState(selectedProject().id).repositories[0].reviewed[0]; 1');
    const inMain = (mark) => page.eval(`window.api.setProjectGitReviewed(selectedProject().id, gitTabState(selectedProject().id).selectedRepo, 'README.md', ${mark})`);
    await inMain('null');
    await readAgain();
    await countIs('2 changed files');
    await page.waitFor('it to be unfolded', `!!${readme}.querySelector('.gd-row.add')`);
    await inMain('window._smokeMark[1]');
    await readAgain();
    await countIs('1 of 2 reviewed');
    await page.waitFor('it to be folded again', `!${readme}.querySelector('.gd-row')`);
    fs.writeFileSync(path.join(run.harbor, 'README.md'), '# Harbor\n\nThe gate is blue.\n');
    await readAgain();
    await countIs('2 changed files');
    await page.waitFor('its new text', `${readme}.textContent.includes('The gate is blue.') && !${readme}.querySelector('.gd-since').hidden`);
    // The list is drawn again when a file comes or goes: the keyboard stays at its row, or goes to what is next.
    const rowOf = (name) => `[...document.querySelectorAll('.git-file-row')].find((el) => el.title === '${name}')`;
    const extra = path.join(run.harbor, 'a-new-file.txt');
    await page.eval(`${rowOf('README.md')}.focus()`);
    fs.writeFileSync(extra, 'new');
    await readAgain();
    await page.waitFor('the new file in the list', `!!${rowOf('a-new-file.txt')}`);
    if (!await page.eval(`document.activeElement === ${rowOf('README.md')}`)) throw new Error('the keyboard lost its row');
    await page.eval(`${rowOf('a-new-file.txt')}.focus(); ${rowOf('a-new-file.txt')}.click()`);
    if (await page.eval(`${rowOf('a-new-file.txt')}.getAttribute('aria-pressed') + ${rowOf('README.md')}.getAttribute('aria-pressed')`) !== 'truefalse') throw new Error('the chosen file is not said');
    fs.rmSync(extra);
    await readAgain();
    await page.waitFor('the file to leave the list', `!${rowOf('a-new-file.txt')}`);
    if (!await page.eval('!!document.activeElement.closest(".git-file-list")')) throw new Error('the keyboard went with the file');
    await tab('sessions');
  });

  await check('the Changes view says which session changed a file, and the end of a turn leads there', async () => {
    const readme = path.join(run.harbor, 'README.md');
    const button = (text) => page.eval(`(() => { const el = [...document.querySelectorAll('.gd-switch-btn')].find((b) => b.textContent === ${JSON.stringify(text)}); el.id = 'smoke-switch'; return !!el; })()`).then(() => page.click('#smoke-switch', text)).then(() => page.eval(`document.getElementById('smoke-switch').id = ''`));
    const listIs = (what, names) => page.waitFor(what, `[...document.querySelectorAll('.git-file-row')].map((el) => el.title).join() === ${JSON.stringify(names)}`);
    const by = (name) => `[...document.querySelectorAll('.git-file-line')].find((el) => el.firstChild.title === ${JSON.stringify(name)})?.querySelector('.gd-by')?.textContent`;
    await tab('projects');
    // Both changed it in the same moment: either can be the last.
    await page.waitFor('both sessions at the file', `[${JSON.stringify(SESSIONS.spaced.title)}, ${JSON.stringify(SESSIONS.special.title)}].some((name) => ${by('README.md')} === name + '+1')`);
    await page.waitFor('none at the other', `${by('.gitignore')} === undefined`);
    await tab('sessions');
    // A turn of another session, as its program tells of it.
    const { pid } = await open(SESSIONS.main);
    const status = path.join(run.home, '.claude', 'sessions', `${pid}.json`);
    const startedAt = Date.now(); // after its terminal, or the file would belong to another program
    const tell = (now) => fs.writeFileSync(status, JSON.stringify({ pid, sessionId: SESSIONS.main.id, cwd: run.harbor, startedAt, status: now, statusUpdatedAt: Date.now() }));
    const running = (is) => page.waitFor(`it to be ${is ? 'busy' : 'idle'}`, `SessionState.turnOf(sessionSignals.get(activeSessionId)).running === ${is}`);
    const note = '#session-turn-note:not([hidden])';
    const noteIs = (text) => page.waitFor(`the note "${text}"`, `document.querySelector(${JSON.stringify(note + ' .tf-text')})?.textContent === ${JSON.stringify(text)}`, 10000);
    tell('busy');
    await running(true);
    appendTurn(run.home, run, SESSIONS.main, [readme, path.join(run.home, 'elsewhere.txt')], 'toolu_smoke_turn');
    if (await page.eval(`!!document.querySelector(${JSON.stringify(note)})`)) throw new Error('the note came before the turn ended');
    tell('idle');
    await noteIs('2 files changed in this turn');
    tell('busy');
    await page.waitFor('the note to go with the next turn', `!document.querySelector(${JSON.stringify(note)})`);
    appendTurn(run.home, run, SESSIONS.main, [readme, path.join(run.home, 'elsewhere.txt')], 'toolu_smoke_turn2', 'interrupted');
    tell('idle');
    await noteIs('2 files changed, then interrupted');
    await page.click(note, 'the note');
    await page.waitFor('the list, and that one file is elsewhere', `document.querySelectorAll('.tf-row').length === 2 && document.querySelectorAll('.tf-outside').length === 1 && !document.querySelector('.tf-review').disabled`);
    await picture();
    await page.click('.tf-review', 'Review');
    await listIs('only the file of the turn', 'README.md');
    await page.waitFor('its session first', `${by('README.md')} === '${SESSIONS.main.title}+2'`);
    await button('All changes');
    await listIs('all files', 'README.md,.gitignore');
    const shown = async (name) => { await page.click('.gd-steps [aria-label="More for the changes"]', 'How the changes are shown'); await choose(page, name); };
    await shown('By session');
    await page.waitFor('the groups', `[...document.querySelectorAll('.git-file-group')].map((el) => el.textContent).join() === '${SESSIONS.main.title},No session known'`);
    await shown('By kind');
    await page.click('.gd-by .gd-by-name', 'the name of the session');
    await hasKeyboard(page, SESSIONS.main.id);
    fs.rmSync(status, { force: true });
    await tab('sessions');
  });

  await check('worktrees: why one stays, the way out of one, a new one with a session', () => checkWorktrees({
    page, run, out, tab, picture, sleep, git: (...args) => inHarbor(run, ...args),
  }));

  await check('branches are looked at, merged and taken back, and a session is asked about one that does not fit', () => checkLand({ page, run, out, tab, picture }));

  for (const [name, body] of smallThings({ run, out, SESSIONS, tab, open, sleep, page: () => page, git: (...args) => execFileSync('git', ['-c', 'user.name=Smoke', '-c', 'user.email=smoke@example.invalid', ...args], { cwd: run.dashed, env: run.env, stdio: 'pipe' }) })) await check(name, () => body(picture));

  await check('changes are staged from a tree of folders, and the editor, its preview and a diff keep the place', () => checkEditorChanges({
    page, run, out, session: SESSIONS.special, open, tab, picture,
  }));
  await check('a line is corrected in its diff, a session that writes meanwhile loses nothing, and a change goes and comes back', () => checkGitEdit({ page, run, out, tab, picture }));

  for (const [name, body] of gaps({ run, SESSIONS, tab, open, sleep, page: () => page })) await check(name, () => body(picture));
  for (const [name, body] of smallGets3({ run, out, outsideDir, outside, SESSIONS, tab, open, page: () => page, git: (...args) => inHarbor(run, ...args) })) await check(name, () => body(picture));
  for (const [name, body] of smallGets4({ run, SESSIONS, headerOf, tab, open, page: () => page })) await check(name, () => body(picture));

  await check('cloud sessions are started, attached to, opened, taken over and removed', () => checkCloudSessions({
    page, run, out, waitFor, picture, opened: openedOutside, log: path.join(out, 'app.log') }));

  await check('many old sessions are archived, taken back and deleted at a time', () => checkTidySessions({ run, out, outside, outsideDir, page, picture }));
  await check('what is staged is committed with the hooks, and changes are taken back into the recycle bin', () => checkGitCommit({ page, run, out, tab, picture }));
  await check('the work of a session is on one page, follows it, is copied as text and leads to its diffs', () => checkWorkPage({ run, out, page, picture, open, tab, SESSIONS, git: (...args) => String(inHarbor(run, ...args)).trim() }));

  await check('a task starts, shows its output and stops', async () => {
    const button = `${await headerOf(run.lighthouse)} .project-task-btn`;
    await page.click(`${await headerOf(run.lighthouse)} .project-more-btn`, 'the menu of the folder: its button shows only while a task runs or failed');
    await choose(page, 'Tasks');
    await page.click('.task-popover-row .task-row-action', 'Run');
    await page.click('.task-confirm-allow-btn', 'Run task');
    await page.waitFor('it to be counted at the folder', `document.querySelector(${JSON.stringify(button)}).textContent.trim() === '1'`);
    await waitFor('the program of the task', () => fs.existsSync(path.join(run.lighthouse, 'lamp.pid')));
    const file = path.join(run.lighthouse, '.vscode', 'tasks.json');
    const tasks = fs.readFileSync(file);
    fs.writeFileSync(file, '{ "tasks": [');
    await page.waitFor('the mark that the file has an error', `document.querySelector(${JSON.stringify(button)}).classList.contains('error')`);
    await page.click(button, 'the tasks again: the click on the question closed them');
    await page.waitFor('the running task under the error', `(${shown('.task-popover-error')}) && (${shown('.task-popover-row .task-row-action.stop')})`);
    await picture();
    fs.writeFileSync(file, tasks);
    await page.waitFor('the menu to close for the new list', `!document.querySelector('.task-popover') && !document.querySelector(${JSON.stringify(button)}).classList.contains('error')`);
    await page.click(button, 'the tasks once more');
    await page.click('.task-popover-row .task-row-action.stop', 'Stop');
    const pid = Number(fs.readFileSync(path.join(run.lighthouse, 'lamp.pid'), 'utf8'));
    await waitFor('the task to end', () => !isAlive(pid));
    await page.waitFor('its row to say so', `document.querySelector('.task-popover-row')?.textContent.includes('Stopped')`); // drawn again: a click just before that is lost
    await page.click('.task-popover-row .task-row-name', 'the name of the task');
    await page.waitFor('its output', `[...taskLogViews.values()].some(({ terminal: { buffer: { active: b } } }) =>
      Array.from({ length: b.length }, (_, i) => b.getLine(i).translateToString(true)).join('\\n').includes('the lamp is lit: ${run.word}'))`);
    await page.waitFor('it to be shown as stopped', `document.getElementById('terminal-header-status').className !== 'running' && (${shown('.task-log-container.visible')})`);
    await picture();
  });

  await check('a session that waits for an answer says so in its row until it has one', async () => {
    await open(SESSIONS.main);
    await talk(page, SESSIONS.main.id, 'ask');
    await page.waitFor('the mark in its row', `${chip(SESSIONS.main)} === 'needs you'`);
    await page.click(`${row(SESSIONS.special)} .session-summary`, 'another session');
    await hasKeyboard(page, SESSIONS.special.id);
    await picture();
    await page.key('J', { code: 'KeyJ', keyCode: 74, modifiers: 10 }); // to the next one that needs you
    await hasKeyboard(page, SESSIONS.main.id);
    if (await page.eval(chip(SESSIONS.main)) !== 'needs you') throw new Error('looking at it took the mark away');
    await talk(page, SESSIONS.main.id, 'yes');
    await page.waitFor('the mark to go', `${chip(SESSIONS.main)} === ''`);
  });

  await check('a session that asks out of sight is told outside the app, and a click goes there', async () => {
    const { id } = SESSIONS.main;
    const last = (what) => outside().filter((entry) => entry.what === what).at(-1);
    await page.click('#global-settings-btn', 'the Settings button');
    await page.eval(`SettingsFind.reveal('sv-notify-example'); 0`);
    await page.click('#sv-notify-example', 'Show an example');
    await page.waitFor('the answer to it', 'document.getElementById("sv-notify-answer").textContent.startsWith("Shown.")');
    if (!last('shown')?.title.startsWith('Example')) throw new Error('no example was shown');
    await page.click('#sv-notifyNeedsYou + .settings-toggle-slider', 'the switch for the notifications');
    await page.eval('document.getElementById("sv-notify-example").scrollIntoView({ block: "center" })');
    await picture();
    await page.click('#settings-close', 'Close');
    await page.waitFor('them to be saved and closed', `!(${shown('#settings-viewer')})`);
    await open(SESSIONS.main);
    await talk(page, id, 'later');
    await page.click(`${row(SESSIONS.special)} .session-summary`, 'another session');
    await hasKeyboard(page, SESSIONS.special.id);
    const { title, body } = await waitFor('the notification', () => last('shown')?.title.startsWith(SESSIONS.main.title) && last('shown'));
    if (body !== 'Claude needs your permission') throw new Error(`it says "${title}: ${body}"`);
    if (last('count')?.n !== 1) throw new Error(`the count is ${last('count')?.n}`);
    fs.writeFileSync(path.join(outsideDir, 'click'), '');
    await hasKeyboard(page, id, 'after the click');
    if (last('closed')?.title !== title) throw new Error('it stayed after the click');
    await talk(page, id, 'yes');
    await waitFor('the count to go', () => last('count').n === 0);
  });

  await check('a saved prompt is made, put at the prompt, sent, and kept out of a question', async () => {
    const { id } = SESSIONS.words;
    const onScreen = (what, text) => page.waitFor(what, `${screenOf(id)}.includes(${JSON.stringify(text)})`);
    const never = async (text) => { await sleep(400); if ((await page.eval(screenOf(id))).includes(text)) throw new Error(`"${text}" is in the terminal`); };
    const listKey = () => page.key('E', { code: 'KeyE', keyCode: 69, modifiers: 10 });
    const list = async (filter) => {
      await listKey();
      await page.waitFor('the prompts', '!!document.querySelector(".sp-list .sp-row")');
      await page.send('Input.insertText', { text: filter });
      await page.waitFor('one prompt', 'document.querySelectorAll(".sp-row").length === 1');
    };
    const make = async (name, text) => {
      await page.click('.sp-new', 'New prompt');
      await page.send('Input.insertText', { text: name });
      await page.click('.sp-text', 'the text');
      await page.send('Input.insertText', { text });
      await page.key('Enter', { keyCode: 13, modifiers: 2 });
      await page.waitFor('it in the list', `[...document.querySelectorAll('.sp-item .sp-name')].some((el) => el.textContent === ${JSON.stringify(name)})`);
    };
    await open(SESSIONS.words);
    await page.typeLine('box');
    await onScreen('the input box', '\u276f');
    await listKey();
    await page.click('.sp-list .sp-footer .sp-btn', 'Edit list');
    await make('Pier', 'Look at the pier.\nThen {?What next?} in {folder}.');
    await make('Tide', 'low tide');
    await page.escape();
    await page.waitFor('the list it was opened from', '!!document.querySelector(".sp-list .sp-row")');
    await page.escape();
    await hasKeyboard(page, id, 'after the list to edit');

    await list('tide');
    await picture();
    await page.enter();
    await onScreen('the text at the prompt', '\u276f low tide');
    await never('heard: "low tide');
    await hasKeyboard(page, id, 'after a saved prompt');
    await page.enter();
    await onScreen('it to be sent by Enter', 'heard: "low tide"');

    await list('pier');
    await page.key('Enter', { keyCode: 13, modifiers: 2 });
    await page.waitFor('the question', 'document.activeElement.matches(".sp-form input")');
    await page.send('Input.insertText', { text: 'paint' });
    await page.enter();
    // On Windows the lines of a paste end in another way (paste-lines.js).
    const lineEnd = process.platform === 'win32' ? '\n' : '\r';
    const whole = `heard: ${JSON.stringify(`Look at the pier.${lineEnd}Then paint in ${run.lighthouse}.`)}`;
    await page.waitFor('it to be sent whole', `${screenOf(id)}.replace(/\\n/g, '').includes(${JSON.stringify(whole)})`);

    await hasKeyboard(page, id);
    await page.typeLine('menu');
    await onScreen('a question', 'Enter to confirm');
    await list('tide');
    await page.key('Enter', { keyCode: 13, modifiers: 2 });
    await page.waitFor('the reason', '/^Nothing was typed/.test(document.querySelector(".sp-note")?.textContent)');
    await never('menu got');
    await page.typeLine('y');
    await onScreen('the box again', 'menu got y');
  });

  await check('a skill and an agent are found by their description and put at an empty prompt, never sent', () =>
    checkCommands({ page, run, session: SESSIONS.words, sleep, picture }));

  await check('more detail in the log holds at once, and has nothing of what is typed or printed', () =>
    checkLogDetail({ page, session: SESSIONS.words, sleep, waitFor, picture }));

  await check('a command Claude suggests goes to the prompt with a click, and is not sent', () =>
    checkSuggested({ page, session: SESSIONS.words, sleep, picture }));

  await check('a session connected to Remote Control is marked, and its link is opened and copied', () => checkRemoteLink({
    page, run, session: SESSIONS.words, waitFor, picture, opened: openedOutside, log: path.join(out, 'app.log') }));

  await check('the model and the effort of a session are changed with a click, when its turn has ended', () => checkModelChoice({
    page, session: SESSIONS.words, sleep, picture }));

  await check('a pull request whose check failed is marked, and the session is asked with a message that is not sent', () => checkPullChecks({
    page, run, out, session: SESSIONS.words, waitFor, picture }));

  await check('the computer is kept awake while a session works, once that is wanted', () => checkKeepAwake({
    page, session: SESSIONS.special, waitFor, picture, last: () => outside().filter(({ what }) => what === 'awake' || what === 'asleep').at(-1)?.what }));

  await check('a right click in a terminal opens a menu, and what it does reaches the right place', () => checkTerminalMenu({
    page, session: SESSIONS.words, other: SESSIONS.special, sleep, picture }));

  await check('a picture and files go into a session, and into no question', async () => {
    const { id } = SESSIONS.words; // it has its input box since the check before
    const waitText = (what, text, on = id) => page.waitFor(what, `${screenOf(on)}.replace(/\\n/g, '').includes(${JSON.stringify(text)})`);
    const copyPicture = () => page.send('Runtime.evaluate', {
      awaitPromise: true, userGesture: true, expression: `(async () => {
        const canvas = new OffscreenCanvas(40, 30);
        canvas.getContext('2d').fillRect(0, 0, 40, 30);
        const picture = await canvas.convertToBlob({ type: 'image/png' });
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': picture })]);
      })()`,
    }).then((answer) => { if (answer.exceptionDetails) throw new Error(`no picture on the clipboard: ${answer.exceptionDetails.exception?.description}`); });
    // The keys of the debugger do not reach the menu, so its command goes along.
    const paste = () => page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'v', code: 'KeyV', windowsVirtualKeyCode: 86, modifiers: 2, commands: ['paste'] });
    const note = (text) => page.waitFor(`the note "${text}"`, `document.querySelector('.copy-note')?.textContent.includes(${JSON.stringify(text)})`);
    const key = process.platform === 'win32' ? '\\u001bv' : '\\u0016';

    await hasKeyboard(page, id);
    await copyPicture();
    await paste();
    await sleep(500); // the key goes after a look at the screen, and shows nothing there
    await page.enter();
    await waitText('the key for a picture', `heard: "${key}"`);

    await page.typeLine('menu');
    await waitText('a question', 'Enter to confirm');
    await paste();
    await note('asking you something');
    await picture();
    if (!await page.eval(`${screenOf(id)}.includes('Enter to confirm')`)) throw new Error('the picture answered the question');
    await page.typeLine('y');
    await page.waitFor('the box again', `!${screenOf(id)}.includes('Enter to confirm')`);

    const files = ['the pier.txt', "harbor's $gate.txt"].map((name) => path.join(run.harbor, name));
    for (const file of files) fs.writeFileSync(file, '');
    const box = await page.eval(`(({ x, y, width, height }) => ({ x: x + width / 2, y: y + height / 2 }))(window._openSessions.get(${JSON.stringify(id)}).element.getBoundingClientRect())`);
    const drop = (type) => page.send('Input.dispatchDragEvent', { type, ...box, data: { items: [], files, dragOperationsMask: 1 } });
    for (const type of ['dragEnter', 'dragOver', 'drop']) await drop(type);
    await waitText('the paths of the dropped files', 'the pier.txt');
    if (process.platform === 'linux') {
      const copies = outside().filter((o) => o.what === 'copied').length;
      fs.writeFileSync(path.join(outsideDir, 'copied.part'), JSON.stringify(files));
      fs.renameSync(path.join(outsideDir, 'copied.part'), path.join(outsideDir, 'copied'));
      await waitFor('the files on the clipboard', () => outside().filter((o) => o.what === 'copied').length > copies);
      await page.eval(`window._openSessions.get(${JSON.stringify(id)}).terminal.focus()`);
      await paste();
      await page.waitFor('the paths of the copied files', `${screenOf(id)}.replace(/\\s/g, '').split('thepier.txt').length === 3`);
    }

    // In a plain terminal the picture becomes a file.
    await page.click(`${await headerOf(run.harbor)} .project-new-btn`, 'the + of the folder');
    await page.eval('[...document.querySelectorAll(".new-session-popover .popover-option")].find((b) => b.textContent.includes("Terminal")).id = "smoke-terminal"');
    await page.click('#smoke-terminal', 'Terminal');
    const plain = await page.waitFor('the plain terminal', `activeSessionId !== ${JSON.stringify(id)} && window._openSessions.get(activeSessionId)?.session.type === 'terminal' && activeSessionId`);
    await hasKeyboard(page, plain);
    await page.waitFor('its prompt', `${screenOf(plain)}.trim() !== ''`);
    await copyPicture();
    await paste();
    await note('Picture saved as a file');
    await waitText('its path', 'pasted-pictures', plain);
    await picture();
    const saved = fs.readdirSync(path.join(run.data, 'electron', 'pasted-pictures'));
    if (saved.length !== 1 || !/^picture-.*\.png$/.test(saved[0])) throw new Error(`the folder has: ${saved}`);
    await page.key('c', { code: 'KeyC', keyCode: 67, modifiers: 2 });
    await sleep(300); // with the interrupt the terminal throws away what is typed right after it
    await page.typeLine('exit 0');
    await page.waitFor('the shell to end', `!activePtyIds.has(${JSON.stringify(plain)})`);
  });

  await check('notifications, the switcher, changed files, prompts, dialogs and menus do not get in each other\'s way', () => checkTogether({
    page, run, SESSIONS, open, waitFor, sleep, headerOf, picture,
    outsideShown: () => JSON.stringify(outside().filter((entry) => entry.what === 'shown')),
    clickNotification: () => fs.writeFileSync(path.join(outsideDir, 'click'), ''),
  }));

  await check('one Escape closes one layer, and the menus and keys for a new session leave the right thing on screen', () => checkMeetings({
    page, run, SESSIONS, open, sleep, picture,
  }));

  await check('a new session starts with a saved prompt', async () => {
    await page.click(`${await headerOf(run.harbor)} .project-new-btn`, 'the + of the folder');
    await page.eval('[...document.querySelectorAll(".new-session-popover .popover-option")].find((b) => b.textContent.includes("saved prompt")).id = "smoke-prompt"');
    await page.click('#smoke-prompt', 'Claude with a saved prompt');
    await page.waitFor('the prompts', '!!document.querySelector(".sp-list .sp-row")');
    await page.send('Input.insertText', { text: 'tide' });
    await page.enter();
    const started = await waitFor('its program', () => programs(run).find((p) => p.args.at(-1) === 'low tide'));
    await says(page, started.sessionId, 'heard: low tide');
  });

  await check('a session starts from one field, behind the one on screen and on the empty page', () => checkStartBox({
    page, run, out, session: SESSIONS.main, open: () => open(SESSIONS.main), openSecond, closeWindow: (one) => app.closeWindow(one), sleep, sameFolder, picture,
  }));

  await check('files and commands are completed in the texts that go to Claude, and Enter on a list sends nothing', () => checkCompletePaths({
    page, run, out, sleep, picture, open: () => open(SESSIONS.main),
  }));

  await check('the menus open what otherwise only a key opens, and a session has one menu on both tabs', () => checkMenus({
    page, session: SESSIONS.main, open, picture,
  }));

  await check('a session is named without opening it, Escape leaves the messages, and changes without a project are one question away', () => checkEase({
    page, on: SESSIONS.main, other: SESSIONS.spaced, folder: run.spaced, open, picture,
  }));

  await check('a pull request a session opened is in its header, its card and its menu', () => smallGets.checkPulls({
    page, run, session: SESSIONS.special, open, opened: openedOutside, waitFor, picture,
  }));

  await check('the search box is limited to one project, and to none again', async () => smallGets.checkSearchIn({
    page, header: await headerOf(run.harbor), here: SESSIONS.ends, other: SESSIONS.dashed, picture,
  }));

  await check('all groups of the list and all folders of the tree fold and unfold at once', () => smallGets.checkFoldAll({
    page, session: SESSIONS.ends, picture,
  }));

  await check('the text size of messages and files changes under the pointer, in every window', () => smallGets.checkReadingSize({
    page, session: SESSIONS.read, file: path.join(run.lighthouse, 'lamp.js'), open, openSecond, closeWindow: (one) => app.closeWindow(one), picture,
  }));

  await check('skills are on the page of agent files, by their names', () => smallGets.checkSkills({ page, run, picture }));

  await check('a fork says what it was forked from, and leads there', () => smallGets.checkOrigin({ page, run, source: SESSIONS.main, picture }));

  await check('the voice reads the first reply, and its button keeps the keyboard', async () => {
    const { id } = SESSIONS.main;
    const button = '#status-bar-speech button';
    await open(SESSIONS.main);
    // This computer may have no voice: what the engine would get is written down.
    await page.eval(`window.said = []; speechSynthesis.speak = (u) => { said.push(u.text); setTimeout(() => u.onend(), 20); }; 0`);
    if (await page.eval(shown(button))) throw new Error('the status bar speaks of a voice that is off');
    await page.click('#view-menu-btn', 'View');
    await choose(page, 'Voice');
    await page.waitFor('the voice to say that it is on', `said.join() === 'Voice on.'`);
    await hasKeyboard(page, id).catch(() => page.click(`#terminals .terminal-container.visible`, 'the terminal'));
    await talk(page, id, 'work');
    await page.waitFor('the session to be busy', `sessionBusyState.get(${JSON.stringify(id)}) === true`);
    await talk(page, id, 'rest');
    await page.waitFor('the reply to be read', `said.at(-1) === 'heard: rest'`);
    await page.eval(`document.querySelector(${JSON.stringify(button)}).focus()`);
    await picture();
    // What the browser tells this window when another one has switched the voice.
    const elsewhere = (on) => page.eval(`localStorage.setItem('speechEnabled', '${on}'); dispatchEvent(new StorageEvent('storage', { key: 'speechEnabled' })); 0`);
    const text = `document.querySelector(${JSON.stringify(button)}).textContent`;
    await elsewhere(false);
    await page.waitFor('the button to show that the voice is off', `${text} === 'Voice off'`);
    await elsewhere(true);
    await page.waitFor('the button to show that the voice is on', `${text} === 'Voice on'`);
    await page.enter();
    await page.waitFor('the voice to be off, and the button to have the keyboard',
      `document.activeElement.matches(${JSON.stringify(button)}) && document.activeElement.getAttribute('aria-pressed') === 'false'`);
    await page.eval('delete speechSynthesis.speak');
  });

  await check('a session that ends by itself says so', async () => {
    const { pid } = await open(SESSIONS.ends);
    await page.typeLine('fail');
    await waitFor('the program to end', () => !isAlive(pid));
    await says(page, SESSIONS.ends.id, 'session exited (code 3)');
    await says(page, SESSIONS.ends.id, 'the harbor is closed');
    await page.waitFor('its row to be shown as ended', `!document.querySelector(${JSON.stringify(row(SESSIONS.ends))}).classList.contains('has-running-pty')`);
    const text = await page.eval(screenOf(SESSIONS.ends.id));
    // onProcessExited in public/app.js writes past the output that still waits to be drawn.
    if (text.indexOf('session exited') < text.indexOf('the harbor is closed')) throw new Error('the end is shown above the last output');
  }, { known: 'the end is shown above the last output', rare: true });

  await check('Dismiss takes the terminal of a session that ended by itself away, once it is off the screen', async () => {
    const { id } = SESSIONS.ends;
    const kept = `openSessions.has(${JSON.stringify(id)})`;
    await page.click(`${row(SESSIONS.special)} .session-summary`, 'another session');
    if (!await page.eval(kept)) throw new Error('it was gone before it was dismissed');
    await page.eval(`document.querySelector(${JSON.stringify(`${row(SESSIONS.ends)} .session-dismiss-btn`)}).click()`);
    await page.waitFor('its terminal to go', `!(${kept})`);
    await hasKeyboard(page, SESSIONS.special.id);
  });

  await check('a session that cannot start says why', async () => {
    await page.click(`${row(SESSIONS.gone)} .session-summary`, 'the row of the session');
    await page.waitFor('the reason on screen', `document.body.innerText.includes('no longer exists') || (activeSessionId === ${JSON.stringify(SESSIONS.gone.id)} && ${screenOf(SESSIONS.gone.id)}.includes('no longer exists'))`, 3000);
  });

  await check('a folder that was renamed is chosen, and what was kept for it goes along', () => smallGets.checkFolderMoved({
    page, run, session: SESSIONS.gone, outsideDir, sleep, picture,
  }));

  await check('a session behind another one is read and shown with all it has printed', async () => {
    const { id } = SESSIONS.read;
    await open(SESSIONS.read);
    await page.typeLine('run');
    await says(page, id, 'line 20 of the run');
    await page.click(`${row(SESSIONS.special)} .session-summary`, 'another session');
    await hasKeyboard(page, SESSIONS.special.id);
    // It waits for the slow timer, and who reads the screen gets it all the same.
    const [waited, left] = await page.eval(`new Promise((resolve) => {
      const waiting = () => terminalWriteBuffers.get(${JSON.stringify(id)})?.size || 0;
      const from = Date.now();
      const look = () => {
        const size = waiting();
        if (size < 200 && Date.now() - from < 5000) return setTimeout(look, 5);
        handoffScreenRead(${JSON.stringify(id)});
        resolve([size, waiting()]);
      };
      look();
    })`);
    if (waited < 200) throw new Error('its output is written as fast as that of the session in view');
    if (left) throw new Error(`${left} characters still waited after its screen was read`);
    await page.eval(`window.api.sendInput(${JSON.stringify(id)}, 'halt\\r')`);
    await says(page, id, 'the run ended after');
    await page.click(`${row(SESSIONS.read)} .session-summary`, 'the session that printed');
    await hasKeyboard(page, id);
    const text = await page.eval(screenOf(id));
    const count = Number(/the run ended after (\d+) lines/.exec(text)[1]);
    const got = [...text.matchAll(/line (\d+) of the run/g)].map((found) => Number(found[1]));
    if (got.length !== count || got.some((n, i) => n !== i + 1)) throw new Error(`${got.length} lines of ${count}, or not in order`);
    await picture();
  });

  await check('sessions that print while the grid opens and closes still follow their output', async () => {
    // Not SESSIONS.words: the check of pictures and files leaves text in its input box.
    const ids = [SESSIONS.read.id, SESSIONS.special.id, SESSIONS.dashed.id, SESSIONS.spaced.id];
    const type = (text) => page.eval(`${JSON.stringify(ids)}.forEach((id) => window.api.sendInput(id, ${JSON.stringify(text + '\r')}))`);
    await type('run');
    await sleep(500);
    await page.eval('toggleGridView()');
    await sleep(1000);
    await picture();
    await checkGridPlace({ page, waitFor });
    await page.eval('toggleGridView()');
    await sleep(500);
    await type('halt');
    for (const id of ids) await page.waitFor(`the end of the run in ${id.slice(0, 4)}`, `${screenOf(id)}.trimEnd().endsWith(' lines')`);
    const left = await page.eval(`${JSON.stringify(ids)}.map((id) => window._openSessions.get(id).terminal.buffer.active).filter((b) => b.viewportY < b.baseY).length`);
    if (left) throw new Error(`${left} of ${ids.length} stand somewhere above their last line`);
  });

  await check('a status line that is drawn anew changes its own lines on the screen, not all of them', async () => {
    const { id } = SESSIONS.read;
    await page.eval(`showSession(${JSON.stringify(id)})`);
    await sleep(500);
    // Written into the page, as text of a program is: what counts is which rows xterm draws for it.
    const { rows, touched, wrong } = await page.eval(`(async () => {
      const { terminal, element } = window._openSessions.get(${JSON.stringify(id)});
      const write = (text) => new Promise((done) => terminal.write(text, () => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 20)))));
      const status = (n) => '\\x1b[2A\\r\\x1b[Jworking ' + n + '\\r\\n---\\r\\n> ';
      await write(Array.from({ length: terminal.rows + 5 }, (_, i) => 'pier ' + i + '\\r\\n').join('') + 'working\\r\\n---\\r\\n> ');
      const lines = [...element.querySelectorAll('.xterm-rows > div')];
      const touched = new Set();
      const drawing = new MutationObserver((list) => { for (const { target } of list) touched.add(lines.indexOf(target)); });
      for (const line of lines) drawing.observe(line, { childList: true });
      for (let n = 0; n < 5; n++) await write('\\x1b[?2026h' + status(n) + '\\x1b[?2026l');
      await write('\\x1b[?2026h\\x1b[2A\\r\\x1b[Jworking in');
      await write(' two\\r\\n---\\r\\n> \\x1b[?2026l');
      drawing.disconnect();
      const { active } = terminal.buffer;
      const plain = (text) => text.replaceAll('\u00a0', ' ').trimEnd();
      const wrong = lines.findIndex((line, y) => plain(line.textContent) !== plain(active.getLine(active.viewportY + y).translateToString(true)));
      return { rows: lines.length, touched: [...touched], wrong };
    })()`);
    if (!rows) return; // a graphics card draws it: there are no rows to look at
    if (wrong >= 0) throw new Error(`line ${wrong} is not what was printed`);
    if (!touched.length || touched.length > 4) throw new Error(`${touched.length} of ${rows} lines were drawn for a status line of three`);
  });

  await check('a terminal nobody sees is not drawn, and what is shown is what was printed', async () => {
    const [shownId, behindId] = [SESSIONS.read.id, SESSIONS.special.id];
    const entry = (id) => `window._openSessions.get(${JSON.stringify(id)})`;
    // With a graphics card there are no rows to look at.
    const drawn = (id) => `(() => { const e = ${entry(id)}; return webglPool.has(e) ? null : [...e.element.querySelectorAll('.xterm-rows > *')].map((el) => el.textContent.replaceAll('\u00a0', ' ').trimEnd()).join('\\n'); })()`;
    const there = (id) => `(() => { const { buffer: { active: b }, rows } = ${entry(id)}.terminal; return Array.from({ length: rows }, (_, y) => b.getLine(b.viewportY + y)?.translateToString(true).trimEnd() ?? '').join('\\n'); })()`;
    const isRight = (id) => `(() => { const seen = ${drawn(id)}; return seen === null || seen === ${there(id)}; })()`;
    const type = (id, text) => page.eval(`window.api.sendInput(${JSON.stringify(id)}, ${JSON.stringify(text + '\r')})`);
    const ended = (id) => page.waitFor('the end of the run', `${screenOf(id)}.trimEnd().endsWith(' lines')`);
    await page.eval(`showSession(${JSON.stringify(shownId)})`);
    await sleep(500);
    await page.eval(`(() => {
      window.smokeDrawn = 0;
      window.smokeRows = new MutationObserver((list) => { smokeDrawn += list.length; });
      const rows = ${entry(behindId)}.element.querySelector('.xterm-rows');
      if (rows) smokeRows.observe(rows, { childList: true, subtree: true });
    })()`);
    await type(behindId, 'run');
    await sleep(800);
    await type(behindId, 'halt');
    await ended(behindId);
    await sleep(300);
    const times = await page.eval('smokeRows.disconnect(), smokeDrawn');
    if (times) throw new Error(`the rows of the terminal behind were changed ${times} times`);
    // Its WebGL context goes to another one, and it gets another size: still nothing to draw.
    // Only what is new counts: without a graphics card the rows are still there from when it was seen.
    const { cells, size } = await page.eval(`(async () => {
      const e = ${entry(behindId)}, { cols, rows } = e.terminal;
      let cells = 0;
      const drawing = new MutationObserver((list) => { for (const { addedNodes, target } of list) if (target.closest('.xterm-rows')) cells += [...addedNodes].filter((el) => el.nodeName === 'SPAN').length; });
      drawing.observe(e.element, { childList: true, subtree: true });
      webglPool.remove(e);
      // Without WebGL (Linux without a screen) the rows of when it was seen are still there.
      for (const line of e.element.querySelectorAll('.xterm-rows > div')) line.replaceChildren();
      e.terminal.resize(cols - 7, rows - 2);
      await new Promise((done) => setTimeout(done, 400));
      drawing.disconnect();
      e.terminal.resize(cols, rows);
      webglPool.add(e);
      return { cells, size: cols + 'x' + rows };
    })()`);
    if (cells) throw new Error(`the terminal behind was drawn at another size: ${cells} parts of rows, at ${size}`);
    await page.eval(`showSession(${JSON.stringify(behindId)})`);
    await page.waitFor('its last screen to be drawn', isRight(behindId));
    await page.eval('toggleGridView()');
    for (const id of [shownId, behindId]) await type(id, 'run');
    await sleep(800);
    for (const id of [shownId, behindId]) await type(id, 'halt');
    for (const id of [shownId, behindId]) {
      await ended(id);
      // One that is out of view is drawn once it is seen.
      await page.eval(`gridCards.get(${JSON.stringify(id)}).scrollIntoView({ block: 'nearest', behavior: 'instant' })`);
      await page.waitFor('the last lines on its card', isRight(id), 8000).catch(async (err) => { throw new Error(`${err.message}, ${await page.eval(`JSON.stringify([GridCards.isOut(${JSON.stringify(id)}), isCardSeen(gridCards.get(${JSON.stringify(id)}))])`)}`); });
    }
    await picture();
    await page.eval('toggleGridView()');
  });

  await check('what has scrolled out of view is kept packed, and reads as before', async () => {
    const { id } = SESSIONS.read; // it has printed in the check before
    await page.eval(`showSession(${JSON.stringify(id)})`);
    const terminal = `window._openSessions.get(${JSON.stringify(id)}).terminal`;
    await page.waitFor('its lines to be packed', `(({ lines, packed }) => lines > 100 && lines - packed < ScrollbackPack.MIN_LINES)(ScrollbackPack.count(${terminal}))`);
    const before = await page.eval(screenOf(id));
    await sleep(500); // for a few frames a session that is shown is held at its last line
    await page.eval(`${terminal}.scrollToTop()`);
    await sleep(300); // drawn
    if (await page.eval(`${terminal}.buffer.active.viewportY`) !== 0) throw new Error('it does not stay at its first line');
    await picture();
    await page.eval(`${terminal}.scrollToBottom()`);
    if (await page.eval(screenOf(id)) !== before) throw new Error('another text than before it was scrolled');
    // Rows that are the same are not looked into when the list is drawn anew (morph-same.js).
    const asked = await page.eval(`(() => {
      const list = () => Object.assign(document.createElement('div'), { innerHTML: '<div class="session-item"><b title="x">same</b></div>' });
      const seen = [];
      morphdom(list(), list(), { childrenOnly: true, onBeforeElUpdated: (el) => { seen.push(el.localName); return true; } });
      return seen.join();
    })()`);
    if (asked !== 'div') throw new Error(`the list looks into rows that are the same: ${asked}`);
  });

  await check('output that runs while a session moves arrives once and in order', async () => {
    const { id } = SESSIONS.main;
    const first = page;
    const { pid } = await open(SESSIONS.main);
    await newWindow(page);
    second = (await app.windows(2)).find((p) => p !== first);
    await second.waitFor('the list in the second window', `window._getMyWindowId() != null && (${shown(row(SESSIONS.main))})`, 15000);
    await page.eval(`showSession(${JSON.stringify(id)})`);
    await talk(page, id, 'work');
    await page.waitFor('it to be shown as working', `sessionBusyState.get(${JSON.stringify(id)}) === true`);
    await page.typeLine('run');
    await says(page, id, 'line 100 of the run');
    const target = await second.eval('window._getMyWindowId()');
    await page.eval(`moveSessionTo(${JSON.stringify(id)}, ${target})`);
    await second.waitFor('it to be shown as working there', `sessionBusyState.get(${JSON.stringify(id)}) === true`);
    const last = (text) => Math.max(0, ...[...text.matchAll(/^line (\d+) of the run$/gm)].map((m) => Number(m[1])));
    const seen = last(await second.eval(screenOf(id)));
    await waitFor('more output in the second window', async () => last(await second.eval(screenOf(id))) > seen + 100);
    await hasKeyboard(second, id);
    await second.typeLine('halt');
    await says(second, id, 'the run ended after');
    const text = await second.eval(screenOf(id));
    const count = Number(/the run ended after (\d+) lines/.exec(text)[1]);
    const got = [...text.matchAll(/line (\d+) of the run/g)].map((m) => Number(m[1]));
    const wrong = got.findIndex((n, i) => n !== i + 1);
    if (wrong >= 0) throw new Error(`line ${wrong + 1} is ${got[wrong]}`);
    if (got.length !== count) throw new Error(`${got.length} lines of ${count}`);
    if (!isAlive(pid) || startsOf(id) !== 1) throw new Error('the program was started again');
    await second.typeLine('rest');
    await picture(second);
  });

  await check('a session set aside is counted in no window until it asks something new', () => checkSetAside({
    page, second, open, picture, asks: SESSIONS.dashed, there: SESSIONS.main,
  }));

  await check('from another program a key and an icon lead to the session that waits, and back', () => checkFromAnywhere({
    page, second, open, picture, outside, dir: outsideDir, asks: SESSIONS.dashed, there: SESSIONS.main,
  }));

  await check('a message to all sessions waits for the ones that ask or have a draft', () => checkMessageAll({
    page, second, picture, idle: SESSIONS.spaced, asks: SESSIONS.special, drafts: SESSIONS.dashed, there: SESSIONS.main,
  }));

  await check('the list goes by state, by nothing and by hand, and the closed sidebar shows the open sessions', () => checkListViews({
    page, second, open, picture, asks: SESSIONS.dashed, quiet: SESSIONS.spaced,
  }));

  await check('the open questions of two windows are answered from one list, and only what was read', () => checkAnswers({
    page, second, open, picture, mine: [SESSIONS.spaced, SESSIONS.dashed], theirs: SESSIONS.main,
  }));

  await check('back after a while, one line says what happened, and its panel what each session did', () => checkWhileAway({
    run, page, second, open, picture, here: SESSIONS.spaced, done: SESSIONS.special, asks: SESSIONS.main,
    changedFile: path.join(run.special, 'gate.js'),
  }));

  await check('an agent that goes on after the turn counts as work, and the card names it', () => checkAgents({
    run, page, second, picture, session: SESSIONS.main,
  }));

  await check('a session that stopped at a limit goes on by itself, and one with text at its prompt does not', () => checkPlanUse({
    page, open, picture, goes: SESSIONS.spaced, typing: SESSIONS.dashed,
  }));

  await check('the name of a session keeps room in its row beside every tag and at every width', async () => {
    await open(SESSIONS.dashed);
    await checkNameRoom(page, SESSIONS.spaced);
  });

  await check('a notice in both windows says that the limit is over, and the sessions go on one after the other', () => checkAfterLimit({
    page, second, open, picture, stopped: [SESSIONS.spaced, SESSIONS.dashed],
  }));

  await check('the tasks a session keeps for itself are counted in the header, the card and the grid, and their panel follows', async () => {
    await open(SESSIONS.special);
    await checkTasks({ run, page, second, out, session: SESSIONS.special });
  });

  await check('work that went on in new sessions is one row, with its parts in the card, the search and the history', async () => {
    await checkOneThread({ run, page, second, picture, project: { path: run.harbor } });
    await page.click(`${row(SESSIONS.main)} .session-summary`, 'an open session');
    await hasKeyboard(page, SESSIONS.main.id);
  });

  await check('folders get a group in every window, one that asks is seen on it, and it is dissolved and brought back', () => checkFolderGroups({
    page, second, open, picture, headerOf, folders: [run.spaced, run.dashed], asks: SESSIONS.dashed, quiet: SESSIONS.spaced,
  }));

  await check('a pinned session and a folder have a color in every window, and the card says where a session works and its memory', () => checkPinColors({
    run, out, page, second, open, picture, headerOf, session: SESSIONS.spaced, folder: run.spaced,
  }));

  await check('next messages go one after the other, each after a turn, and stop at a usage limit', () => checkNextMessages({
    page, second, open, picture, session: SESSIONS.dashed,
  }));

  await check('settings go into a file, come from one with other paths and only as far as they are ticked, and Undo takes them back', async () => {
    await checkSettingsCarry({ page, second, folders: [run.spaced, run.dashed], outsideDir, picture });
    await page.click(`${row(SESSIONS.main)} .session-summary`, 'an open session');
    await hasKeyboard(page, SESSIONS.main.id);
  });

  await check('a page that crashes comes back with its sessions', async () => {
    const mine = [SESSIONS.special, SESSIONS.spaced, SESSIONS.dashed];
    await page.click(`${row(SESSIONS.special)} .session-summary`, 'an open session');
    await talk(page, SESSIONS.special.id, 'before the crash');
    const before = await Promise.all(mine.map((s) => programOf(run, s.id)));
    await page.eval('window.smokeOldPage = true');
    page = await app.crash(page);
    await page.waitFor('a new page', '!window.smokeOldPage && document.readyState === "complete"', 15000);
    await says(page, SESSIONS.special.id, 'heard: before the crash', 15000);
    for (const session of mine) await says(page, session.id, 'stand-in ready');
    await talk(page, SESSIONS.special.id, 'after the crash');
    mine.forEach((session, i) => {
      if (!isAlive(before[i].pid) || startsOf(session.id) !== 1) throw new Error(`"${session.title}" was started again`);
    });
  });

  await check('everything can be opened and left with the keyboard alone', async () => {
    const { id } = SESSIONS.special;
    const clicks = page.clicks;
    const switcher = async () => {
      await page.key('P', { code: 'KeyP', keyCode: 80, modifiers: 10 });
      await page.waitFor('the quick switcher', shown('.quick-switch'));
    };
    const goTo = async (session, words) => {
      await switcher();
      await page.typeLine(words);
      await hasKeyboard(page, session.id, 'after the quick switcher');
    };
    // A terminal keeps the Tab key. Its search bar is the way out of it. A
    // repaint of the list takes the keyboard back from the buttons of the
    // sidebar (renderProjects in sidebar.js), so it can take a second try.
    const reach = async (selector, what) => {
      await waitFor(`the Tab key to reach ${what}`, async () => {
        await page.key('f', { code: 'KeyF', keyCode: 70, modifiers: 2 });
        await page.waitFor('the search bar', 'document.activeElement.classList.contains("terminal-search-input")');
        return page.tabTo(selector, what);
      });
      await page.enter();
    };
    /** Opens one thing, and leaves it with Escape or as told. */
    const visit = async (button, what, view, leave = () => page.escape()) => {
      await reach(button, what);
      await page.waitFor(`${what} to open`, shown(view));
      await leave();
      await page.waitFor(`${what} to close`, `!(${shown(view)})`);
      await hasKeyboard(page, id, `after ${what}`);
    };

    await goTo(SESSIONS.spaced, 'count the spaces');
    await goTo(SESSIONS.special, 'weigh the parts');
    await switcher();
    await page.escape();
    await hasKeyboard(page, id, 'after Escape in the quick switcher');
    await reach('#header-more-btn', 'More in the header');
    await page.waitFor('its menu to have the keyboard', '!!document.activeElement.closest(".ctx-menu")');
    for (let i = 0; i < 12 && !await page.eval('document.activeElement.textContent.trim().startsWith("Git history")'); i++) await page.key('ArrowDown', { keyCode: 40 });
    await page.enter();
    await page.waitFor('it to open', shown('.gg-panel'));
    await page.escape();
    await page.waitFor('it to close', `!(${shown('.gg-panel')})`);
    await hasKeyboard(page, id, 'after the Git history');
    await visit('#session-files-btn', 'the changed files', '.sf-view');
    // From the row, by its menu.
    await page.eval(`document.querySelector(${JSON.stringify(row(SESSIONS.words))}).focus()`);
    await page.key('F10', { keyCode: 121, modifiers: 8 });
    await page.waitFor('the menu of the row to have the keyboard', '!!document.activeElement.closest(".ctx-menu")');
    while (!await page.eval('document.activeElement.matches(".ctx-item") && document.activeElement.textContent.startsWith("Message history")')) await page.key('ArrowDown', { keyCode: 40 });
    await page.enter();
    await page.waitFor('the message history to open', shown('#jsonl-viewer'));
    await goTo(SESSIONS.special, 'weigh the parts');
    await page.waitFor('the message history to close', `!(${shown('#jsonl-viewer')})`);
    await hasKeyboard(page, id, 'after the message history');
    await visit('#process-view-btn', 'the process view', '.process-view');
    await visit('#global-settings-btn', 'Settings', '#settings-viewer #sv-perm-mode', async () => {
      await page.tabTo('#settings-close', 'Close');
      await page.enter();
    });
    await page.enter(); // ends the line, with whatever Tab came too late for the button it was meant for
    await talk(page, id, 'typed at the end');
    if (page.clicks !== clicks) throw new Error('the mouse was used');
  });

  const inSwitcher = async (words) => {
    await page.key('P', { code: 'KeyP', keyCode: 80, modifiers: 10 });
    await page.waitFor('the quick switcher', shown('.quick-switch'));
    await page.typeLine(words);
  };
  const settled = () => sleep(600); // a view on screen for less was only passed through (view-history.js)

  await check('the quick switcher has all its rows a moment after the first ones, the arrows reach the last one at once, and typing goes back to the top', async () => {
    const rows = 'document.querySelectorAll(".quick-switch-row").length';
    const chosen = (side) => `(() => {
      const list = document.querySelector('.quick-switch-list').getBoundingClientRect(), row = document.querySelector('.quick-switch-row.selected');
      const box = row?.getBoundingClientRect();
      return !!row && !row.${side} && box.height > 20 && box.top >= list.top && box.bottom <= list.bottom + 1;
    })()`;
    await page.key('P', { code: 'KeyP', keyCode: 80, modifiers: 10 });
    await page.waitFor('the quick switcher', shown('.quick-switch'));
    // In one go: by the time a second question is asked the rest can be there.
    const first = await page.eval(`(() => { const input = document.querySelector('.quick-switch-input'); input.value = 'e'; input.dispatchEvent(new Event('input')); return ${rows}; })()`);
    if (first !== 16) throw new Error(`${first} rows were drawn at once`);
    await page.waitFor('the rest', `${rows} > 16`);
    await page.send('Input.insertText', { text: 'n' });
    await page.key('Backspace', { code: 'Backspace', keyCode: 8 });
    await page.key('ArrowUp', { keyCode: 38 });
    await page.waitFor('the last row in view', chosen('nextElementSibling'));
    await page.key('Backspace', { code: 'Backspace', keyCode: 8 });
    await page.send('Input.insertText', { text: 'a' });
    await page.waitFor('the first row in view', chosen('previousElementSibling'));
    await page.escape();
    await page.waitFor('it to close', '!document.querySelector(".quick-switch")');
  });

  await check('the quick switcher starts a session in a folder, and stops it', async () => {
    const before = await page.eval('activeSessionId');
    await inSwitcher('new session lighthouse');
    const id = await page.waitFor('the new session', `activeSessionId !== ${JSON.stringify(before)} && activeSessionId`);
    const program = await programOf(run, id);
    if (!program.args.includes('--session-id')) throw new Error(`not a new one: ${program.args.join(' ')}`);
    await hasKeyboard(page, id);
    await inSwitcher('stop this session');
    await page.waitFor('the question before a stop', shown('.app-dialog'));
    await picture();
    await sleep(700); // a key sooner than this is taken for a slip (dialogs.js)
    await page.sayYes();
    await waitFor('the program to end', () => !isAlive(program.pid));
  });

  await check('Help opens with F1 but not in a terminal, finds a key, and shows a place', async () => {
    const f1 = () => page.key('F1', { keyCode: 112 });
    const isOpen = '!!document.querySelector(".gg-panel .help")';
    const { dashed } = SESSIONS;
    await open(dashed);
    await page.waitFor('the dot at the button', 'document.querySelector("#help-btn").matches(".has-news")');
    await f1();
    if (await page.eval(isOpen)) throw new Error('F1 in a terminal opened Help');
    await page.enter(); // the program got the key as text: a later check types into this line
    await page.click('#help-btn', 'the Help button');
    await page.waitFor('the search box to have the keyboard', 'document.activeElement.matches(".help-search")');
    if (await page.eval('document.querySelector("#help-btn").matches(".has-news")')) throw new Error('the dot stayed');
    const needs = await page.eval('[...document.querySelectorAll(".help-needs")].map((el) => el.textContent).filter((text) => /session/.test(text)).length');
    if (needs) throw new Error('a session is open, and Help asks for one');
    await picture();
    await page.send('Input.insertText', { text: 'quick switcher' });
    await page.waitFor('the key', `[...document.querySelectorAll('.help-key-row')].some((el) => el.offsetParent && el.textContent.includes('Ctrl+Shift+P'))`);
    if (await page.eval(`[...document.querySelectorAll('.help-row')].some((el) => el.offsetParent && el.textContent.includes('Reload the window'))`)) throw new Error('the search left out nothing');
    // A word that stands in none of the texts, for something that is not new.
    await page.eval(`document.querySelector('.help-search').select(); 1`);
    await page.send('Input.insertText', { text: 'cron' });
    await page.waitFor('the scheduled tasks for "cron"', `(() => { const rows = [...document.querySelectorAll('.help-row')].filter((el) => el.offsetParent); return rows.length === 1 && rows[0].textContent.includes('at set times'); })()`);
    const jumps = await page.eval(`[...document.querySelectorAll('.help-jump')].filter((el) => el.offsetParent).map((el) => el.textContent).join()`);
    if (jumps !== 'What else there is') throw new Error(`buttons to parts with nothing in them: ${jumps}`);
    await page.escape();
    await page.waitFor('the search to be empty', `document.querySelector('.help-search')?.value === ''`);
    await page.escape();
    await hasKeyboard(page, dashed.id, 'after Help');

    /** "Show me" of the entry with this text. */
    const showMe = async (text) => {
      if (!await page.eval(isOpen)) await page.click('#help-btn', 'the Help button');
      await page.waitFor('Help', isOpen);
      await page.eval(`[...document.querySelectorAll('.help-show')].find((el) => el.getAttribute('aria-label').includes(${JSON.stringify(text)})).focus()`);
      await page.enter();
    };
    await showMe('changed or read');
    await page.waitFor('the changed files', `!!document.querySelector('.sf-view') && !(${isOpen})`);
    await page.escape();
    await hasKeyboard(page, dashed.id, 'after the changed files');
    await showMe('Look through the folder');
    await page.waitFor('the folder with the keyboard', `!(${isOpen}) && !!document.activeElement.closest('#file-panel')`);
    await page.escape();
    await hasKeyboard(page, dashed.id, 'after the folder');
    await page.click('.fp-files-btn', 'Files, to close the panel');
    await showMe('Quit without losing work');
    await page.waitFor('the setting', 'document.activeElement.id === "sv-ask-quit"');
    await f1();
    await page.waitFor('Help over the settings', isOpen);
    await f1();
    await page.waitFor('it to close', `!(${isOpen})`);
    await page.click('#settings-close', 'Close');
    await hasKeyboard(page, dashed.id, 'after the settings');
    // Over the recent files: two that both held the keyboard would never let go of it.
    await page.key('L', { code: 'KeyL', keyCode: 76, modifiers: 10 });
    await page.waitFor('the recent files', 'document.activeElement.getAttribute("aria-controls") === "recent-files-list"');
    await f1();
    await page.waitFor('Help in their place', `(${isOpen}) && !document.querySelector('#recent-files-list') && !!document.activeElement.closest('.help')`);
    await page.escape();
    await hasKeyboard(page, dashed.id, 'after Help over the recent files');
    await showMe('Read a conversation');
    await page.waitFor('the message history', shown('#jsonl-viewer'));
    await tab('sessions');
  });

  await check('back and forward go through sessions and pages', async () => {
    const { id } = SESSIONS.special;
    const alt = (key, keyCode) => page.key(key, { keyCode, modifiers: 1 });
    await page.click(`${row(SESSIONS.special)} .session-summary`, 'an open session');
    await hasKeyboard(page, id);
    await settled();
    await inSwitcher('open stats');
    await page.waitFor('Stats', shown('#stats-viewer'));
    await settled();
    await inSwitcher('open settings');
    await page.waitFor('Settings', shown('#settings-viewer #sv-perm-mode'));
    await settled();
    await page.eval('document.activeElement.blur()');
    await alt('ArrowLeft', 37);
    await page.waitFor('Stats again', `(${shown('#stats-viewer')}) && !(${shown('#settings-viewer')})`);
    await alt('ArrowLeft', 37);
    await hasKeyboard(page, id, 'after going back');
    // What the side button of the mouse does once main has passed it on.
    await page.eval('goInViewHistory(1)');
    await page.waitFor('Stats after going forward', shown('#stats-viewer'));
    await page.eval('goInViewHistory(-1)');
    await hasKeyboard(page, id, 'after the side button');
  });

  await check('menus and dialogs keep the keyboard, and give it back', async () => {
    const { id } = SESSIONS.special;
    const focused = (what, selector) => page.waitFor(what, `document.activeElement.matches(${JSON.stringify(selector)})`);
    const down = () => page.key('ArrowDown', { keyCode: 40 });
    await hasKeyboard(page, id);
    const plus = `${await headerOf(run.lighthouse)} .project-new-btn`;
    // The next repaint of the list gives the keyboard to the terminal, so the button gets it right before the key.
    // Its buttons show for the keyboard, which is there once a key has been pressed in the list.
    await page.eval(`document.querySelector(${JSON.stringify(plus)}).parentElement.focus()`);
    await down();
    await page.key('ArrowUp', { keyCode: 38 }); // in this order: the folder can be the first of the list
    if (!await page.tabTo(plus, 'the + of the header')) throw new Error('a terminal took the keyboard from the header');
    await page.enter();
    await focused('the first item of the menu', '.new-session-popover .popover-option:first-child');
    await down();
    await page.enter();
    await focused('Start in the dialog', '.new-session-dialog .new-session-start-btn');
    await picture();
    await page.key('Tab', { keyCode: 9 });
    await focused('Tab to stay in the dialog', '.new-session-dialog *');
    await page.key('}', { code: 'BracketRight', keyCode: 221, modifiers: 10 }); // the next session
    await focused('the shortcut to leave the dialog alone', '.new-session-dialog *');
    await page.escape();
    await page.waitFor('the dialog to close', '!document.querySelector(".new-session-overlay")');
    await hasKeyboard(page, id, 'after the dialog');

    await page.eval(`showContextMenu([{ label: 'One', submenu: [{ label: 'Two', onClick: () => { window.smokeChose = true; } }] }])`);
    await down();
    await page.key('ArrowRight', { keyCode: 39 });
    await focused('the submenu', '.ctx-submenu .ctx-item');
    await page.enter();
    await page.waitFor('the item to be chosen', 'window.smokeChose && !document.querySelector(".ctx-menu")');
    await hasKeyboard(page, id, 'after the menu');

    // The switcher opens over the history and over a menu, and its keys are its own.
    const switcher = () => page.key('P', { code: 'KeyP', keyCode: 80, modifiers: 10 });
    await openGitHistory(page);
    await focused('the history', '.gg-panel *');
    await switcher();
    await focused('the switcher over the history', '.quick-switch-input');
    await page.escape();
    await focused('the history again', '.gg-panel *');
    await page.escape();
    await hasKeyboard(page, id, 'after the history');
    await page.eval(`showContextMenu([{ label: 'One', onClick: () => {} }])`);
    await switcher();
    await focused('the switcher in place of the menu', '.quick-switch-input');
    await page.send('Input.insertText', { text: SESSIONS.special.title });
    await page.enter();
    await page.waitFor('both to be gone', '!document.querySelector(".quick-switch, .ctx-menu")');
    await hasKeyboard(page, id, 'after the switcher');

    // Held, the Escape that closes the search would interrupt the session.
    await page.key('f', { code: 'KeyF', keyCode: 70, modifiers: 2 });
    await focused('the search bar', '.terminal-search-input');
    await watchSent(page);
    const escape = { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 };
    for (const autoRepeat of [false, true, true]) await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', autoRepeat, ...escape });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', ...escape });
    await hasKeyboard(page, id, 'after the search');
    const sent = await page.eval('window.smokeSent');
    if (sent.length) throw new Error(`the session got ${JSON.stringify(sent)}`);
  });

  await check('a full-screen program that has printed a lot keeps the mouse and the paste marks over a reload', async () => {
    const { id } = SESSIONS.dashed;
    const modesNow = () => page.eval(`(() => {
      const { modes, buffer, _core } = window._openSessions.get(${JSON.stringify(id)}).terminal;
      return [buffer.active.type, modes.mouseTrackingMode, _core.coreMouseService.activeEncoding, modes.bracketedPasteMode].join();
    })()`);
    await page.click(`${row(SESSIONS.dashed)} .session-summary`, 'an open session');
    await hasKeyboard(page, id);
    await page.typeLine('full');
    await says(page, id, 'full screen');
    // The console of an older Windows keeps the switch to the other screen to itself: then it is the normal one, before and after.
    const before = await modesNow();
    if (!before.endsWith(',drag,SGR,true')) throw new Error(`the terminal was ${before} before the reload`);
    await page.eval('window.smokeOldPage = true');
    await page.send('Page.reload');
    await page.waitFor('the new page', `!window.smokeOldPage && (${shown(row(SESSIONS.dashed))})`, 15000);
    await says(page, id, 'full screen', 15000);
    const after = await modesNow();
    if (after !== before) throw new Error(`the terminal was ${before} and is now ${after}`);
    if (process.platform !== 'win32' && !after.startsWith('alternate')) throw new Error(`the terminal is now ${after}`);
  });

  await check('Tab stays in whatever lies over a session, and a held Escape ends there', async () => {
    await page.click(`${row(SESSIONS.special)} .session-summary`, 'the session');
    await checkLayers({
      page, hasKeyboard, folder: run.harbor, id: SESSIONS.special.id, session: `${row(SESSIONS.special)} .session-summary`, history: SESSIONS.words.id,
    });
  });

  await check('the keyboard goes through the sessions list, and stays in it when the list is drawn again', () => checkListKeys({
    page, hasKeyboard, id: SESSIONS.special.id, row: row(SESSIONS.special), picture,
  }));

  await check('a terminal follows its program over /clear and /resume, without a hook', async () => {
    const { id } = SESSIONS.read;
    const inView = (session) => `(${shown(row(session) + '.active')}) && document.getElementById('terminal-header-id').textContent === ${JSON.stringify(session.id)}`;
    // Out of the data of the list: what does not run may be behind "show all".
    const title = (session) => `((s) => s?.name || s?.summary)(cachedAllProjects.flatMap((p) => p.sessions).find((s) => s.sessionId === ${JSON.stringify(session.id)}))`;
    await open(SESSIONS.read);
    await page.eval(`window.api.toggleStar(${JSON.stringify(id)}).then(() => window.api.setSessionColor(${JSON.stringify(id)}, 'purple'))`);
    await page.waitFor('its color', `sessionMap.get(${JSON.stringify(id)})?.color === 'purple'`);
    await page.typeLine('/clear');
    await page.waitFor('the terminal to have the new id', `activeSessionId !== ${JSON.stringify(id)} && !openSessions.has(${JSON.stringify(id)})`);
    const next = { id: await page.eval('activeSessionId') };
    await page.waitFor('its row', `(${inView(next)}) && (${title(next)}) === ${JSON.stringify(SESSIONS.read.title + ' 2')}`);
    await page.waitFor('its pin with the color', `PinColors.ofSession(sessionMap.get(${JSON.stringify(next.id)})) === 'purple' && !!document.querySelector('#terminal-header > .pin-color')`);
    await page.waitFor('the cleared one in the list', `(${title(SESSIONS.read)}) === ${JSON.stringify(SESSIONS.read.title)}`);
    await picture();
    await talk(page, next.id, 'high tide');
    await page.typeLine('/resume');
    await page.waitFor('the first one to have the terminal', `(${inView(SESSIONS.read)}) && !openSessions.has(${JSON.stringify(next.id)})`);
    await page.waitFor('both with their names', `(${title(SESSIONS.read)}) === ${JSON.stringify(SESSIONS.read.title)} && (${title(next)}) === ${JSON.stringify(SESSIONS.read.title + ' 2')}`);
    await talk(page, id, 'low tide');
    await page.eval(`window.api.stopSession(${JSON.stringify(id)}, { wait: true })`);
  });

  /** Closes every window, the last one ends the app. The sessions that came through the crash have to end too. */
  const quit = async () => {
    await sleep(700); // the record of the open sessions is written 0.5 s after a change
    const pids = running(run).map((p) => p.pid);
    for (const window of [...app.pages].reverse()) await app.closeWindow(window);
    await waitFor('the process of the app to end', () => app.exit, 15000);
    if (app.exit.code !== 0) throw new Error(`the app ended with code ${app.exit.code}, signal ${app.exit.signal}`);
    await waitFor('every program to end', () => !pids.some(isAlive), 3000);
  };

  const scheduleRuns = () => check('a schedule runs when it is due and shows its session', async () => {
    if (!due) throw new Error('no schedule was made');
    const started = () => programs(run).find((p) => p.args.includes('walk the pier'));
    const until = (time) => Math.max(0, time - Date.now()) + 8000;
    let late = false;
    const program = await waitFor('its program', started, until(due)).catch(() => {
      late = true; // or never: only the next minute tells
      return waitFor('its program, also a minute later', started, until(due + 60000));
    });
    if (!sameFolder(program.cwd, run.harbor)) throw new Error(`it was started in ${program.cwd}`);
    const item = scheduled = `.session-item[data-session-id="${program.sessionId}"]`;
    // Its title comes from the transcript: the row is the one that stays, not the first one of the window that started it.
    await page.waitFor('its row', `(${shown(item)}) && document.querySelector(${JSON.stringify(item + ' .session-summary')}).textContent === 'walk the pier'`);
    if (await page.eval('activeSessionId') === program.sessionId) throw new Error('it took the place of the session on screen');
    await page.click(`${item} .session-summary`, 'its row');
    await says(page, program.sessionId, 'heard: walk the pier');
    if (programs(run).filter((p) => p.args.includes('walk the pier')).length !== 1) throw new Error('it was started more than once');
    if (late) throw new Error('it ran a minute late');
  });

  const scheduleClock = () => check('a scheduled session keeps its clock when the page is loaded again', async () => {
    if (!scheduled) throw new Error('no schedule ran');
    const clock = `!!document.querySelector(${JSON.stringify(`${scheduled} .session-schedule-chip`)})`;
    await page.eval('window.smokeOldPage = true');
    await page.send('Page.reload');
    await page.waitFor('the new page', `!window.smokeOldPage && (${shown(scheduled)})`, 15000);
    await page.waitFor('the clock in its row', clock, 1000);
  });

  const schedulePage = () => check('the page of the schedules says what became of the run, while it goes on', async () => {
    if (!scheduled) throw new Error('no schedule ran');
    await checkScheduleRuns({ page, header: await headerOf(run.harbor), sessionId: scheduled.match(/id="([^"]+)/)[1], item: scheduled, picture });
  });

  const runNowTwice = () => check('Run now pressed twice at once starts one session, and says why not two', async () => {
    if (!scheduled) throw new Error('no schedule ran');
    const count = () => programs(run).filter((p) => p.args.includes('walk the pier')).length;
    const before = count();
    await page.eval('void Promise.all([runScheduleNow(cachedSchedules[0]), runScheduleNow(cachedSchedules[0])])');
    await page.waitFor('the reason', 'document.body.innerText.includes("It was not started a second time")');
    await picture();
    await waitFor('its program', () => count() > before, 8000);
    await sleep(1500); // time for a second one
    if (count() !== before + 1) throw new Error(`${count() - before} were started`);
    await page.enter();
    await page.waitFor('the message to be gone', '!document.body.innerText.includes("It was not started a second time")');
  });

  // Not over a restart: a minute that passes while the app is closed is not made up for.
  const early = due - Date.now() < 12000;
  if (early) { await scheduleRuns(); await scheduleClock(); await schedulePage(); await runNowTwice(); }

  await check('a setting changed in one window, a session set aside and a list of next messages are there after a quit and a new start', async () => {
    await second.click('#global-settings-btn', 'the Settings button');
    await second.fill('#sv-visible-count', '7', 'the number of sessions shown');
    await second.click('#settings-close', 'Close');
    await second.waitFor('them to be saved and closed', `!(${shown('#settings-viewer')})`);
    await asideOverQuit(page, SESSIONS.dashed);
    await nextOverQuit(page, SESSIONS.dashed);
    await quit();
    await start();
    await asideStill(page, SESSIONS.dashed);
    await nextStill(page, SESSIONS.dashed);
    await page.eval(`window.api.takeSessionBack(${JSON.stringify(SESSIONS.dashed.id)})`);
    await page.click('#global-settings-btn', 'the Settings button');
    await page.waitFor('the number in the form', 'document.querySelector("#sv-visible-count")?.value === "7"');
    await picture();
    if (await page.eval('visibleSessionCount') !== 7) throw new Error('it is saved but not used');
    await page.click('#settings-close', 'Close');
  });

  await check('the tasks of a session are there again after a new start', async () => {
    await open(SESSIONS.special);
    await tasksStill(page);
  });

  if (!early) { await scheduleRuns(); await scheduleClock(); await schedulePage(); await runNowTwice(); }

  // Closed from the main process: only that does what the title bar's button does. Page.close skips the 'close' event.
  const closeLikeTheButton = async (main, which) => {
    const { exceptionDetails: thrown } = await main.send('Runtime.evaluate', {
      expression: `process.mainModule.require('electron').BrowserWindow.getAllWindows().filter(${which}).forEach((w) => w.close())`,
    });
    if (thrown) throw new Error(thrown.exception.description);
  };
  const { main: here, words: there } = SESSIONS;

  await check('a new session whose window closes can be opened in the other window', async () => {
    await quit();
    await start({ inspect: true });
    if (await page.eval(shown('.restore-bar-btn--primary'))) await page.eval('window.api.restoreDismiss()');
    const other = await openSecond();
    const id = await other.eval(`launchNewSession({ projectPath: ${JSON.stringify(run.harbor)} }, null)`);
    await says(other, id, 'stand-in ready');
    const gone = await other.eval('window._getMyWindowId()');
    const main = await app.main();
    await closeLikeTheButton(main, `(w) => w.id === ${gone}`);
    main.ws.terminate();
    await app.windows(1).catch(() => {});
    app.pages = [page];
    const item = `.session-item[data-session-id="${id}"]`;
    await page.click(`${item} .session-summary`, 'its row in the window that is left');
    await says(page, id, 'stand-in ready');
    if (startsOf(id) !== 1) throw new Error('it was started again');
  });

  await check('the tasks a session wrote down while no window was seen are there with the window', async () => {
    await open(here);
    const main = await app.main();
    try { await tasksHidden({ run, page, main, session: here }); } finally { main.ws.terminate(); }
  });

  await check('two windows closed together come back as two', async () => {
    const other = await openSecond();
    for (const [where, session] of [[page, here], [other, there]]) {
      await where.click(`${row(session)} .session-summary`, `the row of "${session.title}"`);
      await says(where, session.id, 'stand-in ready');
    }
    await picture(other);
    const main = await app.main();
    await closeLikeTheButton(main, '() => true');
    main.ws.terminate(); // the app does not end while a debugger is connected
    await waitFor('the process of the app to end', () => app.exit, 15000);
    await start({ inspect: true });
    await page.waitFor('the offer of two windows', 'document.querySelector(".restore-bar-text")?.textContent.includes("in 2 windows")', 15000);
  });

  await check('two windows closed one after the other come back as two', async () => {
    if (!app.exit) {
      await page.click('.restore-bar-btn--primary', 'Reopen');
      await waitFor('both windows', async () => (await app.targets()).length === 2, 15000);
    }
    await app.windows(2);
    const [first, last] = app.pages;
    for (const where of [first, last]) await where.waitFor('its session', 'typeof openSessions !== "undefined" && openSessions.size > 0', 15000);
    const close = async (where) => {
      const id = await where.eval('window._getMyWindowId()');
      const main = await app.main();
      await closeLikeTheButton(main, `(w) => w.id === ${id}`);
      main.ws.terminate();
    };
    await close(first);
    await waitFor('one window', async () => (await app.targets()).length === 1);
    await sleep(1000); // the record without the first one is written
    await close(last);
    await waitFor('the process of the app to end', () => app.exit, 15000);
    await start({ inspect: true });
    await page.waitFor('the offer of two windows', 'document.querySelector(".restore-bar-text")?.textContent.includes("in 2 windows")', 15000);
    await picture();
    await page.eval('window.api.restoreDismiss()');
  });

  // Last: it ends the app.
  await check('a quit that would stop work asks first, and only once', async () => {
    const question = 'dialog.quit-question';
    const gone = `!document.querySelector(${JSON.stringify(question)})`;
    const { id } = SESSIONS.dashed;
    const closeLast = async () => {
      fs.writeFileSync(path.join(outsideDir, 'close'), '');
      await page.waitFor('the question', `!!document.querySelector(${JSON.stringify(question)})?.open`);
      await page.waitFor('Cancel to have the keyboard', 'document.activeElement.textContent === "Cancel"');
      await sleep(450); // a key or click sooner than this is taken for a slip (public/quit-question.js)
    };
    const { pid } = await open(SESSIONS.dashed);
    await talk(page, id, 'work');
    await page.waitFor('it to be shown as working', `sessionBusyState.get(${JSON.stringify(id)}) === true`);
    // A plain terminal in the same folder, with a program in it.
    await page.eval(`launchTerminalSession({ projectPath: ${JSON.stringify(run.dashed)} })`);
    const terminal = await page.waitFor('the terminal', `activeSessionId !== ${JSON.stringify(id)} && activeSessionId`);
    await hasKeyboard(page, terminal);
    // PowerShell takes a program in quotes for a text.
    const node = process.platform === 'win32' ? 'node' : `"${process.execPath}"`;
    await page.send('Input.insertText', { text: `${node} -e "console.log(6*7);setInterval(()=>{},999)"` });
    await page.enter();
    await says(page, terminal, '\n42');

    await closeLast();
    const rows = await page.eval(`[...document.querySelectorAll('.quit-question-session')].map((el) => el.textContent)`);
    if (!rows.includes(`${SESSIONS.dashed.title} works`)) throw new Error(`named: ${rows.join() || 'nothing'}`);
    // On Windows the list of processes may take too long: then the terminal has a line of its own.
    const said = await page.eval(`document.querySelector('.quit-question-list').textContent`);
    if (!/Terminal in my-app runs (node|MainThread)|plain terminal/.test(said)) throw new Error(`the terminal is not named: ${said}`);
    await picture();
    await page.key('H', { code: 'KeyH', keyCode: 72, modifiers: 10 });
    if (await page.eval('!!document.querySelector(".help")')) throw new Error('Help opened under the question');
    await page.escape();
    await page.waitFor('it to close', gone);
    await hasKeyboard(page, terminal, 'after Cancel');

    await closeLast();
    await page.click('.quit-question-session', 'the name of the session');
    await page.waitFor('it to close', gone);
    await hasKeyboard(page, id, 'after its name was clicked');
    if (!isAlive(pid)) throw new Error('the session was stopped');

    await closeLast();
    await page.click(`${question} .app-dialog-danger`, 'Stop and quit');
    app.pages = [];
    await waitFor('the process of the app to end', () => app.exit, 15000);
    if (app.exit.code !== 0) throw new Error(`the app ended with code ${app.exit.code}, signal ${app.exit.signal}`);
    await waitFor('the session to end', () => !isAlive(pid), 3000);
  });
}

// Its time allows for the minute a late schedule takes more.
module.exports = { projects: PROJECTS, fill, runChecks, totalMs: 1200000 };
