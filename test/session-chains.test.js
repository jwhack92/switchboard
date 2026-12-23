'use strict';
// Work that went on in a new session is one row: public/session-chains.js, as main
// and the page use it. Which session goes on from which: test/session-links.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load } = require('../test-support/source-cut');
const { chainsOf, foldParts, workName, whenText, tokensText } = require('../public/session-chains');
const { createStore } = require('../public/continue-name');
const { createWorkNames } = require('../work-names');

/** A session that began on day n of December and was used until an hour later. */
const part = (sessionId, n, from, more) => ({
  sessionId, summary: `words of ${sessionId}`, name: null, starred: 0, archived: 0,
  created: `2026-12-${String(n).padStart(2, '0')}T10:00:00.000Z`, modified: `2026-12-${String(n).padStart(2, '0')}T11:00:00.000Z`,
  goesOn: from ? { id: from, kind: 'clear', gap: false } : null, ...more,
});
const ids = (list) => list.map((one) => one.sessionId);
const folder = (projectPath, ...sessions) => ({ projectPath, sessions });
const never = () => false;

test('the parts of a piece of work come in their order, whatever the order of the list', () => {
  const chains = chainsOf([part('c', 3, 'b'), part('x', 1), part('a', 1), part('b', 2, 'a')]);
  assert.deepEqual([...chains.keys()].sort(), ['a', 'b', 'c']);
  assert.deepEqual(ids(chains.get('b')), ['a', 'b', 'c']);
  assert.equal(chains.get('a'), chains.get('c'));
});

test('two that go on from one: the first is the next part, the other stands for itself, with what goes on from it', () => {
  const chains = chainsOf([part('a', 1), part('late', 4, 'a'), part('later', 5, 'late'), part('b', 2, 'a')]);
  assert.deepEqual(ids(chains.get('a')), ['a', 'b']);
  assert.deepEqual(ids(chains.get('late')), ['late', 'later']);
});

test('a loop, a session that names itself and one that names nobody known make no work of several parts', () => {
  assert.equal(chainsOf([part('a', 1, 'b'), part('b', 2, 'a'), part('s', 3, 's'), part('n', 4, 'gone')]).size, 0);
  // One that goes on from a part of a loop.
  const chains = chainsOf([part('a', 3, 'b'), part('b', 2, 'a'), part('c', 1, 'a')]);
  assert.deepEqual(ids(chains.get('c')), ['b', 'a', 'c']);
});

test('the list has the newest part; a folder that nothing is taken from is the same object', () => {
  const [a, b, c, x] = [part('a', 1), part('b', 2, 'a'), part('c', 3, 'b'), part('x', 1)];
  const projects = [folder('/p', c, a), folder('/wt', b), folder('/x', x)];
  const folded = foldParts(projects, chainsOf([a, b, c, x]), never);
  assert.deepEqual(folded.projects.map((p) => ids(p.sessions)), [['c'], ['b'], ['x']]);
  assert.equal(folded.projects[2], projects[2]);
  assert.deepEqual([...folded.rowOf], [['a', 'c']]);
  assert.deepEqual(ids(folded.behind.get('c')), ['a']);
  assert.deepEqual(ids(projects[0].sessions), ['c', 'a'], 'the list it was given stays as it is');
});

test('a folder whose sessions all went on in another folder keeps the row of the last one: it does not say "no sessions"', () => {
  const [a, b, c, d] = [part('a', 1), part('b', 2, 'a'), part('c', 3, 'b'), part('d', 4, 'c')];
  const folded = foldParts([folder('/wt', c, a), folder('/p', b, d)], chainsOf([a, b, c, d]), never);
  assert.deepEqual(folded.projects.map((p) => ids(p.sessions)), [['c'], ['d']]);
  assert.deepEqual(ids(folded.behind.get('d')), ['a', 'b']);
  assert.equal(folded.rowOf.has('c'), false, 'what a search finds in it is found in its own row');
});

test('a part that has to stay keeps its row; with the newest archived and out of the list, the one before stands for the work', () => {
  const [a, b, c] = [part('a', 1), part('b', 2, 'a'), part('c', 3, 'b')];
  const chains = chainsOf([a, b, c]);
  const running = foldParts([folder('/p', a, b, c)], chains, (one) => one === a);
  assert.deepEqual(ids(running.projects[0].sessions), ['a', 'c']);
  assert.deepEqual([...running.rowOf], [['b', 'c']]);
  assert.deepEqual(ids(foldParts([folder('/p', a, b)], chains, never).projects[0].sessions), ['b']);
});

test('a part that is not archived is never behind a row that is: with the archived ones shown, the list has all it had without them', () => {
  const [a, b, c] = [part('a', 1), part('b', 2, 'a'), part('c', 3, 'b', { archived: 1 })];
  const folded = foldParts([folder('/p', a, b, c)], chainsOf([a, b, c]), never);
  assert.deepEqual(ids(folded.projects[0].sessions), ['b', 'c']);
  assert.deepEqual([...folded.rowOf], [['a', 'b']]);
  // An archived one goes behind the newest, archived or not.
  a.archived = 1;
  assert.deepEqual([...foldParts([folder('/p', a, b, c)], chainsOf([a, b, c]), never).rowOf], [['a', 'c']]);
});

test('the name of the work is the newest one the user gave, not one the app counted up', () => {
  const named = (...names) => names.map((name, i) => part('s' + i, i + 1, null, { name, aiTitle: i === 1 ? 'Auto' : null }));
  const ours = (...counted) => (_id, name) => counted.includes(name);
  assert.equal(workName(named('Lamp', 'Lamp 2', 'Lamp 3'), ours('Lamp 2', 'Lamp 3')), 'Lamp');
  assert.equal(workName(named('Lamp', 'Light', 'Light 2'), ours('Light 2')), 'Light', 'renamed on the way');
  assert.equal(workName(named('Step 1', 'Step 2')), 'Step 2', 'the user counts too, and what is typed is what shows');
  assert.equal(workName(named('Lamp', null, null)), 'Lamp', 'a new part without a name takes it over');
  assert.equal(workName(named('Electron 41', 'Electron 41 2'), ours('Electron 41 2')), 'Electron 41', 'counted up from a name with a number');
  assert.equal(workName(named('Lamp', 'Ship 7')), 'Ship 7', 'a number of the user');
  assert.equal(workName(named(null, 'Fix the lamp 2'), (id, name) => id === 's1' && name === 'Fix the lamp 2'), 'Fix the lamp', 'counted up from a title');
  assert.equal(workName(named(null, 'Fix the lamp 2')), 'Fix the lamp 2', 'nobody says that the app gave it');
  assert.equal(workName(named(null, null, null)), 'Auto');
  assert.equal(workName([part('a', 1), part('b', 2)]), 'words of a', 'the request to read a handoff is no title');
});

test('when a part was used, and what the tokens say', () => {
  const at = (iso) => new Date(iso);
  const day = (iso) => at(iso).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
  const clock = (iso) => at(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const [from, to, next] = ['2026-12-03T10:00:00.000Z', '2026-12-03T10:30:00.000Z', '2026-12-09T10:30:00.000Z'];
  assert.equal(whenText({ created: from, modified: to }), `${day(from)}, ${clock(from)} – ${clock(to)}`);
  assert.equal(whenText({ created: from, modified: next }), `${day(from)}, ${clock(from)} – ${day(next)}, ${clock(next)}`);
  assert.equal(whenText({ created: from, modified: from }), `${day(from)}, ${clock(from)}`);
  assert.equal(whenText({}), '');
  const parts = [part('a', 1), part('b', 2)];
  assert.equal(tokensText({ a: 5, b: 2 }, 'b', parts, String), '2 weighted, 7 in all 2 parts');
  assert.equal(tokensText({ b: 2 }, 'b', [parts[1]], String), '2 weighted');
  for (const none of [null, undefined, {}, { a: 0, b: 0 }]) assert.equal(tokensText(none, 'b', parts, String), '');
});

/** The page's part, on sessions that main has linked. above: ids that isListedAbove() names. */
function bootPage(sessions, { above = [], open = [], active = null, running = [] } = {}) {
  const calls = [];
  const storage = new Map();
  const names = createStore({ getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) });
  const element = (tag) => ({
    tag, children: [], dataset: {}, attributes: {}, textContent: '',
    append(...els) { this.children.push(...els); }, prepend(...els) { this.children.unshift(...els); },
    setAttribute(name, value) { this.attributes[name] = value; },
  });
  const window = { api: { tellWorkNames: (all) => calls.push(['names', { ...all }]), setOneRow: (on) => calls.push(['set', on]), sessionTokens: (asked) => { calls.push(['tokens', ...asked]); } } };
  load(fs.readFileSync(path.join(__dirname, '..', 'public', 'session-chains.js'), 'utf8'), {
    file: 'public/session-chains.js',
    globals: {
      window, document: { createElement: element },
      sessionMap: new Map(sessions.map((one) => [one.sessionId, one])), openSessions: new Map(open.map((id) => [id, {}])), activePtyIds: new Set(running), activeSessionId: active,
      isListedAbove: ({ sessionId, starred }) => !!starred || above.includes(sessionId),
      showContextMenu: (items, position) => calls.push(['menu', items.map((item) => item.label), position]),
      showJsonlViewer: (one) => calls.push(['read', one.sessionId]),
      handoffNameStore: () => names, cleanDisplayName: (name) => name,
      buildSearchPassage: (id) => (sessions.find((one) => one.sessionId === id)?.found ? Object.assign(element('button'), { id }) : null),
      formatTokens: String,
    },
  });
  const chains = window.SessionChains;
  const fold = (hits = null, list = sessions) => chains.fold([folder('/p', ...list)], [folder('/p', ...sessions)], hits);
  return { chains, fold, calls, names, rows: (hits, list) => ids(fold(hits, list).projects[0].sessions) };
}
const three = (more = {}) => [part('a', 1, null, { name: 'Lamp', ...more.a }), part('b', 2, 'a', { name: 'Lamp 2', ...more.b }), part('c', 3, 'b', { name: 'Lamp 3', ...more.c })];

test('page: one row, called after the work, with the number of its parts', () => {
  const sessions = three();
  const { chains, rows, calls, names } = bootPage(sessions);
  names.remember('b', 'Lamp 2');
  names.remember('c', 'Lamp 3');
  assert.deepEqual(rows(), ['c']);
  assert.equal(chains.titleOf(sessions[2]), 'Lamp');
  const mark = chains.buildMark(sessions[2]);
  assert.equal(mark.textContent, '3');
  assert.deepEqual([mark.attributes.role, mark.attributes['aria-label']], ['img', '3 parts'], 'a number alone says nothing to a screen reader');
  sessions[2].name = 'Ship';
  assert.equal(chains.titleOf(sessions[2]), 'Ship', 'a new name shows at once');
  chains.openMenu(sessions[2], 'here');
  assert.deepEqual([...calls.at(-1)[1]], ['3. Ship', '2. Lamp 2', '1. Lamp']);
  chains.menuItems(sessions[2]).at(-1).onClick();
  assert.deepEqual(calls.at(-1), ['read', 'a']);
});

test('page: main is told what the rows of running work are called, once, and again when that changes', () => {
  const sessions = three();
  const page = bootPage(sessions, { running: ['c'] });
  const told = () => page.calls.filter(([what]) => what === 'names').map(([, all]) => all);
  page.names.remember('b', 'Lamp 2');
  page.names.remember('c', 'Lamp 3');
  page.fold();
  page.fold();
  assert.deepEqual(told(), [{ c: 'Lamp' }]);
  sessions[2].name = 'Ship';
  page.fold();
  assert.deepEqual(told().at(-1), { c: 'Ship' });
  page.chains.setOn(false);
  page.fold();
  assert.deepEqual(told().at(-1), {}, 'each session has its own row and name');
  const resting = bootPage(three());
  resting.fold();
  assert.deepEqual(resting.calls.filter(([what]) => what === 'names'), [['names', {}]], 'what does not run is in none of them');
});

test('main takes only names, and forgets the ones it is not told again', () => {
  let tell;
  const names = createWorkNames({ ipcMain: { on: (_channel, run) => { tell = (told) => run({}, told); } } });
  assert.equal(names.of('c'), '');
  tell({ c: 'Lamp', d: 7, e: '' });
  assert.deepEqual(['c', 'd', 'e', 'toString'].map(names.of), ['Lamp', '', '', '']);
  for (const wrong of [undefined, null, 42, 'x']) tell(wrong);
  assert.equal(names.of('c'), 'Lamp');
  tell({});
  assert.equal(names.of('c'), '');
});

test('a new name counts at once in main, also while no page tells it: a window that is not seen reads no list', () => {
  let tell;
  const given = { c: 'Lamp 3' };
  const names = createWorkNames({ ipcMain: { on: (_channel, run) => { tell = (told) => run({}, told); } }, givenOf: (id) => given[id] || '' });
  tell({ c: 'Lamp' });
  assert.equal(names.of('c'), 'Lamp');
  given.c = 'Ship';
  assert.equal(names.of('c'), '', 'then main says the name it has itself');
  tell({ c: 'Ship' });
  assert.equal(names.of('c'), 'Ship');
});

test('page: main is told again when the session gets a name and its row keeps the same one', () => {
  const sessions = three({ c: { name: '' } });
  const page = bootPage(sessions, { running: ['c'] });
  page.names.remember('b', 'Lamp 2');
  page.names.remember('c', 'Lamp 3');
  page.fold();
  sessions[2].name = 'Lamp 3';
  page.fold();
  assert.deepEqual(page.calls.filter(([what]) => what === 'names'), [['names', { c: 'Lamp' }], ['names', { c: 'Lamp' }]]);
});

test('no page names a session past its row: the same one would have two names', () => {
  // A part of a longer work by itself, the reading of names, and what shows both.
  const own = ['session-chains.js', 'history-parts.js', 'quick-switcher.js', 'ctx-handoff.js', 'main-fault-notice.js', 'archive-undo.js', 'window-title.js', 'sidebar-details.js'];
  const dir = path.join(__dirname, '..', 'public');
  const found = fs.readdirSync(dir).filter((name) => name.endsWith('.js') && !name.endsWith('-bundle.js') && !own.includes(name)
    && /\.name \|\| \w+\??\.aiTitle/.test(fs.readFileSync(path.join(dir, name), 'utf8')));
  assert.deepEqual(found, [], 'SessionChains.nameOf(session) is what the list says');
});

test('page: the name of a row is let go of when the row is gone: the page stays open for days', () => {
  const sessions = three();
  const { chains, fold, rows, names } = bootPage(sessions);
  let asked = 0;
  const { isOurs } = names;
  names.isOurs = (...args) => { asked++; return isOurs(...args); };
  rows();
  chains.titleOf(sessions[2]);
  const once = asked;
  rows();
  chains.titleOf(sessions[2]);
  assert.equal(asked, once, 'drawn again, it is not worked out again');
  const last = sessions.pop(); // deleted
  fold();
  sessions.push(last); // out of the bin
  fold();
  chains.titleOf(last);
  assert.ok(asked > once, 'nothing was kept of it');
});

test('page: an earlier part that runs, is open, on screen or was used later keeps its row and says which part it is; a pin alone does not', () => {
  for (const state of [{ above: ['a'] }, { open: ['a'] }, { active: 'a' }]) {
    const sessions = three();
    const page = bootPage(sessions, state);
    assert.deepEqual(page.rows(), ['a', 'c'], JSON.stringify(state));
    assert.equal(page.chains.titleOf(sessions[0]), 'Lamp');
    assert.equal(page.chains.buildMark(sessions[0]).textContent, '1 of 3');
    assert.equal(page.chains.buildMark(sessions[0]).attributes['aria-label'], 'part 1 of 3');
    assert.equal(page.chains.buildMark(sessions[2]).textContent, '3');
  }
  assert.deepEqual(bootPage(three({ a: { modified: '2026-12-20T00:00:00.000Z' } })).rows(), ['a', 'c']);
  assert.deepEqual(bootPage(three({ a: { starred: 1 }, c: { starred: 1 } })).rows(), ['c'], 'the row has the pin');
});

test('page: an earlier part that is pinned while the newest is not keeps its row, or the filter Pinned would have neither', () => {
  assert.deepEqual(bootPage(three({ a: { starred: 1 } })).rows(), ['a', 'c']);
});

test('page: what has a row of its own is told to main, which archives a row with only what is behind it', () => {
  const sessions = three();
  const page = bootPage(sessions, { above: ['a'] });
  page.rows();
  assert.deepEqual([...page.chains.ownRows('c')], ['a']);
  assert.deepEqual([...page.chains.ownRows('elsewhere')], []);
  const all = bootPage(three());
  all.rows();
  assert.deepEqual([...all.chains.ownRows('c')], []);
});

test('page: an earlier part says which part it is, with a row of its own or not: the row of the work can have the same name', () => {
  const sessions = three();
  const page = bootPage(sessions, { open: ['a'] });
  page.names.remember('b', 'Lamp 2');
  page.names.remember('c', 'Lamp 3');
  page.rows();
  assert.deepEqual(Array.from(sessions, page.chains.partText), [' (part 1 of 3)', ' (part 2 of 3)', '']);
  assert.deepEqual([sessions[0], sessions[2]].map(page.chains.titleOf), ['Lamp', 'Lamp'], 'two rows with one name');
  page.chains.setOn(false);
  page.fold();
  assert.deepEqual(Array.from(sessions, page.chains.partText), ['', '', '']);
});

test('page: switched off, every session has its row and its own name, and the parts are still listed', () => {
  const sessions = three();
  const { chains, rows, calls } = bootPage(sessions);
  chains.toggle();
  assert.deepEqual([calls, chains.isOn()], [[['set', false]], false]);
  assert.deepEqual(rows(), ['a', 'b', 'c']);
  assert.equal(chains.titleOf(sessions[2]), 'Lamp 3');
  assert.equal(chains.buildMark(sessions[2]), null);
  assert.equal(chains.menuItems(sessions[2]).length, 3);
  chains.setOn(undefined); // an answer that does not say it
  assert.equal(chains.isOn(), true);
});

test('page: what a search finds in an earlier part is found in the row, and its line opens that part', () => {
  const sessions = three({ a: { found: true }, c: { found: true } });
  const { chains, fold } = bootPage(sessions);
  assert.deepEqual([...fold(new Set(['a', 'c', 'elsewhere'])).hits], ['c', 'elsewhere']);
  const lines = chains.passages(sessions[2]);
  assert.deepEqual(Array.from(lines, (line) => [line.id, line.children[0]?.textContent]), [['c', undefined], ['a', 'Part 1: ']]);
});

test('page: the card lists the parts, the newest first, and asks for the tokens of all', () => {
  const sessions = three();
  const { chains, fold, calls } = bootPage(sessions);
  fold();
  const [head, ...buttons] = chains.partsList(sessions[2]).children;
  assert.equal(head.textContent, '3 parts, the newest first');
  assert.deepEqual(buttons.map((b) => [b.dataset.part, b.children[1].textContent]), [['c', 'Lamp 3'], ['b', 'Lamp 2'], ['a', 'Lamp']]);
  assert.deepEqual(buttons.map((b) => b.attributes['aria-current']), ['true', undefined, undefined]);
  chains.askTokens(sessions[2]);
  assert.deepEqual(calls.at(-1), ['tokens', 'a', 'b', 'c']);
});
