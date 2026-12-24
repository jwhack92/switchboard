'use strict';

// What the random user does between the windows and with what stands at a prompt: a file that
// changes on disk while it is open or edited, a session that is moved, reloaded or loses its window
// with a line half typed, the quick switcher for everything it finds, a message taken to another
// session, a text put at the prompt of one, the turns that failed told to go on, a session that is
// stopped at rest and brought back, and a word typed into a card of the grid.
//
// EDITORS is what the open files of a window show; judgeEditors compares it with the disk, and
// judgeMarks looks that what was typed into a file is somewhere (test/random-user-git.test.js).

const fs = require('fs');
const path = require('path');
const { encodeProjectPath } = require('../../encode-project-path');
const { sleep } = require('../smoke/app');
const { word, SESSIONS } = require('./steps');

const ERROR = 'API Error: Connection error.';
const FILES = ['notes.md', 'two words.md', 'docs/a.md'];
const plain = (text) => text.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');

/**
 * For the page: { editors: the texts on screen, [{ path, text, base, notice }], unsaved: every text that is typed and
 * not saved, also of a file that is not open, and of a page that has gone }.
 */
const EDITORS = `(() => ({
  editors: [...ViewerPanel.all].filter((panel) => panel.editorView && panel._doc && panel.editorView.dom.getClientRects().length && !panel._readOnly && !panel._options.tail && !panel._options.notUtf8)
    .map((panel) => ({ path: panel.filePath, text: panel.getContent(), base: panel._doc.base, notice: panel.notice.kind })),
  unsaved: [...unsavedTexts().map((one) => one.text), ...Object.entries(localStorage).filter(([key]) => /draft|typed/i.test(key)).map(([, value]) => value)],
}))()`;

/** read(path): the text on the disk, or null. */
function judgeEditors(window, editors, read) {
  const found = [];
  for (const { path: file, text, base, notice } of editors) {
    const disk = read(file);
    if (disk === null) continue; // that it is gone is said, and the text stays
    const name = path.basename(file);
    if (text === base && text !== plain(disk)) found.push({ rule: 'a file shows an old text', text: `window ${window}: ${name} shows ${JSON.stringify(text.slice(-60))}, and on the disk it ends in ${JSON.stringify(disk.slice(-60))}` });
    else if (text !== base && base !== plain(disk) && !['changed', 'refused'].includes(notice)) found.push({ rule: 'a change on disk is not said', text: `window ${window}: ${name} was changed under what is typed in it` });
  }
  return found;
}

/** marks: Map of a word that was typed into a file -> the file. One that has come to the disk is taken out: it is saved. texts: of the disk. unsaved: of all windows. isBinned(file): it went to the bin, and the question before said that its unsaved text goes too. */
function judgeMarks(marks, texts, unsaved, isBinned = () => false) {
  const isThere = (mark) => unsaved.some((text) => text.includes(mark));
  for (const [mark, file] of [...marks]) if (texts.some((text) => text.includes(mark)) || (!isThere(mark) && isBinned(file))) marks.delete(mark);
  return [...marks].filter(([mark]) => !isThere(mark))
    .map(([mark, file]) => ({ rule: 'what was typed is gone', text: `"${mark}" was typed into ${path.basename(file)}, and is neither on the disk nor in a window` }));
}

function createDeskHands({ run, inMain, typing, promised, tools }) {
  const { click, clickNth, pick, press, letters, sayTo, runningOne, isThere, comes, insert, button, windows, isStarted, noteStopped, isAlive, hear, crash, gone, mostWindows, MOST_OPEN, countOpen } = tools;
  const say = JSON.stringify;
  const fault = (rule, text) => ({ found: [{ rule, text }] });
  async function until(ask, ms = 8000) {
    for (const from = Date.now(); Date.now() - from < ms; await sleep(60)) if (await ask()) return true;
    return false;
  }
  const pageOf = async (id) => { for (const page of windows()) if (await page.value(`openSessions.has(${say(id)}) && !openSessions.get(${say(id)}).closed && !openSessions.get(${say(id)}).opening`).catch(() => false)) return page; return null; };
  /** What stands at its prompt, without blanks, or null when it shows none. */
  const boxOf = (page, id) => page.value(`(() => { try { return window.PromptScreen.promptBox(handoffScreenRead(${say(id)})); } catch { return null; } })()`).catch(() => null);
  const isMine = (id) => SESSIONS.some((one) => one.id === id) && isStarted(id);
  /** The session on screen here with the keyboard in it, at a prompt in a box. */
  async function atBox(page, isEmpty = true) {
    let id = await page.value('sessionOnScreen()');
    if (!isMine(id)) {
      // Whoever wants to type goes to a session of this window first.
      const mine = (await page.value('[...openSessions].filter(([, e]) => !e.closed && !e.opening).map(([id]) => id)')).filter(isMine);
      if (!mine.length || !await click(page, `#sidebar-content .session-item[data-session-id="${mine[0]}"] .session-summary`)) return null;
      [id] = mine;
      await until(() => page.value(`document.activeElement === openSessions.get(${say(id)})?.terminal.textarea`), 1500);
    }
    if (!isMine(id) || await page.value(`!!document.querySelector(KEY_LAYERS) || document.activeElement !== openSessions.get(${say(id)})?.terminal.textarea`)) return null;
    if (await boxOf(page, id) === null) await sayTo(id, 'box');
    return await until(async () => { const box = await boxOf(page, id); return isEmpty ? box === '' : box !== null; }, 3000) ? id : null;
  }
  /** Enter for what the user has typed there. */
  async function sayEnter(page, id) {
    typing.expected[id] = (typing.expected[id] || '') + '\r';
    await page.value(`(window.api.sendInput(${say(id)}, '\\r'), 1)`);
  }
  /** Enter for what the app has put there. */
  async function enterAt(page, id) {
    typing.anything.set(id, Date.now());
    await page.value(`(window.api.sendInput(${say(id)}, '\\r'), 1)`);
  }
  const note = (page) => page.value('document.querySelector(".copy-note")?.textContent || ""').catch(() => '');
  /** The notes from before are not the answer to what is done next. */
  const noNotes = () => Promise.all(windows().map((page) => page.value('(document.querySelectorAll(".copy-note").forEach((el) => el.remove()), 1)').catch(() => 0)));
  /** The menu of the terminal, with the keyboard. */
  async function terminalMenu(page) {
    await page.key('F10', { keyCode: 121, modifiers: 8 });
    return comes(page, '.ctx-menu', 10);
  }
  /** The session a row of a menu means: names can be the same, and then it can be any of them. */
  const named = (page, label) => page.value(`[...new Set([...sessionSignals.keys(), ...openSessions.keys()])].filter((id) => (sessionNameOf(id) || 'New session') === ${say(label)})`);
  /** A row behind an entry of the menu that is open. Answers its name. */
  async function behind(page, label, n) {
    const found = await page.value(`(() => {
      const item = [...document.querySelectorAll('.ctx-item:not(.disabled)')].find((el) => el.querySelector('.ctx-label').textContent === ${say(label)});
      if (!item) return null;
      item._openSub();
      const rows = [...document.querySelectorAll('.ctx-submenu .ctx-item:not(.disabled)')];
      document.querySelectorAll('[data-random-user]').forEach((el) => el.removeAttribute('data-random-user'));
      const row = rows[${n} % rows.length];
      row?.setAttribute('data-random-user', '');
      return row?.querySelector('.ctx-label').textContent || null;
    })()`);
    return found;
  }

  // --- Files ---

  const marks = promised.marks;
  const pathOf = (rel) => path.join(run.project, rel);
  async function openIt(page, { where, n }) {
    const rel = FILES[n % FILES.length];
    if (!fs.existsSync(pathOf(rel))) return null; // moved by hand, or in the bin
    if (await page.value('!!document.querySelector(KEY_LAYERS)')) return null;
    if (where === 'panel') {
      const id = await page.value('sessionOnScreen()');
      if (!id) return null;
      await page.value(`(openFileInPanel(${say(id)}, ${say(pathOf(rel))}), 1)`);
    } else {
      await page.value(`(clickTab('projects'), selectProject(${say(run.projectId)}, { tab: 'files' }), 1)`);
      if (!await comes(page, '.ws-file-row', 40)) return null;
      await page.value(`(openFileInProjectEditor(selectedProject(), ${say(rel)}, { allowExternal: true }), 1)`);
    }
    const at = where === 'panel' ? '#file-panel .cm-content' : '#ws-editor .cm-content';
    const isIt = `[...ViewerPanel.all].some((panel) => panel.editorView?.dom.getClientRects().length && panel.filePath.replace(/\\\\/g, '/').endsWith(${say('/' + rel)}))`;
    return await until(() => page.value(isIt), 5000) && await comes(page, at) ? { rel, file: pathOf(rel), at, isIt } : null;
  }
  const dirty = (page, rel) => page.value(`[...ViewerPanel.all].some((panel) => panel.editorView?.dom.getClientRects().length && panel.filePath.replace(/\\\\/g, '/').endsWith(${say('/' + rel)}) && panel.isDirty())`);
  function changeOutside(file, at) {
    promised.replaced(fs.readFileSync(file, 'utf8'));
    fs.writeFileSync(file, `The boat of ${path.basename(file)} was painted ${word(at)}.\n`);
  }

  const steps = {
    async file(page, { act, where, n, end, at }) {
      if (act === 'under') {
        const file = pathOf(FILES[n % FILES.length]);
        if (!fs.existsSync(file)) return false;
        changeOutside(file, at);
        return true;
      }
      if (act === 'notice') {
        const pressed = await page.value(`(() => { const all = [...document.querySelectorAll('.viewer-notice-action')].filter((el) => el.getClientRects().length); const el = all[${n} % all.length]; return el ? { name: el.textContent, path: [...ViewerPanel.all].find((panel) => panel.notice.el.contains(el))?.filePath } : null; })()`);
        // "Load the file" gives up what was typed there: only its Undo has it.
        if (pressed?.name === 'Load the file') for (const [mark, file] of marks) if (file === pressed.path) marks.delete(mark);
        // "Save my text" puts it over what somebody else wrote there.
        if (pressed?.name === 'Save my text' && fs.existsSync(pressed.path)) promised.replaced(fs.readFileSync(pressed.path, 'utf8'));
        return !!pressed && clickNth(page, '.viewer-notice-action', n);
      }
      const open = await openIt(page, { where, n });
      if (!open || act === 'open') return !!open;
      if (!await click(page, open.at) || !await page.value('!!document.activeElement?.closest(".cm-editor")')) return false;
      const mark = `mark${word(at)}x`;
      await insert(page, ` ${mark} `);
      if (!await page.value(`[...ViewerPanel.all].some((panel) => panel.editorView && panel.getContent().includes(${say(mark)}))`)) return false; // it is only shown
      marks.set(mark, open.file);
      if (act === 'type') return true;
      if (end === 'both') changeOutside(open.file, at); // Claude writes it in the same moment
      if (!fs.existsSync(open.file)) return true;
      const before = fs.readFileSync(open.file, 'utf8');
      promised.replaced(before);
      await page.key('s', { code: 'KeyS', keyCode: 83, modifiers: 2 });
      const isRefused = () => page.value('[...document.querySelectorAll(".viewer-notice")].some((el) => el.getClientRects().length && /^Not saved|changed on disk/.test(el.textContent.trim()))');
      if (!await until(async () => fs.readFileSync(open.file, 'utf8').includes(mark) || await isRefused())) return fault('a file is not saved', `"${mark}" was typed into ${open.rel} and saved, and nothing says why it is not on the disk`);
      if (end === 'both' && !await isRefused() && !fs.readFileSync(open.file, 'utf8').includes(`painted ${word(at)}`)) return fault('a file was written over', `what was written into ${open.rel} from outside is gone, and nobody was asked`);
      if (await isRefused()) return true;
      return await until(async () => !await dirty(page, open.rel), 3000) ? true : fault('a saved file is not said', `${open.rel} is saved, and still shown as not saved`);
    },

    /** Half a line at the prompt, and the session goes elsewhere or its page goes: the line is still there, once, and Enter sends it. */
    async halfTyped(page, { how, send, at }) {
      const id = await atBox(page);
      if (!id) return false;
      const text = `half${word(at)}`;
      typing.expected[id] = (typing.expected[id] || '') + text;
      await letters(page, text);
      if (!await until(async () => await boxOf(page, id) === text, 3000)) return true; // what became of it is judged by what its program got
      const other = windows().find((one) => one !== page);
      if (how === 'other' && !other) how = 'reload';
      if (how === 'new' && windows().length >= mostWindows) how = 'view';
      if (how === 'window' && !other) how = 'view';
      if (how === 'other' || how === 'new') await page.value(`(moveSessionTo(${say(id)}, ${how === 'new' ? null : await other.value('myWindowId')}), 1)`);
      else if (how === 'reload') { await page.value('window.randomUserOld = true'); await page.send('Page.reload'); await page.waitFor('the page that was loaded again', '!window.randomUserOld && document.readyState === "complete" && typeof projectsLoadedOnce !== "undefined" && projectsLoadedOnce', 20000); } else if (how === 'crash') page = await crash(page);
      else if (how === 'window') { page.leaving = Date.now(); page.send('Page.close').catch(() => {}); if (!await gone(page)) return false; } else { await page.value(`(clickTab('stats'), 1)`); await sleep(100); await click(page, '.sidebar-tab[data-tab="sessions"]'); }
      await hear();
      if (!isAlive(id)) return true; // its window was its place, and that is a rule of its own
      let where = null;
      if (!await until(async () => { await hear(); where = await pageOf(id); return !!where; }, how === 'window' ? 3000 : 10000)) {
        if (how !== 'window') return fault('a session is in no window', `${id} was on screen, and after ${how} no window has it`);
        [where] = windows();
        await click(where, `#sidebar-content .session-item[data-session-id="${id}"] .session-summary`);
        if (!await until(async () => await pageOf(id) === where, 10000)) return true;
      }
      let now = null;
      if (!await until(async () => (now = await boxOf(where, id)) === text, 6000)) return isStarted(id) ? fault('what was typed is gone', `"${text}" stood at the prompt, and after ${how} there is ${say(now)}`) : true;
      if (send) await sayEnter(where, id);
      return true;
    },

    /** Everything the switcher finds, by the keys alone. */
    async switcher(page, { query, down, end, s }) {
      if (await page.value('!!document.querySelector(KEY_LAYERS)')) return false;
      const had = await page.value('sessionOnScreen()');
      await press(page, 'Ctrl+Shift+P');
      if (!await comes(page, '.quick-switch', 10)) return false;
      const { id } = SESSIONS[s];
      const text = query === 'id' ? id : query;
      await insert(page, text);
      await sleep(query === 'gate' ? 500 : 60);
      for (let i = 0; i < down; i++) await page.key('ArrowDown', { keyCode: 40 });
      const row = await page.value(`(() => { const el = document.getElementById(document.querySelector('.quick-switch-input').getAttribute('aria-activedescendant')); return el ? { kind: el.className, name: el.querySelector('.quick-switch-name').textContent } : null; })()`);
      const chosen = await page.value('document.querySelectorAll(".quick-switch-row.chosen, .quick-switch-row.selected, .quick-switch-row[aria-selected=true]").length');
      if (row && chosen !== 1) return fault('the switcher marks another number of rows', `${chosen} rows are marked`);
      const starts = !row || /is-project/.test(row?.kind) || !/is-(action|setting)/.test(row?.kind);
      const isTooMany = (starts && await countOpen() >= MOST_OPEN) || (/window/i.test(row?.name) && windows().length >= mostWindows) || /^Stop scheduled|^Start Set|^Set /.test(row?.name);
      if (end === 'Escape' || !row || isTooMany) {
        // One that is just opening, from the step before, comes on screen by itself.
        const now = await page.value('activeSessionId && [...openSessions.values()].every((e) => !e.opening) ? sessionOnScreen() : null');
        await page.escape();
        if (!await until(async () => !await isThere(page, '.quick-switch'), 1000)) return fault('no way out', 'Escape does not close the switcher');
        return now && now === had && await page.value('sessionOnScreen()') !== now ? fault('the switcher leads elsewhere', `Escape led from ${now} to another session`) : true;
      }
      if (/^Next messages/.test(row.name)) await page.value('window.randomUserNext = sessionOnScreen()'); // whose list is on screen then (AGREES in newest.js)
      if (row.name === 'Stop this session' && had && isStarted(had)) noteStopped(had, false);
      if (end === 'click') await click(page, '.quick-switch-row[aria-selected=true]'); else await page.key('Enter', { keyCode: 13, text: '\r', ...(end === 'Ctrl' && { modifiers: 2, text: undefined }) });
      if (query !== 'id' || down) { await sleep(200); return true; }
      const isShown = async () => { for (const one of windows()) if (await one.value(`sessionOnScreen() === ${say(id)}`).catch(() => false)) return true; return false; };
      return await until(isShown, 12000) ? true : fault('the switcher leads elsewhere', `${id} was chosen, and is on no screen`);
    },

    /** "Take my last message to": it stands at the other prompt, once, and is not sent. */
    async takeBack(page, { n, stops, send, at }) {
      const id = await atBox(page);
      if (!id) return false;
      const text = `take ${word(at)}`;
      await sleep(1700); // the stand-in writes a message down when its turn is over, and one from before would be the last
      await sayTo(id, stops ? text : 'turns');
      if (stops) {
        // A turn that goes on, and its message in the transcript, as Claude Code writes it.
        writeTo(id, 'user', text);
        await sayTo(id, 'until esc');
      } else await sayTo(id, text);
      if (!await until(() => page.eval(`window.api.sessionLastTyped(${say(id)}).then((got) => got?.text === ${say(text)})`).catch(() => false), 6000)) return false;
      for (const other of SESSIONS) if (other.id !== id && isStarted(other.id)) { const where = await pageOf(other.id); if (where && await boxOf(where, other.id) === null) await sayTo(other.id, 'box'); }
      await sleep(300);
      if (await page.value(`sessionOnScreen() !== ${say(id)}`) || !await terminalMenu(page)) return false;
      const name = await behind(page, 'Stop, and take my last message to', n) || await behind(page, 'Take my last message to', n);
      if (!name) { await page.escape(); return false; }
      const to = (await named(page, name)).filter((one) => one !== id);
      for (const one of to) promised.command(text, one);
      typing.anything.set(id, Date.now() + 15000); // the Esc that stops it goes there last
      await noNotes();
      if (!await click(page, '[data-random-user]')) return false;
      let said = '';
      if (!await until(async () => { for (const one of windows()) { said = await note(one); if (/prompt of|Nothing was typed|clipboard|cannot be|No message|too long/.test(said)) return true; } return false; }, 25000)) return fault('nobody says where a message went', `"${text}" was taken to "${name}"`);
      if (!said.startsWith('At the prompt of')) return true;
      if (!await until(async () => { await hear(); return to.some((one) => promised.came(text, one)); }, 4000)) return fault('a message did not arrive', `the note says "${said}", and the program of "${name}" did not get "${text}"`);
      const target = to.find((one) => promised.came(text, one));
      const where = await pageOf(target);
      if (send && where) await enterAt(where, target);
      return true;
    },

    /** "Put at the prompt of": the selected text goes to another session of this window, and is not sent. */
    async putAt(page, { n, from, send }) {
      const id = await atBox(page, false);
      if (!id) return false;
      if (from === 'file') {
        await page.value(`(openFileInPanel(${say(id)}, ${say(path.join(run.harbor, 'README.md'))}), 1)`);
        if (!await comes(page, '#file-panel-viewer .viewer-more-btn', 40)) return false;
        const before = await boxOf(page, id);
        await noNotes();
        if (before === null || !await click(page, '#file-panel-viewer .viewer-more-btn')) return false;
        typing.anything.set(id, Date.now() + 5000); // the path is written as its program reads it
        if (!await pick(page, 'Put at the prompt')) return false;
        let now = null;
        if (!await until(async () => { now = await boxOf(page, id); return !!now?.includes('README.md') || /Nothing|not/.test(await note(page)); }, 6000)) return fault('nothing came to the prompt', `after "Put at the prompt" of README.md there is ${say(now)}`);
        if (send) await enterAt(page, id);
        return true;
      }
      const text = await page.value(`(() => {
        const { terminal } = openSessions.get(${say(id)}), { active } = terminal.buffer;
        const rows = Array.from({ length: terminal.rows }, (_, y) => y).filter((y) => /[a-z]{3}/i.test(active.getLine(active.viewportY + y)?.translateToString(true) || ''));
        if (!rows.length) return '';
        const y = active.viewportY + rows[${n} % rows.length];
        terminal.select(0, y, active.getLine(y).translateToString(true).length);
        const got = terminal.getSelection();
        return got ? PromptText.bracketedPaste(got).replace(/^\\x1b\\[200~|\\x1b\\[201~$/g, '') : '';
      })()`);
      if (!text || !await terminalMenu(page)) return false;
      const name = await behind(page, 'Put at the prompt of', n);
      if (!name) { await page.escape(); return false; }
      const to = (await named(page, name)).filter((one) => one !== id);
      for (const one of to) promised.command(text, one);
      await noNotes();
      if (!await click(page, '[data-random-user]')) return false;
      if (!await until(async () => /^At the prompt|^Nothing was typed|went wrong/.test(await note(page)), 25000)) return fault('nobody says where a text went', `"${text}" was put at the prompt of "${name}"`);
      if (!(await note(page)).startsWith('At the prompt')) return true;
      if (!await until(async () => { await hear(); return to.some((one) => promised.came(text, one)); }, 4000)) return fault('a text did not arrive', `${say(text)} is said to be at the prompt of "${name}"`);
      const target = to.find((one) => promised.came(text, one)), where = await pageOf(target);
      if (send && where) await enterAt(where, target);
      return true;
    },

    /** The network was gone: the turns of two sessions fail, and one click tells them to go on, each once. */
    async goOn(page, { s, end }) {
      const ids = [...new Set([runningOne(s), runningOne(s + 1)])].filter(Boolean);
      for (const id of ids) {
        if (!await sayTo(id, 'box') || !await sayTo(id, 'busy') || !await until(() => page.value(`!!sessionSignals.get(${say(id)})?.busy`), 3000)) continue;
        writeTo(id, 'user', 'Go on with it');
        writeTo(id, 'assistant', [{ type: 'text', text: ERROR }], { isApiErrorMessage: true });
        await sleep(200);
        await sayTo(id, 'idle');
      }
      const failed = () => page.value(`[...sessionSignals].filter(([, signals]) => signals.failed).map(([id]) => id)`);
      if (!ids.length || !await until(async () => (await failed()).length > 0, 6000)) return false;
      if (await page.value('!!document.querySelector(KEY_LAYERS)')) return false;
      await press(page, 'Ctrl+Shift+S');
      if (!await comes(page, '.wa-view', 20)) return false;
      if (end === 'Escape' || !await until(() => isThere(page, '.wa-bar .gg-btn'), 3000)) { await page.escape(); return true; }
      for (const id of await failed()) promised.command('continue', id);
      if (!await button(page, '.wa-bar', 'Continue')) return true;
      if (end === 'twice') await button(page, '.wa-bar', 'Continue');
      if (!await until(() => page.value(`/goes to/.test(document.querySelector('.wa-count')?.textContent) || !!document.getElementById('status-bar-note')?.textContent.startsWith('Nothing was sent')`), 5000)) return true; // they went on meanwhile
      if (end !== 'nothing') await page.escape();
      return true;
    },

    /** One that rests at an empty prompt is stopped without a question, and Undo starts it again. */
    async stopUndo(page, { undo }) {
      const id = await atBox(page);
      if (!id || await page.value(`!StopUndo.mayStop || !!sessionSignals.get(${say(id)})?.busy`)) return false;
      if (!await click(page, '#terminal-stop-btn')) return false;
      if (await comes(page, '.app-dialog', 10)) { await page.escape(); return true; } // it does something, and is asked about
      noteStopped(id);
      if (!await until(async () => { await hear(); return !isAlive(id); }, 15000)) return true; // that it runs on is a rule of its own
      if (!undo) return true;
      if (!await until(() => page.value(`document.querySelector('#status-bar-note button')?.textContent === 'Undo' && /^Stopped/.test(document.getElementById('status-bar-note').textContent)`), 2000)) return true; // another line came
      if (!await click(page, '#status-bar-note button')) return true;
      if (await until(async () => { await hear(); return isStarted(id) && !!await pageOf(id); }, 15000)) return true;
      return fault('Undo puts back something else', `${id} was stopped and brought back, and does not run`);
    },

    /** A word typed into a card of the grid is for that session. */
    async cardType(page, { n, at }) {
      if (!await page.value('gridViewActive') && !(await press(page, 'Ctrl+Shift+G') && await until(() => page.value('gridViewActive'), 2000))) return false;
      const id = await page.value(`(() => { const ids = [...gridCards.keys()].filter((id) => { const e = openSessions.get(id); return e && !e.closed && !e.opening; }); return ids[${n} % ids.length] || null; })()`);
      if (!isMine(id) || !await click(page, `.grid-card[data-session-id="${id}"] .grid-card-name`)) return false;
      if (!await until(() => page.value(`document.activeElement === openSessions.get(${say(id)})?.terminal.textarea`), 1500)) return fault('a card does not take the keyboard', `after a click on it, it is in ${await page.value('document.activeElement?.className')}`);
      const text = `card${word(at)}`;
      typing.expected[id] = (typing.expected[id] || '') + text + '\r';
      await letters(page, text);
      await page.enter();
      return true;
    },
  };

  function writeTo(id, kind, content, more) {
    const { project } = SESSIONS.find((one) => one.id === id) || {};
    if (!project) return;
    fs.appendFileSync(path.join(run.home, '.claude', 'projects', encodeProjectPath(run[project]), `${id}.jsonl`), JSON.stringify({ type: kind, sessionId: id, cwd: run[project], timestamp: new Date().toISOString(), message: { role: kind, content }, ...more }) + '\n');
  }
  return steps;
}

module.exports = { createDeskHands, judgeEditors, judgeMarks, EDITORS };
