'use strict';

// What the random user does with what came last (newest.js has the ones before): the menu "…" of
// the header, the notices and lines of the status bar, the details of a session, "Show fewer", the
// place after a filter and a search, a file that Claude opens, a limit of the plan, work that goes on
// under a new ID, the graph of the notes, a slow computer, a quit and a second start.
//
// A step here can say itself what went wrong: it answers { found: [{ rule, text }] }, for what only
// it can know, the place of a line before and after its click for one.

const fs = require('fs');
const path = require('path');
const { sleep } = require('../smoke/app');
const { word, SESSIONS } = require('./steps');
const { SCREEN, listMoved } = require('./screen');

const NEAR_PX = 4;

/** Files of the projects that Claude can open, and one that is not there. */
const FILES = ['README.md', 'crane.md', 'none.md'];

function createDay({ run, inMain, typing, promised, tools, quit, startAgain, slow }) {
  const { click, clickNth, choose, pick, press, letters, inRowMenu, answerQuestion, sayTo, runningOne, isThere, comes, insert, all, button, VIEW_MENU } = tools;
  const say = JSON.stringify;
  const fault = (rule, text) => ({ found: [{ rule, text }] });
  const pageOf = async (id) => { for (const page of tools.windows()) if (await page.value(`openSessions.has(${say(id)}) && !openSessions.get(${say(id)}).closed`).catch(() => false)) return page; return null; };
  const listOf = async (page) => (await page.value(SCREEN)).list;
  const pointerAway = (page) => page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 700, y: 5 });
  /** The list is drawn, and its folders have their real heights; rows that slide to their places are there (sidebar-motion.js). */
  const still = (page) => page.eval('new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 260))))');

  /** Only the list that is scrolled has a place to lose. */
  async function scrolled(page, n) {
    if (await page.value('activeTab !== "sessions"')) await click(page, '.sidebar-tab[data-tab="sessions"]');
    if (await page.value('!!searchInput.value || showStarredOnly || showRunningOnly || showTodayOnly || showArchived')) return null;
    await click(page, '#sidebar-content .older-fold-head.collapsed');
    await pointerAway(page);
    await page.value(`sidebarContent.scrollTop = Math.round((sidebarContent.scrollHeight - sidebarContent.clientHeight) * ${(n + 1) / 8})`);
    await still(page);
    return listOf(page);
  }
  const back = (before, after, what) => {
    const by = listMoved(before, after);
    return by ? { found: [{ rule: 'the place in the list is lost', text: `after ${what} the rows stand ${by} px from where they stood`, before, after }] } : true;
  };

  let overAt = 0; // when a session met a limit that was over

  const steps = {
    /** The menu "…" of the header. "Hand off" and Ultracode write into the session. */
    async headerMenu(page, { label, way }) {
      if (!await click(page, '#header-more-btn') || !await comes(page, '.ctx-menu', 6)) return false;
      if (way === 'twice') return click(page, '#header-more-btn');
      if (way === 'Escape') { await page.escape(); return true; }
      if (label === 'Next messages') await page.value('window.randomUserNext = activeSessionId'); // whose list is on screen then (AGREES in newest.js)
      return pick(page, label);
    },

    /** What the hook writes about a session: how full its context is, and what is on. */
    async context(page, { part, ultracode, due }) {
      const id = await page.value('activeSessionId');
      if (!id || !SESSIONS.some((one) => one.id === id)) return false;
      const now = Date.now() / 1000;
      fs.mkdirSync(run.hook, { recursive: true });
      fs.writeFileSync(path.join(run.hook, `${id}.json`), say({ total_input_tokens: part * 10000, context_window_size: 1000000, used_percentage: part, ts: now }));
      fs.writeFileSync(path.join(run.hook, `${id}.state.json`), say({ limit: 400000, rearm: 150000, next_trigger: 400000, last_stop_at: now, ultracode, ...(due && { pending: true }) }));
      return page.value(`(handoffRefresh(${say(id)}).then(() => handoffRenderHeader()), true)`);
    },

    /** An update is there, a line of the status bar is pressed or sent away. */
    async notice(page, { act, n }) {
      if (act === 'update') return page.value(`(updaterHandler('update-downloaded', { version: '99.${n}.0' }), true)`);
      if (act === 'later') return click(page, '#update-dismiss-btn');
      return clickNth(page, act === 'line' ? '#status-bar-note button' : '#bar-notices button:not(#update-restart-btn)', n);
    },

    async details(page, { s, end }) {
      const isOpen = () => isThere(page, '#sidebar-details-card');
      if (!await isOpen() && (!await inRowMenu(page, SESSIONS[s].id, 'Details') || !await comes(page, '#sidebar-details-card'))) return false;
      if (end === 'nothing') return true;
      if (end === 'link') return clickNth(page, '#sidebar-details-card .details-lines button', s);
      if (end === 'x') await still(page); // low in the window the card grows upward while its answers come, and takes the button along
      if (end === 'Escape') await page.escape();
      else if (!await click(page, end === 'x' ? '.details-close' : '#help-btn')) return true;
      for (let i = 0; i < 20 && await isOpen(); i++) await sleep(50);
      return await isOpen() ? fault('the details do not close', `after ${end} the card is still there`) : true;
    },

    /** A folder opened in place, "4 more" and "Show fewer": the line stays under the pointer. */
    async fewer(page, { n, what }) {
      if (await page.value('activeTab !== "sessions"')) await click(page, '.sidebar-tab[data-tab="sessions"]');
      if (what === 'project') return clickNth(page, '#sidebar-content .project-header .project-name', n);
      const line = '#sidebar-content .here-more';
      if (!await isThere(page, line)) return clickNth(page, '#sidebar-content .older-folder > .sessions-more-toggle .older-folder-name', n);
      const id = await page.value(`(() => { const all = [...document.querySelectorAll('${line}')].filter((el) => el.getClientRects().length); const el = all[${n} % all.length]; el?.scrollIntoView({ block: 'nearest' }); return el?.id; })()`);
      const at = () => page.value(`document.getElementById(${say(id)})?.getBoundingClientRect().top ?? null`);
      const shows = () => page.value(`document.getElementById(${say(id)})?.dataset.shows ?? null`);
      const [before, was] = [await at(), await shows()];
      if (!await click(page, `#sidebar-content [id="${id}"]`)) return false;
      const [after, now] = [await at(), await shows()];
      if (was === 'newest' && now === 'all' && after !== null && after > before + NEAR_PX) return fault('the place in the list is lost', `"Show fewer" went from ${before} to ${after}`);
      return true;
    },

    /** A filter or a search, and off again: the list is where it was. */
    async placeKept(page, { n, how }) {
      const before = await scrolled(page, n);
      if (!before || !before.top) return false;
      if (how === 'search') {
        if (!await click(page, '#search-input')) return false;
        // Or what is typed now would go to a session.
        if (!await page.value('document.activeElement === searchInput')) return fault('the click did not take the keyboard', `after a click in the search box it is in ${await page.value('document.activeElement.className')}`);
        await insert(page, 'boat a');
        await sleep(300);
        await press(page, 'Esc');
      } else {
        for (let i = 0; i < 2; i++) {
          if (!await choose(page, VIEW_MENU, how)) return false;
          for (let k = 0; k < 2 && await isThere(page, '.ctx-menu'); k++) await press(page, 'Esc');
          await sleep(100);
        }
      }
      await pointerAway(page);
      for (let i = 0; i < 20 && await page.value('!!searchInput.value'); i++) await sleep(50);
      await still(page);
      return back(before, await listOf(page), how);
    },

    /** Claude opens a file: a tab and a line, and what is on screen stays. */
    async claudeFile(page, { file, show }) {
      const id = await page.value('activeSessionId');
      if (!id) return false;
      const seen = () => page.value(`document.getElementById('file-panel').classList.contains('open')`);
      const was = await seen();
      const from = path.join(run.harbor, FILES[file]);
      await inMain(`(BrowserWindow.fromId(${await page.value('myWindowId')}).webContents.send('mcp-open-file', ${say(id)}, { filePath: ${say(from)} }), true)`);
      await sleep(100);
      if (await seen() !== was) return fault('a file opened by itself', `the panel ${was ? 'closed' : 'opened'} with ${FILES[file]}`);
      if (show && await page.value('/^Claude opened/.test(document.getElementById("status-bar-note")?.textContent)')) await click(page, '#status-bar-note button');
      return true;
    },

    /** A turn ends at a limit of the plan, which is over or not, and goes on when the user says so. */
    async limit(page, { act, s, n }) {
      if (act === 'meet' || act === 'met') {
        const id = runningOne(s);
        // It can be sent once for each time it met one: by its menu, by the notice or by itself.
        if (!id || !await sayTo(id, 'box')) return false;
        promised.command('continue', id);
        if (act === 'met') overAt = Date.now();
        return sayTo(id, act === 'met' ? 'limit' : 'limit 3600');
      }
      if (act === 'menu') { const id = runningOne(s); return !!id && inRowMenu(page, id, 'Go on after', 'Do not go on', 'Continue now'); }
      if (act === 'mark') return clickNth(page, '#sidebar-content .session-pill.goes-on', n);
      // Main says it a while after the limit is over.
      if (!await comes(page, '#after-limit-notice', Date.now() - overAt < 20000 ? 100 : 1)) return false;
      if (!await button(page, '#after-limit-notice', { all: 'Continue', choose: 'Choose', dismiss: 'Dismiss' }[act])) return false;
      if (act !== 'choose' || !await comes(page, '.al-box', 10)) return true;
      if (n % 3 === 0) await clickNth(page, '.al-row input:not(:disabled)', n);
      return n % 2 ? button(page, '.al-foot', 'Cancel') : button(page, '.al-foot', 'Continue');
    },

    /** The work of three sessions is one row: its name is the same wherever it is named. */
    async work3(page, { act, end, at }) {
      const { id } = run.chain.at(-1);
      const row = `#sidebar-content .session-item[data-session-id="${id}"]`;
      if (act === 'open') return click(page, `${row} .session-summary`);
      if (act === 'part') return await inRowMenu(page, id, 'Details') && await comes(page, '.details-part') && clickNth(page, '.details-part', at);
      if (act === 'rename') {
        if (!await inRowMenu(page, id, 'Rename') || !await comes(page, '.ws-prompt input', 6)) return false;
        await all(page);
        await insert(page, `Work ${word(at)}`);
        await (end === 'Escape' ? page.escape() : page.enter());
        return true;
      }
      return choose(page, VIEW_MENU, 'One row for work');
    },

    /** /clear: the terminal goes on as another session, and its row is that of the work. */
    async clearIt(page, { s }) {
      const id = runningOne(s);
      if (!id || run.cleared.size >= 3) return false;
      const where = await pageOf(id);
      return !!where && sayTo(id, '/clear');
    },

    /** Lines that are known again, however the terminal breaks them. */
    print: async (page, { s, lines, ms }) => { const id = runningOne(s); return !!id && sayTo(id, `lines ${lines} ${ms}`); },

    async graph(page, { act, n }) {
      if (!await isThere(page, '.note-graph') && !(await click(page, '.sidebar-tab[data-tab="memory"]') && await comes(page, '#note-graph-btn') && await click(page, '#note-graph-btn'))) return false;
      if (act === 'close') return click(page, '.note-graph-close');
      if (!await comes(page, '.note-graph')) return false;
      if (act === 'open') return true;
      if (act === 'filter') { if (!await click(page, '.note-graph-filter')) return false; await all(page); await insert(page, ['tide', 'zzz', ''][n % 3]); return true; }
      if (act === 'note') { await page.value('document.querySelector(".note-graph-canvas")?.focus()'); await page.key('ArrowDown', { keyCode: 40 }); await page.enter(); return true; }
      return button(page, '.note-graph', ['This note', 'Everything', 'List', 'Fit'][n % 4]);
    },

    /** Windows sets 125 to 200 percent for a screen: the page has fewer pixels of its own, and finer ones. */
    async scale(page, { scale, width, height }) {
      const id = await page.value('myWindowId');
      await inMain(`(BrowserWindow.fromId(${id})?.setSize(${Math.round(width / scale)}, ${Math.round(height / scale)}), true)`);
      await page.send('Emulation.setDeviceMetricsOverride', { width: 0, height: 0, deviceScaleFactor: scale, mobile: false });
      return true;
    },

    slowly: (page, { times, steps: count }) => slow(times, count),

    /** What a question names is what is stopped, whatever has come on screen under it. */
    async stopOther(page, { s, answer }) {
      const id = await page.value('activeSessionId');
      const others = await page.value('[...openSessions].filter(([id, e]) => id !== activeSessionId && !e.closed && !e.opening).map(([id]) => id)');
      const other = others[s % others.length];
      if (!id || !other || !SESSIONS.some((one) => one.id === id)) return false;
      const name = await page.value(`SessionChains.nameOf(sessionMap.get(${say(id)}) || {})`);
      if (!await click(page, '#terminal-stop-btn')) return false;
      if (!await comes(page, '.app-dialog', 10)) { tools.noteStopped(id, true); return true; } // it rests, and is stopped unasked
      const asked = await page.value('document.querySelector(".app-dialog").textContent');
      if (name && !asked.includes(name)) return fault('a question names another session', `it asks "${asked.slice(0, 120)}", and the session on screen was "${name}"`);
      await page.value(`(showSession(${say(other)}), true)`);
      tools.noteStopped(id, answer === 'yes');
      await answerQuestion(page, answer);
      if (answer !== 'yes') return true;
      for (let i = 0; i < 100 && tools.isAlive(id); i++) await sleep(50);
      return tools.isAlive(id) && !tools.isDeaf(id) ? fault('what was named was not stopped', `"${name}" still runs`) : true;
    },

    quit: (page, { answer, restore }) => quit(answer, restore),
    secondStart: () => startAgain(),
  };
  return steps;
}

module.exports = { createDay, FILES };
