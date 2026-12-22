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
    return { wrapped: line.isWrapped, atEdge: cells[to - 1].end.x >= terminal.cols - NEAR_EDGE,
      first: cells.slice(from, first), last: cells.slice(last, to), oneWord: first === to };
  }

  /** The words cut between the row `y` (from 1) and its neighbours: `[{ text, positions }]`, as logicalLine has them. */
  function cutTokens(terminal, y) {
    const rows = new Map();
    const row = at => {
      if (!rows.has(at)) rows.set(at, rowOf(terminal, at));
      return rows.get(at);
    };
    const cutAfter = at => !!row(at)?.atEdge && !!row(at + 1) && !row(at + 1).wrapped;
    const found = new Map();
    for (const after of [y - 1, y]) {
      if (!cutAfter(after)) continue;
      let top = after;
      let bottom = after + 1;
      while (bottom - top < MAX_ROWS && row(top).oneWord && cutAfter(top - 1)) top--;
      while (bottom - top < MAX_ROWS && row(bottom).oneWord && cutAfter(bottom)) bottom++;
      const cells = [...row(top).last];
      for (let at = top + 1; at <= bottom; at++) cells.push(...row(at).first);
      const positions = cells.flatMap(({ text, start, end }) => Array.from({ length: text.length }, () => ({ start, end })));
      found.set(top, { text: cells.map(item => item.text).join(''), positions });
    }
    return [...found.values()];
  }

  const api = { cutTokens };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CutRows = api;
})(typeof window !== 'undefined' ? window : globalThis);
