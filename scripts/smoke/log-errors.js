'use strict';

// Faults that only the app's log tells of. A handler that throws answers the page
// with an error that the page may swallow, and a promise nobody waits for says
// nothing at all: no check of the screen sees either. No Electron.

const FAULTS = [/Error occurred in handler for/, /unhandled ?rejection|origin=uncaughtException/i, /is not a function\b/, /MaxListenersExceededWarning/];
// What a page says comes a second time in the log. Its console is listened to already (app.js).
const FROM_PAGE = /\[renderer:\d+\]/;
const CODES = /\x1b\[[\d;]*m/g;

/** take(chunk) for each piece of the log; tell(line) for each line in it that is a fault. */
function createLogErrors(tell) {
  let rest = '';
  return (chunk) => {
    const lines = (rest + chunk).split(/\r?\n/);
    rest = lines.pop();
    for (const line of lines) {
      const text = line.replace(CODES, '').trim();
      if (!FROM_PAGE.test(text) && FAULTS.some((fault) => fault.test(text))) tell(text);
    }
  };
}

module.exports = { createLogErrors };
