'use strict';

// Runs in each page before its own scripts (start-probe.js): when the first
// picture and the first row of the list were on screen, as the time of day.

const { ipcRenderer, webFrame } = require('electron');

const toWall = (ms) => performance.timeOrigin + ms;
const look = () => {
  // With nothing running, all of them are in one fold.
  if (!document.querySelector('#sidebar-content :is(.session-item, #older-fold)')) { requestAnimationFrame(look); return; }
  // After this frame was drawn.
  setTimeout(() => {
    const [nav] = performance.getEntriesByType('navigation');
    const [paint] = performance.getEntriesByName('first-contentful-paint');
    ipcRenderer.send('bench-start', {
      pageBegins: performance.timeOrigin, scriptsRan: toWall(nav.domContentLoadedEventEnd), firstPicture: paint && toWall(paint.startTime), firstRow: toWall(performance.now()),
    });
  });
};
requestAnimationFrame(look);
// Asked by start.js, from the page's own world.
window.addEventListener('message', async ({ data }) => {
  if (data !== 'bench-processes?') return;
  window.postMessage({ benchProcesses: await ipcRenderer.invoke('bench-processes') }, '*');
});

/** In the page's own world, where its sessions are known: tells when the list and the terminals are filled. */
function watchSessions(sessions, transcripts) {
  const told = {};
  const tell = (name) => { if (!told[name]) { told[name] = true; postMessage({ benchMark: { [name]: performance.timeOrigin + performance.now() } }, '*'); } };
  const hasText = ({ terminal }) => {
    const buffer = terminal?.buffer?.active;
    for (let i = 0; buffer && i < terminal.rows; i++) if (buffer.getLine(i)?.translateToString(true)) return true;
    return false;
  };
  const filled = new Set();
  const look = () => {
    try {
      if (!told.wholeList && cachedAllProjects.reduce((n, p) => n + p.sessions.length, 0) >= transcripts) tell('wholeList');
      for (const [id, entry] of window._openSessions || []) if (!filled.has(id) && hasText(entry)) filled.add(id);
    } catch { /* the scripts have not run yet */ }
    if (filled.size) tell('firstText');
    if (filled.size >= sessions) tell('lastText');
    if (!told.lastText || !told.wholeList) setTimeout(look, 15);
  };
  look();
}

const reopen = Number(process.env.BENCH_REOPEN);
if (reopen) {
  window.addEventListener('message', ({ data }) => { if (data.benchMark) ipcRenderer.send('bench-start', data.benchMark); });
  const pagePauses = [];
  new PerformanceObserver((list) => {
    for (const { startTime, duration } of list.getEntries()) pagePauses.push({ at: toWall(startTime + duration), ms: duration });
    ipcRenderer.send('bench-start', { pagePauses });
  }).observe({ type: 'longtask', buffered: true });
  webFrame.executeJavaScript(`(${watchSessions})(${reopen}, ${Number(process.env.BENCH_TRANSCRIPTS)})`);
}
