'use strict';
// How a typed search is put to the search index (search_fts in db.js).
//
// The index holds runs of three characters (FTS5's trigram tokenizer), so MATCH
// can never find a text of one or two: "UI", "db", a two-character Chinese word.
// Those are looked for with LIKE, which reads every indexed text. That is
// affordable because a session's text is capped (TEXT_CONTENT_CAP in
// harnesses/claude.js); from three characters on the index answers.

const INDEXED_FROM = 3;

/** True when the index cannot answer. It counts characters, not code units. */
const tooShortForIndex = (query) => [...query].length < INDEXED_FROM;

/**
 * The MATCH text for an exact substring. The quotes keep FTS5 from splitting on
 * punctuation ("spec.md" -> "spec" + "md") and from reading operators.
 */
function matchText(query, titleOnly) {
  const phrase = '"' + query.replace(/"/g, '""') + '"';
  return titleOnly ? 'title:' + phrase : phrase;
}

/** The LIKE pattern for an exact substring, for use with ESCAPE '\'. */
const likePattern = (query) => '%' + query.replace(/[\\%_]/g, '\\$&') + '%';

module.exports = { tooShortForIndex, matchText, likePattern };
