'use strict';

// What the random user does with the newest features (features.js has the ones before):
// next messages, several attempts, start sets, cloud sessions, the model button, pull
// request checks, "Merge into…", replace in files, editing in a diff, colors, the pages
// Work and Agents, and the settings for another computer.
//
// AGREES is what must hold of them after each step besides the rules of rules.js:
// what a window shows of them is what main has.
//
// Who may get which text is told to `promised` (watch.js). A text that the app puts at
// a prompt for the user to send is known there by how it begins.

const fs = require('fs');
const path = require('path');
const { sleep } = require('../smoke/app');
const { word, SESSIONS, PROJECTS } = require('./steps');

const DIALOG = '.app-dialog';
const LONG = 60; // tries of 50 ms: git, or a program, has to answer first

function createNewest({ run, inMain, promised, tools }) {
  const { click, clickNth, choose, pick, press, inRowMenu, answerQuestion, onProject, countOpen, runningOne, sayTo, VIEW_MENU, MOST_OPEN,
    isThere, comes, insert, all, ctrl, button, onWorktrees } = tools;

  const say = JSON.stringify;
  const ctrlEnter = (page) => page.key('Enter', { keyCode: 13, modifiers: 2 });
  /** Waits until the expression is true in the page. */
  async function until(page, expression, tries = 20) {
    for (let i = 0; i < tries; i++) { if (await page.value(expression)) return true; await sleep(50); }
    return false;
  }
  const put = async (page, selector, text) => { if (!await click(page, selector)) return false; await all(page); await insert(page, text); return true; };
  /** Chooses in a list of the page, as the list of the system does. */
  const select = (page, selector, n) => page.value(`(() => {
    const el = document.querySelector(${say(selector)});
    const free = el ? [...el.options].filter((one) => !one.disabled && one.value !== '\\0other') : [];
    if (!free.length || el.disabled) return false;
    el.value = free[${n} % free.length].value;
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  /** The dialog of a feature, which stays or is left. */
  const leave = async (page, how) => { if (how !== 'later') await page.escape(); return true; };
  /** An entry of the menu beside the +, which only the Sessions tab has. */
  const start = async (page, ...path) => {
    if (await page.value('activeTab !== "sessions"')) await click(page, '.sidebar-tab[data-tab="sessions"]');
    if (!await click(page, '#new-menu-btn')) return false;
    for (const label of path) if (!await pick(page, label)) return false;
    return true;
  };
  const color = async (page, name) => await pick(page, 'Color') && pick(page, name);

  async function onChanges(page) {
    if (!await onProject(page) || !await click(page, '.ws-tab[data-tab="git"]') || !await comes(page, '#git-workspace-changes-tab') || !await click(page, '#git-workspace-changes-tab')) return false;
    return comes(page, '.git-file-row', LONG);
  }

  async function onSettings(page) {
    return await isThere(page, '#sv-carry-export') || (await click(page, '#global-settings-btn') && comes(page, '#sv-carry-export'));
  }

  // A step that needs something nobody has made yet makes it, and a later one goes on with it.
  const steps = {
    async nextMessages(page, { act, s, n, end, at }) {
      if (!await isThere(page, '.nm-box')) {
        const id = runningOne(s);
        if (!id || !await inRowMenu(page, id, 'Next messages') || !await comes(page, '.nm-box')) return false;
        await page.value(`window.randomUserNext = ${say(id)}`);
        // Only in its box a message can be typed, and only with turns one comes after the other.
        if (n < 3) { await sayTo(id, 'box'); await sayTo(id, 'turns'); }
        await until(page, '!!document.querySelector(".nm-state")?.textContent');
      }
      const id = await page.value('window.randomUserNext');
      if (!['add', 'pause', 'undo'].includes(act) && !await isThere(page, '.nm-item')) act = 'add';
      if (act === 'pause' || act === 'send') promised.touched(id);
      if (act === 'pause') return button(page, '.nm-bar', '');
      if (act === 'undo') return await button(page, '.nm-notice', 'Undo') || (await steps.nextMessages(page, { act: 'delete', s, n, end, at }) && await comes(page, '.nm-notice button') && button(page, '.nm-notice', 'Undo'));
      if (act === 'add') {
        const text = `next ${word(at)}`;
        await put(page, '.nm-form textarea', text);
        if (end === 'Escape') return leave(page); // kept as a draft
        promised.next(text, id);
        await ctrlEnter(page);
        // Added, or refused with the text left in the field.
        if (await until(page, `document.querySelector('.nm-form textarea')?.value !== ${say(text)}`)) promised.added(text);
        return true;
      }
      if (act === 'delete') {
        const text = await page.value(`(() => { const rows = [...document.querySelectorAll('.nm-item:not(.nm-editing)')]; return rows.length ? rows[${n} % rows.length].querySelector('.nm-text')?.textContent : null; })()`);
        if (!text) return false;
        // Whatever comes of it: gone from the list it is not lost.
        promised.deleted(text);
        return clickNth(page, '.nm-item:not(.nm-editing) [data-action="delete"]', n);
      }
      if (act === 'edit') {
        if (!await clickNth(page, '.nm-item [data-action="edit"]', n) || !await comes(page, '.nm-editing textarea')) return false;
        if (end === 'nothing') return true;
        await page.escape();
        return true;
      }
      if (!await clickNth(page, `.nm-item [data-action="${act}"]`, n)) return false;
      if (end === 'Escape') { await sleep(100); await page.escape(); }
      return true;
    },

    async attempts(page, { act, n, end, answer, at }) {
      if (!await page.value('Attempts.all().length')) act = 'new';
      if (act === 'new') {
        if (await countOpen() > MOST_OPEN - 2) return false;
        const id = await page.value(`[...document.querySelectorAll('#sidebar-content .project-header')].find((h) => h.textContent.includes('harbor'))?.id || null`);
        if (!id || !await click(page, `#sidebar-content #${id} .project-new-btn`)) return false;
        const found = await page.value(`(() => { const el = [...document.querySelectorAll('.popover-option')].find((one) => one.textContent.includes('Several attempts')); if (el) el.id = 'random-attempts'; return !!el; })()`);
        if (!found || !await click(page, '#random-attempts') || !await comes(page, '.attempts-text')) return false;
        const text = `attempt ${word(at)}`;
        await put(page, '.attempts-text', text);
        if (end === 'Escape' || end === 'nothing') return leave(page, end === 'nothing' && 'later');
        if (!await until(page, '!document.querySelector(".attempts-dialog .add-project-add-btn")?.disabled', LONG)) return leave(page);
        const count = await page.value('Number(document.querySelector(".attempts-count input:checked").value)');
        promised.start(text, count);
        await ctrlEnter(page);
        await until(page, '!document.querySelector(".attempts-dialog")', LONG * 2);
        return true;
      }
      if (act === 'fold') return clickNth(page, '#sidebar-content .attempts-header .project-name', n);
      if (act === 'apart') {
        if (!await clickNth(page, '#sidebar-content .attempts-header .project-more-btn', n) || !await pick(page, 'Take the group apart')) return false;
        await answerQuestion(page, answer);
        return true;
      }
      if (act === 'change') {
        const folder = await page.value(`(() => { const list = Attempts.all().flatMap((task) => task.attempts); return list.length ? list[${n} % list.length].folder : null; })()`);
        if (!folder || !fs.existsSync(folder)) return false;
        fs.writeFileSync(path.join(folder, `attempt ${word(at)}.md`), `attempt ${word(at)}\n`);
        return true;
      }
      if (!await isThere(page, '.at-view') && (!await clickNth(page, '#sidebar-content .attempts-compare-btn', n) || !await comes(page, '.at-column', LONG))) return false;
      if (act === 'compare') return true;
      if (act === 'file') return await comes(page, '.at-file[data-path]', LONG) && clickNth(page, '.at-file[data-path]', n);
      if (act === 'open') return button(page, '.at-column', 'Open session', n);
      if (!await button(page, '.at-column', 'Keep', n)) return false;
      await answerQuestion(page, answer);
      if (answer !== 'yes') return true;
      if (await comes(page, '.wt-clean', LONG) && await comes(page, '.wt-clean-row input', LONG) && end === 'Enter') {
        await click(page, '.wt-clean-row input');
        await button(page, '.wt-clean', 'Remove');
        await until(page, '/Removed/.test(document.querySelector(".wt-clean-note")?.textContent)', LONG);
      }
      if (await isThere(page, '.wt-clean')) await page.escape();
      return true;
    },

    async startSet(page, { act, n, end, at }) {
      const inBox = () => isThere(page, '.start-sets');
      const list = async () => (await isThere(page, '.start-sets [data-do="edit"]')) || (await start(page, 'Start sets', 'Edit sets') && comes(page, '.start-sets'));
      if (act !== 'stop' && act !== 'undo' && !await page.value('StartSets.all().length')) act = 'save';
      if (act === 'save') {
        if (!await start(page, 'Start sets', 'Save as a set') || !await comes(page, '.start-sets-choices')) return false;
        await insert(page, `Set ${word(n)}`);
        if (end === 'nothing') return true;
        if (end === 'Escape') return leave(page);
        await page.enter();
        if (end === 'click') { await sleep(150); if (await inBox()) await button(page, '.start-sets', 'Replace'); }
        return true;
      }
      if (act === 'stop') return click(page, '.start-set-line button');
      if (act === 'undo') return await inBox() ? await button(page, '.start-sets-notice', 'Undo') || (await steps.startSet(page, { act: 'delete', n, end, at }) && await comes(page, '.start-sets-notice button') && button(page, '.start-sets-notice', 'Undo')) : await page.value('/is saved/.test(document.querySelector("#status-bar-note")?.textContent)') && click(page, '#status-bar-note button');
      if (act === 'start') {
        const sets = await page.value('StartSets.all().map((set) => [set.name, set.entries.filter((entry) => !activePtyIds.has(entry.sessionId)).length])');
        if (!sets.length) return false;
        const [name, more] = sets[n % sets.length];
        if (await countOpen() + more > MOST_OPEN + 2) return false;
        return start(page, 'Start sets', name);
      }
      if (!await list()) return false;
      if (act === 'delete') return clickNth(page, '.start-sets [data-do="delete"]', n);
      if (act === 'new') {
        if (!await isThere(page, '.start-sets [data-do="add-new"]') && !(await clickNth(page, '.start-sets [data-do="edit"]', n) && await comes(page, '.start-sets [data-do="add-new"]'))) return false;
        await click(page, '.start-sets [data-do="add-new"]');
        await select(page, '.start-sets [data-do="folder"]', n);
        return click(page, '.start-sets [data-do="add-folder"]');
      }
      if (!await isThere(page, '.start-sets [data-do="name"]') && !await clickNth(page, '.start-sets [data-do="edit"]', n)) return false;
      if (act === 'rename') { await put(page, '.start-sets [data-do="name"]', `Set ${word(at)}`); await (end === 'Escape' ? page.escape() : page.enter()); return true; }
      return clickNth(page, `.start-sets [data-do="${act}"]`, n);
    },

    async cloud(page, { act, n, end, at }) {
      if (act === 'new') {
        if (await countOpen() >= MOST_OPEN || !await start(page, 'New cloud session') || !await comes(page, '#cs-text')) return false;
        await insert(page, `cloud ${word(at)}`);
        if (end === 'nothing' || end === 'Escape') return leave(page, end === 'nothing' && 'later');
        await select(page, '#cs-folder', n);
        await ctrlEnter(page);
        return true;
      }
      if (!await isThere(page, '.cs-view') && (!await choose(page, VIEW_MENU, 'Cloud sessions') || !await comes(page, '.cs-view'))) return false;
      if (act === 'open') return true;
      if (act === 'undo') return await button(page, '.cs-note', 'Undo') || (await steps.cloud(page, { act: 'remove', n, end, at }) && await comes(page, '.cs-note button') && button(page, '.cs-note', 'Undo'));
      if (!await comes(page, '.cs-item', 6)) act = 'link';
      if (act === 'link') {
        if (!await button(page, '.cs-view', 'Add by link') || !await comes(page, '#cs-link')) return false;
        await insert(page, end === 'click' ? 'not a link' : `https://claude.ai/code/session_01${n % 3 ? 'Random' : 'Refused'}${n}`);
        await put(page, '#cs-name', `Cloud ${word(at)}`);
        await page.enter();
        if (end === 'click') { await sleep(100); await page.escape(); }
        return true;
      }
      if (act === 'remove') return button(page, '.cs-item', 'Remove from this list', n);
      if (await countOpen() >= MOST_OPEN) return false;
      if (act === 'attach') {
        if (!await button(page, '.cs-item', 'Attach', n)) return false;
      } else if (!await button(page, '.cs-item', 'Take it over', n)) return false;
      if (!await comes(page, '.cs-dialog #cs-folder', 6)) return true; // it knows the folder
      if (end === 'nothing' || end === 'Escape') return leave(page, end === 'nothing' && 'later');
      await select(page, '.cs-dialog #cs-folder', n);
      return click(page, '.cs-dialog .add-project-add-btn');
    },

    async model(page, { value: [label, line], box, back }) {
      const id = await page.value('activeSessionId');
      if (id && box) await sayTo(id, 'box');
      if (!id || !await comes(page, '#model-btn') || !await click(page, '#model-btn')) return false;
      if (back) return pick(page, 'Take back');
      promised.command(line, id);
      return pick(page, label);
    },

    async pull(page, { act, n }) {
      // Only a gh.exe is started there, and the stand-in is a script: turned on, it would be the user's own that asks GitHub.
      if (process.platform === 'win32') return false;
      if (act === 'on' || act === 'off') { await page.value(`(window.api.mergeSetting('global', { pullChecks: ${act === 'on'} }), true)`); return true; }
      if (!await page.value("!!document.querySelector('.session-pull, .pull-sign')")) return steps.pull(page, { act: 'on' });
      if (act === 'repair') { const id = await page.value('activeSessionId'); if (id) await sayTo(id, 'box'); }
      if (act === 'header' || act === 'repair' ? !await click(page, '#header-pull') : !await clickNth(page, '#sidebar-content .session-pull', n)) return false;
      if (act === 'repair') return pick(page, 'Ask the session');
      return comes(page, '.ctx-menu', 4);
    },

    // The branches of session.js: one fits, one does not.
    async merge(page, { act, n, end }) {
      if (act === 'undo') {
        // In the dialog that has just merged, or later from the list.
        if (!await isThere(page, '.gl-dialog') && await onWorktrees(page) && await button(page, '.wt-landed', 'Undo', n)) return true;
        return await button(page, '.gl-dialog', 'Undo') || (await steps.merge(page, { act: 'merge', n: 0, end: 'nothing' }) && button(page, '.gl-dialog', 'Undo'));
      }
      if (!await isThere(page, '.gl-dialog') && !(await onWorktrees(page) && await button(page, '.wt', act === 'ask' || n === 1 ? 'Merge berth/kept' : n < 5 ? 'Merge berth/ready' : 'Merge ', n) && await comes(page, '.gl-dialog'))) return false;
      await until(page, '!/^Looking/.test(document.querySelector(".gl-status")?.textContent)', LONG);
      // The main folder has a file that is not committed, and takes no merge.
      if (act === 'merge' && /^(Nothing can be merged now|Choose)/.test(await page.value('document.querySelector(".gl-status")?.textContent || ""'))) {
        await page.value(`(() => { const el = document.querySelector('.gl-dialog select'); if (![...el.options].some((one) => one.value === 'berth/plain')) return; el.value = 'berth/plain'; el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
        await until(page, '!/^Looking/.test(document.querySelector(".gl-status")?.textContent)', LONG);
      }
      if (act === 'open') return leave(page, end === 'nothing' && 'later');
      if (act === 'more') return select(page, '.gl-add', n);
      if (act === 'into') return select(page, '.gl-dialog select', n);
      if (act === 'ask') return await countOpen() < MOST_OPEN && button(page, '.gl-dialog', 'Ask a session');
      if (!await button(page, '.gl-dialog .add-project-actions', 'Merge')) return false;
      if (end === 'click') return leave(page); // while it runs: how it ended is said then
      await until(page, '!/^Merging/.test(document.querySelector(".gl-status")?.textContent)', LONG * 2);
      return end === 'nothing' ? true : leave(page);
    },

    // Only "boat" and "ship", for each other: by that watch.js knows the files again.
    async replace(page, { act, n, back, answer }) {
      if (!await onProject(page) || !await click(page, '.ws-tab[data-tab="files"]') || !await comes(page, '.ws-files .ff-input')) return false;
      if (act === 'undo') return await click(page, '.ws-files .ff-undo') || (await steps.replace(page, { act: 'one', n: 0, back }) && await comes(page, '.ws-files .ff-undo') && click(page, '.ws-files .ff-undo'));
      const [old, now] = back ? ['ship', 'boat'] : ['boat', 'ship'];
      if (!await put(page, '.ws-files .ff-input', old)) return false;
      if (!await isThere(page, '.ws-files .ff-by')) { await ctrl(page, 'h'); if (!await comes(page, '.ws-files .ff-by')) return false; }
      if (!await put(page, '.ws-files .ff-by', now)) return false;
      if (act === 'look') return true;
      await comes(page, '.ws-files .ff-line', LONG);
      if (act === 'one') {
        if (n % 2 && !await clickNth(page, '.ws-files .ff-line', n)) return true;
        if (n % 2) return true;
        await page.enter();
        await page.enter();
        return true;
      }
      await ctrlEnter(page);
      if (await comes(page, DIALOG, 6)) await answerQuestion(page, answer);
      return true;
    },

    async editDiff(page, { act, end, at }) {
      if (act === 'undo') {
        const taken = '/^Took back/.test(document.querySelector("#status-bar-note")?.textContent)';
        return (await page.value(taken) || (await steps.editDiff(page, { act: 'take', end, at }) && await until(page, taken))) && click(page, '#status-bar-note button');
      }
      if (!await isThere(page, '.git-edit .cm-content')) {
        if (!await onChanges(page) || !await click(page, '.git-file-row[title="README.md"]')) return false;
        if (act === 'take') { if (!await comes(page, '.gd-take')) return false; await clickNth(page, '.gd-take', at); await sleep(100); if (await isThere(page, DIALOG)) await answerQuestion(page, 'yes'); return true; }
        if (!await comes(page, '.gd-file button[aria-label="Edit README.md"]') || !await click(page, '.gd-file button[aria-label="Edit README.md"]') || !await comes(page, '.git-edit .cm-content', LONG)) return false;
      }
      if (!await click(page, '.git-edit .cm-content')) return false;
      await insert(page, `typed ${word(at)} `);
      if (end === 'nothing') return true;
      if (end !== 'Escape') await ctrl(page, 's');
      if (end === 'click') return true;
      await sleep(150);
      await page.escape();
      if (await comes(page, DIALOG, 4)) await answerQuestion(page, 'yes');
      return true;
    },

    async color(page, { what, s, p, name }) {
      if (what === 'folder') {
        const id = await page.value(`[...document.querySelectorAll('#sidebar-content .project-header')].find((h) => h.textContent.includes(${say(PROJECTS[p])}))?.id || null`);
        return !!id && await click(page, `#sidebar-content #${id} .project-more-btn`) && color(page, name);
      }
      const { id } = SESSIONS[s];
      // Only a pinned one can have a color.
      if (!await page.value(`!!sessionMap.get(${say(id)})?.starred`) && (!await inRowMenu(page, id, 'Pin') || !await until(page, `!!sessionMap.get(${say(id)})?.starred`))) return false;
      return await click(page, `#sidebar-content .session-item[data-session-id="${id}"] .session-more-btn`) && color(page, name);
    },

    async work(page, { act, s, n }) {
      if (act === 'file') s -= s % 12; // of these it is known that they changed one (session.js)
      if (!await isThere(page, '.wp-view') && (!await inRowMenu(page, SESSIONS[s].id, 'Work of this session') || !await comes(page, '.wp-view'))) return false;
      if (act === 'open') return true;
      if (act === 'copy') return await comes(page, '.wp-copy') && click(page, '.wp-copy');
      const what = act === 'file' ? 'button.wp-file' : '.wp-view button';
      return await comes(page, what, act === 'file' ? LONG : 20) && clickNth(page, what, n);
    },

    async agentsPage(page, { act, n }) {
      if (!await isThere(page, '#agents-list') && (!await press(page, 'Ctrl+Shift+X') || !await comes(page, '#agents-list'))) return false;
      if (act === 'row') return await comes(page, '.ag-open') && clickNth(page, '.ag-open', n);
      if (act === 'filter') return clickNth(page, '.ag-filter', n);
      if (act === 'search') return put(page, '.ag-search', ['buoy', 'mast', 'zzz'][n % 3]);
      if (act === 'close') return press(page, 'Ctrl+Shift+X');
      return true;
    },

    async carry(page, { act, n, end }) {
      if (!await onSettings(page)) return false;
      if (act === 'undo') return await click(page, '#sv-carry-undo') || await steps.carry(page, { act: 'import', n, end }); // then a later one undoes that
      if (act === 'import' && !fs.existsSync(run.carried)) act = 'export';
      if (act === 'cancel') { await inMain('randomUserFile = null'); await click(page, n % 2 ? '#sv-carry-import' : '#sv-carry-export'); return true; }
      await inMain(`randomUserFile = ${say(run.carried)}`);
      if (!await click(page, `#sv-carry-${act}`) || !await comes(page, `.carry-${act}`)) return false;
      if (n % 3 === 0) await clickNth(page, `.carry-${act} input[type="checkbox"]`, n);
      if (end === 'nothing' || end === 'Escape') return leave(page, end === 'nothing' && 'later');
      if (!await click(page, `.carry-${act} .add-project-add-btn`)) return leave(page); // nothing would change
      await until(page, `!document.querySelector('.carry-${act}')`, LONG);
      return true;
    },
  };
  return steps;
}

/**
 * An expression for the page: { wrong: what it shows otherwise than main has it, next:
 * what waits in the lists of the sessions `ids`, and why the list rests }. Never "all" of the next
 * messages: a page asks that once, when it loads, and main takes it for a new page.
 */
const AGREES = (ids) => `(async () => {
  const wrong = [];
  const bad = (what, page, main) => { if (JSON.stringify(page) !== JSON.stringify(main)) wrong.push(what + ': the window has ' + JSON.stringify(page) + ', main has ' + JSON.stringify(main)); };
  const seen = (el) => !!el && el.getClientRects().length > 0;
  const texts = (selector) => [...document.querySelectorAll(selector)].map((el) => el.textContent);
  const list = (id) => window.api.nextMessages('list', id);
  const next = {};
  for (const id of ${JSON.stringify(ids)}) { const { items = [], paused, why } = await list(id); next[id] = { texts: items.map((one) => one.text), why: paused ? why : '' }; }
  const button = document.getElementById('next-messages-btn');
  if (button?.dataset.sessionId && button.dataset.sessionId === activeSessionId) {
    const main = await list(activeSessionId);
    bad('the number of next messages', button.hidden ? 0 : Number(button.querySelector('.nm-count').textContent), main.count || 0);
  }
  if (document.querySelector('.nm-box') && window.randomUserNext && !document.querySelector('.nm-editing')) bad('the next messages', texts('.nm-text'), ((await list(window.randomUserNext)).items || []).map((one) => one.text));
  const sets = await window.api.startSets('list');
  bad('the start sets', StartSets.all().map((set) => [set.name, set.entries.length]), sets.map((set) => [set.name, set.entries.length]));
  const cloud = await window.api.cloudSessions();
  if (document.querySelector('.cs-view')) bad('the cloud sessions', [...document.querySelectorAll('.cs-item')].map((el) => el.dataset.id), cloud.map((one) => one.id));
  const { tasks } = await window.api.sessionAttempts('list');
  bad('the attempts', Attempts.all().map((task) => task.id), tasks.map((task) => task.id));
  const { on } = await window.api.pullChecks();
  const folders = await window.api.getFolderColors();
  if (activeTab === 'sessions' && projectReload.isOnScreen()) {
    for (const header of document.querySelectorAll('#sidebar-content .project-header[data-pin-color]')) if (!folders.some(({ folder }) => 'ph-' + folderId(folder) === header.id)) wrong.push('the header ' + header.id + ' has a color, and main has none');
    for (const { folder, color } of folders) {
      const header = document.getElementById('ph-' + folderId(folder));
      if (header) bad('the color of the folder ' + folder, header.dataset.pinColor || null, color);
    }
    if (!on) bad('the marks of pull requests', document.querySelectorAll('#sidebar-content .session-pull').length, 0);
    for (const row of document.querySelectorAll('#sidebar-content .session-item')) {
      const session = sessionMap.get(row.dataset.sessionId);
      if (session && !row.querySelector('.session-rename-input')) bad('the color of ' + row.dataset.sessionId, row.dataset.pinColor || null, PinColors.ofSession(session));
    }
  }
  const model = document.getElementById('model-btn');
  if (seen(model) && activeSessionId) {
    const waits = messageAllList.some((message) => message.choice && message.copies.some((copy) => copy.sessionId === activeSessionId && ['waiting', 'sending'].includes(copy.state)));
    bad('a model that waits', model.textContent.includes('\\u2192'), waits);
  }
  return { wrong, next };
})()`;

module.exports = { createNewest, AGREES };
