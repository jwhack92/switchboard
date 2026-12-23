'use strict';
// A preview of a file from anywhere has an end (public/markdown-bounded.js), with the real marked.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { marked } = require('marked');
const { parseBounded } = require('../public/markdown-bounded');

const options = { breaks: false };

test('an ordinary file is drawn exactly as marked does it', () => {
  for (const name of ['README.md', 'docs/development.md']) {
    const text = fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
    assert.deepEqual(parseBounded(marked, text, options, { limitMs: 60000 }), { html: marked.parse(text, options), isCut: false });
  }
  const list = '- a\n  - b *c*\n\n> q\n> > r [x](y.md) `z`\n';
  assert.equal(parseBounded(marked, list, options, { limitMs: 60000 }).html, marked.parse(list, options));
});

// Each of these held a window for minutes, or for good.
for (const [name, piece] of Object.entries({ stars: '*a **a ', tildes: '~a ~~a ', links: '[a](#note:n%3Aa) ', images: '![a](', quotes: '>', code: '` `` ``` ' })) {
  test(`2 MB of ${name} end, and nothing of the text is lost`, () => {
    const from = performance.now();
    const { html, isCut } = parseBounded(marked, piece.repeat(Math.ceil(2 ** 21 / piece.length)), options);
    assert.equal(isCut, true);
    assert.ok(performance.now() - from < 15000, 'far more than it takes, for a busy computer');
    assert.ok(html.length >= 2 ** 21 - 100);
  });
}

test('when the time is over, the rest is text: escaped, and after what was drawn', () => {
  let at = 0;
  const { html, isCut } = parseBounded(marked, '**a**\n\n**b** & "c"\n', options, { limitMs: 10, now: () => (at += 2) });
  assert.equal(isCut, true);
  assert.match(html, /\*\*b\*\* &amp; &quot;c&quot;/);
});

test('quotes in quotes are drawn up to a depth', () => {
  const deep = (n) => parseBounded(marked, `${'>'.repeat(n)} a`, options, { limitMs: 60000 });
  assert.equal(deep(40).isCut, false);
  assert.equal(deep(5000).isCut, true); // it was a stack overflow
});
