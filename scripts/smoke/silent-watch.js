'use strict';

// Loaded into the app before its own code (electron -r, by stays-old.js): fs.watch as it is on
// a drive that tells nothing. While globalThis.smokeSilent is true no watch says a word, and
// none says that it does not.

const fs = require('fs');

const { watch } = fs;
fs.watch = function watchUnlessSilent(name, ...rest) {
  const listener = rest.findLastIndex((arg) => typeof arg === 'function');
  if (listener >= 0) {
    const tell = rest[listener];
    rest[listener] = (...event) => { if (!globalThis.smokeSilent) tell(...event); };
  }
  return watch.call(this, name, ...rest);
};
