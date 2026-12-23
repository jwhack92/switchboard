'use strict';

// `npm run smoke -- --stop-at-rest`: a stop without a question, among 12 sessions that run and 300 old
// ones: only of one that has nothing to lose. Each of the others looks like it in the window that shows it,
// and has something: a command in the background that only its status file tells of, text it has not
// drawn yet, a message that is about to go, a turn that began in this moment. Then Undo of one that
// can not start, and a line for a session that asks something or has text at its prompt. Part of `--all`.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { encodeProjectPath } = require('../../encode-project-path');
const { App, sleep, waitFor } = require('./app');
const { shown, says, createChecks, openOlder } = require('./checks');
const { makeTranscript } = require('./transcripts');
const { running } = require('./run-folder');

const DAY = 24 * 3600 * 1000;
const PROJECTS = ['harbor', 'lighthouse', 'market', 'pier'];
const ALONE = { project: 'quay', title: 'The only work on the quay', days: 0.2 }; // Windows moves no folder in which a program runs
const idOf = (n) => `${String(n).padStart(8, '0')}-5e5e-4555-8555-555555555555`;
const RUNNING = Array.from({ length: 12 }, (_, i) => ({ id: idOf(i + 1), project: PROJECTS[i % 4], title: `Work number ${i + 1} of today`, days: 0.2 }));
ALONE.id = idOf(13);
const OLD = Array.from({ length: 300 }, (_, i) => ({ id: idOf(1000 + i), project: PROJECTS[i % 4], title: `Old task ${i + 1}`, days: 0.5 + i * 0.05 }));
const WAIT_MS = 15000;

function fill(run) {
  fs.mkdirSync(path.join(run.home, '.claude', 'sessions'), { recursive: true });
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Smoke', '-c', 'user.email=smoke@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, env: run.env, stdio: 'pipe' });
  for (const name of [...PROJECTS, ALONE.project]) {
    fs.writeFileSync(path.join(run[name], 'gate.js'), 'const color = "red";\n');
    git(run[name], 'init', '-q', '-b', 'main');
    git(run[name], 'add', '.');
    git(run[name], 'commit', '-q', '-m', 'Begin');
  }
  for (const one of [...RUNNING, ALONE, ...OLD]) {
    const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(run[one.project]));
    fs.mkdirSync(dir, { recursive: true });
    const startMs = Date.now() - one.days * DAY;
    const file = path.join(dir, `${one.id}.jsonl`);
    fs.writeFileSync(file, makeTranscript({ sessionId: one.id, cwd: run[one.project], title: one.title, startMs }));
    fs.utimesSync(file, new Date(startMs + 60000), new Date(startMs + 60000));
  }
}

async function runChecks(run, out, results) {
  const app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log') });
  let page = null;
  const { check } = createChecks({ run, out, results, on: () => ({ app, page }) });
  const js = JSON.stringify;
  const type = ({ id }, text) => page.eval(`window.api.sendInput(${js(id)}, ${js(text)})`);
  const lives = ({ id }) => `activePtyIds.has(${js(id)})`;
  const looksAtRest = ({ id }) => `!archiveAsks({ sessionId: ${js(id)} })`;
  const programOf = ({ id }) => running(run).find((one) => one.sessionId === id).pid;
  const statusFile = (one) => path.join(run.home, '.claude', 'sessions', `${programOf(one)}.json`);
  const status = (one, now) => fs.writeFileSync(statusFile(one), JSON.stringify({ ...JSON.parse(fs.readFileSync(statusFile(one), 'utf8')), status: now, statusUpdatedAt: Date.now() }));
  const transcript = (one, entry) => fs.appendFileSync(path.join(run.home, '.claude', 'projects', encodeProjectPath(run[one.project]), `${one.id}.jsonl`),
    `${js({ sessionId: one.id, cwd: run[one.project], timestamp: new Date().toISOString(), ...entry })}\n`);
  const stop = ({ id }) => page.eval(`void confirmAndStopSession(${js(id)})`);
  /** What came of a stop: 'asked', with its text, or 'stopped'. The question is answered with no. */
  const outcome = async (one) => {
    const said = await page.waitFor('an answer to the stop', `(() => { const box = document.querySelector('.app-dialog'); return box?.offsetParent ? 'asked: ' + box.textContent : !${lives(one)} && 'stopped'; })()`, WAIT_MS);
    if (said.startsWith('asked')) {
      await page.escape();
      await page.waitFor('the question to go', `!(${shown('.app-dialog')})`);
      if (!await page.eval(lives(one))) throw new Error('it was stopped all the same');
    }
    await sleep(700); // sooner, the next one is taken for a double-click
    return said;
  };
  const mustAsk = async (one, words = '') => {
    const said = await outcome(one);
    if (!said.startsWith('asked') || !said.includes(words)) throw new Error(`${said}, not a question with “${words}”`);
  };

  const free = [...RUNNING];
  await check('twelve sessions rest at an empty prompt', async () => {
    [page] = await app.windows(1);
    await openOlder(page);
    for (const { id } of [...RUNNING, ALONE]) await page.eval(`void openSession(sessionMap.get(${js(id)}), undefined, { focus: false })`);
    for (const one of [...RUNNING, ALONE]) { await says(page, one.id, 'stand-in ready', WAIT_MS); await type(one, 'box\r'); await type(one, 'idle\r'); }
    for (const one of [...RUNNING, ALONE]) await page.waitFor('its empty prompt', looksAtRest(one), WAIT_MS);
  });
  if (results.at(-1).outcome !== 'PASS') return;

  await check('one that has nothing to lose is stopped at once', async () => {
    const one = free.pop();
    await stop(one);
    if (await outcome(one) !== 'stopped') throw new Error('it was asked about');
  });

  await check('a command goes on in the background, and only its status file says so', async () => {
    const one = free.pop();
    status(one, 'shell');
    await sleep(1000);
    await stop(one);
    await mustAsk(one, 'in the background');
  });

  await check('it began to work in this moment', async () => {
    const one = free.pop();
    status(one, 'busy');
    await stop(one);
    await mustAsk(one, 'working');
  });

  await check('a command in the background is in its transcript, and nobody has read that yet', async () => {
    const one = free.pop();
    transcript(one, { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_server', content: 'Running' }] }, toolUseResult: { backgroundTaskId: 'server1' } });
    await stop(one);
    await mustAsk(one, 'in the background');
  });

  await check('text that the program has not drawn yet', async () => {
    const one = free.pop();
    await type(one, 'stuck\r');
    await sleep(700);
    await page.eval(`window._openSessions.get(${js(one.id)}).terminal.input('mend the lamp')`);
    await sleep(2600);
    await stop(one);
    await mustAsk(one);
  });

  await check('the next message goes in a moment', async () => {
    const one = free.pop();
    await page.eval(`window.api.nextMessages('add', ${js(one.id)}, 'then paint the gate')`);
    await stop(one);
    await mustAsk(one, 'message');
  });

  await check('a message to all sessions waits until its last key is some seconds old', async () => {
    const one = free.pop();
    await type(one, 'idle\r');
    await sleep(700);
    await page.waitFor('its empty prompt', looksAtRest(one), WAIT_MS);
    await page.eval(`window.api.messageAllCreate('paint the fence', [${js(one.id)}])`);
    await stop(one);
    await mustAsk(one, 'message');
  });

  await check('Undo of one whose folder is gone says so, and works once the folder is back', async () => {
    const one = ALONE;
    await stop(one);
    if (await outcome(one) !== 'stopped') throw new Error('it was asked about');
    const away = `${run[one.project]}-away`;
    // What ran there can take a moment to let go of it.
    await waitFor('the folder to be moved', () => { try { fs.renameSync(run[one.project], away); return true; } catch (err) { if (err.code !== 'EBUSY' && err.code !== 'EPERM') throw err; return false; } });
    try {
      await page.eval(`StopUndo.undo(${js(one.id)})`);
      await page.waitFor('the reason', `document.body.innerText.includes(${js(`“${one.title}” did not start again`)})`);
    } finally { fs.renameSync(away, run[one.project]); }
    await page.eval(`StopUndo.undo(${js(one.id)})`);
    await page.waitFor('it to run', lives(one), WAIT_MS);
  });

  await check('a line goes neither into a question that is not drawn yet nor over text that is there', async () => {
    const tell = async (one) => {
      const file = path.join(run[one.project], "the gate's $HOME `x`.js");
      await page.eval(`TellSession.items([${js(one.id)}], ${js(file)}, { first: 3, last: 3, gone: false })[0].onClick()`, 20000);
    };
    const boxText = ({ id }) => `window.PromptScreen.promptBox(handoffScreenRead(${js(id)}))`;
    const [asks, works] = [free.pop(), free.pop()];
    status(asks, 'waiting');
    await page.waitFor('the question to be known', `sessionSignals.get(${js(asks.id)}).needsYou`);
    await tell(asks);
    await page.waitFor('why not', `document.querySelector('.copy-note')?.textContent.includes('asking you something')`);
    if (await page.eval(boxText(asks)) !== '') throw new Error('it was typed into a question');
    await type(works, 'half a word');
    status(works, 'busy');
    await tell(works);
    await page.waitFor('both', `(${boxText(works)} || '').startsWith('halfaword') && ${boxText(works)}.endsWith('line3:')`);
  });
}

module.exports = { projects: Object.fromEntries([...PROJECTS, ALONE.project].map((name) => [name, name])), fill, runChecks, totalMs: 120000 };
