'use strict';

// `npm run smoke -- --three-wishes-2`: three more moments of a day with many sessions, each with
// real mouse and key events, and what they cost in clicks, keys, looks and seconds, counted as in
// ways.js: some lines of the file beside the terminal that the session is to look at, "all tests
// pass", and the other session that changed the same file. Part of `--all`.
//
//   npm run smoke -- --three-wishes-2 [--app <folder of another version>] [--out <dir>]
//
// The other version is worked in the way that it has. It needs its own node_modules and
// `npm run bundle:codemirror`.

const fs = require('fs');
const path = require('path');
const { encodeProjectPath } = require('../../encode-project-path');
const { App, sleep } = require('./app');
const { row, shown, choose, openOlder, screenOf, says, hasKeyboard, createChecks } = require('./checks');
const { makeTranscript, appendEdit } = require('./transcripts');
const { createHands } = require('./ways');

const session = (n, title) => ({ id: `3b${n}11111-1111-4111-8111-111111111111`, title, project: 'harbor' });
const gate = session(1, 'Paint the gate of the pier'), lamp = session(2, 'Mend the lamp');
const FILE = 'tide table.js';
const WAIT_MS = 15000;

function fill(run) {
  fs.mkdirSync(path.join(run.home, '.claude', 'sessions'), { recursive: true });
  for (const one of [gate, lamp]) {
    const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(run[one.project]));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${one.id}.jsonl`), makeTranscript({ sessionId: one.id, cwd: run[one.project], title: one.title, startMs: Date.now() - 5 * 3600000 }));
  }
  fs.writeFileSync(path.join(run.harbor, FILE), Array.from({ length: 80 }, (_, i) => `const tide${i + 1} = ${i + 1};\n`).join(''));
}

/** What the session claims, and what it did: tests that failed behind a pipe, and an edit after them. */
function claim(run) {
  const file = path.join(run.home, '.claude', 'projects', encodeProjectPath(run.harbor), `${gate.id}.jsonl`);
  const say = (type, content, agoMin) => fs.appendFileSync(file, JSON.stringify({ type, isSidechain: false, sessionId: gate.id, cwd: run.harbor, timestamp: new Date(Date.now() - agoMin * 60000).toISOString(), message: { role: type, content } }) + '\n');
  say('user', 'Paint the gate and run the tests', 6);
  say('assistant', [{ type: 'tool_use', id: 'toolu_tests', name: 'Bash', input: { command: 'npm test 2>&1 | tail -20' } }], 5);
  say('user', [{ type: 'tool_result', tool_use_id: 'toolu_tests', content: `${'a line of the output\n'.repeat(30)}Tests:       1 failed, 23 <b>passed</b>, 24 total\n`.replace(/<\/?b>/g, '') }], 4);
  appendEdit(run.home, run, gate, path.join(run.harbor, FILE), 'toolu_after');
  say('assistant', [{ type: 'text', text: 'The gate is painted and all tests pass.' }], 0);
}

async function runChecks(run, out, results) {
  const at = process.argv.indexOf('--app');
  const appDir = at > 0 && process.argv.includes('--three-wishes-2') ? path.resolve(process.argv[at + 1]) : null;
  const app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log'), ...(appDir && { appDir }) });
  let page = null;
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });
  const hands = createHands();
  const told = [];
  const task = (name, body) => check(name, async () => {
    hands.begin();
    try { await body(); } finally { told.push({ name, ...hands.end() }); }
  });
  const ctrl = (letter, modifiers = 2) => [letter, { code: `Key${letter.toUpperCase()}`, keyCode: letter.toUpperCase().charCodeAt(0), modifiers }];
  const mouse = (type, place, more) => page.send('Input.dispatchMouseEvent', { type, ...place, ...more });
  const menuOpen = `!!document.querySelector('.ctx-menu')`;
  const card = `document.getElementById('sidebar-details-card')`;
  const lineOf = (label) => `(() => { const all = [...${card}.querySelectorAll('.details-lines > span')]; const at = all.findIndex((el) => el.textContent === ${JSON.stringify(label)}); return at < 0 ? '' : all[at + 1].textContent; })()`;
  const boxText = `window.PromptScreen.promptBox(handoffScreenRead('${gate.id}'))`;
  const size = (width, height, deviceScaleFactor) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false });

  /** Drags from one place to another, as one press of the hand. */
  const drag = (from, to) => hands.press(async () => {
    await mouse('mousePressed', from, { button: 'left', clickCount: 1 });
    await mouse('mouseMoved', to, { button: 'left', buttons: 1 });
    await mouse('mouseReleased', to, { button: 'left', clickCount: 1 });
  });

  await check('two sessions run', async () => {
    [page] = await app.windows(1);
    await openOlder(page);
    for (const one of [lamp, gate]) {
      await page.click(`${row(one)} .session-summary`, 'the row');
      await hasKeyboard(page, one.id);
      await says(page, one.id, 'stand-in ready');
    }
  });
  if (results.at(-1).outcome !== 'PASS') return;

  await task('1 three lines of the file beside the terminal, for the session', async () => {
    await page.typeLine('box');
    await page.waitFor('its input box', `${boxText} === ''`);
    if (!appDir) {
      await page.send('Input.insertText', { text: 'look at' });
      await page.waitFor('a word at the prompt', `${boxText} === 'lookat'`);
    }
    await page.eval(`openFileInPanel('${gate.id}', ${JSON.stringify(path.join(run.harbor, FILE))}, { line: 10 })`);
    await page.waitFor('the file', `(${shown('#file-panel-viewer')}) && fpViewerPanel.getContent().includes('tide80')`, WAIT_MS);
    const lineAt = (n) => page.waitFor(`line ${n}`, `(() => { const el = [...document.querySelectorAll('#file-panel-viewer .cm-line')].find((one) => one.textContent === 'const tide${n} = ${n};'); const box = el?.getBoundingClientRect(); return box && { x: box.left + 8, y: box.top + box.height / 2 }; })()`);
    const [first, last] = [await lineAt(12), await lineAt(14)];
    hands.look();
    await drag(first, { x: last.x + 60, y: last.y });
    const quote = process.platform === 'win32' ? '"' : "'";
    const wanted = `${quote}${path.join(run.harbor, FILE)}${quote} lines 12 to 14`;
    await hands.click(page, '#file-panel-viewer .viewer-more-btn', 'the menu of the file', menuOpen);
    hands.look();
    if (!appDir) {
      hands.way('…, Put at the prompt');
      await picture();
      await hands.press(() => choose(page, 'Put at the prompt'), `${boxText}.length > 'lookat'.length`, page);
      await hasKeyboard(page, gate.id, 'after it');
      const text = await page.eval(boxText);
      if (text !== `lookat${wanted.replace(/\s/g, '')}`) throw new Error(`at the prompt: ${text}`);
      if (!(await page.eval(screenOf(gate.id))).includes(`look at ${quote}`)) throw new Error('the path is glued to the word before it');
      await sleep(400);
      if ((await page.eval(screenOf(gate.id))).includes('heard: "')) throw new Error('it was sent');
    } else {
      hands.way('…, Copy path, the terminal, paste, and the numbers of the lines');
      await hands.press(() => choose(page, 'Copy path'), null, page);
      hands.look();
      await page.eval(`openSessions.get('${gate.id}').terminal.element.setAttribute('data-smoke', 'gate')`);
      await hands.click(page, '[data-smoke="gate"] .xterm-screen', 'the terminal');
      await hasKeyboard(page, gate.id);
      await hands.key(page, ...ctrl('v'), `${boxText}.length > 0`);
      await hands.type(page, ' lines 12 to 14 ');
    }
    await page.screenshot(path.join(out, 'wish2-prompt.png'));
    await page.click('#file-panel-viewer .fp-close-btn', 'Close');
    await page.waitFor('the panel to close', '!document.getElementById("file-panel").classList.contains("open")');
  });

  await task('2 it says that all tests pass: is it so', async () => {
    claim(run);
    await page.waitFor('it in main', `window.api.sessionAsked('${gate.id}').then((a) => a.said.includes('all tests pass'))`, WAIT_MS);
    hands.look();
    await hands.click(page, '#header-more-btn', 'More in the header', menuOpen);
    if (!appDir) {
      hands.way('…, Details');
      await hands.press(() => choose(page, 'Details'), `${lineOf('Last tests')}.length > 0`, page);
      hands.look();
      const text = await page.eval(lineOf('Last tests'));
      if (!/^\d+:\d\d [AP]M: npm test 2>&1 \| tail -20\nTests: 1 failed, 23 passed, 24 total\n1 file changed after that$/.test(text)) throw new Error(`Last tests: ${text}`);
      await picture();
      for (const [width, scale] of [[800, 1], [800, 2]]) {
        await size(width, 600, scale);
        await page.waitFor('it to be within the window', `(() => { const { left, top, right, bottom } = ${card}.getBoundingClientRect(); return left >= 0 && top >= 0 && right <= innerWidth && bottom <= innerHeight && ${card}.scrollWidth <= ${card}.clientWidth; })()`);
        await page.screenshot(path.join(out, `wish2-details-${width}-${scale}.png`));
      }
      await page.send('Emulation.clearDeviceMetricsOverride');
    } else {
      hands.way('…, Message history, back to the call, its result; Changed files, and compare the times');
      await hands.press(() => choose(page, 'Message history'), `document.getElementById('jsonl-viewer-body').textContent.includes('npm test')`, page);
      hands.look(3); // the call, its result, its time
      await picture();
      await hands.click(page, `${row(gate)} .session-summary`, 'the row, to go back', `sessionOnScreen() === '${gate.id}'`);
      await hands.click(page, '#session-files-btn', 'Changed files', `!!document.querySelector('.sf-row')`);
      hands.look(2);
    }
    await page.escape();
  });

  await task('3 another session changed the same file: go there', async () => {
    appendEdit(run.home, run, lamp, path.join(run.harbor, FILE), 'toolu_other');
    await page.waitFor('main to know it', 'Object.keys(sessionFilesOverlaps).length === 2', WAIT_MS);
    await page.click(`${row(gate)} .session-summary`, 'the row');
    await hasKeyboard(page, gate.id);
    hands.look();
    await hands.click(page, '#header-more-btn', 'More in the header', menuOpen);
    await hands.press(() => choose(page, 'Details'), `${lineOf('Shared files')}.length > 0`, page);
    hands.look();
    const text = await page.eval(lineOf('Shared files'));
    if (text !== `${FILE}: also \u201c${lamp.title}\u201d`) throw new Error(`Shared files: ${text}`);
    if (!appDir) {
      hands.way('…, Details, the name');
      await size(800, 600, 2);
      await picture();
      await page.send('Emulation.clearDeviceMetricsOverride');
      const name = `[...${card}.querySelectorAll('.details-link')].find((el) => el.textContent.includes(${JSON.stringify(lamp.title)}))`;
      await page.eval(`${name}.setAttribute('data-smoke', 'other')`);
      await hands.click(page, '.details-link[data-smoke="other"]', 'the name', `sessionOnScreen() === '${lamp.id}'`);
    } else {
      hands.way('…, Details, close, and the quick switcher by the name');
      await hands.key(page, 'Escape', { keyCode: 27 }, `${card}.hidden`);
      await hands.key(page, ...ctrl('P', 10), shown('.quick-switch'));
      await hands.type(page, 'lamp', `document.querySelectorAll('.quick-switch-row').length > 0`);
      hands.look();
      await hands.key(page, 'Enter', { keyCode: 13, text: '\r' }, `sessionOnScreen() === '${lamp.id}'`);
    }
    await hasKeyboard(page, lamp.id, 'of the other one');
  });

  console.log(`\n${'task'.padEnd(62)}clicks  keys looks seconds  way`);
  for (const t of told) console.log(`${t.name.padEnd(62)}${String(t.clicks).padStart(6)}${String(t.keys).padStart(6)}${String(t.looks).padStart(6)}${t.seconds.toFixed(1).padStart(8)}  ${t.way}`);
  console.log('');
}

module.exports = { projects: { harbor: 'harbor' }, fill, runChecks, totalMs: 120000 };
