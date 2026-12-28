// A path that a program itself cut at the edge of the window. Claude Code
// breaks its text into rows of its own, so for xterm the next row is another
// line. Here the word at the end of one row and the word at the start of the
// next are put together again; whether that is a file is for main to say.
(function (root) {
  const NEAR_EDGE = 10;   // Claude Code leaves some cells free, more in a frame
  const MAX_ROWS = 4;
  const FRAME = /[\s\u2502\u2503\u2551|]/;

  // The first and the last word of a row, without the frame around it.
  function rowOf(terminal, y) {
    const buffer = terminal.buffer.active;
    const line = y >= 1 && buffer.getLine(y - 1);
    if (!line) return null;
    const cells = [];
    const cell = buffer.getNullCell();
    for (let x = 0; x < line.length; x++) {
      line.getCell(x, cell);
      if (cell.getWidth()) cells.push({ text: cell.getChars() || ' ', start: { x: x + 1, y }, end: { x: x + cell.getWidth(), y } });
    }
    let from = 0;
    let to = cells.length;
    while (from < to && FRAME.test(cells[from].text)) from++;
    while (to > from && FRAME.test(cells[to - 1].text)) to--;
    if (from === to) return null;
    const blank = item => /\s/.test(item.text);
    let first = from;
    while (first < to && !blank(cells[first])) first++;
    let last = to;
    while (last > from && !blank(cells[last - 1])) last--;
    return { cells: cells.slice(from, to), wrapped: line.isWrapped, atEdge: cells[to - 1].end.x >= terminal.cols - NEAR_EDGE,
      first: cells.slice(from, first), last: cells.slice(last, to), oneWord: first === to };
  }

  /**
   * The words cut between the row `y` (from 1) and its neighbours, in every way they can go together:
   * `[{ text, positions }]`, as logicalLine has them. `seen`: one Map for several rows, which reads
   * each row once and answers with each word once.
   */
  function cutTokens(terminal, y, seen = new Map()) {
    const row = at => {
      if (!seen.has(at)) seen.set(at, rowOf(terminal, at));
      return seen.get(at);
    };
    const cutAfter = at => !!row(at)?.atEdge && !!row(at + 1) && !row(at + 1).wrapped;
    const found = new Map();
    for (const after of [y - 1, y]) {
      if (!cutAfter(after)) continue;
      let top = after;
      let bottom = after + 1;
      while (bottom - top < MAX_ROWS && row(top).oneWord && cutAfter(top - 1)) top--;
      while (bottom - top < MAX_ROWS && row(bottom).oneWord && cutAfter(bottom)) bottom++;
      // The widest first. A word beside it that only ended at the edge, too, is no part of it.
      for (let rows = bottom - top; rows >= 1; rows--) {
        for (let from = Math.max(top, after + 1 - rows); from <= after && from + rows <= bottom; from++) {
          const key = `${from} ${rows}`;
          if (seen.has(key)) continue;
          seen.set(key, true);
          const cut = { rows, text: '', positions: [] };
          const put = cells => { for (const item of cells) { cut.text += item.text; for (let i = 0; i < item.text.length; i++) cut.positions.push(item); } };
          put(row(from).last);
          for (let at = from + 1; at <= from + rows; at++) put(row(at).first);
          found.set(key, cut);
        }
      }
    }
    return [...found.values()].sort((a, b) => b.rows - a.rows).map(({ text, positions }) => ({ text, positions }));
  }

  const MAX_AROUND = 8;   // rows of a paragraph over and under the one that is looked at,
  const CHARS_AROUND = 600; // and fewer of long ones: all of it is read at each row the pointer comes to
  // What begins a line of a list, and the signs before what Claude says and what a tool printed.
  const BULLET = /^(?:[-*+\u2022\u25cf\u23fa\u23bf\u2514]|\d{1,3}[.)])$/;
  const DRAWN = /^[\s\u2500-\u257f|+=-]*$/;

  /**
   * The text that the row `y` is in, put together from the rows that a program broke
   * at the edge: `{ text, positions, top, bottom }`, or null for an empty row. A row
   * that had room for the next word ends it, and so does a new line of a list.
   */
  function paragraphOf(terminal, y) {
    const rows = new Map();
    const row = at => {
      if (!rows.has(at)) {
        const found = rowOf(terminal, at);
        rows.set(at, found && !DRAWN.test(found.cells.map(item => item.text).join('')) ? found : null);
      }
      return rows.get(at);
    };
    const goesOn = at => {
      const above = row(at);
      const below = row(at + 1);
      if (!above || !below) return false;
      if (below.wrapped) return true;
      if (BULLET.test(below.first.map(item => item.text).join(''))) return false;
      return above.cells.at(-1).end.x + 1 + below.first.length > terminal.cols - NEAR_EDGE;
    };
    if (!row(y)) return null;
    let top = y;
    let bottom = y;
    const most = Math.min(MAX_AROUND, Math.max(1, Math.floor(CHARS_AROUND / terminal.cols)));
    while (y - top < most && goesOn(top - 1)) top--;
    while (bottom - y < most && goesOn(bottom)) bottom++;
    let text = '';
    const positions = [];
    const put = (value, item) => {
      for (let i = 0; i < value.length; i++) positions.push(item);
      text += value;
    };
    for (let at = top; at <= bottom; at++) {
      const { cells, wrapped } = row(at);
      const before = at > top && row(at - 1).cells.at(-1);
      const [first] = cells;
      // A wide character that did not fit any more leaves one cell free.
      const isCut = before && wrapped && first.start.x === 1 && before.end.x + first.end.x > terminal.cols;
      if (before && !isCut) put(' ', before);
      for (const item of cells) put(item.text, item);
    }
    return { text, positions, top, bottom };
  }

  const api = { cutTokens, paragraphOf, rowOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CutRows = api;
})(typeof window !== 'undefined' ? window : globalThis);
