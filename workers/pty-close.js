'use strict';
// The worker half of a close in pty-spawn.js: one console, one thread. The call
// returns when the programs in the console have ended, 5 s for one that does not
// react. This thread ends with it.
const { workerData: { file, id, claim } } = require('worker_threads');
const native = require(file);

// Closed twice, the same handle is closed twice, and that ends the whole app. Who
// sets the claim closes: this thread, or the main thread if this one fails before.
if (Atomics.compareExchange(claim, 0, 0, 1) === 0) native.kill(id, false);
