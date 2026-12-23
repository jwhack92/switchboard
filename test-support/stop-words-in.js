'use strict';
// Loads public/stop-words.js as a page has it: it reads what the page knows of a session.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
module.exports = (context) => {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'stop-words.js'), 'utf8'), context, { filename: 'public/stop-words.js' });
  if (context.window?.StopWords) context.StopWords = context.window.StopWords;
  return context.StopWords;
};
