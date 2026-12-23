'use strict';

// Part of the second set (more.js): a folder of the Older fold has no rows for what is behind its
// "show all" (public/sidebar.js), and the list is not drawn while nobody sees it (public/sidebar-motion.js).

const fs = require('fs');
const path = require('path');
const { encodeProjectPath } = require('../../encode-project-path');
const { sleep, waitFor } = require('./app');
const { row, shown, toggleFilter, closeMenu, isAlive, says, programOf } = require('./checks');
const { makeTranscript } = require('./transcripts');

const DAYS_30 = 30 * 86400000;
const OLD = ['c1', 'c2'].map((n, i) => ({ id: `cccccccc-cccc-4ccc-8ccc-cccccccccc${n}`, project: 'lighthouse', title: `Count the old lamps ${i + 1}` }));

function writeFolded(run) {
  for (const session of OLD) {
    const startMs = Date.now() - DAYS_30;
    const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(run[session.project]));
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${session.id}.jsonl`);
    fs.writeFileSync(file, makeTranscript({ sessionId: session.id, cwd: run[session.project], title: session.title, startMs }));
    fs.utimesSync(file, new Date(startMs), new Date(startMs));
  }
}

/**
 * After a filter the same row is in view, where it was. The list is made low, so that it can be
 * scrolled on every screen. And it is looked at after it was painted: a folder that was just made
 * counts with a height that is a guess, and a list of these takes a place that it does not have.
 */
async function checkPlace(page) {
  const look = async () => {
    await page.eval('new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(0))))');
    await page.waitFor('the list to stand still', '!sidebarContent.getAnimations({ subtree: true }).some((a) => a.effect.getTiming().iterations !== Infinity)');
    return page.eval(`(() => {
      const { top } = sidebarContent.getBoundingClientRect();
      const line = [...sidebarContent.querySelectorAll('.session-item, .older-folder > .sessions-more-toggle')].find((el) => el.checkVisibility() && el.getBoundingClientRect().top >= top);
      return { id: line?.id, at: line ? line.getBoundingClientRect().top - top : 0, scrollTop: sidebarContent.scrollTop, scrollHeight: sidebarContent.scrollHeight, clientHeight: sidebarContent.clientHeight };
    })()`);
  };
  // A row that waits for the pointer to leave would move at the first filter: the list is another one then.
  await page.eval('SidebarMotion.letGo(), SidebarMotion.flush(), 0');
  await page.eval(`Object.assign(sidebarContent.style, { flex: 'none', height: '200px' })`);
  try {
    await look();
    await page.eval('sidebarContent.scrollTop = 40');
    const was = await look();
    if (was.scrollTop !== 40) throw new Error(`the list cannot be scrolled to 40: ${JSON.stringify(was)}`);
    await toggleFilter(page, 'Pinned');
    await toggleFilter(page, 'Pinned');
    const now = await look();
    if (now.id !== was.id || Math.abs(now.at - was.at) >= 1) throw new Error(`the list is not where it was before the filter: ${JSON.stringify(was)}, and now ${JSON.stringify(now)}`);
  } finally {
    await page.eval(`sidebarContent.scrollTop = 0, sidebarContent.style.flex = sidebarContent.style.height = '', 0`);
  }
}

async function checkFolded({ run, page, tab, picture }) {
  const has = (session) => `!!document.querySelector(${JSON.stringify(row(session))})`;
  const expect = async (what, expression) => { if (!await page.eval(expression)) throw new Error(what); };
  const line = `#${await page.eval(`'older-' + folderId(${JSON.stringify(run.lighthouse)})`)}`;
  const isExpanded = () => page.eval(`document.querySelector('${line}').classList.contains('expanded')`);
  const click = () => page.click(`${line} .older-folder-name`, 'the line of the folder');
  const redraw = () => page.eval(`void refreshSidebar({ reason: 'sessions' })`);

  // The pointer stays on the line, so the list is held all the time.
  if (await isExpanded()) await click();
  await redraw();
  await expect('a row that nobody sees was made', `!(${has(OLD[0])}) && !(${has(OLD[1])})`);
  await expect('a row that was folded away stayed as one that is gone', `!document.querySelector('${line} + .sessions-older .held-gone')`);
  await click();
  // One that does not run cannot be dragged: at its left edge is its row, with the menu.
  const edge = await page.eval(`(() => { const box = document.querySelector(${JSON.stringify(row(OLD[0]))}).getBoundingClientRect(); return { x: box.left + 8, y: box.top + box.height / 2 }; })()`);
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...edge });
  for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, ...edge, button: 'right', clickCount: 1 });
  await page.waitFor('the menu of the row at its left edge', '!!document.querySelector(".ctx-menu")');
  await closeMenu(page);
  await expect('no rows after the click on "show all"', `(${shown(row(OLD[0]))}) && (${shown(row(OLD[1]))})`);
  await expect('rows that were asked for slide in over what is below', `!document.querySelector('${line}').closest('#older-fold').getAnimations({ subtree: true }).some((a) => a.effect.target.matches('.older-rest'))`);
  await redraw();
  await expect('the rows went at the next draw', shown(row(OLD[0])));
  await picture();
  await click();
  await redraw();
  await expect('the rows stayed after "show fewer"', `!(${has(OLD[0])})`);

  // What was clicked stays where it is: the line of the fold in view, and after a filter the list at its place.
  const top = (selector) => page.eval(`document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect().top`);
  await page.click('.older-fold-head', 'the line of the older ones');
  await page.waitFor('the fold to close', `!document.querySelector('${line}')`);
  const before = await top('.older-fold-head');
  await page.click('.older-fold-head', 'the line of the older ones');
  await page.waitFor('the fold to open', `!!document.querySelector('${line}')`);
  const by = before - await top('.older-fold-head');
  if (by < 0 || by > 161) throw new Error(`the line of the older ones went up by ${by} pixels when it was clicked`);
  await checkPlace(page);

  await page.fill('#search-input', 'old lamps 2', 'the search box');
  await page.waitFor('the hit that was folded away', shown(row(OLD[1])));
  await page.escape();
  await page.waitFor('the list again', `searchMatchIds === null && !(${has(OLD[1])})`);

  // No row was clicked: from the switcher, a plan or a note.
  await page.eval(`void openSession(sessionMap.get('${OLD[1].id}'))`);
  await says(page, OLD[1].id, 'stand-in ready');
  // The pointer is over the list still, so its row waits, but not its turn in "next session".
  await expect('it cannot be reached with "next session"', `getOrderedOpenSessionIds().includes('${OLD[1].id}')`);
  await page.eval('innerWidth').then((x) => page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x - 5, y: 300 }));
  await page.waitFor('the row of the session on screen', `document.querySelector(${JSON.stringify(row(OLD[1]))})?.classList.contains('active')`);

  // Behind Stats nothing is drawn; back in the list all is as it is by then.
  const { id } = OLD[1]; // it runs: a start would show in its row at once
  const asks = `document.getElementById('si-${id}')?.dataset.state === 'attention'`;
  await tab('stats');
  // In one go: what the program itself says meanwhile would take the question back.
  const [behind, back] = await page.eval(`(() => {
    applySessionSignal('${id}', { ...sessionSignals.get('${id}'), live: true, needsYou: true });
    const behind = ${asks};
    document.querySelector('.sidebar-tab[data-tab="sessions"]').click();
    return [behind, ${asks}];
  })()`);
  if (behind) throw new Error('the list was drawn with Stats in front');
  if (!back) throw new Error('the question that came behind Stats does not show in the list');
  await expect('the question is not counted', `!!document.querySelector('#sidebar-countline [data-part="attention"]')`);
  await page.eval('sessionSignals.clear(); refreshSessionSignals()');
  await page.waitFor('the question to go', `!(${asks})`);

  const { pid } = await programOf(run, OLD[1].id);
  await page.eval(`void confirmAndStopSession('${OLD[1].id}')`);
  await page.waitFor('the question before a stop', shown('.app-dialog'));
  await sleep(700); // a click sooner than this is taken for a slip (dialogs.js)
  await page.sayYes();
  await waitFor('the program to end', () => !isAlive(pid));
}

module.exports = { writeFolded, checkFolded };
