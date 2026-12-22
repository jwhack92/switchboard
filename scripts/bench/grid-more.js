'use strict';

// --only window: what the grid costs beside the typing. Opening and leaving it,
// another size of the window, and a window that is hidden while its sessions
// print. Its parts are called by run.js, which has started the app and the
// sessions.

const { sleep } = require('../smoke/app');

const TIMES = 6;
const quoted = JSON.stringify;

/** In the page: how long the call itself takes, and until what it changed is drawn and nothing is left to do for a frame. */
const timed = (body) => `(async () => {
  const frame = () => new Promise(requestAnimationFrame);
  await frame();
  const from = performance.now();
  ${body};
  const called = performance.now() - from;
  await frame(); await frame(); await frame(); // it is fitted in the first, drawn in the second
  await new Promise((done) => setTimeout(done));
  return { called, drawn: performance.now() - from };
})()`;

const MAIN_WINDOW = `process.getBuiltinModule('module').createRequire(process.execPath)('electron').BrowserWindow.getAllWindows()[0]`;

async function measureWindow({ app, page, numbers, sessions, options, phase }) {
  const busy = async () => Object.fromEntries((await page.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
  await page.send('Performance.enable');

  phase('the grid opens and closes');
  for (let i = 0; i < TIMES; i++) {
    for (const [what, open] of [['opening the grid', true], ['leaving the grid', false]]) {
      const before = await busy();
      const { called, drawn } = await page.eval(timed('toggleGridView()'), 20000);
      if (await page.value('gridViewActive') !== open) throw new Error('the grid did not change');
      await sleep(900);
      const after = await busy();
      numbers.add(`${what}, the call`, 'ms', called);
      numbers.add(`${what}, until it is drawn`, 'ms', drawn);
      numbers.add(`${what}, layouts`, '', after.LayoutCount - before.LayoutCount);
    }
  }

  await page.value(`toggleGridView(); focusGridCard(${quoted(sessions[options.printing].id)})`);
  await sleep(1000);
  phase('the window gets another size');
  // As a drag of its edge: a size on every frame for half a second.
  const [width, height] = await app.main.value(`${MAIN_WINDOW}.getSize()`);
  await page.value(`(() => { window.benchResizes = 0; for (const { terminal } of openSessions.values()) terminal.onResize(() => benchResizes++); })()`);
  for (let i = 0; i < TIMES; i++) {
    const before = await busy();
    const resizes = await page.value('benchResizes');
    const to = i % 2 ? 0 : 160;
    await app.main.eval(`(async () => { for (let n = 1; n <= 30; n++) { ${MAIN_WINDOW}.setSize(${width} - Math.round(${to ? '' : `160 - `}n * 160 / 30), ${height}); await new Promise((done) => setTimeout(done, 16)); } })()`, 20000);
    await sleep(700);
    const after = await busy();
    numbers.add('a drag of the window edge, work of the page', 'ms', 1000 * (after.TaskDuration - before.TaskDuration));
    numbers.add('a drag of the window edge, terminals given a new size', '', await page.value('benchResizes') - resizes);
  }

  const watch = async (when) => {
    phase(when);
    await sleep(1500);
    const used = async () => ({ at: Date.now(), of: await app.processes() });
    let last = await used();
    for (let i = 0; i < 3; i++) {
      await sleep(2000);
      const next = await used();
      for (const [who, type] of [['the page', 'Tab'], ['all processes', null]]) {
        const sum = ({ of }) => of.filter((p) => !type || p.type === type).reduce((total, p) => total + p.cpuSeconds, 0);
        numbers.add(`processor use of ${who}, ${when}`, '%', 100 * 1000 * (sum(next) - sum(last)) / (next.at - last.at));
      }
      last = next;
    }
  };
  await watch('the grid in view');
  // Sessions that think: they work and print nothing.
  await page.value(`(() => { for (const id of ${quoted(sessions.map(({ id }) => id))}) window.api.sendInput(id, '\\x13'); })()`); // Ctrl+S (claude-printer.js)
  await sleep(1000);
  await watch('the grid in view, nothing printed');
  await page.value(`void (stateForId = () => ({ state: 'running' }), updateRunningIndicators())`); // or the next signal says otherwise
  if (await page.value("document.querySelectorAll('.grid-card-dot.busy').length") !== sessions.length) throw new Error('the cards do not show that they work');
  await watch('the grid in view, nothing printed, all at work');
  await page.value(`(() => { for (const id of ${quoted(sessions.map(({ id }) => id))}) window.api.sendInput(id, '\\x11'); })()`);
  await page.send('Emulation.setFocusEmulationEnabled', { enabled: false }); // with it a page is never hidden
  await app.main.value(`void ${MAIN_WINDOW}.hide()`);
  await page.waitFor('the page to know that it is hidden', 'document.hidden');
  await watch('the grid in a hidden window');
  await app.main.value(`void ${MAIN_WINDOW}.show()`);
}

module.exports = { measureWindow };
