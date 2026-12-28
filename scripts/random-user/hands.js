'use strict';

// What the random user does: one function per kind of step (steps.js). Each does
// it the way a user would, with real mouse and key events, and never waits long:
// what is not there at this moment is passed over, and it answers false.
//
// It also says who has to get what is typed, in `typing` (see judgeTyped in rules.js).

const fs = require('fs');
const path = require('path');
const { encodeProjectPath } = require('../../encode-project-path');
const { sleep } = require('../smoke/app');
const { parseKey, word, SESSIONS, PROJECTS } = require('./steps');
const { createFeatures } = require('./features');
const { createDay } = require('./day');
const { createKept } = require('./kept');
const { createGitHands } = require('./git-hands');
const { createDeskHands } = require('./desk-hands');
const { createCardHands } = require('./card-hands');

const MOST_OPEN = 9; // sessions that run at the same time: each is a program of its own
const DIALOG_GUARD_MS = 650; // an answer sooner than this is taken for a slip (dialogs.js)
const rowOf = (id) => `#sidebar-content .session-item[data-session-id="${id}"]`;
const RUNNING = `(id) => { const e = openSessions.get(id); return !!e && !e.closed && !e.opening && !e.openFailure; }`;

/** Where the element can be clicked now, or null when it is not there or something covers it. */
const PLACE = `(selector, block = 'nearest') => {
  const el = document.querySelector(selector);
  if (!el || !el.getClientRects().length || el.disabled) return null;
  (el.closest('.session-item') || el).scrollIntoView({ block }); // the row knows what lies over the edges of the list
  const box = el.getBoundingClientRect();
  return { x: box.left + Math.min(box.width / 2, 200), y: box.top + box.height / 2 };
}`;

/** run: { harbor, ..., home }. inMain(expression): runs it in the main process. */
function createHands({ run, repo, inMain, typing, promised, isStarted, noteStopped, isAlive = () => false, isDeaf = () => false, mayEndSoon = () => {}, hear = () => {}, crash, gone, windows, mostWindows = 3, mostOpen = MOST_OPEN, quit, startAgain, slow }) {
  const mouse = (page, type, at, more) => page.send('Input.dispatchMouseEvent', { type, ...at, ...more });

  /** Opens the Older fold, and the folders in it, until the row is on screen. A new window has them closed. */
  async function unfold(page, row) {
    const isSeen = () => page.value(`!!document.querySelector(${JSON.stringify(row)})?.getClientRects().length`);
    if (!await isSeen()) await click(page, '#others-head.collapsed'); // the cards are on top, and it has none
    if (!await isSeen()) await click(page, '#sidebar-content .older-fold-head.collapsed');
    for (let i = 0; i < PROJECTS.length && !await isSeen(); i++) {
      if (!await click(page, '#sidebar-content .sessions-more-toggle:not(.expanded):has(.sessions-more-label)')) return;
    }
  }

  async function click(page, selector, { count = 1 } = {}) {
    const js = JSON.stringify(selector);
    // Who wants something in the list goes there first.
    if (selector.startsWith('#sidebar-content ') && await page.value('activeTab !== "sessions"')) await click(page, '.sidebar-tab[data-tab="sessions"]');
    // The buttons of a row or a header only show while the pointer is on it.
    const [row] = /^#sidebar-content (\.session-item\[[^\]]*\]|#ph-\S+)/.exec(selector) || [selector];
    if (row.includes('.session-item')) await unfold(page, row);
    // With the cards on top, all folders are behind one line.
    if (selector.startsWith('#sidebar-content ') && !await page.value(`!!document.querySelector(${js})`)) await click(page, '#others-head.collapsed');
    let at = await page.value(`(${PLACE})(${JSON.stringify(row)})`);
    if (!at) return false;
    // Folders that come into view get their real height then, and the rows under them go on by that (.older-folder in
    // sidebar-marks.css). Nobody scrolls and clicks in the same moment.
    if (row.startsWith('#sidebar-content ')) {
      await page.eval('new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))').catch(() => {});
      at = await page.value(`(${PLACE})(${JSON.stringify(row)})`);
      if (!at) return false;
    }
    await mouse(page, 'mouseMoved', at);
    // At the edge of the list its heads can lie over it.
    at = await page.value(`(() => {
      for (const block of ['nearest', 'center']) {
        const at = (${PLACE})(${js}, block);
        if (at && document.querySelector(${js}).contains(document.elementFromPoint(at.x, at.y))) return at;
      }
      return null;
    })()`);
    if (!at) return false;
    for (let i = 1; i <= count; i++) {
      await mouse(page, 'mousePressed', at, { button: 'left', clickCount: i });
      await mouse(page, 'mouseReleased', at, { button: 'left', clickCount: i });
    }
    return true;
  }

  /** Of those that are on screen: number n, counted round. */
  async function clickNth(page, selector, n) {
    const found = await page.value(`(() => {
      const all = [...document.querySelectorAll(${JSON.stringify(selector)})].filter((el) => el.getClientRects().length);
      document.querySelectorAll('[data-random-user]').forEach((el) => el.removeAttribute('data-random-user'));
      if (all.length) all[${n} % all.length].setAttribute('data-random-user', '');
      return all.length > 0;
    })()`);
    return found && click(page, '[data-random-user]');
  }

  /** An entry of the menu that a button opens, by how it begins. The menu of a folder asks git first, but not for long. */
  async function choose(page, button, ...labels) {
    return await click(page, button) && pick(page, ...labels);
  }

  /** The entry of a menu that is open, or opens now. */
  async function pick(page, ...labels) {
    for (let i = 0; i < 16; i++) {
      const found = await page.value(`(() => {
        document.querySelectorAll('[data-random-user]').forEach((el) => el.removeAttribute('data-random-user'));
        const find = () => [...document.querySelectorAll('.ctx-item:not(.disabled)')].find((el) => ${JSON.stringify(labels)}.some((label) => el.querySelector('.ctx-label').textContent.startsWith(label)));
        // Behind an entry of the menu: how the list is put together, or under "More", where the labels are one step further.
        for (const behind of ['Group and order', 'More', 'Labels']) {
          if (find()) break;
          [...document.querySelectorAll('.ctx-item')].find((el) => el.querySelector('.ctx-label').textContent === behind)?._openSub();
        }
        const item = find();
        item?.setAttribute('data-random-user', '');
        return !!item;
      })()`);
      if (found) return click(page, '[data-random-user]');
      await sleep(25);
    }
    return false;
  }
  const VIEW_MENU = '#view-menu-btn';
  const inRowMenu = (page, id, ...labels) => choose(page, `${rowOf(id)} .session-more-btn`, ...labels);

  /** What has the keyboard: { terminal: its session, or null, layer, covered }. */
  const keyboard = (page) => page.value(`(() => {
    const at = document.activeElement;
    const found = [...openSessions].find(([, e]) => e.terminal.textarea === at);
    return { terminal: found ? found[0] : null, running: !!found && (${RUNNING})(found[0]), field: isTextEditingTarget(at) && !found, search: at === searchInput,
      layer: !!document.querySelector(KEY_LAYERS) };
  })()`);

  /** The answer that a button for a question sends to its session, when the element is one. */
  async function noteChoice(page, element) {
    const found = await page.value(`(() => {
      const button = ${element}?.closest('.ao-choice');
      const name = button?.closest('.ao-card')?.querySelector('.ao-name')?.textContent;
      const id = button?.closest('.grid-card')?.dataset.sessionId || messageRecipients().filter((one) => one.name === name).map((one) => one.id)[0];
      return button && id ? { id, digit: button.dataset.n } : null;
    })()`);
    if (found) typing.maybe[found.id] = (typing.maybe[found.id] || '') + found.digit;
    return !!found;
  }

  async function press(page, name) {
    const { key, ...more } = parseKey(name);
    const { terminal, layer } = await keyboard(page);
    if (/^(Enter|Space)$/.test(name)) await noteChoice(page, 'document.activeElement');
    // The terminal gets it, or the app takes it. No other session may hear of it.
    if (terminal && !layer) typing.anything.set(terminal, Date.now());
    if (terminal && !layer && name === 'Ctrl+V') promised.pastes(terminal); // a message can be in the clipboard, when it could not be typed
    // Enter and the like can lead to a session that is just coming on screen, and the key is over by then.
    await page.key(key, more);
    // A redraw of the list can give a terminal the keyboard just before the key. Not for the keys
    // that open something: what they open must not get them.
    // And one session can take the place of another between the look and the key.
    if (!layer && !/Enter|Space/.test(name)) { const now = (await keyboard(page)).terminal; if (now) typing.anything.set(now, Date.now()); }
    return true;
  }

  async function letters(page, text) {
    for (const ch of text) await page.key(ch, { code: `Key${ch.toUpperCase()}`, keyCode: ch.toUpperCase().charCodeAt(0), text: ch });
  }

  const countOpen = async () => (await Promise.all(windows().map((page) => page.value('activePtyIds.size').catch(() => 0)))).reduce((a, b) => Math.max(a, b), 0);

  /** Session number s, or one that runs when one more program would be too many. */
  async function wanted(page, s) {
    const { id } = SESSIONS[s];
    if (isStarted(id) || await countOpen() < mostOpen) return id;
    const running = SESSIONS.map((one) => one.id).filter(isStarted);
    return running.length ? running[s % running.length] : id;
  }

  const agents = new Map(); // of a session: the ids of those that go on
  function runningOne(s) {
    const running = SESSIONS.map((one) => one.id).filter(isStarted);
    return running.length ? running[s % running.length] : null;
  }

  async function answerQuestion(page, answer) {
    if (answer === 'later') return;
    for (let i = 0; i < 20 && !await page.value('!!document.querySelector(".app-dialog")'); i++) await sleep(25);
    if (!await page.value('!!document.querySelector(".app-dialog")')) return;
    await sleep(DIALOG_GUARD_MS);
    if (answer === 'yes') await page.sayYes(); else await page.escape();
  }

  /** It was told to end just now, and what comes after that can be lost. */
  const ends = (id) => /(^|\r)fail\r$/.test(typing.expected[id] || '');

  /** The app takes this as typed into a session that is not on screen. */
  async function sayTo(id, text) {
    if (!isStarted(id) || ends(id)) return false;
    for (const page of windows()) {
      if (!await page.value(`(${RUNNING})(${JSON.stringify(id)})`).catch(() => false)) continue;
      typing.expected[id] = (typing.expected[id] || '') + text + '\r';
      await page.value(`window.api.sendInput(${JSON.stringify(id)}, ${JSON.stringify(text + '\r')})`);
      return true;
    }
    return false;
  }

  async function typeHere(page, text) {
    const { terminal, running, layer } = await keyboard(page);
    if (!terminal || !running || layer || !isStarted(terminal) || ends(terminal)) return false;
    typing.expected[terminal] = (typing.expected[terminal] || '') + text + '\r';
    await letters(page, text.replace(/ /g, ''));
    await page.enter();
    return true;
  }

  const viaTab = (name) => (page) => click(page, `.sidebar-tab[data-tab="${name}"]`);
  const VIEWS = {
    settings: (page) => click(page, '#global-settings-btn'),
    help: (page) => press(page, 'Ctrl+Shift+H'),
    stats: viaTab('stats'),
    processes: (page) => click(page, '#process-view-btn'),
    files: (page) => click(page, '.fp-files-btn'),
    messages: (page, { s }) => inRowMenu(page, SESSIONS[s].id, 'Message history'),
    git: (page) => choose(page, '#header-more-btn', 'Git history'),
    changed: (page) => click(page, '#session-files-btn'),
    switcher: (page) => press(page, 'Ctrl+Shift+P'),
    prompts: (page) => press(page, 'Ctrl+Shift+E'),
    answers: (page) => press(page, 'Ctrl+Shift+A'),
    recent: (page) => press(page, 'Ctrl+Shift+L'),
    projects: viaTab('projects'),
    plans: async (page) => await viaTab('memory')(page) && click(page, '#note-kinds [data-kind="plan"]'),
    memory: viaTab('memory'),
    project: async (page) => await viaTab('projects')(page) && (await sleep(100), click(page, '#overview-viewer .overview-name')),
    projectSettings: (page) => choose(page, '#sidebar-content .project-more-btn', 'Folder settings'),
    newDialog: async (page) => await click(page, '#sidebar-content .project-new-btn') && click(page, '.new-session-popover .popover-option:nth-child(2)'),
  };

  /** The page of a project is on screen. Whoever wants something on it opens it first. */
  async function onProject(page) {
    const isThere = () => page.value('!!document.querySelector(".ws-tab")?.getClientRects().length');
    if (await isThere()) return true;
    if (!await VIEWS.project(page)) return false;
    for (let i = 0; i < 20 && !await isThere(); i++) await sleep(50);
    return isThere();
  }

  const STEPS = {
    async open(page, { s, how }) {
      const id = await wanted(page, s);
      if (how !== 'switcher') return click(page, `${rowOf(id)} .session-summary`);
      const { title } = SESSIONS.find((one) => one.id === id);
      await press(page, 'Ctrl+Shift+P');
      if (!await page.value('!!quickSwitcher')) return false;
      await page.send('Input.insertText', { text: title });
      await page.enter();
      return true;
    },
    // Someone who clicks and goes on typing at once. The letters are for that session, or lost while it starts.
    async openThenType(page, { s, at }) {
      const id = await wanted(page, s);
      const wasRunning = await page.value(`(${RUNNING})(${JSON.stringify(id)})`) && isStarted(id);
      if (ends(id) || !await click(page, `${rowOf(id)} .session-summary`)) return false;
      const { terminal, layer } = await keyboard(page);
      if (layer || !terminal) return true; // it is on its way: what has the keyboard now is a rule's business
      const text = `now${word(at)}`;
      if (terminal === id && wasRunning) typing.expected[id] = (typing.expected[id] || '') + text + '\r';
      else typing.maybe[id] = `${text}\r`;
      await letters(page, text);
      await page.enter();
      return true;
    },
    type: (page, { at }) => typeHere(page, `word${word(at)}`),
    say: (page, { text }) => typeHere(page, text.replace(/ /g, '')),
    /** Something happens in a session that runs, whichever has the screen. Few of all do, so one of those is taken. */
    async background(page, { s, text }) {
      const running = await page.value(`[...openSessions.keys()].filter(${RUNNING})`);
      return running.length > 0 && sayTo(running[s % running.length], text);
    },
    /** Another program goes on with the session, or Claude does: its transcript grows. */
    async write(page, { s, at }) {
      const { id, project } = SESSIONS[s];
      const file = path.join(run.home, '.claude', 'projects', encodeProjectPath(run[project]), `${id}.jsonl`);
      if (!fs.existsSync(file)) return false; // deleted: nobody goes on with it
      fs.appendFileSync(file, JSON.stringify({ type: 'user', sessionId: id, cwd: run[project], timestamp: new Date().toISOString(), message: { role: 'user', content: `And number ${at}?` } }) + '\n');
      return true;
    },
    async stop(page, { from, answer }) {
      const id = await page.value('activeSessionId');
      if (!id || !await click(page, from === 'row' ? `${rowOf(id)} .session-stop-btn` : '#terminal-stop-btn')) return false;
      // One that rests at an empty prompt is stopped without a question (stop-undo.js).
      if (answer === 'yes' || !await comes(page, '.app-dialog', 10)) noteStopped(id);
      await answerQuestion(page, answer);
      return true;
    },
    async rename(page, { s, end, at }) {
      const { id } = SESSIONS[s];
      if (!await click(page, `${rowOf(id)} .session-summary`, { count: 2 })) return false;
      if (!await page.value('document.activeElement.matches(".session-rename-input")')) return true; // the first click has opened it
      await page.send('Input.insertText', { text: `Name ${word(at)}` });
      if (end === 'Enter') await page.enter();
      else if (end === 'Escape') await page.escape();
      else if (end === 'click') await click(page, '#terminals');
      return true;
    },
    pin: (page, { s }) => inRowMenu(page, SESSIONS[s].id, 'Pin', 'Unpin'),
    unread: (page, { s }) => inRowMenu(page, SESSIONS[s].id, 'Mark as'),
    /** One that runs, for the others have no such entry. */
    async aside(page, { s, until }) {
      const id = runningOne(s);
      if (!id) return false;
      if (until === 'back') return inRowMenu(page, id, 'Bring back');
      if (!await inRowMenu(page, id, 'Set aside')) return false;
      for (let i = 0; i < 20 && !await page.value('!!document.querySelector(".sa-box")'); i++) await sleep(25);
      if (until === 'Escape') await page.escape();
      else if (until === 'news') await clickNth(page, '.sa-choice', await page.value('document.querySelectorAll(".sa-choice").length - 1'));
      else await page.enter();
      return true;
    },
    /** Claude starts an agent in the background, or the ones it has end: lines of its transcript. */
    async agents(page, { s, end, at }) {
      const id = runningOne(s);
      if (!id || (end && !agents.get(id)?.length)) return false;
      const { project } = SESSIONS.find((one) => one.id === id);
      const file = path.join(run.home, '.claude', 'projects', encodeProjectPath(run[project]), `${id}.jsonl`);
      const write = (entry) => fs.appendFileSync(file, JSON.stringify({ sessionId: id, cwd: run[project], timestamp: new Date().toISOString(), ...entry }) + '\n');
      if (end) {
        for (const agent of agents.get(id)) write({ type: 'queue-operation', operation: 'enqueue', content: `<task-notification>\n<task-id>${agent}</task-id>\n<status>completed</status>\n</task-notification>` });
        agents.delete(id);
        return true;
      }
      const agentId = `a${String(at).padStart(15, '0')}`;
      write({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: `toolu_${at}`, name: 'Agent', input: { description: `Look ${at}`, prompt: 'Look', run_in_background: true } }] } });
      write({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `toolu_${at}`, content: 'Launched.' }] }, toolUseResult: { isAsync: true, status: 'async_launched', agentId, description: `Look ${at}` } });
      agents.set(id, [...(agents.get(id) || []), agentId]);
      return true;
    },
    async archive(page, { s, undo }) {
      if (!await click(page, `${rowOf(SESSIONS[s].id)} .session-archive-btn`)) return false;
      for (let i = 0; i < 6 && !await page.value('!!document.querySelector(".app-dialog")'); i++) await sleep(50);
      const { id } = SESSIONS[s];
      if (isStarted(id)) noteStopped(id, false); // one that rests is stopped without a question
      if (await page.value('!!document.querySelector(".app-dialog")')) await answerQuestion(page, 'yes');
      // One that was archived already is only taken out by that button, and runs on.
      if (isAlive(id) && await page.value(`!!sessionMap.get(${JSON.stringify(id)})?.archived`)) noteStopped(id);
      if (undo) { await sleep(150); await click(page, '#status-bar-note button'); }
      return true;
    },
    async search(page, { text }) {
      if (!await click(page, '#search-input')) return false;
      await page.key('a', { code: 'KeyA', keyCode: 65, modifiers: 2 });
      await page.send('Input.insertText', { text });
      return true;
    },
    async clearSearch(page, { how }) {
      if (how === 'button') return click(page, '#search-clear');
      return (await keyboard(page)).search && press(page, 'Esc');
    },
    async filter(page, { label }) {
      if (!await choose(page, VIEW_MENU, label)) return false;
      await press(page, 'Esc'); // it opens again for the next tick
      // A line behind "More": the first one closed only that part.
      return await page.value(`!!document.querySelector('.ctx-menu')`) ? press(page, 'Esc') : true;
    },
    grid: (page, { how }) => (how === 'key' ? press(page, 'Ctrl+Shift+G') : choose(page, VIEW_MENU, 'Session grid')),
    async card(page, { n, twice }) {
      const id = await page.value(`(() => { const cards = [...document.querySelectorAll('.grid-card')]; return cards.length ? cards[${n} % cards.length].dataset.sessionId : null; })()`);
      return !!id && click(page, `.grid-card[data-session-id="${id}"] .grid-card-name`, { count: twice ? 2 : 1 });
    },
    // What the menu of the drag handle does.
    async move(page, { to }) {
      const other = windows().find((p) => p !== page);
      if (to === 'new' ? windows().length >= mostWindows : !other) return false;
      const target = to === 'new' ? null : await other.value('myWindowId');
      return page.value(`(() => { const id = activeSessionId; if (!id || !openSessions.has(id) || openSessions.get(id).closed) return false; moveSessionTo(id, ${target}); return true; })()`);
    },
    newWindow: (page) => (windows().length >= mostWindows ? false : choose(page, VIEW_MENU, 'New window')),
    async closeWindow(page) {
      if (windows().length < 2) return false; // the last one ends the app
      page.leaving = Date.now();
      page.send('Page.close').catch(() => {});
      return true;
    },
    reopenWindow: async (page) => windows().length < mostWindows && await page.value('document.querySelector("#status-bar-note button")?.textContent === "Open the window again"') && click(page, '#status-bar-note button'),
    async reload(page) { page.send('Page.reload').catch(() => {}); await sleep(100); return true; },
    view: (page, step) => VIEWS[step.view](page, step),
    async leave(page, { how }) {
      if (how === 'sessions') return click(page, '.sidebar-tab[data-tab="sessions"]');
      return press(page, 'Esc');
    },
    async resize(page, { width, height }) {
      const id = await page.value('myWindowId');
      return inMain(`(() => { const w = BrowserWindow.fromId(${id}); if (w) w.setSize(${width}, ${height}); return !!w; })()`);
    },
    async zoom(page, { by }) {
      const id = await page.value('myWindowId');
      return inMain(`(() => { const w = BrowserWindow.fromId(${id}); if (w) w.webContents.zoomLevel = ${by} ? Math.max(-1, Math.min(2, w.webContents.zoomLevel + ${by} / 2)) : 0; return !!w; })()`);
    },
    async key(page, { key }) {
      if (/Shift\+[NO]$/.test(key) && windows().length >= mostWindows) return false;
      await press(page, key);
      if (key.startsWith('Ctrl+Shift+')) await sleep(150); // what it opens is read first, and is seen before anybody types on
      return true;
    },
    async tab(page, { times, back }) {
      for (let i = 0; i < times; i++) await press(page, back ? 'Shift+Tab' : 'Tab');
      return true;
    },
    async back(page, { by }) {
      const at = { x: 500, y: 300 }, button = by < 0 ? 'back' : 'forward';
      await mouse(page, 'mousePressed', at, { button, clickCount: 1 });
      await mouse(page, 'mouseReleased', at, { button, clickCount: 1 });
      return true;
    },
    async newSession(page, { p, plain }) {
      if (await countOpen() >= mostOpen) return false;
      const n = await page.value(`[...document.querySelectorAll('#sidebar-content .project-header')].findIndex((h) => h.textContent.includes(${JSON.stringify(PROJECTS[p])}))`);
      if (n < 0) return false;
      const id = await page.value(`[...document.querySelectorAll('#sidebar-content .project-header')][${n}].id`);
      return await click(page, `#sidebar-content #${id} .project-new-btn`) && click(page, `.new-session-popover .popover-option${plain ? '-terminal' : ''}`);
    },
    projectTab: async (page, { n }) => await onProject(page) && clickNth(page, '.ws-tab', n),
    projectRow: async (page, { n }) => await onProject(page) && clickNth(page, '.pane-session .pane-title', n),
    async sidebar(page) { return await click(page, '#sidebar-collapse-btn') || click(page, '#sidebar-expand-btn'); },
    async pause(page, { ms }) { await sleep(ms); return true; },
  };

  Object.assign(STEPS, createFeatures({ run, inMain, typing, promised, tools: { click, clickNth, choose, pick, press, letters, inRowMenu, mouse, answerQuestion, onProject, countOpen, noteChoice, sayTo, runningOne, place: PLACE, VIEW_MENU, MOST_OPEN: mostOpen } }));
  const { comes, isThere, insert, all, button } = STEPS.tools;
  delete STEPS.tools;
  Object.assign(STEPS, createDay({ run, inMain, typing, promised, quit, startAgain, slow,
    tools: { click, clickNth, choose, pick, press, letters, inRowMenu, answerQuestion, sayTo, runningOne, isThere, comes, insert, all, button, VIEW_MENU, windows, noteStopped, isAlive, isDeaf } }));

  Object.assign(STEPS, createKept({ run, promised,
    tools: { click, clickNth, choose, pick, press, inRowMenu, answerQuestion, runningOne, isThere, comes, insert, all, countOpen, VIEW_MENU, MOST_OPEN: mostOpen, windows, isStarted, noteStopped, mayEndSoon, isAlive, isDeaf, hear, crash, gone } }));

  Object.assign(STEPS, createGitHands({ run, repo, promised, tools: { click, clickNth, choose, pick, mouse, isThere, comes, insert, all, button, answerQuestion } }));
  Object.assign(STEPS, createDeskHands({ run, inMain, typing, promised,
    tools: { click, clickNth, pick, press, letters, sayTo, runningOne, isThere, comes, insert, button, windows, isStarted, noteStopped, isAlive, hear, crash, gone, mostWindows, MOST_OPEN: mostOpen, countOpen } }));

  Object.assign(STEPS, createCardHands({ run, steps: STEPS, tools: { click, choose, press, inRowMenu, mouse, isThere, comes, isStarted, noteStopped, isAlive, rowOf, VIEW_MENU } }));

  const { forget } = STEPS;
  delete STEPS.forget;

  /** What lies over the page keeps the mouse from it: who wanted something behind it closes it and tries again. */
  async function act(page, step) {
    const acted = await STEPS[step.kind](page, step);
    if (acted || !await page.value('!!document.querySelector(KEY_LAYERS)')) return acted;
    if (await page.value('!!document.querySelector(".app-dialog, .quit-question")')) await sleep(DIALOG_GUARD_MS);
    await page.escape();
    await sleep(50);
    // What lay there can have gone by itself: a session that starts takes the place of its field.
    const now = (await keyboard(page)).terminal;
    if (now) typing.anything.set(now, Date.now());
    return STEPS[step.kind](page, step);
  }

  return { do: act, click, keyboard, sayTo, forget };
}

module.exports = { createHands, MOST_OPEN };
