'use strict';

// A set of its own with `--all`: every two things that can lie over the page, at the
// same time, in both orders. The page has to answer, the keyboard has to be in the one
// the eye sees on top, no terminal behind may hear a key, one Escape closes one of
// them, and afterwards the keyboard is where it was.
//
// Half of the pairs begin in the terminal, half in the search box.
//
// The second one is opened by its own function: that is what an answer that arrives
// late does, or an event from main, whatever else is open by then. The keys that open
// something are pressed over each layer after that. Four windows share the pairs.
//
// Alone: npm run smoke -- --two-layers      SMOKE_LAYERS=1 also prints what each pair did

const fs = require('fs');
const path = require('path');
const { App, sleep } = require('./app');
const { row, openOlder, newWindow, says, hasKeyboard, createChecks, watchSent } = require('./checks');
const { encodeProjectPath } = require('../../encode-project-path');
const { makeTranscript } = require('./transcripts');

const WINDOWS = 4;
const sessions = Array.from({ length: WINDOWS }, (_, i) => ({ id: `f${i + 1}111111-1111-4111-8111-111111111111`, title: `Watch gate ${i + 1}` }));

/** The page may take this long to show or to close one, and no longer. */
const ANSWER_MS = 1000;
/** A question takes no key that comes sooner after it opened, or after typing (dialogs.js, quit-question.js). */
const GUARD_MS = 380;

function fill(run) {
  const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(run.harbor));
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.join(run.home, '.claude', 'sessions'), { recursive: true }); // the stand-in keeps its status there
  for (const { id, title } of sessions) fs.writeFileSync(path.join(dir, `${id}.jsonl`), makeTranscript({ sessionId: id, cwd: run.harbor, title, startMs: Date.now() - 3600000 }));
}

/**
 * [name, how it opens (in the page), its box on the page, more]
 *   asks    a question: it takes no key at once
 *   small   closes by itself when the keyboard leaves it
 *   page    only a click on the page opens it, at once: never over something that covers the page
 *   back    the id of the button that has the keyboard afterwards, for it had it before
 */
function layersOf(run, session) {
  const place = `{ projectPath: ${JSON.stringify(run.harbor)} }`;
  const it = `sessionMap.get(${JSON.stringify(session.id)})`;
  const at = '{ x: 420, y: 160 }';
  return [
    ['a message', `alertDialog('The harbor is closed.', { title: 'Harbor' })`, '.app-dialog-overlay', { asks: true }],
    ['the question before a quit', null, 'dialog.quit-question', { asks: true }],
    ['New session', `showNewSessionDialog(${place})`, '.new-session-dialog:not(.schedule-dialog):not(.start-sets)'],
    ['Add folder', 'showAddProjectDialog()', '.add-project-dialog:has(#add-project-path)'],
    ['a name that is asked for', `showPromptDialog({ title: 'New track', label: 'Name' })`, '.ws-prompt:has(#ws-prompt-input)'],
    ['New project', 'showNewProjectDialog()', '.np-dialog'],
    ['the group of a folder', `FolderGroupsView.choose(${JSON.stringify(run.harbor)})`, '.folder-group-dialog'],
    ['a scheduled task', `showScheduleDialog({ cwd: ${JSON.stringify(run.harbor)} })`, '.schedule-dialog'],
    ['Several attempts', `AttemptsStart.open(${place})`, '.attempts-dialog'],
    ['a new cloud session', `CloudSessions.startNew(${JSON.stringify(run.harbor)})`, '.cs-dialog'],
    ['a dialog of the worktrees', `(() => {
      const { dialog } = WorktreeDialogs.openDialog('Merge', 'gl-dialog', () => {});
      dialog.append(makeEl('button', '', 'Merge'));
      dialog.lastChild.focus();
    })()`, '.gl-dialog'],
    ['the question before a task', `confirmTaskRun(${JSON.stringify(run.harbor)}, { steps: [{ label: 'dev', type: 'shell', command: 'true' }] })`, '.task-confirm-dialog'],
    ['the saved prompts', 'SavedPrompts.openForSession()', '.sp-list-box'],
    ['the place to edit them', 'SavedPrompts.openEditor(null)', '.sp-editor-box'],
    ['the next messages', `NextMessages.open(${JSON.stringify(session.id)})`, '.nm-box'],
    ['the start box', 'StartBox.open()', '.start-box-overlay > *'],
    ['the start sets', 'StartSets.open()', '.start-sets'],
    ['Set aside', `SetAside.open(${it})`, '.sa-box:not(:has(.label-field))'],
    ['Labels', `SessionLabels.open(${it})`, '.sa-box:has(.label-field)'],
    ['Message all', 'openMessageAll()', '.message-all'],
    ['Needs you', 'AnswerOutside.open()', '.ao-box'],
    ['the Git history', `openSessionHistory(${JSON.stringify(session.id)})`, '.gg-panel:has(.gg-view)'],
    ['Help', 'Help.open()', '.gg-panel:has(.help)'],
    ['the process view', 'openProcessView()', '.process-view'],
    ['the quick switcher', 'openQuickSwitcher()', '.quick-switch:not(:has(#recent-files-list))'],
    ['the recent files', 'RecentFiles.toggle()', '.quick-switch:has(#recent-files-list)'],
    ['a menu', `showContextMenu([{ label: 'One', onClick() {} }, { label: 'Two', onClick() {} }], ${at})`, '.ctx-menu'],
    ['the details of a session', `SidebarDetails.open(${JSON.stringify(session.id)}, ${at})`, '#sidebar-details-card'],
    ['the menu of the + button', `showNewSessionPopover(${place}, document.getElementById('view-menu-btn'))`, '.new-session-popover'],
    ['the menu to move a session', `openMoveMenu(${JSON.stringify(session.id)}, 420, 160)`, '.session-move-menu'],
    ['a picture of the history', `showFullscreenImage('data:image/gif;base64,R0lGODlhAQABAAAAACw=')`, '.jsonl-screenshot-fullscreen'],
    ['the tasks of the editor', `(() => {
      const button = document.getElementById('view-menu-btn'); // it stands for the button of the folder, which has the keyboard after a click
      button.focus();
      showTaskPopover(${place}, button);
    })()`, '.task-popover', { small: true, page: true, back: 'view-menu-btn' }],
    ['the task list', 'TaskList.open()', '#task-list-panel', { small: true, page: true }],
  ].map(([name, open, box, more = {}]) => ({ name, open, box, ...more }));
}

/** What the keys open, over each layer. */
const KEYS = [['P', 'quick switcher'], ['L', 'recent files'], ['E', 'prompts'], ['A', 'Needs you'], ['B', 'start box'], ['H', 'Help']];

/** In the page: which layers are there, which of them nothing covers, and which has the keyboard. */
const lookAt = (layers) => `(() => {
  const all = ${JSON.stringify(layers.map(({ name, box }) => [name, box]))}
    .map(([name, box]) => ({ name, el: document.querySelector(box) })).filter(({ el }) => el?.getClientRects().length);
  const nameAt = (el) => all.find((one) => one.el.contains(el) || (one.el.parentElement !== document.body && one.el.parentElement.contains(el)))?.name;
  const covers = new Set();
  for (const one of all) {
    const box = one.el.getBoundingClientRect();
    const seen = [0.1, 0.5, 0.9].flatMap((x) => [0.1, 0.5, 0.9].map((y) => [box.left + box.width * x, box.top + box.height * y]))
      .filter(([x, y]) => x >= 0 && y >= 0 && x < innerWidth && y < innerHeight).map(([x, y]) => nameAt(document.elementFromPoint(x, y)));
    // What lies over all of it by its backdrop, or over a part of it.
    if (seen.some((name) => name !== one.name)) covers.add(one.name);
  }
  const at = document.activeElement;
  return {
    there: all.map(({ name }) => name),
    top: all.map(({ name }) => name).filter((name) => !covers.has(name)),
    keyboard: nameAt(at) || (at.matches('.xterm-helper-textarea') ? 'the terminal' : at === document.body ? 'nowhere' : at.outerHTML.slice(0, 80)),
  };
})()`;

function createWalk({ page, session, layers, quit, wait }) {
  const wrong = [];
  const notes = [];
  let lastKey = 0;
  const look = () => page.value(lookAt(layers), 3000);
  const escape = async () => { await page.escape(); lastKey = Date.now(); };
  /** Until test(look) is true. Answers the last look in any case. */
  async function until(test, ms = ANSWER_MS) {
    const end = Date.now() + ms * wait;
    for (;;) {
      const now = await look();
      if (test(now) || Date.now() > end) return now;
      await sleep(8);
    }
  }
  async function open(layer) {
    if (layer.asks) await sleep(Math.max(0, lastKey + GUARD_MS - Date.now()));
    if (layer.open) await page.value(`void ${layer.open}`, 3000);
    else await quit(session);
    return until(({ there }) => there.includes(layer.name));
  }
  const has = (now, name) => now.there.includes(name);
  /** Where the keyboard is before the first one opens: '' in the terminal, or the id of a field. */
  let place = '';
  const rests = ({ there, keyboard }) => !there.length && keyboard === 'the terminal';
  const begin = async (field) => {
    place = field;
    if (field) await page.value(`document.getElementById(${JSON.stringify(field)}).focus()`, 3000);
  };
  const isHome = ({ keyboard }) => (place ? keyboard.includes(`id="${place}"`) : keyboard === 'the terminal');

  async function clean() {
    await page.value('window._openSessions.get(activeSessionId)?.terminal.focus()', 3000);
    for (let i = 0; i < 6 && (await look()).there.length; i++) { await escape(); await sleep(GUARD_MS); }
    if (!(await look()).there.length && rests(await until(rests, 300))) return;
    // A layer that stays would spoil every pair after this one.
    await page.eval('location.reload()').catch(() => {});
    await sleep(1500);
    await prepare();
  }
  async function prepare() {
    await openOlder(page);
    await page.waitFor('the session', `!!document.querySelector(${JSON.stringify(row(session))})?.offsetParent`, 15000);
    await page.click(`${row(session)} .session-summary`, 'the session');
    await says(page, session.id, 'stand-in ready');
    await hasKeyboard(page, session.id);
    await watchSent(page);
    await page.eval(`(() => {
      const tasks = { done: 1, total: 2, now: 'Two', before: 0, more: 0, list: [{ text: 'One', state: 'completed' }, { text: 'Two', state: 'in_progress' }] };
      const real = sessionSignals.get.bind(sessionSignals);
      sessionSignals.get = (id) => (id === ${JSON.stringify(session.id)} ? { ...real(id), tasks } : real(id));
      window.__two = true;
    })()`);
  }

  /** Both are open, or one that made room for the other. What has to be true from here to the terminal. */
  async function goBack(say, now, opened) {
    const atButton = ({ top, keyboard }) => opened.some(({ name, back }) => back && (!top.length || top.includes(name)) && keyboard.includes(`id="${back}"`));
    // Also in the terminal, when the first one was opened by a button, or has made room before the second one looked.
    const orTerminal = opened.some(({ back, name }) => back || !has(now, name));
    const isBack = (one) => isHome(one) || atButton(one) || (orTerminal && one.keyboard === 'the terminal');
    let asks = opened.some((one) => one.asks && has(now, one.name));
    // A session behind ends, or comes to the screen: its terminal asks for the keyboard.
    if (!opened.some((one) => one.small && has(now, one.name))) await page.value(`window._openSessions.get(${JSON.stringify(session.id)}).terminal.focus()`, 3000);
    await page.key('F9', { keyCode: 120 }); // a terminal sends it on, and nothing else wants it
    lastKey = Date.now();
    now = await until((one) => one.top.includes(one.keyboard), 300);
    if (!now.top.includes(now.keyboard) && !atButton(now)) say(`on top is ${now.top.join(' and ') || 'nothing'}, and the keyboard is in: ${now.keyboard}`);
    if (asks) await sleep(GUARD_MS);
    for (let n = now.there.length; n > 0; n = now.there.length) {
      const before = now;
      await escape();
      now = await until(({ there, keyboard, top }) => there.length < n && ((there.length && top.includes(keyboard)) || isBack({ top, keyboard })));
      if (now.there.length === n) { say(`Escape does not close ${before.keyboard}, with ${before.there.join(' and ')} open`); return; }
      const gone = before.there.filter((name) => !has(now, name));
      if (gone.length > 1) say(`one Escape closed ${gone.join(' and ')}`);
      else if (!before.top.includes(gone[0])) say(`Escape closed ${gone[0]}, which lies under ${before.top.join(' and ')}`);
      if (now.there.length && !now.top.includes(now.keyboard) && !atButton(now)) say(`after ${gone.join(' and ')} the keyboard is in: ${now.keyboard}, and on top is ${now.top.join(' and ')}`);
      asks = opened.some((one) => one.asks && has(now, one.name));
      if (asks) await sleep(GUARD_MS);
    }
    if (!isBack(now)) say(`afterwards the keyboard is in: ${now.keyboard}`);
  }

  async function step(name, body) {
    const said = [];
    try {
      await begin('');
      await body((text) => said.push(text));
      const sent = await page.value('window.smokeSent.splice(0)', 3000);
      if (sent.length) said.push(`the terminal got ${JSON.stringify(sent)}`);
      if (await page.value(`document.querySelectorAll('body > [class*="overlay"], body > dialog').length`, 3000)) said.push('something stays on the page');
    } catch (err) { said.push(err.message.split('\n')[0]); }
    if (said.length) wrong.push(`${name}: ${said.join('; ')}`);
    if (!said.length && place) await page.value('window._openSessions.get(activeSessionId).terminal.focus()', 3000);
    if (said.length || !rests(await look())) await clean();
  }

  return {
    wrong, notes, prepare,
    alone: (one) => step(one.name, async (say) => {
      const now = await open(one);
      if (!has(now, one.name)) { say('it does not open'); return; }
      await goBack(say, now, [one]);
    }),
    pair: (one, two, field) => step(`${one.name}, then ${two.name}`, async (say) => {
      await begin(field);
      await open(one);
      const now = await open(two);
      if (!has(now, two.name)) notes.push(`${one.name}, then ${two.name}: the second does not open`);
      else if (!has(now, one.name)) notes.push(`${one.name}, then ${two.name}: the first makes room`);
      if (!now.there.length) { say('both are gone'); return; }
      await goBack(say, now, [one, two]);
    }),
    key: (one, [letter, what]) => step(`${one.name}, then the key of the ${what}`, async (say) => {
      await open(one);
      await page.key(letter, { code: `Key${letter}`, keyCode: letter.charCodeAt(0), modifiers: 10 });
      lastKey = Date.now();
      await sleep(40);
      const now = await until(({ top, keyboard }) => top.includes(keyboard), 300);
      if (!now.there.length) { if (now.keyboard !== 'the terminal') await until(rests, 300); return; } // the key of a layer closes it too
      await goBack(say, now, layers);
    }),
  };
}

async function runChecks(run, out, results) {
  let app = null;
  let page = null;
  let walks = [];
  const { check } = createChecks({ run, out, results, on: () => ({ app, page }) });
  const wait = Math.max(1, Number(process.env.SMOKE_PATIENCE) || 1);
  const only = process.env.SMOKE_LAYERS_ONLY ? new RegExp(process.env.SMOKE_LAYERS_ONLY) : /^/;

  /** Every job once, by whichever window is free. */
  const share = async (jobs) => {
    const list = jobs.filter(({ name }) => only.test(name));
    let at = 0;
    await Promise.all(walks.map(async (walk) => { while (at < list.length) await list[at++].run(walk); }));
    const wrong = walks.flatMap((walk) => walk.wrong.splice(0));
    if (process.env.SMOKE_LAYERS) console.log([`${list.length} walked, ${wrong.length} wrong`, ...wrong, ...walks.flatMap((walk) => walk.notes.splice(0))].join('\n'));
    if (wrong.length) throw new Error(`${wrong.length} of ${list.length}: ${wrong.join('\n')}`);
  };

  await check('four windows open, each with a session', async () => {
    app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log'), inspect: true });
    [page] = await app.windows(1);
    await openOlder(page);
    for (let n = 2; n <= WINDOWS; n++) { await newWindow(page); await app.windows(n); }
    const main = await app.main();
    let token = 0;
    walks = await Promise.all(app.pages.map(async (one, i) => {
      const session = sessions[i];
      /** As main asks it (quit-question.js), in this window only. It does not know the answer, and drops it. */
      const quit = async () => {
        const number = await one.value('window._getMyWindowId()');
        const { exceptionDetails: thrown } = await main.send('Runtime.evaluate', { expression: `(() => {
          const { BrowserWindow } = process.mainModule.require('electron');
          BrowserWindow.fromId(${number}).webContents.send('quit-question', 'ask', 'smoke-${++token}', { title: 'Quit Switchboard?', intro: 'This would stop:', sessions: [{ id: 'x', name: 'Watch', does: 'is working' }], more: 0, lines: [], goesOn: null, back: 'It comes back.', confirm: 'Quit', keep: '' });
        })()` });
        if (thrown) throw new Error(thrown.exception?.description || thrown.text);
      };
      const layers = layersOf(run, session);
      const walk = createWalk({ page: one, session, layers, quit, wait });
      await walk.prepare();
      return Object.assign(walk, { layers });
    }));
  });
  if (results.at(-1).outcome !== 'PASS') return;
  const names = walks[0].layers.map(({ name }) => name);
  const count = names.map((_, i) => i);

  await check('each layer alone takes the keyboard and gives it back', () => share(count.map((i) => ({ name: names[i], run: (walk) => walk.alone(walk.layers[i]) }))));
  await check('of every two layers the one on top has the keyboard, and one Escape closes one', () => share(
    count.flatMap((i) => count.filter((k) => k !== i && !walks[0].layers[k].page).map((k) => ({ name: `${names[i]}, then ${names[k]}`, run: (walk) => walk.pair(walk.layers[i], walk.layers[k], (i + k) % 2 ? 'search-input' : '') })))));
  await check('a key that opens something, over each layer', () => share(
    count.flatMap((i) => KEYS.map((key) => ({ name: `${names[i]}, then the key of the ${key[1]}`, run: (walk) => walk.key(walk.layers[i], key) })))));
  await app.kill();
}

module.exports = { projects: { harbor: 'harbor' }, fill, runChecks, totalMs: 300000 };
