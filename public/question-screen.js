// --- The question on a session's screen ----------------------------------------
//
// Reads the box in which Claude Code asks something: its text, and its choices
// when there is no doubt about them. "Waiting for you" (answer-outside.js) makes
// buttons of the choices, and a press types the number into the session. A wrong
// answer to a permission question is the worst that can come of it, so every rule
// here is a reason to say "not certain", and then there is only "Open".
//
// Certain is a box that looks like this, with nothing written under it:
//
//   ────────────────────────────  a line from edge to edge
//    Bash command                 at most MAX_LINES lines that say what it is about
//      npm test
//    Do you want to proceed?
//    ❯ 1. Yes                     the pointer still on the first choice, the
//      2. Yes, and don't ask      numbers without a gap and in one column
//         again for npm test
//      3. No
//                                 an empty row
//    Esc to cancel · Tab to amend
//
// The language of the text and of the choices does not matter. The words of the
// last row and of the choices that want text are Claude Code's own (2.1). That
// row changes from version to version, in its order, its capitals and its other
// hints (2.1.355: "tab to amend · ctrl+x r to report unwanted prompt · esc to
// cancel"), so only its form and the way out of the box are asked for.
//
// Pure: no page and no globals.

(function () {
  'use strict';

  const POINTER = '❯'; // PROMPT_MARKS.POINTER of prompt-screen.js

  const MAX_LINES = 12;
  const MAX_LABEL = 300;

  // One row of hints: "Enter to select · ↑/↓ to navigate · Esc to cancel".
  const HINT = /^(?:[^·]{1,40} · )*esc to cancel(?: · [^·]{1,40})*$/i;
  const WAY_OUT = /(?:^| · )esc to cancel(?: · |$)/i;
  const BOX_LINE = /^─{10,}(?: [^─]+ ─+)?$/; // with the name of the session in it, or without
  const FIRST = new RegExp(`^( *)${POINTER} 1\\. +\\S`);
  // The pointer on any choice. A message in the conversation has it too, at the edge and before no number.
  const CHOSEN = new RegExp(`^(?: +${POINTER} |${POINTER} \\d{1,2}\\. )`);
  const OPTION = /^( *)(\d{1,2})\. +(\S.*)$/;
  // These want text after the number. The number alone is no answer.
  const WANTS_TEXT = /^(?:type (?:something|here)\b|other\b|chat about this\b|tell claude\b|(?:yes|no), and tell claude\b)/i;
  const HEADER = /^ *[←☐☒☑✔]/u;               // the row above a question of an older version
  const CHECKBOX = /^(?:\[.?\]|[☐☑☒◯◉◻◼✔] )/u;
  const DRAWN = /[\u2500-\u257f]/;             // a frame or a preview beside the choices
  const PANEL = '│';
  const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{1f300}-\u{1faff}\u{20000}-\u{3fffd}]/u; // takes two cells
  const HIDDEN_PART = /(?:…|\.\.\.) *[([]?\+?\d+ |…$/; // "… +12 lines", "... [12 lines truncated]", or a row that is cut
  // Characters that take no place, look like a space or turn the direction: what is read is not what is there.
  // The ones that join letters and choose the look of an emoji are at home there, and nowhere behind plain text.
  const UNSEEN = /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b\u200e\u200f\u2028-\u202e\u2060-\u206f\u2800\u3164\ufeff\uffa0\u{e0000}-\u{e0fff}]|(?<=[ -~])[\u200c\u200d\ufe00-\ufe0f](?!\u20e3)/gu;

  // The lines around a command or a change. They go from edge to edge, and would wrap in a list.
  const DASHES = /^╌{25,}$/;

  /**
   * The cursor is at the right edge, with nothing before it: Claude Code has
   * drawn that row again and left it there (the second of several questions).
   * Where text is typed the cursor is in it, or right behind it.
   */
  function isParked(row, cursorX, cols) {
    const cells = [...row].reduce((sum, ch) => sum + (ch.codePointAt(0) >= 0x1100 ? 2 : 1), 0); // at most
    return Number.isInteger(cursorX) && cols >= 20 && cursorX >= cols - 1 && cells < cursorX - 2;
  }

  const visible = (text) => text.replace(UNSEEN, (ch) => `<U+${ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}>`);
  const indentOf = (row) => row.length - row.trimStart().length;

  /** Without the indent that all rows have, and with one empty row at most between two. */
  function tidy(rows) {
    const full = rows.filter(Boolean);
    const indent = Math.min(...full.map(indentOf));
    const lines = rows.map((row) => row.slice(indent).replace(DASHES, '╌'.repeat(24))).filter((row, i, all) => row || (i > 0 && all[i - 1]));
    while (lines.length && !lines.at(-1)) lines.pop();
    return visible(lines.join('\n'));
  }

  /** `count` rows with text from the start or, with `end`, from the end. The empty ones between them stay. */
  function some(rows, count, end) {
    const places = rows.flatMap((row, i) => (row ? [i] : []));
    if (places.length <= count) return rows;
    return end ? rows.slice(places[places.length - count]) : rows.slice(0, places[count - 1] + 1);
  }

  /**
   * read: { rows, beyond, cursorY, cursorX, cols }, the screen without its scrollback.
   *   beyond   what each row still holds behind the right edge, where nobody sees it
   * → { text, more, choices, rest, key }
   *   text     what is asked, or the end of the screen when no box is made out.
   *            "…" is its first line when something above it is left out
   *   more     how many lines of it are left out
   *   choices  [{ n, label }], or null when they are not certain
   *   rest     there are more choices, which want text
   *   key      with choices: all of the box. The same key is the same question.
   */
  function readQuestion(read) {
    try {
      return readBox(read);
    } catch {
      return { text: '', more: 0, choices: null, rest: false, key: null };
    }
  }

  /** The text of a row up to a cell, when that cell holds the line of a panel. Else null. */
  function leftOf(row, cell) {
    let cells = 0, at = 0;
    for (const ch of row) {
      if (cells >= cell) return cells === cell && ch === PANEL ? row.slice(0, at) : null;
      cells += WIDE.test(ch) ? 2 : 1;
      at += ch.length;
    }
    return null;
  }

  /**
   * Claude Code shows the changed files in a panel at the right of the
   * conversation (2.1.355), and the box stands left of it. The line between them
   * goes through every row of the box, its first line and the empty ones too,
   * so no command can draw it. → { rows, cols } without the panel
   */
  function withoutPanel(rows, cols, end) {
    const last = rows[end - 1] || '';
    for (let cell = last.indexOf(PANEL); cell >= 0; cell = last.indexOf(PANEL, cell + 1)) {
      if (cell < 20 || cell >= cols) continue;
      for (let y = end - 1; y >= 0; y--) {
        const left = leftOf(rows[y], cell);
        if (left === null) break;
        if (/^─+$/.test(left)) return { rows: rows.map((row, i) => (i < y || i >= end ? row : leftOf(row, cell).trimEnd())), cols: cell };
      }
    }
    return { rows, cols };
  }

  /** The rows without what is empty at their ends, where the last one with text ends, and what a line from edge to edge is. */
  function partsOf(read) {
    const screen = read.rows.map((row) => row.replace(/\u00a0/g, ' ').trimEnd());
    let end = screen.length;
    while (end > 0 && !screen[end - 1]) end--;
    const { rows, cols } = withoutPanel(screen, read.cols, end);
    // When a change opens beside the terminal, the terminal gets narrower, and
    // the line over the input box can stay in its very last row.
    if (end > 1 && end === rows.length && cols >= 20 && rows[end - 1].length >= cols - 2 && BOX_LINE.test(rows[end - 1])) end--;
    return { rows, end, cols, isEdge: (row) => cols >= 20 && row.length >= cols - 2 && /^─+$/.test(row) };
  }

  /** The row where the hints begin, or -1 when the last rows with text are none. */
  function hintAt(rows, end) {
    let hint = end;
    while (hint > 0 && rows[hint - 1]) hint--;
    return HINT.test(rows.slice(hint, end).map((row) => row.trim()).join(' ')) ? hint : -1;
  }

  /**
   * For a session that waits for an answer: which part of its box has a form that
   * is not known here, 'hints', 'top' or 'choices', or null. A new version of
   * Claude Code can draw it in another way, and then nothing can be answered from
   * the list. What is left to the user on purpose (boxes to tick, a preview,
   * choices without numbers, a moved pointer) is known.
   */
  function unknownPart(read) {
    try {
      const { rows, end, isEdge } = partsOf(read);
      const hint = hintAt(rows, end);
      // A plan has a longer hint than HINT takes, and a workflow a second row of them. Those have to be read first.
      if (hint < 0) return rows.slice(rows.lastIndexOf('', end - 1) + 1, end).some((row) => WAY_OUT.test(row.trim())) ? null : 'hints';
      if (!rows.slice(0, hint).some(isEdge)) return 'top';
      const first = rows.findLastIndex((row, i) => i < hint && FIRST.test(row));
      if (first < 0) return rows.slice(0, hint).some((row) => CHOSEN.test(row)) ? null : 'choices';
      let last = hint - 1;
      while (!rows[last]) last--;
      const choices = rows.slice(first, last + 1);
      if (choices.some((row) => DRAWN.test(row) && !isEdge(row)) || CHECKBOX.test(choices[0].replace(/^.*?1\. +/, ''))) return null;
      return readChoices(choices, isEdge) ? null : 'choices';
    } catch {
      return null;
    }
  }

  function readBox(read) {
    const { cursorY, cursorX } = read;
    const { rows, end, cols, isEdge } = partsOf(read);

    const hint = hintAt(rows, end);
    let first = end - 1;
    while (first >= 0 && !FIRST.test(rows[first])) first--;
    let top = first - 1;
    while (top >= 0 && !isEdge(rows[top])) top--;

    // The terminal was made narrower and the program has not drawn the box again:
    // its first line goes on behind the edge, and so does the text that is cut there.
    // Text beside the rest of another line was drawn later, and the box with it.
    const beyond = top >= 0 && read.beyond?.[top]?.startsWith('─') ? read.beyond : [];
    const inBox = (y) => y > top && y < end;
    const isDrawnAnew = rows.some((row, y) => inBox(y) && /^─+$/.test(beyond[y]) && beyond[y].length === beyond[top].length && !row.endsWith('─'));
    const isCut = (row, y) => !isDrawnAnew && inBox(y) && !!beyond[y]?.trim() && !isEdge(row) && !DASHES.test(row);

    /** No buttons: the start of a box that is made out, or the end of the screen. */
    const unsure = ({ topUnknown = false } = {}) => {
      const told = rows.map((row, y) => (isCut(row, y) ? `${row}…` : row));
      const all = top >= 0 && first > top ? told.slice(top + 1, end) : told.slice(0, end).filter((row) => !isEdge(row));
      const fromTop = top >= 0 && first > top;
      const kept = some(all, MAX_LINES, !fromTop);
      const count = (list) => list.filter(Boolean).length;
      // What stood above it is not told of by `more`, which counts what comes after.
      const lead = topUnknown || (!fromTop && (first >= 0 || kept.length < all.length || (hint >= 0 && !rows.slice(0, hint).some(isEdge)))) ? '…\n' : '';
      return { text: count(kept) ? lead + tidy(kept) : '', more: fromTop ? count(all) - count(kept) : 0, choices: null, rest: false, key: null };
    };
    if (first < 0 || top < 0) return unsure(); // the box, or its beginning, is not on the screen
    if (rows.some(isCut)) return unsure();

    // From the bottom: the hints, an empty row, the choices.
    if (hint <= first) return unsure();
    let last = hint - 1;
    while (!rows[last]) last--;

    const about = rows.slice(top + 1, first);
    const lines = about.filter((row) => row && !DASHES.test(row));
    // Older versions draw the text of a question from the left edge on. A line in
    // it looks like the first one of the box then, and hides what stands above it.
    if (lines.some((row) => row[0] !== ' ') && (!HEADER.test(lines[0]) || rows.slice(0, top).some(isEdge))) return unsure({ topUnknown: true });
    if (!lines.length || lines.length > MAX_LINES) return unsure();
    // A second box in it, or a part that Claude Code does not show.
    if (lines.some((row) => row.includes(POINTER) || /esc to cancel/i.test(row) || HIDDEN_PART.test(row))) return unsure();

    const choices = readChoices(rows.slice(first, last + 1), isEdge);
    if (!choices) return unsure();
    // Somebody types into a choice.
    if (!Number.isInteger(cursorY) || (cursorY >= first && cursorY <= last && !isParked(rows[cursorY], cursorX, cols))) return unsure();

    const box = rows.slice(top + 1, end).join('\n');
    if (visible(box) !== box) return unsure();
    const whole = choices.filter(({ label }) => !WANTS_TEXT.test(label));
    // The pointer is on the first one: a field for text there takes the number as text.
    if (!whole.length || whole[0].n !== 1) return unsure();
    return { text: tidy(about), more: 0, choices: whole, rest: whole.length < choices.length, key: box };
  }

  /** The rows of the choices → [{ n, label }], or null at the first thing that is not as it should be. */
  function readChoices(rows, isEdge) {
    const column = rows[0].indexOf(POINTER) + 2;
    const found = [];
    let edges = 0;
    for (const [i, row] of rows.entries()) {
      const plain = i ? row : row.replace(POINTER, ' ');
      if (plain.includes(POINTER)) return null;
      // One line can stand before the last choice ("Chat about this").
      if (isEdge(plain)) { edges += 1; continue; }
      if (!plain || DRAWN.test(plain)) return null;
      const option = OPTION.exec(plain);
      if (option && option[1].length === column) {
        if (Number(option[2]) !== found.length + 1) return null;
        found.push({ n: found.length + 1, label: option[3], afterEdge: edges });
      } else if (option || indentOf(plain) <= column || found.at(-1)?.afterEdge !== edges) {
        return null; // another list, or text that belongs to no choice
      } else {
        found.at(-1).label += '\n' + plain.trim();
      }
    }
    const apart = found.filter(({ afterEdge }) => afterEdge);
    if (found.length < 2 || found.length > 9 || edges > 1 || apart.length !== edges || apart.some(({ label }) => !WANTS_TEXT.test(label))) return null;
    if (found.some(({ label }) => CHECKBOX.test(label) || label.length > MAX_LABEL)) return null;
    return found.map(({ n, label }) => ({ n, label }));
  }

  const api = { readQuestion, unknownPart, MAX_LINES };
  if (typeof window !== 'undefined') window.QuestionScreen = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
