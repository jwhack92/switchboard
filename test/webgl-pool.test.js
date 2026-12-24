'use strict';
// Which terminals hold a WebGL context (public/webgl-pool.js). Chromium keeps
// 16 per renderer process and drops the oldest beyond that; the pool stays
// below it. xterm, the addon and the browser are fakes; what is checked is
// who holds a context, and that a released one is given back at once.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { createWebglPool, MAX_CONTEXTS, KEEP_LIVE, MAX_LOSSES, RETRY_MS } = require('../public/webgl-pool');

function bootPool(options = {}) {
  const log = [];
  const warnings = [];
  const state = { time: 1000, created: 0, failCreate: false, observer: null };

  class FakeObserver {
    constructor(callback) { this.callback = callback; this.targets = new Set(); state.observer = this; }
    observe(target) { this.targets.add(target); }
    unobserve(target) { this.targets.delete(target); }
  }

  function createAddon() {
    let onLoss = null;
    let term = null;
    let canvases = [];
    state.created++;
    return {
      onContextLoss(cb) { onLoss = cb; },
      lose() { onLoss(); },
      activate(terminal) {
        if (state.failCreate) throw new Error('WebGL2 not supported null');
        term = terminal;
        const gl = {
          getExtension: name => (name === 'WEBGL_lose_context'
            ? { loseContext: () => log.push(`lose ${terminal.name}`) } : null),
        };
        // The addon adds its link layer (a 2d canvas) and the WebGL one.
        canvases = [{ getContext: () => null }, { getContext: kind => (kind === 'webgl2' ? gl : null) }];
        terminal.canvases.push(...canvases);
        log.push(`attach ${terminal.name}`);
      },
      dispose() {
        if (!term) return;
        term.canvases = term.canvases.filter(c => !canvases.includes(c));
        log.push(`dispose ${term.name}`);
        term = null;
      },
    };
  }

  const pool = createWebglPool({
    createAddon, Observer: FakeObserver, now: () => state.time,
    onScreen: element => element.onScreen, warn: (...args) => warnings.push(args), ...options,
  });

  function open(name) {
    const terminal = {
      name, canvases: [], addon: null,
      element: { querySelectorAll: () => terminal.canvases.slice() },
      loadAddon(addon) { addon.activate(terminal); terminal.addon = addon; },
    };
    const entry = { terminal, element: { name, onScreen: false } };
    pool.add(entry);
    return entry;
  }

  /** What the browser reports after a layout: [entry, on screen] pairs in one batch. */
  function layout(...changes) {
    for (const [entry, on] of changes) entry.element.onScreen = on;
    state.observer.callback(changes.map(([entry, on]) => ({ target: entry.element, isIntersecting: on })));
  }

  /** Single view: `entry` replaces `previous`; the observer reports a frame later. */
  function switchTo(entry, previous) {
    if (previous) previous.element.onScreen = false;
    entry.element.onScreen = true;
    pool.reveal(entry);
    layout(...(previous ? [[previous, false]] : []), [entry, true]);
  }

  return { pool, open, layout, switchTo, log, warnings, state };
}

const holders = (pool, entries) => entries.filter(e => pool.has(e)).map(e => e.terminal.name);

test('a terminal gets its context when it is shown, not when it is created', () => {
  const { pool, open, switchTo, state } = bootPool();
  const entries = Array.from({ length: 24 }, (_, i) => open('t' + i));
  assert.equal(state.created, 0, '24 sessions launched, no context used');
  switchTo(entries[3]);
  assert.deepEqual(holders(pool, entries), ['t3']);
});

test('single view: the last few terminals stay warm, the one seen longest ago is released', () => {
  const { pool, open, switchTo, log, state } = bootPool({ keepLive: 3 });
  const entries = ['a', 'b', 'c', 'd'].map(open);
  const [a, b, c, d] = entries;
  switchTo(a); switchTo(b, a); switchTo(c, b);
  assert.deepEqual(holders(pool, entries), ['a', 'b', 'c']);
  switchTo(a, c);
  assert.equal(state.created, 3, 'a was still warm: going back to it costs nothing');
  log.length = 0;
  switchTo(d, a);
  assert.deepEqual(holders(pool, entries), ['a', 'c', 'd'], 'b was seen longest ago');
  assert.ok(log.indexOf('dispose b') !== -1 && log.indexOf('dispose b') < log.indexOf('lose b'),
    'the addon goes first, or it would take the release for a loss');
});

test('a released terminal is given a new context when it is shown again', () => {
  const { pool, open, switchTo } = bootPool({ keepLive: 1 });
  const a = open('a'); const b = open('b');
  switchTo(a); switchTo(b, a);
  assert.deepEqual(holders(pool, [a, b]), ['b']);
  switchTo(a, b);
  assert.deepEqual(holders(pool, [a, b]), ['a']);
});

test('grid: cards on screen come first and may pass the warm number, never the limit', () => {
  const { pool, open, layout, log } = bootPool({ keepLive: 2, maxContexts: 4 });
  const cards = Array.from({ length: 6 }, (_, i) => open('c' + i));
  layout([cards[0], true], [cards[1], true], [cards[2], true]);
  assert.equal(pool.size, 3, 'three visible, all drawn with WebGL');

  // Scrolled: the first two leave, three others come in.
  layout([cards[0], false], [cards[1], false], [cards[3], true], [cards[4], true], [cards[5], true]);
  assert.deepEqual(holders(pool, cards), ['c2', 'c3', 'c4', 'c5'], 'the visible ones hold them all');

  // The limit holds at every moment, not only at the end.
  let held = 0;
  for (const line of log) {
    if (line.startsWith('attach')) held++;
    if (line.startsWith('dispose')) held--;
    assert.ok(held <= 4, `${held} contexts at once`);
  }

  // More on screen than the limit: the rest wait, and get one when a card leaves.
  layout([cards[0], true]);
  assert.equal(pool.has(cards[0]), false);
  layout([cards[2], false]);
  assert.equal(pool.has(cards[0]), true);
  assert.equal(pool.has(cards[2]), false);
});

test('reveal does nothing for a card that is not on screen', () => {
  const { pool, open } = bootPool();
  const card = open('far down');
  pool.reveal(card);
  assert.equal(pool.has(card), false);
});

test('several that are shown at once are all looked at before the first gets its context', () => {
  const looks = [];
  const boot = bootPool({ onScreen: (element) => { looks.push(boot.log.length); return element.onScreen; } });
  const { pool, open } = boot;
  const cards = ['a', 'b', 'c'].map(open);
  for (const card of cards.slice(0, 2)) card.element.onScreen = true;
  pool.reveal(...cards);
  assert.deepEqual(looks, [0, 0, 0], 'a look after a context would lay out the page again');
  assert.deepEqual(cards.map(pool.has), [true, true, false]);
});

test('reveal asks the observer for a fresh report, which can correct it', () => {
  // The synchronous check does not see clipping by the grid's scroll area.
  const { pool, open, layout, state } = bootPool({ keepLive: 0 });
  const card = open('clipped');
  const calls = [];
  state.observer.unobserve = target => calls.push(['unobserve', target.name]);
  state.observer.observe = target => calls.push(['observe', target.name]);
  card.element.onScreen = true;
  pool.reveal(card);
  assert.deepEqual(calls, [['unobserve', 'clipped'], ['observe', 'clipped']]);
  assert.equal(pool.has(card), true);
  layout([card, false]);
  assert.equal(pool.has(card), false);
});

test('a visible terminal that loses its context gets a new one at once', () => {
  const { pool, open, switchTo, state } = bootPool();
  const a = open('a');
  switchTo(a);
  a.terminal.addon.lose();
  assert.equal(pool.has(a), true);
  assert.equal(state.created, 2);
});

test('a hidden one gets it back when it is next shown', () => {
  const { pool, open, switchTo, state } = bootPool();
  const a = open('a'); const b = open('b');
  switchTo(a); switchTo(b, a);
  a.terminal.addon.lose();
  assert.equal(pool.has(a), false);
  assert.equal(state.created, 2, 'nothing is created for a terminal nobody sees');
  switchTo(a, b);
  assert.equal(pool.has(a), true);
});

test('a context that keeps getting lost is not asked for again until later', () => {
  const { pool, open, switchTo, state } = bootPool();
  const a = open('a');
  switchTo(a);
  for (let i = 0; i < MAX_LOSSES; i++) a.terminal.addon.lose();
  assert.equal(pool.has(a), false, 'the DOM renderer takes over');
  switchTo(a);
  assert.equal(pool.has(a), false);
  state.time += RETRY_MS;
  switchTo(a);
  assert.equal(pool.has(a), true, 'and it is tried again later');
});

test('a machine without WebGL: one attempt and one warning, not one per terminal', () => {
  const { pool, open, switchTo, state, warnings } = bootPool();
  state.failCreate = true;
  const a = open('a'); const b = open('b');
  switchTo(a); switchTo(b, a);
  assert.equal(state.created, 1);
  assert.equal(warnings.length, 1);
  assert.equal(pool.size, 0);
  state.failCreate = false;
  state.time += RETRY_MS;
  switchTo(a, b);
  assert.equal(pool.has(a), true);
});

test('it says once that WebGL can be used, with the first context, and never on a machine without', () => {
  let told = 0;
  const { state, pool, open, switchTo } = bootPool({ onWorking: () => { told++; } });
  const [a, b, c] = ['a', 'b', 'c'].map(open);
  state.failCreate = true;
  switchTo(a);
  assert.equal(told, 0);
  state.failCreate = false;
  state.time += RETRY_MS;
  switchTo(b, a);
  assert.deepEqual([told, pool.has(b)], [1, true]);
  switchTo(c, b);
  assert.deepEqual([told, pool.has(c)], [1, true]);
});

test('closing a terminal gives its context back and stops watching it', () => {
  const { pool, open, switchTo, log, state } = bootPool();
  const a = open('a');
  switchTo(a);
  pool.remove(a);
  assert.deepEqual(log.slice(-2), ['dispose a', 'lose a']);
  assert.equal(pool.size, 0);
  assert.equal(state.observer.targets.size, 0);
  pool.reveal(a);
  pool.remove(a);
  assert.equal(pool.size, 0, 'a fit still queued when it closed brings nothing back');
});

test('a card waiting for a context gets the one a closed terminal gave back', () => {
  const { pool, open, layout } = bootPool({ maxContexts: 1 });
  const a = open('a'); const b = open('b');
  layout([a, true]);
  layout([b, true]);
  assert.equal(pool.has(b), false);
  pool.remove(a);
  assert.equal(pool.has(b), true);
});

test('the limits leave room below the 16 contexts Chromium allows', () => {
  assert.ok(KEEP_LIVE < MAX_CONTEXTS && MAX_CONTEXTS < 16);
});

test('nothing else creates a WebGL addon, and the pool loads before its user', () => {
  const dir = path.join(__dirname, '..', 'public');
  const makers = fs.readdirSync(dir)
    .filter(f => f.endsWith('.js') && !f.includes('codemirror'))
    .filter(f => /new WebglAddon\./.test(fs.readFileSync(path.join(dir, f), 'utf8')));
  assert.deepEqual(makers, ['terminal-manager.js']);
  const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  const pool = html.indexOf('<script defer src="webgl-pool.js">');
  assert.ok(pool !== -1 && pool < html.indexOf('<script defer src="terminal-manager.js">'));
});
