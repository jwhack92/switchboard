'use strict';
// A style sheet that no page asks for fails nowhere: the view is there, without
// its looks. A merge took the line of git-worktrees.css out of index.html.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PUBLIC = path.join(__dirname, '..', 'public');

// The page of a window of its own, with a sheet of its own.
const OWN = { 'answer-box.css': 'answer-box.html' };

test('index.html loads every style sheet, each of them once', () => {
  const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  const linked = [...html.matchAll(/<link rel="stylesheet" href="([\w-]+\.css)">/g)].map((match) => match[1]);
  assert.deepEqual(linked.toSorted(), fs.readdirSync(PUBLIC).filter((name) => name.endsWith('.css') && !OWN[name]).sort());
  for (const [sheet, page] of Object.entries(OWN)) assert.ok(fs.readFileSync(path.join(PUBLIC, page), 'utf8').includes(`href="${sheet}"`), sheet);
});
