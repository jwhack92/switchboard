'use strict';
// Which of its two screens a program draws on: the normal one, or the alternate
// one of full-screen programs, which has no scrollback.

const SWITCH = /\x1b\[\?([0-9;]*)([hl])/g;
const ALTERNATE = new Set(['47', '1047', '1049']);
// A piece of output can end in the middle of a switch.
const MAX_CARRY = 24;

/** The first and the last switch in the text: true to the alternate screen, false back, null for none. */
function screenSwitches(text) {
  let first = null;
  let last = null;
  for (const [, modes, end] of text.matchAll(SWITCH)) {
    if (!modes.split(';').some((mode) => ALTERNATE.has(mode))) continue;
    last = end === 'h';
    first ??= last;
  }
  return { first, last };
}

/** Reads one piece of output. True when it changed session.altScreen. */
function noteScreen(session, data) {
  const text = (session._screenCarry || '') + data;
  const begun = /\x1b(?:\[(?:\?[0-9;]*)?)?$/.exec(text);
  session._screenCarry = begun && begun[0].length <= MAX_CARRY ? begun[0] : '';
  const { last } = screenSwitches(text);
  if (last === null || last === !!session.altScreen) return false;
  session.altScreen = last;
  return true;
}

/** Whether a text that ends on the screen `endsOnAlt` also begins on the alternate one. */
function beginsOnAlternate(text, endsOnAlt) {
  const { first } = screenSwitches(text);
  return first === null ? !!endsOnAlt : !first;
}

module.exports = { noteScreen, beginsOnAlternate };
