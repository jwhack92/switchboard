// Looks at the time of every transcript, which takes a third of a second for 3000 (folder-scan.js folderTimes).
const { parentPort, workerData: { projectsDir } } = require('worker_threads');
const fs = require('fs');
const path = require('path');
const { getFolderIndexMtimeMs } = require('../folder-index-state');

let folders = [];
try {
  folders = fs.readdirSync(projectsDir, { withFileTypes: true }).filter((d) => d.isDirectory() && d.name !== '.git');
} catch {}
parentPort.postMessage(new Map(folders.map(({ name }) => [name, getFolderIndexMtimeMs(path.join(projectsDir, name))])));
