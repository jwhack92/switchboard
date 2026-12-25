'use strict';
// A name that nobody asks for ran the first set, and its result looked like that of the set that was meant.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const { knownNames, unknownNames } = require('../scripts/smoke/names');

const run = path.join(__dirname, '..', 'scripts', 'smoke', 'run.js');

test('every set of run.js is known, and a name that is none is not', () => {
  const sets = [...fs.readFileSync(run, 'utf8').matchAll(/argv\.includes\('(--[a-z0-9-]+)'\)\) await runSet/g)].map((m) => m[1]);
  assert.ok(sets.length > 40, `only ${sets.length} were found`);
  assert.deepEqual(unknownNames([...sets, '--out', 'a-folder', '--steps', '80', '--all', '--second']), []);
  assert.deepEqual(unknownNames(['--calm-settings', '--settings', '--replace']), ['--settings', '--replace']);
});

test('what stands behind --electron is for Electron', () => {
  assert.deepEqual(unknownNames(['--more', '--electron', '--js-flags=--no-memory-pool']), []);
});

test('run.js says it and starts nothing', { skip: !['linux', 'win32'].includes(process.platform) }, () => {
  const { status, stdout } = spawnSync(process.execPath, [run, '--setings'], { encoding: 'utf8', timeout: 20000 });
  assert.equal(status, 2);
  assert.match(stdout, /no such name: --setings\. There are: .*--calm-settings/);
  assert.ok(knownNames().size > 50);
});
