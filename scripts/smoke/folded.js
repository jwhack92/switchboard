'use strict';

// The parts of the session list that are folded away have no rows (public/folded-rows.js).
// One check of the second set (more.js): they come when they are opened, and with a session in them that opens.

const fs = require('fs');
const path = require('path');
const { encodeProjectPath } = require('../../encode-project-path');
const { sleep, waitFor } = require('./app');
const { row, shown, isAlive, says, programOf } = require('./checks');
const { makeTranscript } = require('./transcripts');

const DAYS_30 = 30 * 86400000;
const OLD = ['c1', 'c2'].map((n, i) => ({ id: `cccccccc-cccc-4ccc-8ccc-cccccccccc${n}`, project: 'lighthouse', title: `Count the old lamps ${i + 1}` }));
const CLOSED = { id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', project: 'quay', title: 'Sweep the old quay' };

function writeFolded(run) {
  const startMs = Date.now() - DAYS_30;
  for (const session of [...OLD, CLOSED]) {
    const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(run[session.project]));
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${session.id}.jsonl`);
    fs.writeFileSync(file, makeTranscript({ sessionId: session.id, cwd: run[session.project], title: session.title, startMs }));
    fs.utimesSync(file, new Date(startMs), new Date(startMs));
  }
}

async function checkFolded({ run, page, headerOf, picture }) {
  const has = (session) => `!!document.querySelector(${JSON.stringify(row(session))})`;
  const redraw = () => page.eval('void refreshSidebar()');
  const expect = async (what, expression) => { if (!await page.eval(expression)) throw new Error(what); };
  const older = `#${await page.eval(`'older-' + folderId(${JSON.stringify(run.lighthouse)})`)}`;
  const quay = await headerOf(run.quay);

  await expect('a row that nobody sees was made', `!(${has(OLD[0])}) && !(${has(CLOSED)})`);
  await expect('the label does not count them', `document.querySelector('${older}').textContent.includes('+ 2 older')`);
  await page.click(`${older} .sessions-more-label`, 'the older sessions');
  await page.waitFor('their rows', `(${shown(row(OLD[0]))}) && (${shown(row(OLD[1]))})`);
  await page.click(`${older} .sessions-more-label`, 'hide older');
  await redraw();
  await expect('the rows stayed after the list was closed', `!(${has(OLD[0])})`);

  await page.click(`${quay} .project-name`, 'the closed project');
  await page.waitFor('its row', shown(row(CLOSED)));
  await picture();
  await page.click(`${row(CLOSED)} .session-time`, 'the row');
  await says(page, CLOSED.id, 'stand-in ready');
  await page.click(`${quay} .project-name`, 'the project, to close it');
  await redraw();
  await expect('an open session lost its row, and with it its place in the grid', `getOrderedOpenSessionIds().includes('${CLOSED.id}')`);

  // From the switcher, a plan or a note: no row was clicked.
  await page.eval(`void openSession(sessionMap.get('${OLD[1].id}'))`);
  await page.waitFor('the row of the session on screen', `document.querySelector(${JSON.stringify(row(OLD[1]))})?.classList.contains('active')`);
  await says(page, OLD[1].id, 'stand-in ready');

  for (const { id } of [OLD[1], CLOSED]) {
    const { pid } = await programOf(run, id);
    await page.eval(`void confirmAndStopSession('${id}')`);
    await page.waitFor('the question before a stop', shown('.app-dialog'));
    await sleep(700); // a click sooner than this is taken for a slip (dialogs.js)
    await page.enter();
    await waitFor('the program to end', () => !isAlive(pid));
  }
}

module.exports = { writeFolded, checkFolded };
