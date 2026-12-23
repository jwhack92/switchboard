// --- Prompt screen -----------------------------------------------------------
//
// The marks that describe Claude Code's screen: the input box between its two
// rule rows, the pointer, a question panel, a working line. PROMPT_MARKS says
// which Claude Code version they were read on; they are edited at every redraw
// of the program. promptScreen reads one screen with them and says what it
// shows: an empty prompt ('empty'), text in the input box ('draft'), a running
// turn and nothing typed in the box ('working'), a question ('question'), or
// 'unknown', which includes a running turn with text in the box.
//
// Loaded directly before ctx-handoff.js, which reads the session's screen
// through window.PromptScreen. ultracodeScreen in ctx-handoff.js is the other
// reader of program text.
//
// Every mark that is missing or changed moves the answer away from 'empty',
// except WORKING: a working line the mark does not match is not seen, and the
// screen reads as if no turn ran. Since a busy session whose turn has ended is
// typed into on the screen's word (ctx-handoff.js typingGate, part M), that
// mark is the last guard against a turn the state file has not caught up with:
// read it again at every Claude Code version.

(function () {
  'use strict';

  const PROMPT_MARKS = Object.freeze({
    readOn: '2.1.355',
    POINTER: '❯',
    SHELL_POINTER: '!',                    // in its place once the line is a command for the shell
    RULE: /^─{10,}/,                       // a row that starts at column 0 with at least 10 line characters
    FULL_RULE: /^─{20,}\s*$/,              // a row of line characters only
    // The line under a question had capitals until some version before 2.1.355, and none since.
    QUESTION: Object.freeze([/^\s*❯\s*\d+\.\s/, /enter to confirm/i, /esc to cancel/i]),
    WORKING: /^\s{0,2}[^\s\w]\s+\S[^(…]{0,60}…/u,   // one symbol, a space, a short text, then an ellipsis
    // How the text the program suggests in an empty box is drawn: the dim attribute,
    // or one RGB color. Text in any other look counts as typed.
    SUGGESTION: Object.freeze({ dim: true, rgb: null }),
    PUT_ASIDE: /^\s*\S?\s*stashed\b/i,
    CHIP: /\[(?:Image|Pasted text|\.\.\.Truncated text) #\d/,   // something attached, however it is drawn
  });

  // The example in an empty box. The console of Windows 10 drops that it is dim,
  // so it is told by its words and by the cursor, which stands before it.
  const EXAMPLE = /^\u276f\s*Try ".*"\s*$/;

  const MENU_FOOT = /enter to confirm|esc to cancel/i;   // the line under a menu, as older versions and 2.1.355 write it

  /**
   * How many columns the input box takes, or 0 for all of them. Next to it the
   * program can draw something, in the rows of the box too. Both lines of the
   * box end before that. The upper one can have words in it.
   */
  function boxWidth(rows) {
    for (let y = 1; y < rows.length - 1; y++) {
      if (!rows[y].startsWith(PROMPT_MARKS.POINTER) || !PROMPT_MARKS.RULE.test(rows[y - 1])) continue;
      const lower = rows.slice(y + 1).find((row) => PROMPT_MARKS.RULE.test(row));
      const width = lower ? /^\u2500+/.exec(lower)[0].length : 0;
      const drawnBeside = lower && (!blank(lower.slice(width)) || !blank(rows[y - 1].slice(width)));
      if (width >= 20 && drawnBeside && rows[y - 1].lastIndexOf('\u2500') === width - 1) return width;
    }
    return 0;
  }

  const blank = (row) => row.trim() === '';
  const isQuestion = (row) => PROMPT_MARKS.QUESTION.some((mark) => mark.test(row));

  function panelAbove(rows, P) {
    for (let y = P - 2; y >= Math.max(0, P - 16); y--) {
      const row = rows[y];
      if (PROMPT_MARKS.FULL_RULE.test(row)) {
        for (let z = y + 1; z < P - 1; z++) {
          if (!blank(rows[z])) return y;
        }
        return -1;
      }
      if (!blank(row) && row[0] !== ' ') return -1;
    }
    return -1;
  }

  /** The rows of the input box the cursor is in, { first, end }, or null. A draft can take several. */
  function inputBox(rows, cursorY) {
    if (!Number.isInteger(cursorY) || cursorY < 1 || cursorY >= rows.length - 1) return null;
    let top = cursorY;
    while (top > 0 && !PROMPT_MARKS.RULE.test(rows[top])) top--;
    let end = cursorY;
    while (end < rows.length && !PROMPT_MARKS.RULE.test(rows[end])) end++;
    if (top === cursorY || end === rows.length || !PROMPT_MARKS.RULE.test(rows[top])) return null;
    return rows[top + 1].startsWith(PROMPT_MARKS.POINTER) ? { first: top + 1, end } : null;
  }

  /** A terminal line's text with blanks where the program's suggestion stands; null when its cells cannot be read. */
  function solidText(line, width) {
    if (!line || typeof line.getCell !== 'function') return null;
    const { dim, rgb } = PROMPT_MARKS.SUGGESTION;
    let text = '';
    for (let x = 0; x < (width || line.length); x++) {
      const cell = line.getCell(x);
      if (!cell) return null;
      if (cell.getWidth() === 0) continue;      // the second half of a wide character
      const chars = cell.getChars() || ' ';
      const suggested = (dim && cell.isDim()) || (rgb !== null && cell.isFgRGB() && cell.getFgColor() === rgb);
      text += suggested ? ' '.repeat(chars.length) : chars;
    }
    return text.trimEnd();
  }

  /**
   * { row: solidText } for the rows of the input box, for the read promptScreen
   * gets. lineAt(row) is the terminal's line; width: boxWidth's answer.
   */
  function solidRows(rows, cursorY, lineAt, width = 0) {
    const solid = {};
    const box = inputBox(rows, cursorY);
    for (let y = box ? box.first : 0; box && y < box.end; y++) {
      const text = solidText(lineAt(y), width);
      if (text !== null) solid[y] = text;
    }
    return solid;
  }

  /** A row of the box as the user typed it: without the program's own text, when the read can tell. */
  function typedRow(read, y) {
    const row = read.rows[y];
    if (y === read.cursorY && read.cursorX === 2 && EXAMPLE.test(row)) return PROMPT_MARKS.POINTER;
    const solid = read.solid && read.solid[y];
    return typeof solid === 'string' && !PROMPT_MARKS.CHIP.test(row) ? solid : row;
  }

  function promptScreen(read) {
    try {
      if (!read || typeof read !== 'object' || !Array.isArray(read.rows) || read.rows.length < 3) {
        return { state: 'unknown', why: 'no screen to read' };
      }
      const rows = read.rows;
      for (let y = 0; y < rows.length; y++) {
        if (typeof rows[y] !== 'string') return { state: 'unknown', why: 'row ' + y + ' is not text' };
      }

      const boxes = [];
      for (let y = 1; y < rows.length - 1; y++) {
        if (rows[y].startsWith(PROMPT_MARKS.POINTER)
          && PROMPT_MARKS.RULE.test(rows[y - 1]) && PROMPT_MARKS.RULE.test(rows[y + 1])) boxes.push(y);
      }
      if (boxes.length > 1) return { state: 'unknown', why: 'more than one input box' };

      if (boxes.length === 0) {
        // From the last written row: in a tall window the program can stand at the top.
        let end = rows.length;
        while (end > 0 && blank(rows[end - 1])) end--;
        for (let y = Math.max(0, end - 20); y < end; y++) {
          if (isQuestion(rows[y])) return { state: 'question', why: 'no input box, question words in row ' + y };
        }
        return { state: 'unknown', why: 'no input box' };
      }

      const P = boxes[0];
      const panelTop = panelAbove(rows, P);

      const cursorY = read.cursorY;
      const cursorKnown = typeof cursorY === 'number';
      if (panelTop >= 0) {
        if (cursorKnown && cursorY !== P) {
          for (let y = panelTop + 1; y < P - 1; y++) {
            if (isQuestion(rows[y])) return { state: 'question', why: 'a question panel above the box, row ' + y };
          }
        }
        return { state: 'unknown', why: 'a panel above the input box' };
      }

      if (!cursorKnown || cursorY !== P) return { state: 'unknown', why: 'the cursor is not in the input box' };

      const typed = typedRow(read, P).slice(PROMPT_MARKS.POINTER.length).trim() !== '';
      for (let y = P - 2; y >= Math.max(0, P - 21); y--) {
        if (!PROMPT_MARKS.WORKING.test(rows[y])) continue;
        return typed ? { state: 'unknown', why: 'a working line in row ' + y + ', and text in the input box' }
          : { state: 'working', why: 'a working line in row ' + y + ' above an empty input box' };
      }

      if (typed) return { state: 'draft', why: 'text in the input box' };
      const shown = rows[P].slice(PROMPT_MARKS.POINTER.length).trim() !== '';
      // Ctrl+S puts a draft aside, and the box is empty then. It ends with the program.
      const isPutAside = rows.slice(Math.max(0, P - 4), P + 6).some((row) => PROMPT_MARKS.PUT_ASIDE.test(row));
      return { state: 'empty', why: shown ? 'an empty input box with an example or a suggestion in it' : 'an empty input box', ...(shown && { isShown: true }), ...(isPutAside && { isPutAside }) };
    } catch {
      return { state: 'unknown', why: 'the screen could not be read' };
    }
  }

  function echoSeen(read, text) {
    try {
      if (!read || typeof read !== 'object' || !Array.isArray(read.rows) || typeof text !== 'string') return false;
      const rows = read.rows;
      const cursorY = read.cursorY;
      if (!Number.isInteger(cursorY) || cursorY < 0 || cursorY >= rows.length) return false;
      const typed = text.replace(/\s/g, '');
      if (typed === '') return false;

      let top = -1;
      for (let y = cursorY; y >= Math.max(1, cursorY - 3); y--) {
        if (rows[y].startsWith(PROMPT_MARKS.POINTER) && PROMPT_MARKS.RULE.test(rows[y - 1])) { top = y; break; }
      }
      if (top < 0) return false;

      const box = rows.slice(top, cursorY + 1).join('').slice(PROMPT_MARKS.POINTER.length).replace(/\s/g, '');
      if (!box.startsWith(typed)) return false;
      if (panelAbove(rows, top) >= 0) return false;
      if (box.slice(typed.length).startsWith(typed)) return false;
      return true;
    } catch {
      return false;
    }
  }

  // What an input box shows of a long paste, without its spaces.
  const PASTE_MARK = /^\[Pastedtext#\d+(?:\+\d+lines)?\]$/;
  const NUMBERED = /^\u276f\s*\d+\.\s/;

  /**
   * The text in the input box without its white space, '' for an empty one, or
   * null when no input box can be made out for certain. Unlike promptScreen it
   * also reads a box of several rows. There a pointer before "1." is taken for
   * a menu: the two look the same.
   */
  function promptBox(read) {
    try {
      const { state } = promptScreen(read);
      if (state === 'question' || !read || !Array.isArray(read.rows)) return null;
      // An example or a suggestion is nobody's.
      if (state === 'empty') return '';
      const { rows, cursorY } = read;
      if (!Number.isInteger(cursorY) || rows.some((row) => typeof row !== 'string')) return null;
      const tops = [];
      for (let y = 1; y < rows.length - 1; y++) {
        if (rows[y].startsWith(PROMPT_MARKS.POINTER) && PROMPT_MARKS.RULE.test(rows[y - 1])) tops.push(y);
      }
      if (tops.length !== 1) return null;
      const top = tops[0];
      let end = top + 1;
      while (end < rows.length && !PROMPT_MARKS.RULE.test(rows[end])) end++;
      if (end === rows.length || cursorY < top || cursorY >= end) return null;
      const box = rows.slice(top, end);
      if (box.length === 1) {
        if (state !== 'empty' && state !== 'draft') return null;
      } else {
        if (NUMBERED.test(box[0]) || box.slice(1).some((row) => row.trimStart().startsWith(PROMPT_MARKS.POINTER))) return null;
        if (panelAbove(rows, top) >= 0) return null;
        for (let y = top - 2; y >= Math.max(0, top - 21); y--) if (PROMPT_MARKS.WORKING.test(rows[y])) return null;
      }
      // The line under a menu, wherever the menu is.
      if (rows.slice(top).some((row) => MENU_FOOT.test(row))) return null;
      return box.join('').slice(PROMPT_MARKS.POINTER.length).replace(/\s/g, '');
    } catch {
      return null;
    }
  }

  /** The same for a box that takes a command for the shell ("!" typed first), without the "!". Null for any other box. */
  function shellBox(read) {
    const { POINTER, SHELL_POINTER, RULE } = PROMPT_MARKS;
    if (!read || !Array.isArray(read.rows) || read.rows.some((row) => typeof row !== 'string')) return null;
    const tops = read.rows.flatMap((row, y) => (y && row.startsWith(SHELL_POINTER) && RULE.test(read.rows[y - 1]) ? [y] : []));
    if (tops.length !== 1) return null;
    return promptBox({ ...read, rows: read.rows.map((row, y) => (y === tops[0] ? POINTER + row.slice(SHELL_POINTER.length) : row)) });
  }

  /** Whether the box holds exactly this text, or the mark that stands for one paste. */
  function boxHolds(box, text) {
    if (typeof box !== 'string' || box === '') return false;
    return box === String(text).replace(/\s/g, '') || PASTE_MARK.test(box);
  }

  /**
   * What the input box holds after `text` was typed into it when it was empty:
   *   'ours'    that text and nothing else, or the reference a long paste shows as
   *   'empty'   nothing, or only an example or a suggestion
   *   'other'   anything else, the text with more around it too
   *   'none'    no box with the cursor in it, a panel above the box, or a menu under it
   * Unlike promptBox it also answers while a turn runs. 'ours' is asked of the
   * rows as they are shown: should typed text ever be drawn like a suggestion,
   * a draft beside our text still shows here.
   */
  function boxState(read, text) {
    try {
      const box = inputBox(read.rows, read.cursorY);
      if (!box || panelAbove(read.rows, box.first) >= 0) return 'none';
      if (read.rows.slice(box.end).some((row) => MENU_FOOT.test(row))) return 'none';
      const held = (rowText) => {
        let all = '';
        for (let y = box.first; y < box.end; y++) all += rowText(y).slice(y === box.first ? PROMPT_MARKS.POINTER.length : 0);
        return all.replace(/\s/g, '');
      };
      const shown = held((y) => read.rows[y]);
      if (shown && (shown === text.replace(/\s/g, '') || PASTE_MARK.test(shown))) return 'ours';
      return held((y) => typedRow(read, y)) ? 'other' : 'empty';
    } catch {
      return 'none';
    }
  }

  const api = { PROMPT_MARKS, promptScreen, echoSeen, promptBox, shellBox, boxHolds, boxWidth, solidRows, boxState };

  // Expose globally. Guarded, and mirrored onto module.exports, so this file
  // can be required under Node, where `window` does not exist.
  if (typeof window !== 'undefined') window.PromptScreen = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
