'use strict';

// The page "Tidy up sessions" (public/tidy-sessions.js) in the real app: opened from the
// View menu, chosen by mouse and keyboard, archived, undone and deleted into the bin of
// the run. Called by more.js, in its app. Its sessions are gone at the end.

const fs = require('fs');
const path = require('path');
const { choose } = require('./checks');
const { sleep } = require('./app');
const { makeTranscript } = require('./transcripts');
const { encodeProjectPath } = require('../../encode-project-path');

const COUNT = 60;
const idOf = (n) => `7e57ab1e-0000-4000-8000-${String(n).padStart(12, '0')}`;
const PINNED = 0, NAMED = 1, NAMING = 2, USED = 3; // USED is written on while the question is open

const chosen = '(document.querySelector(".ts-chosen")?.textContent ?? "")';
const result = '(document.querySelector(".ts-result-text")?.textContent ?? "")';
const button = (label) => `[...document.querySelectorAll('.ts-view button')].find((el) => el.textContent.startsWith(${JSON.stringify(label)}))`;
const rowOf = (title) => `[...document.querySelectorAll('.ts-item')].find((el) => el.querySelector('.ts-title').textContent === ${JSON.stringify(title)})`;

async function checkTidySessions({ run, out, outside, outsideDir, page, picture }) {
  const binDir = path.join(outsideDir, 'bin');
  const folder = path.join(run.home, '.claude', 'projects', encodeProjectPath(run.harbor));
  const fileOf = (n) => path.join(folder, `${idOf(n)}.jsonl`);
  const press = async (label) => {
    await page.waitFor(`${label} to be there`, `(${button(label)})?.disabled === false`);
    await page.eval(`(${button(label)}).dataset.smoke = 'press'`);
    await page.click('.ts-view [data-smoke="press"]', label);
    await page.eval('document.querySelector(\'.ts-view [data-smoke="press"]\')?.removeAttribute("data-smoke")');
  };
  const isChosen = (n, more = '') => page.waitFor(`${n} to be chosen`, `${chosen}.startsWith(${JSON.stringify(n ? `${n} session${n === 1 ? '' : 's'} chosen` : 'Nothing chosen')}) && ${chosen}.includes(${JSON.stringify(more)})`);
  const archivedInLists = (n) => page.waitFor(`${n} of them in the archive, in the lists of the app`,
    `cachedAllProjects.flatMap((folder) => folder.sessions).filter((one) => one.sessionId.startsWith('7e57ab1e') && one.archived).length === ${n}`);

  fs.mkdirSync(folder, { recursive: true });
  // Old ones, so that they stand at the end of every other list.
  for (let n = 0; n < COUNT; n++) {
    const startMs = Date.now() - (500 + n) * 86400000;
    const names = n === NAMING ? [['user', `Go on where ${idOf(NAMED)} ended`]] : [];
    fs.writeFileSync(fileOf(n), makeTranscript({ sessionId: idOf(n), cwd: run.harbor, title: `Tidy rope ${n}`, startMs, blocks: names }));
  }
  fs.mkdirSync(path.join(folder, idOf(5), 'subagents'), { recursive: true });
  fs.writeFileSync(path.join(folder, idOf(5), 'subagents', 'agent-1.jsonl'), 'x'.repeat(300000));
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1000, y: 650 }); // the list waits while the pointer is on it
  await page.waitFor('them to be known', `Array.from({ length: ${COUNT} }, (_, n) => '7e57ab1e-0000-4000-8000-' + String(n).padStart(12, '0')).every((id) => sessionMap.has(id))`, 20000);
  await page.eval(`window.api.toggleStar(${JSON.stringify(idOf(PINNED))})`);

  await page.click('#view-menu-btn', 'the View menu');
  await choose(page, 'Tidy up sessions');
  await page.waitFor('all sizes to be read', '!!document.querySelector(".ts-item") && document.querySelector(".ts-reading").textContent === ""', 20000);
  if (await page.eval('document.activeElement.className') !== 'ts-list') throw new Error('the list has not the keyboard');
  await page.fill('.ts-view input[type="search"]', 'tidy rope', 'the field for words');
  await page.waitFor('only those', `document.querySelector('.ts-item').getAttribute('aria-setsize') === '${COUNT}'`);
  const built = await page.eval('document.querySelectorAll(".ts-item").length');
  if (built >= COUNT) throw new Error('rows are built that cannot be seen');

  // By size: the one with a large agent is first.
  await page.click('.ts-size.ts-sort', 'Size');
  await page.waitFor('the largest one first', `document.querySelector('.ts-item .ts-title').textContent === 'Tidy rope 5' && document.querySelector('.ts-item .ts-size').textContent === '294 KB'`);
  await page.click('.ts-used.ts-sort', 'Last used');
  await page.waitFor('the oldest one first', `document.querySelector('.ts-item .ts-title').textContent === 'Tidy rope ${COUNT - 1}'`);

  // A click, Shift and a click, a second click, and the keys.
  await page.click('#ts-row-1', 'the second row');
  await isChosen(1);
  await page.eval('document.querySelector("#ts-row-4").dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: true, clientY: document.querySelector("#ts-row-4").getBoundingClientRect().top + 5 }))');
  await isChosen(4);
  await page.click('#ts-row-2', 'one of them again');
  await isChosen(3);
  await page.key('ArrowDown', { keyCode: 40, modifiers: 8 });
  await page.key('End', { keyCode: 35 });
  await page.waitFor('the last row to be there for the screen reader', `document.getElementById(document.querySelector('.ts-list').getAttribute('aria-activedescendant'))?.getAttribute('aria-posinset') === '${COUNT}'`);
  await page.waitFor('the pinned one with its mark', `(${rowOf('Tidy rope 0')})?.querySelector('.ts-mark')?.textContent === 'pinned' && (${rowOf('Tidy rope 1')})?.querySelector('.ts-mark')?.textContent === 'linked'`);
  await page.key('a', { code: 'KeyA', keyCode: 65, modifiers: 2 });
  await isChosen(COUNT - 2, '2 with a mark left out');
  await page.key('Home', { keyCode: 36 });
  await picture();

  // Archive, one Undo, and again.
  await press('Archive');
  await page.waitFor('them to be archived', `${result} === 'Archived ${COUNT - 2} sessions.'`);
  await archivedInLists(COUNT - 2);
  await press('Undo');
  await page.waitFor('it to be undone', `${result} === 'Took out of the archive: ${COUNT - 2} sessions.'`);
  await archivedInLists(0);
  // Undo outlives the page: then it is in the status bar.
  await press('Choose all');
  await press('Archive');
  await page.waitFor('them to be archived again', `${result} === 'Archived ${COUNT - 2} sessions.'`);
  await page.escape();
  await page.waitFor('the status bar to have it', `!document.querySelector('.ts-view') && document.querySelector('#status-bar-note')?.textContent === 'Archived ${COUNT - 2} sessions.Undo'`);
  await page.click('#status-bar-note button', 'Undo in the status bar');
  await archivedInLists(0);
  await page.eval('TidySessions.open()');
  await page.waitFor('all sizes to be read again', '!!document.querySelector(".ts-item") && document.querySelector(".ts-reading").textContent === ""', 20000);
  await page.fill('.ts-view input[type="search"]', 'tidy rope', 'the field for words');
  await page.waitFor('only those again', `document.querySelector('.ts-item').getAttribute('aria-setsize') === '${COUNT}'`);
  await press('Choose all');
  await isChosen(COUNT - 2);
  // The marked ones each by their own row.
  await page.key('End', { keyCode: 35 });
  await page.key(' ', { code: 'Space', keyCode: 32 });
  await page.key('ArrowUp', { keyCode: 38 });
  await page.key(' ', { code: 'Space', keyCode: 32 });
  await isChosen(COUNT);
  if (!await page.eval(`(${button('Delete for good')}).disabled`)) throw new Error('one that is not archived can be deleted');
  await press('Archive');
  await page.waitFor('all to be archived', `${result} === 'Archived ${COUNT} sessions.'`);

  for (const [percent, deviceScaleFactor] of [[100, 1], [200, 2]]) {
    await page.send('Emulation.setDeviceMetricsOverride', { width: 800, height: 600, deviceScaleFactor, mobile: false });
    await sleep(300);
    const cut = await page.eval(`[...document.querySelectorAll('.ts-view :is(button, input, select, .ts-item > *)')].filter((el) => { const b = el.getBoundingClientRect(); return b.width && (b.right > innerWidth + 1 || b.left < -1 || (el.matches('button, select') && b.bottom > innerHeight)); }).map((el) => el.className)`);
    await page.screenshot(path.join(out, `tidy-800-at-${percent}.png`));
    if (cut.length) throw new Error(`parts stand out of a window 800 wide: ${cut}`);
  }
  await page.send('Emulation.clearDeviceMetricsOverride');

  // Delete: No deletes nothing, and one that is used while the question is open stays.
  await press('Choose all');
  await isChosen(COUNT - 2);
  const ask = async () => {
    await press('Delete for good');
    await page.waitFor('the question', `document.querySelector('.app-dialog-message')?.textContent.startsWith('Delete ${COUNT - 2} sessions?')`);
    await sleep(700); // a key sooner than this is no answer (dialogs.js)
  };
  await ask();
  const question = await page.eval('document.querySelector(".app-dialog-message").textContent');
  if (!question.includes('The newest of them is “Tidy rope 2”, last used ')) throw new Error(`the question does not name the newest: ${question}`);
  await page.screenshot(path.join(out, 'tidy-question.png'));
  await page.escape();
  await sleep(200);
  if (outside().some((entry) => entry.what === 'binned' && entry.file.includes('7e57ab1e'))) throw new Error('it was deleted without a yes');
  await ask();
  fs.utimesSync(fileOf(USED), new Date(), new Date());
  await page.enter();
  await page.waitFor('the end of it', `${result}.startsWith('Deleted ${COUNT - 3} sessions, ')`, 30000);
  await press('Which and why');
  await page.waitFor('the one that stayed, and why', `document.querySelector('.ts-left').textContent.includes('used in the meantime') && document.querySelector('.ts-left').textContent.includes('Tidy rope ${USED}')`);
  await page.screenshot(path.join(out, 'tidy-deleted.png'));
  const there = Array.from({ length: COUNT }, (_, n) => n).filter((n) => fs.existsSync(fileOf(n)));
  if (there.join() !== [PINNED, NAMED, USED].join()) throw new Error(`still there: ${there}`);
  if (fs.existsSync(path.join(folder, idOf(5)))) throw new Error('the agents of a deleted session are still there');

  await page.escape();
  await page.waitFor('the page to close', '!document.querySelector(".ts-view")');

  // Each file is in the bin, and put back by hand it is a session again, in the archive as it was.
  const inBin = (name) => { const found = fs.readdirSync(binDir).filter((one) => one.endsWith(`-${name}`)); if (found.length !== 1) throw new Error(`${found.length} of ${name} in the bin`); return path.join(binDir, found[0]); };
  for (let n = 0; n < COUNT; n++) if (!there.includes(n)) inBin(`${idOf(n)}.jsonl`);
  if (!fs.existsSync(path.join(inBin(idOf(5)), 'subagents', 'agent-1.jsonl'))) throw new Error('its agent is not in the bin');
  await page.waitFor('it to be out of the lists', `!sessionMap.has('${idOf(5)}')`, 15000);
  fs.renameSync(inBin(`${idOf(5)}.jsonl`), fileOf(5));
  fs.renameSync(inBin(idOf(5)), path.join(folder, idOf(5)));
  await page.waitFor('it to be listed again, in the archive', `!!sessionMap.get('${idOf(5)}')?.archived`, 15000);
  fs.rmSync(path.join(folder, idOf(5)), { recursive: true });
  there.push(5);

  // A pinned one has a copy (session-keep.js), and its row would stay without its file.
  await page.eval(`window.api.toggleStar(${JSON.stringify(idOf(PINNED))})`);
  await page.waitFor('its copy to be gone', `window.api.sessionKeepInfo(${JSON.stringify(idOf(PINNED))}).then((info) => !info?.copiedAt)`, 15000);
  for (const n of there) fs.unlinkSync(fileOf(n));
  // The pinned one had a copy, which stays when the transcript goes (session-keep.js).
  await page.waitFor('the copy of the pinned one', `sessionMap.get(${JSON.stringify(idOf(PINNED))})?.onlyCopy === true`, 15000);
  const dropped = await page.eval(`window.api.deleteSessionCopy(${JSON.stringify(idOf(PINNED))})`);
  if (!dropped.ok) throw new Error(`its copy stays: ${dropped.error}`);
  await page.waitFor('the lists to know', `![...sessionMap.keys()].some((id) => id.startsWith('7e57ab1e'))`, 15000);
}

module.exports = { checkTidySessions };
