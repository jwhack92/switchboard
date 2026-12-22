// unheard-failure.js: something the user pressed was asked of the main process, that failed, and
// nobody in the page said so: a pin that could not be written because the disk is full, a link
// the system has no program for. Every place that says it itself comes first; this hears what is left.
//
// Depends on globals: showStatusNote (status-note.js), failureReason (failure-note.js)

(function () {
  'use strict';

  const NOTE_MS = 12000;
  const FROM_MAIN = /^Error invoking remote method '/;

  window.addEventListener('unhandledrejection', (e) => {
    const message = String(e.reason?.message || e.reason || '');
    // A fault of the page itself is for the log: its words would tell the user nothing.
    if (!FROM_MAIN.test(message)) return;
    // Many at once, of one disk that is full, are one line.
    showStatusNote({ key: 'unheard-failure', text: `This did not work: ${failureReason(message)}`, error: true, ms: NOTE_MS });
  });
})();
