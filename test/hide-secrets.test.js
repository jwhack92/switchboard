'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { hideSecrets } = require('../hide-secrets');

// Invented, and put together here so that no scanner takes this file for a leak.
const KEY = ['sk', 'ant', 'api03', 'abcDEF123ghiJKL456'].join('-');
const HUB = 'ghp' + '_' + 'a1B2c3D4e5F6g7H8i9J0k1L2';

test('hide-secrets: keys, passwords and random runs go, and the words around them stay', () => {
  for (const [text, expected] of [
    [`Use ${KEY} for this?`, 'Use [hidden] for this?'],
    [`push with ${HUB}`, 'push with [hidden]'],
    ['run DB_PASSWORD=hunter2 npm start', 'run DB_PASSWORD=[hidden] npm start'],
    ['{"apiKey": "abc def"}', '{"apiKey": [hidden]}'],
    ['login --token abc --user me', 'login --token [hidden] --user me'],
    ['the password is hunter2 okay', 'the password is [hidden] okay'],
    ['curl https://me:word@example.invalid/x', 'curl https://[hidden]@example.invalid/x'],
    ['-H Authorization: Bearer abcdefgh1234', '-H Authorization: Bearer [hidden]'],
    ['key eyJhbGciOiJIUzI1.eyJzdWIiOiIx.abc-def', 'key [hidden]'],
    ['a -----BEGIN RSA PRIVATE KEY----- MIIE', 'a [hidden]'],
    ['commit 0123456789abcdef0123456789abcdef', 'commit [hidden]'],
    ['value q7Zk29fLm3XwP8sT1vBn', 'value [hidden]'],
  ]) assert.equal(hideSecrets(text), expected);
});

test('hide-secrets: ordinary questions and names stay as they are', () => {
  for (const text of [
    'Claude needs your permission', 'Which database should I use, Postgres 16 or SQLite?',
    'Edit src/components/very_long_component_name_2.test.js?', 'Fix the token counter', 'fix-login-page-for-version-2',
    'Run npm test -- test/a.test.js', 'asking about task-runner-is-broken',
  ]) assert.equal(hideSecrets(text), text);
  assert.equal(hideSecrets(undefined), '');
});

test('hide-secrets: a long hostile text takes no time', () => {
  const from = process.hrtime.bigint();
  for (const text of ['password'.repeat(5000), '-'.repeat(40000), 'a-token-'.repeat(5000), 'a:' + '/'.repeat(40000)]) hideSecrets(text);
  assert.ok(Number(process.hrtime.bigint() - from) / 1e6 < 500);
});
