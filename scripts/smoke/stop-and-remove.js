'use strict';

// A set of its own with `--all`: what "Only this turn" and "Remove worktree…" promise, where
// something changes while the question is open. Alone: npm run smoke -- --stop-and-remove
//
// Each worktree has one session of its own. What reaches a program is read from what the
// stand-in heard (SMOKE_HEARD), and what a session is doing is written into its status file.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { App, waitFor, sleep } = require('./app');
const { row, openOlder, newWindow, isAlive, programOf, says, createChecks } = require('./checks');
const { encodeProjectPath } = require('../../encode-project-path');
const { makeTranscript } = require('./transcripts');

const NAMES = ['asks', 'moves', 'news', 'joined', 'editor', 'stays', 'task', 'gone', 'good'];
const idOf = (n) => `f${String(n).padStart(7, '0')}-1111-4111-8111-111111111111`;
const TREES = Object.fromEntries(NAMES.map((name, n) => [name, { id: idOf(n), title: `Look after ${name}` }]));
const MANY = 51; // with those above, sixty
const SECOND = { id: idOf(90), title: 'Come later' };

const git = (run, cwd, ...args) => execFileSync('git', ['-c', 'user.name=Smoke', '-c', 'user.email=smoke@example.invalid', ...args], { cwd, env: run.env, stdio: 'pipe' }).toString();

function fill(run) {
  run.env.SMOKE_HEARD = path.join(run.root, 'heard.txt');
  fs.mkdirSync(path.join(run.home, '.claude', 'sessions'), { recursive: true });
  fs.writeFileSync(path.join(run.harbor, 'net.txt'), 'a net\n');
  git(run, run.harbor, 'init', '-q', '-b', 'main');
  git(run, run.harbor, 'add', '.');
  git(run, run.harbor, 'commit', '-q', '-m', 'Tie the net');
  const write = ({ id, title }, cwd) => {
    const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(cwd));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${id}.jsonl`), makeTranscript({ sessionId: id, cwd, title, startMs: Date.now() - 3600000 }));
  };
  write({ id: idOf(99), title: 'The main folder' }, run.harbor);
  for (const [name, tree] of Object.entries(TREES)) {
    tree.folder = path.join(`${run.harbor}-worktrees`, name);
    git(run, run.harbor, 'worktree', 'add', '-q', '-b', name, tree.folder);
    write(tree, tree.folder);
  }
  write(SECOND, TREES.joined.folder);
  fs.writeFileSync(path.join(run.lighthouse, 'lamp.txt'), 'a lamp\n');
  git(run, run.lighthouse, 'init', '-q', '-b', 'main');
  git(run, run.lighthouse, 'add', '.');
  git(run, run.lighthouse, 'commit', '-q', '-m', 'Light the lamp');
  write({ id: idOf(98), title: 'The other main folder' }, run.lighthouse);
  for (let n = 0; n < MANY; n += 1) {
    const name = ['good', 'by-hand'][n] || `lamp-${n}`;
    const folder = name === 'by-hand' ? path.join(run.lighthouse, '.claude', 'worktrees', name) : path.join(`${run.lighthouse}-worktrees`, name);
    git(run, run.lighthouse, 'worktree', 'add', '-q', '-b', name, folder);
    write({ id: idOf(100 + n), title: `Trim ${name}` }, folder);
  }
  fs.rmSync(TREES.gone.folder, { recursive: true });
}

async function runChecks(run, out, results) {
  let app = null;
  let page = null;
  let other = null;
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });

  /** What the program of a session got since the last call for it. */
  const readTo = new Map();
  const heard = (id) => {
    const all = fs.readFileSync(run.env.SMOKE_HEARD, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)).filter((one) => one.sessionId === id && one.data !== null);
    const news = all.slice(readTo.get(id) || 0).map((one) => one.data).join('').replace(/\x1b\[[IO]/g, '');
    readTo.set(id, all.length);
    return news;
  };
  const send = (id, text) => page.eval(`window.api.sendInput(${JSON.stringify(id)}, ${JSON.stringify(text)})`);
  const status = async ({ id }, value, waitingFor) => {
    const file = path.join(run.home, '.claude', 'sessions', `${(await programOf(run, id)).pid}.json`);
    return () => fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), status: value, waitingFor, statusUpdatedAt: Date.now() }));
  };
  const dialog = (text) => page.waitFor(`the box "${text}"`, `document.querySelector('.app-dialog')?.textContent.includes(${JSON.stringify(text)})`, 15000);
  const boxText = () => page.eval(`document.querySelector('.app-dialog')?.innerText || ''`);
  const press = async (label) => {
    await sleep(750); // a click sooner than this is taken for a slip (dialogs.js)
    await page.eval(`[...document.querySelectorAll('.app-dialog button')].find((el) => el.textContent === ${JSON.stringify(label)}).click()`);
  };
  const note = (text) => page.waitFor(`the line "${text}"`, `document.getElementById('status-bar-note')?.textContent.includes(${JSON.stringify(text)})`, 15000);
  /** Opens it and has it rest at an empty prompt. */
  const start = async (session, { box = true } = {}) => {
    await page.eval(`openSession(sessionMap.get(${JSON.stringify(session.id)}))`);
    await says(page, session.id, 'stand-in ready');
    if (box) {
      await send(session.id, 'box\r');
      await send(session.id, 'idle\r');
      const atRest = () => page.waitFor('its empty prompt', `!archiveAsks({ sessionId: ${JSON.stringify(session.id)} })`, 15000);
      await atRest();
      await sleep(150); // the prompt was empty before "idle" came to it too, and is not at rest while that is drawn
      await atRest();
    }
    const { pid } = await programOf(run, session.id);
    heard(session.id);
    return pid;
  };
  const work = async (session) => {
    await send(session.id, 'busy\r');
    await page.waitFor('it to work', `StopTurn.works(${JSON.stringify(session.id)})`);
    await sleep(100);
    heard(session.id);
    await page.eval(`void confirmAndStopSession(${JSON.stringify(session.id)})`);
    await dialog('Only this turn');
  };
  /** The box that is open, in a narrow window too. */
  const sizes = async (name) => {
    try {
      for (const [size, width, scale] of [['100', 1280, 1], ['800-at-200', 800, 2]]) {
        await page.send('Emulation.setDeviceMetricsOverride', { width, height: 600, deviceScaleFactor: scale, mobile: false });
        await sleep(300);
        await page.screenshot(path.join(out, `question-${name}-${size}.png`));
        if (!await page.eval(`(() => { const at = document.querySelector('.app-dialog').getBoundingClientRect(); return at.top >= 0 && at.left >= 0 && at.right <= innerWidth && at.bottom <= innerHeight; })()`)) throw new Error(`the question does not fit at ${size}`);
      }
    } finally { await page.send('Emulation.clearDeviceMetricsOverride'); }
  };
  const remove = (folder) => page.eval(`void WorktreeRemove.remove(${JSON.stringify(folder)})`);

  await check('the app starts with a repository of many worktrees', async () => {
    if (run.over) throw new Error('the run is over');
    app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log') });
    [page] = await app.windows(1);
    await openOlder(page);
    await page.waitFor('the sessions', `${JSON.stringify(Object.values(TREES).map((one) => one.id))}.every((id) => sessionMap.has(id))`, 15000);
  });
  if (results.at(-1).outcome !== 'PASS') return;

  await check('"Only this turn" types nothing into a question that comes in the same moment', async () => {
    const { asks } = TREES;
    await start(asks);
    await work(asks);
    await sleep(750);
    // The program has asked, and the window has not heard of it yet.
    (await status(asks, 'waiting', 'permission prompt'))();
    await page.eval(`[...document.querySelectorAll('.app-dialog button')].find((el) => el.textContent === 'Only this turn').click()`);
    await sleep(500);
    if (heard(asks.id)) throw new Error('something was typed into the question');
    await note('Nothing was sent: the session asks you something');
  });

  await check('pressed twice while the session still works, it sends one Esc and nothing else', async () => {
    const { asks } = TREES;
    (await status(asks, 'idle'))();
    await page.waitFor('it to rest', `!sessionSignals.get(${JSON.stringify(asks.id)}).busy && !sessionSignals.get(${JSON.stringify(asks.id)}).needsYou`);
    await work(asks);
    await sizes('stop');
    await press('Only this turn');
    await note('Esc was sent');
    await page.eval(`StopTurn.stop(${JSON.stringify(asks.id)})`);
    await note('Esc was sent a moment ago');
    await sleep(300);
    const got = heard(asks.id);
    if (got !== '\x1b') throw new Error(`it got ${JSON.stringify(got)}`);
  });

  await check('a session that went to another window meanwhile gets nothing, and the line says where it is', async () => {
    const { moves } = TREES;
    await start(moves);
    await newWindow(page);
    other = (await app.windows(2)).find((one) => one !== page);
    await openOlder(other);
    await work(moves);
    const target = await other.eval('window._getMyWindowId()');
    await page.eval(`moveSessionTo(${JSON.stringify(moves.id)}, ${target})`);
    await other.waitFor('it there', `openSessions.has(${JSON.stringify(moves.id)})`, 15000);
    heard(moves.id);
    await press('Only this turn');
    await sleep(500);
    if (heard(moves.id)) throw new Error('something was typed into it');
    await note('Nothing was sent: the session is in another window now');
  });

  await check('a session in another window is not stopped for its worktree, and the box says why', async () => {
    (await status(TREES.moves, 'idle'))();
    await remove(TREES.moves.folder);
    await dialog('cannot be removed');
    if (!(await boxText()).includes(TREES.moves.title)) throw new Error(`the session is not named: ${await boxText()}`);
    await picture();
    await press('OK');
    if (!isAlive((await programOf(run, TREES.moves.id)).pid)) throw new Error('it was stopped');
  });

  await check('a file that came while the question was open: nothing is stopped and nothing removed', async () => {
    const pid = await start(TREES.news);
    await remove(TREES.news.folder);
    await dialog('is stopped first');
    if (!(await boxText()).includes(TREES.news.title)) throw new Error(`the session is not named: ${await boxText()}`);
    await picture();
    await sizes('remove');
    fs.writeFileSync(path.join(TREES.news.folder, 'new.txt'), 'mine\n');
    await press('Stop and remove');
    await dialog('was not removed');
    if (!(await boxText()).includes('new.txt')) throw new Error(`the box says ${await boxText()}`);
    await press('OK');
    if (!isAlive(pid)) throw new Error('its session was stopped, and the worktree stayed');
  });

  await check('a session that began while the question was open is not stopped unasked', async () => {
    const pid = await start(TREES.joined);
    await remove(TREES.joined.folder);
    await dialog('is stopped first');
    const second = await start(SECOND);
    await press('Stop and remove');
    await dialog('was not removed');
    await press('OK');
    if (!isAlive(second)) throw new Error('the session that nobody was asked about was stopped');
    if (!isAlive(pid)) throw new Error('the first was stopped, and the worktree stayed');
  });

  await check('text that is typed into a file of the worktree and not saved keeps it', async () => {
    const pid = await start(TREES.editor);
    await page.eval(`void openFileInPanel(${JSON.stringify(TREES.editor.id)}, ${JSON.stringify(path.join(TREES.editor.folder, 'net.txt'))}, { line: 1 })`);
    await page.waitFor('the file', `fpViewerPanel.getContent() === 'a net\\n'`, 15000);
    await page.click('#file-panel-viewer .cm-content', 'the text');
    await page.send('Input.insertText', { text: 'not saved ' });
    await page.waitFor('the text to be unsaved', `window.unsavedTexts().length === 1`);
    await remove(TREES.editor.folder);
    await dialog('cannot be removed');
    if (!/not saved: net\.txt/.test(await boxText())) throw new Error(`the box says ${await boxText()}`);
    await picture();
    await press('OK');
    if (!isAlive(pid) || !fs.existsSync(TREES.editor.folder)) throw new Error('something went');
  });

  await check('the folder of a project task that is on stays', async () => {
    await page.eval(`(async () => {
      const made = await window.api.createProject({ name: 'Pier', folders: [{ path: ${JSON.stringify(TREES.task.folder)}, mode: 'in-place' }] });
      const placed = await window.api.updateProject(made.project.id, { defaultCwd: ${JSON.stringify(TREES.task.folder)} });
      window.smokeTask = [made.errors, placed.error, await window.api.createSchedule({ projectId: made.project.id, name: 'Sweep the pier', prompt: 'sweep', every: 'cron', cron: '0 3 1 1 *', enabled: true })];
    })()`);
    const asked = await page.eval('JSON.stringify(window.smokeTask)');
    if (/"error"/.test(asked) || !asked.startsWith('[[],null,')) throw new Error(asked);
    await remove(TREES.task.folder);
    await dialog('cannot be removed');
    if (!(await boxText()).includes('Sweep the pier')) throw new Error(`the box says ${await boxText()}`);
    await press('OK');
  });

  await check('sixty worktrees, some made by hand and some of the same name in two repositories, each stand under their own repository', async () => {
    const wanted = await page.eval(`[${JSON.stringify(run.harbor)}, ${JSON.stringify(run.lighthouse)}].map((repo) => cachedAllProjects.filter((one) => WORKTREE_PATH.test(one.projectPath) && repositoryOf(one.projectPath) === repo).length).join()`);
    if (wanted !== `${NAMES.length},${MANY}`) throw new Error(`the list has ${wanted}`);
    const same = path.join(`${run.lighthouse}-worktrees`, 'good');
    await remove(same);
    await dialog('is deleted for good');
    const text = await boxText();
    if (!text.includes(same) || text.includes(TREES.good.folder)) throw new Error(`the question names ${text}`);
    await press('Remove');
    await note('Removed the worktree “good”');
    if (fs.existsSync(same) || !fs.existsSync(TREES.good.folder)) throw new Error('the wrong one went');
    const byHand = path.join(run.lighthouse, '.claude', 'worktrees', 'by-hand');
    await remove(byHand);
    await dialog('is deleted for good');
    await press('Remove');
    await note('Removed the worktree “by-hand”');
    if (fs.existsSync(byHand)) throw new Error('the one in .claude/worktrees is still there');
  });

  await check('one whose folder is gone says so', async () => {
    await remove(TREES.gone.folder);
    await dialog('cannot be removed');
    if (!(await boxText()).includes('Its folder is gone already')) throw new Error(`the box says ${await boxText()}`);
    await press('OK');
  });

  await check('a program that ignores the end is ended or named, and the worktree does not go under it', async () => {
    const pid = await start(TREES.stays, { box: false });
    await send(TREES.stays.id, 'stay\r');
    await says(page, TREES.stays.id, 'heard: stay');
    await send(TREES.stays.id, 'box\r');
    await send(TREES.stays.id, 'idle\r');
    await page.waitFor('its empty prompt', `!archiveAsks({ sessionId: ${JSON.stringify(TREES.stays.id)} })`, 15000);
    await remove(TREES.stays.folder);
    await dialog('is stopped first');
    await press('Stop and remove');
    const end = await page.waitFor('what came of it', `document.querySelector('.app-dialog')?.innerText || (document.getElementById('status-bar-note')?.textContent.includes('Removed the worktree “stays”') && 'removed')`, 20000);
    if (end === 'removed' ? isAlive(pid) : !end.includes(TREES.stays.title)) throw new Error(`the program ${isAlive(pid) ? 'runs' : 'has ended'}, and the app says ${end}`);
    if (end !== 'removed') {
      await picture();
      // That it did not end is a fault the app tells of, and here it is what was asked for.
      await page.eval(`window.api.getMainFaults().then((list) => { for (const fault of list) if (fault.kind === 'stop-stalled') window.api.clearMainFault(fault.id); })`);
      await press('OK');
    }
  });

  await check('a session that rests is named, stopped, and its worktree goes', async () => {
    const pid = await start(TREES.good);
    await remove(TREES.good.folder);
    await dialog('is stopped first');
    await press('Stop and remove');
    await note('Removed the worktree “good”');
    if (isAlive(pid) || fs.existsSync(TREES.good.folder)) throw new Error('it is still there');
    if (!git(run, run.harbor, 'branch', '--list', 'good').trim()) throw new Error('its branch is gone');
    await page.eval(`openSession(sessionMap.get(${JSON.stringify(TREES.good.id)}))`);
    await sleep(1500);
    await picture();
  });
}

module.exports = { projects: { harbor: 'harbor', lighthouse: 'lighthouse' }, fill, runChecks, totalMs: 180000 };
