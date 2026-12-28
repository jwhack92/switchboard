'use strict';
// One word for one thing. The words that went, and what is said instead: a text
// of the app, of Help or of the README that has one of them again fails here.
// Only texts are read, no comments and no names in the code.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const acorn = require('acorn');

const ROOT = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

const GONE = [
  [/\b(Global|Project) Settings\b/, 'Global settings; Folder settings for a folder, Project settings for a project'],
  [/\bAgent Files\b|\bAgent files (tab|list)\b|\b[Tt]abs? Plans\b|\bPlans tab\b/, 'Notes, and Memory or Plans on that page'],
  [/\bView messages\b/, 'Message history'],
  [/\bAdd project( folder)?…/, 'Add folder…: a group of the Sessions list is a folder, a project is on the Projects tab'],
  [/\bCreate scheduled task\b/, 'New scheduled task'],
  [/\bStop tasks\b|>Schedules</, 'Stop scheduled tasks; Scheduled tasks. A task is one of tasks.json'],
  [/\bWaiting for you\b|\b[Nn]eeds? (your )?input\b/, 'Needs you'], // "2 waiting for you" is another thing: they rest, and the next step is the user's
  [/\b(Snoozed?|Wake now|Take it back)\b/, 'Set aside, Bring back'],
  [/\bRetry\b/, 'Try again'],
  [/\bwith config\b/, 'with options'],
  [/\bUnified\b|\bSide-by-Side\b/, 'Inline, Side by side'],
  [/\bRe-sort\b/, 'Sort the list now'],
  [/\b(spawn|spawning|PTY|CLI)\b/, 'start; terminal; program'],
  [/\bin Finder\b/, 'Open folder; Show in folder: most run this on Windows'],
  [/\bReveal in\b|\bdefault application\b/, 'Show in; default program'],
  [/\w\.\.\.$/, 'the one character …'],
];
// What Claude Code itself says, and what is typed into a search.
const ALLOWED = /^Claude needs your input|^\^?Claude/;

/** The texts of a script: strings with a blank or a capital in them, and the text and names in its HTML. */
function textsOf(source) {
  const found = [];
  const add = (node, text) => {
    const parts = /<[a-z!/]/i.test(text)
      ? [...text.matchAll(/(?:title|placeholder|aria-label)="([^"]+)"/g), ...text.matchAll(/(>[^<>]+<)/g)].map(([, one]) => one)
      : [text];
    for (const part of parts) if (/[A-Z]|\S \S/.test(part)) found.push({ line: node.loc.start.line, text: part.trim() });
  };
  (function walk(node, parent) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach((one) => walk(one, parent)); return; }
    const called = node.type === 'CallExpression' && (node.callee.object?.name || node.callee.name);
    if (['console', 'require', 'log', 'note', 'warn'].includes(called)) return;
    if (node.type === 'Property' && ['also', 'words', 'from'].includes(node.key.name)) return; // to be found by, not to be read
    if (node.type === 'NewExpression' && node.callee.name === 'Error') return;
    if (node.type === 'Literal' && typeof node.value === 'string') add(node, node.value);
    if (node.type === 'TemplateLiteral') add(node, node.quasis.map((one) => one.value.cooked).join('{}'));
    for (const key of Object.keys(node)) if (key !== 'loc') walk(node[key], node);
  })(acorn.parse(source, { ecmaVersion: 'latest', locations: true }), null);
  return found;
}

const wrongIn = (file, texts) => texts.flatMap(({ line, text }) => GONE
  .filter(([word]) => word.test(text) && !ALLOWED.test(text))
  .map(([, instead]) => `${file}:${line} "${text.slice(0, 80)}" → ${instead}`));

test('no text of the pages has a word that went', () => {
  const files = fs.readdirSync(path.join(ROOT, 'public')).filter((name) => name.endsWith('.js') && !/-(bundle|setup|marks)\.js$|^code-highlight/.test(name));
  assert.ok(files.length > 100);
  assert.deepEqual(files.flatMap((name) => wrongIn(`public/${name}`, textsOf(read(`public/${name}`)))), []);
});

test('nor has the page itself, the README or a page of docs/', () => {
  const plain = (file) => read(file).split('\n').map((text, i) => ({ line: i + 1, text }));
  const html = plain('public/index.html').map((one) => ({ ...one, text: one.text.replace(/<!--.*?-->|^(?!.*<).*$/g, '') }));
  assert.deepEqual(wrongIn('public/index.html', html), []);
  // Not for the user of the app: how it is built, and what an old version called something.
  const others = ['customizing-colors.md', 'development.md', 'electron-44.md', 'keep-running.md', 'upgrade.md'];
  const docs = fs.readdirSync(path.join(ROOT, 'docs')).filter((name) => name.endsWith('.md') && !others.includes(name));
  assert.ok(docs.length >= 10, String(docs));
  for (const file of ['README.md', ...docs.map((name) => `docs/${name}`)]) assert.deepEqual(wrongIn(file, plain(file)), []);
});

test('what is read as a text', () => {
  const texts = textsOf('// Retry\nsay("Retry"); const a = { also: "Retry it" }; el.innerHTML = `<b title="Stop tasks">${x} now</b>`; console.warn("Retry now")');
  assert.deepEqual(texts.map(({ text }) => text), ['Retry', 'Stop tasks', '>{} now<']);
});
