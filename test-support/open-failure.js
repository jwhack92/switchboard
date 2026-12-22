'use strict';
// test-support/open-failure.js: public/open-failure.js for a test that runs a
// block of app.js or dialogs.js which opens sessions. Its text goes in front of
// the block; panelElement() stands in for the elements of the panel it draws.
const { cut } = require('./source-cut');

const OPEN_FAILURE = cut('public/open-failure.js', '// open-failure.js: what the window shows') + '\n';

function panelElement() {
  const element = {
    kids: [], textContent: '',
    setAttribute() {}, addEventListener() {}, focus() {}, remove() {},
    appendChild(kid) { this.kids.push(kid); return kid; }, contains: () => false,
    querySelectorAll: () => [], querySelector: () => element,
  };
  return element;
}

module.exports = { OPEN_FAILURE, panelElement };
