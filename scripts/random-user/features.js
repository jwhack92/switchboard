'use strict';

// More of what the random user does (hands.js has the rest): groups of folders,
// files made and moved by hand, tidy up sessions, worktrees, saved prompts,
// message all, the start field, labels, the look, answers in the grid and own keys.
// The features after those are in newest.js.
//
// tools: the hands' own click, clickNth, choose, press and so on. typing: see
// judgeTyped in rules.js; the texts of "Message all" and of the start field are
// told to `promised` (watch.js), which looks that each comes once.

const fs = require('fs');
const path = require('path');
const { sleep } = require('../smoke/app');
const { parseKey, word, SESSIONS, PROJECTS } = require('./steps');
const { createNewest } = require('./newest');

const DIALOG = '.app-dialog';
const RIGHT = { button: 'right', clickCount: 1 };

function createFeatures({ run, inMain, typing, promised, tools }) {
  const { click, clickNth, choose, pick, press, letters, inRowMenu, mouse, answerQuestion, onProject, countOpen, noteChoice, sayTo, runningOne, place, VIEW_MENU, MOST_OPEN } = tools;

  const isThere = (page, selector) => page.value(`!!document.querySelector(${JSON.stringify(selector)})?.getClientRects().length`);
  /** Main has to answer first for most of these. False when it does not come. */
  async function comes(page, selector, tries = 20) {
    for (let i = 0; i < tries; i++) { if (await isThere(page, selector)) return true; await sleep(50); }
    return false;
  }
  const insert = (page, text) => page.send('Input.insertText', { text });
  const all = (page) => page.key('a', { code: 'KeyA', keyCode: 65, modifiers: 2 });
  const ctrl = (page, letter) => page.key(letter, { code: `Key${letter.toUpperCase()}`, keyCode: letter.toUpperCase().charCodeAt(0), modifiers: 2 });
  /** Number n of the buttons of `scope` whose text or name begins with the label. */
  async function button(page, scope, label, n = 0) {
    const found = await page.value(`(() => {
      const all = [...document.querySelectorAll(${JSON.stringify(scope)} + ' button')].filter((el) => el.getClientRects().length && !el.disabled && (el.textContent.trim().startsWith(${JSON.stringify(label)}) || el.getAttribute('aria-label')?.startsWith(${JSON.stringify(label)})));
      document.querySelectorAll('[data-random-user]').forEach((el) => el.removeAttribute('data-random-user'));
      if (all.length) all[${n} % all.length].setAttribute('data-random-user', '');
      return all.length > 0;
    })()`);
    return found && click(page, '[data-random-user]');
  }
  /** The key an action has now: the user can have changed it, or taken it off. */
  async function act(page, id) {
    const key = await page.value(`AppKeys.label(${JSON.stringify(id)})`);
    return !!key && !!parseKey(key) && press(page, key);
  }
  const end = async (page, how) => {
    if (how === 'Enter') await page.enter();
    else if (how === 'Escape') await page.escape();
    else if (how === 'click') await click(page, '#ws-editor');
  };

  // --- Groups of folders ---

  const group = {
    async box(page, p) {
      const id = await page.value(`[...document.querySelectorAll('#sidebar-content .project-header')].find((h) => h.textContent.includes(${JSON.stringify(PROJECTS[p])}))?.id || null`);
      return !!id && await choose(page, `#sidebar-content #${id} .project-more-btn`, 'Group…') && comes(page, '.folder-group-dialog');
    },
    async menu(page, n, label) {
      const at = await page.value(`(() => { const all = [...document.querySelectorAll('.folder-group-header')].filter((el) => el.getClientRects().length); if (!all.length) return null; const el = all[${n} % all.length]; el.id ||= 'random-group'; return (${place})('#' + CSS.escape(el.id)); })()`);
      if (!at) return false;
      await mouse(page, 'mousePressed', at, RIGHT);
      await mouse(page, 'mouseReleased', at, RIGHT);
      return pick(page, label);
    },
  };

  // --- The Files tab ---

  async function onFiles(page) {
    if (!await onProject(page) || !await click(page, '.ws-tab[data-tab="files"]')) return false;
    // What was searched for stands in the place of the files.
    for (let i = 0; i < 3 && await page.value('!!document.querySelector(".ws-files .ff-input")?.value'); i++) { await click(page, '.ws-files .ff-input'); await page.escape(); }
    return comes(page, '.ws-file-row');
  }
  /** The keyboard to row number n, without opening it. */
  const toRow = (page, n) => page.value(`(() => { const all = [...document.querySelectorAll('.ws-file-row')].filter((el) => el.getClientRects().length); all[${n} % all.length]?.focus(); return !!all.length; })()`);

  // --- The view of the worktrees ---

  async function onWorktrees(page) {
    if (!await onProject(page) || !await click(page, '.ws-tab[data-tab="git"]')) return false;
    if (!await comes(page, '#git-workspace-worktrees-tab') || !await click(page, '#git-workspace-worktrees-tab')) return false;
    return comes(page, '.wt-row', 60);
  }

  return {
    tools: { comes, isThere, insert, all, button }, // for day.js
    async group(page, { act: what, p, n, end: how, at }) {
      if (what === 'fold') return clickNth(page, '.folder-group-header .folder-group-name', n);
      if (what === 'undo') return await page.value('/^Took the group/.test(document.querySelector("#status-bar-note")?.textContent)') && click(page, '#status-bar-note button');
      if (what === 'rename' || what === 'dissolve') {
        if (!await group.menu(page, n, what === 'rename' ? 'Rename' : 'Take the group')) return false;
        if (what === 'rename' && await comes(page, '.ws-prompt input')) { await all(page); await insert(page, `Group ${word(at)}`); await end(page, how); }
        return true;
      }
      if (!await group.box(page, p)) return false;
      if (what === 'new') {
        await click(page, '#folder-group-new');
        await insert(page, `Group ${word(at)}`);
        await end(page, how === 'Escape' ? 'Escape' : 'Enter');
      } else if (!await (what === 'into' ? clickNth(page, '.folder-group-choice', n) : click(page, '.folder-group-out'))) await page.escape();
      return true;
    },

    async byHand(page, { act: what, n, to, name, end: how, at }) {
      if (!await onFiles(page)) return false;
      if (what === 'open') return clickNth(page, '.ws-file-row', n);
      if (!await toRow(page, n)) return false;
      if (what === 'undo') { await ctrl(page, 'z'); return true; }
      if (what === 'bin') { promised.bins = true; await page.key('Delete', { keyCode: 46 }); await answerQuestion(page, how === 'Escape' ? 'no' : 'yes'); return true; }
      if (what === 'move') {
        await ctrl(page, 'x');
        await toRow(page, to);
        await ctrl(page, 'v');
        await sleep(100);
        // The name can be taken there.
        if (await isThere(page, DIALOG)) await answerQuestion(page, how === 'Escape' ? 'no' : 'yes');
        return true;
      }
      if (what === 'rename') await page.key('F2', { keyCode: 113 });
      else if (!await click(page, `#ws-files-new-${what}`)) return false;
      if (!await comes(page, '.fh-name')) return false;
      await all(page);
      await insert(page, name === 'own' ? `made ${word(at)}${what === 'folder' ? '' : '.md'}` : name);
      await end(page, how);
      return true;
    },

    async tidy(page, { act: what, n, answer }) {
      if (!await isThere(page, '.ts-view') && (!await choose(page, VIEW_MENU, 'Tidy up sessions') || !await comes(page, '.ts-item', 60))) return false;
      const rows = async () => { for (let i = 0; i < 3; i++) await clickNth(page, '.ts-item', n + i * 2); };
      if (what === 'open') return true;
      if (what === 'undo') return button(page, '.ts-view', 'Undo');
      if (what === 'all') return button(page, '.ts-view', n % 2 ? 'Choose none' : 'Choose all');
      if (what === 'sort') return clickNth(page, '.ts-sort', n);
      await rows();
      if (what === 'choose') return true;
      if (!await button(page, '.ts-view', { archive: 'Archive', back: 'Unarchive', delete: 'Delete for good' }[what])) return true;
      if (what === 'delete') await answerQuestion(page, answer);
      return true;
    },

    async worktree(page, { act: what, n, answer, at }) {
      if (what === 'session' && await countOpen() >= MOST_OPEN) return false;
      if (!await onWorktrees(page)) return false;
      if (what === 'look') return await button(page, '.wt', 'More for the worktrees') && pick(page, 'Refresh');
      if (what === 'size') return await button(page, '.wt', 'More of', n) && pick(page, 'Size on disk');
      if (what === 'session') return button(page, '.wt', 'Start a session in', n);
      if (what === 'remove') {
        if (!await button(page, '.wt', 'More of', n) || !await pick(page, 'Remove')) return false;
        for (let i = 0; i < 40 && !await isThere(page, DIALOG); i++) await sleep(50);
        await answerQuestion(page, answer);
        return true;
      }
      if (what === 'clean') {
        if (!await button(page, '.wt', 'More for the worktrees') || !await pick(page, 'Clean up')) return false;
        if (answer === 'later') return true;
        if (await comes(page, '.wt-clean-row input', 60) && answer === 'yes') {
          await click(page, '.wt-clean-row input');
          await button(page, '.wt-clean', 'Remove');
          for (let i = 0; i < 40 && !await page.value('/Removed/.test(document.querySelector(".wt-clean-note")?.textContent)'); i++) await sleep(50);
        }
        await page.escape();
        return true;
      }
      if (await countOpen() >= MOST_OPEN || !await button(page, '.wt', 'New worktree') || !await comes(page, '.wt-new input')) return false;
      await insert(page, answer === 'no' ? 'not a name' : `berth/${word(at)}`);
      if (answer === 'later') return true;
      await page.enter();
      if (answer === 'no') { await sleep(100); await page.escape(); }
      return true;
    },

    async prompt(page, { act: what, n, end: how, at }) {
      if (what === 'pick') {
        const id = await page.value('activeSessionId');
        if (!await act(page, 'prompts') || !await comes(page, '.sp-list .sp-row')) return false;
        await page.key('ArrowDown', { keyCode: 40 });
        // It is put at the prompt of the session, and who types it is main.
        if (id) typing.anything.set(id, Date.now() + 3000);
        await end(page, how === 'Escape' ? 'Escape' : 'Enter');
        return true;
      }
      if (!await isThere(page, '.sp-editor') && !(await act(page, 'prompts') && await comes(page, '.sp-list, .sp-editor') && (await isThere(page, '.sp-editor') || await button(page, '.sp-list', 'Edit list')) && await comes(page, '.sp-editor'))) return false;
      if (what === 'undo') return click(page, '.sp-undo');
      if (what === 'delete') return clickNth(page, '.sp-item [data-action="delete"]', n);
      if (!await click(page, '.sp-new') || !await comes(page, '.sp-text')) return false;
      await insert(page, `prompt ${word(at)}`);
      await click(page, '.sp-text');
      await insert(page, `paint gate ${word(at)}`);
      if (how !== 'Escape') return button(page, '.sp-editor', 'Save');
      await page.escape(); // what was typed is not saved, and it asks
      await sleep(100);
      if (await isThere(page, DIALOG)) await answerQuestion(page, 'yes');
      return true;
    },

    async messageAll(page, { act: what, n, at }) {
      if (!await isThere(page, '.message-all')) {
        if (what === 'chip' ? !await click(page, '#message-all-chip') : !await act(page, 'message-all')) return false;
        if (!await comes(page, '.message-all')) return false;
      }
      if (what === 'cancel' || what === 'chip') return clickNth(page, '.message-all-cancel', n);
      await click(page, '.message-all-text');
      await all(page);
      const text = `message ${word(at)}`;
      await insert(page, text);
      if (what === 'draft') return true;
      for (let i = 0; i < n % 3; i++) await clickNth(page, '.message-all-tick', n + i);
      // Those who are on the list and ticked, and nobody else.
      const to = await page.value(`(() => { const ticks = [...document.querySelectorAll('.message-all-tick')]; const ids = messageRecipients().map(({ id }) => id); return ids.length === ticks.length ? ids.filter((_, i) => ticks[i].checked) : null; })()`);
      if (!to) return true; // one came or went meanwhile
      promised.message(text, to);
      await page.key('Enter', { keyCode: 13, modifiers: 2 });
      return true;
    },

    async startField(page, { p, end: how, at }) {
      if (how !== 'Escape' && await countOpen() >= MOST_OPEN) return false;
      if (!await act(page, 'start')) return false;
      await sleep(50);
      if (!await page.value('!!document.activeElement?.matches(".start-box-text")')) return false;
      await all(page);
      const text = `start ${word(at)}`;
      await insert(page, text);
      if (p !== null) {
        await page.key('Tab', { keyCode: 9 });
        await insert(page, PROJECTS[p]);
        await page.enter();
      }
      if (how === 'later') return true;
      if (how === 'Escape') { await page.escape(); return true; }
      await page.key('Enter', { keyCode: 13, modifiers: how === 'behind' ? 2 : 0, ...(how !== 'behind' && { text: '\r' }) });
      // It takes the text out of the field when it starts, and leaves it there when it says why not.
      for (let i = 0; i < 60; i++) {
        const left = await page.value('document.querySelector(".start-box-overlay .start-box-text, #placeholder .start-box-text")?.value');
        if (left !== text) { promised.start(text); return true; }
        if (await page.value('!!document.querySelector(".start-box-problem")?.textContent')) return true;
        await sleep(50);
      }
      return true;
    },

    async label(page, { s, text, end: how }) {
      if (!await inRowMenu(page, SESSIONS[s].id, 'Labels') || !await comes(page, '.label-field input')) return false;
      await all(page);
      await insert(page, text);
      await end(page, how === 'Escape' ? 'Escape' : 'Enter');
      return true;
    },
    async labelFilter(page, { n }) {
      const labels = await page.value('SessionLabels.filter()?.names || []');
      if (!labels.length || !await choose(page, VIEW_MENU, labels[n % labels.length])) return false;
      for (let i = 0; i < 2 && await isThere(page, '.ctx-menu'); i++) await press(page, 'Esc');
      return true;
    },

    async look(page, { look }) {
      if (!await click(page, '#global-settings-btn') || !await comes(page, '#sv-look')) return false;
      await page.value(`(() => { const el = document.getElementById('sv-look'); el.value = ${JSON.stringify(look)}; el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      return click(page, '#settings-close');
    },

    /** The buttons of a question on its card, or in "Needs you". */
    async answer(page, { where, n }) {
      if (where === 'grid' && !await page.value('gridViewActive')) return act(page, 'grid');
      // Nobody asks: then one begins to, and a later step answers it.
      if (!await page.value('idsNeedingYou().length')) { const id = runningOne(n); return !!id && sayTo(id, 'permit'); }
      const card = where === 'grid' ? '.grid-card' : '.ao-card';
      if (where !== 'grid' && !await isThere(page, '.ao-box') && !(await act(page, 'answers') && await comes(page, card, 10))) return false;
      if (!await isThere(page, `${card} .ao-choice`)) return false;
      await sleep(620); // sooner it is taken for a slip
      if (!await noteChoice(page, `[...document.querySelectorAll('${card} .ao-choice')].filter((el) => el.getClientRects().length)[${n}]`)) return false;
      return clickNth(page, `${card} .ao-choice`, n);
    },

    async ownKey(page, { id, key, use }) {
      if (use) return act(page, id);
      if (!await click(page, '#global-settings-btn') || !await comes(page, '.ks-more')) return false;
      if (!await isThere(page, `#ks-row-${id}`)) await click(page, '.ks-more');
      if (!key) return click(page, `#ks-row-${id} .ks-none`);
      if (key === 'default') return click(page, `#ks-row-${id} [aria-label^="Default"]`);
      if (!await click(page, `#ks-row-${id} .ks-main`)) return false;
      const { key: name, ...more } = parseKey(key);
      await page.key(name, more);
      // Redo in a text: it asks. One that another action has is refused, and it goes on waiting for a key.
      if (key === 'Ctrl+Shift+Z') { await sleep(100); await button(page, `#ks-row-${id}`, 'Use'); }
      return true;
    },

    /** A session, or another program, writes a file into the project. */
    async fileFromOutside(page, { p, at }) {
      fs.writeFileSync(path.join(p ? run[PROJECTS[p]] : run.project, `outside ${word(at)}.md`), `outside ${word(at)}\n`);
      return true;
    },
    typeText: async (page, { at }) => {
      // In whatever field has the keyboard: a dialog that was left open, a search, a name.
      if (!await page.value('isTextEditingTarget(document.activeElement) && !document.activeElement.closest(".xterm, .cm-editor, .ff-input, .ff-by")')) return false;
      await letters(page, `t${word(at)}`);
      return true;
    },
    ...createNewest({ run, inMain, promised, tools: { ...tools, isThere, comes, insert, all, ctrl, button, onWorktrees, act } }),
  };
}

module.exports = { createFeatures };
