'use strict';

// Loaded into the main process by Electron's own switch --require, for start.js.
// Notes the time of day of what a start goes through, in the file BENCH_START_FILE
// names. No debugger is connected before the first rows are there: one slows a start down.

const fs = require('fs');
const path = require('path');
const { app, session, ipcMain } = require('electron');

const marks = { mainBegins: Date.now(), mainPauses: [], pagePauses: [] };
const write = () => fs.writeFileSync(process.env.BENCH_START_FILE, JSON.stringify(marks));

// A listener that was there first runs first: before that of main.js, which makes the window.
app.whenReady().then(() => {
  marks.ready = Date.now();
  session.defaultSession.registerPreloadScript({ type: 'frame', filePath: path.join(__dirname, 'start-page-probe.js') });
});
app.once('browser-window-created', () => { marks.windowMade = Date.now(); });
ipcMain.on('bench-start', (_event, from) => { Object.assign(marks, from); write(); });

/** What each process has used so far, for start.js to ask over the debugging port of the page. */
ipcMain.handle('bench-processes', () => app.getAppMetrics()
  .map(({ type, cpu, memory }) => ({ type, cpuSeconds: cpu.cumulativeCPUUsage, memoryMb: memory.workingSetSize / 1024 })));

// With sessions that open again (start.js --reopen): when this thread did not come round, and what was used by the fifth second.
if (Number(process.env.BENCH_REOPEN)) {
  const TICK_MS = 10;
  let last = performance.now();
  const ticker = setInterval(() => {
    const now = performance.now();
    if (now - last >= 2 * TICK_MS) marks.mainPauses.push({ at: Date.now(), ms: now - last - TICK_MS });
    last = now;
  }, TICK_MS);
  setTimeout(() => {
    clearInterval(ticker);
    const used = (type) => app.getAppMetrics().filter((p) => p.type === type).reduce((sum, p) => sum + p.cpu.cumulativeCPUUsage, 0);
    marks.usedAtFive = { main: used('Browser'), page: used('Tab') };
    write();
  }, 5000);
}
