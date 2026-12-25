'use strict';
// The names run.js and its sets take, read from their own texts: a set that is added has
// nothing to be told here. Without this a name that is wrong ran the first set, and the
// result looked like that of the set that was meant.

const fs = require('fs');
const path = require('path');

const ASKED_FOR = /\bargv\.(?:includes|indexOf)\('--([a-z][a-z0-9-]*)'\)|\b(?:option|after)\('(?:--)?([a-z][a-z0-9-]*)'/g;
const OF_ITS_OWN = ['graph.js']; // a program beside the sets

function knownNames(folder = __dirname) {
  const names = new Set();
  for (const file of fs.readdirSync(folder)) {
    if (!file.endsWith('.js') || OF_ITS_OWN.includes(file)) continue;
    for (const [, a, b] of fs.readFileSync(path.join(folder, file), 'utf8').matchAll(ASKED_FOR)) names.add('--' + (a || b));
  }
  return names;
}

/** What nobody asks for in `args`. What stands behind --electron is for Electron. */
function unknownNames(args, known = knownNames()) {
  const end = args.indexOf('--electron');
  return (end < 0 ? args : args.slice(0, end)).filter((arg) => arg.startsWith('--') && !known.has(arg));
}

module.exports = { knownNames, unknownNames };
