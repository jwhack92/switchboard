'use strict';
// A session that is pinned, named or archived in one window changes in the
// lists of the others too (main.js). Without it a click on the pin there took
// the pin away, for the window did not know of it.

const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load } = require('../test-support/source-cut');

test('a pin, a name and an archive are told to every window, after they are stored', () => {
  const handlers = {};
  const log = [];
  const back = [];
  let asked = null;
  let recorded = 0;
  const globals = {
    ipcMain: { handle: (channel, fn) => { handlers[channel] = fn; } }, activeSessions: new Map(),
    toggleStar: () => { log.push('stored'); return 1; }, sessionKeep: { choiceChanged() {} }, setName: () => log.push('stored'), setArchived: () => log.push('stored'),
    getMeta: () => ({ name: 'Newer' }), getCachedSession: () => null, updateSearchTitle() {},
    sessionAside: { archived: (id) => back.push(id) },
    isOneRow: () => true, sessionLinks: { pinnedBehind: () => assert.fail('it was pinned, not unpinned'), archiveWith: (...args) => { asked = args; return []; } },
    notifyRendererProjectsChanged: (reason) => log.push('told ' + reason), sessionRestore: { schedule: () => { recorded += 1; } },
  };
  load(cut('main.js', '// --- IPC: toggle-star ---', '// --- IPC: transcripts, read from the end'), { file: 'main.js', globals });
  load(cut('main.js', '// --- IPC: archive-session ---', "// --- IPC: the conversations of a session's agents"), { file: 'main.js', globals });
  assert.equal(handlers['toggle-star'](null, 's').starred, 1);
  assert.equal(handlers['rename-session'](null, 's', 'Tide').name, 'Tide');
  assert.match(handlers['rename-session'](null, 's', null, 'Tide').error, /renamed again/, 'an Undo does not take the name away that another window gave it');
  assert.equal(handlers['rename-session'](null, 's', null, 'Newer').name, null);
  assert.equal(handlers['archive-session'](null, 's', 1, ['own']).archived, 1);
  globals.activeSessions.set('runs', { exited: false });
  assert.throws(() => handlers['archive-session'](null, 'runs', 1), /opened again/, 'it would run without a row');
  assert.deepEqual(asked, ['s', true, ['own']]);
  assert.deepEqual(back, ['s'], 'one that is archived is not set aside any more');
  assert.deepEqual(log, Array(4).fill(['stored', 'told sessions']).flat());
  assert.equal(recorded, 3, 'a terminal that has a name or a pin now is in the record of the open sessions');
});
