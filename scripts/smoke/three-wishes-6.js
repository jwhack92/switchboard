'use strict';

// `npm run smoke -- --three-wishes-6`: three moments of being pulled away and coming back, with
// twelve sessions in two windows, each with real mouse and key events, and what they cost in clicks,
// keys, looks and seconds, counted as in ways.js: a message that went to the wrong session, four
// turns that failed while nobody was there, and the last line one had read. Part of `--all`.
//
//   npm run smoke -- --three-wishes-6 [--app <folder of another version>] [--out <dir>]
//
// The other version is worked in the way that it has. It needs its own node_modules and
// `npm run bundle:codemirror`.

const fs = require('fs');
const path = require('path');
const { encodeProjectPath } = require('../../encode-project-path');
const { App, sleep } = require('./app');
const { row, choose, openOlder, says, hasKeyboard, newWindow, screenOf, createChecks } = require('./checks');
const { makeTranscript } = require('./transcripts');
const { createHands } = require('./ways');

const REPOS = ['harbor', 'lighthouse', 'pier'];
const TITLES = ['Paint the gate', 'Mend the lamp', 'Count the boats', 'Move the buoy', 'Write the tide table', 'Oil the crane', 'Check the ropes', 'Light the pier', 'Sort the crates', 'Clean the slip', 'Name the boats', 'Watch the fog'];
const ALL = TITLES.map((title, i) => ({ id: `6e${String(i).padStart(2, '0')}1111-1111-4111-8111-111111111111`, title, project: REPOS[i % 3] }));
const [wrong, right] = ALL, failed = ALL.slice(3, 7), reader = ALL[8], asking = ALL[7], far = ALL[11];
const MESSAGE = 'use the red paint from the old shed for the gate';
const ERROR = 'API Error: Connection error.';
const WAIT_MS = 15000;

const fileOf = (run, one) => path.join(run.home, '.claude', 'projects', encodeProjectPath(run[one.project]), `${one.id}.jsonl`);

function fill(run) {
  fs.mkdirSync(path.join(run.home, '.claude', 'sessions'), { recursive: true });
  for (const one of ALL) {
    fs.mkdirSync(path.dirname(fileOf(run, one)), { recursive: true });
    fs.writeFileSync(fileOf(run, one), makeTranscript({ sessionId: one.id, cwd: run[one.project], title: one.title, startMs: Date.now() - 5 * 3600000 }));
  }
}

async function runChecks(run, out, results) {
  const at = process.argv.indexOf('--app');
  const appDir = at > 0 && process.argv.includes('--three-wishes-6') ? path.resolve(process.argv[at + 1]) : null;
  const app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log'), ...(appDir && { appDir }) });
  let page = null, second = null;
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });
  const hands = createHands();
  const told = [];
  const task = (name, body) => check(name, async () => {
    hands.begin();
    try { await body(); } finally { told.push({ name, ...hands.end() }); }
  });
  const js = JSON.stringify;
  const menuOpen = `!!document.querySelector('.ctx-menu')`;
  const onScreen = ({ id }) => `sessionOnScreen() === ${js(id)}`;
  const type = ({ id }, text, where = page) => where.eval(`window.api.sendInput(${js(id)}, ${js(text)})`);
  const go = async (one) => { await page.click(`${row(one)} .session-summary`, 'the row'); await hasKeyboard(page, one.id); };
  const boxText = ({ id }) => `window.PromptScreen.promptBox(handoffScreenRead(${js(id)}))`;
  const mouse = (kind, place, more) => page.send('Input.dispatchMouseEvent', { type: kind, ...place, ...more });
  const bare = (text) => text.replace(/\s/g, '');
  const size = (width, height, deviceScaleFactor) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false });
  const shoot = async (name) => {
    for (const [width, scale] of [[800, 1], [1280, 2]]) { await size(width, 700, scale); await page.screenshot(path.join(out, `wish6-${name}-${width}-${scale}.png`)); }
    await page.send('Emulation.clearDeviceMetricsOverride');
  };
  const write = (one, kind, content, more) => fs.appendFileSync(fileOf(run, one), JSON.stringify({
    type: kind, sessionId: one.id, cwd: run[one.project], timestamp: new Date().toISOString(), message: { role: kind, content }, ...more,
  }) + '\n');
  /** The middle of a cell of the terminal on screen. */
  const cell = ({ id }, x, y) => page.eval(`(() => {
    const { terminal } = openSessions.get(${js(id)}), box = terminal.element.querySelector('.xterm-screen').getBoundingClientRect();
    return { x: box.left + (${x} + 0.5) * box.width / terminal.cols, y: box.top + (${y} + 0.5) * box.height / terminal.rows };
  })()`);
  const rightClick = async (one) => { const place = await cell(one, 60, 3); for (const kind of ['mousePressed', 'mouseReleased']) await mouse(kind, place, { button: 'right', clickCount: 1 }); };
  /** A row of the submenu. The row it is behind has the mark of choose() still. */
  const chooseThere = async (label) => { await page.eval(`document.querySelector('[data-smoke="chosen"]')?.removeAttribute('data-smoke')`); await choose(page, label); };
  /** The message is sent, and Claude begins with it. */
  const sendIt = async (one, text) => {
    await page.typeLine(text);
    write(one, 'user', text);
    await type(one, 'until esc\r');
    await page.waitFor('it to work', `sessionSignals.get(${js(one.id)})?.busy`, WAIT_MS);
  };
  // With --all the sets before this one wrote into the same file.
  const stopsIn = () => (fs.existsSync(path.join(out, 'app.log')) ? fs.readFileSync(path.join(out, 'app.log'), 'utf8').match(/\[stop-turn\]/g) || [] : []).length;
  const before = stopsIn();
  const stopsOf = () => stopsIn() - before;

  await check('twelve sessions run in two windows', async () => {
    [page] = await app.windows(1);
    await newWindow(page);
    [page, second] = await app.windows(2);
    await openOlder(page);
    await openOlder(second);
    await second.click(`${row(far)} .session-summary`, 'the row');
    await says(second, far.id, 'stand-in ready', WAIT_MS);
    for (const one of ALL.slice(0, 11)) { await go(one); await says(page, one.id, 'stand-in ready'); }
    for (const one of ALL.slice(0, 11)) if (one !== reader) await type(one, 'box\r');
    await type(far, 'box\r', second);
    await type(far, 'turns\r', second);    // what it gets is in its transcript
    for (const one of ALL.slice(0, 11)) if (one !== reader) await page.waitFor('its input box', `${boxText(one)} === ''`, WAIT_MS);
  });
  if (results.at(-1).outcome !== 'PASS') return;

  await task('1 a message went to the wrong session: to the right one', async () => {
    await go(right);
    await go(wrong);
    await sendIt(wrong, MESSAGE);
    hands.look();
    if (appDir) {
      hands.way('Esc, select it, right-click, Put at the prompt of, its row');
      await hands.key(page, 'Escape', { keyCode: 27 }, `!sessionSignals.get(${js(wrong.id)})?.busy`);
      hands.look();
      const y = await page.eval(`(() => { const { active } = openSessions.get(${js(wrong.id)}).terminal.buffer; for (let i = 0; i < 40; i++) if (active.getLine(active.viewportY + i)?.translateToString().includes(${js(MESSAGE)})) return i; return -1; })()`);
      const [from, to] = [await cell(wrong, 8, y), await cell(wrong, 8 + MESSAGE.length - 0.6, y)];
      await hands.press(async () => {
        await mouse('mousePressed', from, { button: 'left', clickCount: 1 });
        await mouse('mouseMoved', to, { button: 'left', buttons: 1 });
        await mouse('mouseReleased', to, { button: 'left', clickCount: 1 });
      }, `openSessions.get(${js(wrong.id)}).terminal.hasSelection()`, page);
      await hands.press(() => rightClick(wrong), menuOpen, page);
      await hands.press(() => choose(page, 'Put at the prompt of'), `!!document.querySelector('.ctx-submenu')`, page);
      hands.look();
      await hands.press(() => chooseThere(right.title), `!(${menuOpen})`, page);
      hands.look();
      await hands.click(page, `${row(right)} .session-summary`, 'its row', onScreen(right));
    } else {
      hands.way('right-click, Stop, and take my last message to, its name');
      await hands.press(() => rightClick(wrong), menuOpen, page);
      await hands.press(() => choose(page, 'Stop, and take my last message to'), `!!document.querySelector('.ctx-submenu')`, page);
      await shoot('take');
      hands.look();
      const first = await page.eval(`document.querySelector('.ctx-submenu .ctx-label').textContent`);
      if (first !== right.title) throw new Error(`the first one is "${first}"`);
      await hands.press(() => chooseThere(right.title), onScreen(right), page);
    }
    await page.waitFor('the message at its prompt', `${boxText(right)} === ${js(bare(MESSAGE))}`, WAIT_MS);
    await hasKeyboard(page, right.id);
    await picture();
    await page.waitFor('the wrong one to stop', `!sessionSignals.get(${js(wrong.id)})?.busy`, WAIT_MS);
  });

  if (!appDir) {
    await check('it was not sent, one Esc went, and the note says both', async () => {
      if (await page.eval(`${screenOf(right.id)}.includes('heard: ')`)) throw new Error('it was sent');
      if (stopsOf() !== 1) throw new Error(`${stopsOf()} were stopped`);
      const note = await page.eval(`document.querySelector('.copy-note')?.textContent`);
      if (!note?.includes('not sent yet') || !note.includes(`“${wrong.title}” was told to stop`)) throw new Error(`the note says ${js(note)}`);
      await page.enter();
      await page.waitFor('it to be sent by Enter', `${screenOf(right.id)}.includes(${js(`heard: ${js(MESSAGE)}`)})`);
    });

    await check('typed into a turn that began before, it stops nothing, and goes to a session of the other window', async () => {
      await go(wrong);
      await type(wrong, 'until esc\r');
      await page.waitFor('it to work', `sessionSignals.get(${js(wrong.id)})?.busy`, WAIT_MS);
      await page.waitFor('some time to go by', `Date.now() - sessionSignals.get(${js(wrong.id)}).busySinceMs > 2500`);
      await page.typeLine('and the fence');
      fs.appendFileSync(fileOf(run, wrong), JSON.stringify({ type: 'queue-operation', operation: 'enqueue', timestamp: new Date().toISOString(), sessionId: wrong.id, content: 'and the fence' }) + '\n');
      // With the keyboard alone.
      await page.key('F10', { keyCode: 121, modifiers: 8 });
      await page.waitFor('the menu', menuOpen);
      const label = await page.eval(`[...document.querySelectorAll('.ctx-label')].map((el) => el.textContent).find((text) => text.includes('my last message'))`);
      if (label !== 'Take my last message to') throw new Error(`the entry is "${label}"`);
      await page.eval(`[...document.querySelectorAll('.ctx-item')].find((el) => el.textContent.startsWith('Take my last')).focus()`);
      await page.key('ArrowRight', { keyCode: 39 });
      await page.waitFor('the sessions', `document.activeElement?.closest('.ctx-submenu')`);
      const hint = await page.eval(`(() => { const el = [...document.querySelectorAll('.ctx-submenu .ctx-item')].find((one) => one.textContent.startsWith(${js(far.title)})); el.focus(); return el.textContent; })()`);
      if (!hint.includes('other window')) throw new Error(`it says ${hint}`);
      await page.enter();
      await second.waitFor('it at the prompt over there', `${boxText(far)} === 'andthefence'`, WAIT_MS);
      const note = await second.eval(`document.querySelector('.copy-note')?.textContent`);
      if (!note?.includes(`still waits in “${wrong.title}”`)) throw new Error(`the note says ${js(note)}`);
      if (stopsOf() !== 1 || !await page.eval(`sessionSignals.get(${js(wrong.id)})?.busy`)) throw new Error('it was stopped');
      await type(wrong, '\x1b');
      await page.send('Page.bringToFront');
    });

    const takeTo = async (one) => {
      await rightClick(wrong);
      await page.waitFor('the menu', menuOpen);
      await choose(page, 'Stop, and take my last message to');
      await page.waitFor('the sessions', `!!document.querySelector('.ctx-submenu')`);
      await chooseThere(one.title);
    };
    const noteOf = (where = page) => where.eval(`document.querySelector('.copy-note')?.textContent || ''`);
    const works = (one) => page.eval(`!!sessionSignals.get(${js(one.id)})?.busy`);

    await check('the other one asks something: nothing is typed there, and nothing is stopped', async () => {
      await go(asking);
      await type(asking, 'menu\r');
      await page.waitFor('the question', `${boxText(asking)} === null`, WAIT_MS);
      await go(wrong);
      await page.waitFor('it to rest', `!sessionSignals.get(${js(wrong.id)})?.busy`, WAIT_MS);
      await sendIt(wrong, 'mend the hinge');
      await takeTo(asking);
      await page.waitFor('the note', `document.querySelector('.copy-note')?.textContent.includes('in the clipboard')`, WAIT_MS);
      const note = await noteOf();
      if (!note.startsWith('Nothing was typed. Session is asking you something') || !note.includes(`“${wrong.title}” was not stopped.`)) throw new Error(`the note says ${js(note)}`);
      if (await page.eval(`${screenOf(asking.id)}.includes('menu got')`)) throw new Error('the question got an answer');
      if (stopsOf() !== 1 || !await works(wrong)) throw new Error('it was stopped');
      await picture();
    });

    await check('a turn that something else began since is not stopped', async () => {
      await go(wrong);
      write(wrong, 'user', '<task-notification>\n<task-id>a1</task-id>\n</task-notification>', { origin: { kind: 'task-notification' } });
      await takeTo(ALL[9]);
      await page.waitFor('the message at its prompt', `${boxText(ALL[9])} === 'mendthehinge'`, WAIT_MS);
      await page.waitFor('the note', `document.querySelector('.copy-note')?.textContent.includes('was not stopped: ')`, WAIT_MS);
      if (stopsOf() !== 1 || !await works(wrong)) throw new Error('it was stopped');
      await type(ALL[9], '\x7f'.repeat(20));
      await type(wrong, '\x1b');
    });

    await check('200 KB in many lines arrive whole in the other window, behind what stood there, and only then the turn is stopped', async () => {
      await go(wrong);
      await page.waitFor('it to rest', `!sessionSignals.get(${js(wrong.id)})?.busy`, WAIT_MS);
      const long = `"quoted" \\ $(x) \u{1f3f4}\u{e0067}\u{e007f} \u05e9\n\n${'\tline of a log, \u00e4\u00f6\n'.repeat(9000)}the end`;
      await page.waitFor('some time to go by', `Date.now() - PromptTyping.typedAt(openSessions.get(${js(wrong.id)})) > 100`);
      write(wrong, 'user', long);
      await type(wrong, 'until esc\r');
      await page.waitFor('it to work', `sessionSignals.get(${js(wrong.id)})?.busy`, WAIT_MS);
      await takeTo(far);
      await second.waitFor('the note over there', `document.querySelector('.copy-note')?.textContent.includes('was told to stop')`, WAIT_MS);
      const note = await noteOf(second);
      if (!note.includes('behind what you had typed there')) throw new Error(`the note says ${js(note)}`);
      await page.waitFor('it to stop', `!sessionSignals.get(${js(wrong.id)})?.busy`, WAIT_MS);
      await second.enter();
      const last = () => fs.readFileSync(fileOf(run, far), 'utf8').trimEnd().split('\n').map((line) => JSON.parse(line)).findLast((entry) => entry.type === 'user').message.content.replaceAll('\r', '\n'); // the console of Windows hands on the ends of lines as \n, a terminal elsewhere as \r
      const wanted = `and the fence\n\n${long}`;
      // The console of Windows 10 takes 10 s for that much, and the stand-in draws all of it again for each part.
      for (const until = Date.now() + 120000; last() !== wanted;) {
        if (Date.now() > until) {
          const got = last();
          let at = 0;
          while (got[at] === wanted[at] && at < got.length) at++;
          throw new Error(`${got.length} letters came of ${wanted.length}, other ones from ${at}: ${js(got.slice(Math.max(0, at - 10), at + 20))}`);
        }
        await sleep(200);
      }
      await page.send('Page.bringToFront');
    });
  }

  await task('2 the network was gone: four turns failed, tell them to go on', async () => {
    await go(ALL[2]);
    for (const one of failed) await type(one, 'busy\r');
    for (const one of failed) await page.waitFor('it to work', `sessionSignals.get(${js(one.id)})?.busy`, WAIT_MS);
    for (const one of failed) {
      write(one, 'user', 'Go on with it');
      write(one, 'assistant', [{ type: 'text', text: ERROR }], { isApiErrorMessage: true });
      await type(one, 'idle\r');
    }
    for (const one of failed) await page.waitFor('it to have failed', `!!sessionSignals.get(${js(one.id)})?.failed`, WAIT_MS);
    const chord = (key) => [key, { code: `Key${key}`, keyCode: key.charCodeAt(0), modifiers: 10 }];
    hands.look();
    await hands.key(page, ...chord('S'), `document.querySelectorAll('.wa-item.is-failed').length === 4`);
    hands.look();
    if (appDir) {
      hands.way('see which, Message all sessions: none, these four, the word');
      hands.look(3);    // the other names, to keep them in mind
      await hands.key(page, 'Escape', { keyCode: 27 }, `!document.querySelector('.wa-view')`);
      await hands.key(page, ...chord('Y'), `document.activeElement?.className === 'message-all-text'`);
      const tick = (what, find) => page.eval(`(() => { document.querySelector('[data-smoke="here"]')?.removeAttribute('data-smoke'); const el = ${find}; el?.setAttribute('data-smoke', 'here'); return !!el; })()`).then((is) => { if (!is) throw new Error(`no ${what}`); return '[data-smoke="here"]'; });
      await hands.click(page, await tick('All sessions', `[...document.querySelectorAll('.message-all-box label, .message-all label, label')].find((el) => el.textContent.trim().startsWith('All sessions'))`), 'All sessions', `![...document.querySelectorAll('.message-all-recipient input')].some((el) => el.checked)`);
      for (const [i, one] of failed.entries()) {
        hands.look();
        await hands.click(page, await tick(one.title, `[...document.querySelectorAll('.message-all-recipient')].find((el) => el.querySelector('.message-all-name').textContent === ${js(one.title)})`), one.title, `[...document.querySelectorAll('.message-all-recipient input')].filter((el) => el.checked).length === ${i + 1}`);
      }
      await hands.click(page, '.message-all-text', 'the field', `document.activeElement?.className === 'message-all-text'`);
      await hands.type(page, 'continue', `document.querySelector('.message-all-text').value === 'continue'`);
      await hands.key(page, 'Enter', { keyCode: 13, modifiers: 2 }, `document.querySelector('.message-all-text').value === ''`);
      await picture();
    } else {
      hands.way('Since you were away, Continue the 4 that failed');
      await shoot('away');
      const there = `[...document.querySelectorAll('.wa-bar .gg-btn')].find((el) => !el.hidden && el.textContent === 'Continue the 4 that failed')`;
      await second.eval(`window.WhileAway.open()`);
      await second.waitFor('the button in the other window', `!!${there}`, WAIT_MS);
      await second.eval(`window.smokeButton = ${there}, 0`);
      await hands.click(page, '.wa-bar .gg-btn', 'the button', `document.querySelector('.wa-count').textContent.includes('“continue” goes to 4')`);
      await second.eval(`smokeButton.click(), smokeButton.click(), 0`);    // the same there, and twice
      await picture();
      await shoot('away-told');
    }
    for (const one of failed) await page.waitFor(`"${one.title}" to get it`, `${screenOf(one.id)}.includes('heard: "continue"')`, 30000);
    if (!appDir) {
      await sleep(4000);    // the next look at those that wait
      for (const one of failed) if (await page.eval(`${screenOf(one.id)}.split('heard: "continue"').length`) !== 2) throw new Error(`"${one.title}" got it twice`);
      await second.escape();
    }
    const others = ALL.slice(0, 11).filter((one) => !failed.includes(one));
    for (const one of others) if (await page.eval(`${screenOf(one.id)}.includes('"continue"')`)) throw new Error(`"${one.title}" got it too`);
    await page.escape();
    await page.waitFor('it to close', `!document.querySelector('.wa-view') && !document.querySelector('.message-all-text')?.offsetParent`);
  });

  if (!appDir) {
    await check('one that the user went on with by hand gets no word to go on after it', async () => {
      const [one] = failed;
      await go(one);
      await type(one, 'busy\r');
      await page.waitFor('it to work', `sessionSignals.get(${js(one.id)})?.busy`, WAIT_MS);
      write(one, 'user', 'Once more');
      write(one, 'assistant', [{ type: 'text', text: ERROR }], { isApiErrorMessage: true });
      await type(one, 'idle\r');
      await page.waitFor('it to have failed', `!!sessionSignals.get(${js(one.id)})?.failed`, WAIT_MS);
      await type(one, 'half a line');
      const told = await page.eval(`window.api.messageAllGoOn('continue', [${js(one.id)}])`);
      if (!told.ids.length) throw new Error('it was not taken');
      await sleep(4000);
      await type(one, '\x7f\r');    // the line goes as a message of the user, and a turn begins
      await type(one, 'busy\r');
      await page.waitFor('it to work', `sessionSignals.get(${js(one.id)})?.busy`, WAIT_MS);
      await page.waitFor('the word to be taken back', `messageAllList.at(-1).copies[0].state === 'canceled'`, 30000);
      if (await page.eval(`${screenOf(one.id)}.split('heard: "continue"').length`) !== 2) throw new Error('it got the word after it');
      await type(one, 'idle\r');
    });
  }

  await task('3 back at a session that printed 300 lines: the last one that was read', async () => {
    await go(reader);
    await sleep(700);    // a user sees what is there before more comes
    await type(reader, 'lines 100 1\r');
    await says(page, reader.id, 'heard: lines 100 1');
    const end = `(() => { const { active } = openSessions.get(${js(reader.id)}).terminal.buffer; return active.baseY + active.cursorY; })()`;
    await page.waitFor('the first lines', `${end} >= 100`, WAIT_MS);
    await sleep(500);    // they are all printed, and read
    const known = await page.eval(end);
    await go(ALL[9]);
    await type(reader, 'lines 300 1\r');
    await page.waitFor('300 more', `${end} >= ${known + 300}`, WAIT_MS);
    await sleep(500);
    await go(reader);
    await sleep(700);
    const inView = `(() => { const { active } = openSessions.get(${js(reader.id)}).terminal.buffer; return active.viewportY <= ${known} && ${known} < active.viewportY + openSessions.get(${js(reader.id)}).terminal.rows; })()`;
    hands.look();
    if (await page.eval(inView)) throw new Error('nothing was printed');
    if (appDir) {
      hands.way('Shift+Page Up until a line is known');
      for (let i = 0; i < 40 && !await page.eval(inView); i++) {
        await hands.key(page, 'PageUp', { keyCode: 33, modifiers: 8 });
        await sleep(250);    // nobody looks and presses sooner
        hands.look();
      }
    } else {
      hands.way('right-click, Scroll to where you left off');
      await hands.press(() => rightClick(reader), menuOpen, page);
      await shoot('left-off');
      await hands.press(() => choose(page, 'Scroll to where you left off'), inView, page);
      hands.look();
    }
    await picture();
  });

  if (!appDir) {
    await check('there it is not offered any more, and the way back to the end is', async () => {
      await rightClick(reader);
      await page.waitFor('the menu', menuOpen);
      const labels = await page.eval(`[...document.querySelectorAll('.ctx-label')].map((el) => el.textContent)`);
      if (labels.includes('Scroll to where you left off') || !labels.includes('Scroll to the end')) throw new Error(js(labels));
      await page.escape();
      await page.waitFor('the menu to close', `!(${menuOpen})`);
    });
  }

  console.log(`\n${'task'.padEnd(74)}clicks  keys looks seconds  way`);
  for (const t of told) console.log(`${t.name.padEnd(74)}${String(t.clicks).padStart(6)}${String(t.keys).padStart(6)}${String(t.looks).padStart(6)}${t.seconds.toFixed(1).padStart(8)}  ${t.way}`);
  console.log('');
}

module.exports = { projects: Object.fromEntries(REPOS.map((name) => [name, name])), fill, runChecks, totalMs: 150000 };
