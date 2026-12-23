// The small window for answers (answer-box.js). It has these calls and none of
// the app's own (preload.js). Main hears them from this page only.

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
