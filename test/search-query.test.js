'use strict';
// The search behind the sidebar and the project page: search-query.js, and the
// SQL in db.js that uses it. db.js loads only under Electron's ABI, so its tests
// run in the Electron binary run as Node, on a data folder of their own (the
// pattern of test/db-schema-projects.test.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { tooShortForIndex, matchText, likePattern } = require('../search-query');

const APP_DIR = path.join(__dirname, '..');
const electronBin = require('electron');

/** Runs `body` with `db` = the real db.js on a fresh data folder; answers what it returns. */
function inDb(body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-search-'));
  try {
    const code = `const db = require(${JSON.stringify(path.join(APP_DIR, 'db.js'))});
      const add = (id, title, body, type = 'session') => db.upsertSearchEntries([{ id, type, folder: 'f', title, body }]);
      const out = (() => { ${body} })();
      db.closeDb();
      console.log(JSON.stringify(out));`;
    const r = spawnSync(electronBin, ['-e', code], {
      cwd: APP_DIR, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', SWITCHBOARD_DATA_DIR: dir }, encoding: 'utf8',
    });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout.trim().split('\n').pop());
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('search query: one and two characters are too short for the index, counted as characters', () => {
  for (const q of ['a', 'UI', '中文', '\u{1F600}\u{1F600}']) assert.equal(tooShortForIndex(q), true, q);
  for (const q of ['fix', '中文字', '\u{1F600}ab']) assert.equal(tooShortForIndex(q), false, q);
});

test('search query: LIKE wildcards and quotes in the typed text are literal', () => {
  assert.equal(likePattern('a%'), '%a\\%%');
  assert.equal(likePattern('_\\'), '%\\_\\\\%');
  assert.equal(matchText('say "hi"', false), '"say ""hi"""');
  assert.equal(matchText('spec.md', true), 'title:"spec.md"');
});

test('search: one or two characters find the sessions that contain them, on the sidebar and on the project page', () => {
  const out = inDb(`
    add('body', 'first title', 'fix the UI of the db \\u4e2d\\u6587 at 5% in a_b');
    add('title', 'CI pipeline', 'nothing here');
    add('other', 'zzz', 'xyxyx');
    add('plan.md', 'UI plan', 'text', 'plan');
    const all = ['body', 'title', 'other'];
    const both = (q) => [db.searchByType('session', q).map(r => r.id).sort(), db.searchSessionIds(q, all).sort()];
    return {
      UI: both('UI'), ui: both('ui'), db: both('db'), han: both('\\u4e2d\\u6587'), ci: both('ci'),
      percent: both('5%'), percentAlone: both('%'), underscore: both('a_'), underscoreAlone: both('_'),
      none: both('qq'), empty: both(''), three: both('the'), upper: both('PIPE'),
      scoped: db.searchSessionIds('ui', ['title', 'other']),
      titles: ['ui', 'ci'].map(q => db.searchByType('session', q, true).map(r => r.id)),
      plan: db.searchByType('plan', 'ui').map(r => r.id),
    };
  `);
  const twice = (...ids) => [ids, ids];
  assert.deepEqual(out, {
    UI: twice('body'), ui: twice('body'), db: twice('body'), han: twice('body'), ci: twice('title'),
    percent: twice('body'), percentAlone: twice('body'), underscore: twice('body'), underscoreAlone: twice('body'),
    none: twice(), empty: twice(), three: twice('body'), upper: twice('title'),
    scoped: [], titles: [[], ['title']], plan: ['plan.md'],
  });
});

test('search: every hit comes back, also a long text among many short ones', () => {
  const out = inDb(`
    for (let i = 0; i < 60; i++) { add('s' + i, 'deploy ' + i, 'deploy'); add('p' + i, 'x', 'deploy', 'plan'); }
    add('live', 'long one', 'words '.repeat(1000) + 'deploy');
    const ids = (type, q) => db.searchByType(type, q).map(r => r.id);
    return { hits: ids('session', 'deploy').length, live: ids('session', 'deploy').includes('live'),
      short: ids('session', 'de').length, plans: ids('plan', 'deploy').length,
      titles: db.searchByType('session', 'deploy', true).length };
  `);
  assert.deepEqual(out, { hits: 61, live: true, short: 61, plans: 60, titles: 60 });
});
