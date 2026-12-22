'use strict';
// entry-kind.js: what an entry of readdir({ withFileTypes: true }) is.
//
// Windows lists more as a link than is one: files and folders that OneDrive keeps
// have a mark like that of a junction. Asked for by its name each says what it is.
// A real link stays 'link' and is never followed.

const nodeFs = require('fs');

/** 'folder', 'file', 'link' or 'other'. full: its path. */
function kindOf(entry, full, fs = nodeFs) {
  let one = entry;
  if (entry.isSymbolicLink()) try { one = fs.lstatSync(full); } catch { return 'link'; }
  return one.isDirectory() ? 'folder' : one.isFile() ? 'file' : one.isSymbolicLink() ? 'link' : 'other';
}

module.exports = { kindOf };
