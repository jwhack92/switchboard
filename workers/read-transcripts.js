// Helps scan-projects.js with its transcripts.
const { parentPort, workerData } = require('worker_threads');
const { readShared } = require('../folder-projects');

const BATCH = 25;      // a message costs more than what is in it
const BATCH_MS = 1000; // and with large transcripts it still has to be seen that this thread is alive

let batch = [];
let since = Date.now();
const flush = () => {
  if (batch.length) parentPort.postMessage(batch);
  batch = [];
  since = Date.now();
};
for (const transcript of readShared(workerData)) {
  batch.push(transcript);
  if (batch.length >= BATCH || Date.now() - since > BATCH_MS) flush();
}
flush();
