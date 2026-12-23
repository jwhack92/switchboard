'use strict';
// The links in a note (public/note-markup.js): which text is one, and what the
// page makes of it. The last tests render with the real marked and sanitizer.

const test = require('node:test');
const assert = require('node:assert/strict');
const { marked } = require('marked');
const { renderMarkdownSafe } = require('../public/markdown-sanitize');
const { findLinks, rewriteLinks, parseHref, headingSlug, noteName, noteTitle } = require('../public/note-markup');

marked.setOptions({ breaks: true, gfm: true });
const keys = (text) => findLinks(text).map((l) => l.key + (l.heading ? '#' + l.heading : ''));
const html = (text) => renderMarkdownSafe(rewriteLinks(text), (t) => marked.parse(t));
const anchors = (text) => [...html(text).matchAll(/<a href="([^"]*)"[^>]*>(.*?)<\/a>/g)].map(([, href, label]) => [parseHref(href), label]);

test('[[name]]: with a text, a heading, a folder, and in a table', () => {
  assert.deepEqual(keys('See [[alpha]] and [[Beta note|the second]], [[gamma#Part two]], [[sub/delta.md]].'),
    ['n:alpha', 'n:Beta note', 'n:gamma#Part two', 'n:sub/delta.md']);
  assert.deepEqual(keys('| a |\n|---|\n| [[alpha\\|text]] |'), ['n:alpha']);
  assert.deepEqual(keys('![[picture note]]'), ['n:picture note']);
  assert.deepEqual(keys('[[#Below]]'), ['#Below'], 'a heading of the note itself has no key');
  assert.deepEqual(keys('[[]] [[ ]] [[a\nb]] [[1]](https://x.y)'), []);
});

test('relative .md links: spaces, percent-encoding, brackets, titles, headings, references', () => {
  assert.deepEqual(keys('[a](x.md) [b](../y/z.md#Some%20part) [c](my%20note.md) [d](<my note.md>) [e](my note.md)'),
    ['f:x.md', 'f:../y/z.md#Some part', 'f:my note.md', 'f:my note.md', 'f:my note.md']);
  assert.deepEqual(keys('[a](x(1).md "title") [b](./q.md \'t\') [c](..\\w\\v.md)'), ['f:x(1).md', 'f:./q.md', 'f:../w/v.md']);
  assert.deepEqual(keys('[a](100%.md) [b](a%23b.md)'), ['f:100%.md', 'f:a#b.md'], 'a percent sign that encodes nothing is a letter');
  assert.deepEqual(keys('[text][ref]\n\n[ref]: other.md "t"'), ['f:other.md']);
  assert.deepEqual(keys('[a](https://x.y/z.md) [b](javascript:alert(1).md) [c](//host/x.md) [d](C:/x.md) [e](/etc/x.md) [f](x.txt) ![g](x.md) [h](#here)'), []);
});

test('memory: links, bare, as a destination and in double brackets', () => {
  assert.deepEqual(keys('memory:app/one.md, [t](memory:app/two.md#H) [[memory:app/three.md|x]] (memory:my%20app/four.md)'),
    ['m:app/one.md', 'm:app/two.md#H', 'm:app/three.md', 'm:my app/four.md']);
  assert.deepEqual(keys('[memory:a/b.md](memory:a/b.md)'), ['m:a/b.md'], 'the text of a link is not a second one');
  assert.deepEqual(keys('inmemory:a/b.md memory:a memory:/b.md'), []);
});

test('nothing in code is a link, and code that ends lets the next one be', () => {
  const text = ['`[[a]]` and ``[[b]] ` [[c]]`` [[yes1]]', '', '```js', '[[d]]', '```', '[[yes2]]', '', '    [[e]]', '', '- item', '', '    [[yes3]]', '',
    '> ~~~', '> [[f]]', '', '[[yes4]] \\`[[yes5]]\\`', '', '`open [[yes6]]', '', '````', '```', '[[g]]'].join('\n');
  assert.deepEqual(keys(text), ['yes1', 'yes2', 'yes3', 'yes4', 'yes5', 'yes6'].map((k) => 'n:' + k));
  assert.deepEqual(keys('```\r\n[[a]]\r\n```\r\n[[b]]\r\n'), ['n:b']);
});

test('the page gets a #note: link for each, with its text, and the rest of the note as it was', () => {
  assert.deepEqual(anchors('See [[a_b_c|x *y* `z`]], [t *u*](my note.md#Big%20part) and memory:p/q.md.'), [
    [{ key: 'n:a_b_c', heading: '' }, 'x *y* `z`'],
    [{ key: 'f:my note.md', heading: 'Big part' }, 't <em>u</em>'],
    [{ key: 'm:p/q.md', heading: '' }, 'memory:p/q.md']]);
  assert.deepEqual(anchors('[[it\'s (a) *b*]]'), [[{ key: 'n:it\'s (a) *b*', heading: '' }, 'it&#39;s (a) *b*']]);
  assert.equal(rewriteLinks('plain [x](https://a.b) `[[c]]`'), 'plain [x](https://a.b) `[[c]]`');
  assert.equal(parseHref('https://a.b'), null);
  assert.equal(parseHref('#note:%'), null, 'a damaged one is none');
});

test('hostile names and texts stay text', () => {
  for (const evil of ['[[<img src=x onerror=alert(1)>]]', '[[a|<img src=x onerror=alert(1)>]]', '[x](<<img src=x onerror=alert(1)>.md>)', '[[a|](javascript:alert(1))]]', '[[a"onclick="x|b]]']) {
    const out = html(evil);
    assert.doesNotMatch(out, /<img|<[^>]*javascript:|<a[^>]* onclick/i, evil);
  }
  assert.doesNotMatch(html('[x](javascript:alert(1)) [[javascript:alert(1)]]'), /href="javascript/);
  assert.deepEqual(anchors('[[<img src=x onerror=alert(1)>]]'), [[{ key: 'n:<img src=x onerror=alert(1)>', heading: '' }, '&lt;img src=x onerror=alert(1)&gt;']]);
  rewriteLinks('[[\ud800]] [a](\udc00.md)'); // half a character must not throw
});

test('a long hostile text is read in time that grows with its length only', () => {
  const size = 1024 * 1024;
  for (const part of ['[[', '[](', '[', '](', '`', '``` `` ` ', '[](<', '[[a', 'memory:a', '> ', '- ', '[a]: ', '[a](x "', '\\', '[x](a.md ']) {
    const from = performance.now();
    rewriteLinks(part.repeat(size / part.length));
    assert.ok(performance.now() - from < 1500, `${JSON.stringify(part)}: ${Math.round(performance.now() - from)} ms`);
  }
});

test('a long note is read in steps, with the same answer', () => {
  const { readLinks } = require('../public/note-markup');
  const text = Array.from({ length: 20000 }, (_, i) => `- [[n${i}]] \`[[code]]\``).join('\n');
  const reader = readLinks(text);
  let steps = 0;
  let step;
  for (step = reader.next(); !step.done; step = reader.next()) steps++;
  assert.ok(steps >= 5);
  assert.equal(step.value.length, 20000);
  assert.deepEqual(step.value.at(-1), findLinks(text).at(-1));
  assert.equal(text.slice(step.value[9999].from, step.value[9999].to), '[[n9999]]');
});

test('a byte order mark is no part of the text', () => {
  assert.equal(rewriteLinks('\uFEFF# Title\r\n[[b]]'), '# Title\r\n[b](#note:n%3Ab)');
  assert.equal(rewriteLinks('\uFEFF[[b]]'), '[b](#note:n%3Ab)');
  assert.deepEqual(findLinks('\uFEFF```\n[[code]]\n```\n'), []);
  assert.equal(rewriteLinks('\uFEFF'), '');
});

test('the name, the title and the headings of a note', () => {
  assert.equal(noteName('---\nname: "My note"\ntype: x\n---\n# T'), 'My note');
  assert.equal(noteName('\ufeff---\r\ntype: x\r\nname: plain # not a comment\r\n---\r\n'), 'plain # not a comment');
  assert.equal(noteName('name: x\n---'), '');
  assert.equal(noteName('---\ntype: x\n---\nname: y'), '');
  assert.equal(noteTitle('---\nname: n\n---\n\n#  The title ##\ntext'), 'The title');
  assert.equal(noteTitle('```\n# code\n```\ntext\n## Second'), 'Second');
  assert.equal(noteTitle('text'), '');
  assert.equal(headingSlug('Big  Part: two!'), headingSlug('big-part-two'));
  assert.equal(headingSlug('Über_uns'), 'über_uns');
});

test('the title of a note: "#" at the end is no part of it, and a long line takes no time', () => {
  assert.deepEqual(['# A ##', '# A#', '# A # b', '# A \t## ', '#  ##', '# C# #'].map((text) => noteTitle(text)), ['A', 'A#', 'A # b', 'A', '##', 'C#']);
  const from = performance.now();
  noteTitle('# a' + ' '.repeat(19990) + 'b');
  noteTitle('# a' + ' '.repeat(9000) + '#'.repeat(9000) + 'b');
  assert.ok(performance.now() - from < 100);
});
