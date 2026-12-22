'use strict';
// Which line of a Markdown file is which block of its preview (public/preview-place.js),
// against the parser and the sanitizer that draw it. The scrolling is for the smoke check.

const test = require('node:test');
const assert = require('node:assert/strict');
const { marked } = require('marked');
const PreviewPlace = require('../public/preview-place');
const { maskRawHtml, renderMarkdownSafe } = require('../public/markdown-sanitize');
const { splitFrontMatter } = require('../public/front-matter');

const blocksOf = (text) => PreviewPlace.read(text, { marked, mask: maskRawHtml, split: splitFrontMatter });
const lines = (text) => blocksOf(text).map((block) => block.line);

/** The tags at the top level of what is drawn. */
function drawn(text) {
  const html = renderMarkdownSafe(text, (source) => marked.parse(source, { breaks: false, gfm: true }));
  const tops = [];
  let depth = 0;
  for (const [, close, tag] of html.matchAll(/<(\/?)([a-z][a-z0-9]*)\b[^>]*>/g)) {
    if (close) { depth -= 1; continue; }
    if (!depth) tops.push(tag);
    if (!['br', 'hr', 'img', 'input'].includes(tag)) depth += 1;
  }
  return tops;
}

const LONG = [
  '# One', '', 'Text over', 'two lines.', '', '- [ ] a', '- [x] b', '', '| a | b |', '|---|---|', '| 1 | 2 |', '',
  '```js', '# no heading', '', 'x', '```', '', '[ref]: http://example.invalid', '', 'Two', '===', '', '> ## quoted', '', '***', '',
  '<details>', '<summary>s</summary>', '</details>', '', '1. x', '', '   y', '', '### Three `code` & **bold** <b>', '', 'end',
].join('\n');

test('each block of the preview has the line it begins at', () => {
  assert.deepEqual(blocksOf(LONG).map(({ line }) => LONG.split('\n')[line - 1]),
    ['# One', 'Text over', '- [ ] a', '| a | b |', '```js', 'Two', '> ## quoted', '***', '<details>', '1. x', '### Three `code` & **bold** <b>', 'end']);
  assert.equal(blocksOf(LONG).length, drawn(LONG).length, 'as many as are drawn');
});

test('the lines are those of the file with front matter and with Windows line ends too', () => {
  assert.deepEqual(lines('---\nname: a\n---\n\n# One\n\ntext\n'), [1, 5, 7]);
  assert.deepEqual(lines('# One\r\n\r\ntext\r\n'), [1, 3]);
  assert.deepEqual(lines(''), []);
});

test('the outline has the headings of the file alone, as they are read', () => {
  const headings = blocksOf(LONG).filter((block) => block.depth).map(({ line, depth, title }) => [line, depth, title]);
  assert.deepEqual(headings, [[1, 1, 'One'], [21, 1, 'Two'], [36, 3, 'Three code & bold <b>']]);
  assert.equal(blocksOf('# a *b* [c](d) &amp; `<e>`')[0].title, 'a b c & <e>');
});

/** A preview of blocks with these heights. */
function preview(...heights) {
  const el = { scrollTop: 0, getBoundingClientRect: () => ({ top: 100 }) };
  el.children = heights.map((height, i) => ({ getBoundingClientRect: () => {
    const top = 100 - el.scrollTop + heights.slice(0, i).reduce((sum, one) => sum + one, 0);
    return { top, bottom: top + height, height };
  } }));
  return el;
}

test('a line and its place in the preview lead to each other, also inside a block', () => {
  const blocks = [{ line: 1, end: 2 }, { line: 3, end: 13 }, { line: 20, end: 21 }];
  const el = preview(50, 200, 1000);
  for (const [line, top] of [[1, 0], [3, 50], [8, 150], [16, 250], [20, 250]]) {
    assert.equal(PreviewPlace.showLine(el, blocks, line), true);
    assert.equal(el.scrollTop, top, `line ${line}`);
  }
  el.scrollTop = 150;
  assert.ok(Math.abs(PreviewPlace.lineAt(el, blocks) - 8) < 0.1);
});

test('when the preview is made of other blocks nothing is guessed', () => {
  const el = preview(50, 200);
  assert.equal(PreviewPlace.lineAt(el, [{ line: 1, end: 2 }]), null);
  assert.equal(PreviewPlace.showLine(el, [{ line: 1, end: 2 }], 5), false);
  assert.equal(el.scrollTop, 0);
});

test('the menu of a very long file has the headings around the one that is read, and says how many more there are', (t) => {
  const names = ['marked', 'maskRawHtml', 'splitFrontMatter', 'showContextMenu'];
  const before = names.map((name) => globalThis[name]);
  t.after(() => names.forEach((name, i) => { globalThis[name] = before[i]; }));
  let items;
  let focused = null;
  Object.assign(globalThis, { marked, maskRawHtml, splitFrontMatter, showContextMenu: (given) => {
    items = given;
    const rows = given.filter((item) => item.label).map((item) => {
      const label = { style: {} };
      return { label, item, attributes: {}, querySelector: () => label, setAttribute(name, value) { this.attributes[name] = value; }, focus() { focused = this; } };
    });
    return { classList: { add() {} }, querySelectorAll: () => rows };
  } });
  const COUNT = 150_000; // so many are also too many for the arguments of one call
  const text = Array.from({ length: COUNT }, (_, i) => `# h${i}\n`).join('');
  const at = (line) => {
    const went = [];
    const view = { scrollDOM: { scrollTop: 10 }, documentPadding: { top: 0 }, lineBlockAtHeight: () => ({ from: 0, top: 10, height: 0 }), state: { doc: { lineAt: () => ({ number: line }) } } };
    PreviewPlace.openOutline({ view, text, inPreview: false, goTo: (to) => went.push(to) }, null);
    focused.item.onClick();
    return [items.filter((item) => item.label).length, items.filter((item) => item.head).map((item) => item.head), focused.label.textContent, went];
  };
  assert.deepEqual(at(1), [1000, ['Headings', '149,000 more below'], 'h0', [1]]);
  assert.deepEqual(at(5001), [1000, ['Headings', '4,500 more above', '144,500 more below'], 'h5000', [5001]]);
  assert.deepEqual(at(COUNT), [1000, ['Headings', '149,000 more above'], 'h149999', [COUNT]]);
});
