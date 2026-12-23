'use strict';

// `npm run smoke -- --three-wishes-3`: three moments of keeping up with many sessions, each with
// real mouse and key events, and what they cost in clicks, keys, looks and seconds, counted as in
// ways.js: read what three finished sessions said, keep a decision for all sessions to come, and
// keep what is left for tomorrow. Part of `--all`.
//
//   npm run smoke -- --three-wishes-3 [--app <folder of another version>] [--out <dir>]
//
// The other version is worked in the way that it has. It needs its own node_modules and
// `npm run bundle:codemirror`.

const fs = require('fs');
const path = require('path');
const { encodeProjectPath } = require('../../encode-project-path');
const { App, sleep } = require('./app');
const { row, shown, choose, openOlder, says, hasKeyboard, createChecks } = require('./checks');
const { makeTranscript, appendTurn } = require('./transcripts');
const { createHands } = require('./ways');

const [here, ...finished] = ['Watch the gate', 'Paint the gate', 'Mend the lamp', 'Count the boats'].map((title, i) => ({ id: `3c${i + 1}11111-1111-4111-8111-111111111111`, title, project: 'harbor' }));
const answerOf = ({ title }) => [`## ${title}: done`, 'It took <img src=x onerror="window.hurt=1"> three tries, and [the plan](docs/plan.md) is [here](https://harbor.example/).', '| boat | color |\n|---|---|\n| one | red |',
  ...Array.from({ length: 24 }, (_, i) => `${i + 1}. The tide moves number ${i + 1} of this table a little.`), `The last word on "${title}".`].join('\n\n');
const DECISION = 'Amounts are always in cents.';
const LEFT = ['Mend the third lamp', 'Ask who has the key', 'Paint the back of the gate'];
const BRIEF = '# Harbor\r\n\r\nThe sea is north.\r\n';
const WAIT_MS = 15000;

function fill(run) {
  fs.mkdirSync(path.join(run.home, '.claude', 'sessions'), { recursive: true });
  const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(run.harbor));
  fs.mkdirSync(dir, { recursive: true });
  for (const one of [here, ...finished]) fs.writeFileSync(path.join(dir, `${one.id}.jsonl`), makeTranscript({ sessionId: one.id, cwd: run.harbor, title: one.title, startMs: Date.now() - 5 * 3600000 }));
  fs.writeFileSync(path.join(run.harbor, 'CLAUDE.md'), BRIEF);
}

async function runChecks(run, out, results) {
  const at = process.argv.indexOf('--app');
  const appDir = at > 0 && process.argv.includes('--three-wishes-3') ? path.resolve(process.argv[at + 1]) : null;
  const app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log'), ...(appDir && { appDir }) });
  let page = null;
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });
  const hands = createHands();
  const told = [];
  const task = (name, body) => check(name, async () => {
    hands.begin();
    try { await body(); } finally { told.push({ name, ...hands.end() }); }
  });
  const js = JSON.stringify;
  const ctrl = (letter, modifiers = 2) => [letter, { code: `Key${letter.toUpperCase()}`, keyCode: letter.toUpperCase().charCodeAt(0), modifiers }];
  const AWAY = ctrl('S', 10);
  const go = async ({ id }) => { await page.click(`${row({ id })} .session-summary`, 'the row'); await hasKeyboard(page, id); };
  const type = ({ id }, text) => page.eval(`window.api.sendInput(${js(id)}, ${js(text)})`);
  const mouse = (kind, place, more) => page.send('Input.dispatchMouseEvent', { type: kind, ...place, ...more });
  const size = (width, height, deviceScaleFactor) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false });
  const menuOpen = `!!document.querySelector('.ctx-menu')`;
  const nothingOut = (box) => page.waitFor('nothing to stand out of the window', `(() => { const { left, right } = document.querySelector(${js(box)}).getBoundingClientRect(); return left >= 0 && right <= innerWidth && document.documentElement.scrollWidth <= innerWidth; })()`);
  /** Finds an element by a piece of code, for a click that needs a selector. */
  const marked = async (what, find) => {
    await page.waitFor(what, `(() => { document.querySelector('[data-smoke="here"]')?.removeAttribute('data-smoke'); const el = ${find}; el?.setAttribute('data-smoke', 'here'); return !!el; })()`);
    return '[data-smoke="here"]';
  };
  const listed = `document.querySelector('.wa-count') && !document.querySelector('.wa-count').textContent.startsWith('Looking')`;
  const block = ({ title }) => `[...document.querySelectorAll('.wa-item')].find((el) => el.querySelector('.wa-name').textContent === ${js(title)})`;

  /** Draws lines into the terminal, and drags over them from the first letter to the last. Answers a place in them. */
  async function select(lines) {
    await page.eval(`new Promise((done) => openSessions.get(${js(here.id)}).terminal.write(${js(`\r\n${lines.join('\r\n')}\r\n`)}, done)).then(() => 1)`);
    const place = (text, atEnd) => page.waitFor(`"${text}" on the screen`, `(() => {
      const { terminal } = openSessions.get(${js(here.id)}), { active } = terminal.buffer;
      const box = terminal.element.querySelector('.xterm-screen').getBoundingClientRect();
      for (let y = terminal.rows - 1; y >= 0; y--) {
        const x = active.getLine(active.viewportY + y).translateToString(true).lastIndexOf(${js(text)});
        if (x >= 0) return { x: box.left + (x + ${atEnd ? text.length : 0.2}) * box.width / terminal.cols, y: box.top + (y + 0.5) * box.height / terminal.rows };
      }
      return null;
    })()`);
    const from = await place(lines[0].trim(), false), to = await place(lines.at(-1).trim(), true);
    await mouse('mousePressed', from, { button: 'left', clickCount: 1 });
    await mouse('mouseMoved', to, { button: 'left', buttons: 1 });
    await mouse('mouseReleased', to, { button: 'left', clickCount: 1 });
    await page.waitFor('it to be selected', `openSessions.get(${js(here.id)}).terminal.getSelection().includes(${js(lines.at(-1).trim())})`);
    return { x: from.x + 12, y: from.y };
  }
  const rightClick = (place) => async () => { for (const kind of ['mousePressed', 'mouseReleased']) await mouse(kind, place, { button: 'right', clickCount: 1 }); };

  /** Its mark goes: choose() finds the entry behind it by the same one. */
  const keepIn = async () => { await choose(page, 'Keep in'); await page.eval(`document.querySelectorAll('[data-smoke="chosen"]').forEach((el) => el.removeAttribute('data-smoke'))`); };

  let project = null;
  await check('four sessions run, and three finish while nobody looks', async () => {
    [page] = await app.windows(1);
    await openOlder(page);
    project = await page.eval(`window.api.createProject(${js({ name: 'Harbor', folders: [{ path: run.harbor, mode: 'in-place' }] })}).then((made) => made.project || Promise.reject(new Error(made.error)))`);
    for (const one of [...finished, here]) { await go(one); await says(page, one.id, 'stand-in ready'); }
    await page.eval('loadProjects()');
    await page.waitFor('the project', `!!cachedProjectTreeAll?.projects.some((one) => one.id === ${js(project.id)})`, WAIT_MS);
    await page.key(...AWAY);
    await page.waitFor('the list', listed);
    await page.eval(`document.querySelector('.wa-bar button:not([hidden])')?.click()`);
    await page.key(...AWAY);
    await hasKeyboard(page, here.id);
    await sleep(1100);    // LOOK_MS of while-away.js
    for (const one of finished) await type(one, 'work\r');
    for (const one of finished) await page.waitFor('it to work', `sessionSignals.get(${js(one.id)})?.busy`);
    await sleep(1100);
    for (const one of finished) await type(one, 'rest\r');
    for (const one of finished) {
      await page.waitFor('it to be done', `!sessionSignals.get(${js(one.id)})?.busy`);
      appendTurn(run.home, run, one, [], `toolu_${one.id.slice(0, 3)}`, 'done', answerOf(one));
    }
  });
  if (results.at(-1).outcome !== 'PASS') return;

  await task('1 three have finished: read all that they said', async () => {
    const open = () => hands.key(page, ...AWAY, `${listed} && [...document.querySelectorAll('.wa-text')].some((el) => el.textContent.includes('done'))`);
    await open();
    hands.look();
    if (appDir) {
      hands.way('the list, and for each: its name, the wheel up to where the answer begins, the list again');
      for (const [i, one] of finished.entries()) {
        if (i) await open();
        await hands.click(page, await marked('its name', `${block(one)}?.querySelector('.wa-open')`), 'its name', `sessionOnScreen() === ${js(one.id)}`);
        hands.look(2);    // where it begins, and the answer
      }
      await picture();
      return;
    }
    hands.way('the list, and Whole answer at each');
    for (const [i, one] of finished.entries()) {
      const button = await marked('the button', `${block(one)}?.querySelector('.wa-more:not([hidden])')`);
      const top = await page.eval(`(() => { const el = document.querySelector(${js(button)}); el.scrollIntoView({ block: 'nearest' }); return el.getBoundingClientRect().top; })()`);
      await hands.click(page, button, 'Whole answer', `${block(one)}.querySelector('.wa-whole').offsetParent && ${block(one)}.querySelector('.wa-whole').textContent.includes(${js(`The last word on "${one.title}"`)})`);
      hands.look();
      const seen = await page.eval(`(() => { const el = ${block(one)}, whole = el.querySelector('.wa-whole'); return {
        moved: Math.abs(document.querySelector(${js(button)}).getBoundingClientRect().top - ${top}) > 1, says: document.querySelector(${js(button)}).textContent, hurt: !!window.hurt || !!whole.querySelector('img'),
        tag: whole.textContent.includes('<img src=x'), links: [...whole.querySelectorAll('a')].map((a) => a.textContent).join(), table: !!whole.querySelector('td'), short: el.querySelector('.wa-text').offsetParent !== null }; })()`);
      if (js(seen) !== js({ moved: false, says: 'Less', hurt: false, tag: true, links: 'here', table: true, short: false })) throw new Error(`the answer: ${js(seen)}`);
      if (i) continue;
      await picture();
      for (const [width, scale] of [[800, 1], [800, 2], [1280, 2]]) {
        await size(width, 700, scale);
        await nothingOut('.wa-view');
        await page.screenshot(path.join(out, `wish3-answer-${width}-${scale}.png`));
      }
      await page.send('Emulation.clearDeviceMetricsOverride');
    }
  });

  if (!appDir) {
    await check('what was read whole is read in the list too, its block stays until the panel closes, and Less takes it back', async () => {
      const [first, second] = finished;
      if (await page.eval(`document.querySelectorAll('.wa-item').length`) !== 3) throw new Error('a block went away');
      for (const one of finished) await page.waitFor('no mark in the list', `!document.querySelector(${js(row(one))}).classList.contains('response-ready')`);
      const button = await marked('Less', `${block(first)}.querySelector('.wa-more')`);
      await page.eval(`document.querySelector(${js(button)}).focus()`);
      await page.enter();
      await page.waitFor('the short text', `${block(first)}.querySelector('.wa-text').offsetParent && !${block(first)}.querySelector('.wa-whole').offsetParent && document.querySelector(${js(button)}).getAttribute('aria-expanded') === 'false'`);
      await page.escape();
      await hasKeyboard(page, here.id, 'after the panel');
      // One that goes on is news again.
      await type(second, 'work\r');
      await page.waitFor('it to work', `sessionSignals.get(${js(second.id)})?.busy`);
      await type(second, 'rest\r');
      await page.waitFor('it to be done', `!sessionSignals.get(${js(second.id)})?.busy`);
      await page.key(...AWAY);
      await page.waitFor('only that one', `${listed} && document.querySelectorAll('.wa-item').length === 1 && !!${block(second)}`);
      await page.escape();
      await hasKeyboard(page, here.id, 'after the panel');
    });
  }

  if (!appDir) {
    await check('a long answer with the keyboard alone, at 150 percent: the focus stays in view, and code grows with the text', async () => {
      await go(here);
      for (const one of finished) { await type(one, 'work\r'); await page.waitFor('it to work', `sessionSignals.get(${js(one.id)})?.busy`); }
      await sleep(1100);
      for (const one of finished) await type(one, 'rest\r');
      for (const one of finished) {
        await page.waitFor('it to be done', `!sessionSignals.get(${js(one.id)})?.busy`);
        appendTurn(run.home, run, one, [], `toolu_k${one.id.slice(0, 3)}`, 'done', `${answerOf(one)}\n\n\`\`\`\n${'the tide\n'.repeat(200)}\`\`\``);
      }
      await page.key(...AWAY);
      await page.waitFor('three', `${listed} && document.querySelectorAll('.wa-more:not([hidden])').length === 3`);
      const seen = (sel) => `(() => { const box = document.querySelector('.wa-list').getBoundingClientRect(), el = document.activeElement.getBoundingClientRect(); return document.activeElement.matches(${js(sel)}) && el.top >= box.top - 1 && el.bottom <= box.bottom + 1; })()`;
      const lineHeight = `document.querySelector('.wa-whole pre').getBoundingClientRect().height`;
      for (let i = 1; i <= 3; i++) {
        await page.eval(`document.querySelector('.wa-item:nth-child(${i}) .wa-more').focus()`);
        await page.enter();
        await page.waitFor('the whole of it', `!document.querySelector('.wa-item:nth-child(${i}) .wa-whole').hidden`);
      }
      const small = await page.eval(lineHeight);
      await page.eval(`document.documentElement.style.setProperty('--read-scale', '1.5')`);
      const ratio = await page.eval(lineHeight) / small;
      await page.screenshot(path.join(out, 'wish3-answer-150.png'));
      if (Math.abs(ratio - 1.5) > 0.1) throw new Error(`the code grew ${ratio} times`);
      for (const n of [2, 1]) {
        await page.key('ArrowUp', { keyCode: 38 });
        await page.waitFor(`the name of block ${n} in view`, `document.activeElement.closest('.wa-item:nth-child(${n})') && ${seen('.wa-open')}`);
      }
      await page.eval(`document.querySelector('.wa-item:nth-child(1) .wa-more').focus()`);
      for (let i = 0; i < 3; i++) await page.key('PageDown', { keyCode: 34 });
      await page.enter();
      await page.waitFor('the button in view after Less', seen('.wa-more'));
      await page.eval(`document.documentElement.style.removeProperty('--read-scale')`);
      await page.escape();
      await hasKeyboard(page, here.id, 'after the panel');
    });
  }

  const brief = () => fs.readFileSync(path.join(run.harbor, 'CLAUDE.md'), 'utf8');
  const wanted = `${BRIEF}\r\n${DECISION}\r\n`;
  await task('2 a decision that holds for all sessions to come', async () => {
    await go(here);
    const place = await select([DECISION]);
    hands.look();
    if (appDir) {
      hands.way('copy, Agent files, find CLAUDE.md of the folder, its end, paste, save, and back');
      await hands.key(page, ...ctrl('c'));
      await hands.click(page, '.sidebar-tab[data-tab="memory"]', 'Agent files', `[...document.querySelectorAll('.memory-item, .note-row')].some((el) => el.textContent.includes('CLAUDE.md'))`);
      hands.look();
      await hands.click(page, await marked('CLAUDE.md', `[...document.querySelectorAll('.memory-item, .note-row')].find((el) => el.textContent.includes('CLAUDE.md'))`), 'CLAUDE.md', `[...document.querySelectorAll('.cm-content')].some((el) => el.offsetParent && el.textContent.includes('sea is north'))`);
      await hands.click(page, await marked('the text', `[...document.querySelectorAll('.cm-content')].find((el) => el.offsetParent)`), 'the text');
      await hands.key(page, 'End', { keyCode: 35, modifiers: 2 });
      await hands.key(page, 'Enter', { keyCode: 13, text: '\r' });
      await hands.key(page, ...ctrl('v'));
      await picture();
      await hands.key(page, ...ctrl('s'));
      await page.waitFor('it to be on the disk', `true`);
      await sleep(500);
      if (!brief().includes(DECISION)) throw new Error('not saved');
      await hands.click(page, '.sidebar-tab[data-tab="sessions"]', 'Sessions');
      await hands.click(page, `${row(here)} .session-summary`, 'the row, to go back', `sessionOnScreen() === ${js(here.id)}`);
      return;
    }
    hands.way('right-click, Keep in, CLAUDE.md of this folder, save');
    await hands.press(rightClick(place), menuOpen, page);
    await hands.press(keepIn, `document.querySelectorAll('.ctx-menu').length === 2`, page);
    await picture();
    await hands.press(() => choose(page, 'CLAUDE.md of this folder'), `(${shown('#file-panel-viewer')}) && fpViewerPanel.getContent().includes(${js(DECISION)})`, page);
    await page.waitFor('the keyboard in the file', `!!document.activeElement.closest('#file-panel-viewer .cm-content')`);
    hands.look();
    if (brief() !== BRIEF) throw new Error('it was saved by itself');
    for (const [width, scale] of [[1280, 1], [800, 2]]) {
      await size(width, 700, scale);
      await page.screenshot(path.join(out, `wish3-claude-${width}-${scale}.png`));
    }
    await page.send('Emulation.clearDeviceMetricsOverride');
    await hands.key(page, ...ctrl('s'), `!fpViewerPanel.isDirty()`);
    if (brief() !== wanted) throw new Error(`the file is ${js(brief())}`);
    await page.click('#file-panel-viewer .fp-close-btn', 'Close');
    await page.waitFor('the panel to close', '!document.getElementById("file-panel").classList.contains("open")');
  });

  await task('3 three points that are left for tomorrow', async () => {
    await go(here);
    const place = await select(['Still open:', ...LEFT.map((point) => `  - ${point}`)]);
    const file = path.join(project.root, 'todos.md');
    hands.look();
    if (appDir) {
      hands.way('copy each, Projects, the project, Add, paste, Enter, and back: here once, for the three as one');
      await hands.key(page, ...ctrl('c'));
      await hands.click(page, '.sidebar-tab[data-tab="projects"]', 'Projects', `!!document.querySelector('.proj-row')`);
      await hands.click(page, '.proj-row', 'the project');
      hands.look();
      await picture();
      const add = await marked('Add', `[...document.querySelectorAll('button')].find((el) => el.offsetParent && /todo-add/.test(el.id))`);
      await hands.click(page, add, 'Add', `!!document.querySelector('.ws-todo-input')`);
      await hands.key(page, ...ctrl('v'));
      await hands.key(page, 'Enter', { keyCode: 13, text: '\r' });
      await hands.click(page, '.sidebar-tab[data-tab="sessions"]', 'Sessions');
      await hands.click(page, `${row(here)} .session-summary`, 'the row, to go back');
      return;
    }
    hands.way('right-click, Keep in, Todos of Harbor');
    await hands.press(rightClick(place), menuOpen, page);
    await hands.press(keepIn, `document.querySelectorAll('.ctx-menu').length === 2`, page);
    for (const [width, scale] of [[1280, 1], [1280, 2]]) { await size(width, 720, scale); await page.screenshot(path.join(out, `wish3-menu-${width}-${scale}.png`)); }
    await page.send('Emulation.clearDeviceMetricsOverride');
    await hands.press(() => choose(page, 'Todos of Harbor'), `document.getElementById('status-bar-note').textContent.includes('3 todos added to Harbor')`, page);
    await picture();
    const text = fs.readFileSync(file, 'utf8');
    if (!text.endsWith(LEFT.map((point) => `- [ ] ${point}\n`).join('')) || text.includes('Still open')) throw new Error(`todos.md is ${js(text)}`);
    await hasKeyboard(page, here.id, 'after it');
    // In the morning: Show is gone, the way there is the Projects tab. Now it leads there.
    await page.click('#status-bar-note button', 'Show');
    await page.waitFor('the todos', `[...document.querySelectorAll('#ws-plan-todos *')].some((el) => el.offsetParent && el.textContent.trim() === ${js(LEFT[2])})`, WAIT_MS);
    await page.screenshot(path.join(out, 'wish3-todos.png'));
  });

  console.log(`\n${'task'.padEnd(62)}clicks  keys looks seconds  way`);
  for (const t of told) console.log(`${t.name.padEnd(62)}${String(t.clicks).padStart(6)}${String(t.keys).padStart(6)}${String(t.looks).padStart(6)}${t.seconds.toFixed(1).padStart(8)}  ${t.way}`);
  console.log('');
}

module.exports = { projects: { harbor: 'harbor' }, fill, runChecks, totalMs: 120000 };
