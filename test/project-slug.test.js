'use strict';
// projects.js slugify: the folder name of a new project.

const test = require('node:test');
const assert = require('node:assert/strict');
const projects = require('../projects');
const { cut, load } = require('../test-support/source-cut');

const { slugifyClient } = load(cut('public/projects-view.js', '// --- New project dialog ---', '/**\n * New project'), { file: 'public/projects-view.js' });

test('a name Windows reserves for a device gets -project appended', () => {
  const reserved = ['Con', 'aux', 'NUL', 'prn', 'COM1', 'com9', 'Lpt1', 'LPT9', ' con. '];
  for (const name of reserved) assert.match(projects.slugify(name), /^(con|aux|nul|prn|com\d|lpt\d)-project$/, name);
  projects.init({ db: { getProjectBySlug: (slug) => slug === 'con-project' } });
  assert.equal(projects.uniqueSlug('Con'), 'con-project-2');
});

test('every other name gives what it gave before', () => {
  for (const [name, slug] of [['My App 2', 'my-app-2'], ['Console', 'console'], ['com10', 'com10'], ['com0', 'com0'], ['con air', 'con-air'], ['日本', '']]) {
    assert.equal(projects.slugify(name), slug);
  }
});

test('the New project dialog shows the folder name that will be made', () => {
  for (const name of ['Con', 'lpt3', 'My App 2', 'com10', '日本', 'x'.repeat(80)]) {
    assert.equal(slugifyClient(name), projects.slugify(name) || 'project', name);
  }
});
