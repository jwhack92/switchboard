'use strict';
// What "claude" says when it is typed into a plain terminal: the line main.js
// types into the shell, run by the real shells of this computer.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const { cut, load, peek } = require('../test-support/source-cut');

const SHELLS = ['/bin/bash', '/bin/sh', '/bin/zsh'].filter((shell) => fs.existsSync(shell));

test('claude in a plain terminal says what to do, in colour and without the codes for it', { skip: !SHELLS.length && 'no POSIX shell here' }, () => {
  const shim = peek(load(cut('main.js', "const claudeShim = 'claude()", '      const tplan ='), { file: 'main.js' }), 'claudeShim');
  // sh has no export -f; typed into a terminal that is only a line on stderr, in a script it is the end.
  const typed = shim.slice(0, shim.indexOf('export -f'));
  for (const shell of SHELLS) {
    const said = execFileSync(shell, ['-c', `${typed}\nclaude; echo "code $?"`], { encoding: 'utf8', env: { PATH: process.env.PATH } });
    assert.equal(said, '\x1b[33mTo start a Claude session, use the + button in the sidebar.\x1b[0m\ncode 1\n', shell);
  }
});
