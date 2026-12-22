'use strict';
// What "find in the files of a folder" and "replace" look at, at most. A file of its
// own: requiring workers/find-in-files.js in another thread would start a search there.

const { MAX_PREVIEW_BYTES } = require('../project-files');

const LIMITS = {
  ms: 20000, lines: 2000, linesPerFile: 100, names: 100, files: 200000, depth: 64,
  fileBytes: MAX_PREVIEW_BYTES,
  listAge: 15000, // a list of the files is used again for this long
  timesMs: 5000,  // to ask for the times of the files, and how long the first names wait for them
  timesWait: 250,
};

module.exports = { LIMITS };
