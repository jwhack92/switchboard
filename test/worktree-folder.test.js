'use strict';
// A session started with --worktree writes into the folder of the worktree, not
// into that of its project. A fork and a /clear there are followed all the same.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const transitions = require('../session-transitions');
const { isWorktreeFolderOf, worktreeTranscripts } = require('../worktree-folder');

const PROJECT = 'C--work-app';
const TREE = PROJECT + '--claude-worktrees-calm-fox';
const OTHER_TREE = PROJECT + '--claude-worktrees-old-owl';
const uuid = (c) => [8, 4, 4, 4, 12].map((n) => c.repeat(n)).join('-');
const [ID, NEW, SOURCE, OTHER, TAG, OTHER_TAG] = ['1', '2', '3', '4', 'a', 'b'].map(uuid);
const user = (sessionId, extra = {}) => ({ type: 'user', sessionId, message: { role: 'user', content: 'hi' }, ...extra });

function boot(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-worktree-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const sessions = new Map();
  const notes = new Map();
  transitions.init({
    PROJECTS_DIR: root, activeSessions: sessions,
    log: { debug() {}, info() {}, warn() {}, error() {} },
    rekeyMcpServer() {}, readClearOrigin: (id) => notes.get(id) || null,
    setTimer: () => 1, clearTimer() {},
  });
  return {
    root, sessions, notes,
    pass: (folder) => transitions.detectSessionTransitions(folder),
    write(folder, id, ...records) {
      fs.mkdirSync(path.join(root, folder), { recursive: true });
      fs.appendFileSync(path.join(root, folder, id + '.jsonl'), records.map((r) => JSON.stringify(r) + '\n').join(''));
    },
    /** The record open-terminal in main.js makes for a launch with --worktree, a fork's too. */
    launch(id, fields = {}) {
      const session = {
        pty: {}, exited: false, isPlainTerminal: false, projectFolder: PROJECT, sessionSlug: null,
        hostToken: TAG, worktreeLaunch: true, knownJsonlFiles: new Set(worktreeTranscripts(root, PROJECT)), ...fields,
      };
      sessions.set(id, session);
      return session;
    },
    clearNote: (id, tag, from) => notes.set(id, { v: 1, session_id: id, source: 'clear', host_token: tag, cleared_from: from, prior: [], ts: 1 }),
  };
}

// Claude is told the id of such a fork (buildLaunchArgs), so its transcript has
// that name. What is in it: every copied message carries the new id, and nothing
// says which conversation it came from.
const forkOf = (id) => [{ type: 'mode', mode: 'normal', sessionId: id }, { type: 'file-history-snapshot' }, user(id)];

test('forks waiting in worktrees each find their own folder and keep their id', (t) => {
  const h = boot(t);
  h.write(PROJECT, SOURCE, user(SOURCE));
  const [first, second] = [h.launch(ID), h.launch(OTHER, { hostToken: OTHER_TAG })];
  h.write(OTHER_TREE, OTHER, ...forkOf(OTHER));   // the one started last writes first
  h.pass(OTHER_TREE);
  assert.deepEqual([first.projectFolder, second.projectFolder], [PROJECT, OTHER_TREE]);
  h.write(TREE, ID, ...forkOf(ID));
  h.pass(TREE);
  assert.deepEqual([first.projectFolder, second.projectFolder], [TREE, OTHER_TREE]);
  assert.deepEqual([...h.sessions], [[ID, first], [OTHER, second]]);
  // From here on a fork is followed like any other session.
  h.write(TREE, NEW, user(NEW));
  h.clearNote(NEW, TAG, ID);
  h.pass(TREE);
  assert.equal(h.sessions.get(NEW), first);
});

test('a /clear in a worktree is followed', (t) => {
  const h = boot(t);
  const session = h.launch(ID);
  h.write(TREE, ID, user(ID));
  h.pass(TREE);
  assert.equal(h.sessions.get(ID), session);
  assert.equal(session.projectFolder, TREE);
  h.write(TREE, NEW, user(NEW));
  h.clearNote(NEW, TAG, ID);
  h.pass(TREE);
  assert.equal(h.sessions.get(NEW), session);
});

test('a /clear as the first thing in a worktree is followed by the terminal\'s tag', (t) => {
  const h = boot(t);
  const session = h.launch(ID);
  h.write(TREE, NEW, user(NEW));
  h.clearNote(NEW, TAG, ID);
  h.pass(TREE);
  assert.equal(h.sessions.get(NEW), session);
});

test('the worktree may be anywhere: the transcript under the terminal\'s own id tells its folder', (t) => {
  const h = boot(t);
  const session = h.launch(ID);
  h.write('D--trees-calm-fox', ID, user(ID));
  h.pass('D--trees-calm-fox');
  assert.equal(session.projectFolder, 'D--trees-calm-fox');
});

test('an unrelated session in another worktree moves nobody', (t) => {
  const h = boot(t);
  const waiting = h.launch(ID);
  const plain = h.launch(uuid('5'), { hostToken: OTHER_TAG });
  const normal = h.launch(uuid('6'), { worktreeLaunch: false, forkFrom: SOURCE });
  h.write(OTHER_TREE, OTHER, { type: 'file-history-snapshot' }, user(OTHER));
  h.write(OTHER_TREE, uuid('7'), { type: 'file-history-snapshot' });
  h.write(OTHER_TREE, uuid('9'), user(uuid('9'), { forkedFrom: { sessionId: SOURCE } }));   // a /branch in the source
  h.write(OTHER_TREE, uuid('8'), user(uuid('8')));
  h.clearNote(uuid('8'), uuid('c'), OTHER);
  h.write('C--work-other--claude-worktrees-x', NEW, user(SOURCE));
  h.pass(OTHER_TREE);
  h.pass('C--work-other--claude-worktrees-x');
  assert.deepEqual([...h.sessions.values()], [waiting, plain, normal]);
  for (const [id, s] of h.sessions) {
    assert.equal(s.projectFolder, PROJECT);
    assert.equal(s.realSessionId, undefined, id);
  }
});

test('the folder is looked for only until it is found', (t) => {
  const h = boot(t);
  const session = h.launch(ID);
  h.write(TREE, ID, user(ID));
  h.pass(TREE);
  h.write(OTHER_TREE, ID, user(ID));   // a copy made by hand
  h.pass(OTHER_TREE);
  assert.equal(session.projectFolder, TREE);
});

test('isWorktreeFolderOf', () => {
  assert.equal(isWorktreeFolderOf(TREE, PROJECT, 'linux'), true);
  assert.equal(isWorktreeFolderOf('c--Work-app--claude-worktrees-x', PROJECT, 'win32'), true);
  assert.equal(isWorktreeFolderOf('c--Work-app--claude-worktrees-x', PROJECT, 'linux'), false);
  assert.equal(isWorktreeFolderOf(PROJECT, PROJECT, 'linux'), false);
  assert.equal(isWorktreeFolderOf(TREE, PROJECT + '-packages-ui', 'linux'), true, 'a folder inside the repository');
  assert.equal(isWorktreeFolderOf(TREE, OTHER_TREE, 'linux'), true, 'started from another worktree');
  assert.equal(isWorktreeFolderOf('C--work-app2--claude-worktrees-x', PROJECT, 'linux'), false);
});
