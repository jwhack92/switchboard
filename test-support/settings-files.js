'use strict';
// The Settings page as public/index.html loads it, for tests with a fake page: the list of the
// settings, their rows, the saving, and the page itself. `context` has a `window`.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const FILES = ['settings-list.js', 'settings-rows.js', 'settings-save.js', 'settings-panel.js'];

function runSettings(context, { before = [] } = {}) {
  for (const file of [...before, ...FILES]) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', file), 'utf8'), context, { filename: `public/${file}` });
  }
  return context;
}

module.exports = { runSettings };
