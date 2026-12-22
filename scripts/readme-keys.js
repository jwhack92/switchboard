#!/usr/bin/env node
'use strict';
// Writes the table of keys in README.md from the list of the app (public/help-keys.js).
// test/help-keys.test.js fails when the two differ.

const fs = require('fs');
const path = require('path');
const { HELP_KEYS } = require('../public/help-keys');

const README = path.join(__dirname, '..', 'README.md');
const HEAD = '| Key | Mac | What it does | Where |\n|-----|-----|--------------|-------|\n';
const NONE = '–';

const code = (keys) => keys.map((key) => `\`${key}\``).join(', ');

/** Empty where Cmd stands for Ctrl, which the line above the table says. */
function onMac({ keys, mac, note }) {
  if (!mac) return note ? code(keys.map((key) => key.replace('Ctrl', 'Cmd'))) + ' ' : '';
  if (!mac.length) return NONE + ' ';
  if (!keys.length || !keys.every((key, i) => mac[i] === key)) return code(mac) + ' ';
  return mac.length > keys.length ? `same, or ${code(mac.slice(keys.length))} ` : 'same ';
}

function row({ keys, mac, also, note, what, where }) {
  const key = [code(keys) || NONE, also].filter(Boolean).join(', ') + (note ? ` (${note})` : '');
  return `| ${key} | ${onMac({ keys, mac, note })}| ${what} | ${where} |\n`;
}

const keyTable = () => HEAD + HELP_KEYS.map(row).join('');

/** The README with the table of the list in place of its own. */
function withKeyTable(readme) {
  const from = readme.indexOf(HEAD.split('\n')[0]);
  if (from < 0) throw new Error('README.md has no table of keys');
  const rows = /^(?:\|.*\n)+/.exec(readme.slice(from))[0];
  return readme.slice(0, from) + keyTable() + readme.slice(from + rows.length);
}

if (require.main === module) {
  const text = fs.readFileSync(README, 'utf8');
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  fs.writeFileSync(README, withKeyTable(text.replace(/\r\n/g, '\n')).replace(/\n/g, eol));
}

module.exports = { withKeyTable };
