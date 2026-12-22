'use strict';
// What Help lists as new (public/help-news.js), and the rules of its dot, search and key.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { HELP_NEWS, HELP_NEWS_GROUPS } = require('../public/help-news');
const { HELP_MORE } = require('../public/help-more');
const { KEY_GROUPS } = require('../public/keyboard-keys');
const { helpHasNews, helpMatches, helpQuestion, helpEntryText, helpKey: keyOfHelp, helpNewsIds } = require('../public/help-view');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', 'public', file), 'utf8');
const entries = [...HELP_NEWS.flatMap((batch) => batch.entries), ...HELP_MORE];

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
  // Help shows a batch in its groups: a group is what one reads at once.
  for (const batch of HELP_NEWS) {
    assert.ok(batch.title && batch.entries.length, batch.title);
    for (const id of groups) assert.ok(batch.entries.filter((entry) => entry.group === id).length <= 20, `${batch.title}: too much in ${id}`);
  }
});

test('the newest batch is on top', () => {
  const times = HELP_NEWS.map((batch) => Date.parse(`${batch.title} UTC`));
  assert.ok(times.every((time, i) => time > 0 && (!i || time < times[i - 1])), String(HELP_NEWS.map((batch) => batch.title)));
});

test('the key and the place of an entry are there', () => {
  const keys = new Set(KEY_GROUPS.flatMap((group) => group.keys.map((row) => row.id)));
  const places = [...read('help-view.js').split('const SHOW = {')[1].split('\n  };')[0].matchAll(/^ {4}'?([\w-]+)'?: \{/gm)].map((m) => m[1]);
  const actions = [...read('switcher-actions.js').matchAll(/\badd\([^\n]*?'([\w-]+)', /g)].map((m) => m[1]);
  const settings = [...read('settings-panel.js').matchAll(/id="(sv-[\w-]+)"/g)].map((m) => m[1]);
  settings.push(...[...read('notify-settings.js').matchAll(/key: '(\w+)'/g)].map((m) => `sv-${m[1]}`));
  settings.push(...[...read('from-anywhere.js').matchAll(/id="(sv-\w+)"/g)].map((m) => m[1]), ...[...read('from-anywhere.js').matchAll(/\{ name: '(\w+)', label/g)].map((m) => `sv-${m[1]}`));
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

test('a question is searched for without its small words', () => {
  assert.equal(helpQuestion('How do I see what a session changed?'), 'see session changed');
  assert.equal(helpQuestion('session changed'), '', 'nothing to leave out');
  assert.equal(helpQuestion('how do I'), '', 'nothing left to look for');
  const found = (question) => entries.filter((entry) => helpMatches(helpEntryText(entry, ''), helpQuestion(question))).map((entry) => entry.id);
  assert.equal(found('how do I see what a session changed')[0], 'session-files');
  assert.ok(found('How can I open more windows?').includes('windows'));
  assert.ok(found('where are the settings').includes('settings'));
});

test('a typed word is looked for at the start of words, not in the middle', () => {
  assert.equal(helpMatches('Everywhere, but not over a dialog', 'log'), false);
  assert.equal(helpMatches('Beside the list', 'ide'), false);
  assert.equal(helpMatches('The log of the app', 'log'), true);
  assert.equal(helpMatches('Under CLAUDE.md', 'claude.md'), true);
  assert.equal(helpMatches('Prompts', 'prom'), true, 'while one types');
  assert.equal(helpMatches('A message to all, with @', '@'), true);
  assert.equal(helpMatches('Ctrl+/', 'ctrl+/'), true);
  assert.equal(helpMatches('Set `+` and more', '+'), true);
  assert.equal(helpMatches('Several attempts…', 'attempts…'), true);
  assert.equal(helpMatches('Übersicht', 'über'), true);
});

// What somebody types who does not know the name the app has for it.
test('every feature is found by a word the user would type', () => {
  const words = {
    rewind: 'interrupt', undo: 'interrupt', 'dark mode': 'light', theme: 'terminal-look', font: 'terminal-look', zoom: 'reading-size', snooze: 'aside', later: 'aside', mute: 'mute', voice: 'voice', speech: 'voice', sound: 'sound',
    notifications: 'notify', hotkey: 'own-keys', shortcuts: 'all-keys', tray: 'everywhere', fork: 'fork', duplicate: 'fork', resume: 'restore', startup: 'restore', rename: 'name', tag: 'name',
    label: 'name', star: 'name', favorite: 'name', archive: 'archive', delete: 'tidy', cleanup: 'keep-copy', backup: 'carry', sort: 'list-views', hide: 'filter-turn', shell: 'shell', bash: 'plain-terminal',
    worktree: 'worktrees', branch: 'merge-into', commit: 'commit-staged', push: 'session-work', merge: 'merge-into', diff: 'changes', discard: 'commit-staged', revert: 'edit-change', blame: 'changed-by',
    'pull request': 'pull-checks', pr: 'pull-checks', ci: 'pull-checks', github: 'repository', grep: 'search-all', replace: 'replace-files', screenshot: 'paste-picture', image: 'paste-picture', clipboard: 'terminal-menu',
    queue: 'next-messages', broadcast: 'message-all', schedule: 'scheduled', cron: 'scheduled', todo: 'tasks', 'tasks.json': 'tasks-json', template: 'prompts', snippet: 'prompts', slash: 'prompts', skill: 'prompts',
    autocomplete: 'complete-paths', '@': 'complete-paths', subagent: 'agents', model: 'model', opus: 'model', effort: 'model', cost: 'stats', tokens: 'stats', statistics: 'stats', quota: 'plan-use', usage: 'plan-use',
    ram: 'processes', cpu: 'processes', kill: 'processes', monitor: 'windows', detach: 'windows', split: 'windows', tile: 'grid', transcript: 'messages', export: 'messages', bookmark: 'bookmarks',
    import: 'carry', sync: 'carry', settings: 'settings', preferences: 'settings', update: 'updates', version: 'updates', log: 'log', debug: 'log', ide: 'ide', vscode: 'ide', accept: 'ide',
    permission: 'answers', approve: 'answers', 'plan mode': 'options', dangerously: 'options', chrome: 'options', 'claude.md': 'plans', memory: 'plans', plans: 'plans', phone: 'remote', remote: 'remote', cloud: 'cloud',
    fullscreen: 'full-screen', 'full screen': 'full-screen', handoff: 'handoff', context: 'handoff', compact: 'handoff', sleep: 'awake', exit: 'quit', 'session id': 'search-id', mermaid: 'diagrams', outline: 'symbols',
    group: 'folder-groups', color: 'pin-colors', project: 'projects', track: 'projects', scratch: 'plain-terminal', explorer: 'folder', 'recent files': 'recent', 'start set': 'restore', attempts: 'attempts',
    unread: 'unread', stop: 'stop', terminate: 'stop', 'resume command': 'copy-id', 'hide folder': 'hide-folder', 'folder moved': 'folder-moved', renamed: 'folder-moved', 'closed window': 'closed-window', notes: 'knowledge', phases: 'projects',
  };
  const text = (entry) => helpEntryText(entry, HELP_NEWS_GROUPS.find((group) => group.id === entry.group).title);
  const missed = Object.entries(words).filter(([word, id]) => !helpMatches(text(entries.find((entry) => entry.id === id)), word));
  assert.deepEqual(missed, []);
  const named = new Set(Object.values(words));
  assert.deepEqual(HELP_MORE.map((entry) => entry.id).filter((id) => !named.has(id)), [], 'and each of what is not new has a word here');
});

test('no two entries say the same, and "also" says nothing that is there already', () => {
  assert.equal(new Set(entries.map((entry) => entry.text)).size, entries.length);
  for (const { id, text, where, also } of entries) {
    assert.ok(also, `${id}: no words to find it by`);
    const said = also.split(' ').filter((word) => new RegExp(`(^|[^a-z])${word.replace(/[^a-z0-9]/g, '\\$&')}($|[^a-z])`).test(`${text} ${where}`.toLowerCase()));
    assert.deepEqual(said, [], id);
  }
});

test('F1 opens Help, but in a terminal it goes to the program; Ctrl+Shift+H opens the keys there too', (t) => {
  t.after(() => { delete global.AppKeys; });
  const helpKey = (e, mac) => { global.AppKeys = require('../public/app-keys').createAppKeys({ mac }); return keyOfHelp(e); };
  const at = (...classes) => ({ classList: { contains: (name) => classes.includes(name) } });
  const terminal = at('xterm-helper-textarea');
  assert.equal(helpKey({ key: 'F1', target: at() }, false), 'news');
  assert.equal(helpKey({ key: 'F1', target: terminal }, false), null);
  assert.equal(helpKey({ key: 'F1', ctrlKey: true, target: at() }, false), null);
  assert.equal(helpKey({ key: 'F2', target: at() }, false), null);
  assert.equal(helpKey({ key: 'F1', target: {} }, false), 'news', 'the document has no class');
  const h = { key: 'H', code: 'KeyH', shiftKey: true, target: terminal };
  assert.equal(helpKey({ ...h, ctrlKey: true }, false), 'keys');
  assert.equal(helpKey({ ...h, ctrlKey: true }, true), null);
  assert.equal(helpKey({ ...h, metaKey: true }, true), 'keys');
  assert.equal(helpKey({ ...h, ctrlKey: true, altKey: true }, false), null);
});
