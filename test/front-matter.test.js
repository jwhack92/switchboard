'use strict';
// public/front-matter.js: the properties at the head of a Markdown file.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { marked } = require('marked');
const { splitFrontMatter } = require('../public/front-matter');
const { renderMarkdownSafe } = require('../public/markdown-sanitize');

const PUBLIC = path.join(__dirname, '..', 'public');

test('names and values, whatever their form', () => {
  const { rows, body } = splitFrontMatter([
    '---', 'name: code-review', 'description: "Reads a \\"diff\\": all of it"', "quote: 'it''s'", '# a comment', 'empty:',
    'tools: Read, Grep', 'list:', '  - one', '  - two', 'flat:', '- three', 'metadata:', '  type: user', '  deep:', '    a: 1',
    'folded: >-', '  first line', '  second line', '', '  third', 'literal: |', '  a', '    b', 'long: starts here', '  and ends here',
    'url: https://example.invalid/a:b', '---', '', '# Title', '---', 'text'].join('\n'));
  assert.deepEqual(rows, [
    ['name', 'code-review'], ['description', 'Reads a "diff": all of it'], ['quote', "it's"], ['empty', ''],
    ['tools', 'Read, Grep'], ['list', '- one\n- two'], ['flat', '- three'], ['metadata', 'type: user\ndeep:\n  a: 1'],
    ['folded', 'first line second line\nthird'], ['literal', 'a\n  b'], ['long', 'starts here and ends here'],
    ['url', 'https://example.invalid/a:b'],
  ]);
  assert.equal(body, '\n# Title\n---\ntext');
});

test('Windows line ends, a byte order mark, and ... as the end', () => {
  assert.deepEqual(splitFrontMatter('\uFEFF---\r\nname: a\r\n...\r\nText\r\n'), { rows: [['name', 'a']], body: 'Text\r\n' });
});

test('what only looks like it stays Markdown', () => {
  for (const text of ['# Title\n---\na: b\n---', '---\n\n---\n', '---\nJust a sentence.\n---\n', '---\nname: a\n', '----\na: b\n----', '', '---\nName: a\nand a sentence\n---']) {
    assert.equal(splitFrontMatter(text), null, JSON.stringify(text));
  }
});

/** With the real parser and sanitiser. */
function page() {
  const context = vm.createContext({
    renderMarkdownSafe: (text, parse) => renderMarkdownSafe(text, parse || ((s) => marked.parse(s))),
    // The page's own one asks the browser (escape-html.test.js).
    escapeHtml: (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
  });
  vm.runInContext(fs.readFileSync(path.join(PUBLIC, 'front-matter.js'), 'utf8'), context);
  return context;
}

test('it is drawn as a table above the text, and none of it is markup', () => {
  const html = page().renderMarkdownDocument('---\nname: <img src=x onerror=alert(1)>\n"a<b": "\\"><script>"\n---\n# T\n<b>x</b>\n');
  assert.match(html, /^<table class="front-matter"[^>]*><tbody><tr><th scope="row">name<\/th><td>&lt;img src=x onerror=alert\(1\)&gt;<\/td><\/tr>/);
  assert.ok(html.includes('<h1>T</h1>'));
  assert.ok(!/<(?:img|script|b|hr)\b/.test(html), html);
  assert.equal(page().renderMarkdownDocument('# T'), '<h1>T</h1>\n');
});

test('a parser of the caller and a change of the Markdown before it work alone and together, and only on what is below the table', () => {
  const { renderMarkdownDocument } = page();
  const parse = (s) => `<p>${s.trim()}</p>`;
  const prepare = (s) => s.replace('[[a]]', '[a](b.md)');
  const text = '---\nlink: "[[a]]"\n---\n[[a]]';
  const below = (html) => html.replace(/^<table.*<\/table>/, '');
  assert.equal(below(renderMarkdownDocument(text, { parse })), '<p>[[a]]</p>');
  assert.equal(below(renderMarkdownDocument(text, { prepare })), '<p><a href="b.md">a</a></p>\n');
  assert.equal(below(renderMarkdownDocument(text, { parse, prepare })), '<p>[a](b.md)</p>');
  assert.match(renderMarkdownDocument(text, { prepare }), /<td>\[\[a\]\]<\/td>/);
  assert.equal(renderMarkdownDocument('[[a]]', { parse, prepare }), '<p>[a](b.md)</p>');
});

test('every preview of a Markdown file goes through it', () => {
  for (const file of fs.readdirSync(PUBLIC).filter((f) => f.endsWith('.js') && !/^(codemirror-|markdown-sanitize|front-matter)/.test(f))) {
    const calls = fs.readFileSync(path.join(PUBLIC, file), 'utf8').split('\n').filter((line) => /renderMarkdownSafe\(\w/.test(line) && !/^\s*(\/\/|\*)/.test(line));
    // The history shows messages and the page Ask an answer, which are no files.
    assert.equal(calls.length, ['jsonl-viewer.js', 'ask-page.js'].includes(file) ? 1 : 0, `${file}: ${calls}`);
  }
  const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
  assert.ok(html.includes('src="front-matter.js"') && html.includes('href="front-matter.css"'));
});

test('a long block costs no time', () => {
  const from = Date.now();
  splitFrontMatter('---\n' + 'a: "' + '\\"'.repeat(200000) + '\n' + '  x\n'.repeat(100000) + '---\n');
  splitFrontMatter('---\n' + 'a' .repeat(1e6));
  assert.ok(Date.now() - from < 1000);
});

test('a value of 200,000 lines', () => {
  const { rows } = splitFrontMatter(`---\na:\n${' x\n'.repeat(200000)}---\n`);
  assert.equal(rows[0][1].length, 399999);
});
