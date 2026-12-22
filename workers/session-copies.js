'use strict';
// Copies transcripts and puts them back (session-copies.js), away from the main thread. Ends when it is done.
const { parentPort, workerData } = require('worker_threads');
const { createSessionCopies } = require('../session-copies');

const { jobs, limits, ...dirs } = workerData;
createSessionCopies(dirs).run(jobs, limits, (answer) => parentPort.postMessage(answer));
