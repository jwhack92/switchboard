'use strict';

// `npm run smoke -- --three-wishes-4`: three moments of starting and finding work, among 12
// sessions that run and 300 old ones, each with real mouse and key events, and what they cost in
// clicks, keys, looks and seconds, counted as in ways.js: do the same again as last week, find the
// session that changed a file, and what was done on a day of the week. Part of `--all`.
//
//   npm run smoke -- --three-wishes-4 [--app <folder of another version>] [--out <dir>]
//
// The other version is worked in the way that it has. It needs its own node_modules and
// `npm run bundle:codemirror`.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { encodeProjectPath } = require('../../encode-project-path');
const { App, waitFor, sleep } = require('./app');
const { row, shown, choose, openOlder, programs, says, hasKeyboard, createChecks } = require('./checks');
const { makeTranscript } = require('./transcripts');
const { createHands } = require('./ways');

const DAY = 24 * 3600 * 1000;
const PROJECTS = ['harbor', 'lighthouse', 'market', 'pier'];
const idOf = (n) => `${String(n).padStart(8, '0')}-4c44-4444-8444-444444444444`;
const RUNNING = Array.from({ length: 12 }, (_, i) => ({ id: idOf(i + 1), project: PROJECTS[i % 4], title: `Work number ${i + 1} of today`, days: 0.2 }));
const OLD = Array.from({ length: 300 }, (_, i) => ({ id: idOf(1000 + i), project: PROJECTS[i % 4], title: `Old task ${i + 1} on the ${['crane', 'rope', 'buoy', 'crate', 'sail'][i % 5]}`, days: 8.5 + i * 0.2 }));
const FIRST = 'Write the notes of this week:\n\n- read the commits since Monday\n- three lines for each part\n- ask before you change a file';
const WEEKLY = { id: idOf(501), project: 'market', title: FIRST, days: 7 };
const QUIET = { id: idOf(502), project: 'harbor', title: 'Make the lock quieter', days: 12, file: true };
const TREE = { id: idOf(503), project: 'harbor', title: 'Oil the hinge', days: 20, file: true, tree: 'fix-1' };
// In the middle of a day three days ago, whatever the clock says.
const NOON = new Date();
NOON.setDate(NOON.getDate() - 3);
NOON.setHours(12, 0, 0, 0);
const ON_DAY = { id: idOf(504), project: 'lighthouse', title: 'Move the lamp', days: (Date.now() - NOON) / DAY };
const WEEKDAY = NOON.toLocaleDateString('en-US', { weekday: 'long' }).toLowerCase();
const DATE = `${NOON.getDate()} ${NOON.toLocaleDateString('en-US', { month: 'long' }).toLowerCase()}`;
const WAIT_MS = 15000;

function fill(run) {
  fs.mkdirSync(path.join(run.home, '.claude', 'sessions'), { recursive: true });
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Smoke', '-c', 'user.email=smoke@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: run.harbor });
  fs.writeFileSync(path.join(run.harbor, 'gate.js'), 'const color = "red";\n');
  git('init', '-q');
  git('add', '.');
  git('commit', '-q', '-m', 'Begin');
  for (const one of [...RUNNING, WEEKLY, QUIET, TREE, ON_DAY, ...OLD]) {
    const cwd = run[one.project];
    const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(cwd));
    fs.mkdirSync(dir, { recursive: true });
    const startMs = Date.now() - one.days * DAY;
    const edited = one.tree ? path.join(cwd, '.claude', 'worktrees', one.tree, 'gate.js') : path.join(cwd, 'gate.js');
    const file = path.join(dir, `${one.id}.jsonl`);
    fs.writeFileSync(file, makeTranscript({ sessionId: one.id, cwd, title: one.title, startMs, turns: 6, blocks: one.file ? [
      ['assistant', [{ type: 'tool_use', id: `toolu_${one.id.slice(0, 8)}`, name: 'Edit', input: { file_path: edited, old_string: 'blue', new_string: 'red' } }]],
      ['user', [{ type: 'tool_result', tool_use_id: `toolu_${one.id.slice(0, 8)}`, content: 'It has been updated.' }]],
    ] : [] }));
    const at = new Date(startMs + 60000);
    fs.utimesSync(file, at, at);
  }
}

async function runChecks(run, out, results) {
  const at = process.argv.indexOf('--app');
  const appDir = at > 0 && process.argv.includes('--three-wishes-4') ? path.resolve(process.argv[at + 1]) : null;
  const app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log'), ...(appDir && { appDir }) });
  let page = null;
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });
  const hands = createHands();
  const told = [];
  const js = JSON.stringify;
  const task = (name, body) => check(name, async () => {
    hands.begin();
    try { await body(); } finally { told.push({ name, ...hands.end() }); }
  });
  const ctrl = (letter, modifiers = 2) => [letter, { code: `Key${letter.toUpperCase()}`, keyCode: letter.toUpperCase().charCodeAt(0), modifiers }];
  const ENTER = ['Enter', { keyCode: 13, text: '\r' }];
  const size = (width, height, deviceScaleFactor) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false });
  const here = RUNNING[0];
  const clearSearch = () => page.eval(`if (searchInput.value) document.getElementById('search-clear').click()`);
  const goHere = async () => { await clearSearch(); await page.click(`${row(here)} .session-summary`, 'the row'); await hasKeyboard(page, here.id); };
  const search = async (words, until) => { hands.look(); await hands.click(page, '#search-input', 'the search box'); await hands.type(page, words, until); hands.look(); };
  const history = `(${shown('#jsonl-viewer')}) && document.getElementById('jsonl-viewer-body').textContent`;
  const FIELD = '.start-box-overlay .start-box-text';
  const field = `document.querySelector('${FIELD}')`;
  const inFolder = `document.querySelector('.start-box-overlay .start-box-folder-name').value`;
  /** Several sizes of what is on screen, none of it outside of the window. */
  async function shoot(name, box) {
    for (const [width, scale] of [[1280, 1], [800, 2]]) {
      await size(width, 700, scale);
      await page.waitFor('nothing to stand out of the window', `[...document.querySelectorAll(${js(box)})].every((el) => { const { left, right, bottom } = el.getBoundingClientRect(); return left >= 0 && right <= innerWidth && bottom <= innerHeight; }) && document.documentElement.scrollWidth <= innerWidth`);
      await page.screenshot(path.join(out, `wish4-${name}-${width}-${scale}.png`));
    }
    await page.send('Emulation.clearDeviceMetricsOverride');
  }

  await check('12 sessions run, and 300 are old', async () => {
    [page] = await app.windows(1);
    // The pointer of the computer can rest on the list: that waits with new rows until it has left.
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 900, y: 400 });
    await openOlder(page);
    for (const one of RUNNING) { await page.eval(`openSession(sessionMap.get(${js(one.id)}))`); await says(page, one.id, 'stand-in ready'); }
    await page.eval(`document.querySelector('.older-fold-head:not(.collapsed)')?.click()`);
    await page.waitFor('the conversations to be read', `window.api.search('session', 'commits since', false).then((a) => a.coverage === 'whole' && a.ids.length === 1)`, WAIT_MS);
    await goHere();
  });
  if (results.at(-1).outcome !== 'PASS') return;

  await task('1 the same again as last week', async () => {
    await search('notes week', shown(row(WEEKLY)));
    if (appDir) {
      hands.way('its history, up to its beginning, select and copy the message, a new session, paste, the folder');
      await hands.click(page, `${row(WEEKLY)} .session-more-btn`, 'the menu of the row');
      hands.look();
      await hands.press(() => choose(page, 'Message history'), `${history}.includes('since Monday')`, page);
      await hands.key(page, 'Home', { keyCode: 36, modifiers: 2 });
      hands.look();
      await hands.press(async () => {}, null, page);    // a drag over the message
      await page.eval(`(() => { const el = document.querySelector('#jsonl-viewer-body .jsonl-mine'); getSelection().selectAllChildren(el); return navigator.clipboard.writeText(${js(FIRST)}); })()`);
      await hands.key(page, ...ctrl('c'));
      await page.eval(`navigator.clipboard.writeText(${js(FIRST)})`);
      await picture();
      await hands.key(page, ...ctrl('B', 10), `!!${field}`);
      await hands.key(page, ...ctrl('v'), `${field}.value.includes('since Monday')`);
      hands.look();
      await hands.key(page, 'Tab', { keyCode: 9 });
      await hands.type(page, 'mark', `document.querySelectorAll('.start-box-option').length === 1`);
      await hands.key(page, ...ENTER);
    } else {
      hands.way('its menu, New session with its first message');
      await hands.click(page, `${row(WEEKLY)} .session-more-btn`, 'the menu of the row');
      hands.look();
      await hands.press(() => page.click(`.ctx-item:nth-last-child(1 of .ctx-item[aria-haspopup])`, 'More'), `document.querySelectorAll('.ctx-menu').length === 2`, page);
      await page.screenshot(path.join(out, 'wish4-menu.png'));
      await hands.press(() => choose(page, 'New session with its first message'), `!!${field}`, page);
      const seen = await page.eval(`({ text: ${field}.value, folder: ${inFolder}, says: document.querySelector('.start-box-overlay .typed-kept')?.textContent, keys: document.activeElement === ${field} })`);
      if (js(seen) !== js({ text: FIRST, folder: seen.folder, says: seen.says, keys: true }) || !/(^|\/)market$/.test(seen.folder) || !/^The first message of .Write the notes.*Nothing is sent yet\.$/s.test(seen.says)) throw new Error(`the field: ${js(seen)}`);
      if (programs(run).some((p) => p.args.at(-1) === FIRST)) throw new Error('it was started by itself');
      hands.look();
      await picture();
      await shoot('again', '.start-box-overlay .start-box');
      await sleep(600);    // GUARD_MS of typed-kept.js: sooner than this an Enter is one that was meant for the menu
    }
    await hands.key(page, ...ENTER);
    const { sessionId, cwd } = await waitFor('the program with the message', () => programs(run).find((p) => p.args.at(-1) === FIRST));
    if (path.basename(cwd) !== 'market') throw new Error(`it was started in ${cwd}`);
    await hasKeyboard(page, sessionId, 'after the start');
    await clearSearch();
  });

  if (!appDir) {
    await check('with the keyboard: a text that was only looked at goes with Escape, one that was typed stays', async () => {
      await goHere();
      const again = async () => {
        await page.eval(`window.StartAgain.open(sessionMap.get(${js(WEEKLY.id)}))`);
        await page.waitFor('the field', `!!${field}`);
      };
      await again();
      await page.escape();
      await hasKeyboard(page, here.id, 'after the field');
      await page.key(...ctrl('B', 10));
      await page.waitFor('an empty field', `!!${field} && ${field}.value === ''`);
      await page.send('Input.insertText', { text: 'mine' });
      await page.escape();
      await again();
      await page.waitFor('the text of before', `${field}.value === 'mine' && document.querySelector('.start-box-overlay .start-box-problem').textContent.includes('was not put here')`);
      await picture();
      await page.eval(`${field}.select()`);
      await page.key('Backspace', { keyCode: 8 });
      await page.escape();
      await hasKeyboard(page, here.id, 'after the field');
    });
  }

  await task('2 the session that changed this file', async () => {
    await goHere();
    await page.eval(`openFileInPanel(${js(here.id)}, ${js(path.join(run.harbor, 'gate.js'))})`);
    await page.waitFor('the file', `(${shown('#file-panel-viewer')}) && fpViewerPanel.getContent().includes('red')`);
    hands.look();
    if (appDir) {
      // Its name finds none. What is left: Changed files of each session of the folder, the newest first.
      await search('gate.js');
      await sleep(1200);
      hands.wrong();
      await clearSearch();
      const { harbor, place } = await page.eval(`(() => { const all = [...sessionMap.values()].filter((s) => s.projectPath === ${js(run.harbor)}).sort((a, b) => Date.parse(b.modified) - Date.parse(a.modified)).map((s) => s.sessionId); return { harbor: all.length, place: all.indexOf(${js(QUIET.id)}) + 1 }; })()`);
      hands.way(`its name in the search finds nothing; then Changed files of each session of the folder: it is the ${place}th of ${harbor}, two of them were counted`);
      for (const _ of [1, 2]) {
        await hands.click(page, `${row(here)} .session-more-btn`, 'the menu of a row');
        hands.look();
        await hands.press(() => choose(page, 'Changed files'), `!!document.querySelector('.sf-view')`, page);
        hands.look();
        await picture();
        await hands.key(page, 'Escape', { keyCode: 27 }, `!document.querySelector('.sf-view')`);
      }
      return;
    }
    hands.way('the menu of the file, Sessions that changed it, the session');
    await hands.click(page, '#file-panel-viewer .viewer-more-btn', 'the menu of the file', `!!document.querySelector('.ctx-menu')`);
    hands.look();
    await page.screenshot(path.join(out, 'wish4-file-menu.png'));
    const names = `[...document.querySelectorAll('.ctx-item')].map((el) => el.querySelector('.ctx-label').textContent)`;
    await hands.press(() => choose(page, 'Sessions that changed it'), `${names}.slice(0, 2).join() === ${js([QUIET.title, TREE.title].join())}`, page);
    const hints = await page.eval(`[...document.querySelectorAll('.ctx-item .ctx-hint')].map((el) => el.textContent)`);
    if (!hints[1].endsWith('in fix-1') || hints[0].includes(' in ')) throw new Error(`when and where: ${js(hints)}`);
    const gray = await page.eval(`[...document.querySelectorAll('.ctx-item')].slice(2).map((el) => el.querySelector('.ctx-label').textContent)`);
    if (!/^Not looked at: \d+ sessions in other folders$/.test(gray[0]) || !gray[1]?.startsWith('Not known: ')) throw new Error(`what it does not know: ${js(gray)}`);
    await picture();
    await shoot('file', '.ctx-menu');
    hands.look();
    const rows = programs(run).length;
    await hands.press(() => choose(page, QUIET.title), `${history}.includes('It has been updated.') || ${history}.includes('gate.js')`, page);
    await page.waitFor('the change to be in view', `(() => { const box = document.getElementById('jsonl-viewer-body').getBoundingClientRect(); return [...document.querySelectorAll('#jsonl-viewer-body *')].some((el) => !el.children.length && el.textContent.includes('gate.js') && el.getBoundingClientRect().top >= box.top && el.getBoundingClientRect().bottom <= box.bottom); })()`);
    await page.screenshot(path.join(out, 'wish4-change.png'));
    if (programs(run).length !== rows) throw new Error('a session was started');
  });

  if (!appDir) {
    await check('with the keyboard, for a file nobody changed: it says so, and Escape goes back', async () => {
      fs.writeFileSync(path.join(run.harbor, 'plain.txt'), 'plain\n');
      await goHere();
      await page.eval(`openFileInPanel(${js(here.id)}, ${js(path.join(run.harbor, 'plain.txt'))})`);
      await page.waitFor('the file', `fpViewerPanel.getContent().includes('plain')`);
      await page.eval(`document.querySelector('#file-panel-viewer .viewer-open-btn, #file-panel-viewer button').focus()`);
      if (!await page.tabTo('#file-panel-viewer .viewer-more-btn')) throw new Error('the terminal has the keyboard');
      await page.enter();
      await page.waitFor('the menu', `document.activeElement.matches('.ctx-item')`);
      for (let i = 0; i < 20 && !await page.eval(`document.activeElement.textContent.includes('Sessions that')`); i++) await page.key('ArrowDown', { keyCode: 40 });
      await page.enter();
      await page.waitFor('the answer', `document.querySelector('.ctx-item')?.textContent.includes('No session is known')`);
      await picture();
      await page.escape();
      await page.waitFor('the button again', `!document.querySelector('.ctx-menu') && document.activeElement.matches('#file-panel-viewer .viewer-more-btn')`);
      await page.click('#file-panel-viewer .fp-close-btn', 'Close');
    });
  }

  await task(`3 what was done on ${WEEKDAY}`, async () => {
    await goHere();
    if (appDir) {
      hands.way('the day finds nothing: look at a calendar, and type the date');
      await search(WEEKDAY);
      await sleep(1200);
      hands.wrong();
      hands.look();
      await clearSearch();
      await search(DATE, shown(row(ON_DAY)));
    } else {
      hands.way('the day');
      await search(WEEKDAY, shown(row(ON_DAY)));
      const says_ = await page.eval(`document.querySelector('.session-passage[data-of="${ON_DAY.id}"]').textContent`);
      if (says_.toLowerCase() !== `started ${WEEKDAY}, ${DATE}`) throw new Error(`the line says ${says_}`);
      await page.waitFor('no other day', `[...document.querySelectorAll('.session-item .session-passage')].length === 1`);
    }
    await picture();
    await clearSearch();
  });

  if (!appDir) {
    await check('in the quick switcher, as a question and with a typing error, the day finds it too', async () => {
      const wrong = WEEKDAY.slice(0, 3) + WEEKDAY.slice(4);
      for (const typed of [`${WEEKDAY}?`, wrong]) {
        await page.eval('openQuickSwitcher()');
        await page.send('Input.insertText', { text: typed });
        await page.waitFor(`the session, for ${typed}`, `[...document.querySelectorAll('.quick-switch-name')].some((el) => el.textContent === ${js(ON_DAY.title)})`);
        await picture();
        await page.escape();
        await page.waitFor('the switcher to be gone', `!document.querySelector('.quick-switch-input')`);
      }
    });
  }

  console.log(`\n${'task'.padEnd(50)}clicks  keys looks tries seconds  way`);
  for (const t of told) console.log(`${t.name.padEnd(50)}${String(t.clicks).padStart(6)}${String(t.keys).padStart(6)}${String(t.looks).padStart(6)}${String(t.tries).padStart(6)}${t.seconds.toFixed(1).padStart(8)}  ${t.way}`);
  console.log('');
}

module.exports = { projects: Object.fromEntries(PROJECTS.map((name) => [name, name])), fill, runChecks, totalMs: 180000 };
