'use strict';
// The dialogs of exports and imports begin in the folder of the last file (file-dialogs.js).
// Up to Electron 42 the system remembered it; since 43 they would begin in Downloads.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { fileDialogs } = require('../file-dialogs');

function setup(t, more = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-dialogs-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const h = { dir, asked: [], kept: null, warned: [], answer: null };
  const reply = async (win, options) => { h.asked.push([win, options]); return h.answer || { canceled: true, filePaths: [], filePath: '' }; };
  h.dialogs = fileDialogs({
    dialog: { showOpenDialog: reply, showSaveDialog: reply }, lastFolder: () => h.kept, keep: (folder) => { h.kept = folder; },
    log: { warn: (...args) => h.warned.push(args.join(' ')) }, ...more,
  });
  h.path = () => h.asked.at(-1)[1].defaultPath;
  return h;
}

test('file dialogs: after an export the import begins in its folder, and the next export too', async (t) => {
  const h = setup(t);
  h.answer = { canceled: false, filePath: path.join(h.dir, 'mine.json') };
  const options = Object.freeze({ title: 'Export settings', defaultPath: 'settings.json', filters: [] });
  assert.equal(await h.dialogs.showSaveDialog('window', options), h.answer);
  assert.deepEqual(h.asked[0], ['window', options], 'the first one: nothing is known yet');
  h.answer = { canceled: false, filePaths: [path.join(h.dir, 'mine.json')] };
  await h.dialogs.showOpenDialog('window', { title: 'Import settings', properties: ['openFile'] });
  assert.deepEqual(h.asked[1], ['window', { title: 'Import settings', properties: ['openFile'], defaultPath: h.dir }]);
  await h.dialogs.showSaveDialog('window', options);
  assert.equal(h.path(), path.join(h.dir, 'settings.json'), 'with the name it suggests');
});

test('file dialogs: a canceled one changes nothing', async (t) => {
  const h = setup(t);
  h.kept = h.dir;
  await h.dialogs.showOpenDialog('window', {});
  h.answer = { canceled: true, filePath: '/elsewhere/a.json' };
  await h.dialogs.showSaveDialog('window', {});
  assert.equal(h.kept, h.dir);
});

test('file dialogs: a folder that is gone, does not answer or is none is left out', async (t) => {
  const h = setup(t);
  for (const kept of [path.join(h.dir, 'gone'), 'relative', 7, null]) {
    h.kept = kept;
    await h.dialogs.showSaveDialog('window', { defaultPath: 'a.md' });
    assert.equal(h.path(), 'a.md', String(kept));
  }
  const file = path.join(h.dir, 'a file');
  fs.writeFileSync(file, '');
  h.kept = file;
  await h.dialogs.showOpenDialog('window', {});
  assert.equal(h.path(), undefined);
  const silent = setup(t, { answers: async () => false });
  silent.kept = silent.dir;
  await silent.dialogs.showOpenDialog('window', {});
  assert.equal(silent.path(), undefined, 'a share that does not answer');
});

test('file dialogs: a dialog with a folder of its own keeps it', async (t) => {
  const h = setup(t);
  h.kept = h.dir;
  await h.dialogs.showOpenDialog('window', { defaultPath: os.homedir() });
  assert.equal(h.path(), os.homedir());
});

test('file dialogs: the chosen file is answered although its folder could not be stored', async (t) => {
  const h = setup(t, { keep: () => { throw new Error('database is locked'); } });
  h.answer = { canceled: false, filePath: path.join(h.dir, 'a.md') };
  assert.equal(await h.dialogs.showSaveDialog('window', {}), h.answer);
  assert.match(h.warned[0], /database is locked/);
});

test('file dialogs: every dialog of the app has a folder of its own or remembers one', () => {
  const root = path.join(__dirname, '..');
  const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
  for (const name of ['saved-prompts', 'settings-carry', 'history-export']) {
    const call = main.slice(main.indexOf(`require('./${name}').register`)).slice(0, 200);
    assert.match(call, /\bdialog: rememberingDialogs\b/, name);
  }
  // A new file with such a dialog belongs into one of the two lists.
  const users = fs.readdirSync(root).filter((name) => name.endsWith('.js') && /\.show(?:Open|Save)Dialog(?:Sync)?\(/.test(fs.readFileSync(path.join(root, name), 'utf8')));
  assert.deepEqual(users.sort(), ['file-dialogs.js', 'history-export.js', 'knowledge-ipc.js', 'main.js', 'saved-prompts.js', 'settings-carry.js']);
});
