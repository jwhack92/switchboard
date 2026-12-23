'use strict';

// `npm run smoke -- --three-wishes`: three moments of a day with many sessions, each with real
// mouse and key events, and what they cost in clicks, keys, looks and seconds, counted as in
// ways.js: what is this session about and is it stuck, a command from an answer in a terminal
// of its own, and a message that was typed and never sent. Part of `--all`.
//
//   npm run smoke -- --three-wishes [--app <folder of another version>] [--out <dir>]
//
// The other version is worked in the way that it has. It needs its own node_modules and
// `npm run bundle:codemirror`.

const fs = require('fs');
const path = require('path');
const { encodeProjectPath } = require('../../encode-project-path');
const { App, sleep } = require('./app');
const { row, shown, choose, rowMenu, openOlder, newWindow, screenOf, says, hasKeyboard, createChecks } = require('./checks');
const { makeTranscript } = require('./transcripts');
const { createHands } = require('./ways');

const [gate, wall] = ['Paint the gate of the pier', 'Mend the wall of the harbor'].map((title, i) => ({ id: `3a${i + 1}11111-1111-4111-8111-111111111111`, title }));
const ASKED = 'Make the gate <b>red</b> on both sides, and say when the rust comes back';
const SAID = 'Both sides are sanded.';
const COMMAND = 'echo tide-is-high';
const WAIT_MS = 15000;

const fileOf = (run, { id }) => path.join(run.home, '.claude', 'projects', encodeProjectPath(run.harbor), `${id}.jsonl`);

/** Lines of a transcript, each at so many minutes ago. */
function append(run, session, ...lines) {
  fs.appendFileSync(fileOf(run, session), lines.map(([ago, type, content]) => JSON.stringify({
    type, isSidechain: false, sessionId: session.id, cwd: run.harbor, timestamp: new Date(Date.now() - ago * 60000).toISOString(), message: { role: type, content },
  }) + '\n').join(''));
}

function fill(run) {
  fs.mkdirSync(path.dirname(fileOf(run, gate)), { recursive: true });
  fs.mkdirSync(path.join(run.home, '.claude', 'sessions'), { recursive: true });
  for (const session of [gate, wall]) fs.writeFileSync(fileOf(run, session), makeTranscript({ sessionId: session.id, cwd: run.harbor, title: session.title, startMs: Date.now() - 3 * 3600000 }));
}

async function runChecks(run, out, results) {
  const at = process.argv.indexOf('--app');
  const appDir = at > 0 && process.argv.includes('--three-wishes') ? path.resolve(process.argv[at + 1]) : null;
  const app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log'), ...(appDir && { appDir }) });
  let page = null;
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });
  const hands = createHands();
  const told = [];
  const task = (name, body) => check(name, async () => {
    hands.begin();
    try { await body(); } finally { told.push({ name, ...hands.end() }); }
  });
  const go = async ({ id }) => { await page.click(`${row({ id })} .session-summary`, 'the row'); await hasKeyboard(page, id); };
  const type = ({ id }, text) => page.eval(`window.api.sendInput(${JSON.stringify(id)}, ${JSON.stringify(text)})`);
  const card = `document.getElementById('sidebar-details-card')`;
  const lineOf = (label) => `(() => { const all = [...${card}.querySelectorAll('.details-lines > span')]; const at = all.findIndex((el) => el.textContent === ${JSON.stringify(label)}); return at < 0 ? '' : all[at + 1].textContent; })()`;
  const size = (width, height, deviceScaleFactor) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false });
  const pill = (where) => where.eval(`(() => { const el = document.querySelector(${JSON.stringify(`${row(wall)} .session-pill`)}); return el.hidden ? '' : el.textContent; })()`);
  const mouse = (kind, place, more) => page.send('Input.dispatchMouseEvent', { type: kind, ...place, ...more });
  const terminals = `[...openSessions.values()].filter((e) => e.session.type === 'terminal' && !e.closed)`;

  /** Drags over the text where it stands last on the screen. Answers a place in it. */
  async function select({ id }, text) {
    const from = await page.waitFor(`"${text}" on the screen`, `(() => {
      const { terminal } = openSessions.get(${JSON.stringify(id)}), { active } = terminal.buffer;
      const box = terminal.element.querySelector('.xterm-screen').getBoundingClientRect();
      for (let y = terminal.rows - 1; y >= 0; y--) {
        const x = active.getLine(active.viewportY + y).translateToString(true).lastIndexOf(${JSON.stringify(text)});
        if (x >= 0) return { x: box.left + (x + 0.2) * box.width / terminal.cols, y: box.top + (y + 0.5) * box.height / terminal.rows, cell: box.width / terminal.cols };
      }
      return null;
    })()`);
    const start = { x: from.x, y: from.y }, end = { x: from.x + from.cell * text.length, y: from.y };
    await mouse('mousePressed', start, { button: 'left', clickCount: 1 });
    await mouse('mouseMoved', end, { button: 'left', buttons: 1 });
    await mouse('mouseReleased', end, { button: 'left', clickCount: 1 });
    await page.waitFor('it to be selected', `openSessions.get(${JSON.stringify(id)}).terminal.getSelection() === ${JSON.stringify(text)}`);
    return { x: start.x + from.cell * 2, y: start.y };
  }

  await check('two sessions run, and one works on what it was asked', async () => {
    [page] = await app.windows(1);
    await openOlder(page);
    for (const session of [wall, gate]) { await go(session); await says(page, session.id, 'stand-in ready'); }
    await type(gate, 'work\r');
    await page.waitFor('it to work', `sessionSignals.get('${gate.id}')?.busy`);
    await says(page, gate.id, 'heard: work');
    await sleep(300); // the stand-in writes that line down too
    append(run, gate, [14, 'user', ASKED], [13, 'assistant', [{ type: 'text', text: SAID }]], [12, 'user', 'yes'], [11, 'assistant', [{ type: 'tool_use', id: 'toolu_wish', name: 'Bash', input: { command: 'npm run paint -- --both' } }]]);
    await go(wall);
  });
  if (results.at(-1).outcome !== 'PASS') return;

  await task('1 a session that works: what was it asked, and is it stuck', async () => {
    hands.look();
    if (!appDir) {
      hands.way('Details, in the menu of its row');
      await hands.click(page, `${row(gate)} .session-more-btn`, 'the menu of the row', `!!document.querySelector('.ctx-menu')`);
      await hands.press(() => choose(page, 'Details'), `${lineOf('Now')}.startsWith('Runs npm')`, page);
      hands.look();
      const lines = { State: /^Working · for \d+s$/, Now: /^Runs npm run paint -- --both · for 11m$/, 'It said': /^Both sides are sanded\.$/ };
      for (const [label, wanted] of Object.entries(lines)) { const text = await page.eval(lineOf(label)); if (!wanted.test(text)) throw new Error(`${label}: ${text}`); }
      const asked = await page.eval(lineOf('You asked'));
      if (!asked.includes(`\u201c${ASKED}\u201d`) || !asked.endsWith('\u201cyes\u201d')) throw new Error(`You asked: ${asked}`);
      await picture();
      await hands.key(page, 'Escape', { keyCode: 27 }, `${card}.hidden`);
      await hasKeyboard(page, wall.id, 'after the details');
    } else {
      hands.way('open it, … , Message history, read back, and return');
      await hands.click(page, `${row(gate)} .session-summary`, 'the row', `sessionOnScreen() === '${gate.id}'`);
      hands.look();
      await hands.click(page, '#header-more-btn', 'More', `!!document.querySelector('.ctx-menu')`);
      await hands.press(() => choose(page, 'Message history'), `document.getElementById('jsonl-viewer-body').textContent.includes('npm run paint')`, page);
      hands.look(2); // the call at the end and its time, and up to the message
      await picture();
      await hands.click(page, `${row(wall)} .session-summary`, 'the row it came from', `sessionOnScreen() === '${wall.id}'`);
    }
  });

  await task('2 a command from an answer, in a terminal of its own', async () => {
    await type(wall, `${COMMAND}\r`);
    await says(page, wall.id, `heard: ${COMMAND}`);
    const place = await select(wall, COMMAND);
    const rightClick = async () => { for (const kind of ['mousePressed', 'mouseReleased']) await mouse(kind, place, { button: 'right', clickCount: 1 }); };
    hands.look();
    const typed = `${terminals}.some((e) => { const b = e.terminal.buffer.active; for (let y = 0; y < b.length; y++) if (b.getLine(y).translateToString(true).includes(${JSON.stringify(COMMAND)})) return true; return false; })`;
    if (!appDir) {
      hands.way('right-click, Put into a new terminal');
      await hands.press(rightClick, `!!document.querySelector('.ctx-menu')`, page);
      await picture();
      await hands.press(() => choose(page, 'Put into a new terminal'), typed, page);
    } else {
      hands.way('copy, find the folder, its menu, New session, Terminal, paste');
      await hands.key(page, 'c', { code: 'KeyC', keyCode: 67, modifiers: 2 });
      hands.look();
      await hands.click(page, '.project-header .project-new-btn', 'the + of the folder', `[...document.querySelectorAll('.new-session-popover button, .ctx-item, .popover-option')].some((el) => el.textContent.includes('Terminal'))`);
      hands.look();
      await page.eval(`[...document.querySelectorAll('.new-session-popover button, .ctx-item, .popover-option')].find((el) => el.textContent.includes('Terminal')).id = 'wish-terminal'`);
      await hands.click(page, '#wish-terminal', 'Terminal', `${terminals}.length === 1 && document.activeElement === ${terminals}[0].terminal.textarea`);
      hands.look();
      await sleep(500);
      await hands.key(page, 'v', { code: 'KeyV', keyCode: 86, modifiers: 2 }, typed);
      await picture();
    }
    const id = await page.eval(`${terminals}[0].session.sessionId`);
    await hasKeyboard(page, id);
    await sleep(500);
    const text = await page.eval(screenOf(id));
    if (/^tide-is-high/m.test(text)) throw new Error('it was run');
    await page.enter();
    await page.waitFor('the command to run on Enter', `/^tide-is-high/m.test(${screenOf(id)})`, WAIT_MS);
    if (!appDir) await page.eval(`window.api.stopSession(${JSON.stringify(id)}, { wait: true }).then(() => 1)`, 20000);
  });

  // The app types a line of its own into the shell at its start (launch-plan.js typeShim), so this profile drops what came before it asks.
  if (!appDir && process.platform === 'linux') {
    await check('a profile that asks for one key gets no letter of the command', async () => {
      const profile = path.join(run.home, '.bash_profile'), answered = path.join(run.home, 'answered');
      fs.writeFileSync(profile, `sleep 1; while read -r -t 0.1 -n 1000 _; do :; done; read -r -n 1 -p "Update now? [y/n] " a; echo "$a" > "${answered}"\n`);
      try {
        await page.eval(`window.RunInTerminal.putIntoNew(${JSON.stringify(run.harbor)}, 'yarn build').then(() => 1)`, WAIT_MS);
        await page.waitFor('a note that says so', `document.body.textContent.includes('it asks something first')`);
        const id = await page.eval(`${terminals}.at(-1).session.sessionId`);
        await says(page, id, 'Update now?');
        await sleep(500);
        if (fs.existsSync(answered)) throw new Error(`it was answered with ${fs.readFileSync(answered, 'utf8')}`);
        await picture();
        await page.eval(`window.api.stopSession(${JSON.stringify(id)}, { wait: true }).then(() => 1)`, 20000);
      } finally { fs.rmSync(profile, { force: true }); }
    });
  }

  await task('3 a message that was typed and never sent: is it found in the list', async () => {
    await go(wall);
    await page.typeLine('box');
    await page.waitFor('its input box', `window.PromptScreen.promptBox(handoffScreenRead('${wall.id}')) === ''`);
    await page.send('Input.insertText', { text: 'and then the fence' });
    await page.waitFor('the text in it', `window.PromptScreen.promptBox(handoffScreenRead('${wall.id}')) === 'andthenthefence'`);
    await sleep(700);
    if (await pill(page)) throw new Error('it is said while one types');
    await go(gate);
    if (!appDir) {
      hands.way('the row says "not sent"');
      await page.waitFor('the mark', `document.querySelector('${row(wall)} .session-pill').textContent === 'not sent' && !document.querySelector('${row(wall)} .session-pill').hidden`, WAIT_MS);
      hands.look();
      await picture();
    } else {
      await sleep(5000);
      if (await pill(page)) throw new Error('this version says it too');
      hands.way('open every session that rests');
      hands.look();
      await hands.click(page, `${row(wall)} .session-summary`, 'the row', `sessionOnScreen() === '${wall.id}'`);
      hands.look();
    }
  });

  if (!appDir) {
    await check('every window says that it was not sent, and it goes when the text is seen, sent or deleted', async () => {
      await newWindow(page);
      await app.windows(2);
      const second = app.pages[1];
      await openOlder(second);
      await second.waitFor('the mark there', `document.querySelector('${row(wall)} .session-pill')?.textContent === 'not sent'`, WAIT_MS);
      await page.send('Page.bringToFront');
      await go(wall);
      await page.waitFor('no mark', `document.querySelector('${row(wall)} .session-pill').hidden`);
      await second.waitFor('none there', `document.querySelector('${row(wall)} .session-pill').hidden`);
      await page.enter();
      await page.waitFor('an empty box', `window.PromptScreen.promptBox(handoffScreenRead('${wall.id}')) === ''`);
      await go(gate);
      await sleep(5500); // the last look is after four and a half
      if (await pill(page)) throw new Error('it is said of a message that was sent');
    });

    await check('typed text is known after a reload and in the window its session was moved to: in the row, and before a stop', async () => {
      const second = app.pages[1], holds = `window.UnsentText.holds('${wall.id}')`;
      const mark = `document.querySelector('${row(wall)} .session-pill')?.textContent === 'not sent'`;
      await go(wall);
      await page.send('Input.insertText', { text: 'and the roof' });
      await page.waitFor('the text to count', holds);
      await page.eval('window.beforeReload = true');
      await page.send('Page.reload');
      await page.waitFor('the new page to know of it', `!window.beforeReload && window.UnsentText && window._openSessions?.has('${wall.id}') && ${holds}`, WAIT_MS);
      await page.waitFor('no mark while it is seen', `!sessionSignals.get('${wall.id}').unsent`);
      for (const [from, to] of [[page, second], [second, page]]) {
        await from.eval(`moveSessionTo('${wall.id}', ${await to.eval('window._getMyWindowId()')}); 1`);
        await to.waitFor('the window it was moved to to know of it', `window._openSessions.has('${wall.id}') && ${holds}`, WAIT_MS);
        await to.waitFor('no mark while it is seen there', `!sessionSignals.get('${wall.id}').unsent`);
      }
      await go(gate);
      for (const one of [page, second]) await one.waitFor('the mark', mark, WAIT_MS);
    });

    await check('the details are in the header too, whole at 800 pixels and at 200 percent', async () => {
      try {
        for (const [width, height, scale] of [[800, 600, 1], [800, 600, 2]]) {
          await size(width, height, scale);
          await page.click('#header-more-btn', 'More in the header');
          await choose(page, 'Details');
          await page.waitFor('what was asked', `${lineOf('You asked')}.includes('on both sides')`);
          const box = await page.eval(`(() => { const { left, top, right, bottom } = ${card}.getBoundingClientRect(); return { isWhole: left >= 0 && top >= 0 && right <= innerWidth && bottom <= innerHeight, wide: ${card}.scrollWidth - ${card}.clientWidth }; })()`);
          if (!box.isWhole || box.wide > 0) throw new Error(`the card at ${width}: ${JSON.stringify(box)}`);
          await page.screenshot(path.join(out, `wish-details-${width}-${scale}.png`));
          await page.escape();
          await hasKeyboard(page, gate.id, 'after the details');
        }
      } finally { await page.send('Emulation.clearDeviceMetricsOverride'); }
      if (await page.eval(shown('#sidebar-details-card'))) throw new Error('it stayed');
    });
  }

  console.log(`\n${'task'.padEnd(66)}clicks  keys looks seconds  way`);
  for (const t of told) console.log(`${t.name.padEnd(66)}${String(t.clicks).padStart(6)}${String(t.keys).padStart(6)}${String(t.looks).padStart(6)}${t.seconds.toFixed(1).padStart(8)}  ${t.way}`);
  console.log('');
}

module.exports = { projects: { harbor: 'harbor' }, fill, runChecks, totalMs: 120000 };
