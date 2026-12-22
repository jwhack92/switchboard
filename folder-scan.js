'use strict';
const fs = require('fs');
const path = require('path');
const { availableParallelism } = require('os');
const { Worker } = require('worker_threads');
const { projectPathPicker, projectOfEmpty } = require('./folder-projects');

/**
 * The two looks at every folder of ~/.claude/projects, both in worker threads: the read of all
 * transcripts (scanFolders), and the question which folder changed (folderTimes).
 * main.js loads this file after its reloader line: a change here needs an app restart.
 */

const MOST_WORKERS = 4;
const JOBS_PER_WORKER = 20;   // fewer are read before another thread has started

const runWorker = (file, workerData, onMessage) => {
  const worker = new Worker(path.join(__dirname, 'workers', file), { workerData });
  const ended = new Promise((resolve, reject) => {
    worker.on('message', onMessage);
    worker.on('error', reject);
    worker.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${file} ended with code ${code}`))));
  });
  return { worker, ended };
};

/**
 * The transcripts of every folder: [{ folder, indexMtimeMs, files }]. The time is that of the folder
 * and of its newest transcript before the first one is read. With times taken while they are read, a
 * late one could hide what was written to another transcript after its turn.
 */
async function listTranscripts(projectsDir) {
  let entries;
  try { entries = await fs.promises.readdir(projectsDir, { withFileTypes: true }); } catch (err) {
    // No folder yet: Claude Code makes it with its first session. Nothing to index, and no failure.
    if (err.code === 'ENOENT') return [];
    throw err;
  }
  const lists = await Promise.all(entries.filter((d) => d.isDirectory() && d.name !== '.git').map(async ({ name: folder }) => {
    try {
      const folderPath = path.join(projectsDir, folder);
      const { mtimeMs } = await fs.promises.stat(folderPath);   // before readdir: a file that comes later makes it newer
      const files = (await fs.promises.readdir(folderPath)).filter((f) => f.endsWith('.jsonl'));
      const times = await Promise.all(files.map((file) => fs.promises.stat(path.join(folderPath, file)).then((s) => s.mtimeMs, () => 0)));
      return { folder, indexMtimeMs: times.reduce((a, b) => Math.max(a, b), mtimeMs), files };
    } catch { return null; }
  }));
  return lists.filter(Boolean);
}

/** What the cache keeps of one folder, or null when nothing in it names a directory. */
function assemble({ folder, indexMtimeMs }, projectPath, transcripts) {
  if (!projectPath) return null;
  const pick = projectPathPicker(folder, projectPath);
  const sessions = [];
  const emptyPaths = new Set();
  for (const { session, emptyCwd } of transcripts) {
    if (session) sessions.push({ ...session, projectPath: pick(session.cwd) });
    else emptyPaths.add(projectOfEmpty(emptyCwd, folder, pick));
  }
  emptyPaths.delete(null);
  return { folder, projectPath, sessions, indexMtimeMs, emptyPaths: [...emptyPaths] };
}

/**
 * Reads everything: [{ folder, projectPath, sessions, indexMtimeMs, emptyPaths }].
 * onProgress(done, all) counts transcripts. The threads take one file after the other from one
 * list, so a folder that holds most of the sessions is shared out as well.
 */
async function scanFolders({ projectsDir, onProgress = () => {}, mostWorkers = Math.min(MOST_WORKERS, Math.max(1, availableParallelism() - 1)) }) {
  const lists = await listTranscripts(projectsDir);
  const paths = [];
  const read = lists.map(() => []);
  const jobs = lists.flatMap(({ files }, at) => files.map((file, i) => [at, i, file]));
  const total = lists.length + jobs.length;
  let done = 0;
  const onMessage = (batch) => {
    for (const { at, i, projectPath, ...transcript } of batch) {
      if (i === undefined) paths[at] = projectPath;
      else { read[at][i] = transcript; done++; }
    }
    onProgress(done, jobs.length);
  };
  const next = new Int32Array(new SharedArrayBuffer(4));
  const workerData = { projectsDir, folders: lists.map(({ folder }) => folder), jobs, next };
  const count = Math.min(mostWorkers, Math.ceil(total / JOBS_PER_WORKER));
  const running = Array.from({ length: count }, () => runWorker('scan-projects.js', workerData, onMessage));
  try {
    await Promise.all(running.map(({ ended }) => ended));
  } catch (err) {
    for (const { worker, ended } of running) { ended.catch(() => {}); worker.terminate(); }
    throw err;
  }
  return lists.map((list, at) => assemble(list, paths[at], read[at])).filter(Boolean);
}

/** folder -> the time of the newest of its transcripts and of itself (folder-index-state.js), for every folder. */
async function folderTimes(projectsDir) {
  let times = null;
  await runWorker('folder-times.js', { projectsDir }, (answer) => { times = answer; }).ended;
  return times;
}

module.exports = { scanFolders, folderTimes };
