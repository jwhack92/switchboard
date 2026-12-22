'use strict';
// The sidebar builds no row for a session in a list nobody has opened (public/sidebar-rows.js),
// and everything that counts, orders or archives sessions still knows of it. renderProjects and
// the click handlers run from the text that ships, on a page that only remembers its elements.

const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load, peek } = require('../test-support/source-cut');
const { nestWorktrees, worktreeName } = require('../public/worktree-groups');

const ROWS = cut('public/sidebar-rows.js', '/** Every session the last redraw listed', undefined);
const RENDER = cut('public/sidebar.js', 'function renderProjects(projects, resort) {', 'async function archiveSessionList(sessions) {');

class El {
  constructor() { this.className = ''; this.children = []; this.style = {}; this.attributes = {}; this.parentElement = null; }
  get classList() {
    const names = () => this.className.split(' ').filter(Boolean);
    const set = (list) => { this.className = list.join(' '); };
    return {
      contains: (c) => names().includes(c),
      add: (c) => { if (!names().includes(c)) set([...names(), c]); },
      remove: (c) => set(names().filter((n) => n !== c)),
      toggle: (c, on = !names().includes(c)) => { set(on ? [...names(), c] : names().filter((n) => n !== c)); return on; },
    };
  }
  appendChild(el) { this.children.push(el); el.parentElement = this; return el; }
  get nextElementSibling() { return this.parentElement.children[this.parentElement.children.indexOf(this) + 1]; }
  get previousElementSibling() { return this.parentElement.children[this.parentElement.children.indexOf(this) - 1]; }
  prepend(...els) {
    this.children = [...els, ...this.children.filter((c) => !els.includes(c))];
    for (const el of els) el.parentElement = this;
  }
  setAttribute(name, value) { this.attributes[name] = value; }
  removeAttribute(name) { delete this.attributes[name]; }
  set innerHTML(html) {}
  /** Enough of a selector for this code: .class, [attribute] and several with commas. */
  matches(selector) {
    return selector.split(', ').some((one) => {
      const [, cls, attribute] = /^(?:\.([\w-]+)|\[([\w-]+)\])$/.exec(one) || [];
      return cls ? this.classList.contains(cls) : !!attribute && attribute in this.attributes;
    });
  }
  all() { return this.children.flatMap((c) => [c, ...c.all()]); }
  querySelectorAll(selector) { return this.all().filter((e) => e.matches(selector)); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  closest() { return null; }
}

const DAY = 86400000;
const NOW = Date.now(); // one for all: sessions of the same age keep the order they are written in
/** Sessions of one project: `ages` in days, by id. */
const project = (projectPath, ages, more = {}) => ({
  projectPath, sessions: Object.entries(ages).map(([sessionId, days]) => ({
    sessionId, modified: new Date(NOW - days * DAY).toISOString(), ...more[sessionId],
  })),
});

/** The page over several redraws. morphdom is a swap here that keeps what the user opened and closed, as the real one is told to. */
function sidebar(projects, globals = {}) {
  let page = new El();
  const archived = [];
  const byId = (id) => page.all().find((e) => e.id === id) || null;
  const context = load(ROWS + '\n' + RENDER, { file: 'public/sidebar.js', globals: {
    document: { createElement: () => new El(), activeElement: null, getElementById: byId },
    sortedOrder: [], searchMatchIds: null, showStarredOnly: false, showRunningOnly: false, showTodayOnly: false,
    visibleSessionCount: 2, sessionMaxAgeDays: 3, activeSessionId: null, activePtyIds: new Set(), openSessions: new Map(),
    attentionSessions: new Set(), responseReadySessions: new Set(), sessionBusyState: new Map(),
    sessionMap: new Map(projects.flatMap((p) => p.sessions).map((s) => [s.sessionId, s])),
    ICONS: { schedule: () => '', gear: () => '', archive: () => '' },
    isSessionRunning: () => false, escapeHtml: (s) => s, shortProjectPath: (p) => p, folderId: (p) => p, slugId: (s) => 'slug-' + s,
    buildSessionItem: (s) => Object.assign(new El(), { id: 'si-' + s.sessionId, row: s.sessionId }),
    buildSlugGroup: (slug, sessions) => Object.assign(new El(), { id: 'slug-' + slug, row: slug + ':' + sessions.length }),
    morphdom: (_from, to) => {
      for (const el of to.all()) {
        const was = el.id && byId(el.id);
        if (!was) continue;
        if (el.matches('.project-header, .worktree-header')) el.classList.toggle('collapsed', was.classList.contains('collapsed'));
        if (el.matches('.sessions-older') && was.style.display !== 'none') el.style.display = '';
      }
      page = to;
      context.sidebarContent = page;
    },
    sidebarContent: null, confirmDialog: async () => true, archiveSessionList: async (list) => { archived.push(...list.map((s) => s.sessionId)); },
    nestWorktrees, worktreeName, ...globals,
  } });
  context.renderProjects(projects, true);
  const click = (id) => byId(id).onclick({ target: new El(), stopPropagation() {} });
  return {
    byId, click, archived, redraw: () => context.renderProjects(projects, false),
    rows: () => page.all().filter((e) => e.row).map((e) => e.row),
    order: () => [...peek(context, 'sidebarOrder')],
    label: (path) => byId('older-' + path).querySelector('.sessions-more-label').textContent,
    archiveOlder: (path) => byId('older-' + path).querySelector('.sessions-older-archive-btn').onclick({ stopPropagation() {} }),
  };
}

const SHOP = '/w/shop', TREE = '/w/shop/.claude/worktrees/fix';

test('older sessions have no rows until their list is opened, and are counted and in order all the same', () => {
  const page = sidebar([project(SHOP, { a: 0, b: 1, c: 2, d: 9, e: 10 }, { e: { archived: 1 } })]);
  assert.deepEqual(page.rows(), ['a', 'b']);
  assert.equal(page.label(SHOP), '+ 2 older', 'an archived one is not counted');
  assert.deepEqual(page.order(), ['a', 'b', 'c', 'd', 'e']);

  page.click('older-' + SHOP);
  assert.deepEqual(page.rows(), ['a', 'b', 'c', 'd', 'e']);
  page.redraw();
  assert.deepEqual(page.rows(), ['a', 'b', 'c', 'd', 'e'], 'an open list keeps them in the next redraw');
  page.click('older-' + SHOP);
  assert.equal(page.label(SHOP), '+ 2 older');
  page.redraw();
  assert.deepEqual(page.rows(), ['a', 'b']);
});

test('"Archive all older" takes the sessions without a row too', async () => {
  const page = sidebar([project(SHOP, { a: 0, b: 1, c: 2, d: 9, e: 10 }, { e: { archived: 1 } })]);
  await page.archiveOlder(SHOP);
  assert.deepEqual(page.archived, ['c', 'd']);
});

test('a closed project has no rows, and gets them when its header is clicked, with those of its worktrees', () => {
  const page = sidebar([project(SHOP, { a: 20, b: 30 }), project(TREE, { t: 21 })]);
  assert.deepEqual(page.rows(), []);
  assert.deepEqual(page.order(), ['a', 'b', 't']);
  page.click('ph-' + SHOP);
  assert.deepEqual(page.rows(), ['a', 'b'], 'the worktree is an old one, and still closed itself');
  page.click('ph-' + TREE);
  assert.deepEqual(page.rows(), ['a', 'b', 't']);
  page.click('ph-' + SHOP);
  page.redraw();
  assert.deepEqual(page.rows(), []);
  page.click('ph-' + SHOP);
  assert.deepEqual(page.rows(), ['a', 'b', 't']);
});

test('a session that is open, shown or wants the user keeps its row in a closed list', () => {
  const ages = { a: 0, b: 0, open: 9, shown: 9, asks: 9, done: 9, works: 9, closed: 9, runs: 9 };
  const page = sidebar([project(SHOP, ages)], {
    openSessions: new Map([['open', { closed: false }], ['closed', { closed: true }]]), activeSessionId: 'shown',
    attentionSessions: new Set(['asks']), responseReadySessions: new Set(['done']),
    sessionBusyState: new Map([['works', true], ['closed', false]]), activePtyIds: new Set(['runs']),
  });
  assert.deepEqual(page.rows(), ['a', 'b', 'open', 'shown', 'asks', 'done', 'works', 'runs']);
  assert.equal(page.label(SHOP), '+ 7 older');
  const asks = page.byId('si-asks');
  page.click('older-' + SHOP);
  assert.deepEqual(page.rows(), Object.keys(ages), 'in their order');
  assert.equal(page.byId('si-asks'), asks, 'a row that was there is the same one');
});

test('a group of sessions counts with all of them', () => {
  const page = sidebar([project(SHOP, { a: 0, b: 1, c: 9, d: 10 }, { c: { slug: 'plan' }, d: { slug: 'plan' } })]);
  assert.deepEqual([page.rows(), page.label(SHOP), page.order()], [['a', 'b'], '+ 2 older', ['a', 'b', 'c', 'd']]);
  page.click('older-' + SHOP);
  assert.deepEqual(page.rows(), ['a', 'b', 'plan:2']);
});

test('a search and the filters draw every hit', () => {
  const ages = { a: 0, b: 1, c: 9, d: 10 };
  assert.equal(sidebar([project(SHOP, ages)], { searchMatchIds: new Set(['a']) }).rows().length, 4);
  const old = project(SHOP, { a: 9, b: 10, c: 11 }, { a: { starred: 1 }, b: { starred: 1 }, c: { starred: 1 } });
  assert.equal(sidebar([old], { showStarredOnly: true }).rows().length, 3);
});

test('a project closed while its older list was open has all of it back when it is opened', () => {
  const page = sidebar([project(SHOP, { a: 0, b: 1, c: 2 })]);
  page.click('older-' + SHOP);
  page.click('ph-' + SHOP);
  page.redraw();
  assert.deepEqual(page.rows(), []);
  page.click('ph-' + SHOP);
  assert.deepEqual(page.rows(), ['a', 'b', 'c']);
  page.redraw();
  assert.deepEqual(page.rows(), ['a', 'b', 'c']);
});
