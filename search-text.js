'use strict';

/**
 * What a search box means, for the main process (db.js, conversation-search.js) and the search
 * worker (search-index.js): words in any order, each of them anywhere, also inside a longer word.
 * main.js loads this file after its reloader line: a change here needs an app restart.
 */

const MOST_WORDS = 50;       // a pasted page is not a search; what is left out here is not looked for
const SNIPPET_BEFORE = 40;
const SNIPPET_LENGTH = 120;  // about two lines of the sidebar

// Second forms of a letter that SQLite's trigram tokenizer writes as the first one, and toLowerCase
// does not: the end sigma, the micro sign and the like.
const SECOND_FORMS = { ſ: 's', ẛ: 'ṡ', ς: 'σ', ϐ: 'β', ϑ: 'θ', ϕ: 'φ', ϖ: 'π', ϰ: 'κ', ϱ: 'ρ', ϵ: 'ε', '\u0345': 'ι', '\u00b5': 'μ' };

/** Text as it is compared, and as the index keeps it: one way to write an accent and a letter, no capitals. Length and places stay.
 *  Half an emoji and U+FFFE and U+FFFF are U+FFFD, as SQLite writes them in the index. */
const fold = (text) => String(text).toWellFormed().normalize('NFC').replace(/\0/g, ' ').replace(/[\ufffe\uffff]/g, '\ufffd').toLowerCase()
  .replace(/[ſẛςϐϑϕϖϰϱϵ\u0345\u00b5]/g, (c) => SECOND_FORMS[c]);

/** The words of a query, folded, each once. What stands "in quotes" is one word, spaces included. */
function wordsOf(query) {
  const words = [...fold(query).matchAll(/"([^"]+)"|(\S+)/g)]
    .map((m) => (m[1] ?? m[2]).replace(/"/g, '').trim().replace(/\s+/g, ' '))
    .filter(Boolean);
  return [...new Set(words)].slice(0, MOST_WORDS);
}

/** A trigram index cannot be asked for one or two characters: newestShort in search-index.js. */
const isShort = (word) => [...word].length < 3;

/** A text as an FTS5 string. */
const quoted = (text) => '"' + text.replace(/"/g, '""') + '"';

/**
 * Where the words stand in a text, and what to look for there: all of them in a row if they are,
 * else the longest that is in it. Null: none of them is.
 */
function bestMatch(text, words) {
  if (words.length > 1) {
    const inARow = words.map((w) => w.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')).join('\\s+');
    const m = new RegExp(inARow, 'iu').exec(text);
    if (m) return { find: words.join(' '), at: m.index };
  }
  const folded = fold(text);
  for (const word of [...words].sort((a, b) => b.length - a.length)) {
    const at = folded.indexOf(word);
    if (at !== -1) return { find: word, at };
  }
  return null;
}

/**
 * Where a word stands that names something by its number (#123, /pull/123), or -1: not in #1234,
 * nor in &#123;, which is a character in HTML. Both are folded.
 */
function numberedAt(text, word) {
  for (let at = text.indexOf(word); at !== -1; at = text.indexOf(word, at + 1)) {
    if (!/\d/.test(text[at + word.length] || '') && !(word[0] === '#' && text[at - 1] === '&')) return at;
  }
  return -1;
}

/** One line around a place in a text. */
function snippetAt(text, at) {
  const from = Math.max(0, at - SNIPPET_BEFORE);
  const to = Math.min(text.length, from + SNIPPET_LENGTH);
  // A cut can leave half an emoji: toWellFormed makes it U+FFFD.
  const line = text.slice(from, to).toWellFormed().replace(/\uFFFD/g, '').replace(/\s+/g, ' ').trim();
  return (from > 0 ? '\u2026' : '') + line + (to < text.length ? '\u2026' : '');
}

module.exports = { fold, wordsOf, isShort, quoted, bestMatch, numberedAt, snippetAt };
