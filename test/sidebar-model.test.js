'use strict';
// public/sidebar-model.js (plain functions) and public/sidebar-row.js (what a
// row shows of a session's state).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const M = require('../public/sidebar-model.js');
const S = require('../public/session-state.js');
const { moveFolder } = require('../project-order.js');
const { cut, load } = require('../test-support/source-cut');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('ageText: now under a minute, then minutes, hours, days, weeks', () => {
  const NOW = 1800000000000;
  for (const [ago, text] of [[59e3, 'now'], [60e3, '1m'], [59 * 60e3, '59m'], [3600e3, '1h'], [23 * 3600e3, '23h'],
    [86400e3, '1d'], [6 * 86400e3, '6d'], [7 * 86400e3, '1w'], [60 * 86400e3, '8w'], [-5e3, 'now']]) {
    assert.equal(M.ageText(NOW - ago, NOW), text);
  }
  assert.equal(M.ageText(NOW - 119000, NOW), '1m', 'only full minutes count');
  assert.equal(M.ageText(NaN, NOW), '', 'a session with no time yet');
});

test('groupBySlug: sessions sharing a slug are separate rows when not folding, one slug item when folding; a session with no slug is a row', () => {
  const a = { sessionId: 'a', slug: 'plan' };
  const b = { sessionId: 'b', slug: null };
  const c = { sessionId: 'c', slug: 'plan' };
  const d = { sessionId: 'd', slug: 'alone' };
  assert.deepEqual(M.groupBySlug([a, b, c, d], { fold: false }), [a, b, c, d].map((session) => ({ kind: 'row', session })));
  assert.deepEqual(M.groupBySlug([a, b, c, d], { fold: true }), [
    { kind: 'slug', slug: 'plan', sessions: [a, c] },
    { kind: 'row', session: b },
    { kind: 'row', session: d },
  ]);
});

test('splitFolderLabel: the parent and the folder, for a path and for a folder of a project', () => {
  assert.deepEqual(M.splitFolderLabel('tools/release-bot'), { parent: 'tools/', leaf: 'release-bot' });
  assert.deepEqual(M.splitFolderLabel('Shop · repos/website'), { parent: 'Shop · repos/', leaf: 'website' });
  assert.deepEqual(M.splitFolderLabel('Shop'), { parent: '', leaf: 'Shop' });
});

test('every kind of state has a symbol of its own, and a long turn is one that works', () => {
  assert.equal(M.stateSymbol('long'), M.stateSymbol('running'));
  const symbols = S.STATE_ORDER.filter((state) => state !== 'long').map((state) => M.stateSymbol(state));
  assert.ok(symbols.every(Boolean));
  assert.equal(new Set(symbols).size, symbols.length);
  assert.equal(M.stateSymbol(''), '', 'a session that does not run has none');
  for (const kind of ['error', 'attention', 'limit']) assert.ok(M.pillSymbol(kind), kind);
});

test('edgeChips: an alarm row above the view and one below; a collapsed header counts its alarms; a row partly in view counts as in view; nothing out of view gives no chips', () => {
  const items = [{ top: -40, bottom: -8, kind: 'error', count: 1 }, { top: 900, bottom: 932, kind: 'attention', count: 1 },
    { top: 950, bottom: 975, kind: 'error', count: 2 }];
  assert.deepEqual(M.edgeChips(items, 0, 636), {
    above: [{ kind: 'error', n: 1, text: '1 error above' }],
    below: [{ kind: 'error', n: 2, text: '2 errors below' }, { kind: 'attention', n: 1, text: '1 needs you below' }],
  });
  assert.deepEqual(M.edgeChips([{ top: -40, bottom: 1, kind: 'error', count: 1 }, { top: 635, bottom: 667, kind: 'attention', count: 1 }], 0, 636),
    { above: [], below: [] });
  assert.equal(M.edgeChips([{ top: 700, bottom: 732, kind: 'attention', count: 2 }], 0, 636).below[0].text, '2 need you below');
});

test('nextAlarm wraps to the first one', () => {
  const items = [{ top: 0, kind: 'error' }, { top: 100, kind: 'attention' }, { top: 200, kind: 'error' }];
  assert.equal(M.nextAlarm(items, 'error', 150), 2);
  assert.equal(M.nextAlarm(items, 'error', 250), 0);
  assert.equal(M.nextAlarm(items.slice(0, 1), 'attention', 0), -1);
});

test('rowlessAlarms: only alarm ids with no row, in order', () => {
  assert.deepEqual(M.rowlessAlarms(['a', 'b', 'c'], new Set(['b'])), ['a', 'c']);
});

test('fitRowHeight: 12 rows in 7 groups fit at 32; 15 rows shrink to 30; 18 rows stop at the 26 floor; no rows is 32', () => {
  const fit = (rows) => M.fitRowHeight({ availablePx: 636, rows, headers: 7 });   // 636 - 7 * 25 = 461
  assert.deepEqual([12, 15, 18, 0].map(fit), [32, 30, 26, 32]);
});

test('fitRowHeight: the line of the Older fold takes room from the rows', () => {
  assert.equal(M.fitRowHeight({ availablePx: 636, rows: 14, headers: 7 }), 32);
  assert.equal(M.fitRowHeight({ availablePx: 636, rows: 14, headers: 7, foldsPx: 25 }), 31);   // 436 / 14 = 31.1
});

test('isAboveFold: live, flagged and pinned rows are above; an idle old row is not', () => {
  const none = { alive: false, alarm: false, starred: false };
  for (const name of Object.keys(none)) assert.equal(M.isAboveFold({ ...none, [name]: true }), true, name);
  assert.equal(M.isAboveFold(none), false);
});

test('olderFold: most recent folder first; preview is the newest within the age limit up to the count; a folder with nothing recent previews its newest N; the counts', () => {
  const NOW = 1800000000000;
  const old = (id, days) => ({ sessionId: id, modified: new Date(NOW - days * 86400000).toISOString() });
  const { sessionCount, folderCount, folders } = M.olderFold([
    { path: '/stale', name: 'stale', sessions: [old('s9', 9), old('s8', 8), old('s20', 20)] },
    { path: '/busy', name: 'busy', sessions: [old('b5', 5), old('b0', 0.5), old('b2', 2), old('b1', 1)] },
    { path: '/one', name: 'one', sessions: [old('o0', 0.2), old('o7', 7)] },
    { path: '/none', name: 'none', sessions: [] },
  ], { visibleSessionCount: 2, sessionMaxAgeDays: 3, nowMs: NOW });
  const ids = (sessions) => sessions.map((s) => s.sessionId);
  assert.deepEqual([sessionCount, folderCount], [9, 3], 'a folder with no session is not counted');
  assert.deepEqual(folders.map((f) => [f.path, f.name, f.total, f.lastUsedMs]), [
    ['/one', 'one', 2, NOW - 0.2 * 86400000], ['/busy', 'busy', 4, NOW - 0.5 * 86400000], ['/stale', 'stale', 3, NOW - 8 * 86400000],
    ['/none', 'none', 0, 0]]);
  assert.deepEqual(folders.map((f) => ids(f.preview)), [['o0'], ['b0', 'b1'], ['s8', 's9'], []]);
  assert.deepEqual(folders.map((f) => ids(f.sessions)), [['o0', 'o7'], ['b0', 'b1', 'b2', 'b5'], ['s8', 's9', 's20'], []]);
});

test('arrangeGroups: groups follow the stored order; one missing from it goes first', () => {
  assert.deepEqual(M.arrangeGroups(['a', 'b', 'gone', 'c'], ['c', 'new', 'a', 'newer', 'b']), ['new', 'newer', 'a', 'b', 'c']);
  assert.deepEqual(M.arrangeGroups([], ['b', 'a']), ['b', 'a']);
});

test('arrangeGroups: a missing Scratch path goes last', () => {
  assert.deepEqual(M.arrangeGroups(['a', 'b'], ['b', 'S', 'n', 'a'], { lastPaths: ['S'] }), ['n', 'a', 'b', 'S']);
  assert.deepEqual(M.arrangeGroups(['S', 'a'], ['a', 'S'], { lastPaths: ['S'] }), ['S', 'a']);
});

test('dropBefore: dropping on the upper half of B gives B, on the lower half gives the one after B, after the last gives null', () => {
  const order = ['a', 'b', 'c'];
  assert.equal(M.dropBefore(order, 'a', 'b', false), 'b');
  assert.equal(M.dropBefore(order, 'a', 'b', true), 'c');
  assert.equal(M.dropBefore(order, 'a', 'c', true), null);
  const dropped = (dragged, over, after) => moveFolder(order, dragged, M.dropBefore(order, dragged, over, after)).join('');
  assert.equal(dropped('c', 'a', true), 'acb');
  assert.equal(dropped('b', 'a', true), 'abc', 'right after the one it stands after already');
  assert.equal(dropped('a', 'unknown', true), 'abc', 'a target that main does not know moves nothing');
});

test('foldLabel: "Older · 311 sessions in 40 folders" and "Older · 1 session in 1 folder"', () => {
  assert.equal(M.foldLabel({ sessionCount: 311, folderCount: 40 }), 'Older · 311 sessions in 40 folders');
  assert.equal(M.foldLabel({ sessionCount: 1, folderCount: 1 }), 'Older · 1 session in 1 folder');
  assert.equal(M.foldLabel({ sessionCount: 0, folderCount: 0, folders: [{}, {}] }), '2 folders with no sessions');
});

test('classifyGroups: a group with a row above the fold is open; closed and used 29 days ago is recent; 31 days ago is only in Older; a kept error keeps its group open', () => {
  const NOW = 1800000000000;
  const group = (path, days, hasAboveFold = false) => ({ path, hasAboveFold, lastUsedMs: NOW - days * 86400000 });
  const kept = M.isAboveFold({ alive: false, alarm: true, starred: false });
  assert.deepEqual(M.classifyGroups([
    group('/late', 31), group('/near', 29), group('/error', 40, kept), group('/live', 0, true), group('/one', 1),
    { path: '/unused', hasAboveFold: false, lastUsedMs: 0 },
    { ...group('/task', 60), hasTaskBadge: true },
  ], NOW), { open: ['/error', '/live'], recent: ['/near', '/one', '/task'], rest: ['/late', '/unused'] },
  'a folder whose task runs or failed has a header to show it, however old it is');
});

test('classifyGroups: a temporary folder is in Older from the first day, unless something is open in it or it has a star', () => {
  const NOW = 1800000000000;
  const group = (path, more) => ({ path, hasAboveFold: false, lastUsedMs: NOW - 1000, isTemporary: true, ...more });
  assert.deepEqual(M.classifyGroups([group('/a'), group('/open', { hasAboveFold: true }), group('/star', { starred: true }), group('/own', { isTemporary: false })], NOW),
    { open: ['/open'], recent: ['/star', '/own'], rest: ['/a'] });
});

test('isTemporaryFolder: in the temporary folder of the system, in a scratchpad, or called tmp', () => {
  const temp = 'C:\\Users\\Me\\AppData\\Local\\Temp';
  for (const path of ['c:/users/me/appdata/local/temp/x', `${temp}\\claude\\1`, 'C:/work/x/scratchpad/try', '/home/me/scratchpad', 'C:\\work\\claude-tmp', '/work/tmp', '/work/my.temp/']) assert.equal(M.isTemporaryFolder(path, temp), true, path);
  for (const path of ['C:/work/site', temp, 'C:/Users/Me/AppData/Local/Templates', '/work/attempt', '/work/tmpl', '/work/tmp/site', 'C:/work/scratchpads']) assert.equal(M.isTemporaryFolder(path, `${temp}\\`), path === temp, path);
  assert.equal(M.isTemporaryFolder('/anything/x'), false, 'nobody said which it is');
});

test('a worktree in the Older fold is named after its parent, which it does not stand under there', () => {
  const { listedFolderName } = load(cut('public/sidebar.js', 'function listedFolderName(', '/** With its folder: one plan'),
    { file: 'public/sidebar.js', globals: { WORKTREE_PATH: require('../public/worktree-groups').WORKTREE_PATH, folderDisplayName: (p) => p.split(/[\\/]/).slice(-2).join('/') } });
  assert.equal(listedFolderName('C:\\work\\site\\.claude\\worktrees\\fix-login'), 'work/site · fix-login');
  assert.equal(listedFolderName('/home/work/site/.claude/worktrees/fix-login/'), 'work/site · fix-login');
  assert.equal(listedFolderName('C:/work/site'), 'work/site');
});

test('a plan folded in two folders is two groups on the page', () => {
  const { slugId } = load(cut('public/sidebar.js', 'function slugId(', 'function buildSlugGroup('), { file: 'public/sidebar.js' });
  assert.notEqual(slugId('project-a', 'same-plan'), slugId('project-b', 'same-plan'));
  assert.equal(slugId('project-a', 'odd plan!'), 'slug-project-a-odd_plan_');
});

test('the sidebar drag minimum is 185 app px', () => {
  const app = read('public/app.js');
  assert.ok(app.includes('const SIDEBAR_MIN_WIDTH = 185;'));
  assert.ok(app.includes('Math.max(SIDEBAR_MIN_WIDTH, e.clientX)'));
  const rule = read('public/style.css').match(/^#sidebar \{[^}]*\}/m)[0];
  assert.match(rule, /min-width: 185px;/);
});

// --- the row ---

function fakeElement(tag) {
  let own = '';
  const el = {
    tag, className: '', innerHTML: '', title: '', hidden: false, dataset: {}, children: [], attrs: {},
    get textContent() { return own + el.children.map((kid) => kid.textContent).join(''); },
    set textContent(value) { own = value; el.children = []; },
    append(...kids) { el.children.push(...kids.map((kid) => (typeof kid === 'string' ? { className: '', textContent: kid } : kid))); },
    replaceChildren(...kids) { el.textContent = ''; el.append(...kids); },
    setAttribute(name, value) { el.attrs[name] = value; },
    querySelector(selector) {
      for (const kid of el.children) {
        const found = kid.className.split(' ').includes(selector.slice(1)) ? kid : kid.querySelector?.(selector);
        if (found) return found;
      }
      return null;
    },
  };
  return el;
}

function bootRow(states, counted = Object.values(states)) {
  const line = Object.assign(fakeElement('div'), { contains: () => false }), tab = fakeElement('button');
  const rows = { 'sidebar-countline': line };
  const ctx = load(read('public/sidebar-row.js'), {
    file: 'public/sidebar-row.js',
    globals: {
      SidebarModel: M, SessionState: S, totalsText: () => '3 running · 9 sessions', isMac: false, window: {}, stampHtml: (el, html) => { el.innerHTML = html; },
      stateForId: (id) => states[id],
      countedStates: () => counted.map((st, i) => ({ id: String(i), st })),
      document: {
        createElement: fakeElement,
        createTextNode: (text) => ({ className: '', textContent: text }),
        getElementById: (id) => rows[id] || null,
        querySelector: () => tab,
      },
    },
  });
  const row = (id) => {
    const item = fakeElement('div');
    item.append(ctx.buildStateSymbol(), ctx.buildSessionPill());
    ctx.showSessionState(item, states[id]);
    rows['si-' + id] = item;
    const [symbol, pill] = item.children;
    return { item, symbol, pill, pillText: () => (pill.hidden ? null : pill.children[1].textContent) };
  };
  return { ctx, row, tab, count: () => { ctx.paintCountLine(); return line; } };
}

const st = (signals, more = {}) => S.sessionStateOf({ signals: { live: true, ...signals }, alive: true, responseReady: false, nowMs: 100 * 60000, ...more });

test('a row carries its state as a data attribute, a symbol, a word and a pill', () => {
  const states = {
    asks: st({ needsYou: true }),
    died: st({ exit: { code: 1, signal: 0 } }, { alive: false }),
    long: st({ busy: true, busySinceMs: 59 * 60000 }),
    wf: st({ turn: { promptAtMs: 1000, stopAtMs: 2000, readAtMs: 3000 }, workflows: { count: 1, started: 8, finished: 3 } }),
    idle: st({}),
    closed: st({}, { alive: false }),
  };
  const page = bootRow(states);
  const seen = Object.fromEntries(Object.keys(states).map((id) => {
    const { item, symbol, pill, pillText } = page.row(id);
    return [id, [item.dataset.state, symbol.title, pill.className, pillText()]];
  }));
  assert.deepEqual(seen, {
    asks: ['attention', 'Needs you', 'session-pill attention', 'needs you'],
    died: ['error', 'Error: exited 1', 'session-pill error', 'exited 1'],
    long: ['long', 'Long turn', 'session-pill long', 'working 41m'],
    wf: ['running', 'Working', 'session-pill workflow', '3 agents done'],
    idle: ['idle', 'Idle', 'session-pill', null],
    closed: ['', 'Not running', 'session-pill', null],
  });
});

test('a row of the Projects tab has the pill for an alarm only: its other states have words of their own there', () => {
  const { ctx } = bootRow({});
  const shown = (state) => { const pill = ctx.buildSessionPill(); ctx.fillAlarmPill(pill, state); return pill.hidden ? null : pill.children[1].textContent; };
  assert.deepEqual([shown(st({ needsYou: true })), shown(st({ exit: { code: 1, signal: 0 } }, { alive: false })),
    shown(st({ busy: true, busySinceMs: 0 })), shown(st({ workflows: { count: 1, started: 8, finished: 3 } }))], ['needs you', 'exited 1', null, null]);
  const projects = read('public/projects-view.js');
  assert.equal(projects.split('fillAlarmPill(').length - 1, 2, 'when the row is built and when its dot is repainted');
});

test('needs you has one source: no window keeps or asks for a list of its own', () => {
  for (const file of ['main.js', 'preload.js', 'public/index.html', 'public/quick-switcher.js', 'public/projects-view.js', 'public/sidebar.js', 'public/answer-outside.js', 'session-outside.js', 'session-answer.js', 'cli-status.js']) {
    assert.doesNotMatch(read(file), /waiting-sessions|waitingSessions|WaitingChip|waiting-mark/i, file);
  }
});

test('a row on the page is repainted in place, and one that is not there is left alone', () => {
  const states = { a: st({}, { responseReady: true }) };
  const page = bootRow(states);
  const { item, pillText } = page.row('a');
  assert.equal(item.dataset.state, 'ready');
  states.a = st({ needsYou: true });
  page.ctx.paintSessionRow('a');
  assert.deepEqual([item.dataset.state, pillText()], ['attention', 'needs you']);
  page.ctx.paintSessionRow('elsewhere');
});

test('beside the gear stands how many call for the user, each a button; the rest is in the title of the Sessions tab', () => {
  const calls = [st({ needsYou: true }), st({ needsYou: true }), st({ busy: true, busySinceMs: 99 * 60000 }), { state: 'yours' }];
  const page = bootRow({}, calls);
  const line = page.count();
  const parts = () => line.children.map((el) => [el.dataset.part, el.textContent, el.children.at(-1).className]);
  assert.deepEqual(parts(), [['attention', '2 need you', 'count-words'], ['yours', '1 waiting for you', 'count-words']], 'none for what works');
  assert.equal(page.tab.title, 'Sessions\n2 need you · 1 working · 1 waiting for you\n3 running · 9 sessions');
  assert.equal(line.children[0].title, '2 need you. Go to the next one (Ctrl+Shift+J)');
  const [first] = line.children;
  page.count();
  assert.equal(line.children[0], first, 'an unchanged one is not replaced under a click');
  calls.splice(0);
  page.count();
  assert.deepEqual([parts(), page.tab.title], [[], 'Sessions\nNothing running\n3 running · 9 sessions'], 'nothing waits: nothing stands there');
});

test('an alarm pill says its word on hover, where a narrow row shows only its symbol', () => {
  const page = bootRow({ died: st({ exit: { code: 1, signal: 0 } }, { alive: false }) });
  assert.equal(page.row('died').pill.title, 'Error: exited 1');
});

test('a pill with a number has its word apart, so that a narrow row can drop the word', () => {
  const { pill } = bootRow({ long: st({ busy: true, busySinceMs: 59 * 60000 }) }).row('long');
  const text = pill.children[1];
  assert.deepEqual([text.textContent, text.querySelector('.pill-word').textContent], ['working 41m', 'working ']);
  assert.match(pill.title, /^How long it has been working/, 'the tooltip has it');
  const flow = bootRow({ wf: st({ workflows: { count: 1, started: 8, finished: 3 } }) }).row('wf').pill.children[1];
  assert.deepEqual([flow.textContent, flow.querySelector('.pill-word').textContent], ['3 agents done', ' agents done']);
});

// --- alarms with no row in this window (public/sidebar-layout.js) ---

function bootAlarms({ signals, sessions = [] }) {
  const calls = [];
  const states = Object.fromEntries(Object.entries(signals).map(([id, more]) => [id, st(more, { alive: more.live !== false })]));
  const { ctx: rowCtx } = bootRow(states);
  const ctx = load(read('public/sidebar-layout.js'), {
    file: 'public/sidebar-layout.js',
    globals: {
      SidebarModel: M, SessionState: S, stampHtml: (el, html) => { el.innerHTML = html; },
      ...rowCtx,
      sessionSignals: new Map(Object.entries(signals)),
      sessionMap: new Map(sessions.map((s) => [s.sessionId, s])),
      countedStates: () => Object.entries(states).map(([id, state]) => ({ id, st: state })),
      cleanDisplayName: (name) => name, SessionChains: require('../test-support/no-session-chains'),
      shortProjectPath: (folder) => folder.split('/').slice(-2).join('/'),
      window: { api: { dismissSessionExit: (id) => calls.push(['exit', id]), dismissMainFault: (id) => calls.push(['fault', id]) } },
      document: { createElement: fakeElement, getElementById: () => ({ addEventListener() {} }) },
      ResizeObserver: class { observe() {} },
    },
  });
  return { ctx, calls };
}

test('an alarm with no row gets one under "Not listed here", with its name when known, and Dismiss only for what can be dismissed', () => {
  const signals = {
    listed: { needsYou: true },
    '0a1b2c3d-dead': { live: false, exit: { code: 1, signal: 0 }, faultId: 'f1' },
    asks: { needsYou: true },
    calm: {},
  };
  const { ctx, calls } = bootAlarms({ signals, sessions: [{ sessionId: 'asks', name: 'Fix the total', projectPath: 'C:/w' }] });
  const group = ctx.buildRowlessGroup(new Set(['listed']));
  assert.equal(group.id, 'rowless-alarms');
  const [header, ...rows] = group.children;
  assert.equal(header.textContent, 'Not listed here');
  assert.equal(ctx.buildRowlessGroup(new Set(), { found: 'search' }).children[0].textContent, 'Not found by the search');
  const parts = rows.map((item) => {
    const [symbol, name, pill, dismiss] = item.children[0].children;
    return [item.id, item.className, item.dataset.state, !!symbol.innerHTML, name.textContent, pill.children[1].textContent, !!dismiss];
  });
  assert.deepEqual(parts, [
    ['si-0a1b2c3d-dead', 'session-item rowless', 'error', true, '0a1b2c3d', 'exited 1', true],
    ['si-asks', 'session-item rowless', 'attention', true, 'Fix the total', 'needs you', false],
  ]);
  assert.equal(ctx.buildRowlessGroup(new Set(['listed', '0a1b2c3d-dead', 'asks'])), null);

  ctx.dismissAlarm('0a1b2c3d-dead');
  assert.deepEqual(calls, [['exit', '0a1b2c3d-dead'], ['fault', 'f1']]);
});

test('a click on a count goes to the session, once for two clicks, and what has ended or broke is only shown', () => {
  const handler = cut('public/sidebar-layout.js', "countLine?.addEventListener('click'", '// The Tab key can bring');
  const done = [];
  let onClick;
  const row = (id) => ({ dataset: { sessionId: id }, click: () => done.push(`open ${id}`) });
  let next = row('runs');
  load(handler, { file: 'public/sidebar-layout.js', globals: {
    JUMP: 'x', countLine: { addEventListener: (_type, fn) => { onClick = fn; } }, jumpToAlarm: (part) => { done.push(`show ${part}`); return next; }, ignoreHeldKey: () => done.push('held'),
    activePtyIds: new Set(['runs', 'broke']), openSessions: new Map([['broke', { closed: true }], ['runs', {}]]),
  } });
  const click = (part, detail = 1) => { done.length = 0; onClick({ detail, target: { closest: () => (part ? { dataset: { part } } : null) } }); return [...done]; };
  assert.deepEqual(click('yours'), ['show yours', 'open runs']);
  assert.deepEqual(click('yours', 2), []);
  assert.deepEqual(click('attention', 0), ['show attention', 'held', 'open runs']);
  assert.deepEqual(click('shared'), ['show shared']);
  assert.deepEqual(click(null), []);
  for (const id of ['broke', 'ended']) { next = row(id); assert.deepEqual(click('error'), ['show error'], id); }
  next = null;
  assert.deepEqual(click('yours'), ['show yours']);
});

test('one that is pinned has its color there too, with the words for it', () => {
  const { ctx } = bootAlarms({ signals: { asks: { needsYou: true }, plain: { needsYou: true } }, sessions: [
    { sessionId: 'asks', name: 'Fix the total', projectPath: 'C:/w', starred: 1, color: 'red' }, { sessionId: 'plain', name: 'B', projectPath: 'C:/w' }] });
  ctx.window.PinColors = { dressRow: (row, session) => { if (session.starred) row.dataset.pinColor = session.color; }, ofSession: (session) => session.color, pinText: () => 'Pinned, red' };
  const [, asks, plain] = ctx.buildRowlessGroup(new Set()).children;
  assert.equal(asks.dataset.pinColor, 'red');
  assert.equal(asks.children[0].children[1].title, 'C:/w\nPinned, red');
  assert.deepEqual([plain.dataset.pinColor, plain.children[0].children[1].title], [undefined, 'C:/w']);
});

test('one without a conversation is called what main says: its name, or its folder', () => {
  const signals = {
    named: { needsYou: true, title: { name: 'Mend the pier', projectPath: '/work/harbor' } },
    unnamed: { live: false, exit: { code: 1, signal: 0 }, title: { name: '', projectPath: '/work/harbor' } },
    listed: { needsYou: true, title: { name: 'The old name', projectPath: '/work/harbor' } },
  };
  const { ctx } = bootAlarms({ signals, sessions: [{ sessionId: 'listed', name: 'The new name', projectPath: '/work/harbor' }] });
  const names = ctx.buildRowlessGroup(new Set()).children.slice(1).map((item) => item.children[0].children[1]);
  assert.deepEqual(names.map(({ textContent, title }) => [textContent, title]), [
    ['Mend the pier', '/work/harbor'], ['New session in work/harbor', '/work/harbor'], ['The new name', '/work/harbor'],
  ]);
});

test('app.js repaints the row wherever it changes whether a turn was read', () => {
  const app = read('public/app.js');
  for (const name of ['setActivity', 'markAttention', 'clearUnread', 'markUnread']) {
    const at = app.indexOf(`function ${name}(`);
    assert.match(app.slice(at, app.indexOf('\n}\n', at)), /if \(typeof paintSessionRow === 'function'\) paintSessionRow\(sessionId\);/, name);
  }
});

test('the row label ticker writes the short age', () => {
  const ticker = cut('public/app.js', '// Refresh sidebar timeago labels every 30s', '}, 30000);');
  assert.match(ticker, /text = SidebarModel\.ageText\([\s\S]*timeEl\.textContent = text;/);
  assert.ok(!ticker.includes('messageCount'));
});

test('nothing of a row is drawn from the classes that this window sets by itself', () => {
  const css = read('public/style.css');
  assert.doesNotMatch(css, /\.session-item\.(cli-busy|needs-attention|response-ready)/);
  // Still drawn by the Projects tab.
  for (const name of ['ripple-out']) assert.ok(css.includes('@keyframes ' + name), name);
});

test('index.html loads the model and the row code after the signals and before the lists that use them', () => {
  const html = read('public/index.html');
  const at = ['session-state.js', 'signals-client.js', 'sidebar-model.js', 'sidebar-row.js', 'sidebar-motion.js', 'sidebar-layout.js', 'sidebar.js', 'app.js']
    .map((name) => html.indexOf(`<script defer src="${name}">`));
  assert.ok(at.every((n) => n > 0));
  assert.deepEqual(at, [...at].sort((a, b) => a - b));
});
