'use strict';

// `npm run smoke -- --endurance <minutes>`: what grows while the app stays
// open. Not part of CI.
//
// 20 busy stand-in sessions (claude-live.js) in 3 windows, and in a loop what
// a user does. Every round takes the same steps and leaves the app as it found
// it: what it started has ended, what it opened is closed, and the transcripts
// of its own sessions are deleted. So a number that goes on rising from round
// to round is something the app does not let go of. What really has to grow
// is small: the transcripts of the 20 sessions and their rows in the database.
//
// Each round is measured (measure.js) and written to endurance.jsonl in the
// folder of --out. The report is about the last half: the first rounds fill
// caches. --snapshots also writes a heap snapshot of the first window and the
// main process there, a quarter of the way in and at the end, to compare in
// the developer tools: what keeps an object is under Retainers.
//
// Without a graphics card Chromium refuses WebGL, and window.webgl stays 0. To
// count contexts there, let the processor draw. It is slow, so the times say nothing:
//   --electron --ignore-gpu-blocklist --use-angle=swiftshader --enable-unsafe-swiftshader

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { encodeProjectPath } = require('../../encode-project-path');
const { App, waitFor, sleep } = require('./app');
const { row, shown, viewMessages, newWindow, openOlder, programOf, says, hasKeyboard, isAlive } = require('./checks');
const { makeTranscript, LONG_BYTES } = require('./transcripts');
const { preparePage, measurePage, measureMain, collectGarbage, trend, middle } = require('./measure');

const PROJECTS = { harbor: 'harbor', lighthouse: 'lighthouse', pier: 'pier' };
const COUNT = 20;
const LETTERS = 'abcdefghijklmnopqrst';
const SESSIONS = Array.from({ length: COUNT }, (_, i) => ({
  id: `e0000000-0000-4000-8000-0000000000${String(i).padStart(2, '0')}`,
  project: Object.keys(PROJECTS)[i % 3],
  title: `Boat ${LETTERS[i]} of the fleet`,
}));
const LONG = { id: 'e1000000-0000-4000-8000-000000000000', project: 'harbor', title: 'Read the long harbor log' };
const RARE_WORD = 'zephyrine';
const KEYS = 'abcdefghij';
const WAIT_MS = 20000;

const folderOf = (run, project) => path.join(run.home, '.claude', 'projects', encodeProjectPath(run[project]));

function fill(run) {
  run.env.SMOKE_LIVE = '1';
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Smoke', '-c', 'user.email=smoke@example.invalid', ...args],
    { cwd: run.harbor, env: run.env, stdio: 'pipe' });
  for (const name of Object.keys(PROJECTS)) fs.writeFileSync(path.join(run[name], 'README.md'), `# ${name}\n\nThe gate is red.\n`);
  git('init', '-q');
  git('add', '.');
  for (let i = 1; i <= 200; i++) git('commit', '-q', '--allow-empty', '-m', `Open the harbor, day ${i}`);
  fs.writeFileSync(path.join(run.harbor, 'README.md'), '# harbor\n\nThe gate is green.\n');
  fs.mkdirSync(path.join(run.home, '.claude', 'sessions'), { recursive: true });
  const startMs = Date.now() - 6 * 3600 * 1000;
  for (const session of [...SESSIONS, LONG]) {
    fs.mkdirSync(folderOf(run, session.project), { recursive: true });
    const text = makeTranscript({ sessionId: session.id, cwd: run[session.project], title: session.title, startMs, minBytes: session === LONG ? LONG_BYTES : 0 });
    fs.writeFileSync(path.join(folderOf(run, session.project), `${session.id}.jsonl`), session === LONG ? text.replace('Answer 1.', `Answer 1, ${RARE_WORD}.`) : text);
  }
}

/** Clicks the row, and gives the time until the terminal is on screen and drawn. */
const switchTo = (page, id) => page.eval(`(async () => {
  const frame = () => new Promise(requestAnimationFrame);
  const id = ${JSON.stringify(id)};
  const row = document.querySelector('.session-item[data-session-id="' + id + '"] .session-summary');
  const from = performance.now();
  row.click();
  while (activeSessionId !== id || !openSessions.get(id)?.element.getClientRects().length) {
    if (performance.now() - from > ${WAIT_MS}) throw new Error('the session did not come on screen');
    await frame();
  }
  await frame(); await frame();
  return performance.now() - from;
})()`);

/** Types into the session on screen, and gives the time each key took to be drawn. */
async function typeKeys(page, id) {
  await hasKeyboard(page, id);
  const times = [];
  for (let i = 1; i <= KEYS.length; i++) {
    const ch = KEYS[i - 1];
    await page.eval(`(() => {
      const { terminal } = openSessions.get(${JSON.stringify(id)});
      const isThere = () => {
        const { active: buffer } = terminal.buffer;
        for (let y = buffer.length - 1; y > buffer.length - 6; y--) if (buffer.getLine(y)?.translateToString(true) === '> ${KEYS.slice(0, i)}') return true;
        return false;
      };
      window.smokeKey = new Promise((resolve) => {
        window.addEventListener('keydown', () => {
          const from = performance.now();
          const drawn = terminal.onRender(() => { if (isThere()) { drawn.dispose(); resolve(performance.now() - from); } });
        }, { capture: true, once: true });
      });
    })()`);
    await page.key(ch, { code: `Key${ch.toUpperCase()}`, keyCode: ch.toUpperCase().charCodeAt(0), text: ch });
    times.push(await page.eval(`Promise.race([smokeKey, new Promise((_, no) => setTimeout(() => no(new Error('the key did not appear')), ${WAIT_MS}))])`));
  }
  await page.enter();
  await says(page, id, `heard: ${KEYS}`);
  return times;
}

function steps({ run, app, windows }) {
  const [first, second, third] = windows;
  const tab = (page, name) => page.click(`.sidebar-tab[data-tab="${name}"]`, `the tab ${name}`);
  const gone = (page, what, selector) => page.waitFor(`${what} to close`, `!(${shown(selector)})`, WAIT_MS);
  const stop = async (page, id) => {
    const { pid } = await programOf(run, id);
    await page.eval(`void confirmAndStopSession(${JSON.stringify(id)})`);
    await page.waitFor('the question before a stop', shown('.app-dialog'));
    await sleep(700); // a click sooner than this is taken for a slip (dialogs.js)
    await page.enter();
    await waitFor('the program to end', () => !isAlive(pid));
    await page.waitFor('its terminal to go', `!openSessions.has(${JSON.stringify(id)})`, WAIT_MS);
  };
  const open = async (page, id) => {
    await switchTo(page, id);
    await says(page, id, 'invented model', WAIT_MS); // in the block at the bottom: what was printed first is gone some day
  };
  const say = async (page, id, text) => { await hasKeyboard(page, id); await page.typeLine(text); };

  return [
    ['switch', async (times) => {
      for (const { page, sessions } of windows) for (const { id } of sessions) times.push(await switchTo(page, id));
    }],
    ['key', async (times) => {
      for (const { page, sessions } of windows) times.push(...await typeKeys(page, sessions.at(-1).id));
    }],
    ['history', async () => {
      const { page, sessions } = first;
      await viewMessages(page, LONG);
      await page.waitFor('the newest messages', `(${shown('#jsonl-viewer')}) && document.querySelectorAll('.jsonl-slice > *').length > 5`, WAIT_MS);
      await page.click('#history-find-btn', 'Find');
      await page.send('Input.insertText', { text: RARE_WORD });
      await page.waitFor('the one match', 'document.querySelector("#history-find .terminal-search-count").textContent === "1 of 1"', WAIT_MS);
      await page.escape();
      await switchTo(page, sessions[0].id);
      await gone(page, 'the history', '#jsonl-viewer');
    }],
    ['git', async () => {
      const { page, sessions } = first;
      await switchTo(page, sessions[0].id);
      await page.click('#terminal-history-btn', 'History');
      await page.waitFor('the commits', 'document.querySelectorAll(".gg-panel .gg-subject").length > 5', WAIT_MS);
      await page.click('.gg-panel .gg-row-commit .gg-subject', 'a commit');
      await sleep(300);
      await page.eval('historyPanel.close()');
      await page.waitFor('it to close', '!document.querySelector(".gg-panel")');
    }],
    ['file', async () => {
      const { page, sessions } = second;
      await switchTo(page, sessions[0].id);
      await page.click('.fp-files-btn', 'Files');
      const row = "[...document.querySelectorAll('.file-browser-row.file')].find((el) => el.querySelector('.file-browser-name').textContent === 'README.md')";
      await page.waitFor('the file in the list', `(${shown('#file-panel-browser')}) && !!${row}`, WAIT_MS);
      await page.click(`#${await page.eval(`${row}.id`)}`, 'README.md');
      await page.waitFor('its text', `(${shown('#file-panel-viewer')}) && document.getElementById('file-panel-viewer').textContent.includes('The gate')`, WAIT_MS);
      await page.click('#file-panel-viewer .viewer-folder-btn', 'the folder of the file');
      await page.waitFor('the list', shown('#file-panel-browser'));
      await page.click('.fp-files-btn', 'Files, to close');
      await page.waitFor('it to close', '!document.getElementById("file-panel").classList.contains("open")');
    }],
    ['diff', async () => {
      const { page, sessions } = second;
      const { id } = sessions[1];
      await switchTo(page, id);
      await say(page, id, 'diff');
      await page.waitFor('the diff', `(${shown('#file-panel-diff')}) && document.getElementById('file-panel-diff').textContent.includes('One more line.')`, WAIT_MS);
      await page.click('#file-panel-diff .fp-close-btn', 'Close');
      await says(page, id, 'diff: DIFF_REJECTED', WAIT_MS);
      await page.waitFor('it to close', '!document.getElementById("file-panel").classList.contains("open")');
    }],
    ['project', async () => {
      const { page } = third;
      await tab(page, 'projects');
      await page.click('#projects-content .proj-name', 'the project');
      await page.click('.ws-tab[data-tab="git"]', 'the tab Git');
      await page.click('.git-file-row[title="README.md"]', 'the changed file');
      await page.waitFor('its diff', '!!document.querySelector(".gd-row.add")', WAIT_MS);
      await page.click('.ws-tab[data-tab="plan"]', 'the tab Plan');
      await page.click('.ws-tab[data-tab="overview"]', 'the tab Overview');
      await tab(page, 'sessions');
      await gone(page, 'the project', '#project-viewer');
    }],
    ['settings', async () => {
      const { page } = first;
      await page.click('#global-settings-btn', 'the Settings button');
      await page.waitFor('the form', shown('#settings-viewer #sv-save-btn'), WAIT_MS);
      await page.click('#sv-cancel-btn', 'Cancel');
      await gone(page, 'Settings', '#settings-viewer');
    }],
    ['stats', async () => {
      const { page } = third;
      await tab(page, 'stats');
      await page.click('.stats-subtab[data-subtab="activity"]', 'Activity'); // it opens where it was left
      await page.waitFor('the activity', `(${shown('#stats-viewer-body')}) && !document.querySelector('.stats-spinner') && document.querySelector('.stats-notice')`, WAIT_MS);
      await page.click('.stats-subtab[data-subtab="tokens"]', 'Tokens');
      await page.waitFor('the token view', `(${shown('#stats-tokens-body')}) && document.getElementById('stats-tokens-body').textContent.trim() !== ''`, WAIT_MS);
      await tab(page, 'sessions');
      await gone(page, 'Stats', '#stats-viewer');
    }],
    ['processes', async () => {
      const { page } = second;
      await page.click('#process-view-btn', 'Processes');
      await page.waitFor('the sessions with their memory', `document.querySelectorAll('.process-view-item').length >= ${COUNT}`, WAIT_MS);
      await page.click('.process-view-close', 'Close');
      await page.waitFor('it to close', '!document.querySelector(".process-view")');
    }],
    ['grid', async () => {
      const { page, sessions } = first;
      await page.eval('toggleGridView()');
      await page.waitFor('the cards', `document.querySelectorAll('.grid-card').length === ${sessions.length}`, WAIT_MS);
      await sleep(500); // time for its terminals to be drawn
      await page.eval('toggleGridView()');
      await page.waitFor('it to close', '!document.querySelector(".grid-card")');
    }],
    ['search', async () => {
      const { page } = first;
      const listed = 'document.querySelectorAll("#sidebar-content .session-item").length';
      await page.fill('#search-input', RARE_WORD, 'the search field');
      await page.waitFor('only the session with the word', `${listed} === 1`, WAIT_MS);
      await page.click('#search-clear', 'Clear');
      await page.waitFor('the others to be back', `${listed} > 1`, WAIT_MS);
      await page.key('P', { code: 'KeyP', keyCode: 80, modifiers: 10 });
      await page.waitFor('the quick switcher', shown('.quick-switch'));
      await page.escape();
      await page.waitFor('it to close', '!document.querySelector(".quick-switch")');
    }],
    // A session that starts, gets another id and ends with a file open beside it. Its transcripts go too, or the list would grow by right.
    ['new session', async () => {
      const { page } = first;
      const before = await page.eval('activeSessionId');
      await page.click('.project-new-btn', 'the button for a new session');
      await page.click('.new-session-popover .popover-option', 'the choice "Claude"');
      const known = JSON.stringify([...SESSIONS.map((s) => s.id), before]);
      const id = await page.waitFor('the new session on screen', `!${known}.includes(activeSessionId) && activeSessionId`, WAIT_MS);
      await says(page, id, 'stand-in ready', WAIT_MS);
      const { cwd, pid } = await programOf(run, id);
      await say(page, id, 'clear');
      const newId = await page.waitFor('the new id', `activeSessionId !== ${JSON.stringify(id)} && activeSessionId`, WAIT_MS);
      await page.eval(`openFileInPanel(${JSON.stringify(newId)}, ${JSON.stringify(path.join(cwd, 'README.md'))})`);
      await page.waitFor('the file beside it', shown('#file-panel-viewer'), WAIT_MS);
      await page.click('#terminal-stop-btn', 'the Stop button');
      await page.waitFor('the question before a stop', shown('.app-dialog'));
      await sleep(700);
      await page.enter();
      await waitFor('the program to end', () => !isAlive(pid));
      for (const old of [id, newId]) {
        fs.rmSync(path.join(run.home, '.claude', 'projects', encodeProjectPath(cwd), `${old}.jsonl`), { force: true });
        fs.rmSync(path.join(run.home, 'AppData', 'Local', 'claude-ctx', `${old}.origin.json`), { force: true });
      }
      for (const w of windows) await w.page.waitFor('its rows to go', `!${JSON.stringify([id, newId])}.some((id) => document.querySelector('.session-item[data-session-id="' + id + '"]'))`, WAIT_MS);
    }],
    ['restart', async () => {
      const { page, sessions } = first;
      const { id } = sessions[1];
      await switchTo(page, id);
      await stop(page, id);
      await open(page, id);
    }],
    ['move', async () => {
      const { id } = second.sessions[2];
      const target = await third.page.eval('window._getMyWindowId()');
      await second.page.eval(`moveSessionTo(${JSON.stringify(id)}, ${target})`);
      await says(third.page, id, 'invented model', WAIT_MS);
      await second.page.waitFor('it to be let go', `!openSessions.has(${JSON.stringify(id)})`, WAIT_MS);
      await open(second.page, id);
      await third.page.waitFor('it to be let go again', `!openSessions.has(${JSON.stringify(id)})`, WAIT_MS);
    }],
    ['window', async () => {
      const { page, sessions } = first;
      const { id } = sessions[2];
      await newWindow(page);
      const known = windows.map((w) => w.page);
      const extra = (await app.windows(windows.length + 1)).find((p) => !known.includes(p));
      await openOlder(extra);
      await extra.waitFor('its list', `window._getMyWindowId() != null && (${shown(row(SESSIONS[0]))})`, WAIT_MS);
      const target = await extra.eval('window._getMyWindowId()');
      await page.eval(`moveSessionTo(${JSON.stringify(id)}, ${target})`);
      await says(extra, id, 'invented model', WAIT_MS);
      await app.closeWindow(extra);
      await open(page, id); // it went on without a window
    }],
  ];
}

/** Back to the sessions when a step failed half way, so that the next one has a chance. */
const tidy = (page) => page.eval(`(() => {
  document.querySelectorAll('.new-session-overlay, .task-confirm-overlay, .app-dialog-overlay').forEach((el) => el.remove());
  if (historyPanel) historyPanel.close();
  if (processView) processView.close();
  if (gridViewActive) toggleGridView();
  document.querySelector('.sidebar-tab[data-tab="sessions"]').click();
  clearSearch();
  hideAllViewers();
})()`).catch(() => {});

async function heapSnapshot(target, file) {
  await collectGarbage(target);
  const out = fs.createWriteStream(file);
  target.onEvent = (method, params) => { if (method === 'HeapProfiler.addHeapSnapshotChunk') out.write(params.chunk); };
  await target.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false }, 300000);
  target.onEvent = null;
  await new Promise((resolve) => out.end(resolve));
}

/** { 'main.heapMB': 41.2, 'window 1.nodes': 5120, ... } */
const flat = (groups) => Object.fromEntries(Object.entries(groups)
  .flatMap(([group, values]) => Object.entries(values).filter(([, v]) => v !== null).map(([name, v]) => [`${group}.${name}`, v])));

/** The table at the end, and the names of what grew. */
function report(rounds) {
  const half = rounds.slice(Math.floor(rounds.length / 2));
  const from = half[0].round;
  const shownAs = (n) => (Math.abs(n) >= 1000 ? String(Math.round(n)) : String(Math.round(n * 100) / 100));
  const lines = [`${'measured'.padEnd(34)}${'round 1'.padStart(10)}${`round ${from}`.padStart(10)}${`round ${rounds.at(-1).round}`.padStart(10)}${'per round'.padStart(12)}${'steady'.padStart(8)}`];
  const grown = [];
  for (const name of Object.keys(rounds[0].values)) {
    const values = half.map((r) => r.values[name]);
    const { perRound, steady, grows } = trend(values);
    if (grows) grown.push(name);
    else if (name.includes('.list ')) continue; // there are many of them
    const cells = [rounds[0].values[name], values[0], values.at(-1)].map((v) => shownAs(v).padStart(10)).join('');
    lines.push(`${name.padEnd(34)}${cells}${shownAs(perRound).padStart(12)}${steady.toFixed(2).padStart(8)}${grows ? '  grows' : ''}`);
  }
  return { lines, grown };
}

async function runChecks(run, out, results) {
  const { minutes, snapshots } = run.endurance;
  const file = path.join(out, 'endurance.jsonl');
  fs.rmSync(file, { force: true });
  const note = (outcome, name, text = '') => { results.push({ name, outcome }); console.log(`${outcome} ${name}${text}`); };

  run.now = 'the start';
  const app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log'), inspect: true });
  const main = await app.main();
  await app.windows(1);
  await openOlder(app.pages[0]);
  await app.pages[0].waitFor('the list', shown(row(SESSIONS[0])), WAIT_MS);
  for (let n = 2; n <= 3; n++) {
    await newWindow(app.pages[0]);
    await app.windows(n);
    await openOlder(app.pages.at(-1));
    await app.pages.at(-1).waitFor('the list', `window._getMyWindowId() != null && (${shown(row(SESSIONS[0]))})`, WAIT_MS);
  }
  const shares = [SESSIONS.slice(0, 8), SESSIONS.slice(8, 14), SESSIONS.slice(14)];
  const windows = app.pages.map((page, i) => ({ page, sessions: shares[i] }));
  // Off by default. With it Claude shows its changes in the app.
  await windows[0].page.eval('window.api.mergeSetting("global", { mcpEmulation: true })');
  const made = await windows[2].page.eval(`window.api.createProject({ name: 'Smoke harbor', folders: [{ path: ${JSON.stringify(run.harbor)}, mode: 'in-place' }] })`);
  if (made.error) throw new Error(made.error);
  for (const { page, sessions } of windows) {
    for (const { id } of sessions) {
      await switchTo(page, id);
      await says(page, id, 'stand-in ready', WAIT_MS);
    }
    await preparePage(page);
  }
  note('PASS', `${COUNT} sessions work in ${windows.length} windows`);

  const plan = steps({ run, app, windows });
  const rounds = [];
  const failures = new Map();
  const from = Date.now();
  const until = from + minutes * 60000;
  let isSnapped = false;
  for (let round = 1; Date.now() < until || rounds.length < 4; round++) {
    const roundFrom = Date.now();
    const times = { switch: [], key: [] };
    for (const [name, body] of plan) {
      run.now = `round ${round}, ${name}`;
      try { await body(times[name]); } catch (err) {
        app.assertRunning();
        failures.set(name, (failures.get(name) || 0) + 1);
        console.log(`NOTE round ${round}, ${name}: ${err.message}`);
        for (const [i, { page }] of windows.entries()) {
          await page.screenshot(path.join(out, `90-${name.replace(' ', '-')}-window-${i + 1}.png`)).catch(() => {});
          await tidy(page);
        }
        for (const page of app.pages.filter((p) => !windows.some((w) => w.page === p))) await app.closeWindow(page).catch(() => {});
      }
    }
    run.now = `round ${round}, the measurements`;
    const groups = {
      time: { switchMs: middle(times.switch), keyMs: middle(times.key), roundS: (Date.now() - roundFrom) / 1000 },
      main: await measureMain(main, { pid: app.child.pid, dataDir: run.data }),
    };
    for (const [i, { page }] of windows.entries()) groups[`window ${i + 1}`] = await measurePage(page);
    const record = { round, minute: Math.round((Date.now() - from) / 6000) / 10, values: flat(groups) };
    rounds.push(record);
    fs.appendFileSync(file, JSON.stringify(record) + '\n');
    const v = record.values;
    console.log(`round ${round} (${record.minute} min): main ${v['main.heapMB']} MB, pages ${windows.map((_, i) => v[`window ${i + 1}.heapMB`]).join(' ')} MB, switch ${Math.round(v['time.switchMs'])} ms, key ${Math.round(v['time.keyMs'])} ms`);
    if (snapshots && !isSnapped && Date.now() - from > minutes * 15000) {
      isSnapped = true;
      await heapSnapshot(windows[0].page, path.join(out, 'page-early.heapsnapshot'));
      await heapSnapshot(main, path.join(out, 'main-early.heapsnapshot'));
    }
  }
  if (snapshots) {
    await heapSnapshot(windows[0].page, path.join(out, 'page-late.heapsnapshot'));
    await heapSnapshot(main, path.join(out, 'main-late.heapsnapshot'));
  }

  const { lines, grown } = report(rounds);
  console.log(`\n${lines.join('\n')}\n`);
  for (const [name, count] of failures) note('FAIL', `the step "${name}"`, `: failed in ${count} of ${rounds.length} rounds`);
  const errors = app.takeErrors();
  if (errors.length) note('FAIL', 'no page reports an error', `: ${errors.length}, the first: ${errors[0].split('\n')[0]}`);
  // Told, not judged: the transcripts and the database have to grow, and someone has to look at the rest.
  note(grown.length ? 'NOTE' : 'PASS', `nothing grows in the last half of ${rounds.length} rounds`, grown.length ? `: ${grown.join(', ')}` : '');
  main.ws.terminate(); // or its debugger waits for it at the end
}

module.exports = { projects: PROJECTS, fill, runChecks, report };
