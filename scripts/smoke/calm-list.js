'use strict';

// A set of its own with `--all`: the list of sessions with one of each kind, twenty in all, at the
// widths a sidebar has: who needs the user, broke, is done or works is told by a shape and a place, and
// nothing moves when that changes. And the voice, whose button is there only while it is on.
// Alone: npm run smoke -- --calm-list

const fs = require('fs');
const path = require('path');
const { App, sleep } = require('./app');
const { openOlder, createChecks } = require('./checks');
const { encodeProjectPath } = require('../../encode-project-path');
const { makeTranscript } = require('./transcripts');

const WIDTHS = [185, 215, 264, 345, 430];
const SCALES = [1, 1.5, 2];
// As sessionStateOf (session-state.js) answers.
const STATES = {
  idle: { state: 'idle' }, asks: { state: 'attention' }, broke: { state: 'error', word: 'exited 1' }, done: { state: 'ready' },
  works: { state: 'running' }, long: { state: 'long', longMinutes: 48 }, agents: { state: 'running', agents: 3 },
  workflow: { state: 'idle', waiting: true, workflows: { count: 1, started: 7, finished: 3 } },
  unsent: { state: 'idle', unsent: true }, aside: { state: 'aside', aside: { untilMs: 1 }, asideText: 'until 6:40 PM' },
  limit: { state: 'idle', limitText: 'limit until 10:11 AM' },
};
const SHAPES = { asks: 'attention', broke: 'error', done: 'ready', works: 'running', long: 'running', agents: 'running', workflow: 'running', aside: 'aside', idle: 'idle', unsent: 'idle', limit: 'idle' };
const KINDS = Object.keys(STATES);
const SESSIONS = Array.from({ length: 20 }, (_, i) => ({
  id: `cb${i + 10}1111-1111-4111-8111-111111111111`, title: `Rework the payment retries of the harbor ${i + 1}`, kind: KINDS[i % KINDS.length], isPinned: i % 3 === 0,
}));

function fill(run) {
  fs.mkdirSync(path.join(run.home, '.claude', 'sessions'), { recursive: true });
  for (const [i, { id, title }] of SESSIONS.entries()) {
    const cwd = i % 2 ? run.lighthouse : run.harbor;
    const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(cwd));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${id}.jsonl`), makeTranscript({ sessionId: id, cwd, title, startMs: Date.now() - (i + 60) * 60000 }));
  }
}

/** Gives each row a state. turn: how many kinds further than its own. */
const paint = (turn = 0) => `(() => {
  const states = ${JSON.stringify(STATES)}, kinds = Object.keys(states);
  window.smokeKinds = {};
  for (const [id, own] of ${JSON.stringify(SESSIONS.map(({ id, kind }) => [id, kind]))}) {
    const kind = kinds[(kinds.indexOf(own) + ${turn}) % kinds.length];
    window.smokeKinds[id] = kind;
    showSessionState(document.getElementById('si-' + id), { workflows: null, agents: 0, limitText: '', asideText: '', longMinutes: null, word: '', ...states[kind] });
  }
})()`;

/** Each row as it is on screen. right: the end of its last word at rest. */
const ROWS = `[...document.querySelectorAll('#sidebar-content .session-item')].filter((el) => el.checkVisibility()).map((item) => {
  const box = (el) => (el?.checkVisibility() && el.getBoundingClientRect().width ? el.getBoundingClientRect() : null);
  const pill = item.querySelector('.session-pill'), text = pill.querySelector('.pill-text'), style = getComputedStyle(pill), at = item.getBoundingClientRect();
  const last = [...item.querySelectorAll('.session-pill, .session-time')].map(box).filter(Boolean).at(-1);
  return {
    id: item.dataset.sessionId, kind: window.smokeKinds[item.dataset.sessionId], name: Math.round(box(item.querySelector('.session-summary')).left), place: [at.left, at.top, at.width, at.height].map(Math.round).join(),
    shape: item.querySelector('.session-state').innerHTML, right: last && Math.round(last.right),
    said: box(text) ? text.innerText : '', isCut: !!box(text) && text.scrollWidth > text.clientWidth + 1, hasSign: !!box(pill.querySelector('.pill-sym')),
    hasFrame: !!box(pill) && parseFloat(style.borderTopWidth) > 0 && style.borderTopStyle !== 'none' && style.borderTopColor !== 'rgba(0, 0, 0, 0)', color: style.color,
  };
})`;

/** The pins are written and the list is drawn again for each: until it has been the same for a second. */
async function settled(page) {
  for (let last = '', same = 0; same < 5;) {
    await sleep(200);
    const now = await page.eval(`[...document.querySelectorAll('#sidebar-content .session-item')].map((el) => el.id).join()`);
    same = now === last ? same + 1 : 0;
    last = now;
  }
}

async function runChecks(run, out, results) {
  const app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log') });
  let page = null;
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });
  const size = (scale, width = 1000) => page.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: scale, mobile: false });
  const wide = (width) => page.eval(`document.getElementById('sidebar').style.width = '${width}px'; 1`);
  const look = (scheme, colors = 'none') => page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }, { name: 'forced-colors', value: colors }] });
  /** Off the list: the pointer of the computer can rest there. The row under it shows its buttons, and the list waits with what is new. */
  const pointerAway = () => page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 900, y: 400 });
  const fail = (at, wrong) => { if (wrong.length) throw new Error(`${at}: ${wrong.slice(0, 5).map((one) => JSON.stringify({ ...one, shape: undefined })).join(' ')}`); };
  const CALLS = ['asks', 'broke'];

  await check('each kind of session has its shape, the names begin at one place, and nothing moves when a state changes', async () => {
    [page] = await app.windows(1);
    await pointerAway();
    await openOlder(page);
    for (const { id, isPinned } of SESSIONS) if (isPinned) await page.eval(`toggleSessionStar(sessionMap.get('${id}'))`);
    await page.waitFor('all rows, and the pins', `document.querySelectorAll('#sidebar-content .session-item').length >= 20 && document.querySelectorAll('#sidebar-content .session-pin').length >= ${SESSIONS.filter((one) => one.isPinned).length}`);
    await page.eval(`document.querySelectorAll('.sessions-more-toggle:not(.expanded):has(.sessions-more-label)').forEach((el) => el.click())`);
    await settled(page);
    for (const scale of SCALES) for (const width of WIDTHS) {
      await size(scale);
      await wide(width);
      await pointerAway();
      await page.eval(paint());
      await sleep(100);
      const [before, at] = [await page.eval(ROWS), `at ${width} and ${scale * 100} percent`];
      if (before.length !== 20) throw new Error(`${before.length} rows ${at}`);
      if (new Set(before.map((one) => one.name)).size > 1) throw new Error(`names begin at ${[...new Set(before.map((one) => one.name))]} ${at}`);
      const shapes = new Map(before.map((one) => [one.shape, SHAPES[one.kind]]));
      fail(`another shape ${at}`, before.filter((one) => shapes.get(one.shape) !== SHAPES[one.kind]));
      if (shapes.size !== new Set(Object.values(SHAPES)).size) throw new Error(`${shapes.size} shapes ${at}`);
      const right = Math.max(...before.map((one) => one.right));
      fail(`the times do not end at ${right} ${at}`, before.filter((one) => Math.abs(one.right - right) > 1));
      await page.eval(paint(1));
      await sleep(50);
      const after = await page.eval(ROWS);
      fail(`moved with its state ${at}`, after.map((one, i) => ({ ...one, was: [before[i].id, before[i].place, before[i].name].join() })).filter((one) => one.was !== [one.id, one.place, one.name].join()));
    }
    await picture();
  });
  if (results.at(-1).outcome !== 'PASS') return;

  await check('only what calls for the user is framed or filled, in the dark, in light and in high contrast', async () => {
    await size(1);
    await wide(264);
    await page.eval(paint());
    for (const [scheme, colors] of [['dark'], ['light'], ['dark', 'active']]) {
      await look(scheme, colors);
      await sleep(200);
      const rows = await page.eval(ROWS);
      fail(`a frame, ${scheme} ${colors || ''}`, rows.filter((one) => one.hasFrame && !CALLS.includes(one.kind)));
      if (colors) fail('no frame in high contrast', rows.filter((one) => !one.hasFrame && CALLS.includes(one.kind)));
      const grays = rows.filter((one) => one.said && !CALLS.includes(one.kind));
      if (new Set(grays.map((one) => one.color)).size !== 1) throw new Error(`${scheme}: ${grays.map((one) => `${one.kind} ${one.color}`)}`);
      await picture();
    }
    await look('dark');
  });

  await check('under the pointer a call is its word or its symbol, never a letter with dots', async () => {
    // With the button to stop it, as a session that asks has. A class is what the keyboard gives a row.
    await page.eval(`document.querySelectorAll('#sidebar-content .session-item').forEach((el) => el.classList.add('has-running-pty', 'has-keyboard'))`);
    for (const width of WIDTHS) {
      await wide(width);
      await pointerAway();
      await page.eval(paint());
      await sleep(100);
      const rows = await page.eval(ROWS);
      fail(`cut at ${width}`, rows.filter((one) => one.isCut && one.kind !== 'limit'));
      fail(`no call at ${width}`, rows.filter((one) => CALLS.includes(one.kind) && !one.said && !one.hasSign));
      if (width === 264) await picture();
    }
    await page.eval(`document.querySelectorAll('#sidebar-content .session-item').forEach((el) => el.classList.remove('has-running-pty', 'has-keyboard'))`);
  });

  await check('a voice that is on is said beside a notice too, its button silences it, and no name beside them is cut to a letter', async () => {
    await wide(264);
    await page.eval(`speechSynthesis.speak = (u) => { setTimeout(() => u.onend(), 20); }; tts.isAvailable = () => true; speech.setEnabled(true); speechChanged('voice'); updaterHandler('update-downloaded', { version: '99.0.0' }); document.getElementById('keep-awake-btn').hidden = false`);
    const button = '#status-bar-speech button';
    for (const line of [false, true]) for (const waits of [false, true]) for (const width of [800, 960, 1000, 1280]) {
      await size(1, width);
      await page.eval(`(() => { const el = document.getElementById('waiting-count-btn'); el.hidden = ${!waits}; el.textContent = '3 need you'; })(); ${line ? `showStatusNote({ key: 'smoke', text: 'Archived “Count the red boats of the whole harbor and write them down”', action: { label: 'Undo', run() {} } })` : `clearStatusNote('smoke')`}`);
      const letters = await page.eval(`[...document.querySelectorAll('#status-bar > .stop-btn')].filter((el) => el.checkVisibility() && el.clientWidth < 34 && el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent + ' ' + el.clientWidth)`);
      if (letters.length) throw new Error(`at ${width}${line ? ', with a line' : ''}, cut to a letter: ${letters}`);
      await sleep(150);
      const wrong = await page.eval(`[...document.querySelectorAll('${line ? '#status-bar-note button' : '#update-toast button'}, ${button}')].filter((el) => {
        const at = el.getBoundingClientRect();
        return !at.width || el.scrollWidth > el.clientWidth + 1 || at.right > innerWidth || !el.contains(document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2));
      }).map((el) => el.textContent)`);
      if (wrong.length) throw new Error(`at ${width}${waits ? ', with sessions that wait' : ''}, not to be pressed: ${wrong}`);
    }
    await page.eval(`clearStatusNote('smoke'); document.getElementById('keep-awake-btn').hidden = true`);
    await size(1, 800);
    await picture();
    await page.click(button, 'Voice on');
    await page.waitFor('the voice to be off', '!speech.isEnabled()');
    await page.eval(`delete speechSynthesis.speak; document.getElementById('waiting-count-btn').hidden = true; document.getElementById('update-dismiss-btn').click()`);
  });
}

module.exports = { projects: { harbor: 'harbor', lighthouse: 'lighthouse' }, fill, runChecks, totalMs: 120000 };
