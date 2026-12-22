// The time of the newest transcript of every folder, for session-cache.js folderTimes.
const { parentPort, workerData: { projectsDir } } = require('worker_threads');
const fs = require('fs');
const path = require('path');
const { getFolderIndexMtimeMs } = require('../folder-index-state');

let folders = [];
try {
  folders = fs.readdirSync(projectsDir, { withFileTypes: true }).filter((d) => d.isDirectory() && d.name !== '.git');
} catch {}
parentPort.postMessage(new Map(folders.map(({ name }) => [name, getFolderIndexMtimeMs(path.join(projectsDir, name))])));
