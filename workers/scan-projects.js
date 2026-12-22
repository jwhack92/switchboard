// One of the threads that read every transcript (folder-scan.js). Each takes the next job off the shared counter.
const { parentPort, workerData } = require('worker_threads');
const path = require('path');
const { deriveProjectPath } = require('../derive-project-path');
const { readTranscript } = require('../folder-projects');

const { projectsDir, folders, jobs, next } = workerData;
const BATCH = 25; // a message costs main more than what is in it

let batch = [];
const flush = () => {
  if (batch.length) parentPort.postMessage(batch);
  batch = [];
};
for (let job = Atomics.add(next, 0, 1); job < folders.length + jobs.length; job = Atomics.add(next, 0, 1)) {
  if (job < folders.length) {
    batch.push({ at: job, projectPath: deriveProjectPath(path.join(projectsDir, folders[job])) });
  } else {
    const [at, i, file] = jobs[job - folders.length];
    batch.push({ at, i, ...readTranscript(path.join(projectsDir, folders[at], file), folders[at]) });
  }
  if (batch.length >= BATCH) flush();
}
flush();
