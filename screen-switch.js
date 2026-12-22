'use strict';
// Which of its two screens a program draws on: the normal one, or the alternate
// one of full-screen programs, which has no scrollback. And what it has switched
// on for the keys, the mouse and a paste. A program says all that once, when it
// starts, and main keeps only the end of what was printed.

const SWITCH = /\x1b\[\?([0-9;]*)([hl])/g;
const SWITCH_OR_RESET = /\x1b(?:\[\?([0-9;]*)([hl])|c)/g;
const ALTERNATE = new Set(['47', '1047', '1049']);
// Of the modes in one group a terminal has one or none.
const INPUT_MODES = [['1'], ['2004'], ['9', '1000', '1002', '1003'], ['1006', '1016']];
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

/** Keeps in session.inputModes what is on: one entry per group. */
function noteInputModes(session, text) {
  for (const [, modes, end] of text.matchAll(SWITCH_OR_RESET)) {
    if (!end) { session.inputModes = []; continue; }
    for (const mode of modes.split(';')) {
      const group = INPUT_MODES.findIndex((one) => one.includes(mode));
      if (group !== -1) (session.inputModes ||= [])[group] = end === 'h' ? mode : null;
    }
  }
}

/** What switches the same on in a terminal that begins anew. */
const inputModes = (session) => (session.inputModes || []).filter(Boolean).map((mode) => `\x1b[?${mode}h`).join('');

/** Reads one piece of output. True when it changed session.altScreen. */
function noteScreen(session, data) {
  const text = (session._screenCarry || '') + data;
  const begun = /\x1b(?:\[(?:\?[0-9;]*)?)?$/.exec(text);
  session._screenCarry = begun && begun[0].length <= MAX_CARRY ? begun[0] : '';
  noteInputModes(session, text);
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

module.exports = { noteScreen, beginsOnAlternate, inputModes };
