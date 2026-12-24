'use strict';

// A set of its own with `--all`: twelve sessions side by side in the grid. The one that asks is seen
// at once and moves nothing, also when it is out of view; a card shown alone and back again has
// every line and its place; and cards nobody sees lose nothing of what is printed. With real clicks
// and keys. Alone: npm run smoke -- --calm-grid

const fs = require('fs');
const path = require('path');
const { App, sleep } = require('./app');
const { says, hasKeyboard, talk, openOlder, screenOf, createChecks } = require('./checks');
const { encodeProjectPath } = require('../../encode-project-path');
const { makeTranscript } = require('./transcripts');

const COUNT = 12;
const LINES = 300;
const SESSIONS = Array.from({ length: COUNT }, (_, i) => ({ id: `cd${i + 10}1111-1111-4111-8111-111111111111`, title: `Rework the harbor retries ${i + 1}` }));
const q = JSON.stringify;
const GRID = ['G', { code: 'KeyG', keyCode: 71, modifiers: 10 }];

function fill(run) {
  fs.mkdirSync(path.join(run.home, '.claude', 'sessions'), { recursive: true });
  for (const [i, { id, title }] of SESSIONS.entries()) {
    const cwd = i % 2 ? run.lighthouse : run.harbor;
    const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(cwd));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${id}.jsonl`), makeTranscript({ sessionId: id, cwd, title, startMs: Date.now() - (i + 1) * 60000 }));
  }
}

/** Where every card is and how many rows its terminal has, and how far the grid is scrolled. */
const PLACES = `(() => ({ top: Math.round(terminalsEl.scrollTop), cards: [...terminalsEl.querySelectorAll('.grid-card')].map((card) => {
  const at = card.getBoundingClientRect(), { cols, rows } = openSessions.get(card.dataset.sessionId).terminal;
  return [card.dataset.sessionId.slice(0, 4), at.left, at.top + terminalsEl.scrollTop, at.width, at.height, cols, rows].map((n) => (typeof n === 'number' ? Math.round(n) : n)).join();
}) }))()`;

async function runChecks(run, out, results) {
  const app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log') });
  let page = null;
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });
  const size = (width, height, scale) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });
  const type = (id, text) => page.eval(`window.api.sendInput(${q(id)}, ${q(`${text}\r`)})`);
  const card = (id) => `.grid-card[data-session-id="${id}"]`;
  const inView = (id) => page.eval(`isCardSeen(gridCards.get(${q(id)}))`);
  const ORDER = `[...terminalsEl.querySelectorAll('.grid-card')].map((el) => el.dataset.sessionId)`;
  const settle = async () => {
    for (let last = '', same = 0; same < 4;) {
      await sleep(150);
      const now = q(await page.eval(PLACES));
      same = now === last ? same + 1 : 0;
      last = now;
    }
  };
  const same = (what, now, before) => { if (q(now) !== q(before)) throw new Error(`${what}: ${q(now)}, before ${q(before)}`); };
  /** The numbers of the lines a terminal has, as numbered.js prints them. */
  const numbers = async (id) => [...(await page.eval(screenOf(id))).matchAll(/#(\d+):/g)].map((one) => Number(one[1]));
  let order = [];

  await check('twelve cards stand in whole rows at every size, and none is too small to read', async () => {
    [page] = await app.windows(1);
    await size(1536, 864, 1.25);
    await openOlder(page);
    for (const { id } of SESSIONS) await page.eval(`openSession(sessionMap.get(${q(id)})).then(() => 1)`, 20000);
    for (const { id } of SESSIONS) await says(page, id, 'stand-in ready', 20000);
    for (const { id } of SESSIONS) { await type(id, `lines ${LINES} 1`); await says(page, id, `printed to ${LINES}.`, 20000); }
    await page.key(...GRID);
    await page.waitFor('the cards', `document.querySelectorAll('.grid-card').length === ${COUNT}`);
    for (const [width, height, scale] of [[1000, 700, 2], [1280, 720, 2], [1707, 960, 1.5], [2560, 1300, 1], [1536, 864, 1.25]]) {
      await size(width, height, scale);
      await settle();
      const found = await page.eval(`(() => { const view = terminalsEl.clientHeight - 28, cards = [...gridCards].map(([id, el]) => ({ height: el.offsetHeight, width: el.offsetWidth, rows: openSessions.get(id).terminal.rows })); return { view, card: cards[0], alike: new Set(cards.map((one) => one.height + ' ' + one.rows)).size, out: [...document.querySelectorAll('.grid-card-header')].filter((el) => el.scrollWidth > el.clientWidth + 1).length }; })()`);
      const { view, card: one } = found;
      const rows = Math.floor((view + 14) / (one.height + 14));
      if (one.rows < 17 || one.width < 480 || found.alike !== 1 || found.out || (rows > 1 && view - (rows * (one.height + 14) - 14) > rows)) throw new Error(`at ${width}: ${q(found)}`);
      if (width === 2560) await picture();
    }
    order = await page.eval(ORDER);
  });
  if (results.at(-1).outcome !== 'PASS') return;

  await check('a card that asks is filled, has its answers in the header, and nothing moves for it', async () => {
    const id = order[1];
    await page.click(`${card(order[0])} .grid-card-name`, 'the first card');
    await hasKeyboard(page, order[0]);
    await settle();
    const before = await page.eval(PLACES);
    const plain = await page.eval(`getComputedStyle(document.querySelector(${q(`${card(id)} .grid-card-header`)})).backgroundColor`);
    await type(id, 'permit');
    await page.waitFor('the answers', `document.querySelectorAll(${q(`${card(id)} .grid-card-header .ao-choice`)}).length === 3`);
    await settle();
    same('after the question', await page.eval(PLACES), before);
    await page.pointerAway();
    await picture();
    const look = await page.eval(`(() => { const el = document.querySelector(${q(card(id))}), header = getComputedStyle(el.firstChild); return { state: el.dataset.state, fill: header.backgroundColor, moves: el.getAnimations({ subtree: true }).filter((one) => !(one instanceof CSSTransition)).length, name: el.querySelector('.grid-card-name').clientWidth, isMissed: !document.getElementById('grid-needs-btn').hidden }; })()`);
    if (look.state !== 'attention' || look.fill === plain || look.moves || look.name < 60 || look.isMissed) throw new Error(q(look));
    await hasKeyboard(page, order[0], 'still');
    await sleep(700); // a press sooner after a change is no answer (question-card.js)
    await page.click(`${card(id)} .ao-choice[data-n="1"]`, 'Yes');
    await says(page, id, 'answered: 1');
    await page.waitFor('the card to be as the others', `document.querySelector(${q(card(id))}).dataset.state !== 'attention' && !document.querySelector('.grid-answers')`);
    same('after the answer', await page.eval(PLACES), before);
  });

  await check('seven answers have room beside the arrows of a small card, and the last one is sent by a click', async () => {
    const id = order[1];
    await type(id, 'permit many');
    await page.waitFor('the answers', `document.querySelectorAll(${q(`${card(id)} .ao-choice`)}).length === 7`);
    for (const width of [1000, 1920, 1250, 1536]) {
      await size(width, 864, 1.25);
      await settle();
      const wrong = await page.eval(`(() => { const el = document.querySelector(${q(card(id))}), box = (one) => one.getBoundingClientRect(), all = [...el.querySelectorAll('.ao-choice')];
        const cut = all.filter((one) => [...one.children].some((part) => part.offsetWidth && part.scrollWidth > part.clientWidth + 1 && !one.classList.contains('long'))).length;
        return { over: box(all.at(-1)).right > box(el.querySelector('.grid-card-alone-btn')).left, cut, name: el.querySelector('.grid-card-name').clientWidth }; })()`);
      if (wrong.over || wrong.cut || wrong.name < 60) throw new Error(`at ${width}: ${q(wrong)}`);
    }
    await page.pointerAway();
    await picture();
    await sleep(700);
    await page.click(`${card(id)} .ao-choice[data-n="7"]`, 'the seventh');
    await says(page, id, 'answered: 7');
    await page.waitFor('the card to be as the others', `!document.querySelector('.grid-answers')`);
  });

  await check('one that asks out of view is said over the grid, where a click leads to it, and nothing moves until then', async () => {
    const id = order.at(-1);
    const before = await page.eval(PLACES);
    if (await inView(id)) throw new Error('the last card is in view');
    await type(id, 'permit');
    await page.waitFor('the button', `document.getElementById('grid-needs-btn').textContent === '1 needs you \\u2193' && !document.getElementById('grid-needs-btn').hidden`);
    await settle();
    same('after the question', await page.eval(PLACES), before);
    await page.pointerAway();
    await picture();
    // A small window at 200 percent: the line over the cards has room for its buttons, and "Yes" and "No" are whole.
    await size(800, 600, 2);
    await settle();
    const out = await page.eval(`[...document.querySelectorAll('#grid-viewer-header > button:not([hidden])')].filter((el) => el.getBoundingClientRect().right > innerWidth).map((el) => el.id)`);
    if (out.length) throw new Error(`out of the window at 800: ${out}`);
    await page.click('#grid-needs-btn', '1 needs you');
    await hasKeyboard(page, id);
    await page.waitFor('it in view, and the button gone', `isCardSeen(gridCards.get(${q(id)})) && document.getElementById('grid-needs-btn').hidden`);
    await settle();
    const cut = await page.eval(`[...document.querySelectorAll('${card(id)} .ao-choice:not(.long) .ao-label')].filter((el) => el.scrollWidth > el.clientWidth || el.getBoundingClientRect().right > innerWidth).map((el) => el.textContent)`);
    if (cut.length) throw new Error(`cut at 800: ${cut}`);
    await page.key('3', { code: 'Digit3', keyCode: 51, text: '3' }); // answered where one looks
    await says(page, id, 'answered: 3');
    await size(1536, 864, 1.25);
    await settle();
  });

  await check('a card is shown alone and is back with one click or one key each, with every line and at the same place', async () => {
    const id = order[5];
    await page.eval(`gridCards.get(${q(id)}).scrollIntoView({ block: 'center', behavior: 'instant' })`);
    await page.click(`${card(id)} .grid-card-name`, 'the card');
    await hasKeyboard(page, id);
    await settle();
    const [before, lines] = [await page.eval(PLACES), await numbers(id)];
    if (lines.length !== LINES) throw new Error(`${lines.length} lines before`);
    for (const how of ['click', 'key', 'double click']) {
      if (how === 'click') await page.click(`${card(id)} .grid-card-alone-btn`, 'the arrows');
      else if (how === 'key') await page.key(...GRID);
      else {
        const at = await page.pointAt(`${card(id)} .grid-card-name`);
        for (const clickCount of [1, 2]) for (const kind of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type: kind, ...at, button: 'left', clickCount });
      }
      await page.waitFor(`it alone, ${how}`, `!gridViewActive && activeSessionId === ${q(id)} && !document.getElementById('grid-back-btn').hidden`);
      await hasKeyboard(page, id, `alone, ${how}`);
      await settle0(page);
      same(`lines alone, ${how}`, await numbers(id), lines);
      if (how === 'click') await picture();
      if (how === 'key') await page.key(...GRID); else await page.click('#grid-back-btn', 'Grid');
      await page.waitFor('the grid', 'gridViewActive');
      await hasKeyboard(page, id, `in its card, ${how}`);
      await settle();
      same(`the place, ${how}`, await page.eval(PLACES), before);
      same(`lines, ${how}`, await numbers(id), lines);
    }
    await talk(page, id, 'and on');
  });

  await check('a button of a card at the edge of the view does what it says, also when the press takes as long as one of a hand', async () => {
    await page.click(`${card(order[0])} .grid-card-name`, 'the first card');
    await settle();
    // Only the header of the first card below the view, and a little of its terminal.
    const id = await page.eval(`(() => { const all = [...terminalsEl.querySelectorAll('.grid-card')], one = all.find((el) => el.offsetTop > all[0].offsetTop + 2 * all[0].offsetHeight);
      terminalsEl.scrollTo({ top: terminalsEl.scrollTop + one.getBoundingClientRect().top - terminalsEl.getBoundingClientRect().bottom + 60, behavior: 'instant' }); return one.dataset.sessionId; })()`);
    await settle();
    const at = await page.eval(`(() => { const box = document.querySelector(${q(`${card(id)} .grid-card-alone-btn`)}).getBoundingClientRect(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; })()`);
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...at, button: 'left', clickCount: 1 });
    await sleep(120);
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at, button: 'left', clickCount: 1 });
    await page.waitFor('it alone', `!gridViewActive && activeSessionId === ${q(id)}`);
    await page.click('#grid-back-btn', 'Grid');
    await page.waitFor('the grid', 'gridViewActive');
    await settle();
  });

  await check('text that is marked in a card at the edge of the view is the text under the pointer', async () => {
    const id = order.at(-1);
    await page.click(`${card(order[0])} .grid-card-name`, 'the first card');
    await settle();
    await page.eval(`terminalsEl.scrollTo({ top: terminalsEl.scrollTop + gridCards.get(${q(id)}).getBoundingClientRect().top - terminalsEl.getBoundingClientRect().bottom + 200, behavior: 'instant' })`);
    await settle();
    const at = await page.eval(`(() => { const { terminal } = openSessions.get(${q(id)}), box = terminal.element.querySelector('.xterm-screen').getBoundingClientRect(), { active } = terminal.buffer;
      const line = (y) => active.getLine(active.viewportY + y).translateToString(true);
      return { x: box.left + 2, y: box.top + 2.5 * box.height / terminal.rows, row: box.height / terminal.rows, wide: box.width, text: [2, 3, 4].map(line).join('\\n').trimEnd() }; })()`);
    const point = (part) => ({ x: at.x + part * (at.wide - 6), y: at.y + part * 2 * at.row, button: 'left', clickCount: 1 });
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point(0) });
    for (const part of [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1]) { await sleep(30); await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point(part), buttons: 1 }); }
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point(1) });
    same('marked', (await page.eval(`openSessions.get(${q(id)}).terminal.getSelection()`)).replace(/\r/g, '').trimEnd(), at.text);
    await page.waitFor('the card whole in view', `gridCards.get(${q(id)}).getBoundingClientRect().bottom <= terminalsEl.getBoundingClientRect().bottom + 1`);
    await page.eval(`openSessions.get(${q(id)}).terminal.clearSelection()`);
  });

  await check('a double click on an answer sends it, and the grid stays', async () => {
    const id = order[1];
    await page.click(`${card(order[0])} .grid-card-name`, 'the first card');
    await settle();
    await type(id, 'permit');
    await page.waitFor('the answers', `document.querySelectorAll(${q(`${card(id)} .ao-choice`)}).length === 3`);
    await sleep(700);
    const at = await page.pointAt(`${card(id)} .ao-choice[data-n="1"]`, 'Yes');
    for (const clickCount of [1, 2]) {
      for (const kind of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type: kind, x: at.x, y: at.y, button: 'left', clickCount });
      await sleep(120);
    }
    await says(page, id, 'answered: 1');
    if (!await page.eval('gridViewActive')) throw new Error('the card is shown alone');
    await page.waitFor('the card to be as the others', `!document.querySelector('.grid-answers')`);
  });

  await check('the arrow to one that asks out of view is right after a jump past it', async () => {
    await page.eval(`terminalsEl.scrollTo({ top: 0, behavior: 'instant' })`);
    await settle();
    const id = await page.eval(`(() => { const all = [...gridCards].filter(([, el]) => el.getBoundingClientRect().top > terminalsEl.getBoundingClientRect().bottom); return all[0][0]; })()`);
    await type(id, 'permit');
    const says1 = (arrow) => page.waitFor(`the arrow ${arrow}`, `document.getElementById('grid-needs-btn').textContent === '1 needs you ${arrow}'`);
    await says1('\u2193');
    await page.eval(`terminalsEl.scrollTo({ top: terminalsEl.scrollHeight, behavior: 'instant' })`);
    await says1('\u2191');
    await page.click('#grid-needs-btn', '1 needs you');
    await hasKeyboard(page, id);
    await page.key('1', { code: 'Digit1', keyCode: 49, text: '1' });
    await says(page, id, 'answered: 1');
    await settle();
  });

  // Chromium takes contexts away when there are too many of them, or when the driver starts again.
  await check('cards of one width have the same columns, drawn with the graphics card or without', async () => {
    const drawn = `[...gridCards.keys()].map((id) => [...openSessions.get(id).terminal.element.querySelectorAll('canvas')].map((el) => el.getContext('webgl2')).find((gl) => gl && !gl.isContextLost()) || null)`;
    const had = await page.eval(`${drawn}.filter(Boolean).length`);
    if (had) {
      await page.eval(`${drawn}.filter(Boolean).slice(0, 3).forEach((gl) => gl.getExtension('WEBGL_lose_context').loseContext())`);
      await page.waitFor('three without', `${drawn}.filter(Boolean).length <= ${Math.max(0, had - 3)}`);
    }
    const wrong = [];
    for (const [width, height, scale] of [[1920, 1000, 1], [1707, 960, 1.5], [1280, 720, 2], [1536, 864, 1.25]]) {
      await size(width, height, scale);
      await settle();
      const cards = await page.eval(`${drawn}.map((gl, i) => { const id = [...gridCards.keys()][i]; return [!!gl, gridCards.get(id).offsetWidth, openSessions.get(id).terminal.cols]; })`);
      const kinds = new Set(cards.map(([, wide, cols]) => `${wide} px ${cols} columns`));
      if (process.env.SMOKE_TELL) console.log(`  ${width} at ${scale}: ${cards.filter(([gl]) => gl).length} of ${cards.length} with a context, ${[...kinds]}`);
      if (kinds.size !== 1) wrong.push(`at ${width}, ${scale}: ${[...kinds].join(', ')}`);
    }
    if (wrong.length) throw new Error(wrong.join('; '));
    await picture();
  });

  await check('what cards out of view print is held back, and is all there and in order once one looks', async () => {
    await page.eval('terminalsEl.scrollTop = 0');
    const [near, far] = [order[0], order.at(-1)];
    await page.click(`${card(near)} .grid-card-name`, 'the first card');
    await page.waitFor('the last one out of view', `GridCards.isOut(${q(far)})`);
    await page.eval(`window.smokeData = 0; window.api.onTerminalData((id) => { if (id === ${q(far)}) smokeData++; }); 0`);
    await type(far, 'run');
    await sleep(2000);
    const messages = await page.eval('smokeData');
    await page.eval(`gridCards.get(${q(far)}).scrollIntoView({ block: 'nearest', behavior: 'instant' })`);
    await page.waitFor('it in view', `!GridCards.isOut(${q(far)})`);
    await type(far, 'halt');
    await says(page, far, 'the run ended after');
    const text = await page.eval(screenOf(far));
    const seen = [...text.matchAll(/line (\d+) of the run/g)].map((one) => Number(one[1]));
    const said = Number(/the run ended after (\d+) lines/.exec(text)[1]);
    if (seen.length !== said || seen.some((n, i) => n !== i + 1)) throw new Error(`${seen.length} of ${said} lines, or not in order`);
    if (messages > 60) throw new Error(`${messages} messages in two seconds for a card nobody sees`);
  });
}

/** Alone the terminal gets its size a frame or two later. */
async function settle0(page) {
  await page.waitFor('its size', `(() => { const { terminal } = openSessions.get(activeSessionId); const now = terminal.cols + ' ' + terminal.rows; const was = window.smokeSize; window.smokeSize = now; return was === now; })()`);
  await sleep(250);
}

module.exports = { projects: { harbor: 'harbor', lighthouse: 'lighthouse' }, fill, runChecks, totalMs: 150000 };
