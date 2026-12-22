const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createThreadHost } = require('../test-support/thread-host');
const { createSavedPrompts, registerSavedPromptsIpc } = require('../saved-prompts');
const { toMarkdown, fromMarkdown } = require('../saved-prompts-file');
const { buildLaunchArgs } = require('../harnesses/claude');

// saved-prompts.js: the list, its Markdown file and its channel. The database
// is a stand-in; the last test runs the real one.

function setup() {
  let rows = [];
  let n = 0;
  const db = {
    listSavedPrompts: () => rows.map((r) => ({ ...r })).sort((a, b) => a.sortOrder - b.sortOrder),
    putSavedPrompts: (list) => { for (const r of list) rows = [...rows.filter((o) => o.id !== r.id), { ...r }]; },
    deleteSavedPrompt: (id) => { rows = rows.filter((r) => r.id !== id); },
  };
  const prompts = createSavedPrompts({ db, now: () => `t${++n}`, newId: () => `id${++n}` });
  const names = () => prompts.list().map((p) => p.name);
  const add = (name, projectPath = null, text = `text of ${name}`) => prompts.save({ name, text, projectPath }).id;
  return { db, prompts, names, add };
}

test('add, edit, copy: names are one line, texts keep theirs', () => {
  const { prompts, names, add } = setup();
  const id = add(' My\nreview ', 'C:\\w\\harbor\\', 'one\r\ntwo\x1b\n\n');
  const [made] = prompts.list();
  assert.deepEqual([made.name, made.text, made.projectPath], ['My review', 'one\ntwo', 'C:\\w\\harbor']);
  add('last');
  prompts.duplicate(id);
  assert.deepEqual(names(), ['My review', 'My review (copy)', 'last']);
  prompts.save({ id, was: made.modified, name: 'Review', text: 'x' });
  assert.deepEqual(names(), ['Review', 'My review (copy)', 'last']);
  assert.throws(() => prompts.save({ name: ' ', text: 'x' }), /name/);
  assert.throws(() => prompts.save({ name: 'x', text: ' \n' }), /empty/);
  assert.throws(() => prompts.save({ name: 'x', text: 'x'.repeat(100001) }), /100000/);
});

test('an edit does not overwrite one from another window, nor bring back a deleted prompt', () => {
  const { prompts, add } = setup();
  const id = add('a');
  const { modified } = prompts.list()[0];
  prompts.save({ id, was: modified, name: 'a', text: 'theirs' });
  assert.throws(() => prompts.save({ id, was: modified, name: 'a', text: 'mine' }), /another window/);
  assert.equal(prompts.list()[0].text, 'theirs');
  prompts.remove(id);
  assert.throws(() => prompts.save({ id, was: modified, name: 'a', text: 'mine' }), /deleted/);
});

test('order: one step among the prompts of the same project', () => {
  const { prompts, names, add } = setup();
  const a = add('a');
  add('p1', '/w/p');
  const b = add('b');
  add('p2', '/w/p');
  prompts.move(b, -1);
  assert.deepEqual(names(), ['b', 'p1', 'a', 'p2']);
  assert.equal(prompts.move(b, -1).moved, false);
  prompts.move(a, 1);
  assert.deepEqual(names(), ['b', 'p1', 'a', 'p2']);
});

test('delete and undo: back in its place, once', () => {
  const { prompts, names, add } = setup();
  const ids = ['a', 'b', 'c'].map((n) => add(n));
  prompts.remove(ids[1]);
  prompts.remove(ids[2]);
  prompts.restore(ids[1]);
  assert.deepEqual(names(), ['a', 'b']);
  prompts.restore(ids[2]);
  prompts.move(ids[2], -1);
  prompts.remove(ids[2]);
  prompts.restore(ids[2]);
  assert.deepEqual(names(), ['a', 'c', 'b']);
  assert.throws(() => prompts.restore(ids[2]), /brought back/);
  assert.equal(prompts.remove('none').gone, true);
});

test('the file gives back what went in, whatever is in the texts', () => {
  const list = [
    { name: 'Plain', text: 'one\n\n  two', projectPath: null },
    { name: 'C# review #', text: '## Not a name\n```js\nx\n```\n````', projectPath: 'C:\\w\\my app' },
    { name: 'Blank ends', text: '\n\nx\n~~~', projectPath: '/w/p' },
    { name: 'Looks like one', text: 'Project: /etc\nx', projectPath: null },
  ];
  assert.deepEqual(fromMarkdown(toMarkdown(list)), { prompts: list, unread: [] });
  assert.deepEqual(fromMarkdown('\ufeff' + toMarkdown(list).replace(/\n/g, '\r\n')).prompts, list, 'after an editor on Windows');
});

test('a file written by hand', () => {
  const { prompts, unread } = fromMarkdown('# Mine\nintro\n## A\n\nfirst\n\n### part\nlast\n\n## B\n```sh\n## no name\n```\nand run it\n## Empty\n\n## C\nProject: /w/p\n```\nnever closed');
  assert.deepEqual(prompts, [
    { name: 'A', text: 'first\n\n### part\nlast', projectPath: null },
    { name: 'B', text: '```sh\n## no name\n```\nand run it', projectPath: null },
    { name: 'C', text: 'never closed', projectPath: '/w/p' },
  ]);
  assert.deepEqual(unread, ['Empty']);
});

test('import adds what is new and touches nothing else', () => {
  const { prompts, names, add } = setup();
  add('a');
  const file = prompts.exportText() + '\n## b\nnew\n\n## b\nnew\n';
  assert.deepEqual(prompts.importText(file), { added: 1, skipped: 2, unread: [] });
  assert.deepEqual(names(), ['a', 'b']);
  assert.throws(() => prompts.importText('just some text'), /no prompts in this file/);
});

test('the channel: an answer or { error }, a change told to all windows, values only when wanted', async () => {
  const { db } = setup();
  const told = [];
  const logged = [];
  const asked = [];
  let handler;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-prompts-'));
  const file = path.join(dir, 'p.md');
  let picked = file;
  registerSavedPromptsIpc({
    ipcMain: { handle: (_name, fn) => { handler = fn; } }, db,
    registry: { windowOf: () => null, broadcast: (channel) => told.push(channel) },
    dialog: { showOpenDialog: async () => ({ canceled: !picked, filePaths: [picked] }), showSaveDialog: async () => ({ canceled: !picked, filePath: picked }) },
    readClipboard: () => { asked.push('clipboard'); return 'red'; },
    branchOf: async (folder) => { asked.push(folder); if (folder.endsWith('none')) throw new Error('no repository'); return folder.endsWith('loose') ? 'HEAD' : 'main'; },
    log: { error: (...args) => logged.push(args) },
  });
  const ask = (...args) => handler({}, ...args);
  try {
    const { id } = await ask('save', { name: 'a', text: 'x' });
    assert.deepEqual(told, ['saved-prompts-changed']);
    assert.match((await ask('save', { name: '', text: 'x' })).error, /name/);
    assert.equal(told.length, 1);
    assert.deepEqual(await ask('export'), { file: 'p.md', count: 1 });
    await ask('remove', id);
    assert.equal((await ask('import')).added, 1);
    assert.equal((await ask('list')).length, 1);
    picked = null;
    assert.deepEqual([await ask('import'), await ask('export')], [{ canceled: true }, { canceled: true }]);
    assert.deepEqual(logged, []);
    for (const bad of ['constructor', 'nonsense', undefined]) assert.ok((await ask(bad)).error);

    assert.deepEqual(await ask('values', dir, []), {});
    assert.deepEqual(asked, [], 'the clipboard is not read unasked');
    assert.deepEqual(await ask('values', dir, ['branch', 'clipboard']), { branch: 'main', clipboard: 'red' });
    for (const folder of [path.join(dir, 'none'), path.join(dir, 'loose'), '', 'relative']) {
      assert.deepEqual(await ask('values', folder, ['branch']), { branch: '' }, folder);
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a first message that begins with a dash is no option of the program', () => {
  const last = (initialPrompt) => buildLaunchArgs({ sessionId: 's', isNew: true, startFresh: true, options: { initialPrompt } }).slice(-2);
  assert.deepEqual(last('--dangerously-skip-permissions'), ['--', '--dangerously-skip-permissions']);
  assert.equal(last('fix - this')[1], 'fix - this');
});

test('the real database keeps them over a restart, also one an older app made', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-prompts-db-'));
  const root = path.join(__dirname, '..');
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
  const host = createThreadHost({ execPath: require('electron'), cwd: root, env });
  const run = async (code) => {
    const r = await host.run({ code: `const db = require(${JSON.stringify(path.join(root, 'db.js'))});
      const p = require(${JSON.stringify(path.join(root, 'saved-prompts.js'))}).createSavedPrompts({ db });
      console.log(JSON.stringify((() => { ${code} })() ?? null)); db.closeDb();`, env: { ...env, SWITCHBOARD_DATA_DIR: dir } });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout.trim().split('\n').pop());
  };
  try {
    // As before this feature: the table is not there, the rest is.
    await run(`db.setSetting('global', { a: 1 }); db.closeDb();
      const D = require('better-sqlite3'); const d = new D(require('path').join(process.env.SWITCHBOARD_DATA_DIR, 'switchboard.db')); d.exec('DROP TABLE saved_prompts'); d.close();`);
    await run(`const a = p.save({ name: 'a', text: 'one\\ntwo' }).id; const b = p.save({ name: 'b', text: 'x', projectPath: '/w' }).id; const c = p.save({ name: 'c', text: 'y' }).id;
      p.move(c, -1); p.remove(b);`);
    assert.deepEqual(await run('return [db.getSetting("global").a, p.list().map((r) => [r.name, r.text, r.projectPath, r.sortOrder])]'),
      [1, [['c', 'y', null, 0], ['a', 'one\ntwo', null, 2]]]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
