'use strict';
// KeyTitles of the page (public/key-titles.js) for a test that builds a page by hand:
// the real one, with the keys nobody has changed.

const { createAppKeys } = require('../public/app-keys');
const { createKeyTitles } = require('../public/key-titles');

const keyTitles = ({ mac = false } = {}) => createKeyTitles({ platform: mac ? 'darwin' : 'win32', AppKeys: createAppKeys({ mac }) });

module.exports = { keyTitles };
