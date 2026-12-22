'use strict';
// The unfinished escape sequence at the end of a piece of terminal output.
//
// A read from a terminal can end anywhere, also in the middle of a colour or a
// title. xterm remembers the half it has read, but the text of a terminal can't
// carry that. Without it the rest of the sequence shows up as text elsewhere.

// ESC always begins anew, also inside another sequence, so only the last one
// counts. As xterm's parser has it: a colour or cursor sequence goes on until a
// letter, a title (]) until BEL, the other strings (P, X, ^, _) until the next
// ESC; CAN, SUB and the C1 controls end them all.
const UNFINISHED = /\x1b(?:[ -/]*|\[[ -?]*|\][^\x07\x18\x1a\x1b\x80-\x9f]*|[PX^_][^\x18\x1a\x1b\x80-\x9f]*)$/;

/** The end of `text` that is the beginning of an escape sequence, or ''. */
function unfinishedEscape(text) {
  const at = text.lastIndexOf('\x1b');
  const match = at === -1 ? null : UNFINISHED.exec(text.slice(at));
  return match ? match[0] : '';
}

module.exports = { unfinishedEscape };
