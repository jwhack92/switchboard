'use strict';

// A set of its own with `--all`: the messages of a very long conversation. Its first message, a bookmark
// and a hit of the search are there without all that is in between, the search says what it has while it
// reads, a long output is laid out in pieces, and nothing stays once it is closed. Alone: npm run smoke -- --huge-messages

const fs = require('fs');
const path = require('path');
const { App, sleep } = require('./app');
const { shown, row, choose, openOlder, viewMessages, createChecks } = require('./checks');
const { encodeProjectPath } = require('../../encode-project-path');
const { makeTranscript } = require('./transcripts');

const huge = { id: 'ab111111-1111-4111-8111-111111111111', title: 'Read the logs of ten years' };
const other = { id: 'ab222222-2222-4222-8222-222222222222', title: 'A small one' };
const BYTES = 12 * 1024 * 1024;
const LINES = 20000;
const output = Array.from({ length: LINES }, (_, i) => `line ${i + 1} of the harbor log`).join('\n');
const uuid = (n) => `${String(n).padStart(8, '0')}-${huge.id.slice(9)}`;

function fill(run) {
  const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(run.harbor));
  fs.mkdirSync(dir, { recursive: true });
  const startMs = Date.now() - 86400000;
  fs.writeFileSync(path.join(dir, `${huge.id}.jsonl`), makeTranscript({ sessionId: huge.id, cwd: run.harbor, title: huge.title, startMs, minBytes: BYTES, blocks: [
    ['assistant', [{ type: 'tool_use', id: 'toolu_log', name: 'Bash', input: { command: 'cat harbor.log' } }]],
    ['user', [{ type: 'tool_result', tool_use_id: 'toolu_log', content: output }]],
    ['assistant', [{ type: 'text', text: 'That is the whole log.' }]],
  ] }));
  fs.writeFileSync(path.join(dir, `${other.id}.jsonl`), makeTranscript({ sessionId: other.id, cwd: run.harbor, title: other.title, startMs }));
}

async function runChecks(run, out, results) {
  const app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log') });
  let page = null;
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });
  const messages = `(${shown('#jsonl-viewer')}) && !!document.querySelector('.jsonl-slice > *')`;
  const inView = (n) => `(() => { const el = document.querySelector('#jsonl-viewer-body [data-uuid="${uuid(n)}"]'); if (!el) return false; const a = el.getBoundingClientRect(), b = jsonlViewerBody.getBoundingClientRect(); return a.bottom > b.top && a.top < b.bottom; })()`;
  const count = `document.querySelector('#history-find .terminal-search-count')?.textContent`;
  const say = (what, is) => { if (!is) throw new Error(what); };
  const few = async () => { const n = await page.eval(`document.querySelectorAll('#jsonl-viewer-body .jsonl-entry').length`); say(`${n} messages were written for it`, n < 2500); };
  const open = async () => { await viewMessages(page, huge); await page.waitFor('the messages', `${messages} && jsonlViewerSessionId.textContent === '${huge.id}'`); };
  const newest = async () => { await page.click('#history-newest-btn', 'Newest'); await page.waitFor('the end', inView(await last())); };
  const last = () => page.eval(`window.lastMessage ??= Number([...document.querySelectorAll('#jsonl-viewer-body [data-uuid]')].at(-1).dataset.uuid.slice(0, 8))`);

  await check('a conversation of 12 MB opens at its end', async () => {
    [page] = await app.windows(1);
    await page.waitFor('the page to be loaded', 'document.readyState === "complete" && window._getMyWindowId() != null');
    await openOlder(page);
    await page.waitFor('its row', `document.querySelector(${JSON.stringify(row(huge))})`, 20000);
    await open();
    say('its end is not in view', await page.eval(inView(await last())));
  });

  await check('of a long output the browser lays out what is in view, and all of it can be read and copied', async () => {
    await page.eval(`(() => { const box = [...document.querySelectorAll('.jsonl-tool-result')].at(-1); box.id = 'smoke-output'; box.scrollIntoView({ block: 'center' }); })()`);
    const facts = `(({ textContent, scrollHeight, childElementCount }) => ({ same: textContent.length === ${output.length}, scrollHeight, pieces: childElementCount }))(document.querySelector('#smoke-output pre'))`;
    const folded = await page.eval(facts);
    say(`folded it is ${JSON.stringify(folded)}`, folded.same && folded.pieces > 5 && folded.scrollHeight < 5000);
    await page.click('#smoke-output .jsonl-fold-btn', 'Show all');
    await page.waitFor('the whole output', `document.querySelector('#smoke-output .jsonl-fold-btn').textContent === 'Show less'`);
    const { scrollHeight } = await page.eval(facts);
    const should = LINES * 11 * 1.4;
    say(`${LINES} lines are ${scrollHeight} px high`, Math.abs(scrollHeight - should) < should / 10);
    await page.eval(`document.querySelector('#smoke-output pre').scrollTop = 1e6`);
    await sleep(300);
    // Where two pieces meet there is neither a gap nor a line twice.
    const steps = await page.eval(`(() => { const els = [...document.querySelectorAll('#smoke-output .jsonl-piece')]; return els.slice(1).map((el, i) => Math.round(el.getBoundingClientRect().top - els[i].getBoundingClientRect().bottom)); })()`);
    say(`the pieces are apart: ${steps}`, steps.every((px) => px === 0));
    await picture();
    await page.eval(`{ const pieces = document.querySelectorAll('#smoke-output .jsonl-piece'); getSelection().setBaseAndExtent(pieces[1].firstChild, 0, pieces[2].firstChild, 5); }`);
    const copied = await page.eval('getSelection().toString()');
    say(`a selection over two pieces gives ${JSON.stringify(copied.slice(-60))}`, output.includes(copied));
    await page.eval('getSelection().removeAllRanges()');
    await page.click('#smoke-output .jsonl-fold-btn', 'Show less');
  });

  await check('its first message comes without the ones in between, and Newest leads back', async () => {
    await page.eval(`jsonlViewerBody.scrollTop = jsonlViewerBody.scrollHeight`);
    await page.click('.jsonl-earlier-start', 'Go to the first message');
    await page.waitFor('the first message', `${inView(0)} && jsonlViewerBody.scrollTop === 0`);
    await few();
    await picture();
    await newest();
    await few();
    say('it is not the end', await page.eval('!historyPage.behind && document.getElementById("history-newest-btn").hidden'));
  });

  await check('a reader who goes on from there gets what follows, and nothing moves', async () => {
    await page.click('.jsonl-earlier-start', 'Go to the first message');
    await page.waitFor('the first message', inView(0));
    for (let i = 0; i < 40; i++) {
      await page.eval(`jsonlViewerBody.scrollTop += jsonlViewerBody.clientHeight * 3`);
      await sleep(30);
    }
    const numbers = await page.eval(`[...document.querySelectorAll('#jsonl-viewer-body [data-uuid]')].map((el) => Number(el.dataset.uuid.slice(0, 8)))`);
    say(`only ${numbers.length} messages came`, numbers.length > 200);
    say('one is missing or twice', numbers.every((n, i) => n === i));
  });

  await check('a bookmark far up is there at once', async () => {
    await newest();
    await page.eval(`window.api.putBookmark({ messageId: '${uuid(401)}', sessionId: '${huge.id}', note: '', text: 'Answer 201', at: new Date(${Date.now() - 86000000}).toISOString() })`);
    await page.waitFor('the button of the bookmarks', shown('#history-marks-btn'));
    await page.click('#history-marks-btn', 'Bookmarks');
    await page.click('.history-marks-list button', 'the bookmark');
    await page.waitFor('its message', `${inView(401)} && document.activeElement.dataset.uuid === '${uuid(401)}'`);
    await few();
    await picture();
  });

  await check('closed, nothing of it stays, and it opens where it was left', async () => {
    await sleep(400);
    await viewMessages(page, other);
    await page.waitFor('the other one', `jsonlViewerSessionId.textContent === '${other.id}' && !document.querySelector('[data-uuid="${uuid(401)}"]')`);
    await page.eval('hideAllViewers()');
    await page.waitFor('the view to be empty', `!jsonlViewerBody.childElementCount`);
    await open();
    await page.eval('window.smokePage = new WeakRef(historyPage.el); 1');
    await page.eval('hideAllViewers(); 1');
    await page.waitFor('the view to be empty', `!jsonlViewerBody.childElementCount`);
    for (let i = 0; i < 20 && await page.eval('!!smokePage.deref()'); i++) { await page.send('HeapProfiler.collectGarbage'); await sleep(100); }
    say('something still holds its messages', await page.eval('!smokePage.deref()'));
    await open();
    await page.waitFor('the place it was left at', inView(401));
    await few();
  });

  await check('closed while a place is still looked for, nothing of it stays either', async () => {
    await page.eval('window.smokePage = new WeakRef(historyPage.el); void historySeek.start("toolu_none"); 1');
    await page.eval('hideAllViewers(); 1');
    for (let i = 0; i < 20 && await page.eval('!!smokePage.deref()'); i++) { await page.send('HeapProfiler.collectGarbage'); await sleep(100); }
    say('something still holds its messages', await page.eval('!smokePage.deref()'));
    await open();
  });

  await check('a narrower window leaves the reader at the message', async () => {
    await page.eval(`showHistoryPlace(historyPage, { uuid: '${uuid(401)}' }).then(() => historyGoTo({ entry: document.querySelector('[data-uuid="${uuid(401)}"]'), from: 50 }))`);
    await sleep(300);
    for (const width of [800, 1100, 700]) {
      await page.send('Emulation.setDeviceMetricsOverride', { width, height: 700, deviceScaleFactor: 1, mobile: false });
      await sleep(300);
      say(`at ${width} px it is out of view`, await page.eval(inView(401)));
    }
    await picture();
    await page.send('Emulation.clearDeviceMetricsOverride');
    await sleep(300);
    say('it is out of view', await page.eval(inView(401)));
  });

  await check('Enter in a search whose message is not there yet goes to the next match', async () => {
    await newest();
    await page.eval(`historyFind.openAt({ find: 'about the harbor', uuid: 'none' })`);
    for (let i = 0; i < 10; i++) { await page.enter(); await sleep(20); } // an error of the page ends the check
    await page.waitFor('the whole number', `/^\\d+ of \\d+$/.test(${count})`, 20000);
    await page.escape();
    await page.eval('hideAllViewers()'); // what is read is read: the next one begins anew
    await open();
  });

  await check('a search goes to what it has while it reads the rest, and then has the whole number', async () => {
    await newest();
    await page.click('#history-find-btn', 'Find');
    await page.eval(`window.seenCounts = []; new MutationObserver(() => seenCounts.push(${count})).observe(document.querySelector('#history-find .terminal-search-count'), { childList: true, characterData: true, subtree: true })`);
    await page.send('Input.insertText', { text: 'about the harbor' });
    const questions = Math.floor((await last() - 3) / 2) - 1; // the first one is its title
    await page.waitFor('the whole number', `/ of ${questions}$/.test(${count})`, 20000);
    const seen = await page.eval('seenCounts');
    say(`it said only ${seen.slice(0, 3)}`, seen.some((text) => /^\d+ of \d+\+$/.test(text)));
    const at = Number(/^\d+/.exec(await page.eval(count))[0]);
    say(`it stands at ${at} of ${questions}, and the reader was at the end`, at > questions - 10);
    for (let i = at; i <= questions; i++) await page.enter();
    await page.waitFor('round to the first one', `${count} === '1 of ${questions}'`);
    await picture();
    await page.eval(`{ const field = document.querySelector('#history-find input'); field.value = 'line 19999 of'; field.dispatchEvent(new Event('input')); }`);
    await page.waitFor('the one in the long output', `${count} === '1 of 1'`);
    say('it is not in view', await page.eval(`(() => { const [mark] = CSS.highlights.get('history-find-now'); const range = document.createRange(); range.setStart(mark.startContainer, mark.startOffset); range.setEnd(mark.endContainer, mark.endOffset); const a = range.getBoundingClientRect(), b = jsonlViewerBody.getBoundingClientRect(); return range.toString() === 'line 19999 of' && a.top >= b.top && a.bottom <= b.bottom; })()`));
    await page.escape();
  });

  await check('replaced by a shorter one while it is read, it says so', async () => {
    await page.eval('hideAllViewers()');
    await open();
    await newest().catch(() => {});
    const file = path.join(run.home, '.claude', 'projects', encodeProjectPath(run.harbor), `${huge.id}.jsonl`);
    fs.writeFileSync(file, makeTranscript({ sessionId: huge.id, cwd: run.harbor, title: huge.title, startMs: Date.now() - 1000 }));
    await page.click('.jsonl-earlier-start', 'Go to the first message');
    await page.waitFor('what it says', `document.querySelector('.jsonl-earlier.failed')?.textContent.includes('written anew') && document.getElementById('history-note').textContent.includes('written anew')`);
  });
}

module.exports = { projects: { harbor: 'harbor' }, totalMs: 2 * 60 * 1000, fill, runChecks };
