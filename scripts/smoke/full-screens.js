'use strict';

// A set of its own with `--all`: no click stops the page for long when many sessions are open
// and their screens are full. Alone: npm run smoke -- --full-screens
//
// 14 sessions in one window, each with 3,000 lines in many colors. More than the 8 that keep
// their WebGL context, so each switch takes the context from one: that once stopped the page
// for 2.3 s, and a grid for 45, and no check with few sessions and short texts saw it.
//
// What is counted fails first: how often a character was measured, and how often the page was
// laid out. Those are the same on every computer. The longest stop has a limit as well, a
// generous one, for a cause that nobody has thought of; SMOKE_PATIENCE makes it longer.
// And after it all, and after reloads, the text of every terminal is what it was.

const fs = require('fs');
const path = require('path');
const { App, PATIENCE, sleep } = require('./app');
const { row, openOlder, createChecks } = require('./checks');
const { encodeProjectPath } = require('../../encode-project-path');
const { makeTranscript } = require('./transcripts');

const LINES = 3000; // more than main keeps, so that a reload has to take the text along
const COUNT = 14;
const NOTES = 150;
const SESSIONS = Array.from({ length: COUNT }, (_, i) => ({ id: `b${String(i).padStart(7, '0')}-1111-4111-8111-111111111111`, title: `Full screen ${i + 1}` }));
const q = JSON.stringify;
const STOP_MS = 1000 * PATIENCE;
const WAIT_MS = 60000;
// SwiftShader stands in for the graphics card: without one no terminal has a WebGL context to give away.
const WEBGL = process.platform === 'linux' ? ['--use-gl=angle', '--use-angle=swiftshader-webgl', '--enable-unsafe-swiftshader'] : [];

function fill(run) {
  run.env.SMOKE_FULL = String(LINES);
  const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(run.harbor));
  const notes = path.join(dir, 'memory');
  fs.mkdirSync(notes, { recursive: true });
  fs.mkdirSync(path.join(run.home, '.claude', 'sessions'), { recursive: true });
  SESSIONS.forEach(({ id, title }, i) => fs.writeFileSync(path.join(dir, `${id}.jsonl`), makeTranscript({ sessionId: id, cwd: run.harbor, title, startMs: Date.now() - (i + 1) * 60000 })));
  for (let i = 0; i < NOTES; i++) fs.writeFileSync(path.join(notes, `note-${i}.md`), `# Note ${i}\n\nThe tide of day ${i}.\n`);
}

/** In the page, before anything opens: counts each question for the width of a character, and notes the stops. */
// SwiftShader draws with the processor, and what the page asks of it waits for that. So only the drawing is left out:
// the terminals with WebGL are empty on the pictures.
const WATCH = `(() => {
  if (window.smokeWork) return;
  for (const name of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) WebGL2RenderingContext.prototype[name] = () => {};
  const work = window.smokeWork = { measured: 0, stops: [] };
  const { get } = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get() {
    if (this.classList.contains('xterm-char-measure-element')) work.measured++;
    return get.call(this);
  } });
  new PerformanceObserver((list) => { for (const { duration } of list.getEntries()) work.stops.push(Math.round(duration)); }).observe({ type: 'longtask' });
})()`;

/** Every line of each terminal, by its session. A line that took several rows is one, and spaces
 * do not count: where it breaks, and the room behind that, depend on the size it was printed at. */
const TEXTS = `Object.fromEntries([...openSessions].map(([id, { terminal: { buffer: { active } } }]) => {
  const lines = [];
  for (let y = 0; y < active.length; y++) {
    const line = active.getLine(y), text = line.translateToString(true).replaceAll(' ', '');
    if (line.isWrapped) lines[lines.length - 1] += text; else lines.push(text);
  }
  return [id, lines.join('\\n').trimEnd()];
}))`;

async function runChecks(run, out, results) {
  const app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log'), extraArgs: WEBGL });
  let page = null;
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });
  const said = [];

  /** Does it, waits until nothing is left to do, and says what it cost. most: { measured, layouts }. */
  async function costs(what, most, act) {
    const layouts = async () => (await page.send('Performance.getMetrics')).metrics.find((m) => m.name === 'LayoutCount').value;
    await sleep(100);
    await page.value('void (smokeWork.measured = 0, smokeWork.stops = [])', WAIT_MS);
    const before = await layouts();
    await act();
    await sleep(400); // a page that stands still answers the next question only after that
    const { measured, stops } = await page.value('smokeWork', WAIT_MS);
    const found = { measured, layouts: await layouts() - before, stop: Math.max(0, ...stops) };
    said.push(`${what}: ${found.measured} characters measured, ${found.layouts} layouts, longest stop ${found.stop} ms`);
    for (const [name, limit] of Object.entries({ stop: STOP_MS, ...most })) {
      if (found[name] > limit) throw new Error(`${what}: ${name} ${found[name]}, more than ${limit} (${said.at(-1)})`);
    }
  }
  const shows = ({ id }) => page.waitFor('its terminal', `activeSessionId === '${id}' && openSessions.get('${id}').element.getClientRects().length > 0`, WAIT_MS);
  const go = async (session) => { await page.click(`${row(session)} .session-summary`, 'the row'); await shows(session); };
  const grid = () => page.key('G', { code: 'KeyG', keyCode: 71, modifiers: 10 });

  await check(`${COUNT} sessions with full screens open in one window`, async () => {
    [page] = await app.windows(1);
    await openOlder(page);
    await page.value(WATCH);
    await page.send('Performance.enable');
    for (const { id } of SESSIONS) await page.eval(`openSession(sessionMap.get('${id}')).then(() => 1)`, WAIT_MS);
    for (const { id, title } of SESSIONS) await page.waitFor(`the text of ${title}`, `openSessions.get('${id}').terminal.buffer.active.length > ${LINES} && !terminalWriteBuffers.has('${id}')`, WAIT_MS);
    await sleep(1000);
    // Else nothing here would ask for the fault it is about.
    if (WEBGL.length && !await page.value('webglPool.size')) throw new Error('no terminal draws with WebGL');
  });
  if (results.at(-1).outcome !== 'PASS') return;
  const before = await page.eval(TEXTS, WAIT_MS);

  await check('a switch to each of them stops the page only for a moment', async () => {
    // Twice, so that each gives its context away and gets it again: with the mouse, then with the key for the next one.
    const most = { measured: 1000, layouts: 60 };
    for (const session of SESSIONS) await costs(`a click on ${session.title}`, most, () => go(session));
    for (let i = 0; i < COUNT; i++) {
      const from = await page.value('activeSessionId', WAIT_MS);
      await costs(`the key for the next session, ${i + 1}`, most, async () => {
        await page.key(']', { code: 'BracketRight', keyCode: 221, modifiers: 10 });
        await page.waitFor('the next one', `activeSessionId !== '${from}' && openSessions.get(activeSessionId).element.getClientRects().length > 0`, WAIT_MS);
      });
    }
  });

  await check('the grid with all of them opens and closes in a moment', async () => {
    await costs('the grid opens', { measured: 1500, layouts: 80 }, async () => { await grid(); await page.waitFor('the cards', `document.querySelectorAll('.grid-card').length === ${COUNT}`, WAIT_MS); });
    await picture();
    // What is not in view is drawn once it is: without WebGL each row is in the page to be read.
    for (const { id, title } of SESSIONS) {
      await page.value(`gridCards.get('${id}').scrollIntoView({ block: 'center', behavior: 'instant' })`, WAIT_MS);
      await page.waitFor(`the card of ${title} to be drawn`, `(() => {
        const { terminal } = openSessions.get('${id}'), { active } = terminal.buffer;
        if (webglPool.has(openSessions.get('${id}'))) return true;
        const rows = [...terminal.element.querySelectorAll('.xterm-rows > div')].map((el) => el.textContent.replaceAll('\\u00a0', ' ').trimEnd());
        return rows.length === terminal.rows && rows.every((text, y) => text === (active.getLine(active.viewportY + y)?.translateToString(true) ?? ''));
      })()`);
    }
    await costs('the grid closes', { measured: 1000, layouts: 60 }, async () => { await grid(); await page.waitFor('no card', `!document.querySelector('.grid-card')`, WAIT_MS); });
  });

  await check(`The Notes page with ${NOTES} notes is not laid out one by one`, async () => {
    await costs('Notes', { layouts: 40 }, async () => {
      await page.click('.sidebar-tab[data-tab="memory"]', 'the tab Notes');
      await page.click('#note-kinds [data-kind="memory"]', 'the memory files alone');
      // Of a folder with so many the group is closed at first.
      await page.waitFor('the group', `!!document.querySelector('#memory-content .project-group.collapsed > .project-header')`, WAIT_MS);
      await page.value(`document.querySelectorAll('#memory-content .project-group.collapsed > .project-header').forEach((el) => el.click())`);
      await page.value('drawMemories()'); // as each reading of the files does
      await page.waitFor('the notes', `document.querySelectorAll('#memory-content .memory-item').length >= ${NOTES}`, WAIT_MS);
    });
    await page.click('.sidebar-tab[data-tab="sessions"]', 'the tab Sessions');
  });

  await check('a reload takes along the text of all of them, and none has changed', async () => {
    // The Windows console does not tell of each row that it goes on in the next one, and does
    // when it draws it again at another size: there a line may begin at another place.
    const plain = (text) => (process.platform === 'win32' ? text.replaceAll('\n', '') : text);
    const same = async (when) => {
      const now = await page.eval(TEXTS, WAIT_MS);
      for (const { id, title } of SESSIONS) {
        if (plain(now[id]) === plain(before[id])) continue;
        const [is, was] = [now[id], before[id]].map((text) => text.split('\n'));
        const at = was.findIndex((line, y) => line !== is[y]);
        throw new Error(`${title}, ${when}: ${is.length} lines, before ${was.length}. Line ${at + 1} is ${JSON.stringify(is[at])} and was ${JSON.stringify(was[at])}`);
      }
    };
    const reload = async () => {
      await page.eval('window.beforeReload = true');
      await page.send('Page.reload', {}, WAIT_MS);
      await page.waitFor('the new page', 'typeof openSessions !== "undefined" && !window.beforeReload', WAIT_MS);
    };
    const all = () => page.waitFor('all sessions', `openSessions.size === ${COUNT} && [...openSessions.values()].every((e) => !e.history && !terminalWriteBuffers.has(e.session.sessionId) && e.terminal.buffer.active.length > ${LINES})`, WAIT_MS);
    await same('after the switches');
    // One reads far up in the session on screen, where something is selected, and in one behind it.
    const [behind, shown] = SESSIONS;
    await go(shown);
    await sleep(500); // for some frames it goes to its end
    const PLACES = `[${q(shown.id)}, ${q(behind.id)}].map((id) => { const { terminal } = openSessions.get(id), { active } = terminal.buffer; return [active.baseY - active.viewportY, active.getLine(active.viewportY).translateToString(true), terminal.getSelection()]; })`;
    await page.value(`void (openSessions.get(${q(shown.id)}).terminal.scrollLines(-1200), openSessions.get(${q(behind.id)}).terminal.scrollLines(-700))`, WAIT_MS);
    await page.value(`(() => {
      const { terminal } = openSessions.get(${q(shown.id)}), { active } = terminal.buffer;
      let y = active.viewportY; // some rows are empty
      while (y < active.baseY && active.getLine(y).translateToString(true).trim().length < 43) y++;
      terminal.select(3, y, 40);
    })()`, WAIT_MS);
    await sleep(300);
    const places = await page.value(PLACES, WAIT_MS);
    if (places[0][0] < 1000 || places[1][0] < 500 || !places[0][2]) throw new Error(`the terminals were not scrolled: ${JSON.stringify(places)}`);
    // On a computer eight times slower the time ran out here, and most sessions lost what main had not kept.
    await page.send('Emulation.setCPUThrottlingRate', { rate: 8 });
    await reload();
    await page.send('Emulation.setCPUThrottlingRate', { rate: 1 }, WAIT_MS);
    await all();
    await sleep(1500); // the sizes, and what is done after them
    await same('after a reload of a slow page');
    const now = await page.value(PLACES, WAIT_MS);
    if (JSON.stringify(now) !== JSON.stringify(places)) throw new Error(`after a reload one reads at another place: ${JSON.stringify(now)}, before ${JSON.stringify(places)}`);
    if (await page.value('activeSessionId') !== shown.id) throw new Error('after a reload another session is on screen');
    // Again before the page has all of it: what it was given has to be there for the next one.
    await reload();
    await page.waitFor('some of the sessions', 'openSessions.size > 1', WAIT_MS);
    const had = await page.value('openSessions.size');
    await reload();
    await all();
    await sleep(500);
    await same(`after two reloads at once, the second with ${had} sessions open`);
  });
  fs.writeFileSync(path.join(out, 'full-screens.txt'), said.join('\n') + '\n');
}

module.exports = { projects: { harbor: 'harbor' }, fill, runChecks, totalMs: 300000 };
