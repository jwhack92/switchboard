'use strict';
// TypedDrafts (public/typed-drafts.js) for a page of a test. The same store again is the page after a reload.

const { createTypedDrafts } = require('../public/typed-drafts');
const { pageStore } = require('./page-store');

const typedDrafts = (disk = pageStore(), here = pageStore()) => createTypedDrafts({ disk, here, windows: () => ({ own: 'w1', open: ['w1'] }), later: () => {} });

module.exports = { typedDrafts, pageStore };
