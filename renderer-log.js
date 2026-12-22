'use strict';
// renderer-log.js: at which level a window's console message goes into the app log.

// Messages that are written for a reason but call for nothing. They stay in the
// log, at debug, where they do not hide a real warning or error.
const HARMLESS = [
  /^\[focus\] page-load /,                                            // focus-watch.js, one for every window load
  /^task queue exceeded allotted deadline by \d+ms/,                  // xterm.js, an idle task that ran long
  /^Blocked script execution in 'switchboard-preview:/,               // viewer-panel.js shows HTML files without scripts
];

// Electron's own start-up script writes this pair for the frame that draws a PDF
// (seen 2026-12-21: one pair for each PDF opened, and the PDF is drawn).
const SANDBOX_SOURCE = 'node:electron/js2c/sandbox_bundle';
const PDF_FRAME = /^(Electron sandboxed_renderer\.bundle\.js script failed to run|TypeError: object null is not iterable)/;

const LEVELS = { warning: 'warn', 2: 'warn', error: 'error', 3: 'error' };   // by name, or by number in older Electron

/** 'error', 'warn' or 'debug'; null when the message is not logged. */
function rendererLogLevel(level, message, sourceId) {
  const own = LEVELS[level];
  if (!own) return null;
  const text = String(message);
  const harmless = HARMLESS.some((re) => re.test(text)) || (sourceId === SANDBOX_SOURCE && PDF_FRAME.test(text));
  return harmless ? 'debug' : own;
}

module.exports = { rendererLogLevel };
