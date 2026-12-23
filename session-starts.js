'use strict';
// session-starts.js: the sessions that hold some words in their title or in the start of their text.
//
// Asked only while search.db does not have every conversation: before it was read for the first time,
// for some seconds after a start, and when its worker failed (conversation-search.js). The start of
// the text is in the session's own row, session_cache.textContent. It had a trigram index too, which
// was more than half of switchboard.db, for a question that is hardly ever asked. So the texts are
// read, in slices: at most 8000 characters of each.
// main.js loads this file after its reloader line: a change here needs an app restart.

const { fold, foldPlain } = require('./search-text');
const { inSlices } = require('./slices');

const ROWS_AT_ONCE = 50;

/**
 * titles()                  [{ id, title }] of every session
 * textsAfter(rowid, count)  the next rows after that one: [{ rowid, sessionId, textContent }]
 * Returns starts(words, signal): a promise of the ids, or of undefined when the signal ended it.
 */
function createSessionStarts({ titles, textsAfter }) {
  function* look(words) {
    const titleOf = new Map(titles().map(({ id, title }) => [id, title]));
    const wanted = words.map((word) => (foldPlain(word) === word ? [foldPlain, word] : [fold, word]));
    const ids = [];
    for (let after = 0; ;) {
      const rows = textsAfter(after, ROWS_AT_ONCE);
      if (!rows.length) return ids;
      for (const { sessionId, textContent } of rows) {
        const text = `${titleOf.get(sessionId) || ''}\n${textContent || ''}`;
        const folded = new Map(); // fold function -> the text, made when it is asked for
        const has = ([how, word]) => {
          if (!folded.has(how)) folded.set(how, how(text));
          return folded.get(how).includes(word);
        };
        if (wanted.every(has)) ids.push(sessionId);
        yield;
      }
      after = rows.at(-1).rowid;
    }
  }
  return (words, signal) => (words.length ? inSlices(look(words), { stopped: () => !!signal?.aborted }) : Promise.resolve([]));
}

module.exports = { createSessionStarts };
