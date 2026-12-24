'use strict';

// `npm run smoke -- --three-wishes-7`: three moments of several sessions at work on one thing, with
// twelve sessions in two windows, each with real mouse and key events, and what they cost in clicks,
// keys, looks and seconds, counted as in ways.js: a plan goes to the session that builds it and to a
// new one, what one changed goes to another for a review, and lines of a file go to a session that
// is not the one beside it. Part of `--all`.
//
//   npm run smoke -- --three-wishes-7 [--app <folder of another version>] [--out <dir>]
//
// The other version is worked in the way that it has. It needs its own node_modules and
// `npm run bundle:codemirror`.

const fs = require('fs');
const path = require('path');
const { encodeProjectPath } = require('../../encode-project-path');
const { App, sleep } = require('./app');
const { row, choose, openOlder, says, hasKeyboard, newWindow, programs, screenOf, shown, createChecks } = require('./checks');
const { makeTranscript, appendEdit } = require('./transcripts');
const { createHands } = require('./ways');

const REPOS = ['harbor', 'lighthouse', 'pier'];
const TITLES = ['Plan the new gate', 'Build the new gate', 'Review the gate', 'Move the buoy', 'Write the tide table', 'Oil the crane', 'Check the ropes', 'Light the pier', 'Sort the crates', 'Clean the slip', 'Name the boats', 'Watch the fog'];
const ALL = TITLES.map((title, i) => ({ id: `7e${String(i).padStart(2, '0')}1111-1111-4111-8111-111111111111`, title, project: i < 3 ? 'harbor' : REPOS[i % 3] }));
const [planner, builder, reviewer] = ALL, asking = ALL[4], far = ALL[11];
// Higher than the terminal, so that it cannot be selected in one go.
const PLAN = `# The gate\n\n${Array.from({ length: 60 }, (_, i) => `${i + 1}. Step ${i + 1} of the plan: \`gate${i + 1}.js\``).join('\n')}\n\nThat is **all**.`;
const FILES = ['gate.js', 'hinge.js'];
const WAIT_MS = 8000;
const js = JSON.stringify;
const quoted = (file) => (process.platform === 'win32' ? `"${file}"` : `'${file}'`);
const bare = (text) => text.replace(/\s/g, '');

const fileOf = (run, one) => path.join(run.home, '.claude', 'projects', encodeProjectPath(run[one.project]), `${one.id}.jsonl`);

function fill(run) {
  fs.mkdirSync(path.join(run.home, '.claude', 'sessions'), { recursive: true });
  for (const name of FILES) fs.writeFileSync(path.join(run.harbor, name), Array.from({ length: 60 }, (_, i) => `const part${i + 1} = ${i + 1};`).join('\n') + '\n');
  for (const one of ALL) {
    fs.mkdirSync(path.dirname(fileOf(run, one)), { recursive: true });
    fs.writeFileSync(fileOf(run, one), makeTranscript({
      sessionId: one.id, cwd: run[one.project], title: one.title, startMs: Date.now() - 5 * 3600000,
    }));
  }
  FILES.forEach((name, i) => appendEdit(run.home, run, builder, path.join(run.harbor, name), `toolu_gate_${i}`));
}

async function runChecks(run, out, results) {
  const at = process.argv.indexOf('--app');
  const appDir = at > 0 && process.argv.includes('--three-wishes-7') ? path.resolve(process.argv[at + 1]) : null;
  const app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log'), ...(appDir && { appDir }) });
  let page = null, second = null;
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });
  const hands = createHands();
  const told = [];
  const task = (name, body) => check(name, async () => {
    hands.begin();
    try { await body(); } finally { told.push({ name, ...hands.end() }); }
  });
  const menuOpen = `!!document.querySelector('.ctx-menu')`;
  const submenuOpen = `!!document.querySelector('.ctx-submenu')`;
  const field = `document.querySelector('.start-box-overlay .start-box-text')`;
  const onScreen = ({ id }) => `sessionOnScreen() === ${js(id)}`;
  const type = ({ id }, text, where = page) => where.eval(`window.api.sendInput(${js(id)}, ${js(text)})`);
  const go = async (one) => { await page.click(`${row(one)} .session-summary`, 'the row'); await hasKeyboard(page, one.id); };
  const boxText = ({ id }) => `window.PromptScreen.promptBox(handoffScreenRead(${js(id)}))`;
  const ctrl = (key, modifiers = 2) => [key, { code: `Key${key.toUpperCase()}`, keyCode: key.toUpperCase().charCodeAt(0), modifiers }];
  const mouse = (kind, place, more) => page.send('Input.dispatchMouseEvent', { type: kind, ...place, ...more });
  const size = (width, height, deviceScaleFactor) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false });
  const shoot = async (name) => {
    await mouse('mouseMoved', { x: 1, y: 1 });    // the menu moves with the window, and a row that comes under the pointer closes the submenu
    for (const [width, scale] of [[800, 1], [1280, 2]]) { await size(width, 700, scale); await sleep(150); await page.screenshot(path.join(out, `wish7-${name}-${width}-${scale}.png`)); }
    await page.send('Emulation.clearDeviceMetricsOverride');
  };
  const rightClick = async ({ id }) => {
    const place = await page.eval(`(() => { const box = openSessions.get(${js(id)}).terminal.element.querySelector('.xterm-screen').getBoundingClientRect(); return { x: box.left + box.width / 2, y: box.top + 60 }; })()`);
    for (const kind of ['mousePressed', 'mouseReleased']) await mouse(kind, place, { button: 'right', clickCount: 1 });
  };
  const labels = () => page.eval(`[...document.querySelectorAll('.ctx-menu:not(.ctx-submenu) .ctx-label')].map((el) => el.textContent)`);
  /** A row of the submenu: the row it is behind has the mark of choose() still. */
  const chooseThere = async (label) => { await page.eval(`document.querySelector('[data-smoke="chosen"]')?.removeAttribute('data-smoke')`); await choose(page, label); };
  /** The box of the stand-in knows no Backspace: what stands there is sent. */
  const empty = async (one, where = page) => { await type(one, '\r', where); await where.waitFor('an empty prompt', `${boxText(one)} === ''`, WAIT_MS); };
  /** It draws a long paste whole, where Claude Code says how long it is, so the box can be higher than the screen. */
  const planIn = (one) => `${screenOf(one.id)}.includes('Step 60 of the plan')`;
  /** words: how the text begins */
  const notSent = async (one, words, where = page) => { await sleep(400); if (await where.eval(`${screenOf(one.id)}.includes(${js(`heard: "${words}`)})`)) throw new Error('it was sent'); };
  const note = (where = page) => where.eval(`document.querySelector('.copy-note')?.textContent || ''`);
  /** The old way to a whole answer: the message history, its last copy button. */
  const copyAnswer = async () => {
    await hands.click(page, '#header-more-btn', 'More in the header', menuOpen);
    await hands.press(() => choose(page, 'Message history'), `document.getElementById('jsonl-viewer-body').textContent.includes('Step 60')`, page);
    hands.look(2);    // where the answer begins, and its button
    await page.eval(`(() => { const all = [...document.querySelectorAll('#jsonl-viewer-body [aria-label="Copy message"], #jsonl-viewer-body [title="Copy message"]')]; all.at(-1).scrollIntoView({ block: 'center' }); all.at(-1).setAttribute('data-smoke', 'copy'); })()`);
    await hands.click(page, '[data-smoke="copy"]', 'Copy message');
    await sleep(300);
  };

  /** Lines at the end of the transcript of the one that planned. */
  const writes = (...lines) => fs.appendFileSync(fileOf(run, planner), lines.map(([kind, content]) => JSON.stringify({
    type: kind, sessionId: planner.id, cwd: run.harbor, timestamp: new Date().toISOString(), message: { role: kind, content },
  }) + '\n').join(''));
  const takeTo = async (one) => {
    await go(planner);
    await rightClick(planner);
    await page.waitFor('the menu', menuOpen);
    await choose(page, 'Take its last answer to');
    await page.waitFor('the sessions', submenuOpen);
    await chooseThere(one.title);
  };

  await check('twelve sessions run in two windows', async () => {
    [page] = await app.windows(1);
    await newWindow(page);
    [page, second] = await app.windows(2);
    await openOlder(page);
    await openOlder(second);
    await second.click(`${row(far)} .session-summary`, 'the row');
    await says(second, far.id, 'stand-in ready', WAIT_MS);
    for (const one of ALL.slice(0, 11)) { await go(one); await says(page, one.id, 'stand-in ready'); await type(one, 'box\r'); }
    await type(far, 'box\r', second);
    for (const one of ALL.slice(0, 11)) await page.waitFor('its input box', `${boxText(one)} === ''`, WAIT_MS);
    // The stand-in has written a turn about "box" itself.
    writes(['user', 'And now the whole plan'], ['assistant', [{ type: 'text', text: PLAN }]]);
  });
  if (results.at(-1).outcome !== 'PASS') return;

  await task('1 the plan of one session goes to the one that builds it', async () => {
    await go(builder);
    await go(planner);
    hands.look();
    if (appDir) {
      hands.way('…, Message history, copy its last message, the row of the other, paste');
      await copyAnswer();
      hands.look();
      await hands.click(page, `${row(builder)} .session-summary`, 'its row', onScreen(builder));
      await hands.key(page, ...ctrl('v'));
    } else {
      hands.way('right-click, Take its last answer to, its name');
      await hands.press(() => rightClick(planner), menuOpen, page);
      hands.look();
      await hands.press(() => choose(page, 'Take its last answer to'), submenuOpen, page);
      await shoot('answer');
      await hands.press(() => chooseThere(builder.title), onScreen(builder), page);
    }
    await page.waitFor('the plan at its prompt', planIn(builder), WAIT_MS);
    await picture();
  });

  if (!appDir) {
    await check('it is whole, says whose words it is, and was not sent', async () => {
      await hasKeyboard(page, builder.id);
      await notSent(builder, 'The last');
      if (!/^At the prompt of .Build the new gate., not sent yet\.$/.test(await note())) throw new Error(`the note says ${js(await note())}`);
      await page.enter();
      // The console of Windows breaks it into rows, and the stand-in writes it as JSON.
      const words = `heard: ${js(`The last answer of another session, “${planner.title}”, which works in ${quoted(run.harbor)}. Claude wrote this, not I.`).slice(0, -1)}`;
      await page.waitFor('whose words it is', `${screenOf(builder.id)}.replace(/\\s/g, '').includes(${js(bare(words))})`, WAIT_MS);
      await page.waitFor('all of it', `(() => { const text = ${screenOf(builder.id)}.replace(/\\s/g, ''); return text.includes('1.Step1oftheplan') && text.includes('Step60oftheplan') && text.includes('Thatis**all**.'); })()`, WAIT_MS);
    });
  } else await empty(builder);

  await task('2 the plan of one session begins a new one', async () => {
    await go(planner);
    hands.look();
    if (appDir) {
      hands.way('…, Message history, copy its last message, the field for a new session, paste');
      await copyAnswer();
      await hands.key(page, ...ctrl('B', 10), `!!${field}`);
      await hands.key(page, ...ctrl('v'), `${field}.value.includes('Step 60')`);
      hands.look();    // the folder, which can be another one
    } else {
      hands.way('right-click, Take its last answer to, New session');
      await hands.press(() => rightClick(planner), menuOpen, page);
      hands.look();
      await hands.press(() => choose(page, 'Take its last answer to'), submenuOpen, page);
      await hands.press(() => chooseThere('New session…'), `!!${field}`, page);
      const seen = await page.eval(`({ text: ${field}.value, folder: document.querySelector('.start-box-overlay .start-box-folder-name').value, keys: document.activeElement === ${field} })`);
      if (!seen.text.startsWith('The last answer of another session') || !seen.text.includes(`\n\n${PLAN}\n\nEnd of what`) || !seen.folder.includes('harbor') || !seen.keys) throw new Error(`the field: ${js({ ...seen, text: seen.text.slice(0, 40) })}`);
      if (programs(run).some((p) => p.args.some((arg) => arg.includes('Step 60')))) throw new Error('it was started by itself');
      const below = await page.eval(`${field}.scrollHeight - ${field}.clientHeight - ${field}.scrollTop`);
      if (below > 2) throw new Error(`the end, where one writes, is ${below} pixels out of sight`);
      await shoot('new');
    }
    await picture();
    await page.escape();
    await page.waitFor('the field to close', `!${field}`);
  });

  await task('3 another session reviews what one has changed', async () => {
    await go(reviewer);
    await go(builder);
    hands.look();
    if (appDir) {
      hands.way('…, Work of this session, Copy as text, the row of the other, paste, "review this"');
      await hands.click(page, '#header-more-btn', 'More in the header', menuOpen);
      await hands.press(() => choose(page, 'Work of this session'), `document.querySelector('.wp-copy')?.offsetParent && !document.querySelector('.wp-copy').disabled`, page);
      await page.waitFor('its files', `document.body.textContent.includes('hinge.js')`, WAIT_MS);
      hands.look();
      await hands.click(page, '.wp-copy', 'Copy as text');
      await sleep(400);
      await hands.key(page, 'Escape', { keyCode: 27 }, `!document.querySelector('.wp-copy')?.offsetParent`);
      hands.look();
      await hands.click(page, `${row(reviewer)} .session-summary`, 'its row', onScreen(reviewer));
      await hands.key(page, ...ctrl('v'), `${boxText(reviewer)}?.includes('hinge.js')`);
      await hands.type(page, 'review this');
    } else {
      hands.way('Changed files, Have it reviewed by, its name');
      await hands.click(page, '#session-files-btn', 'Changed files', shown('.sf-review + .gg-btn'));
      await shoot('files');
      hands.look();
      await hands.click(page, '.sf-review + .gg-btn', 'Have it reviewed by', menuOpen);
      await shoot('review');
      hands.look();
      await hands.press(() => choose(page, reviewer.title), onScreen(reviewer), page);
      await page.waitFor('the files at its prompt', `${boxText(reviewer)}?.endsWith('changenothing.')`, WAIT_MS);
      const text = await page.eval(boxText(reviewer));
      for (const name of FILES) if (!text.includes(bare(path.join(run.harbor, name)))) throw new Error(`at the prompt: ${text}`);
      await notSent(reviewer, 'Review');
      await hasKeyboard(page, reviewer.id);
      if (await page.eval(`!!document.querySelector('.sf-view')`)) throw new Error('the list of the files lies over it');
    }
    await picture();
    await empty(reviewer);
  });

  await task('4 lines of a file go to a session that is not beside it', async () => {
    await go(builder);
    await page.eval(`openFileInPanel(${js(builder.id)}, ${js(path.join(run.harbor, FILES[0]))}, { line: 5 })`);
    await page.waitFor('the file', `(${shown('#file-panel-viewer')}) && fpViewerPanel.getContent().includes('part60')`, WAIT_MS);
    const lineAt = (n) => page.waitFor(`line ${n}`, `(() => { const el = [...document.querySelectorAll('#file-panel-viewer .cm-line')].find((one) => one.textContent === 'const part${n} = ${n};'); const box = el?.getBoundingClientRect(); return box && { x: box.left + 8, y: box.top + box.height / 2 }; })()`);
    const [first, last] = [await lineAt(4), await lineAt(6)];
    hands.look();
    await hands.press(async () => {
      await mouse('mousePressed', first, { button: 'left', clickCount: 1 });
      await mouse('mouseMoved', { x: last.x + 40, y: last.y }, { button: 'left', buttons: 1 });
      await mouse('mouseReleased', { x: last.x + 40, y: last.y }, { button: 'left', clickCount: 1 });
    });
    await hands.click(page, '#file-panel-viewer .viewer-more-btn', 'the menu of the file', menuOpen);
    hands.look();
    if (appDir) {
      hands.way('…, Copy path, the row of the other, paste, and the numbers of the lines');
      await hands.press(() => choose(page, 'Copy path'), null, page);
      hands.look();
      await hands.click(page, `${row(reviewer)} .session-summary`, 'its row', onScreen(reviewer));
      await hands.key(page, ...ctrl('v'), `${boxText(reviewer)}.length > 0`);
      await hands.type(page, ' lines 4 to 6 ');
    } else {
      hands.way('…, Put at the prompt of, its name');
      await hands.press(() => choose(page, 'Put at the prompt of'), submenuOpen, page);
      await shoot('lines');
      await hands.press(() => chooseThere(reviewer.title), onScreen(reviewer), page);
      await page.waitFor('it at the prompt', `${boxText(reviewer)} === ${js(bare(`${quoted(path.join(run.harbor, FILES[0]))}lines4to6`))}`, WAIT_MS);
      await notSent(reviewer, ' ');
    }
    await picture();
    await empty(reviewer);
  });

  if (!appDir) {
    await check('to a session of the other window, with the keyboard alone', async () => {
      await go(planner);
      await page.key('F10', { keyCode: 121, modifiers: 8 });
      await page.waitFor('the menu', menuOpen);
      await page.eval(`[...document.querySelectorAll('.ctx-item')].find((el) => el.textContent.startsWith('Take its last answer')).focus()`);
      await page.key('ArrowRight', { keyCode: 39 });
      await page.waitFor('the sessions', `document.activeElement?.closest('.ctx-submenu')`);
      const hint = await page.eval(`(() => { const el = [...document.querySelectorAll('.ctx-submenu .ctx-item')].find((one) => one.textContent.startsWith(${js(far.title)})); el.focus(); return el.textContent; })()`);
      if (!hint.includes('other window')) throw new Error(`it says ${hint}`);
      await page.enter();
      await second.waitFor('it at the prompt over there', planIn(far), WAIT_MS);
      await notSent(far, 'The last', second);
      if (!/not sent yet/.test(await note(second)) || (await note()).includes(far.title)) throw new Error(`said there: ${js(await note(second))}, and here: ${js(await note())}`);
      await page.send('Page.bringToFront');
    });

    await check('one that asks gets nothing typed, and the answer is in the clipboard', async () => {
      await go(asking);
      await type(asking, 'menu\r');
      await page.waitFor('the question', `${boxText(asking)} === null`, WAIT_MS);
      await takeTo(asking);
      await page.waitFor('the note', `document.querySelector('.copy-note')?.textContent.includes('in the clipboard')`, WAIT_MS);
      if (await page.eval(`${screenOf(asking.id)}.includes('menu got')`)) throw new Error('the question got an answer');
    });

    await check('what was said before an Esc is told from an answer, and stands apart from what was typed', async () => {
      writes(['user', 'Look at the hinge'], ['assistant', [{ type: 'text', text: 'I look at the hinge first.' }]],
        ['assistant', [{ type: 'tool_use', id: 'toolu_esc', name: 'Bash', input: { command: 'ls' } }]], ['user', [{ type: 'text', text: '[Request interrupted by user for tool use]' }]]);
      await type(reviewer, 'Think of');
      await page.waitFor('the draft', `${boxText(reviewer)} === 'Thinkof'`, WAIT_MS);
      await takeTo(reviewer);
      await page.waitFor('it at the prompt', `${boxText(reviewer)}?.includes('Ilookatthehingefirst.')`, WAIT_MS);
      const text = await page.eval(boxText(reviewer));
      if (!text.startsWith('ThinkofThelastwordsofanothersession') || !text.includes('Itsturnwasstopped')) throw new Error(`at the prompt: ${text}`);
      if (!await page.eval(`/Think of\\s*\\n\\s*\\n\\s*The last words/.test(${screenOf(reviewer.id)})`)) throw new Error('it is glued to the draft');
      if (!/behind what you had typed there\. These are its last words/.test(await note())) throw new Error(`the note says ${js(await note())}`);
      await picture();
      await empty(reviewer);
    });

    await check('an answer of 300 KB arrives whole', async () => {
      const lines = Array.from({ length: 15000 }, (_, i) => `- point ${i + 1} of it`);
      writes(['user', 'All of it'], ['assistant', [{ type: 'text', text: lines.join('\n') }]]);
      await takeTo(ALL[5]);
      await page.waitFor('the end of it', `${screenOf(ALL[5].id)}.includes('point 15000 of it')`, process.platform === 'win32' ? 120000 : 20000); // its console takes long over a paste
      await notSent(ALL[5], 'The last');
      if (!/not sent yet/.test(await note())) throw new Error(`the note says ${js(await note())}`);
      const seen = await page.eval(`[...${screenOf(ALL[5].id)}.matchAll(/- point (\\d+) of it/g)].map((one) => Number(one[1]))`);
      if (seen.length < 1000 || seen.some((n, i) => i && n !== seen[i - 1] + 1)) throw new Error(`${seen.length} lines on the screen, with a gap`);
    });

    await check('after /clear the answer of the conversation before is not taken', async () => {
      const one = ALL[6];
      await go(one);
      await type(one, 'unbox\r');
      await says(page, one.id, 'stand-in ready');
      await type(one, '/clear\r');
      await page.waitFor('its new id', `activeSessionId !== ${js(one.id)} && openSessions.has(activeSessionId)`, WAIT_MS);
      const now = { id: await page.eval('activeSessionId') };
      await rightClick(now);
      await page.waitFor('the menu', menuOpen);
      if (!(await labels()).includes('Take its last answer to')) { await page.escape(); return; }
      await choose(page, 'Take its last answer to');
      await page.waitFor('the sessions', submenuOpen);
      await chooseThere(ALL[7].title);
      await page.waitFor('the note', `document.querySelector('.copy-note')?.textContent.includes('has said nothing in its last turn')`, WAIT_MS);
      if (await page.eval(boxText(ALL[7]))) throw new Error('something was typed');
    });

    await check('while it works its answer is not offered', async () => {
      await go(builder);
      await type(builder, 'busy\r');
      await page.waitFor('it to work', `sessionSignals.get(${js(builder.id)})?.busy`, WAIT_MS);
      await rightClick(builder);
      await page.waitFor('the menu', menuOpen);
      const all = await labels();
      if (all.includes('Take its last answer to')) throw new Error(js(all));
      await page.escape();
      await type(builder, 'idle\r');
    });
  }

  console.log(`\n${'task'.padEnd(62)}clicks  keys looks seconds  way`);
  for (const t of told) console.log(`${t.name.padEnd(62)}${String(t.clicks).padStart(6)}${String(t.keys).padStart(6)}${String(t.looks).padStart(6)}${t.seconds.toFixed(1).padStart(8)}  ${t.way}`);
  console.log('');
}

module.exports = { projects: Object.fromEntries(REPOS.map((name) => [name, name])), fill, runChecks, totalMs: 260000 };
