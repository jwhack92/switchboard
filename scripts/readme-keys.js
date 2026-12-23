#!/usr/bin/env node
'use strict';
// Writes the table of keys in README.md from the list of the app (public/keyboard-keys.js).
// test/keyboard-keys.test.js fails when the two differ.

const fs = require('fs');
const path = require('path');
const { keyTable } = require('../public/keyboard-keys');

const README = path.join(__dirname, '..', 'README.md');

/** The README with the table of the list in place of its own. */
function withKeyTable(readme) {
  const table = keyTable();
  const from = readme.indexOf(table[0]);
  if (from < 0) throw new Error('README.md has no table of keys');
  const rows = /^(?:\|.*\n)+/.exec(readme.slice(from))[0];
  return readme.slice(0, from) + table.join('\n') + '\n' + readme.slice(from + rows.length);
}

if (require.main === module) {
  const text = fs.readFileSync(README, 'utf8');
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  fs.writeFileSync(README, withKeyTable(text.replace(/\r\n/g, '\n')).replace(/\n/g, eol));
}

module.exports = { withKeyTable };
