'use strict';
// "Where is it now?" in Help (public/moved-things.js): the form of its lines, and that the old
// names lead to them from everywhere. That each line is true is looked at in the real app, by
// scripts/smoke/moved-things.js, which has a look for every one.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { MOVED_THINGS, textOf, find } = require('../public/moved-things');
const { helpMatches, helpEntryText } = require('../public/help-view');
const { HELP_NEWS } = require('../public/help-news');
const { SETTINGS, wordsFor, settingMatches } = require('../public/settings-list');
const { PLACES } = require('../scripts/smoke/moved-things');
const { cut, load } = require('../test-support/source-cut');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', 'public', file), 'utf8');
const first = (query) => { const [one] = find(query); return one && `${one.entry.id}: ${one.name}`; };

test('each line has a look in the real app, and none is looked for that is gone', () => {
  const ids = MOVED_THINGS.map(({ id }) => id);
  assert.equal(new Set(ids).size, ids.length, 'an id is used twice');
  assert.deepEqual(Object.keys(PLACES).sort(), [...ids].sort());
});

test('a line is short, and says what it was, where, and where it is', () => {
  const places = [...read('help-view.js').split('const SHOW = {')[1].split('\n  };')[0].matchAll(/^ {4}'?([\w-]+)'?: \{/gm)].map((m) => m[1]);
  for (const { id, names, place, now, also, show } of MOVED_THINGS) {
    assert.ok(names.length && names.every(Boolean), id);
    assert.match(place, /^[a-z].*[^.]$/, id);
    assert.match(now, /^[A-Z].*[^.]$/, id);
    assert.ok(now.length <= 170, `${id} is long`);
    assert.ok(also, `${id}: no other words`);
    if (show) assert.ok(places.includes(show), `${id}: nothing to show at ${show}`);
  }
});

test('every old name finds its line, in Help and anywhere else', () => {
  const lost = MOVED_THINGS.flatMap((entry) => entry.names.flatMap((name) => {
    const inHelp = helpMatches(helpEntryText({ text: textOf(entry), where: entry.now, also: entry.also }, ''), name);
    // One name can have stood at two places: with the place it is told apart.
    const elsewhere = find(`${name} ${entry.place}`).some((one) => one.entry === entry && one.name === name);
    return [!inHelp && `Help: ${name}`, !elsewhere && `find: ${name}`].filter(Boolean);
  }));
  assert.deepEqual(lost, []);
  assert.equal(first('git history'), 'header: Git history');
  assert.equal(first('Dissolve'), 'group-apart: Dissolve the group');
  assert.equal(first('fork session'), 'fork: Fork', 'with a word of its place');
  assert.equal(first('ultracode'), 'handoff: Ultracode');
});

test('it keeps out of the way of who looks for something else', () => {
  assert.deepEqual(find('fo'), [], 'two letters');
  assert.deepEqual(find(''), []);
  assert.deepEqual(find('session'), find('session').filter(({ name }) => /session/i.test(name)), 'only the place has the word');
  assert.deepEqual(find('ork'), [], 'the middle of a word');
  assert.deepEqual(find('harbor fork'), []);
  assert.ok(find('open').length <= 3);
});

test('the quick switcher puts it last, says where it is, and goes to its line in Help', async () => {
  const opened = [];
  const { switcherMoved, findSwitcherExtras } = await load(cut('public/switcher-actions.js', 'const SWITCHER_MAX_PROJECTS', '// --- New session in a project or folder ---')
    + cut('public/switcher-actions.js', '/** What had the typed name in an older version', "if (typeof module !== 'undefined'"), {
    file: 'public/switcher-actions.js',
    globals: { window: { MovedThings: { find }, Help: { open: (...args) => opened.push(args) } }, closeCoveringViews: () => opened.push('closed') },
  });
  const { moved, actions } = findSwitcherExtras('dissolve', { projects: [], actions: [], moved: switcherMoved }, new Map());
  assert.equal(actions.length, 0);
  assert.deepEqual([moved.length, moved[0].type, moved[0].name], [1, 'moved', 'Dissolve the group, in the menu of a group of folders']);
  assert.equal(moved[0].where, 'Now: Take the group apart, in the same menu');
  moved[0].run();
  assert.equal(JSON.stringify(opened), JSON.stringify(['closed', ['moved', { entry: 'group-apart' }]]));
  assert.match(read('quick-switcher.js'), /\.\.\.more\.settings, \.\.\.more\.moved\]/);
});

test('the search of the settings knows the groups of before, and what is no setting', async () => {
  const has = (id, query) => { const one = SETTINGS.find((setting) => setting.id === id); return settingMatches(`${one.place}\n${one.label}\n${one.unit || ''}\n${wordsFor(one)}`, query); };
  for (const [id, was] of [['sv-perm-mode', 'Claude'], ['sv-shell-profile', 'Folders and shell'], ['sv-project-base', 'Folders and shell'], ['sv-trayIcon', 'From other programs'], ['sv-answerKey', 'From other programs'],
    ['sv-carry-import', 'Another computer'], ['sv-log-detail', 'Updates and log'], ['sv-ctx-limit', 'Context handoff'], ['sv-ctx-limit', 'Handoff limit (thousand tokens)']]) {
    assert.ok(has(id, was), `${id} by ${was}`);
  }
  const { elsewhereNow } = await load(cut('public/settings-find.js', '  function elsewhereNow(query) {', '  function filter() {'), { file: 'public/settings-find.js', globals: { window: { MovedThings: { find } } } });
  assert.equal(elsewhereNow('git history'), 'No setting. “Git history” was in the terminal header. Now: Behind … in the terminal header.');
  assert.equal(elsewhereNow('harbor'), '');
});

test('it opens from What is new, and from nothing else by itself', () => {
  assert.ok(HELP_NEWS.flatMap((batch) => batch.entries).some(({ show }) => show === 'moved'));
  const openers = fs.readdirSync(path.join(__dirname, '..', 'public')).filter((file) => file.endsWith('.js') && /Help\.open\('moved'/.test(read(file)));
  assert.deepEqual(openers, ['switcher-actions.js']);
});
