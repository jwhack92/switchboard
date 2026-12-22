'use strict';
// The search behind the sidebar and the project page, on the start of each
// conversation: conversation-search.js over the real SQL of db.js, which loads only under Electron's ABI, so its tests run in the Electron binary run as Node, on a
// data folder of their own (the pattern of test/db-schema-projects.test.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { createThreadHost } = require('../test-support/thread-host');

const APP_DIR = path.join(__dirname, '..');
const ENV = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
const host = createThreadHost({ execPath: require('electron'), cwd: APP_DIR, env: ENV });

/** Runs `body` with `db` = the real db.js on a fresh data folder; answers what it returns. */
async function inDb(body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-search-'));
  try {
    const code = `const db = require(${JSON.stringify(path.join(APP_DIR, 'db.js'))});
      const add = (id, title, body, type = 'session') => db.upsertSearchEntries([{ id, type, folder: 'f', title, body }]);
      const { wordsOf } = require('./search-text');
      const ids = (type, q, titleOnly) => db.searchByType(type, wordsOf(q), { titleOnly });
      const page = (all) => require('./conversation-search').createConversationSearch({
        index: { query: async () => null, state: () => ({}) }, titles: () => [],
        sessions: () => all.map((sessionId) => ({ sessionId, folder: 'f', listed: true })), searchStart: (words, o) => db.searchByType('session', words, o) });
      (async () => { ${body} })().then((out) => {
        db.closeDb();
        console.log(JSON.stringify(out));
      }, (err) => { console.error(err); process.exit(1); });`;
    const r = await host.run({ code, env: { ...ENV, SWITCHBOARD_DATA_DIR: dir }, timeout: 60000 });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout.trim().split('\n').pop());
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

test('search: one or two characters find the sessions that contain them, on the sidebar and on the project page', async () => {
  const out = await inDb(`
    add('body', 'first title', 'fix the UI of the db \\u4e2d\\u6587 at 5% in a_b');
    add('title', 'CI pipeline', 'nothing here');
    add('other', 'zzz', 'xyxyx');
    add('plan.md', 'UI plan', 'text', 'plan');
    const all = ['body', 'title', 'other'];
    const both = async (q) => [ids('session', q).sort(), (await page(all).within(q, all)).sort()];
    return {
      UI: await both('UI'), ui: await both('ui'), db: await both('db'), han: await both('\\u4e2d\\u6587'), ci: await both('ci'),
      percent: await both('5%'), percentAlone: await both('%'), underscore: await both('a_'), underscoreAlone: await both('_'),
      none: await both('qq'), empty: await both(''), three: await both('the'), upper: await both('PIPE'),
      scoped: await page(all).within('ui', ['title', 'other']),
      titles: ['ui', 'ci'].map(q => ids('session', q, true)),
      plan: ids('plan', 'ui'),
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

test('search: every hit comes back, also a long text among many short ones', async () => {
  const out = await inDb(`
    for (let i = 0; i < 60; i++) { add('s' + i, 'deploy ' + i, 'deploy'); add('p' + i, 'x', 'deploy', 'plan'); }
    add('live', 'long one', 'words '.repeat(1000) + 'deploy');
    return { hits: ids('session', 'deploy').length, live: ids('session', 'deploy').includes('live'),
      short: ids('session', 'de').length, plans: ids('plan', 'deploy').length,
      titles: ids('session', 'deploy', true).length };
  `);
  assert.deepEqual(out, { hits: 61, live: true, short: 61, plans: 60, titles: 60 });
});
