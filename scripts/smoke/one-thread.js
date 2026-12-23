'use strict';

// Part of the second set (more.js): work that went on after /clear and after a
// handoff is one row (session-links.js, public/session-chains.js), in both
// windows. Its parts are in the card, the menu, the search and the history.

const fs = require('fs');
const path = require('path');
const { row, shown, choose, openDetails, viewMessages, toggleFilter, says } = require('./checks');
const { sleep } = require('./app');
const { makeTranscript } = require('./transcripts');
const { encodeProjectPath } = require('../../encode-project-path');

const HOUR = 3600 * 1000;
const part = (n) => ({ id: `c${n}c${n}c${n}c${n}-0000-4000-8000-00000000000${n}` });
const [FIRST, SECOND, THIRD] = [1, 2, 3].map(part);
const ONE_ROW = 'One row for work';

/** project: { path }, a folder that has sessions. */
async function checkOneThread({ run, page, second, picture, project }) {
  const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(project.path));
  const notes = path.join(run.home, 'AppData', 'Local', 'claude-ctx');
  const handoff = path.join(run.home, 'handoffs', 'lantern.md');
  const now = Date.now();
  const write = ({ id }, title, hoursAgo, turns) => fs.writeFileSync(path.join(dir, `${id}.jsonl`),
    makeTranscript({ sessionId: id, cwd: project.path, title, startMs: now - hoursAgo * HOUR, turns }));
  fs.mkdirSync(notes, { recursive: true });
  // The list waits while the pointer is over it.
  const pointerAway = () => page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 900, y: 300 });
  await pointerAway();
  const note = (name, value) => fs.writeFileSync(path.join(notes, name), JSON.stringify(value));
  note(`${SECOND.id}.origin.json`, { v: 1, session_id: SECOND.id, source: 'clear', host_token: SECOND.id, cleared_from: FIRST.id, prior: [], ts: 1 });
  note(`${SECOND.id}.state.json`, { written_at: 1, handoff_path: handoff });

  write(FIRST, 'Hang the quixotry lantern', 5, 12);
  write(SECOND, 'Now the hook for it', 4, 3);
  await page.waitFor('the two sessions in the list', `cachedAllProjects.some((p) => p.sessions.some((s) => s.sessionId === ${JSON.stringify(SECOND.id)}))`, 15000);
  write(THIRD, `Main session only; workflow agents and subagents skip this and do only the task in their prompt: read ${handoff} in full before doing anything else, then continue`, 3, 3);

  const older = (where) => where.eval(`document.querySelector('.older-fold-head.collapsed')?.click(); 0`);
  const rows = (...sessions) => `[${[FIRST, SECOND, THIRD].map((s) => `!!document.querySelector(${JSON.stringify(row(s))})`)}].join() === ${JSON.stringify([FIRST, SECOND, THIRD].map((s) => sessions.includes(s)).join())}`;
  for (const where of [page, second]) {
    await older(where);
    await where.waitFor('one row for the three parts', `(${rows(THIRD)}) && document.querySelector(${JSON.stringify(`${row(THIRD)} .session-parts`)})?.textContent === '3'`, 15000);
  }

  await openDetails(page, THIRD);
  await page.waitFor('the parts in the card', `document.querySelectorAll('#sidebar-details-card:not([hidden]) .details-part').length === 3`);
  // Each answer of main adds a line, and the parts move down.
  await page.waitFor('the branch in the card', `[...document.querySelectorAll('.details-lines > span')].some((el) => el.textContent === 'Branch')`);
  await sleep(500);
  await picture();
  const historyOf = (session) => `(${shown('#jsonl-viewer')}) && document.getElementById('jsonl-viewer-session-id').textContent === ${JSON.stringify(session.id)} && !!document.querySelector('.jsonl-slice > *')`;
  await page.click(`#sidebar-details-card [data-part="${FIRST.id}"]`, 'the first part in the card');
  await page.waitFor('the history of the first part', historyOf(FIRST));

  // The history of the newest part, and the earlier one above it.
  await viewMessages(page, THIRD);
  await page.waitFor('the line to the part before', `(${historyOf(THIRD)}) && document.querySelector('.jsonl-part')?.textContent.startsWith('Goes on from')`);
  await page.eval(`document.getElementById('jsonl-viewer-body').scrollTop = 0; document.querySelector('.jsonl-part').id = 'smoke-part'; 0`);
  await page.click('#smoke-part button', 'Show');
  await page.waitFor('the part before above it', `!document.querySelector('#smoke-part button') && document.querySelectorAll('.jsonl-part').length === 2 && document.getElementById('jsonl-viewer-body').textContent.includes('Now the hook for it')`);
  await page.waitFor('the border to be in view, with the keyboard', `(() => { const box = document.getElementById('smoke-part').getBoundingClientRect(), view = document.getElementById('jsonl-viewer-body').getBoundingClientRect();
    return box.top >= view.top && box.bottom <= view.bottom && document.activeElement.id === 'smoke-part'; })()`);

  // A word of the first part is found in the row, and its line opens that part.
  await page.fill('#search-input', 'quixotry', 'the search field');
  await page.waitFor('the row with the place in the first part', `(${rows(THIRD)}) && document.querySelector(${JSON.stringify(`${row(THIRD)} .session-passage`)})?.textContent.startsWith('Part 1: ')`);
  await page.click(`${row(THIRD)} .session-passage`, 'the place that was found');
  await page.waitFor('the history of the first part', historyOf(FIRST));
  await page.click('#search-clear', 'Clear');

  // Archived, all of it is away, and Undo brings it back.
  const archived = (value) => page.waitFor(`all parts to be ${value ? 'archived' : 'back'}`, `[${[FIRST, SECOND, THIRD].map((s) => JSON.stringify(s.id))}].every((id) => cachedAllProjects.some((p) => p.sessions.some((s) => s.sessionId === id && !!s.archived === ${value})))`);
  await pointerAway();
  await page.waitFor('the row again', rows(THIRD));
  await page.click(`${row(THIRD)} .session-more-btn`, 'the menu of the row');
  await choose(page, 'Archive');
  await archived(true);
  await pointerAway();
  await page.waitFor('no row', rows());
  await page.eval(`undoArchive([{ sessionId: ${JSON.stringify(THIRD.id)} }], null)`);
  await archived(false);

  // Off, in every window; and on again.
  await toggleFilter(page, ONE_ROW);
  for (const where of [page, second]) {
    await where.eval(`document.querySelectorAll('.sessions-more-toggle:not(.expanded):has(.sessions-more-label)').forEach((el) => el.click()); 0`);
    await where.waitFor('a row for each', rows(FIRST, SECOND, THIRD));
  }
  await toggleFilter(page, ONE_ROW);
  for (const where of [page, second]) await where.waitFor('one row again', rows(THIRD));

  // An earlier part with a pin of its own keeps its row, and stays when the newest is archived.
  const pin = (yes) => page.eval(`(async () => { const s = sessionMap.get(${JSON.stringify(FIRST.id)}); if (!!s.starred !== ${yes}) await toggleSessionStar(s); })()`);
  await pointerAway();
  await pin(true);
  for (const where of [page, second]) await where.waitFor('the pinned part beside the newest', rows(FIRST, THIRD));
  await page.click(`${row(THIRD)} .session-more-btn`, 'the menu of the row');
  await choose(page, 'Archive');
  await pointerAway();
  for (const where of [page, second]) await where.waitFor('the pinned part alone', rows(FIRST));
  await page.eval(`undoArchive([{ sessionId: ${JSON.stringify(THIRD.id)} }], null)`);
  await page.waitFor('both again', rows(FIRST, THIRD));
  await pin(false);
  await page.waitFor('one row again', rows(THIRD));
  // Else the copy that came with the pin would keep its row (session-keep.js).
  await page.waitFor('its copy to go with the pin', `window.api.sessionKeepInfo(${JSON.stringify(FIRST.id)}).then((info) => !info.copiedAt)`);

  // Everything calls it what its row does.
  const called = `document.querySelector(${JSON.stringify(`${row(THIRD)} .session-summary`)}).textContent`;
  await viewMessages(page, THIRD);
  await page.waitFor('its messages under the name of the row', `(${historyOf(THIRD)}) && document.getElementById('jsonl-viewer-title').textContent === ${called}`);
  await page.click(`${row(THIRD)} .session-summary`, 'the row');
  await says(page, THIRD.id, 'stand-in ready');
  await page.eval('toggleGridView(); 0');
  const card = `document.querySelector('.grid-card[data-session-id=${JSON.stringify(THIRD.id)}]')`;
  await page.waitFor('its card under the name of the row', `(() => { const name = ${called}; return !!name && !/^Main session only/.test(name) && ${card}?.querySelector('.grid-card-name').textContent === name && ${card}.getAttribute('aria-label') === name; })()`);
  await picture('the card of the grid');
  await page.eval('toggleGridView(); 0');
  await page.eval(`window.api.stopSession(${JSON.stringify(THIRD.id)})`);
  await page.waitFor('it to end', `!activePtyIds.has(${JSON.stringify(THIRD.id)})`);

  await pointerAway();
  for (const { id } of [FIRST, SECOND, THIRD]) fs.rmSync(path.join(dir, `${id}.jsonl`));
  await page.waitFor('them to be gone', rows(), 15000);
}

module.exports = { checkOneThread };
