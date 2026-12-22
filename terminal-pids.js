'use strict';
// terminal-pids.js: which processes run in a terminal.
//
// On Windows the parent pids do not say it: Git Bash goes on in another process
// when it starts a program, and the one that is named as the parent is gone. The
// console knows. On macOS and Linux a program keeps its place in the tree.

const path = require('path');
const { execOffMain } = require('./exec-off-main');
const { createProcessSampler } = require('./process-sampler');
const { processTree } = require('./process-table');

const CONSOLE_PIDS = path.join(__dirname, 'workers', 'console-pids.js');
const TIMEOUT_MS = 10_000;

/** A promise of the Set of pids in the terminal whose first process is this one. */
async function pidsInTerminal(pid, { platform = process.platform, exec = execOffMain, createSampler = createProcessSampler } = {}) {
  if (platform === 'win32') {
    const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
    return new Set(JSON.parse(String(await exec(process.execPath, [CONSOLE_PIDS, String(pid)], { timeout: TIMEOUT_MS, env }))));
  }
  const sampler = createSampler();
  try {
    return new Set(processTree(await sampler.sample(), pid).map((proc) => proc.pid));
  } finally { sampler.stop(); }
}

module.exports = { pidsInTerminal };
