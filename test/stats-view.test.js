'use strict';
// The Activity half of the Stats view (public/stats-view.js), run whole in a vm
// context against a small fake page, with a clock that stands still. The days
// depend on the time zone, so each zone gets a process of its own
// (test-support/thread-host.js), which runs this same file with a scenario.

const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SOURCE = path.join(__dirname, '..', 'public', 'stats-view.js');

// ── a page ──────────────────────────────────────────────────────────────────

class El {
  constructor(tag) { Object.assign(this, { tag, children: [], own: '', attrs: {}, style: {}, dataset: {}, className: '', title: '' }); }
  get classList() {
    const all = () => this.className.split(/\s+/).filter(Boolean);
    return {
      contains: (c) => all().includes(c),
      add: (c) => { this.className = [...new Set([...all(), c])].join(' '); },
      remove: (c) => { this.className = all().filter(x => x !== c).join(' '); },
    };
  }
  appendChild(child) { return this.insertBefore(child, null); }
  insertBefore(child, ref) {
    if (child.parent) child.remove();
    child.parent = this;
    const at = this.children.indexOf(ref);
    this.children.splice(at < 0 ? this.children.length : at, 0, child);
    return child;
  }
  append(...nodes) { for (const node of nodes) this.appendChild(node); }
  replaceChildren() { this.children = []; this.own = ''; }
  get firstChild() { return this.children[0] || null; }
  get parentNode() { return this.parent || null; }
  remove() { this.parent.children = this.parent.children.filter(c => c !== this); this.parent = null; }
  set textContent(v) { this.children = []; this.own = String(v); }
  get textContent() { return this.own + this.children.map(c => c.textContent).join(''); }
  set innerHTML(v) { this.children = []; this.html = String(v); this.own = String(v).replace(/<[^>]*>/g, ''); }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  all(cls) { return this.children.flatMap(c => [...(c.classList.contains(cls) ? [c] : []), ...c.all(cls)]); }
  querySelector(sel) { return this.all(sel.slice(1))[0] || null; }
}

function boot({ now, refreshStats, getUsage = async () => (await refreshStats()).usage, getStats = async () => null }) {
  const body = new El('div');
  const RealDate = Date;
  class FixedDate extends RealDate {
    constructor(...a) { if (a.length) super(...a); else super(now); }
    static now() { return RealDate.parse(now); }
  }
  const context = vm.createContext({
    Date: FixedDate, setTimeout,
    document: { createElement: (tag) => new El(tag), getElementById: () => null, querySelectorAll: () => [] },
    statsViewerBody: body,
    escapeHtml: String,
    window: { api: { refreshStats, getUsage, getStats } },
  });
  vm.runInContext(fs.readFileSync(SOURCE, 'utf8'), context);
  const cards = () => Object.fromEntries(body.all('stat-card').map((c) => {
    const [, value, label] = /value">(.*?)<.*label">(.*?)</.exec(c.html);
    return [label, value];
  }));
  return { body, cards, load: async () => { await vm.runInContext('loadStats()', context); await new Promise(setImmediate); }, run: (js) => vm.runInContext(js, context) };
}

const stats = (days, more) => ({
  dailyActivity: days.map(([date, messageCount]) => ({ date, messageCount, sessionCount: 2, toolCallCount: 1 })),
  dailyModelTokens: days.map(([date, n]) => ({ date, tokensByModel: { 'claude-opus-5-5': n * 1000 } })),
  ...more,
});

// ── what runs in a zone ─────────────────────────────────────────────────────

const SCENARIOS = {
  // 22 December 2026, 09:00 local, whatever the zone.
  async days({ now }) {
    const app = boot({ now, refreshStats: async () => ({ usage: {}, stats: stats([['2026-12-19', 5], ['2026-12-20', 7], ['2026-12-21', 9]], { lastComputedDate: '2026-12-21' }) }) });
    await app.load();
    const cells = app.body.all('heatmap-cell').map(c => c.title);
    return { bars: app.body.all('daily-chart-col').slice(-4).map(c => c.title.split('\n').slice(0, 3).join(' / ')), labels: app.body.all('daily-chart-label').slice(-2).map(l => l.textContent), cells: cells.slice(-4), cards: app.cards() };
  },
  // A year of days in a zone whose clocks change at midnight: none missing, none twice.
  async everyDay({ now }) {
    const app = boot({ now, refreshStats: async () => ({ usage: {}, stats: stats([]) }) });
    await app.load();
    const cells = app.body.all('heatmap-cell').map(c => c.title);
    return { cells: cells.length, distinct: new Set(cells).size, last: cells[cells.length - 1] };
  },
};

if (process.env.STATS_VIEW_SCENARIO) {
  SCENARIOS[process.env.STATS_VIEW_SCENARIO](JSON.parse(process.env.STATS_VIEW_ARG))
    .then(out => process.stdout.write(JSON.stringify(out)), err => { process.stderr.write(err.stack); process.exit(1); });
} else {
  const test = require('node:test');
  const { createThreadHost } = require('../test-support/thread-host');

  const hosts = new Map();
  const inZone = async (tz, scenario, arg) => {
    if (!hosts.has(tz)) hosts.set(tz, createThreadHost({ env: { ...process.env, TZ: tz } }));
    const r = await hosts.get(tz).run({ file: __filename, env: { ...process.env, STATS_VIEW_SCENARIO: scenario, STATS_VIEW_ARG: JSON.stringify(arg) } });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };

  for (const [tz, now] of [['America/Los_Angeles', '2026-12-22T17:00:00Z'], ['UTC', '2026-12-22T09:00:00Z'], ['Asia/Tokyo', '2026-12-22T00:00:00Z']]) {
    test(`the days of the charts are the local ones, each under its own name: ${tz}`, async () => {
      const got = await inZone(tz, 'days', { now });
      assert.deepEqual(got.bars, ['Dec 19 / 5.0K tokens / 5 messages', 'Dec 20 / 7.0K tokens / 7 messages', 'Dec 21 / 9.0K tokens / 9 messages', 'Dec 22 / Not counted yet']);
      assert.deepEqual(got.labels, ['21', '22']);
      assert.deepEqual(got.cells, ['Dec 19, 2026: 5 messages', 'Dec 20, 2026: 7 messages', 'Dec 21, 2026: 9 messages', 'Dec 22, 2026: Not counted yet']);
      assert.equal(got.cards['Current streak'], '3d');
    });
  }

  test('no day is missing or twice where the clocks change at midnight', async () => {
    const got = await inZone('America/Santiago', 'everyDay', { now: '2026-12-22T12:00:00Z' });
    assert.equal(got.distinct, got.cells);
    assert.equal(got.cells, 52 * 7 + 3, '52 weeks and this one up to Tuesday');
    assert.equal(got.last, 'Dec 22, 2026: No activity');
  });

  // ── in the zone the suite runs in ─────────────────────────────────────────

  const NOON = new Date(2026, 11, 22, 12).toISOString();
  const cardsOf = async (value) => {
    const app = boot({ now: NOON, refreshStats: async () => ({ usage: {}, stats: value }) });
    await app.load();
    return app.cards();
  };

  test('the current streak is one that still goes on', async () => {
    const run = (from, n) => Array.from({ length: n }, (_, i) => [new Date(Date.UTC(2026, 0, from + i)).toISOString().slice(0, 10), 1]);
    const streaks = async (days, more) => { const c = await cardsOf(stats(days, more)); return [c['Current streak'], c['Longest streak']]; };
    const upTo = (lastComputedDate) => ({ lastComputedDate });
    assert.deepEqual(await streaks(run(10, 40), upTo('2026-12-21')), ['0d', '40d'], 'a streak that ended in February');
    assert.deepEqual(await streaks([['2026-12-18', 1], ['2026-12-19', 1]], upTo('2026-12-21')), ['0d', '2d']);
    assert.deepEqual(await streaks([['2026-12-19', 1], ['2026-12-20', 1]], upTo('2026-12-20')), ['2d', '2d'], 'yesterday is not counted yet');
    assert.deepEqual(await streaks(run(10, 40), upTo('2026-02-18')), ['\u2013', '40d'], 'nothing is known about the days since');
    assert.deepEqual(await streaks([]), ['0d', '0d']);
    // 2024 and 2025: longer ago than the 365 days the heatmap shows, and longer than them.
    const long = Array.from({ length: 500 }, (_, i) => [new Date(Date.UTC(2024, 0, 1 + i)).toISOString().slice(0, 10), 1]);
    assert.deepEqual(await streaks([...long, ['2026-12-21', 1]], upTo('2026-12-21')), ['1d', '500d']);
  });

  test('a model under its alias and under its dated name is one card', async () => {
    const got = await cardsOf(stats([], { modelUsage: { 'claude-haiku-4-5': { inputTokens: 400, outputTokens: 100 }, 'claude-haiku-4-5-20251001': { inputTokens: 1000, outputTokens: 1000 } } }));
    assert.equal(got['haiku-4-5 tokens'], '2.5K');
  });

  test('a screen reader gets the numbers of the charts', async () => {
    const app = boot({ now: NOON, refreshStats: async () => ({ usage: {}, stats: stats([['2026-12-21', 9]]) }) });
    await app.load();
    const read = (cls) => app.body.all(cls).filter(c => c.attrs.role === 'img').map(c => c.attrs['aria-label']);
    assert.equal(read('daily-chart-col')[28], 'Dec 21, 9.0K tokens, 9 messages, 1 tool calls');
    assert.deepEqual(read('heatmap-cell'), ['Dec 21, 2026: 9 messages'], 'not 370 days without activity');
    for (const cls of ['daily-chart', 'heatmap-grid']) assert.equal(app.body.all(cls)[0].attrs.role, 'group');
  });

  // ── the limits ────────────────────────────────────────────────────────────

  const limits = { session: 12, limits: [{ label: 'Current session', percent: 12, reset: '3pm (UTC)' }, { label: 'Week (all models)', percent: 85 }] };
  const usageOf = (app) => ({ text: app.body.all('usage-container').map(c => c.textContent).join('|'), pcts: app.body.all('usage-card-pct').map(c => c.textContent) });
  const refreshed = async (app) => { await app.body.all('usage-refresh-btn')[0].onclick(); return usageOf(app); };

  test('limits: the values, and when they were read', async () => {
    const app = boot({ now: NOON, refreshStats: async () => ({ usage: limits, stats: null }), getUsage: async () => ({ ...limits, ageMs: 90 * 1000 }) });
    await app.load();
    assert.deepEqual(usageOf(app), { text: 'Usage limits \u00b7 as of 11:58Current session12%Resets 3pm (UTC)Week (all models)85%', pcts: ['12%', '85%'] });
    assert.match((await refreshed(app)).text, /^Usage limits \u00b7 as of 11:58/);
    assert.equal(app.body.all('usage-container').length, 1);
  });

  test('limits: a missing or failed answer is said, and no older value stays', async () => {
    for (const [answer, words] of [
      [async () => ({}), /named no limits/],
      [async () => null, /named no limits/],
      [async () => ({ _verdict: 'ok', billing: {} }), /named no limits/],
      [async () => { throw new Error('gone'); }, /The limits could not be read/],
      [async () => ({ ...limits, _error: true }), /The limits could not be read/],
      [async () => ({ ...limits, _rateLimited: true, retryAfterSeconds: 90 }), /asked for too often\. Try again in about 2 minutes/],
    ]) {
      const app = boot({ now: NOON, refreshStats: async () => ({ usage: limits, stats: null }), getUsage: answer });
      await app.load();
      const got = await refreshed(app);
      assert.match(got.text, words);
      assert.deepEqual(got.pcts, []);
      assert.equal(app.body.all('usage-refresh-btn').length, 1, 'and it can be tried again');
    }
    // The same for the whole page, which had shown the values of the last visit.
    let works = true;
    const app = boot({ now: NOON, refreshStats: async () => { if (!works) throw new Error('gone'); return { usage: limits, stats: null }; } });
    await app.load();
    works = false;
    await app.load();
    assert.deepEqual(usageOf(app).pcts, []);
    assert.match(usageOf(app).text, /The limits could not be read/);
  });

  test('limits: a value that is no percentage is unknown, not 0 and not NaN', async () => {
    const odd = [NaN, -5, 'many', Infinity, 0, 130].map((percent, i) => ({ label: 'L' + i, percent }));
    const app = boot({ now: NOON, refreshStats: async () => ({ usage: { limits: odd }, stats: null }) });
    await app.load();
    assert.deepEqual(usageOf(app).pcts, ['unknown', 'unknown', 'unknown', 'unknown', '0%', '130%']);
    assert.equal(app.body.all('usage-track').length, 2);
  });

  test('the limits stand over the charts, and their place is kept until they are there', async () => {
    let answer;
    const app = boot({ now: NOON, refreshStats: async () => ({ stats: stats([['2026-12-21', 3]]) }), getUsage: () => new Promise((resolve) => { answer = resolve; }) });
    await app.load();
    const order = () => app.body.children.map((el) => el.className);
    const before = order();
    assert.equal(before[0], 'usage-place');
    assert.match(app.body.children[0].style.minHeight, /^\d+px$/);
    answer(limits);
    await new Promise(setImmediate);
    assert.deepEqual(order(), before);
    assert.deepEqual([app.body.children[0].style.minHeight, usageOf(app).pcts], ['', ['12%', '85%']]);
  });

  test('the number of days is not shown as the number of sessions', async () => {
    const days = [['2026-12-20', 1], ['2026-12-21', 1]];
    assert.equal((await cardsOf(stats(days, { totalSessions: 1234 })))['All sessions'], (1234).toLocaleString());
    assert.equal((await cardsOf(stats(days)))['All sessions'], '4', 'two on each day');
    assert.equal((await cardsOf({ dailyActivity: { '2026-12-21': 5 } }))['All sessions'], '\u2013');
  });
}
