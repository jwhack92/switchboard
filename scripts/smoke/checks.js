'use strict';

// What both sets of checks use (run.js, more.js): how one is run and reported,
// what the stand-in left behind, and the parts of the page they look at.
//
// A check also fails when a page reported an error, or the main process a
// fault, while it ran.

const fs = require('fs');
const path = require('path');
const { waitFor, sleep } = require('./app');
const { isAlive, programs, running } = require('./run-folder');

const row = (session) => `.session-item[data-session-id="${session.id}"]`;
const shown = (selector) => `!!document.querySelector(${JSON.stringify(selector)})?.offsetParent`;

/** The text of a session's terminal in this window, or '' without one. A line that was too long for it is one line. */
const screenOf = (id) => `(() => {
  const entry = window._openSessions.get(${JSON.stringify(id)});
  const buffer = entry && entry.terminal.buffer.active;
  return Array.from({ length: buffer ? buffer.length : 0 }, (_, i) => (i && !buffer.getLine(i).isWrapped ? '\\n' : '') + buffer.getLine(i).translateToString(!buffer.getLine(i + 1)?.isWrapped)).join('');
})()`;

/** Chooses an entry of the menu that is open (showContextMenu), by how it begins. One behind another entry too. */
async function choose(page, label) {
  await page.waitFor(`"${label}" in the menu`, `(() => {
    const find = () => [...document.querySelectorAll('.ctx-item')].find((el) => el.textContent.trim().startsWith(${JSON.stringify(label)}));
    // Behind an entry of the menu: under "More", or how the list is put together.
    for (const behind of ['More', 'Group and order']) {
      if (find()) break;
      [...document.querySelectorAll('.ctx-menu:not(.ctx-submenu) .ctx-item')].find((el) => el.querySelector('.ctx-label').textContent === behind)?._openSub();
    }
    const item = find();
    item?.setAttribute('data-smoke', 'chosen');
    return !!item;
  })()`);
  await page.click('.ctx-item[data-smoke="chosen"]', `"${label}" in the menu`);
}

/** The menu of a session's row, by its button. */
async function rowMenu(page, session, label) {
  await page.click(`${row(session)} .session-more-btn`, 'the menu of the row');
  await choose(page, label);
}
const viewMessages = (page, session) => rowMenu(page, session, 'Message history');

const DETAILS = `document.getElementById('sidebar-details-card')`;
/** The card with the details of a session, which stays until Escape. */
async function openDetails(page, session) {
  await rowMenu(page, session, 'Details');
  await page.waitFor('the details', `!${DETAILS}.hidden && ${DETAILS}.contains(document.activeElement)`);
}
async function closeDetails(page) {
  await page.escape();
  await page.waitFor('the details to close', `${DETAILS}.hidden`);
}

/** The Git history of the session on screen, behind "…" in its header. */
async function openGitHistory(page) {
  await page.click('#header-more-btn', 'More in the header');
  await choose(page, 'Git history');
}

async function newWindow(page) {
  await page.waitFor('the scripts of the page', `document.readyState === 'complete'`); // a press before that reaches nobody
  await page.click('#view-menu-btn', 'the View menu');
  await choose(page, 'New window');
}

/** Escape closes the menu on top: one more for a line behind "More" or "Group and order". */
async function closeMenu(page) {
  await page.escape();
  if (await page.eval('!!document.querySelector(".ctx-menu")')) await page.escape();
  await page.waitFor('the menu to close', '!document.querySelector(".ctx-menu")');
}

/** Running, Pinned, Today, Archived, Scripted runs. The menu stays open for the next one, so it is closed here. */
async function toggleFilter(page, label) {
  await page.click('#view-menu-btn', 'the View menu');
  await choose(page, label);
  await page.waitFor('the menu again', '!!document.querySelector(".ctx-menu") && !document.querySelector(\'.ctx-item[data-smoke="chosen"]\')');
  await closeMenu(page);
}

/** What does not run is behind one line at the end of the list, and past some per folder behind "show all". */
async function openOlder(page) {
  try {
    await page.waitFor('the list', 'typeof projectsLoadedOnce !== "undefined" && projectsLoadedOnce && !!document.querySelector("#sidebar-content :is(.project-group, #older-fold)")', 20000);
  } catch (err) {
    const there = await page.value(`JSON.stringify({ state: document.readyState, loaded: typeof projectsLoadedOnce === 'undefined' ? 'no script' : projectsLoadedOnce, list: document.getElementById('sidebar-content')?.innerText.slice(0, 200), status: document.getElementById('status-bar')?.innerText.slice(0, 200) })`).catch((e) => e.message);
    throw new Error(`${err.message}. There is ${there}`);
  }
  await page.eval(`(() => {
    document.querySelector('.older-fold-head.collapsed')?.click();
    document.querySelectorAll('.sessions-more-toggle:not(.expanded):has(.sessions-more-label)').forEach((el) => el.click());
  })()`);
}

const programOf = (run, sessionId) => waitFor(`the program of session ${sessionId.slice(0, 8)}`,
  () => running(run).find((p) => p.sessionId === sessionId));

const says = (where, id, text, ms) => where.waitFor(`"${text}" in the terminal`, `${screenOf(id)}.includes(${JSON.stringify(text)})`, ms);

/**
 * Collects in window.smokeSent what the terminal on screen sends to its program. Not the
 * reports of the keyboard coming and going: the console of Windows 11 asks for them.
 */
const watchSent = (where) => where.eval(`window.smokeSent = [];
  window._openSessions.get(activeSessionId).terminal.onData((data) => { if (!['\\x1b[I', '\\x1b[O'].includes(data)) window.smokeSent.push(data); }); 0`);

/** The terminal itself, not its search bar. */
const hasKeyboard = (where, id, when = '') => where.waitFor(`the terminal to have the keyboard ${when}`.trim(),
  `activeSessionId === ${JSON.stringify(id)} && document.activeElement === window._openSessions.get(activeSessionId)?.terminal.textarea`);

/** Waits until the terminal has the keyboard, types there, and reads the program's answer. */
async function talk(where, id, text) {
  await hasKeyboard(where, id);
  await where.typeLine(text);
  await says(where, id, `heard: ${text}`);
}

/** After a check that failed: a box it left open would lie over the page of every check after it. */
async function closeBoxes(app) {
  for (const page of app.pages) {
    try {
      for (let i = 0; i < 4 && await page.eval(`!![...document.querySelectorAll('[aria-modal="true"]')].find((el) => el.getClientRects().length)`); i++) {
        await page.escape();
        await sleep(200);
      }
    } catch { /* a page that is gone or does not answer has no box to close */ }
  }
}

/**
 * check(name, body, { known, rare }) runs one and adds { name, outcome } to results.
 *   known    part of the message a fault of the app that is not fixed yet makes
 *            it fail with. It then prints NOTE and not FAIL; any other failure is one.
 *   rare     the fault only shows now and then, so a pass does not mean it is gone
 * picture(where) is for a body: it takes the screenshot of the check while what
 * it opened is on screen. Without it, it is taken at the end.
 * on() tells the app of now, and the page a check works in.
 */
function createChecks({ run, out, results, on }) {
  let take = async () => {};

  async function check(name, body, { known, rare } = {}) {
    const from = Date.now();
    const file = path.join(out, `${String(results.length + 1).padStart(2, '0')}-${name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.png`);
    let taken = false;
    take = async (where = on().page) => { await where.screenshot(file); taken = true; };
    const errors = [];
    run.now = name;
    try { await body(); } catch (err) { errors.push(err.message); }
    const { app, page } = on();
    if (app && app.pages.includes(page)) {
      try {
        errors.push(...await page.eval(`window.api.getMainFaults().then((list) => list.map((f) => {
          window.api.clearMainFault(f.id);
          return 'main process: ' + f.kind + ' ' + f.firstLine;
        }))`));
        if (errors.length || !taken) await take();
        if (errors.length) await closeBoxes(app);
      } catch (err) { errors.push(`after the check: ${err.message}`); }
    }
    if (app) errors.push(...app.takeErrors());
    const detail = errors.join(' | ').replace(/\s*\n\s*/g, ' ');
    const outcome = !detail ? 'PASS' : known && errors.length === 1 && detail.includes(known) ? 'NOTE' : 'FAIL';
    results.push({ name, outcome });
    const mended = known && !rare && !detail ? ' (no longer known to fail: take the mark off)' : '';
    console.log(`${outcome} ${name} (${((Date.now() - from) / 1000).toFixed(1)} s)${mended}${detail ? `: ${outcome === 'NOTE' ? 'known fault: ' : ''}${detail}` : ''}`);
  }

  return { check, picture: (where) => take(where) };
}

/** Runs in the page: what the user clears in the menu of a terminal. False when there is nothing to clear. */
function clearScrollback(id) {
  const rows = TerminalMenu.itemsFor(openSessions.get(id)).flat().find((item) => item?.label === 'More').submenu;
  const item = rows.flat().find((one) => one?.label === 'Clear the scrollback');
  item?.onClick();
  return !!item;
}

module.exports = { row, shown, choose, rowMenu, viewMessages, openDetails, closeDetails, openGitHistory, newWindow, closeMenu, toggleFilter, openOlder, screenOf, isAlive, programs, running, programOf, clearScrollback, says, hasKeyboard, watchSent, talk, createChecks };
