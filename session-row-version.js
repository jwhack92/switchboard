'use strict';
// session-row-version.js: which version of the app wrote a row of session_cache.
//
// The head hash of a row begins with a tag, 'v2:'. The number goes up when the
// rows get something new out of the transcripts. An older version does not know
// it, and may run on the same database in between (docs/upgrade.md): what it
// wrote is then read again, or it would lack that part for good.

/** 1: until b5bfedf. 2: rows carry the directory the session ran in (cwd). 3: and whether it is a scripted run. 4: and the pull requests it opened, what it was forked from, and only a message counts as its last use. 5: and the cloud sessions it reports. One digit: the tags are compared as text. */
const ROW_VERSION = 5;

const ROW_TAG = `v${ROW_VERSION}:`;

/** For SQL: the row was written by an older version. One from a newer version has all that is needed here. */
const WRITTEN_BY_OLDER = `headHash >= 'v1:' AND headHash < '${ROW_TAG}'`;

module.exports = { ROW_VERSION, ROW_TAG, WRITTEN_BY_OLDER };
