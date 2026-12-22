'use strict';

// Runs in each page before its own scripts (start-probe.js): when the first
// picture and the first row of the list were on screen, as the time of day.

const { ipcRenderer } = require('electron');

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
