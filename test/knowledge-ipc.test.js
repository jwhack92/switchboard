'use strict';
// The channels of the knowledge folders (knowledge-ipc.js): what the page can ask for, and that the
// list of folders changes only through the folder picker of main.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { registerKnowledgeIpc, KNOWLEDGE_FOLDERS } = require('../knowledge-ipc');
const { cut, load } = require('../test-support/source-cut');

function setup(t, { stored = [], pick = null } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-kipc-'));
  t.after(() => { h.knowledge.close(); fs.rmSync(root, { recursive: true, force: true }); });
  const channels = {};
  const h = { asked: [], hits: {},
    root, settings: new Map([[KNOWLEDGE_FOLDERS, stored]]), sent: [], pick, rows: [],
    at: (...parts) => path.join(root, ...parts),
    ask: (channel, ...args) => channels[channel]({ sender: 1 }, ...args),
  };
  h.knowledge = registerKnowledgeIpc({
    ipcMain: { handle: (channel, fn) => { channels[channel] = fn; } },
    dialog: { showOpenDialog: async (win, options) => { h.dialog = [win, options]; return h.pick ? { canceled: false, filePaths: [h.pick] } : { canceled: true, filePaths: [] }; } },
    registry: { windowOf: () => 'window', broadcast: (...args) => h.sent.push(args) },
    log: { warn() {}, error: (...args) => { throw new Error(args.join(' ')); }, info() {} },
    claudeDir: h.at('.claude'),
    projectName: () => 'app',
    getSetting: (key) => h.settings.get(key) ?? null,
    setSetting: (key, value) => h.settings.set(key, value),
    entryIds: () => [], deleteRows() {}, writeRows: (rows) => h.rows.push(...rows),
    searchFew: (type, query, titleOnly) => { h.asked.push([type, query, titleOnly]); return { ids: h.hits[type] || [], lines: {}, words: ['red'], ...h.more?.[type] }; },
    findRows: (type, words, options) => { h.asked.push([type, words, options]); return h.hits[type] || []; },
  });
  fs.mkdirSync(h.at('notes'));
  fs.writeFileSync(h.at('notes', 'a.md'), '# A\n[[b]] [[none]]');
  fs.writeFileSync(h.at('notes', 'b.md'), '# B');
  return h;
}

test('a folder is added with the picker of main, once, and removed again', async (t) => {
  const h = setup(t);
  assert.deepEqual((await h.ask('get-knowledge-folders')).folders, []);
  assert.deepEqual(await h.ask('add-knowledge-folder', h.at('notes')), { ok: true, folders: [] }, 'canceled, whatever path the page names');
  h.pick = h.at('notes');
  const added = await h.ask('add-knowledge-folder');
  assert.equal(h.dialog[0], 'window');
  assert.deepEqual(h.settings.get(KNOWLEDGE_FOLDERS), [h.at('notes')]);
  assert.deepEqual(added.folders.map((f) => [f.path, f.state]), [[h.at('notes'), 'loading']]);
  await h.knowledge.settled();
  assert.deepEqual((await h.ask('get-knowledge-folders')).folders.map((f) => [f.state, f.count]), [['ok', 2]]);
  assert.ok(h.sent.some(([channel]) => channel === 'notes-changed'));
  assert.match((await h.ask('add-knowledge-folder')).error, /already/);
  h.pick = h.at('.claude', 'projects');
  fs.mkdirSync(h.pick, { recursive: true });
  assert.match((await h.ask('add-knowledge-folder')).error, /Claude/);
  assert.equal(h.settings.get(KNOWLEDGE_FOLDERS).length, 1);
  assert.deepEqual((await h.ask('remove-knowledge-folder', h.at('notes'))).folders, []);
  assert.deepEqual(h.settings.get(KNOWLEDGE_FOLDERS), []);
  assert.equal((await h.ask('get-notes')).folders.length, 0);
});

test('a removed folder comes back at its place, and no folder that was not removed', async (t) => {
  const [a, b] = [path.join(os.tmpdir(), 'sb-one'), path.join(os.tmpdir(), 'sb-two')];
  const h = setup(t, { stored: [a, b] });
  h.settings.set('askNotes', { folder: a, toolFolders: [a, b], isAuto: false });
  await h.ask('remove-knowledge-folder', a);
  assert.deepEqual(h.settings.get('askNotes'), { folder: a, toolFolders: [b], isAuto: false }, 'its search tool has to be allowed again');
  await h.ask('remove-knowledge-folder', '/etc');
  for (const wrong of ['/etc', null, 7]) assert.equal((await h.ask('put-back-knowledge-folder', wrong)).ok, false);
  assert.deepEqual(h.settings.get(KNOWLEDGE_FOLDERS), [b]);
  assert.equal((await h.ask('put-back-knowledge-folder', a)).ok, true);
  assert.deepEqual(h.settings.get(KNOWLEDGE_FOLDERS), [a, b]);
  assert.match((await h.ask('put-back-knowledge-folder', a)).error, /already in the list/, 'once');
});

test('a missing folder is said in Settings; a damaged setting is no folder', async (t) => {
  const h = setup(t, { stored: [null, 5, 'relative', '', path.join(os.tmpdir(), 'sb-not-there')] });
  await h.knowledge.refresh();
  assert.deepEqual((await h.ask('get-knowledge-folders')).folders.map((f) => [f.path, f.state]), [[path.join(os.tmpdir(), 'sb-not-there'), 'missing']]);
  const odd = setup(t, { stored: 'text' });
  assert.deepEqual((await odd.ask('get-notes')).folders, []);
});

test('note-links: targets for the links asked for, and what links here', async (t) => {
  const h = setup(t);
  h.pick = h.at('notes');
  await h.ask('add-knowledge-folder');
  await h.knowledge.settled();
  const [a, b] = [h.at('notes', 'a.md'), h.at('notes', 'b.md')];
  const of = await h.ask('note-links', a, ['n:b', 'n:none', 7]);
  assert.deepEqual(of.links.map(([key, targets]) => [key, targets.map((n) => n.path)]), [['n:b', [b]], ['n:none', []]]);
  assert.deepEqual([of.known, of.reading, of.backlinks], [true, false, []]);
  assert.deepEqual((await h.ask('note-links', b, [])).backlinks.map((n) => n.title), ['A']);
  const strange = await h.ask('note-links', '/etc/passwd', ['n:b']);
  assert.deepEqual([strange.known, strange.links, strange.backlinks], [false, [['n:b', []]], []]);
  assert.deepEqual((await h.ask('note-links', null, 'x')).links, []);
  assert.equal((await h.ask('read-note', a)).content, '# A\n[[b]] [[none]]');
  assert.equal((await h.ask('read-note', h.at('notes', '..', 'x.md'))).ok, false);
});

test('search-notes: each note once, only what is listed, the first of every source', async (t) => {
  const h = setup(t);
  h.pick = h.at('notes');
  await h.ask('add-knowledge-folder');
  await h.knowledge.settled();
  const [a, b] = [h.at('notes', 'a.md'), h.at('notes', 'b.md')];
  h.knowledge.memoryRows([{ id: '/m.md', title: 'app m.md', body: 'x' }]);
  h.hits = { memory: ['/m.md', '/hidden.md'], kb: [`${b}\u001f1`, b, a, '/gone.md'] };
  const found = await h.ask('search-notes', 'Red boat', 1);
  assert.deepEqual(h.asked, [['memory', 'Red boat', true], ['plan', 'Red boat', true], ...['kb', 'handoff'].map((type) => [type, ['red', 'boat'], { titleOnly: true }])]);
  assert.deepEqual([found.ids, found.count, found.top.map((n) => n.path), found.reading], [['/m.md', b, a], 3, ['/m.md', b, a], false]);
  for (const odd of ['', '  ', null, 5]) assert.equal((await h.ask('search-notes', odd)).count, 0);
  assert.equal(h.asked.length, 4);
});

test('search-notes: where an agent file matches is handed on, and other words than the typed ones only when nothing has those', async (t) => {
  const h = setup(t);
  h.pick = h.at('notes');
  await h.ask('add-knowledge-folder');
  await h.knowledge.settled();
  h.knowledge.memoryRows([{ id: '/m.md', title: 'app m.md', body: 'x' }]);
  h.hits = { memory: ['/m.md'] };
  h.more = { memory: { lines: { '/m.md': { snippet: 'a red boat' } }, words: ['boat'], instead: ['boat'] } };
  const alone = await h.ask('search-notes', 'the baot');
  assert.deepEqual([alone.ids, alone.lines, alone.words, alone.instead], [['/m.md'], { '/m.md': { snippet: 'a red boat' } }, ['boat'], ['boat']]);
  assert.deepEqual(h.asked.at(-1)[1], ['baot'], 'the words that only join others are not asked for');
  h.hits.kb = [h.at('notes', 'a.md')];
  const both = await h.ask('search-notes', 'baot');
  assert.deepEqual([both.ids, both.lines, both.words, both.instead], [[h.at('notes', 'a.md')], {}, ['baot'], undefined]);
  await h.ask('search-notes', 'x'.repeat(50000));
  assert.equal(h.asked.at(-3)[1].length, 10000);
});

test('search-notes: a plan is found by its path and with its title, at the place where it matches', async (t) => {
  const h = setup(t);
  fs.mkdirSync(h.at('.claude', 'plans'), { recursive: true });
  const plan = h.at('.claude', 'plans', 'calm-red-boat.md');
  fs.writeFileSync(plan, '# Build a pier');
  h.hits = { plan: ['calm-red-boat.md', 'deleted.md'] };
  h.more = { plan: { lines: { 'calm-red-boat.md': { snippet: 'a pier' } }, words: ['pier'] } };
  const found = await h.ask('search-notes', 'pier');
  assert.deepEqual([found.ids, found.lines, found.words], [[plan], { [plan]: { snippet: 'a pier' } }, ['pier']]);
  assert.deepEqual([h.rows.map((row) => [row.id, row.title]), found.reading], [[['calm-red-boat.md', 'Build a pier']], true], 'written before the search looks, though nothing asked for the plans');
  assert.deepEqual(found.top, [{ kind: 'plan', path: plan, title: 'Build a pier', where: 'Plans' }]);
});

test('search-notes: two kinds that were searched for other words are listed for the same ones only', async (t) => {
  const h = setup(t);
  h.pick = h.at('notes');
  await h.ask('add-knowledge-folder');
  await h.knowledge.settled();
  const plan = h.at('.claude', 'plans', 'p.md');
  h.knowledge.memoryRows([{ id: '/m.md', title: 'app m.md', body: 'x' }]);
  fs.mkdirSync(path.dirname(plan), { recursive: true });
  fs.writeFileSync(plan, '# P');
  h.hits = { memory: ['/m.md'], plan: ['p.md'] };
  const other = (word) => ({ words: [word], instead: [word] });
  const ids = async (more, hits = {}) => {
    h.more = more;
    h.hits = { memory: ['/m.md'], plan: ['p.md'], ...hits };
    const { ids: found, instead } = await h.ask('search-notes', 'baot');
    return [found, instead];
  };
  assert.deepEqual(await ids({ memory: other('boat'), plan: other('boat') }), [['/m.md', plan], ['boat']]);
  assert.deepEqual(await ids({ memory: other('boat'), plan: other('coat') }), [['/m.md'], ['boat']]);
  assert.deepEqual(await ids({ memory: other('boat') }), [[plan], undefined], 'the plan has the words as they were typed');
  assert.deepEqual(await ids({ plan: other('boat') }, { memory: [] }), [[plan], ['boat']]);
});

test('notes-graph: the notes and links for the picture, and whether more are being read', async (t) => {
  const h = setup(t, { stored: [] });
  h.pick = h.at('notes');
  await h.ask('add-knowledge-folder');
  assert.equal((await h.ask('notes-graph')).reading, true);
  await h.knowledge.settled();
  const graph = await h.ask('notes-graph');
  // The notes come in the order in which their files were read, and a link names both ends by their places.
  const names = [...graph.notes.map((n) => n.title), ...graph.missing];
  const links = graph.links.flatMap((from, i) => (i % 2 ? [] : [`${names[from]} -> ${names[graph.links[i + 1]]}`]));
  assert.deepEqual([graph.reading, graph.folders, graph.notes.map((n) => n.title).sort(), graph.missing, links.sort()], [false, ['notes'], ['A', 'B'], ['none'], ['A -> B', 'A -> none']]);
});

// --- The parts of main.js ---

test('main.js: the page can neither write the list of folders as a setting nor save one of their files', () => {
  const settings = new Map();
  const channels = {};
  const ASK_NOTES = 'askNotes';
  const block = cut('main.js', '// Main alone writes the list of knowledge folders', '// --- IPC: project order ---');
  load(block, {
    file: 'main.js',
    globals: {
      ipcMain: { handle: (channel, fn) => { channels[channel] = fn; } },
      KNOWLEDGE_FOLDERS, ASK_NOTES,
      setSetting: (key, value) => settings.set(key, value), deleteSetting: (key) => settings.delete(key),
      mergeSetting: (key, patch) => { settings.set(key, patch); return patch; },
      sessionOutside: { settingsSaved() {} }, registry: { broadcast() {} }, taskbar: { update() {} }, sessionSignals: { snapshot() {} },
      ...Object.fromEntries(['keepAwake', 'sessionKeep', 'appLook', 'fromAnywhere', 'planUse', 'linkAgain', 'pullChecks', 'cardTexts'].map((name) => [name, { settingsSaved() {} }])),
    },
  });
  settings.set(KNOWLEDGE_FOLDERS, ['/a']);
  assert.equal(channels['set-setting'](null, KNOWLEDGE_FOLDERS, ['/']).ok, false);
  assert.equal(channels['set-setting'](null, [KNOWLEDGE_FOLDERS], ['/']).ok, false);
  assert.equal(channels['merge-setting'](null, KNOWLEDGE_FOLDERS, { 0: '/' }).ok, false);
  assert.equal(channels['set-setting'](null, ASK_NOTES, { toolFolders: ['/'] }).ok, false, 'nor which folder has its search tool run');
  assert.equal(channels['merge-setting'](null, [ASK_NOTES], { toolFolders: ['/'] }).ok, false);
  assert.equal(settings.has(ASK_NOTES), false);
  assert.equal(channels['delete-setting'], undefined, 'nor is there a way to delete it');
  assert.deepEqual(settings.get(KNOWLEDGE_FOLDERS), ['/a']);
  assert.equal(channels['set-setting'](null, 'other', 1).ok, true);
  assert.equal(channels['merge-setting'](null, 'global', { a: 1 }).ok, true);
});

test('no file of these sources is handed to a list of what may be saved', () => {
  for (const file of ['knowledge-ipc.js', 'knowledge-index.js', 'knowledge-scan.js', 'link-index.js', 'ask-notes-ipc.js', 'ask-notes-find.js', 'ask-notes-answer.js', 'ask-notes-text.js']) {
    const src = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
    assert.doesNotMatch(src, /memoryPaths|panelPaths|\.surface\(|writeFile|saveTextFile/, file);
  }
  const wiring = cut('main.js', '// --- IPC: knowledge folders', '// --- IPC: get-memories ---');
  assert.doesNotMatch(wiring, /memoryPaths|panelPaths|surface/);
});
