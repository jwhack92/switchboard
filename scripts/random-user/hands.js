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

const MOST_OPEN = 9; // sessions that run at the same time: each is a program of its own
const DIALOG_GUARD_MS = 650; // an answer sooner than this is taken for a slip (dialogs.js)
const rowOf = (id) => `#sidebar-content .session-item[data-session-id="${id}"]`;
const START_KEYS = /^Ctrl\+Shift\+[MT]$/; // each starts a program at once
const RUNNING = `(id) => { const e = openSessions.get(id); return !!e && !e.closed && !e.opening && !e.openFailure; }`;

/** Where the element can be clicked now, or null when it is not there or something covers it. */
const PLACE = `(selector) => {
  const el = document.querySelector(selector);
  if (!el || !el.getClientRects().length || el.disabled) return null;
  el.scrollIntoView({ block: 'nearest' });
  const box = el.getBoundingClientRect();
  return { x: box.left + Math.min(box.width / 2, 200), y: box.top + box.height / 2 };
}`;

// Of the buttons that the step `button` finds.
const NOT_PRESSED = 'archive|delete|remove|quit|restart|install|update|close window|close the window|all sessions in|hide worktree|dictat|voice|developer|report';

/** run: { harbor, ..., home }. inMain(expression): runs it in the main process. */
function createHands({ run, inMain, typing, isStarted, openPrograms, noteStopped, windows }) {
  const mouse = (page, type, at, more) => page.send('Input.dispatchMouseEvent', { type, ...at, ...more });

  async function click(page, selector, { count = 1 } = {}) {
    const js = JSON.stringify(selector);
    let at = await page.value(`(${PLACE})(${js})`);
    if (!at) return false;
    await mouse(page, 'mouseMoved', at); // some buttons only show under the pointer
    at = await page.value(`(() => { const at = (${PLACE})(${js}); return at && document.querySelector(${js}).contains(document.elementFromPoint(at.x, at.y)) ? at : null; })()`);
    if (!at) return false;
    for (let i = 1; i <= count; i++) {
      await mouse(page, 'mousePressed', at, { button: 'left', clickCount: i });
      await mouse(page, 'mouseReleased', at, { button: 'left', clickCount: i });
    }
    return true;
  }

  /** Of those that are on screen: number n, counted round. */
  async function clickNth(page, selector, n, options) {
    const found = await page.value(`(() => {
      const all = [...document.querySelectorAll(${JSON.stringify(selector)})].filter((el) => el.getClientRects().length && !el.disabled);
      document.querySelectorAll('[data-random-user]').forEach((el) => el.removeAttribute('data-random-user'));
      if (all.length) all[${n} % all.length].setAttribute('data-random-user', '');
      return all.length > 0;
    })()`);
    return found && click(page, '[data-random-user]', options);
  }

  /** What has the keyboard: { terminal: its session, or null, layer, covered }. */
  const keyboard = (page) => page.value(`(() => {
    const at = document.activeElement;
    const found = [...openSessions].find(([, e]) => e.terminal.textarea === at);
    return { terminal: found ? found[0] : null, running: !!found && (${RUNNING})(found[0]), field: isTextEditingTarget(at) && !found, search: at === searchInput,
      layer: !!document.querySelector(KEY_LAYERS) };
  })()`);

  async function press(page, name) {
    const { key, ...more } = parseKey(name);
    const { terminal, layer } = await keyboard(page);
    // The terminal gets it, or the app takes it. No other session may hear of it.
    if (terminal && !layer) typing.anything.set(terminal, Date.now());
    // Enter and the like can lead to a session that is just coming on screen, and the key is over by then.
    await page.key(key, more);
    // Something can close, or the list be drawn again, just before the key: then it is for the terminal. A
    // key that closes something itself went down there, and what a session still gets of it is a fault.
    const to = await page.value('window.randomUserKeyTo || null').catch(() => null);
    if (to) typing.anything.set(to, Date.now());
    return true;
  }

  async function letters(page, text) {
    for (const ch of text) await page.key(ch, { code: `Key${ch.toUpperCase()}`, keyCode: ch.toUpperCase().charCodeAt(0), text: ch });
  }

  const countOpen = async () => (await Promise.all(windows().map((page) => page.value('activePtyIds.size').catch(() => 0)))).reduce((a, b) => Math.max(a, b), 0);

  /** Session number s, or one that runs when one more program would be too many. */
  async function wanted(page, s) {
    const { id } = SESSIONS[s];
    if (isStarted(id) || await countOpen() < MOST_OPEN) return id;
    const running = SESSIONS.map((one) => one.id).filter(isStarted);
    return running.length ? running[s % running.length] : id;
  }

  async function answerQuestion(page, answer) {
    if (answer === 'later') return;
    for (let i = 0; i < 20 && !await page.value('!!document.querySelector(".app-dialog")'); i++) await sleep(25);
    if (!await page.value('!!document.querySelector(".app-dialog")')) return;
    await sleep(DIALOG_GUARD_MS);
    if (answer === 'yes') await page.enter(); else await page.escape();
  }

  /** Until the page says yes, but not long: what does not come is passed over. */
  async function until(page, expression, ms = 700) {
    for (const from = Date.now(); Date.now() - from < ms; await sleep(30)) if (await page.value(expression)) return true;
    return false;
  }

  /** Puts the row on screen when a search has left it out, or it is behind "Older" or "show all". */
  async function reveal(page, id) {
    const js = JSON.stringify(rowOf(id));
    const seen = `!!document.querySelector(${js})?.getClientRects().length`;
    if (await page.value(seen)) return true;
    if (!await page.value(`!!document.querySelector(${js})`) && await page.value('activeTab === "sessions" && !!searchInput.value') && await click(page, '#search-clear')) {
      if (await until(page, seen)) return true;
    }
    if (!await page.value(`!!document.querySelector(${js})`)) {
      if (!await click(page, '.older-fold-head.collapsed') || !await until(page, `!!document.querySelector(${js})`)) return false;
      if (await page.value(seen)) return true;
    }
    const line = await page.value(`document.querySelector(${js})?.closest('.sessions-older')?.previousElementSibling.id`);
    return !!line && await click(page, `#${line}`) && page.value(seen);
  }

  const menuItems = '.ctx-menu .ctx-item:not(.disabled)';
  /** The item of the open menu that begins so. */
  async function choose(page, label) {
    if (!await until(page, '!!document.querySelector(".ctx-menu")')) return false;
    const n = await page.value(`[...document.querySelectorAll('${menuItems}')].filter((el) => el.getClientRects().length).findIndex((el) => (el.querySelector('.ctx-label') || el).textContent.trim().startsWith(${JSON.stringify(label)}))`);
    return n >= 0 && clickNth(page, menuItems, n);
  }

  async function rowMenu(page, id, item) {
    if (!await reveal(page, id)) return false;
    await click(page, `${rowOf(id)} .session-summary`, { count: 0 }); // the pointer goes there: the buttons show under it
    return await click(page, `${rowOf(id)} .session-more-btn`) && choose(page, item);
  }

  /** Session number s when it runs, else one that does. */
  function runningOne(s) {
    const { id } = SESSIONS[s];
    const ids = openPrograms().map(({ sessionId }) => sessionId);
    return ids.includes(id) || !ids.length ? id : ids[s % ids.length];
  }
  const isFull = async () => await countOpen() >= MOST_OPEN;
  const allStarted = () => { for (const { sessionId } of openPrograms()) typing.anything.set(sessionId, Date.now()); };
  /** The project of the run, on the Projects tab, at one of its tabs. */
  async function projectAt(page, tab) {
    if (!await viaTab('projects')(page)) return false;
    await sleep(80);
    if (!await page.value('!!document.querySelector(".ws-tab")?.getClientRects().length') && !await click(page, '#projects-content .proj-row')) return false;
    await until(page, '!!document.querySelector(".ws-tab")?.getClientRects().length');
    return click(page, `.ws-tab[data-tab="${tab}"]`);
  }
  async function filesOpen(page) {
    const list = '!!document.querySelector("#file-panel-browser")?.getClientRects().length';
    if (await page.value(list)) return true;
    if (!await page.value('!!document.querySelector("#file-panel.open")') && !await click(page, '.fp-files-btn')) return false;
    if (await until(page, list, 300)) return true;
    // A file is in front: the list is the tab beside it.
    const n = await page.value('[...document.querySelectorAll("#file-panel-tabs .fp-tab")].findIndex((el) => el.querySelector(".fp-tab-name").textContent === "Files")');
    return n >= 0 && await clickNth(page, '#file-panel-tabs .fp-tab', n) && until(page, list);
  }

  /** The app takes this as typed into a session that is not on screen. */
  async function sayTo(id, text) {
    if (!isStarted(id)) return false;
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
    if (!terminal || !running || layer || !isStarted(terminal)) return false;
    typing.expected[terminal] = (typing.expected[terminal] || '') + text + '\r';
    await letters(page, text.replace(/ /g, ''));
    await page.enter();
    return true;
  }

  const headerNumber = (page, p) => page.value(`[...document.querySelectorAll('#sidebar-content .project-header')].filter((el) => el.getClientRects().length).findIndex((h) => h.textContent.includes(${JSON.stringify(PROJECTS[p])}))`);
  /** A button inside of one of these that shows only while the pointer is there. */
  async function hoverAndClick(page, selector, n, inside) {
    if (!await clickNth(page, selector, n, { count: 0 })) return false;
    const id = await page.value('document.querySelector("[data-random-user]")?.id');
    return !!id && click(page, `#${id} ${inside}`);
  }

  const viaTab = (name) => (page) => click(page, `.sidebar-tab[data-tab="${name}"]`);
  const VIEWS = {
    settings: (page) => click(page, '#global-settings-btn'),
    help: (page) => press(page, 'Ctrl+Shift+H'),
    stats: viaTab('stats'),
    processes: (page) => click(page, '#process-view-btn'),
    files: (page) => click(page, '.fp-files-btn'),
    messages: (page, { s }) => rowMenu(page, SESSIONS[s].id, 'View messages'),
    git: (page) => click(page, '#terminal-history-btn'),
    changed: (page) => click(page, '#session-files-btn'),
    switcher: (page) => press(page, 'Ctrl+Shift+P'),
    prompts: (page) => press(page, 'Ctrl+Shift+E'),
    answers: (page) => press(page, 'Ctrl+Shift+A'),
    recent: (page) => press(page, 'Ctrl+Shift+L'),
    projects: viaTab('projects'),
    plans: viaTab('plans'),
    memory: viaTab('memory'),
    project: async (page) => await viaTab('projects')(page) && (await sleep(100), click(page, '#projects-content .proj-row')),
    projectSettings: async (page, { s }) => await hoverAndClick(page, '#sidebar-content .project-header', s, '.project-more-btn') && choose(page, 'Project settings'),
    newDialog: async (page, { s }) => await hoverAndClick(page, '#sidebar-content .project-header', s, '.project-new-btn') && click(page, '.new-session-popover .popover-option:nth-child(2)'),
  };

  const STEPS = {
    async open(page, { s, how }) {
      const id = await wanted(page, s);
      if (how !== 'switcher') return await reveal(page, id) && click(page, `${rowOf(id)} .session-summary`);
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
      if (!await reveal(page, id) || !await click(page, `${rowOf(id)} .session-summary`)) return false;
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
    background: (page, { s, text }) => sayTo(runningOne(s), text),
    /** Another program goes on with the session, or Claude does: its transcript grows. */
    async write(page, { s, at }) {
      const { id, project } = SESSIONS[s];
      const file = path.join(run.home, '.claude', 'projects', encodeProjectPath(run[project]), `${id}.jsonl`);
      fs.appendFileSync(file, JSON.stringify({ type: 'user', sessionId: id, cwd: run[project], timestamp: new Date().toISOString(), message: { role: 'user', content: `And number ${at}?` } }) + '\n');
      return true;
    },
    async stop(page, { from, answer }) {
      const id = await page.value('activeSessionId');
      if (from === 'row' && id) { await reveal(page, id); await click(page, `${rowOf(id)} .session-summary`, { count: 0 }); }
      if (!id || !await click(page, from === 'row' ? `${rowOf(id)} .session-stop-btn` : '#terminal-stop-btn')) return false;
      if (answer === 'yes') noteStopped(id);
      await answerQuestion(page, answer);
      return true;
    },
    async rename(page, { s, end, at }) {
      const { id } = SESSIONS[s];
      if (!await reveal(page, id) || !await click(page, `${rowOf(id)} .session-summary`, { count: 2 })) return false;
      if (!await page.value('document.activeElement.matches(".session-rename-input")')) return true; // the first click has opened it
      await page.send('Input.insertText', { text: `Name ${word(at)}` });
      if (end === 'Enter') await page.enter();
      else if (end === 'Escape') await page.escape();
      else if (end === 'click') await click(page, '#terminals');
      return true;
    },
    async rowMenu(page, { s, item }) {
      if (/Fork|Resume/.test(item) && await isFull()) return false;
      return await rowMenu(page, SESSIONS[s].id, item) || (await page.value('!!document.querySelector(".ctx-menu")') && press(page, 'Esc'));
    },
    async archive(page, { s, undo }) {
      if (!await reveal(page, SESSIONS[s].id)) return false;
      await click(page, `${rowOf(SESSIONS[s].id)} .session-summary`, { count: 0 });
      if (!await click(page, `${rowOf(SESSIONS[s].id)} .session-archive-btn`)) return false;
      await sleep(50);
      if (await page.value('!!document.querySelector(".app-dialog")')) { noteStopped(SESSIONS[s].id); await answerQuestion(page, 'yes'); }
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
    async viewMenu(page, { item, n }) {
      if (!await click(page, '#view-menu-btn') || !await choose(page, item)) return false;
      // It opens again after a tick. Some look at the list then, some close it.
      if (n) { await sleep(50); await press(page, 'Esc'); }
      return true;
    },
    older: (page) => click(page, '.older-fold-head'),
    grid: async (page, { how }) => (how === 'key' ? press(page, 'Ctrl+Shift+G') : await click(page, '#view-menu-btn') && choose(page, 'Session overview')),
    async card(page, { n, twice }) {
      const id = await page.value(`(() => { const cards = [...document.querySelectorAll('.grid-card')]; return cards.length ? cards[${n} % cards.length].dataset.sessionId : null; })()`);
      return !!id && click(page, `.grid-card[data-session-id="${id}"] .grid-card-name`, { count: twice ? 2 : 1 });
    },
    // What the menu of the drag handle does.
    async move(page, { to }) {
      const other = windows().find((p) => p !== page);
      if (to === 'new' ? windows().length > 2 : !other) return false;
      const target = to === 'new' ? null : await other.value('myWindowId');
      return page.value(`(() => { const id = activeSessionId; if (!id || !openSessions.has(id) || openSessions.get(id).closed) return false; moveSessionTo(id, ${target}); return true; })()`);
    },
    newWindow: (page) => (windows().length > 2 ? false : click(page, '#view-menu-btn').then((open) => open && choose(page, 'New window'))),
    async closeWindow(page) {
      if (windows().length < 2) return false; // the last one ends the app
      page.leaving = Date.now();
      page.send('Page.close').catch(() => {});
      return true;
    },
    reopenWindow: async (page) => await page.value('document.querySelector("#status-bar-note button")?.textContent === "Open the window again"') && click(page, '#status-bar-note button'),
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
      if (/Shift\+[NO]$/.test(key) && windows().length > 2) return false;
      if (START_KEYS.test(key) && await isFull()) return false;
      return press(page, key);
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
      if (await countOpen() >= MOST_OPEN) return false;
      const n = await headerNumber(page, p);
      return n >= 0 && await hoverAndClick(page, '#sidebar-content .project-header', n, '.project-new-btn') && click(page, `.new-session-popover .popover-option${plain ? '-terminal' : ''}`);
    },
    projectTab: (page, { n, clear }) => (clear ? projectAt(page, ['overview', 'plan', 'files', 'git', 'settings'][n % 5]) : clickNth(page, '.ws-tab', n)),
    projectRow: async (page, { n, clear }) => (!clear || await projectAt(page, 'overview')) && clickNth(page, '.pane-session .pane-title', n),
    async sidebar(page) { return await click(page, '#sidebar-collapse-btn') || click(page, '#sidebar-expand-btn'); },
    async startField(page, { p, end, at }) {
      if (await isFull()) return false;
      const inText = 'document.activeElement?.matches(".start-box-text")';
      await press(page, 'Ctrl+Shift+B');
      if (!await until(page, inText)) return false;
      await page.send('Input.insertText', { text: `start${word(at)}` });
      if (p !== null) {
        await page.key('Tab', { keyCode: 9 });
        if (await until(page, 'document.activeElement?.matches(".start-box-folder-name")')) {
          await page.send('Input.insertText', { text: PROJECTS[p] });
          await page.enter();
          await until(page, inText);
        }
      }
      if (end === 'key') return press(page, 'Ctrl+Shift+B');
      if (end === 'Escape') return press(page, 'Esc');
      if (end === 'click') return clickNth(page, '.start-box-start', 0);
      if (end !== 'nothing') await page.key('Enter', { keyCode: 13, modifiers: end === 'Enter' ? 0 : 2 });
      return true;
    },
    scratch: async (page, { how }) => !await isFull() && (how === 'key' ? press(page, 'Ctrl+Shift+T') : click(page, '#new-tmp-btn')),
    nextToIt: async (page) => !await isFull() && press(page, 'Ctrl+Shift+M'),
    /** A right click somewhere in the terminal on screen, and one of its items. */
    async terminalMenu(page, { x, y, select, n, end }) {
      const box = await page.value(`(() => {
        const at = openSessions.get(activeSessionId)?.terminal.element?.querySelector('.xterm-screen');
        if (!at?.getClientRects().length) return null;
        const { left, top, width, height } = at.getBoundingClientRect();
        const to = { x: left + ${x} * width, y: top + ${y} * height };
        return at.closest('.xterm').contains(document.elementFromPoint(to.x, to.y)) ? to : null;
      })()`);
      if (!box) return false;
      const active = await page.value('activeSessionId');
      typing.anything.set(active, Date.now()); // the menu pastes, and a program can want the mouse
      if (select) {
        await mouse(page, 'mousePressed', box, { button: 'left', clickCount: 1 });
        const end = { x: box.x + (x < 0.5 ? 90 : -90), y: box.y };
        await mouse(page, 'mouseMoved', end, { button: 'left', buttons: 1 });
        await mouse(page, 'mouseReleased', end, { button: 'left', clickCount: 1 });
      }
      const at = select ? { x: box.x + (x < 0.5 ? 20 : -20), y: box.y } : box;
      for (const type of ['mousePressed', 'mouseReleased']) await mouse(page, type, at, { button: 'right', clickCount: 1 });
      if (!await until(page, '!!document.querySelector(".ctx-menu")')) return true; // the program has the mouse
      if (end === 'Escape') return press(page, 'Esc');
      const label = await page.value(`(() => { const all = [...document.querySelectorAll('${menuItems}')]; return all.length ? all[${n} % all.length].textContent : ''; })()`);
      if (/^Put at/.test(label)) allStarted(); // the one it names
      if (!await clickNth(page, menuItems, n)) return press(page, 'Esc');
      if (/^Put at/.test(label)) { await sleep(60); return await clickNth(page, '.ctx-submenu .ctx-item:not(.disabled)', n) || press(page, 'Esc'); }
      return true;
    },
    async away(page, { n, end }) {
      await press(page, 'Ctrl+Shift+S');
      if (!await until(page, '!!document.querySelector(".wa-view") && !document.querySelector(".wa-count").textContent.startsWith("Looking")')) return true;
      if (end === 'Escape') return press(page, 'Esc');
      if (end === 'click') await clickNth(page, '.wa-view button', n);
      return true;
    },
    /** One of the questions, answered from the list. Only those who asked may get a key. */
    async answer(page, { n, end, at }) {
      let ids = await page.value('idsNeedingYou()');
      if (!ids.length) {
        if (!await sayTo(runningOne(at % SESSIONS.length), at % 2 ? 'permit' : 'permittwice')) return false;
        await until(page, 'idsNeedingYou().length > 0', 1500);
        ids = await page.value('idsNeedingYou()');
      }
      await press(page, 'Ctrl+Shift+A');
      if (!await until(page, '!!document.querySelector(".ao-card")')) return true;
      if (end === 'Escape') return press(page, 'Esc');
      if (end === 'open') return clickNth(page, '.ao-open', n);
      await sleep(DIALOG_GUARD_MS);
      for (const id of ids) typing.anything.set(id, Date.now());
      return await clickNth(page, '.ao-choice', n) || press(page, 'Esc');
    },
    async findInFiles(page, { text, n }) {
      if (!await filesOpen(page)) return false;
      await page.value('document.querySelector("#file-panel-browser .file-browser-list")?.focus()');
      await page.key('f', { code: 'KeyF', keyCode: 70, modifiers: 2 });
      if (!await until(page, 'document.activeElement?.matches(".ff-input")')) return false;
      await page.key('a', { code: 'KeyA', keyCode: 65, modifiers: 2 });
      await page.send('Input.insertText', { text });
      await until(page, '!!document.querySelector(".ff-row")');
      for (let i = 0; i < n; i++) await page.key('ArrowDown', { keyCode: 40 });
      if (n && await page.value('document.activeElement?.matches(".ff-input")')) await page.enter();
      return true;
    },
    async openFile(page, { n }) {
      if (!await filesOpen(page)) return false;
      await until(page, '!!document.querySelector("#file-panel-browser [role=option]")');
      return clickNth(page, '#file-panel-browser [role="option"]', n);
    },
    async editFile(page, { at }) {
      if (!await click(page, '#file-panel-viewer .cm-content')) return false;
      if (await page.value('document.activeElement?.matches("#file-panel-viewer .cm-content")')) await page.send('Input.insertText', { text: `note${word(at)} ` });
      return true;
    },
    async fileTab(page, { n, close, answer }) {
      if (!await clickNth(page, close ? '.fp-tab .fp-tab-close' : '.fp-tab', n)) return false;
      if (close) await answerQuestion(page, answer);
      return true;
    },
    fileButton: (page, { n }) => clickNth(page, '#file-panel .viewer-toolbar button, #file-panel .crumb', n),
    /** A note with a drawing in it, as its preview. */
    async diagram(page) {
      const id = await page.value('activeSessionId && openSessions.has(activeSessionId) ? activeSessionId : null');
      if (!id || !await page.value(`(() => { void openFileInPanel(${JSON.stringify(id)}, ${JSON.stringify(path.join(run.harbor, 'NOTES.md'))}); return true; })()`)) return false;
      await until(page, '!!document.querySelector("#file-panel-viewer .viewer-toolbar")?.getClientRects().length');
      if (await page.value('!!document.querySelector("#file-panel-viewer .markdown-preview")?.getClientRects().length')) return true;
      return await click(page, '#file-panel-viewer .viewer-toolbar button[title*="review"]') || true;
    },
    async gitTab(page, { n }) {
      if (!await projectAt(page, 'git')) return false;
      await until(page, '!!document.querySelector("#ws-body button")');
      return await clickNth(page, '#ws-body :is(button, [tabindex="0"], summary)', n) || true;
    },
    /** A saved prompt goes to the session on screen, or into the field that has the keyboard. */
    async prompt(page, { n, blank, end }) {
      const active = await page.value('activeSessionId');
      await press(page, 'Ctrl+Shift+E');
      if (!await until(page, '!!document.querySelector(".sp-list .sp-row")')) return true;
      for (let i = 0; i < n; i++) await page.key('ArrowDown', { keyCode: 40 });
      if (end === 'Escape') return press(page, 'Esc');
      if (end === 'nothing') return true;
      if (active) typing.anything.set(active, Date.now());
      await page.key('Enter', { keyCode: 13, modifiers: end === 'Enter' ? 0 : 2 });
      if (await until(page, 'document.activeElement?.matches(".sp-form input")', 250)) {
        await page.send('Input.insertText', { text: blank });
        if (active) typing.anything.set(active, Date.now());
        await page.enter();
      }
      return true;
    },
    /** The page of the scheduled tasks, and a button of it. */
    async schedule(page, { n, end }) {
      if (await isFull()) return false;
      if (!await clickNth(page, '#sidebar-content .project-schedule-btn', 0) || !await choose(page, 'All scheduled tasks')) return false;
      await until(page, '!!document.querySelector(".sr-item button")');
      return end === 'Escape' ? press(page, 'Esc') : clickNth(page, '.sr-view button', n);
    },
    async newSchedule(page, { p, end, at }) {
      const n = await headerNumber(page, p);
      if (n < 0 || !await hoverAndClick(page, '#sidebar-content .project-header', n, '.project-more-btn') || !await choose(page, 'Create scheduled task')) return false;
      if (!await until(page, '!!document.getElementById("sd-name")')) return true;
      if (!await click(page, '#sd-name')) return true;
      await page.send('Input.insertText', { text: `Round ${word(at)}` });
      if (!await click(page, '#sd-prompt')) return true;
      await page.send('Input.insertText', { text: 'walk the pier' });
      if (end === 'Escape') await press(page, 'Esc');
      else await page.key('Enter', { keyCode: 13, modifiers: 2 });
      return true;
    },
    /** Chromium hands the drag to this run, and not to the system. */
    async dragFolder(page, { from, to, after, end }) {
      const spots = await page.value(`[...document.querySelectorAll('#sidebar-content > .project-group')].map((group) => {
        const at = group.querySelector('.project-header').getBoundingClientRect(), box = group.getBoundingClientRect();
        return { x: at.left + 30, y: at.top + at.height / 2, top: box.top, bottom: box.bottom };
      }).filter((at) => at.y > 0 && at.y < innerHeight - 30)`);
      if (spots.length < 2) return false;
      const start = spots[from % spots.length], goal = spots[to % spots.length];
      const over = { x: goal.x, y: after ? Math.min(goal.bottom - 2, await page.value('innerHeight') - 30) : goal.top + 2 };
      if (!await page.value(`!!document.elementFromPoint(${start.x}, ${start.y})?.closest('.project-header')`)) return false;
      await page.send('Input.setInterceptDrags', { enabled: true });
      try {
        const begun = new Promise((resolve) => { page.onEvent = (method, params) => { if (method === 'Input.dragIntercepted') resolve(params.data); }; setTimeout(resolve, 600); });
        await mouse(page, 'mouseMoved', start);
        await mouse(page, 'mousePressed', start, { button: 'left', clickCount: 1 });
        for (const by of [4, 10, 16]) await mouse(page, 'mouseMoved', { x: start.x + by, y: start.y + 2 }, { button: 'left', buttons: 1 });
        const data = await begun;
        page.onEvent = null;
        if (data) {
          const drag = (type, at) => page.send('Input.dispatchDragEvent', { type, ...at, data });
          await drag('dragEnter', start);
          await drag('dragOver', over);
          await drag(end === 'drop' ? 'drop' : 'dragCancel', over);
        }
        await mouse(page, 'mouseReleased', end === 'drop' ? over : start, { button: 'left', clickCount: 1 });
      } finally {
        page.onEvent = null;
        await page.send('Input.setInterceptDrags', { enabled: false });
      }
      return true;
    },
    async look(page, { to }) {
      if (!await click(page, '#global-settings-btn') || !await until(page, '!!document.getElementById("sv-look")?.getClientRects().length')) return false;
      await page.value(`(() => { const el = document.getElementById('sv-look'); el.value = '${to}'; el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      return click(page, '#sv-save-btn');
    },
    /** Any button there is, but not one that leaves the run without its sessions, its windows or its app. */
    async button(page, { n }) {
      const label = await page.value(`(() => {
        document.querySelectorAll('[data-random-user]').forEach((el) => el.removeAttribute('data-random-user'));
        const top = [...document.querySelectorAll(KEY_LAYERS)].at(-1) || document;
        const words = (el) => [el.textContent.trim(), el.title, el.getAttribute('aria-label'), el.className].filter((s) => typeof s === 'string').join(' ');
        const no = new RegExp(${JSON.stringify(NOT_PRESSED)}, 'i');
        const all = [...top.querySelectorAll('button, [role="button"], .ctx-item, [role="tab"], summary')].filter((el) => el.getClientRects().length && !el.disabled && !no.test(words(el)));
        if (!all.length) return null;
        const el = all[${n} % all.length];
        el.setAttribute('data-random-user', '');
        return words(el);
      })()`);
      if (label === null) return false;
      if (/new|start|fork|resume|scratch|terminal|run|open|claude|again/i.test(label) && await isFull()) return false;
      if (/window/i.test(label) && windows().length > 2) return false;
      if (/paste|put|send|prompt|answer|choice|accept|reject|run|effort|ultracode|handoff|compact/i.test(label)) allStarted();
      if (!await click(page, '[data-random-user]')) return false;
      page.pressed = label.replace(/\s+/g, ' ').slice(0, 60);
      return true;
    },
    /** Under the rows, or on the scroll bar, with either button: no reason to lose the keyboard. */
    async besideRows(page, { right }) {
      const at = await page.value(`(() => { const { right, bottom } = sidebarContent.getBoundingClientRect(); return [[100, 5], [15, 150], [3, 5]].map(([x, y]) => ({ x: right - x, y: bottom - y })).find((at) => document.elementFromPoint(at.x, at.y) === sidebarContent) || null; })()`);
      if (!at) return false;
      for (const type of ['mousePressed', 'mouseReleased']) await mouse(page, type, at, { button: right ? 'right' : 'left', clickCount: 1 });
      return true;
    },
    async pause(page, { ms }) { await sleep(ms); return true; },
  };

  // --- The way there ---

  const IN_LIST = ['open', 'openThenType', 'rename', 'rowMenu', 'archive', 'older', 'viewMenu', 'newSession', 'newSchedule', 'schedule', 'dragFolder', 'search', 'scratch'];
  const AT_TERMINAL = ['type', 'say', 'stop', 'terminalMenu', 'prompt', 'openFile', 'editFile', 'fileTab', 'fileButton', 'findInFiles', 'diagram', 'move', 'nextToIt'];
  const PAGES = ['view', 'button', 'gitTab', 'projectTab', 'projectRow', 'away', 'answer', 'startField'];
  const TERMINAL_SEEN = `!!activeSessionId && (${RUNNING})(activeSessionId) && !!openSessions.get(activeSessionId).element.getClientRects().length`;

  const STARTS = ['newSession', 'startField', 'scratch', 'nextToIt', 'schedule'];
  /** One more would be too many: the user ends one that is not on screen first. */
  async function makeRoom(page, at) {
    const ids = openPrograms().map(({ sessionId }) => sessionId);
    const shown = await Promise.all(windows().map((one) => one.value('activeSessionId').catch(() => null)));
    const spare = ids.filter((id) => !shown.includes(id));
    if (!spare.length) return;
    const id = spare[at % spare.length];
    noteStopped(id);
    await page.value(`void window.api.stopSession(${JSON.stringify(id)})`);
    for (let i = 0; i < 40 && await isFull(); i++) await sleep(50);
  }

  /** What a user does who sees that something is in the way: close it, go to the list, open a session, click into its terminal. */
  async function clearTheWay(page, { kind, at }) {
    if (!IN_LIST.includes(kind) && !AT_TERMINAL.includes(kind) && !PAGES.includes(kind)) return;
    for (let i = 0; i < 4 && await page.value('!!document.querySelector(KEY_LAYERS)'); i++) {
      if (await page.value('!!document.querySelector(".app-dialog, .quit-question")')) await sleep(DIALOG_GUARD_MS);
      await press(page, 'Esc');
      await sleep(30);
    }
    if (STARTS.includes(kind) && await isFull()) await makeRoom(page, at);
    if (PAGES.includes(kind)) return;
    if (await page.value('activeTab !== "sessions" || !!document.querySelector("#settings-viewer")?.getClientRects().length')) await viaTab('sessions')(page);
    if (IN_LIST.includes(kind)) {
      if (!await page.value('!!document.getElementById("search-input").getClientRects().length')) await click(page, '#sidebar-expand-btn');
      return;
    }
    // The grid has no file panel.
    if (await page.value('gridViewActive') && kind !== 'type' && kind !== 'say') { await press(page, 'Ctrl+Shift+G'); await sleep(50); }
    if (!await page.value(TERMINAL_SEEN)) {
      const id = await wanted(page, at % SESSIONS.length);
      if (await reveal(page, id)) await click(page, `${rowOf(id)} .session-summary`);
      await until(page, TERMINAL_SEEN, 1500);
    }
    if (kind === 'editFile' && !await page.value('!!document.querySelector("#file-panel-viewer .cm-content")?.getClientRects().length') && await filesOpen(page)) {
      await until(page, '!!document.querySelector("#file-panel-browser [role=option]")');
      const n = await page.value('[...document.querySelectorAll("#file-panel-browser [role=option]")].filter((el) => el.getClientRects().length).findIndex((el) => /[.](md|js)/.test(el.textContent))');
      if (n >= 0) await clickNth(page, '#file-panel-browser [role="option"]', n);
      await until(page, '!!document.querySelector("#file-panel-viewer .cm-content")?.getClientRects().length');
      return;
    }
    if (['editFile', 'fileButton', 'fileTab'].includes(kind) && !await page.value('!!document.querySelector("#file-panel-tabs .fp-tab")?.getClientRects().length')) {
      await STEPS.openFile(page, { n: at });
      await until(page, '!!document.querySelector("#file-panel-viewer .cm-content")?.getClientRects().length');
    }
    if ((kind === 'type' || kind === 'say') && !(await keyboard(page)).terminal) await click(page, '.terminal-container.visible .xterm-screen');
  }

  return {
    async do(page, step) {
      if (step.clear) await clearTheWay(page, step);
      return STEPS[step.kind](page, step);
    },
    click, keyboard,
  };
}

module.exports = { createHands, MOST_OPEN };
