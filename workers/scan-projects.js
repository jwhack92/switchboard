// Reads every transcript and posts one folder after the other (session-cache.js populateCacheViaWorker).
// With many or large ones it gets help: each thread takes the next one off the same list, so a folder that
// holds most of the sessions is shared out as well.
const { parentPort, workerData, Worker } = require('worker_threads');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { listFolder, sharedScan, readShared, folderResult } = require('../folder-projects');

const MOST_THREADS = 4;
const FILES_PER_THREAD = 20; // fewer are read before another thread has started
const BYTES_PER_THREAD = 20 * 1024 * 1024; // the same for a few large ones
const PROJECTS_DIR = workerData.projectsDir;

const alive = () => parentPort.postMessage({ type: 'alive' });

function threadsFor(files) {
  const most = Math.min(MOST_THREADS, os.availableParallelism() - 1, files.length);
  let bytes = 0;
  const worth = () => Math.ceil(Math.max(files.length / FILES_PER_THREAD, bytes / BYTES_PER_THREAD));
  for (let i = 0; i < files.length && worth() < most; i++) {
    try { bytes += fs.statSync(path.join(PROJECTS_DIR, files[i].folder, files[i].file)).size; } catch {}
  }
  return Math.min(most, worth());
}

async function scan() {
  // No folder yet: Claude Code makes it with its first session. Nothing to index, and no failure.
  const names = (fs.existsSync(PROJECTS_DIR) ? fs.readdirSync(PROJECTS_DIR, { withFileTypes: true }) : [])
    .filter(d => d.isDirectory() && d.name !== '.git')
    .map(d => d.name);

  const folders = [];
  const files = [];
  for (const name of names) {
    alive();
    const folder = listFolder(PROJECTS_DIR, name);
    if (!folder) continue;
    Object.assign(folder, { n: folders.length, first: files.length, transcripts: [], missing: folder.files.length });
    folders.push(folder);
    for (const file of folder.files) files.push({ folder: name, file, of: folder });
  }

  const shared = { projectsDir: PROJECTS_DIR, files: files.map(({ folder, file }) => ({ folder, file })), ...sharedScan(files.length) };
  const post = (folder) => {
    const times = shared.times.subarray(folder.first, folder.first + folder.files.length);
    parentPort.postMessage({ type: 'folder', n: folder.n, result: folderResult(folder, times, folder.transcripts) });
    folder.transcripts = null;
  };
  folders.filter(({ missing }) => !missing).forEach(post);
  if (!files.length) return;

  let done = 0;
  let saidAt = 0;
  let allRead;
  const finished = new Promise((resolve) => { allRead = resolve; });
  const take = ([n, transcript]) => {
    const folder = files[n].of;
    folder.transcripts[n - folder.first] = transcript;
    if (!--folder.missing) post(folder);
    if (++done === files.length) allRead();
    if (Date.now() - saidAt < 200) return;
    saidAt = Date.now();
    parentPort.postMessage({ type: 'progress', text: `Scanning sessions (${done}/${files.length})\u2026` });
  };

  const threads = threadsFor(files);
  for (let i = 1; i < threads; i++) {
    new Worker(path.join(__dirname, 'read-transcripts.js'), { workerData: shared })
      .on('message', (batch) => { alive(); batch.forEach(take); });
  }
  for (const transcript of readShared(shared)) {
    alive();
    take(transcript);
    await new Promise(setImmediate); // what the others have read is passed on meanwhile
  }
  // Should a helper end early, this thread ends without a word, and session-cache.js notices.
  await finished;
}

scan().then(
  () => parentPort.postMessage({ ok: true }),
  (err) => parentPort.postMessage({ ok: false, error: err.message }),
);
