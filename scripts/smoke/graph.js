#!/usr/bin/env node
'use strict';

// The graph of the notes in the REAL app, with many invented notes: how long
// until the picture is settled, how long the window did not answer, and that
// it is sharp, fits, and rests when nobody looks.
//
//   npm run bundle:codemirror && node scripts/smoke/graph.js [--out <dir>] [--notes 3000] [--links 10000] [--scale 1.5]
//   on Linux without a screen: xvfb-run -a -s "-screen 0 2560x1440x24" node ...
//
// Beside run.js, as notes.js is; run.js itself asks only whether the graph opens and closes.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { App, waitFor, sleep } = require('./app');
const { setUp, chooseFolders } = require('./notes-setup');

const option = (name, otherwise) => { const at = process.argv.indexOf(`--${name}`); return at > 0 && process.argv[at + 1] ? process.argv[at + 1] : otherwise; };
const NOTES = Number(option('notes', 3000));
const LINKS = Number(option('links', 10000));
const SCALE = Number(option('scale', 1)); // of the screen, as set in Windows

/** Notes in ten folders that link mostly within their topic, always the same ones. Answers the number of links. */
function fill(run) {
  let seed = 7;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const folders = ['tides', 'boats', 'crew', 'weather', 'harbor', 'repairs', 'routes', 'cargo', 'log', 'letters'];
  const words = ['Rope', 'North wind', 'Lantern', 'Old pier', 'Anchor chain', 'Morning watch', 'Salt', 'Compass', 'Red sail', 'Low water'];
  const links = Array.from({ length: NOTES }, () => new Set());
  const topic = 60;
  let count = 0;
  while (count < LINKS) {
    const from = Math.floor(random() * NOTES);
    const start = from - from % topic;
    // The first notes of a topic get most of the links, as overviews do.
    const to = random() < 0.9 ? start + Math.floor(random() ** 3 * topic) : Math.floor(random() ** 2 * NOTES);
    if (to === from || to >= NOTES || links[from].has(to)) continue;
    links[from].add(to);
    count++;
  }
  for (const dir of folders) fs.mkdirSync(path.join(run.kb, dir));
  links.forEach((to, i) => {
    const missing = i % 100 === 0 ? `\n[[not written ${i}]]\n` : '';
    fs.writeFileSync(path.join(run.kb, folders[Math.floor(i / topic) % 10], `n${i}.md`),
      `# ${words[i % 10]} ${i}\n\n${[...to].map((j) => `[[n${j}]]`).join(' ')}\n${missing}`);
  });
  fs.writeFileSync(path.join(run.kb, 'alone.md'), '# Alone\n\nNo links here.\n');
  chooseFolders(run, [run.kb]);
}

async function runChecks(run, out) {
  let failed = 0;
  const app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'graph-app.log'), extraArgs: [`--force-device-scale-factor=${SCALE}`] });
  const [page] = await app.windows(1);
  async function check(name, body) {
    const errors = [];
    try { await body(); } catch (err) { errors.push(err.message); }
    errors.push(...app.takeErrors());
    if (errors.length) failed++;
    console.log(`${errors.length ? 'FAIL' : 'PASS'} ${name}${errors.length ? `: ${errors.join(' | ').replace(/\s*\n\s*/g, ' ')}` : ''}`);
  }
  const shoot = (name) => page.screenshot(path.join(out, `graph-${name}.png`));
  // 0: the scale stays the real one. An emulated one would not reach the canvas.
  const size = (width, height) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 0, mobile: false });
  const settled = (ms = 40000) => page.waitFor('a settled picture', 'document.querySelector(".note-graph")?.dataset.state === "settled"', ms);
  const button = (text) => page.eval(`[...document.querySelectorAll('.note-graph button')].find((b) => b.textContent === ${JSON.stringify(text)}).click()`);
  const mouse = (type, x, y, more = {}) => page.send('Input.dispatchMouseEvent', { type, x, y, ...more });
  /** Records in the page: tasks over 50 ms, and the longest time between two frames. */
  const watch = () => page.eval(`(() => {
    const seen = window.seen = { from: performance.now(), tasks: [], frame: 0, settled: 0 };
    new PerformanceObserver((list) => seen.tasks.push(...list.getEntries().map((e) => Math.round(e.duration)))).observe({ entryTypes: ['longtask'] });
    let last = performance.now();
    (function next() {
      const now = performance.now();
      seen.frame = Math.max(seen.frame, now - last);
      last = now;
      if (!seen.settled && document.querySelector('.note-graph')?.dataset.state === 'settled') seen.settled = now - seen.from;
      if (seen === window.seen) requestAnimationFrame(next);
    })();
  })()`);
  const report = async (what) => {
    const seen = await page.eval('({ ...window.seen, tasks: window.seen.tasks.join(" ") })');
    console.log(`TIME ${what}: ${seen.settled ? `settled after ${Math.round(seen.settled)} ms, ` : ''}longest frame ${Math.round(seen.frame)} ms, tasks over 50 ms: ${seen.tasks || 'none'}`);
    return seen;
  };

  await size(1280, 800);
  await page.waitFor('the page', 'document.readyState === "complete" && window._getMyWindowId() != null');
  await page.click('.sidebar-tab[data-tab="memory"]');
  await page.waitFor('everything to be read', 'shownNotes && shownNotes !== "failed" && !shownNotes.reading', 60000);
  await sleep(1000);

  await check(`${NOTES} notes and ${LINKS} links settle`, async () => {
    console.log(`TIME main's answer: ${await page.eval('(async () => { const t = performance.now(); await window.api.getNotesGraph(); return Math.round(performance.now() - t); })()')} ms`);
    await watch();
    await page.eval('document.getElementById("note-graph-btn").click()');
    await settled();
    await sleep(300);
    const seen = await report('the graph of everything');
    if (seen.frame > 250) throw new Error('the window stalled');
    const words = await page.eval('document.querySelector(".note-graph-count").textContent');
    console.log(`     ${words}`);
    await shoot('1280-everything');
  });
  await check('the pointer, the wheel and dragging answer', async () => {
    await watch();
    const box = await page.eval('(({ left, top, width, height }) => ({ left, top, width, height }))(document.querySelector(".note-graph-canvas").getBoundingClientRect())');
    const [x, y] = [box.left + box.width / 2, box.top + box.height / 2];
    for (let i = 0; i < 40; i++) await mouse('mouseMoved', x + i * 3 - 60, y);
    await shoot('hover');
    for (let i = 0; i < 12; i++) await mouse('mouseWheel', x, y, { deltaX: 0, deltaY: -120 });
    await sleep(200);
    await shoot('zoomed');
    await mouse('mousePressed', x, y, { button: 'left', clickCount: 1 });
    for (let i = 0; i < 40; i++) await mouse('mouseMoved', x + i * 4, y + i, { button: 'left', buttons: 1 });
    await mouse('mouseReleased', x + 160, y + 40, { button: 'left', clickCount: 1 });
    await sleep(200);
    const { frame } = await report('hover, zoom and drag');
    if (frame > 100) throw new Error(`a frame took ${Math.round(frame)} ms`); // 50 is the aim; another program can take one
    if (!await page.eval('!!noteGraph')) throw new Error('a drag was taken for a click');
    await button('Fit');
    await sleep(300);
  });
  await check('nothing runs once it is settled', async () => {
    const drawn = await page.eval(`(async () => {
      let count = 0;
      const { prototype } = CanvasRenderingContext2D;
      const old = prototype.fillRect;
      prototype.fillRect = function (...args) { count++; return old.apply(this, args); };
      await new Promise((r) => setTimeout(r, 1000));
      prototype.fillRect = old;
      return count;
    })()`);
    if (drawn) throw new Error(`drawn ${drawn} times`);
  });
  await check('the canvas has exactly the pixels of the screen', async () => {
    for (const width of [1280, 1111]) {
      await size(width, 800);
      await sleep(300);
      const is = await page.eval('(() => { const c = document.querySelector(".note-graph-canvas"); const b = c.getBoundingClientRect(); return { at: devicePixelRatio, w: c.width - b.width * devicePixelRatio, h: c.height - b.height * devicePixelRatio }; })()');
      if (Math.abs(is.at - SCALE) > 0.001 || Math.abs(is.w) >= 1 || Math.abs(is.h) >= 1) throw new Error(JSON.stringify(is));
    }
    await size(1280, 800);
    await sleep(300);
  });
  await check('the filter dims and the list has the same', async () => {
    await page.eval('(() => { const f = document.querySelector(".note-graph-filter"); f.value = "lantern boats"; f.dispatchEvent(new Event("input")); })()');
    await sleep(200);
    await shoot('filter');
    await watch();
    await button('List');
    await page.eval('document.querySelector(".note-graph-toggle").click()');
    await sleep(100);
    await shoot('list');
    await page.eval('(() => { const f = document.querySelector(".note-graph-filter"); f.value = ""; f.dispatchEvent(new Event("input")); })()');
    await sleep(200);
    await report('the list of everything');
    await button('List');
  });
  await check('one note with its neighbors, at every width', async () => {
    await page.eval('(async () => { const f = shownNotes.folders[0].files.find((f) => f.rel.endsWith("n60.md")); closeNoteGraph(); await openNote({ kind: "kb", path: f.path, title: f.title }); openNoteGraph(); })()');
    await settled();
    for (const width of [800, 1280, 2560]) {
      await size(width, width === 2560 ? 1440 : 800);
      await sleep(400);
      await shoot(`${width}-note`);
    }
    await button('Everything');
    await settled();
    await shoot('2560-everything');
    await size(800, 800);
    await sleep(300);
    await shoot('800-everything');
    await button('This note');
    await page.eval('(() => { const s = document.querySelector(".note-graph-steps"); s.value = "2"; s.dispatchEvent(new Event("change")); })()');
    await size(1280, 800);
    await settled();
    await sleep(300);
    await shoot('1280-note-2-steps');
  });
  await check('a light theme, and a note without links', async () => {
    // No such theme ships; the colors are worked out from whatever the theme is.
    await page.eval(`(async () => {
      closeNoteGraph();
      TERMINAL_THEMES.light = { ...TERMINAL_THEMES.solarizedDark, background: '#fdf6e3', foreground: '#586e75', brightWhite: '#073642' };
      currentThemeName = 'light';
      noteGraphSteps = 1;
      openNoteGraph();
    })()`);
    await settled();
    await sleep(200);
    await shoot('light-note');
    await button('Everything');
    await settled();
    await sleep(200);
    await shoot('light-everything');
    await page.eval('(async () => { currentThemeName = "switchboardNeutral"; closeNoteGraph(); const f = shownNotes.folders[0].files.find((f) => f.rel === "alone.md"); await openNote({ kind: "kb", path: f.path, title: f.title }); openNoteGraph(); })()');
    await settled();
    await sleep(200);
    await shoot('alone');
  });
  return failed;
}

async function main() {
  const out = path.resolve(option('out', path.join(os.tmpdir(), 'smoke-output')));
  fs.mkdirSync(out, { recursive: true });
  const run = setUp();
  try {
    fill(run);
    const failed = await runChecks(run, out);
    console.log(`${failed ? `${failed} failed` : 'All checks passed'}. Screenshots: ${out}`);
    return failed ? 1 : 0;
  } finally {
    if (run.app) await run.app.kill().catch((err) => console.log(`NOTE ${err.message}`));
    await waitFor('the temporary folder to be removable', () => { fs.rmSync(run.root, { recursive: true, force: true }); return true; })
      .catch((err) => console.log(`NOTE ${err.message}: ${run.root}`));
  }
}

main().then((code) => process.exit(code), (err) => {
  console.log(`FAIL the check of the graph could not run to its end: ${err.message}`);
  process.exit(2);
});
