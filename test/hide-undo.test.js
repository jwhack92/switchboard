'use strict';
// Hiding a folder asks nothing and has Undo (public/hide-undo.js), which gives
// it back with its settings (main.js unhide-project).

const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load, ROOT } = require('../test-support/source-cut');
const fs = require('fs');
const path = require('path');

const copy = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

/** The page and both handlers of main.js, one behind the other. */
function boot(settings = {}) {
  const handlers = {};
  const seen = { notes: [], alerts: [], told: 0, loads: 0 };
  load(cut('main.js', '// --- IPC: remove-project ---', '// --- IPC: projects ---'), {
    file: 'main.js',
    globals: {
      ipcMain: { handle: (name, fn) => { handlers[name] = fn; } },
      getSetting: (key) => copy(settings[key]), setSetting: (key, value) => { settings[key] = copy(value); },
      deleteSetting: (key) => { delete settings[key]; }, notifyRendererProjectsChanged: () => { seen.told += 1; },
    },
  });
  const page = load(fs.readFileSync(path.join(ROOT, 'public/hide-undo.js'), 'utf8'), {
    file: 'public/hide-undo.js',
    globals: {
      window: { api: { removeProject: async (p) => handlers['remove-project']({}, p), unhideProject: async (p) => handlers['unhide-project']({}, p) } },
      showStatusNote: (note) => seen.notes.push(note), alertDialog: async (text) => { seen.alerts.push(text); }, loadProjects: () => { seen.loads += 1; },
    },
  });
  return { settings, seen, page };
}

test('a hidden folder comes back with Undo, with its settings, and no other does', async () => {
  const { settings, seen, page } = boot({ global: { hiddenProjects: ['/w/other'], theme: 'x' }, 'project:/w/a': { afkTimeout: 5 } });
  assert.equal(await page.hideFolder('/w/a', 'w/a'), true);
  assert.deepEqual(settings.global, { hiddenProjects: ['/w/other', '/w/a'], theme: 'x' });
  assert.match(seen.notes[0].text, /^Hid the project “w\/a”/);
  assert.ok(seen.notes[0].ms > 0);
  await seen.notes[0].action.run();
  assert.deepEqual(settings, { global: { hiddenProjects: ['/w/other'], theme: 'x' }, 'project:/w/a': { afkTimeout: 5 } });
  assert.deepEqual([seen.told, seen.loads, seen.alerts], [2, 2, []]);
});

test('one without settings of its own gets none', async () => {
  const { settings, seen, page } = boot();
  await page.hideFolder('/w/a', 'a', 'worktree');
  assert.match(seen.notes[0].text, /^Hid the worktree “a”/);
  await seen.notes[0].action.run();
  assert.deepEqual(settings, { global: { hiddenProjects: [] } });
});

test('when it does not work that is said, with what to do', async () => {
  const { seen, page } = boot();
  page.window.api.removeProject = async () => ({ error: 'The disk is full.' });
  assert.equal(await page.hideFolder('/w/a', 'a'), false);
  assert.match(seen.alerts[0], /still in the list\. The disk is full\.\n\nTry it again\./);
  assert.deepEqual(seen.notes, []);
});

test('hiding loses nothing, so it need not ask: the settings are there when the folder is added again later', async () => {
  const { settings, page } = boot({ 'project:/w/a': { afkTimeout: 5 } });
  await page.hideFolder('/w/a', 'a');
  assert.deepEqual(settings['project:/w/a'], { afkTimeout: 5 });
});

test('Undo changes no settings made since, and is no failure for a folder that is back already', async () => {
  const { settings, seen, page } = boot({ 'project:/w/a': { afkTimeout: 5 } });
  await page.hideFolder('/w/a', 'a');
  settings.global.hiddenProjects = []; // "Add project", or Undo in another window
  settings['project:/w/a'] = { afkTimeout: 9 };
  await seen.notes[0].action.run();
  assert.deepEqual([settings['project:/w/a'], seen.alerts], [{ afkTimeout: 9 }, []]);
});

test('of two folders hidden one after the other each keeps its Undo', async () => {
  const { settings, seen, page } = boot();
  await page.hideFolder('/w/a', 'a');
  await page.hideFolder('/w/b', 'b');
  // A later line with the same key takes the place of the earlier one (status-note.js).
  assert.ok(!seen.notes[0].key || seen.notes[0].key !== seen.notes[1].key);
  await seen.notes[1].action.run();
  await seen.notes[0].action.run();
  assert.deepEqual(settings.global.hiddenProjects, []);
});
