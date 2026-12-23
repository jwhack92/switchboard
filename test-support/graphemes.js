'use strict';
// test-support/graphemes.js: the addon that says how wide a character is, with the widths a page gets.
//
// It decodes its table while it is loaded: with atob in a page, with Buffer where there is one.
// Node puts what Buffer decodes into a larger block that is shared, and the addon reads that block
// from its beginning. So a test got the right widths or wrong ones (an emoji of one cell), by the
// version of Node and by what had been decoded before. Without Buffer it does what it does in a page.

const own = Object.getOwnPropertyDescriptor(globalThis, 'Buffer');
delete globalThis.Buffer;
try {
  module.exports = require('@xterm/addon-unicode-graphemes');
} finally {
  Object.defineProperty(globalThis, 'Buffer', own);
}
