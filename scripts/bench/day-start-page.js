'use strict';

// Runs in each page before its own scripts, for day-start.js: when the list stood, when the
// first row took a click and when the session behind it was drawn, as the time of day.

const { ipcRenderer, webFrame } = require('electron');

window.addEventListener('message', ({ data }) => { if (data?.benchMark) ipcRenderer.send('bench-mark', data.benchMark, data.at); });

/** In the page's own world, where its sessions are known. */
function watchStart(click) {
  const told = {};
  const tell = (name) => { if (!told[name]) { told[name] = true; postMessage({ benchMark: name, at: performance.timeOrigin + performance.now() }, '*'); } };
  const afterFrame = (name) => setTimeout(() => tell(name));
  let row = null;
  const press = () => { tell('list'); if (click) (row.querySelector('.session-summary') || row).click(); };
  const look = () => {
    try {
      if (!row) {
        const first = document.querySelector('#sidebar-content .session-item[data-session-id]');
        if (first?.getClientRects().length) {
          row = first;
          setTimeout(press); // after this frame was drawn
          if (!click) return;
        }
      } else {
        const id = row.dataset.sessionId;
        if (activeSessionId === id) afterFrame('taken');
        const entry = window._openSessions?.get(id);
        const buffer = entry?.terminal?.buffer?.active;
        if (buffer && entry.terminal.element?.offsetParent) for (let i = 0; i < entry.terminal.rows; i++) if (buffer.getLine(i)?.translateToString(true)) { afterFrame('drawn'); return; }
      }
    } catch { /* the scripts have not run yet */ }
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}
// Of the first window only: another one would take the session away from it.
if (ipcRenderer.sendSync('bench-first')) webFrame.executeJavaScript(`(${watchStart})(${process.env.BENCH_CLICK === '1'})`);
