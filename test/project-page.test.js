'use strict';
// What the page of a project says at first sight (public/projects-view.js). How it
// is drawn is looked at in the real app: scripts/smoke/project-page.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load } = require('../test-support/source-cut');

const VIEW = 'public/projects-view.js';

test('the head counts what needs the user, what works and what is unread, and says nothing of the rest', () => {
  const { projectStateText } = load(cut(VIEW, '/** The dot of the header in words', '/** Roll running / attention up'), { file: VIEW, globals: { sessionActivity: (state) => state } });
  assert.equal(projectStateText([]), '');
  assert.equal(projectStateText(['idle', 'aside', '']), '');
  assert.equal(projectStateText(['attention', 'idle']), '1 needs you');
  assert.equal(projectStateText(['ready', 'running', 'attention', 'long', 'attention', 'error']), '1 with an error · 2 need you · 2 working · 1 not read yet');
});

test('a folder says its branch, whether it is changed, and that it is gone', () => {
  let git = null;
  const { folderChipLabel } = load(cut(VIEW, 'function folderBranch(project, folder) {', '/** Settings row: branch'), { file: VIEW, globals: { folderGit: () => git, pathBasename: (p) => p.split('/').pop() } });
  const label = (folder) => folderChipLabel({}, { path: '/work/pier', ...folder });
  assert.equal(label(), 'pier', 'nothing known yet');
  git = { git: true, branch: 'main', dirty: true };
  assert.equal(label(), 'pier · main · modified');
  git.dirty = false;
  assert.equal(label(), 'pier · main');
  git = { git: false };
  assert.equal(label({ mode: 'worktree', branch: 'lamp' }), 'pier · lamp');
  git = { git: false, gone: true };
  assert.equal(label({ mode: 'worktree', branch: 'lamp' }), 'pier · folder gone');
});

test('without the folder of the project only that is said, but what is known of a silent share stays', () => {
  let todos = '';
  const recent = new Map();
  const { projectFolderTrouble } = load(cut(VIEW, 'function projectFolderTrouble(project) {', 'function renderSideCards('), {
    file: VIEW, globals: { fileContent: (_project, name) => (name === 'todos.md' ? todos : null), recentFilesByProject: recent },
  });
  assert.equal(projectFolderTrouble({ id: 'p' }), null);
  recent.set('p', { error: 'It is not there' });
  assert.equal(projectFolderTrouble({ id: 'p' }), 'It is not there');
  todos = '- [ ] Order rope';
  assert.equal(projectFolderTrouble({ id: 'p' }), null);
});
