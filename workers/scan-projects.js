const { parentPort, workerData } = require('worker_threads');
const fs = require('fs');
const { readFolder } = require('../folder-projects');

const PROJECTS_DIR = workerData.projectsDir;

// Scan all folders
try {
  // No folder yet: Claude Code makes it with its first session. Nothing to index, and no failure.
  const folders = (fs.existsSync(PROJECTS_DIR) ? fs.readdirSync(PROJECTS_DIR, { withFileTypes: true }) : [])
    .filter(d => d.isDirectory() && d.name !== '.git')
    .map(d => d.name);

  const results = [];
  for (let i = 0; i < folders.length; i++) {
    if (i % 5 === 0 || i === folders.length - 1) {
      parentPort.postMessage({ type: 'progress', text: `Scanning projects (${i + 1}/${folders.length})\u2026` });
    }
    parentPort.postMessage({ type: 'alive' });
    const result = readFolder(PROJECTS_DIR, folders[i]);
    if (result) results.push(result);
  }
  parentPort.postMessage({ ok: true, results });
} catch (err) {
  parentPort.postMessage({ ok: false, error: err.message });
}
