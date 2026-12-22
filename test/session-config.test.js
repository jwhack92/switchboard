'use strict';
// public/session-config.js: which settings a session or a scheduled run starts with.

const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveOptions } = require('../public/session-config');

test('a damaged default does not keep a session or a scheduled run from starting', () => {
  const options = resolveOptions('claude', { permissionMode: 'yolo', dangerouslySkipPermissions: 'yes', addDirs: 5, chrome: true, preLaunchCmd: 'a\nb' }, { model: 'opus' });
  assert.equal(options.permissionMode, null, 'Claude asks, as without a setting');
  assert.equal(options.dangerouslySkipPermissions, false);
  assert.equal(options.addDirs, '');
  assert.equal(options.preLaunchCmd, '');
  assert.equal(options.chrome, true);
  assert.equal(options.model, 'opus');
});

test('what the user has just chosen is still refused in words', () => {
  assert.throws(() => resolveOptions('claude', {}, { permissionMode: 'yolo' }), /“Permission mode” has a value that Switchboard does not know: yolo/);
});
