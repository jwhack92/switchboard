'use strict';

// `npm run smoke -- --three-wishes-5`: three moments of ending work, with twelve sessions in three
// repositories and a worktree, each with real mouse and key events, and what they cost in clicks,
// keys, looks and seconds, counted as in ways.js: tell a session what is wrong at a line of its
// diff, end five that are finished, and see what those that have ended left open. Part of `--all`.
//
//   npm run smoke -- --three-wishes-5 [--app <folder of another version>] [--out <dir>]
//
// The other version is worked in the way that it has. It needs its own node_modules and
// `npm run bundle:codemirror`.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { encodeProjectPath } = require('../../encode-project-path');
const { App, sleep } = require('./app');
const { row, shown, choose, openOlder, says, hasKeyboard, createChecks } = require('./checks');
const { makeTranscript, appendTurn } = require('./transcripts');
const { createHands } = require('./ways');

const REPOS = ['harbor', 'lighthouse', 'pier'];
const TITLES = ['Paint the gate', 'Mend the lamp', 'Count the boats', 'Move the buoy', 'Write the tide table', 'Oil the crane', 'Check the ropes', 'Light the pier', 'Sort the crates', 'Clean the slip', 'Name the boats', 'Watch the fog'];
const ALL = TITLES.map((title, i) => ({ id: `5e${String(i).padStart(2, '0')}1111-1111-4111-8111-111111111111`, title, project: i === 11 ? 'fog' : REPOS[i % 3] }));
const gate = ALL[0], finished = ALL.slice(3, 8), leaves = ALL.slice(3, 6);
const FILE = 'tide table.js';
const WAIT_MS = 15000;

function fill(run) {
  fs.mkdirSync(path.join(run.home, '.claude', 'sessions'), { recursive: true });
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Smoke', '-c', 'user.email=smoke@example.invalid', ...args], { cwd, env: run.env, stdio: 'pipe' });
  for (const name of REPOS) {
    for (const file of [FILE, 'rope.js']) fs.writeFileSync(path.join(run[name], file), Array.from({ length: 60 }, (_, i) => `const tide${i + 1} = ${i + 1};\n`).join(''));
    git(run[name], 'init', '-q', '-b', 'main');
    git(run[name], 'add', '.');
    git(run[name], 'commit', '-q', '-m', 'Begin');
  }
  run.fog = path.join(run.pier, '.claude', 'worktrees', 'fog');
  git(run.pier, 'worktree', 'add', '-q', '-b', 'fog', run.fog);
  for (const one of ALL) {
    const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(run[one.project]));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${one.id}.jsonl`), makeTranscript({ sessionId: one.id, cwd: run[one.project], title: one.title, startMs: Date.now() - 5 * 3600000 }));
  }
}

async function runChecks(run, out, results) {
  const at = process.argv.indexOf('--app');
  const appDir = at > 0 && process.argv.includes('--three-wishes-5') ? path.resolve(process.argv[at + 1]) : null;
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
  const menuOpen = `!!document.querySelector('.ctx-menu')`;
  const type = ({ id }, text) => page.eval(`window.api.sendInput(${js(id)}, ${js(text)})`);
  const go = async (one) => { await page.click(`${row(one)} .session-summary`, 'the row'); await hasKeyboard(page, one.id); };
  const boxText = ({ id }) => `window.PromptScreen.promptBox(handoffScreenRead(${js(id)}))`;
  const mouse = (kind, place, more) => page.send('Input.dispatchMouseEvent', { type: kind, ...place, ...more });
  const size = (width, height, deviceScaleFactor) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false });
  /** Finds an element by a piece of code, for a click that needs a selector. */
  const marked = async (what, find) => {
    await page.waitFor(what, `(() => { document.querySelector('[data-smoke="here"]')?.removeAttribute('data-smoke'); const el = ${find}; el?.setAttribute('data-smoke', 'here'); return !!el; })()`, WAIT_MS);
    return '[data-smoke="here"]';
  };
  const change = (one, file, from, to, id) => {
    const place = path.join(run[one.project], file);
    fs.writeFileSync(place, fs.readFileSync(place, 'utf8').replace(from, to));
    appendTurn(run.home, run, one, [place], id, 'done', 'Done, all tests pass.');
  };
  const atRest = async (one) => { await type(one, 'box\r'); await type(one, 'idle\r'); await page.waitFor('its empty prompt', `!archiveAsks({ sessionId: ${js(one.id)} })`, WAIT_MS); };
  const quote = process.platform === 'win32' ? '"' : "'";
  const wanted = (said) => `${quote}${path.join(run.harbor, FILE)}${quote} ${said}:`.replace(/\s/g, '');

  await check('twelve sessions run', async () => {
    [page] = await app.windows(1);
    await openOlder(page);
    for (const name of REPOS) await page.eval(`window.api.createProject(${js({ name, folders: [{ path: run[name], mode: 'in-place' }] })})`);
    await page.eval('loadProjects()');
    for (const one of ALL) { await go(one); await says(page, one.id, 'stand-in ready'); }
    for (const one of ALL) await atRest(one);
    change(gate, FILE, 'tide30 = 30', 'tide30 = 31', 'toolu_gate');
    await go(ALL[1]);
    await go(gate);
    await page.waitFor('the note of the turn', shown('#session-turn-note'), WAIT_MS);
  });
  if (results.at(-1).outcome !== 'PASS') return;

  const review = async (where = hands) => {
    await where.click(page, '#session-turn-note', 'the note of the turn', `document.querySelector('.tf-review')?.disabled === false`);
    await where.click(page, '.tf-review', 'Review', `!!document.querySelector('.gd-row.add')`);
    await page.waitFor('who changed it', `!!document.querySelector('.gd-head-by .gd-by-name')`);
  };
  const lineAt = (text) => page.waitFor(`the line ${text}`, `(() => { const el = [...document.querySelectorAll('.gd-code')].find((one) => one.textContent.trim() === ${js(text)}); const box = el?.getBoundingClientRect(); return box && { x: box.left + 40, y: box.top + box.height / 2 }; })()`);
  const rightClick = (place) => async () => { for (const kind of ['mousePressed', 'mouseReleased']) await mouse(kind, place, { button: 'right', clickCount: 1 }); };
  const PUT = `Put at the prompt of “${gate.title}”`;

  await task('1 this line of its diff is wrong: tell the session', async () => {
    await review({ click: (...args) => page.click(args[1], args[2]).then(() => page.waitFor(args[3], args[3], WAIT_MS)) });
    const place = await lineAt('const tide30 = 31;');
    if (appDir) {
      hands.way('keep the file and the line in mind, its name, and type both');
      hands.look(2);
      await hands.click(page, await marked('its name', `document.querySelector('.gd-head-by .gd-by-name')`), 'its name', `sessionOnScreen() === ${js(gate.id)}`);
      await hasKeyboard(page, gate.id);
      await hands.type(page, 'tide table line 30 ', `${boxText(gate)}.length > 10`);
      await picture();
      return;
    }
    hands.way('right-click on the line, Put at the prompt of');
    hands.look();
    await hands.press(rightClick(place), menuOpen, page);
    await picture();
    for (const [width, scale] of [[800, 1], [1280, 2]]) { await size(width, 700, scale); await page.screenshot(path.join(out, `wish5-menu-${width}-${scale}.png`)); }
    await page.send('Emulation.clearDeviceMetricsOverride');
    await hands.press(() => choose(page, PUT), `${boxText(gate)} === ${js(wanted('line 30'))}`, page);
    await hasKeyboard(page, gate.id, 'after it');
  });

  if (!appDir) {
    await check('selected lines go behind what stands there, the keyboard alone does it, and nothing is sent', async () => {
      await review({ click: (...args) => page.click(args[1], args[2]).then(() => page.waitFor(args[3], args[3], WAIT_MS)) });
      const [from, to] = [await lineAt('const tide28 = 28;'), await lineAt('const tide29 = 29;')];
      await mouse('mousePressed', from, { button: 'left', clickCount: 1 });
      await mouse('mouseMoved', to, { button: 'left', buttons: 1 });
      await mouse('mouseReleased', to, { button: 'left', clickCount: 1 });
      await rightClick({ x: to.x - 20, y: to.y })(); // on what is selected: beside it, the browser would drop the selection
      await page.waitFor('the lines in the menu', `[...document.querySelectorAll('.ctx-item')].some((el) => el.textContent.includes('lines 28 to 29'))`);
      await page.escape();
      await page.waitFor('the menu to close', `!(${menuOpen})`);
      // Text that is selected elsewhere on the page is not meant.
      await page.eval(`getSelection().selectAllChildren(document.querySelector('.gd-count'))`);
      const place = await lineAt('const tide31 = 31;');
      await rightClick(place)();
      await page.waitFor('that line in the menu, and nothing to copy', `(() => { const all = [...document.querySelectorAll('.ctx-item')].map((el) => el.textContent); return all.some((text) => text.includes('line 31')) && !all.some((text) => text.startsWith('Copy')); })()`);
      await page.escape();
      await page.waitFor('the menu to close', `!(${menuOpen})`);
      // N goes to the change, the menu of the file has its lines.
      await page.eval('getSelection().removeAllRanges()');
      await page.click('.gd-steps button:nth-of-type(2)', 'Next');
      await page.waitFor('the change', `!!document.querySelector('.gd-row.current')`);
      await page.eval(`document.querySelector('.gd-head .gd-more').focus()`);
      await page.enter();
      await page.waitFor('the menu', menuOpen);
      await page.eval(`[...document.querySelectorAll('.ctx-item')].find((el) => el.textContent.startsWith('Put at the prompt')).focus()`);
      await page.enter();
      await page.waitFor('both at the prompt', `${boxText(gate)} === ${js(wanted('line 30') + wanted('line 30'))}`);
      await hasKeyboard(page, gate.id, 'after it');
      await type(gate, '\x15');
    });

    await check('a file that has changed since its diff was drawn: the line has the number it has now', async () => {
      const place = path.join(run.harbor, FILE);
      const before = fs.readFileSync(place, 'utf8');
      await page.eval(`window.api.sendInput(${js(gate.id)}, '\\r')`);
      await page.waitFor('an empty prompt', `${boxText(gate)} === ''`);
      await review({ click: (...args) => page.click(args[1], args[2]).then(() => page.waitFor(args[3], args[3], WAIT_MS)) });
      const line = await lineAt('const tide30 = 31;');
      fs.writeFileSync(place, '// new\n'.repeat(10) + before);
      try {
        await rightClick(line)();
        await page.waitFor('the menu', menuOpen);
        await choose(page, PUT);
        await page.waitFor('line 40', `${boxText(gate)} === ${js(wanted('line 40'))}`);
      } finally { fs.writeFileSync(place, before); }
    });
  }

  const itemOf = ({ title }) => `[...document.querySelectorAll('.process-view-item')].find((el) => el.querySelector('.process-view-name').textContent === ${js(title)})`;
  const endOf = (one) => `${itemOf(one)}?.querySelector('.process-view-end')`;
  const openProcesses = async (count) => {
    await hands.click(page, '#process-view-btn', 'Processes', `document.querySelectorAll('.process-view-list .process-view-item').length === ${count}`);
    await page.waitFor('what is left of each', `![...document.querySelectorAll('.process-view-left')].some((el) => el.textContent.startsWith('Looking'))`, 30000);
  };
  const running = (one) => `activePtyIds.has(${js(one.id)})`;

  await task('2 five are finished: end them, and keep the rest', async () => {
    hands.look();
    await openProcesses(12);
    hands.look(finished.length);
    hands.way(appDir ? 'Processes, and for each: Stop, Stop' : 'Processes, and Stop at each');
    for (const one of finished) {
      await sleep(900);    // a hand takes longer to get there: sooner, it is taken for a double-click
      await hands.click(page, await marked('Stop', endOf(one)), 'Stop', appDir ? shown('.app-dialog') : `!(${running(one)})`);
      if (!appDir) continue;
      hands.look();    // the name in the question
      await sleep(750);
      await hands.click(page, await marked('the yes', `[...document.querySelectorAll('.app-dialog button')].find((el) => el.textContent === 'Stop')`), 'Stop', `!(${running(one)})`);
    }
    await picture();
    await hands.key(page, 'Escape', { keyCode: 27 }, `!document.querySelector('.process-view')`);
    if (await page.eval(`activePtyIds.size`) !== 7) throw new Error('others were stopped too');
  });

  if (!appDir) {
    await check('Undo in the row and in the status bar starts the right one again, and one that works is asked about', async () => {
      const [, , , fourth, fifth] = finished;
      await page.waitFor('the line about the last one', `document.getElementById('status-bar-note').textContent.includes(${js(`Stopped “${fifth.title}”`)})`);
      await page.click('#status-bar-note button', 'Undo');
      await page.waitFor('it to run', running(fifth), WAIT_MS);
      if (await page.eval('sessionOnScreen()') !== gate.id) throw new Error('another session came on screen');
      await says(page, fifth.id, 'stand-in ready', WAIT_MS);
      await atRest(fifth);
      await page.click('#process-view-btn', 'Processes');
      await page.waitFor('it in the list', `!!(${endOf(fifth)})`, WAIT_MS);
      await page.click(await marked('Stop', endOf(fifth)), 'Stop');
      await page.waitFor('Undo in its row', `${endOf(fifth)}?.textContent === 'Undo'`, WAIT_MS);
      await sleep(3000);    // main sends the list again
      for (const [width, scale] of [[800, 1], [1280, 2]]) { await size(width, 700, scale); await page.screenshot(path.join(out, `wish5-undo-${width}-${scale}.png`)); }
      await page.send('Emulation.clearDeviceMetricsOverride');
      await page.click(await marked('Undo', endOf(fifth)), 'Undo');
      await page.waitFor('it to run again, and Stop in its row', `${running(fifth)} && ${endOf(fifth)}?.textContent === 'Stop'`, WAIT_MS);
      await says(page, fifth.id, 'stand-in ready', WAIT_MS);
      await type(fifth, 'work\r');
      await page.waitFor('it to work', `archiveAsks({ sessionId: ${js(fifth.id)} })`);
      await page.click(await marked('Stop', endOf(fifth)), 'Stop');
      await page.waitFor('the question', shown('.app-dialog'));
      await sleep(750);
      await page.click(await marked('the yes', `[...document.querySelectorAll('.app-dialog button')].find((el) => el.textContent === 'Stop')`), 'Stop');
      await page.waitFor('it to end', `!(${running(fifth)})`, WAIT_MS);
      await page.escape();
      await page.waitFor('the view to close', `!document.querySelector('.process-view')`);
      if (await page.eval(running(fourth))) throw new Error('the one before it was started');
      // From the header: the one before it comes on screen, and Undo brings it back there.
      await page.click('.sidebar-tab[data-tab="sessions"]', 'Sessions');
      await go(ALL[1]);
      await page.click('#terminal-stop-btn', 'Stop');
      await page.waitFor('the one before it', `sessionOnScreen() === ${js(gate.id)}`, WAIT_MS);
      await page.waitFor('the line about it', `document.getElementById('status-bar-note').textContent.includes(${js(`Stopped “${ALL[1].title}”`)})`);
      await page.click('#status-bar-note button', 'Undo');
      await hasKeyboard(page, ALL[1].id, 'after Undo');
      await says(page, ALL[1].id, 'stand-in ready', WAIT_MS);
      await go(gate);
    });
  }

  await task('3 the next morning: what did those that have ended leave open', async () => {
    leaves.forEach((one, i) => change(one, 'rope.js', `tide${i + 1} = ${i + 1};`, `tide${i + 1} = 0;`, `toolu_left${i}`));
    if (appDir) {
      hands.way('Projects, and for each project: its name, Git');
      await hands.click(page, '.sidebar-tab[data-tab="projects"]', 'Projects', `document.querySelectorAll('.proj-row').length === 3`);
      for (const name of REPOS) {
        hands.look();
        await hands.click(page, await marked(name, `[...document.querySelectorAll('.proj-row')].find((el) => el.textContent.includes(${js(name)}))`), name);
        await sleep(400);
        await hands.click(page, await marked('Git', `[...document.querySelectorAll('[role="tab"], button')].find((el) => el.offsetParent && el.textContent.trim() === 'Git')`), 'Git', `!!document.querySelector('.git-file-row')`);
        await sleep(400);
        hands.look();
      }
      await picture();
      return;
    }
    hands.way('Processes, Files not committed of ended sessions');
    hands.look();
    await openProcesses(7);
    await picture();
    await hands.click(page, '.ended-left-btn', 'Files not committed of ended sessions', `document.querySelectorAll('.ended-left-list .process-view-item').length === 3`);
    hands.look();
    const seen = await page.eval(`[document.querySelector('.ended-left-said').textContent, document.activeElement.className, ...[...document.querySelectorAll('.ended-left-list .process-view-item')].map((el) => el.querySelector('.process-view-name').textContent + ': ' + el.querySelector('.process-view-left').textContent).sort()]`);
    if (js(seen.slice(2)) !== js(leaves.map(({ title }) => `${title}: 1 file not committed`).sort())) throw new Error(js(seen));
    if (!seen[0].startsWith('Of 5 sessions that ended in the last 7 days, 3 have') || !seen[1].includes('ended-left-show')) throw new Error(js(seen));
    for (const [width, scale] of [[800, 1], [800, 2], [1280, 1], [1280, 2]]) {
      await size(width, 700, scale);
      await page.screenshot(path.join(out, `wish5-ended-${width}-${scale}.png`));
      if (!await page.eval(`(() => { const { left, top, right, bottom } = document.querySelector('.process-view').getBoundingClientRect(); return left >= 0 && top >= 0 && right <= innerWidth && bottom <= innerHeight && [...document.querySelectorAll('.ended-left-show')].every((el) => el.getBoundingClientRect().right <= right); })()`)) throw new Error(`it stands out of the window at ${width}`);
    }
    await page.send('Emulation.clearDeviceMetricsOverride');
  });

  if (!appDir) {
    await check('Show leads to the work of that session', async () => {
      const name = await page.eval(`document.querySelector('.ended-left-list .process-view-name').textContent`);
      await page.enter();    // the keyboard is on the first one
      await page.waitFor('its work', `!document.querySelector('.process-view') && !!document.querySelector('.wp-view') && document.querySelector('.gg-panel-name').textContent === ${js(name)} && document.querySelector('.wp-view').textContent.includes('rope.js')`, WAIT_MS);
      await page.escape();
      await page.waitFor('it to close', `!document.querySelector('.wp-view')`);
      await hasKeyboard(page, gate.id, 'after it');
    });
  }

  console.log(`\n${'task'.padEnd(66)}clicks  keys looks seconds  way`);
  for (const t of told) console.log(`${t.name.padEnd(66)}${String(t.clicks).padStart(6)}${String(t.keys).padStart(6)}${String(t.looks).padStart(6)}${t.seconds.toFixed(1).padStart(8)}  ${t.way}`);
  console.log('');
}

module.exports = { projects: Object.fromEntries(REPOS.map((name) => [name, name])), fill, runChecks, totalMs: 120000 };
