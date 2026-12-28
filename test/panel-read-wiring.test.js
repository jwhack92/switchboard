'use strict';
// main.js's read-file-for-panel, cut out and run: a read makes the path savable
// unless the window says it only views the file.

const test = require('node:test');
const assert = require('node:assert/strict');

const { cut, load } = require('../test-support/source-cut');

const folderAccess = { mustAnswer: async () => {} };
const block = cut('main.js', "ipcMain.handle('read-file-for-panel'", '// Containment (audit prerequisite S3)');

async function read(options, extra = {}) {
  const handlers = {};
  const surfaced = [];
  const readPaths = [];
  load(block, { file: 'main.js', globals: {
    ipcMain: { handle: (name, fn) => { handlers[name] = fn; } },
    readPreviewFile: filePath => { readPaths.push(filePath); return { filePath, content: 'text' }; },
    panelPaths: { surface: filePath => surfaced.push(filePath) },
    folderAccess,
    ...extra,
  } });
  const args = options === undefined ? ['/work/a.md'] : ['/work/a.md', options];
  const result = await handlers['read-file-for-panel']({}, ...args);
  return { result: { ...result }, surfaced, readPaths };
}

test('a view reads and does not surface', async () => {
  const { result, surfaced, readPaths } = await read({ view: true });
  assert.deepEqual(result, { ok: true, filePath: '/work/a.md', content: 'text' });
  assert.deepEqual(readPaths, ['/work/a.md']);
  assert.deepEqual(surfaced, []);
});

test('anything else surfaces as before', async () => {
  for (const options of [undefined, null, {}, { view: 'yes' }, { view: 1 }, { view: false }, 'view']) {
    const { result, surfaced } = await read(options);
    assert.equal(result.ok, true, JSON.stringify(options));
    assert.deepEqual(surfaced, ['/work/a.md'], JSON.stringify(options));
  }
});

test('only asText: true asks for the source, and the path can be saved', async () => {
  for (const [options, wanted] of [[undefined, false], [{ asText: 'yes' }, false], [{ asText: true }, true]]) {
    let asked;
    const { surfaced } = await read(options, { readPreviewFile: (filePath, _root, how) => { asked = how.asText; return { filePath }; } });
    assert.equal(asked, wanted);
    assert.deepEqual(surfaced, ['/work/a.md']);
  }
});

test('the end of a long file is shown but cannot be saved over the whole', async () => {
  const { result, surfaced } = await read(undefined, { readPreviewFile: filePath => ({ filePath, content: 'end', tail: { size: 3e6 } }) });
  assert.equal(result.ok, true);
  assert.deepEqual(surfaced, []);
});

test('the preload passes the options on', () => {
  assert.match(cut('preload.js', 'readFileForPanel:', 'saveFileForPanel:'),
    /readFileForPanel: \(filePath, options\) => ipcRenderer\.invoke\('read-file-for-panel', filePath, options\)/);
});

// ── save-file-for-panel ─────────────────────────────────────────────

const saveBlock = cut('main.js', "ipcMain.handle('save-file-for-panel'", '// ── File Watching (for viewer panels)');

async function save(filePath, content, { allowed = [], exists = true, base, repo, onScreen } = {}) {
  const handlers = {};
  const written = [];
  const warned = [];
  load(saveBlock, { file: 'main.js', globals: {
    ipcMain: { handle: (name, fn) => { handlers[name] = fn; } },
    path: { resolve: one => `/resolved${one}` },
    fs: { existsSync: () => exists },
    saveTextFile: (...args) => { written.push(args); return { ok: true }; },
    log: { warn: message => warned.push(message) },
    panelPaths: { allows: one => allowed.includes(one) },
    folderTold: { after: (handler) => handler },
    folderAccess, projects: { mustBeOnScreen: onScreen },
  } });
  return { result: { ...await handlers['save-file-for-panel']({}, filePath, content, base, repo) }, written, warned };
}

test('a save to a path main never opened is refused and writes nothing', async () => {
  const { result, written, warned } = await save('/work/other.md', 'x', { allowed: ['/resolved/work/a.md', '/work/other.md'] });
  assert.equal(result.ok, false);
  assert.match(result.error, /only files that it has opened/);
  assert.deepEqual(written, []);
  assert.equal(warned.length, 1);
});

test('a save from the changes of a folder is refused once Git answers for another folder, and for no other reason', async () => {
  const more = { allowed: ['/resolved/work/a.md'], repo: { projectId: 'folder:/work', folderPath: '/work' } };
  const asked = [];
  const gone = await save('/work/a.md', 'x', { ...more, onScreen: async (...args) => { asked.push(args); throw Object.assign(new Error('its .git is missing'), { code: 'NOT_OWN' }); } });
  assert.deepEqual([gone.result, gone.written, asked], [{ ok: false, error: 'its .git is missing' }, [], [['folder:/work', '/work']]]);
  assert.equal((await save('/work/a.md', 'x', { ...more, onScreen: async () => {} })).written.length, 1);
  assert.equal((await save('/work/a.md', 'x', { ...more, onScreen: async () => { throw new Error('This project is not there any more.'); } })).written.length, 1, 'what was typed is not lost over that');
});

test('a save to a file main opened writes the resolved path; one that is gone, or no text, does not', async () => {
  const allowed = ['/resolved/work/a.md'];
  const { result, written } = await save('/work/a.md', 'new', { allowed, base: 'old' });
  assert.deepEqual(result, { ok: true });
  assert.deepEqual(written, [['/resolved/work/a.md', 'new', 'old']]);
  for (const [content, exists] of [['new', false], [undefined, true]]) {
    const refused = await save('/work/a.md', content, { allowed, exists });
    assert.equal(refused.result.ok, false);
    assert.deepEqual(refused.written, []);
  }
});
