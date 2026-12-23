'use strict';
// memory-index.js: what the Memory tab lists, and which files a pass reads and writes to the search index.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createMemoryIndex } = require('../memory-index');

function setup(t, overrides = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-memory-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const at = (...parts) => path.join(root, ...parts);
  const write = (parts, text, time) => {
    const file = at(...parts);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    if (time) fs.utimesSync(file, time, time);
    return file;
  };
  const project = at('work', 'dev', 'app');
  const h = {
    at, write, project,
    rows: new Map(), written: [], surfaced: [], derived: [], errors: [], hidden: new Set(),
    meta: new Map([['P-app', { projectPath: project }], ['P-none', { projectPath: null }]]),
  };
  const index = createMemoryIndex({
    claudeDir: at('claude'), projectsDir: at('claude', 'projects'),
    hiddenProjects: () => h.hidden,
    folderMeta: () => h.meta,
    deriveProjectPath: (dir) => { h.derived.push(path.basename(dir)); return null; },
    surface: (f) => h.surfaced.push(f),
    keepRows: (ids) => { const keep = new Set(ids); for (const id of h.rows.keys()) if (!keep.has(id)) h.rows.delete(id); },
    writeRows: (rows) => { for (const r of rows) { h.rows.set(r.id, r); h.written.push(r.id); } },
    log: { warn: (...a) => h.errors.push(a), error: (...a) => h.errors.push(a) },
    ...overrides,
  });
  h.reads = [];
  t.mock.method(fs.promises, 'readFile', ((real) => (file, ...rest) => { h.reads.push(file); return real.call(fs.promises, file, ...rest); })(fs.promises.readFile));
  /** What one pass read, wrote and surfaced. */
  h.during = async (run) => {
    h.reads.length = h.written.length = h.surfaced.length = 0;
    const result = await run();
    return { result, reads: [...h.reads].sort(), written: [...h.written].sort(), surfaced: [...h.surfaced].sort() };
  };
  return { h, index };
}

test('a project on a share that does not answer: only what Claude Code keeps itself is read', async (t) => {
  const { h, index } = setup(t, { reachable: async () => [] });
  h.write(['work', 'dev', 'app', 'CLAUDE.md'], 'in the project');
  h.write(['claude', 'projects', 'P-app', 'memory', 'MEMORY.md'], 'memory');
  const { reads } = await h.during(() => index.list());
  assert.deepEqual(reads, [h.at('claude', 'projects', 'P-app', 'memory', 'MEMORY.md')]);
});

test('all projects are asked for at once, so that a silent share is waited for once', async (t) => {
  const asked = [];
  const { h, index } = setup(t, { reachable: async (paths) => { asked.push([...paths].sort()); return paths.filter((p) => p !== 'S:\\one'); } });
  h.meta = new Map([['P-one', { projectPath: 'S:\\one' }], ['P-app', { projectPath: h.project }], ['P-none', { projectPath: null }]]);
  for (const folder of h.meta.keys()) fs.mkdirSync(h.at('claude', 'projects', folder), { recursive: true });
  const file = h.write(['work', 'dev', 'app', 'CLAUDE.md'], 'in the project');
  const { reads } = await h.during(() => index.list());
  assert.deepEqual([asked, reads], [[[h.project, 'S:\\one'].sort()], [file]]);
});

test('the list has every place a memory file can be, the project changed last first, and no empty file', async (t) => {
  const { h, index } = setup(t);
  const old = new Date('2026-01-01T00:00:00Z');
  const recent = new Date('2026-02-01T00:00:00Z');
  h.write(['claude', 'CLAUDE.md'], 'global rules', old);
  h.write(['claude', 'projects', 'P-none', 'memory', 'note.md'], 'a note', recent);
  h.write(['claude', 'projects', 'P-none', 'other', 'deep.md'], 'not a memory file');
  h.write(['claude', 'projects', '-x-new', 'a.md'], 'not in the session index yet', old);
  h.write(['claude', 'projects', '.git', 'a.md'], 'no project');
  h.write(['claude', 'projects', 'P-app', 'home.md'], 'home', old);
  h.write(['claude', 'projects', 'P-app', 'memory', 'MEMORY.md'], 'memory', old);
  h.write(['claude', 'projects', 'P-app', 'memory', 'blank.md'], ' \n ', recent);
  h.write(['work', 'dev', 'app', 'CLAUDE.md'], 'project rules', old);
  h.write(['work', 'dev', 'app', '.claude', 'x.md'], 'x', old);
  h.write(['work', 'dev', 'app', '.claude', 'commands', 'go.md'], 'go', new Date('2026-01-15T00:00:00Z'));

  const list = await index.list();
  assert.deepEqual(list.global.files, [
    { filename: 'CLAUDE.md', filePath: h.at('claude', 'CLAUDE.md'), modified: old.toISOString(), displayPath: '~/.claude' }]);
  assert.deepEqual(list.projects.map((p) => [p.folder, p.projectPath, p.shortName]), [
    ['P-none', '', 'P/none'], ['P-app', h.project, 'dev/app'], ['-x-new', '', 'x/new']]);
  assert.deepEqual(list.projects[1].files.map((f) => [f.filename, f.displayPath, f.source]), [
    ['home.md', '~/.claude', 'claude-home'], ['MEMORY.md', '~/.claude', 'claude-home'],
    ['CLAUDE.md', 'dev/app/', 'project'], ['x.md', 'dev/app/.claude/', 'project'], ['go.md', 'dev/app/.claude/commands/', 'project']]);
  assert.deepEqual(h.derived, ['-x-new'], 'a transcript is opened only for a folder the session index does not have');

  const files = [...list.global.files, ...list.projects.flatMap((p) => p.files)].map((f) => f.filePath).sort();
  assert.deepEqual([...h.surfaced].sort(), files, 'what is listed may be read and saved, nothing else');
  assert.deepEqual([...h.rows.keys()].sort(), files);
  assert.deepEqual(h.rows.get(path.join(h.project, 'CLAUDE.md')),
    { id: path.join(h.project, 'CLAUDE.md'), type: 'memory', folder: null, title: 'dev/app CLAUDE.md', body: 'project rules' });
});

test('a later pass reads and writes only files that are new or changed, and drops the rows of files that are gone', async (t) => {
  const { h, index } = setup(t);
  const memory = (name) => ['claude', 'projects', 'P-app', 'memory', name];
  for (let i = 0; i < 12; i++) h.write(memory(`n${i}.md`), `note ${i}`);
  h.write(memory('blank.md'), '\n');
  assert.equal((await h.during(index.refresh)).reads.length, 13);

  const idle = await h.during(index.refresh);
  assert.deepEqual([idle.reads, idle.written, idle.surfaced], [[], [], []]);
  const tab = await h.during(index.list);
  assert.deepEqual([tab.reads, tab.written, tab.surfaced.length], [[], [], 12], 'the tab gets, and may save, every file');
  assert.equal(tab.result.projects[0].files.length, 12);

  const changed = h.write(memory('n1.md'), 'note 1, longer');
  const added = h.write(memory('new.md'), 'new');
  const emptied = h.write(memory('n2.md'), '');
  const filled = h.write(memory('blank.md'), 'words');
  fs.unlinkSync(h.at(...memory('n3.md')));
  const after = await h.during(index.refresh);
  assert.deepEqual(after.reads, [changed, added, emptied, filled].sort());
  assert.deepEqual(after.written, [changed, added, filled].sort());
  assert.deepEqual(after.surfaced, [changed, added, filled].sort());
  assert.equal(h.rows.get(changed).body, 'note 1, longer');
  assert.equal(h.rows.size, 12);
  assert.ok(!h.rows.has(emptied) && !h.rows.has(h.at(...memory('n3.md'))));

  h.write(memory('n3.md'), 'note 3');
  assert.deepEqual((await h.during(index.refresh)).written, [h.at(...memory('n3.md'))], 'a file that comes back is indexed again');
});

test('a hidden project leaves the list and the index, and comes back; a new project path renames its rows', async (t) => {
  const { h, index } = setup(t);
  const file = h.write(['claude', 'projects', 'P-app', 'a.md'], 'text');
  await index.refresh();
  h.hidden = new Set([h.project]);
  assert.deepEqual((await index.list()).projects, []);
  assert.equal(h.rows.size, 0);
  h.hidden = new Set();
  await index.refresh();
  assert.equal(h.rows.get(file).title, 'dev/app a.md');
  h.meta.set('P-app', { projectPath: h.at('work', 'dev', 'renamed') });
  await index.refresh();
  assert.equal(h.rows.get(file).title, 'dev/renamed a.md');
});

test('what the sidebar takes for hidden is hidden here too: other upper and lower case on Windows, and a worktree of a hidden project', async (t) => {
  const { h, index } = setup(t);
  const worktree = path.join(h.project, '.claude', 'worktrees', 'w1');
  h.write(['claude', 'projects', 'P-app', 'a.md'], 'text');
  h.write(['claude', 'projects', 'P-tree', 'a.md'], 'text');
  h.meta = new Map([['P-app', { projectPath: h.project }], ['P-tree', { projectPath: worktree }]]);
  h.hidden = new Set([process.platform === 'win32' ? h.project.toUpperCase() : h.project]);
  assert.deepEqual((await index.list()).projects, []);
  assert.equal(h.rows.size, 0);
});

test('rows that could not be written are written by the next pass, and the list is answered all the same', async (t) => {
  let broken = true;
  const rows = [];
  const { h, index } = setup(t, { writeRows: (batch) => { if (broken) throw new Error('database is locked'); rows.push(...batch); } });
  h.write(['claude', 'a.md'], 'text');
  assert.equal((await index.list()).global.files.length, 1);
  assert.match(String(h.errors), /database is locked/);
  broken = false;
  await index.refresh();
  assert.equal(rows.length, 1);
});

test('a call during a pass gets one that starts after it, shared by all such calls', async (t) => {
  let passes = 0;
  const { h, index } = setup(t, { hiddenProjects: () => { passes++; return new Set(); } });
  h.write(['claude', 'projects', 'P-app', 'a.md'], 'one');
  const first = index.refresh();
  while (passes === 0) await new Promise(setImmediate);
  h.write(['claude', 'projects', 'P-app', 'b.md'], 'two');
  const [, list] = await Promise.all([index.refresh(), index.list(), index.refresh()]);
  await first;
  assert.equal(list.projects[0].files.length, 2);
  assert.equal(passes, 2);
});

test('nothing is written after close, and a failing pass neither rejects refresh nor stops the next one', async (t) => {
  let fail = true;
  const { h, index } = setup(t, { folderMeta: () => { if (fail) throw new Error('no database'); return h.meta; } });
  h.write(['claude', 'a.md'], 'text');
  await index.refresh();
  assert.match(String(h.errors), /no database/);
  await assert.rejects(index.list(), /no database/);
  fail = false;
  assert.equal((await index.list()).global.files.length, 1);

  h.write(['claude', 'b.md'], 'text');
  const running = h.during(index.refresh);
  index.close();
  assert.deepEqual((await running).written, []);
});

test('a skill goes by the name of its folder, the ones of the user and of a project, and is found by it', async (t) => {
  const { h, index } = setup(t);
  h.write(['claude', 'skills', 'tides', 'SKILL.md'], 'when is high tide');
  h.write(['claude', 'skills', 'tides', 'notes.md'], 'not the skill itself');
  h.write(['claude', 'skills', 'empty', 'readme.txt'], 'no skill');
  const own = h.write(['work', 'dev', 'app', '.claude', 'skills', 'paint', 'SKILL.md'], 'how to paint');
  h.write(['claude', 'projects', 'P-app', 'home.md'], 'home');
  const { global: { files }, projects } = await index.list();
  assert.deepEqual(files.map((f) => [f.name, f.filename, f.displayPath]), [['tides', 'SKILL.md', '~/.claude/skills/tides/']]);
  assert.deepEqual(projects[0].files.map((f) => [f.name, f.filename, f.displayPath, f.source]),
    [[undefined, 'home.md', '~/.claude', 'claude-home'], ['paint', 'SKILL.md', 'dev/app/.claude/skills/paint/', 'project']]);
  assert.ok(h.surfaced.includes(own), 'it may be read and saved');
  assert.equal(h.rows.get(own).title, 'dev/app paint SKILL.md');
});

test('the end of each pass is told, also of one that failed, and the list does not wait for what comes of it', async (t) => {
  let passes = 0;
  const { h, index } = setup(t, { passed: () => { passes++; return new Promise(() => {}); }, folderMeta: () => { if (passes === 1) throw new Error('no database'); return h.meta; } });
  h.write(['claude', 'a.md'], 'text');
  assert.equal((await index.list()).global.files.length, 1);
  await assert.rejects(index.list());
  assert.equal(passes, 2);
});
