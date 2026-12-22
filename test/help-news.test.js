'use strict';
// What Help lists as new (public/help-news.js), and the rules of its dot, search and key.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { HELP_NEWS, HELP_NEWS_GROUPS } = require('../public/help-news');
const { HELP_KEYS } = require('../public/help-keys');
const { helpHasNews, helpMatches, isHelpKey, helpNewsIds } = require('../public/help-view');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', 'public', file), 'utf8');
const entries = HELP_NEWS.flatMap((batch) => batch.entries);

test('an entry is one plain sentence with a place', () => {
  const groups = new Set(HELP_NEWS_GROUPS.map((group) => group.id));
  for (const { id, group, text, where } of entries) {
    assert.ok(groups.has(group), `${id}: ${group}`);
    assert.match(text, /^[A-Z].*[^.]\.$/, id);
    assert.doesNotMatch(text, /\. [A-Z]/, `${id} is more than one sentence`);
    assert.ok(text.length <= 120, `${id} is long`);
    assert.ok(where && !where.endsWith('.'), id);
  }
  assert.equal(new Set(entries.map((entry) => entry.id)).size, entries.length, 'an id is used twice');
  for (const batch of HELP_NEWS) assert.ok(batch.title && batch.entries.length && batch.entries.length <= 60, batch.title);
});

test('the newest batch is on top', () => {
  const times = HELP_NEWS.map((batch) => Date.parse(`${batch.title} UTC`));
  assert.ok(times.every((time, i) => time > 0 && (!i || time < times[i - 1])), String(HELP_NEWS.map((batch) => batch.title)));
});

test('the key and the place of an entry are there', () => {
  const keys = new Set(HELP_KEYS.map((entry) => entry.id));
  const places = [...read('help-view.js').split('const SHOW = {')[1].split('\n  };')[0].matchAll(/^ {4}'?([\w-]+)'?: \{/gm)].map((m) => m[1]);
  const actions = [...read('switcher-actions.js').matchAll(/\badd\([^\n]*?'([\w-]+)', /g)].map((m) => m[1]);
  const settings = [...read('settings-panel.js').matchAll(/id="(sv-[\w-]+)"/g)].map((m) => m[1]);
  settings.push(...[...read('notify-settings.js').matchAll(/key: '(\w+)'/g)].map((m) => `sv-${m[1]}`));
  for (const { id, key, show } of entries) {
    if (key) assert.ok(keys.has(key), `${id}: no key ${key}`);
    if (!show) continue;
    const [kind, name] = show.split(':');
    const known = { action: actions, setting: settings }[kind] || places;
    assert.ok(known.includes(name || kind), `${id}: nothing to show at ${show}`);
  }
});

test('the dot is there until every entry was shown', () => {
  const news = [{ entries: [{ id: 'b' }] }, { entries: [{ id: 'a' }] }];
  assert.deepEqual(helpNewsIds(news), ['b', 'a']);
  assert.equal(helpHasNews(news, null), true, 'the first start with Help');
  assert.equal(helpHasNews(news, '["a"]'), true, 'an update brought b');
  assert.equal(helpHasNews(news, '["a","b","gone"]'), false);
  assert.equal(helpHasNews(news, '{broken'), true);
  assert.equal(helpHasNews(news, '7'), true);
});

test('the search wants every word, in any order', () => {
  assert.equal(helpMatches('Next, previous change N P', 'change next'), true);
  assert.equal(helpMatches('Next, previous change N P', 'change window'), false);
  assert.equal(helpMatches('Ctrl+Shift+P', 'ctrl+shift+p'), true);
  assert.equal(helpMatches('anything', '  '), true);
});

test('F1 opens Help, but in a terminal it goes to the program', () => {
  const at = (...classes) => ({ classList: { contains: (name) => classes.includes(name) } });
  assert.equal(isHelpKey({ key: 'F1', target: at() }), true);
  assert.equal(isHelpKey({ key: 'F1', target: at('xterm-helper-textarea') }), false);
  assert.equal(isHelpKey({ key: 'F1', ctrlKey: true, target: at() }), false);
  assert.equal(isHelpKey({ key: 'F2', target: at() }), false);
  assert.equal(isHelpKey({ key: 'F1', target: {} }), true, 'the document has no class');
});
