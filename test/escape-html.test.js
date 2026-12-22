// escapeHtml (public/utils.js) is used for text between tags and inside
// value="..." and title="..." alike, so what it returns must hold in both.

const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load } = require('../test-support/source-cut');
const { decodeEntitiesOnce } = require('../public/markdown-sanitize');

// A page serialises a text node like this: quotes are left as they are.
const document = {
  createElement: () => ({
    text: '',
    set textContent(value) { this.text = value == null ? '' : String(value); },
    get innerHTML() {
      return this.text.replace(/&/g, '&amp;').replace(/\u00a0/g, '&nbsp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    },
  }),
};
const { escapeHtml } = load(cut('public/utils.js', 'function escapeHtml(', 'function shellEscape('), {
  file: 'public/utils.js', globals: { document },
});

/** What a page reads back from the first value="..." in the markup. */
const readBack = (markup) => decodeEntitiesOnce(/ value="([^"]*)"/.exec(markup)[1]);

test('a value with quotes survives a text field', () => {
  for (const value of ['aws-vault exec "my profile" -- ', 'The "big" one', "it's", 'a "b" & <c>', '&quot;', '" onfocus="x']) {
    const markup = `<input type="text" value="${escapeHtml(value)}" title="t">`;
    assert.equal(readBack(markup), value);
    assert.doesNotMatch(escapeHtml(value), /["'<>]/);
  }
});

test('text without quotes comes out as before, and nothing gives an empty string', () => {
  assert.equal(escapeHtml('a & b < c'), 'a &amp; b &lt; c');
  assert.equal(escapeHtml(null), '');
  assert.equal(escapeHtml(undefined), '');
});
