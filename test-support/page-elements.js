'use strict';
// The helpers of public/utils.js that make elements, as text: a test that runs
// a script of the page in a context of its own runs this in it before.

const { cut } = require('./source-cut');

module.exports = { ELEMENTS: cut('public/utils.js', 'function makeEl(', 'function escapeHtml(') };
