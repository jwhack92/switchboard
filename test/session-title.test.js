'use strict';
// The name given in Switchboard against the title given in Claude Code.

const test = require('node:test');
const assert = require('node:assert/strict');

const { projectsFolder } = require('../test-support/projects-folder');
const { titleToStore } = require('../session-title');

const title = (customTitle) => ({ type: 'custom-title', customTitle });
const answer = { type: 'assistant', message: { content: 'more' } };

test('a name given in Switchboard stays when the session writes on', (t) => {
  const p = projectsFolder(t);
  p.session('w-app', 's1', '/w/app');
  p.append('w-app', 's1', title('cli title'));
  p.cache.refreshFolder('w-app');
  assert.equal(p.db.getMeta('s1').name, 'cli title');

  p.db.setName('s1', 'Mine');
  p.append('w-app', 's1', answer);
  p.cache.refreshFolder('w-app');
  assert.equal(p.db.getMeta('s1').name, 'Mine');
  assert.match(p.db.search.get('s1').title, /^Mine /);
});

test('a title given in Claude Code after the rename is taken, and is what search finds', (t) => {
  const p = projectsFolder(t);
  p.session('w-app', 's1', '/w/app');
  p.db.setName('s1', 'Mine');
  p.append('w-app', 's1', title('first title'));
  // Indexed for the first time with a name already there: the name is the only record of the choice.
  p.cache.refreshFolder('w-app');
  assert.equal(p.db.getMeta('s1').name, 'Mine');

  p.append('w-app', 's1', title('second title'));
  p.cache.refreshFolder('w-app');
  assert.equal(p.db.getMeta('s1').name, 'second title');
  assert.match(p.db.search.get('s1').title, /^second title /);
});

test('a scan of all folders keeps the names that are there and stores the titles of the rest', async (t) => {
  const p = projectsFolder(t);
  for (const id of ['s1', 's2']) {
    p.session('w-app', id, '/w/app');
    p.append('w-app', id, title('cli title'));
  }
  p.db.setName('s1', 'Mine');
  await p.scan();
  assert.equal(p.db.getMeta('s1').name, 'Mine');
  assert.equal(p.db.getMeta('s2').name, 'cli title');
  assert.match(p.db.search.get('s1').title, /^Mine /);
});

test('titleToStore: only a title that is new, or a session without a name', () => {
  assert.equal(titleToStore({ customTitle: null }, null, null), null);
  assert.equal(titleToStore({ customTitle: 'A' }, null, null), 'A');
  assert.equal(titleToStore({ customTitle: 'A' }, null, 'Mine'), null);
  assert.equal(titleToStore({ customTitle: 'A' }, { headHash: 'h', customTitle: 'A' }, 'Mine'), null);
  assert.equal(titleToStore({ customTitle: 'A' }, { headHash: 'h', customTitle: 'A' }, null), 'A', 'the name was taken away again');
  assert.equal(titleToStore({ customTitle: 'B' }, { headHash: 'h', customTitle: 'A' }, 'Mine'), 'B');
  assert.equal(titleToStore({ customTitle: 'A' }, { headHash: 'h', customTitle: null }, 'Mine'), 'A', 'its first title, given after the rename');
});
