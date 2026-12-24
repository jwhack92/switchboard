// The small window for answers (answer-box.js). It has these calls and none of
// the app's own (preload.js). Main hears them from this page only, but for the last one.

const { contextBridge, ipcRenderer, webFrame } = require('electron');

contextBridge.exposeInMainWorld('api', {
  onAnswerBox: (cb) => ipcRenderer.on('answer-box', (_e, what, rows, textSize) => {
    if (textSize) webFrame.setZoomFactor(textSize);
    cb(what, rows);
  }),
  ready: () => ipcRenderer.send('answer-box-ready'),
  flushTyped: () => ipcRenderer.send('answer-box-flush'),
  height: (px) => ipcRenderer.send('answer-box-height', px),
  close: () => ipcRenderer.send('answer-box-close'),
  show: (id) => ipcRenderer.send('answer-box-show', id),
  seen: (id, since) => ipcRenderer.send('answer-box-seen', id, since),
  rows: () => ipcRenderer.invoke('answer-box-rows'),
  words: (id) => ipcRenderer.invoke('answer-box-words', id),
  // The name question-card.js calls it by, as in the windows of the app.
  answerQuestion: (answer) => ipcRenderer.invoke('answer-box-answer', answer),
  send: (id, text, since) => ipcRenderer.invoke('answer-box-send', id, text, since),
});

// Main puts the process of a page that can be seen first (keys-first.js). For Chromium it is one
// like any other again whenever it comes back into sight. The second frame: by then that is done.
const nextFrame = globalThis.requestAnimationFrame;
const drawnPage = nextFrame && globalThis.document;
const sayInSight = () => { if (!drawnPage.hidden) nextFrame(() => nextFrame(() => ipcRenderer.send('page-in-sight'))); };
if (drawnPage) {
  sayInSight();
  drawnPage.addEventListener('visibilitychange', sayInSight);
}
