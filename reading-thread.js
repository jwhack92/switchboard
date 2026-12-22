'use strict';
// reading-thread.js: how the threads are started that read every transcript once
// and then wait: the index of the words (search-store.js) and the token scan
// (token-usage.js).
//
// While it reads hundreds of MB, V8 gives a thread more and more room for new
// objects, and a thread that then waits does not give it back: with 3,000
// transcripts 37 MB stayed in the main process until the app was quit. With
// little room from the start the reading takes as long.

const READING_THREAD = Object.freeze({ resourceLimits: Object.freeze({ maxYoungGenerationSizeMb: 4 }) });

module.exports = { READING_THREAD };
