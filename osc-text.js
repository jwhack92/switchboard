'use strict';
// How main.js reads the OSC sequences in a terminal's output: from which text,
// and which OSC 9 texts are not for the user.
//
// The output comes in chunks, and a chunk can end anywhere: also inside a
// title or a notification. Its start is then in one chunk and its end in the
// next, and neither holds a sequence that can be read. So the unfinished end of
// a chunk is kept and put in front of the next one. Only the reading of
// sequences uses this text; the page and the replay buffer get the chunks as
// they came.

const OSC = '\x1b]';

// A title or a notification is far shorter. A longer one is an OSC 52
// clipboard text or the like, which nothing here reads.
const MAX_CARRY = 4096;

/** The sequence that starts in `text` and has no end in it yet, or ''. */
function unfinishedOsc(text) {
  const start = text.lastIndexOf(OSC);
  if (start !== -1) {
    const rest = text.slice(start + OSC.length);
    const esc = rest.indexOf('\x1b');
    // An ESC as the last character can be the first half of the ending (ESC \).
    if (!rest.includes('\x07') && (esc === -1 || esc === rest.length - 1)) return text.slice(start);
  }
  return text.endsWith('\x1b') ? '\x1b' : '';
}

/** The text to read sequences from: what the last chunk left unfinished, then this chunk. */
function takeOscText(session, data) {
  const text = (session._oscCarry || '') + data;
  const carry = unfinishedOsc(text);
  session._oscCarry = carry.length <= MAX_CARRY ? carry : '';
  return text;
}

/**
 * Is this OSC 9 text a command to the terminal, and not a message to the user?
 * ConEmu and Windows Terminal number theirs 1 to 12: 9;4 is progress (main.js
 * reads it), 9;9;<folder> is written by a shell at every prompt.
 */
function isOsc9Command(payload) {
  return /^(?:[1-9]|1[0-2])(?:;|$)/.test(payload);
}

module.exports = { takeOscText, unfinishedOsc, isOsc9Command, MAX_CARRY };
