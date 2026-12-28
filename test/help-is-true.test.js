'use strict';
// Help and the docs against the app: from the app to the words. What a menu, the
// quick switcher or the settings offer has to be said somewhere, and a name that
// Help or the docs say has to be in the app.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { HELP_NEWS, HELP_NEWS_GROUPS } = require('../public/help-news');
const { HELP_MORE } = require('../public/help-more');
const { helpMatches, helpEntryText } = require('../public/help-view');
const { SETTINGS } = require('../public/settings-list');

const ROOT = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\r\n/g, '\n');
const listed = (dir, end) => fs.readdirSync(path.join(ROOT, dir)).filter((name) => end.test(name)).map((name) => path.join(dir, name));

const entries = [...HELP_NEWS.flatMap((batch) => batch.entries), ...HELP_MORE];
// For developers, in French, or about an older version: their bold words are not names of the app.
const DOCS = ['README.md', ...listed('docs', /\.md$/).filter((file) => !/development|customizing-colors|upgrade/.test(file))];
const said = [...DOCS.map(read), ...entries.map(({ text, where }) => `${text}\n${where}`)].join('\n');

/** What the app is made of, without its comments and without Help itself. */
const app = [...listed('.', /\.js$/), ...listed('public', /\.(?:js|html)$/).filter((file) => !/-bundle\.js|help-(?:news|more)|keyboard-keys/.test(file))]
  .map(read).join('\n').replace(/^\s*(?:\/\/|\*).*$/gm, '').replace(/\\u2026/g, '…').replace(/\\'/g, "'");

const without = (name) => name.replace(/…$/, '');

test('every setting is said in Help or in the docs', () => {
  const plain = said.toLowerCase();
  // In the docs in other words, for each of which one would look elsewhere.
  const IN_OTHER_WORDS = {
    'sv-worktree-name': 'worktree', 'sv-ctx-limit': 'its limits are in **folder settings**', 'sv-ctx-rearm': 'its limits are in **folder settings**',
    'sv-notify-example': 'notify when a session needs you', 'sv-speak-replies': 'what is spoken', 'sv-speak-alerts': 'what is spoken',
    'sv-speech-rate': 'the speed', 'sv-speech-window': 'the longest reply', 'sv-keep-copies': 'how much space the copies may use',
    'sv-terminal-font-size': '**terminal font**, its size', 'sv-check-updates-btn': 'check for updates',
  };
  const missing = SETTINGS.filter(({ id, label }) => !plain.includes(IN_OTHER_WORDS[id] || label.toLowerCase()));
  assert.deepEqual(missing.map(({ id, label }) => `${id}: ${label}`), []);
  assert.deepEqual(Object.keys(IN_OTHER_WORDS).filter((id) => !SETTINGS.some((one) => one.id === id)), []);
});

test('every entry of the menus is said in Help or in the docs', () => {
  const names = (file) => [...read(file).replace(/^\s*(?:\/\/|\*).*$/gm, '').matchAll(/\blabel: (?:[^'\n]{0,60}\? )?'([A-Z][^']*)'(?: : '([^']+)')?/g)].flatMap(([, one, other]) => [one, other].filter(Boolean));
  // What says all there is to say by its name, or is said in other words.
  const PLAIN = new Set(['Back', 'Forward', 'More', 'Dismiss', 'Move to window…', 'Agents', 'Claude', 'Terminal', 'New session', 'Unarchive', 'Archive', 'Unpin', 'Unmute', 'Set aside until another time…', 'Stop keeping a copy', 'Other folders', 'No folder yet']);
  const missing = ['public/sidebar-menu.js', 'public/view-menu.js'].flatMap(names)
    .filter((name) => !PLAIN.has(name) && !said.toLowerCase().includes(without(name).toLowerCase()));
  assert.ok(names('public/sidebar-menu.js').length > 25, 'the menu is written in another way now');
  assert.deepEqual(missing, []);
});

test('a setting that is named with its place is there, under this name', () => {
  const labels = new Set([...SETTINGS.map(({ label }) => label), ...SETTINGS.map(({ place }) => place)]);
  const wrong = [];
  for (const { id, where } of entries) {
    const named = /Settings: ([^.]+)/.exec(where)?.[1];
    // "Terminal theme, Terminal font", "X, and Y": each is one.
    for (const name of named ? named.split(/, (?:and )?/) : []) if (!labels.has(name)) wrong.push(`${id}: ${name}`);
  }
  for (const file of DOCS) {
    for (const [, name] of read(file).matchAll(/\*\*([^*\n]+)\*\* in \*\*Global settings\*\*/g)) {
      if (!labels.has(name) && !app.includes(name)) wrong.push(`${file}: ${name}`);
    }
    for (const [, name] of read(file).matchAll(/\*\*Global settings\*\*, \*\*([^*\n]+)\*\*/g)) if (!labels.has(name)) wrong.push(`${file}: ${name}`);
  }
  assert.deepEqual(wrong, []);
});

test('a name in bold in the docs is in the app', () => {
  // Put together in the code, from a number, a time or one of two words.
  const MADE = new Set(['Go on after', 'Ask the session to do it', 'Ask the session to solve it', 'Descriptions by Haiku', '✉ 2 waiting', 'Global settings > Keep sessions running when Switchboard closes']);
  const wrong = [];
  for (const file of DOCS) {
    // At the start of a line or an entry it can be a heading, and of a table a key.
    for (const line of read(file).split('\n')) {
      if (line.startsWith('|')) continue;
      const rest = line.replace(/^\s*(?:[-*]|\d+\.)?\s*\*\*[^*]+\*\*/, '');
      for (const [, name] of rest.matchAll(/\*\*([^*]+)\*\*/g)) {
        if (!MADE.has(name) && !name.startsWith('[') && !app.includes(name) && !app.includes(without(name))) wrong.push(`${file}: ${name}`);
      }
    }
  }
  assert.deepEqual(wrong, []);
});

// The order of help-view.js: batch by batch, in each the groups.
const inOrder = [...HELP_NEWS.map((batch) => batch.entries), HELP_MORE].flatMap((list) =>
  HELP_NEWS_GROUPS.flatMap(({ id, title }) => list.filter((entry) => entry.group === id).map((entry) => ({ id: entry.id, text: helpEntryText(entry, title) }))));

test('the words for the newest features find them first', () => {
  const first = {
    'pull request': 'pull-make', 'make a pull request': 'pull-make', 'failed check': 'pull-log', 'stays running': 'keep-running', 'keep running': 'keep-running',
    behind: 'bring-in', 'bring in': 'bring-in', fetch: 'bring-in', answer: 'answer-to', reviewed: 'reviewed-by', 'whole answer': 'whole-answer', decision: 'keep-claude', tomorrow: 'keep-todos', 'small window': 'answer-box', notes: 'notes-page', 'ask a question': 'ask',
    stuck: 'asked-last', 'not sent': 'not-sent', 'new terminal': 'new-terminal',
    'same file': 'shared-go', 'last tests': 'last-tests', 'lines prompt': 'lines-to-prompt', 'line is wrong': 'tell-line', 'have ended': 'ended-files',
  };
  const found = Object.fromEntries(Object.keys(first).map((words) => [words, inOrder.find(({ text }) => helpMatches(text, words))?.id]));
  assert.deepEqual(found, first);
});

test('what left the screen for a menu is found in Help by the words it had there', () => {
  const found = (words) => entries.filter((entry) => helpMatches(helpEntryText(entry), words)).map(({ id }) => id);
  const wanted = {
    'titles only': 'search-all', Tt: 'search-all', bookmarks: 'bookmarks', export: 'messages', 'wrap lines': 'changes', inline: 'changes', 'side by side': 'changes', 'one file': 'changes',
    'by session': 'changed-by', gitignore: 'commit-staged', 'go to line': 'symbols', 'copy path': 'symbols', 'new track': 'projects', 'attach folder': 'projects', 'mark as done': 'projects',
    'scheduled tasks': 'projects', tasks: 'tasks-json', 'usage limits': 'stats', voice: 'voice',
  };
  assert.deepEqual(Object.entries(wanted).filter(([words, id]) => !found(words).includes(id)).map(([words]) => words), []);
});
