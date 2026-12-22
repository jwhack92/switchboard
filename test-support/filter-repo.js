'use strict';
// test-support/filter-repo.js: real repositories whose files have a filter, and
// a home folder of its own for the user's config, for the tests of
// git-filters.js. The user's config is one file for the whole process, so the
// tests of one file run one after the other, and there are several files.
//
// Load it before anything else that starts git: git.js looks at HOME once. As
// source-cut.js it uses neither node:test nor node:assert. Call cleanUp at the end.

const fs = require('fs');
const os = require('os');
const path = require('path');

const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-git-filters-')));
process.env.HOME = path.join(base, 'home');
process.env.XDG_CONFIG_HOME = path.join(base, 'home', 'xdg');
fs.mkdirSync(process.env.HOME);
const userConfig = path.join(process.env.HOME, '.gitconfig');

require('./patient-git'); // before git.js
const git = require('../git');
const { configure, repoWith } = require('./git-repo');
const { createGitGraphService } = require('../git-graph-service');

const slashes = (file) => file.split(path.sep).join('/');
const marker = (name) => slashes(path.join(base, name));
const ran = (name) => fs.existsSync(marker(name));
/** A filter that leaves a file behind when it runs. */
const leaves = (name, then = 'cat') => `echo ran > '${marker(name)}'; ${then}`;
// As nbstripout: lines of output are not committed.
const STRIP = 'sed /^out/d';

let userEntries = '';
/** The user's own config for one test: [[key, value], ...]. */
function users(entries) {
  userEntries = JSON.stringify(entries);
  configure(null, Object.fromEntries(entries), userConfig, '[user]\n\tname = Test\n\temail = test@example.com\n[core]\n\tautocrlf = false\n[commit]\n\tgpgsign = false\n');
}

let count = 0;
/** A repository whose *.nb files have the filter "z", with these files in one commit. */
function makeRepo(files = { 'a.nb': 'code\nout 1\n', 'b.nb': 'more\nout 1\n' }, folder = path.join(base, `repo${count += 1}`)) {
  return repoWith({ '.gitattributes': '*.nb filter=z\n', ...files }, folder, { key: userEntries, past: true });
}

const service = createGitGraphService();
/** What both pages say: the Git tab's list and the History's. */
async function look(repo) {
  const [snapshot, status, log] = await Promise.all([git.snapshot(repo), git.status(repo), service.log(repo)]);
  const { files } = await service.compare(repo, log.head, null);
  const paths = snapshot.changes.map(change => change.path).sort();
  const told = [status.dirty, log.uncommitted ? log.uncommitted.count : 0, files.map(file => file.path).sort()];
  if (JSON.stringify(told) !== JSON.stringify([paths.length > 0, paths.length, paths])) throw new Error(`the Git tab lists ${JSON.stringify(paths)}, the others say ${JSON.stringify(told)}`);
  return { paths, stats: snapshot.stats, off: snapshot.filtersOff };
}
const changed = (diff) => diff.split('\n').filter(line => /^[+-](?!\+\+ |-- )/.test(line));

const cleanUp = () => fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });

module.exports = { base, userConfig, service, users, makeRepo, look, changed, slashes, marker, ran, leaves, STRIP, cleanUp };
