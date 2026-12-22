'use strict';

// The stand-in page (scripts/standin): the sidebar of a copy of public/ against
// a stubbed window.api. Only the parts that run without a browser are pinned
// here; the page itself is checked by scripts/standin/shoot.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const repo = path.join(__dirname, '..');
const standinDir = path.join(repo, 'scripts', 'standin');
const { rewriteIndex, nodeModuleRefs, refuseOut } = require('../scripts/standin/make-standin');
const { evaluate } = require('../scripts/standin/shoot');

const html = fs.readFileSync(path.join(repo, 'public', 'index.html'), 'utf8');
const stubTags = '<script src="scenarios.js"></script>\n  <script src="stub-api.js"></script>';

function scripts(page) {
  return [...page.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]);
}

test('standin: the stub is loaded after the libraries and before every app script', () => {
  const list = scripts(rewriteIndex(html, { codemirror: true }));
  const at = list.indexOf('scenarios.js');
  assert.equal(list[at + 1], 'stub-api.js');
  assert.ok(list.slice(0, at).every(s => s.startsWith('../node_modules/')));
  assert.ok(at > 0);
  assert.deepEqual(list.slice(at + 2), scripts(html).filter(s => !s.startsWith('../')));
  assert.ok(rewriteIndex(html, { codemirror: true }).includes(stubTags));
});

test('standin: the codemirror tag is dropped when the bundle was not built', () => {
  assert.ok(scripts(rewriteIndex(html, { codemirror: true })).includes('codemirror-bundle.js'));
  assert.ok(!scripts(rewriteIndex(html, { codemirror: false })).includes('codemirror-bundle.js'));
});

test('standin: every node_modules file the page names is listed, the stylesheet included', () => {
  const refs = nodeModuleRefs(html);
  assert.ok(refs.includes('node_modules/@xterm/xterm/css/xterm.css'));
  assert.ok(refs.includes('node_modules/morphdom/dist/morphdom-umd.js'));
  assert.equal(refs.length, (html.match(/(?:src|href)="\.\.\/node_modules\//g) || []).length);
});

test('standin: the output folder may not be the source, inside it, or around it', () => {
  const src = path.join('C:', 'w', 'repo');
  assert.ok(refuseOut(src, src));
  assert.ok(refuseOut(src, path.join(src, 'out')));
  assert.ok(refuseOut(src, path.join('C:', 'w')));
  assert.equal(refuseOut(src, path.join('C:', 'w', 'repo-standin')), null);
});

function loadScenarios() {
  const win = {};
  vm.runInNewContext(fs.readFileSync(path.join(standinDir, 'scenarios.js'), 'utf8'), { window: win });
  return win.STANDIN_SCENARIOS;
}

test('standin: each scenario builds sessions with unique ids, and every running id has a row', () => {
  const scenarios = loadScenarios();
  assert.deepEqual(Object.keys(scenarios).sort(), ['agents', 'badges', 'chips-18', 'closed-recent', 'collapsed-alarm',
    'contexts', 'fit-12', 'fit-15', 'fit-older', 'groups', 'held', 'marks', 'more-marks', 'scratch', 'today', 'two-windows', 'waiting-wf']);
  for (const [name, scenario] of Object.entries(scenarios)) {
    const data = scenario.build(1800000000000);
    const ids = data.projects.flatMap(p => p.sessions.map(s => s.sessionId));
    assert.equal(new Set(ids).size, ids.length, name);
    for (const id of data.active) assert.ok(ids.includes(id), `${name}: ${id} is running and has no row`);
    assert.ok(Array.isArray(scenario.expect) && scenario.expect.length > 0, name);
  }
  const today = scenarios.today.build(1800000000000);
  const older = today.projects.map(p => p.sessions.filter(s => !today.active.includes(s.sessionId)).length);
  assert.equal(today.active.length, 12);
  assert.equal(today.projects.filter(p => p.sessions.some(s => today.active.includes(s.sessionId))).length, 7);
  assert.equal(older.reduce((a, b) => a + b, 0), 300);
  assert.equal(older.filter(n => n > 0).length, 40);
});

function loadStub(hash) {
  const win = { addEventListener() {} };
  const context = {
    window: win, location: { hash }, URLSearchParams, structuredClone, setInterval: () => 0,
    clearInterval() {}, document: { addEventListener() {} },
  };
  vm.createContext(context);
  for (const file of ['scenarios.js', 'stub-api.js']) {
    vm.runInContext(fs.readFileSync(path.join(standinDir, file), 'utf8'), context);
  }
  return win;
}

test('standin: the stub answers unknown calls with null, keeps listeners, and answers what boot reads', async () => {
  const win = loadStub('#scenario=today');
  assert.equal(win.api.platform, 'win32');
  assert.equal(win.api.then, undefined);
  assert.equal(await win.api.somethingNew('x'), null);
  const seen = [];
  win.api.onCliBusyState(() => seen.push('a'));
  win.api.onCliBusyState(() => seen.push('b'));
  for (const f of win.__standin.listeners.onCliBusyState) f('id', true);
  assert.deepEqual(seen, ['a', 'b']);
  assert.equal(Object.keys(await win.api.getSetting('global')).length, 0);
  assert.equal((await win.api.getActiveSessions()).length, 12);
  const lists = await win.api.getProjectLists();
  assert.deepEqual([lists.tree.projects.length, lists.treeAll.projects.length], [0, 0]);
  assert.equal(lists.projects.length, lists.allProjects.length);
  assert.equal(Object.keys(await win.api.getSessionSignals()).length, 12);
  const tasks = await win.api.listTasksForProjects(['a', 'b']);
  assert.deepEqual(Object.keys(tasks), ['a', 'b']);
  // Each call gets its own copy, as an IPC reply is: the page mutates what it is given.
  lists.projects[0].sessions.length = 0;
  assert.ok((await win.api.getProjectLists()).projects[0].sessions.length > 0);
});

test('standin: two windows share the sessions, each owning its own half', async () => {
  const a = loadStub('#scenario=two-windows');
  const b = loadStub('#scenario=two-windows&owner=b');
  const owners = Object.values(await a.api.getSessionOwners());
  assert.equal((await a.api.getWindowInfo()).windowId, 1);
  assert.equal((await b.api.getWindowInfo()).windowId, 2);
  assert.equal(owners.filter(w => w === 1).length, 6);
  assert.equal(owners.filter(w => w === 2).length, 6);
});

test('standin: a check passes on equals, min and max, and a style check with no match fails', () => {
  assert.equal(evaluate({ check: 'count', equals: 2 }, 2), true);
  assert.equal(evaluate({ check: 'count', equals: 2 }, 3), false);
  assert.equal(evaluate({ check: 'count', min: 12 }, 12), true);
  assert.equal(evaluate({ check: 'px', min: 26, max: 32 }, 33), false);
  assert.equal(evaluate({ check: 'text', equals: 'a' }, null), false);
  assert.equal(evaluate({ check: 'css', equals: 'none' }, []), false);
  assert.equal(evaluate({ check: 'css', equals: 'none' }, ['none', 'none']), true);
  assert.equal(evaluate({ check: 'css', equals: 'none' }, ['none', 'spin']), false);
  assert.equal(evaluate({ check: 'noScroll' }, { scrollHeight: 10, clientHeight: 10 }), true);
  assert.equal(evaluate({ check: 'noScroll' }, { scrollHeight: 11, clientHeight: 10 }), false);
  assert.equal(evaluate({ check: 'count', selector: 'x' }, 1), false);
});
