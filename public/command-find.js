// --- A suggested command: is it one, and may it be typed? ----------------------
//
// Claude ends with "type `! gcloud auth login`". This finds such a command in
// the cells of a terminal, and says why one may not be typed. No DOM and no IPC.
//
// The text comes from a model that may have read a hostile page, so:
//   - what is typed is what the cells show, character for character. One that
//     cannot be seen, or looks like a blank and is none, refuses the command.
//   - where the end of a command is a guess, there is no link. Where it stands
//     on several rows, `sure` is false, and it is never sent by a click.
//
// Claude Code breaks its lines itself, with real line ends, and draws inline
// code without its backticks, in a color. So the color says where such a command
// ends, and the space that is left in a row says whether the next one goes on.

(function () {
  'use strict';

  // Claude Code shows "[Pasted text #1]" in place of a long paste, and then
  // nobody can see what Enter runs. The limit it has was about 800.
  const MAX_CHARS = 700;
  const MAX_ROWS = 12;
  // The text of a message can end this many columns before the edge.
  const MARGIN = 6;
  const MAX_ROWS_TO_HEAD = 1000;

  const HIDDEN = /[\p{C}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]|(?! )\p{Zs}/u;

  /** Why this may not be typed, as the end of a sentence, or ''. */
  function problemOf(command) {
    if (/[\r\n\u2028\u2029\x0b\x0c\x85]/.test(command)) return 'it has several lines';
    const hidden = HIDDEN.exec(command);
    if (hidden) {
      const code = hidden[0].codePointAt(0).toString(16).toUpperCase().padStart(4, '0');
      return `it has a character that cannot be seen or looks like a blank (U+${code})`;
    }
    if (command.length > MAX_CHARS) return `it is longer than ${MAX_CHARS} characters`;
    if (/ {10}/.test(command)) return 'it has a wide gap, which can hide what comes after it';
    if (/(?:^|[^\\])(?:\\\\)*\\$/.test(command)) return 'it goes on in the next line';
    return quoteProblem(command);
  }

  /** An open quote or a here-document waits for more lines: the command is cut off, or has several. */
  function quoteProblem(command) {
    let quote = '';
    for (let i = 0; i < command.length; i++) {
      const ch = command[i];
      if (ch === '\\' && quote !== "'") i++;
      else if (quote) { if (ch === quote) quote = ''; }
      else if (ch === '"' || ch === "'") quote = ch;
      else if (ch === '<' && /^<<(?!<)/.test(command.slice(i)) && command[i - 1] !== '<') return 'it waits for more lines (<<)';
    }
    return quote ? 'a quote in it is not closed' : '';
  }

  /**
   * Whether the text after "! " can be a command. prose: nothing but its place
   * at the start of a line says that it is one, so a sentence is none.
   */
  function looksLikeCommand(command, { prose = false } = {}) {
    const words = command.replace(/^(?:[A-Za-z_]\w*=\S* +)+/, '').split(' ');
    const [first] = words;
    if (!/^(?:[\p{L}\p{N}_$"'~\/\\]|\.{1,2}[\/\\]|\.$)/u.test(first)) return false;
    if (/^\d+$/.test(first) || /[,;:!?]$/.test(first)) return false;
    if (/^\p{Lu}[\p{Ll}']+$/u.test(first)) return false; // "! Important"
    return !(prose && words.length > 2 && /\p{L}[.!?\u2026]$/u.test(command));
  }

  // --- The cells ---

  /** One row by columns. text[x] is '' for the second half of a wide character. */
  function readRow(buffer, y, cell) {
    const line = y >= 0 ? buffer.getLine(y) : null;
    if (!line) return null;
    const row = { text: [], style: [], unseen: [], end: 0, start: -1, wrapped: line.isWrapped };
    for (let x = 0; x < line.length; x++) {
      line.getCell(x, cell);
      const chars = cell.getWidth() ? cell.getChars() || ' ' : '';
      row.text.push(chars);
      const fg = `${cell.getFgColorMode()}:${cell.getFgColor()}`;
      const bg = `${cell.getBgColorMode()}:${cell.getBgColor()}`;
      // A blank that was never written has no color of its own.
      row.style.push(cell.getChars() === '' && cell.getWidth() ? null : `${cell.isFgDefault() ? '' : fg}/${cell.isBgDefault() ? '' : bg}`);
      row.unseen.push(!!cell.isInvisible() || (fg === bg && !cell.isFgDefault()));
      if (chars !== ' ') {
        if (row.start < 0) row.start = x;
        row.end = x + 1;
      }
    }
    return row;
  }

  const PLAIN = '/';
  const isBlank = (row, x) => row.text[x] === ' ';

  /** Where a command can begin in a row: [{ x, how }], how is 'line', 'color' or 'tick'. */
  function startsIn(row) {
    const starts = [];
    const head = row.text[row.start] === '\u25cf' ? row.text.findIndex((ch, x) => x > row.start && ch !== ' ' && ch !== '') : row.start;
    // Column 0 is what the user typed: Claude Code draws "! " itself there. Column 1 is nothing it has.
    for (let x = 2; x < row.end - 2; x++) {
      if (row.text[x] !== '!' || !isBlank(row, x + 1) || isBlank(row, x + 2)) continue;
      let before = x - 1;
      while (before >= 0 && (isBlank(row, before) || row.text[before] === '')) before--;
      if (row.text[x - 1] === '`') {
        if (row.text[x - 2] !== '`') starts.push({ x, how: 'tick' });
      } else if (row.style[x] !== PLAIN) {
        // A line of a diff has one color from its sign on.
        if (x === head || row.style[before] !== row.style[x]) starts.push({ x, how: 'color' });
      } else if (x === head) starts.push({ x, how: 'line' });
    }
    return starts;
  }

  /** Where the part of a command that begins at x ends in this row, and whether the command does too. */
  function endIn(row, x, how, style) {
    if (how === 'line') return { end: row.end, done: false };
    if (how === 'tick') {
      const at = row.text.indexOf('`', x);
      return at < 0 ? { end: row.end, done: false } : { end: at, done: true };
    }
    let end = x;
    for (let i = x; i < row.end; i++) {
      if (row.style[i] === style) { if (!isBlank(row, i)) end = i + 1; continue; }
      if (row.style[i] === null) continue;
      // A plain blank and then the color again: one command or two, nobody can say.
      const next = row.text.findIndex((_, at) => at >= i && !isBlank(row, at));
      return { end: isBlank(row, i) && row.style[next] === style ? 0 : end, done: true };
    }
    return { end, done: false };
  }

  const wordAfter = (row, x) => { let to = x; while (to < row.end && !isBlank(row, to)) to++; return to - x; };
  const wordBefore = (row, x) => { let from = x; while (from > 0 && !isBlank(row, from - 1)) from--; return x - from; };

  /** The command that begins at column x of row y: { command, sure, unseen, range }, or null. */
  function commandAt(rowAt, y, x, how, cols) {
    const first = rowAt(y);
    const style = first.style[x];
    let text = '';
    let row = first;
    let from = x;
    let unseen = false;
    for (let at = y; at < y + MAX_ROWS; at++) {
      const { end, done } = endIn(row, from, how, style);
      if (end <= from) return null;
      const part = (to) => row.text.slice(from, to).join('');
      unseen ||= row.unseen.slice(from, end).some(Boolean);
      const next = done ? null : rowAt(at + 1);
      let gap = '';
      let begin = 0;
      let goesOn = !!next && next.start >= 0;
      // xterm marks a row that is only full as wrapped too. Then the next one is indented as text is.
      const isWrapped = goesOn && next.wrapped && (next.start === 0 || next.start < first.start);
      if (goesOn && isWrapped) begin = 0;
      else if (goesOn) {
        begin = next.start;
        const word = wordAfter(next, begin);
        goesOn = !(next.text[begin] === '!' && isBlank(next, begin + 1)) // the next command
          && end + 1 + word > cols - MARGIN // it had no room in this row
          && (how === 'line' ? begin === x || begin === x + 1 : begin <= first.start + 4);
        if (how === 'line') {
          gap = begin === x + 1 ? ' ' : end >= cols - MARGIN && wordBefore(row, end) + word > cols - MARGIN - x ? '' : ' ';
        } else gap = end >= cols - MARGIN && wordBefore(row, end) + word > cols - MARGIN - first.start ? '' : ' ';
      }
      if (goesOn && how === 'color' && next.style.find((s, i) => i >= begin && !isBlank(next, i)) !== style) goesOn = false;
      if (!goesOn) {
        if (how === 'tick' && !done) return null;
        text += part(end);
        const command = text.slice(1).trim();
        return {
          command, unseen, prose: how === 'line',
          // In the case of a color, a blank without one can be a gap between two of them.
          sure: at === y && !(how === 'color' && first.style.slice(x, end).includes(null)),
          range: { start: { x: x + 1, y: y + 1 }, end: { x: end, y: at + 1 } },
        };
      }
      text += isWrapped ? part(cols) : part(end) + gap;
      row = next;
      from = begin;
    }
    return null;
  }

  /** What a tool printed stands under a hook in the margin. It is no suggestion of Claude's. */
  function isToolOutput(buffer, y, cell) {
    for (let at = y; at >= Math.max(0, y - MAX_ROWS_TO_HEAD); at--) {
      const line = buffer.getLine(at);
      if (!line || line.isWrapped) continue;
      for (let x = 0; x < 5; x++) {
        const chars = line.getCell(x, cell)?.getChars();
        if (!chars || chars === ' ') continue;
        if (chars === '\u23bf') return true;
        if (x === 0) return false;
        break;
      }
    }
    return y > MAX_ROWS_TO_HEAD;
  }

  /**
   * The suggested commands that take in row y, counted from 0:
   * [{ command, problem, sure, range }]. sure: a click may send it too.
   */
  function commandsAt(terminal, y) {
    const buffer = terminal.buffer.active;
    const cell = buffer.getNullCell();
    const rows = new Map();
    const rowAt = (at) => {
      if (!rows.has(at)) rows.set(at, readRow(buffer, at, cell));
      return rows.get(at);
    };
    const found = [];
    for (let at = y; at > y - MAX_ROWS && at >= 0; at--) {
      const words = buffer.getLine(at)?.translateToString(true);
      if (!words?.trim()) break; // no command goes on over an empty row
      if (!words.includes('! ')) continue;
      for (const { x, how } of startsIn(rowAt(at))) {
        const one = commandAt(rowAt, at, x, how, terminal.cols);
        if (!one || one.range.end.y - 1 < y || !looksLikeCommand(one.command, one)) continue;
        if (isToolOutput(buffer, at, cell)) break;
        const problem = one.unseen ? 'a part of it is not visible' : problemOf(one.command);
        found.push({ command: one.command, problem, sure: one.sure && /^[ -~]+$/.test(one.command), range: one.range });
      }
    }
    return found;
  }

  /** The last command that may be typed in the last rows of the terminal, or null. */
  function lastCommand(terminal, howMany = 200) {
    const { length } = terminal.buffer.active;
    for (let y = length - 1; y >= Math.max(0, length - howMany); y--) {
      const [last] = commandsAt(terminal, y).filter((one) => !one.problem)
        .sort((a, b) => b.range.start.y - a.range.start.y || b.range.start.x - a.range.start.x);
      if (last) return last;
    }
    return null;
  }

  const SHELL = /^(?:sh|bash|zsh|shell|console|terminal|shell-?session)$/i;

  /** The command in a code block of the message history: its text, or null when the block is no shell command. */
  function commandInBlock(text, lang) {
    const trimmed = text.trim();
    const command = trimmed.replace(/^! +/, '');
    if (!command) return null;
    if (SHELL.test(lang)) return command;
    return !lang && command !== trimmed && looksLikeCommand(command, { prose: true }) ? command : null;
  }

  const api = { problemOf, looksLikeCommand, commandsAt, lastCommand, commandInBlock };
  if (typeof window !== 'undefined') window.CommandFind = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
