'use strict';
// --- The ends of lines when a terminal gets narrower and wider again ---
//
// Lines are not wrapped anew at another width (windowsPty in terminal-manager.js), so a
// narrower terminal shows less of each and keeps the rest. But at the next step that is
// wider and not as wide as the line, xterm cuts the line to the new width: 150 columns,
// 60 in the grid, 100 beside a file, and all that stood behind column 100 was gone from
// everything the session had said so far. Here such a line stays as long as it is.
//
// A terminal can also get narrower while a line is printed. xterm then puts the cursor on
// the last column, and what comes next takes the place of the character there. Here it
// goes on in the next row, as after any row that is full, or where it stood when the
// terminal is wide enough again first.
//
// What a program erases up to the edge goes also behind the edge, or it would come back
// with a wider window. Not when the cursor itself stood behind it: all there was printed.
//
// A row that is printed anew from its first column to the edge goes on in the next one, so
// what an older text left behind the edge goes too. The console of Windows wraps its lines
// anew at another width and draws them so, a full row without an erase: with a wider window,
// in a copy and for the search the old text stood in the middle of the new. A border or a
// counter printed at the edge alone leaves the row as it is.
//
// There is no public way to do this in xterm: when it looks other than expected, it is
// left as it is. The alternate screen is left alone too: its program draws it again.
//
// Loaded before terminal-manager.js.

(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LineEnds = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  const known = new WeakMap(); // terminal → { stateOf, resume }
  const keep = () => false; // in place of a line's resize(): no memory to clean up

  /** False when the xterm of this terminal is another one than expected. */
  function attach(terminal) {
    const core = terminal._core;
    const buffers = core?._bufferService?.buffers;
    const input = core?._inputHandler;
    if (typeof buffers?.resize !== 'function' || typeof buffers.normal?.lines?.get !== 'function'
      || typeof buffers.normal.lines.get(0)?.replaceCells !== 'function' || typeof input?._eraseInBufferLine !== 'function'
      || typeof input.eraseChars !== 'function' || typeof input.print !== 'function') return false;

    // A line the cursor stood in when the edge went to the left of it: the column where it stood.
    const stood = new WeakMap();
    let edge = core._bufferService.cols; // that of the terminal is the new one already when the buffers are told
    // The row that is being printed from its first column on, and how far. Colours cut it into several prints.
    let anew = {};
    const isBehindEdge = (line, x) => x >= edge && stood.get(line) > x;

    const { resize } = buffers;
    buffers.resize = function (cols, rows) {
      const { lines, x, y, ybase } = this.normal;
      const line = lines.get(ybase + y);
      const at = isBehindEdge(line, x) ? stood.get(line) : x;
      const long = [];
      for (let i = 0; i < lines.length; i++) {
        const one = lines.get(i);
        if (one.length > cols) { one.resize = keep; long.push(one); }
      }
      try { return resize.call(this, cols, rows); } finally {
        for (const one of long) delete one.resize;
        edge = cols;
        anew = {};
        this.normal.x = Math.min(at, cols);
        if (at > cols && line) stood.set(line, at);
      }
    };

    const isHere = () => { const { buffer } = core._bufferService; return isBehindEdge(buffer.lines.get(buffer.ybase + buffer.y), buffer.x); };

    const erase = input._eraseInBufferLine;
    input._eraseInBufferLine = function (y, start, end, clearWrap, respectProtect) {
      const { buffer, cols } = core._bufferService;
      const line = buffer.lines.get(buffer.ybase + y);
      if (y === buffer.y && start >= cols && isHere()) return;
      erase.call(this, y, start, line && end >= cols ? Math.max(end, line.length) : end, clearWrap, respectProtect);
    };
    // Behind a row that is just full there is nothing to erase, as for an erase to the edge.
    // xterm takes the last character of the row. The text of a moved session has such an
    // erase for a coloured gap, and is written at another width than it was read at.
    const { eraseChars } = input;
    input.eraseChars = function (params) {
      const { buffer, cols } = core._bufferService;
      return (buffer === buffers.normal && buffer.x >= cols) || eraseChars.call(this, params);
    };
    const { print } = input;
    input.print = function (data, start, end) {
      const { buffer, cols } = core._bufferService;
      const { x } = buffer;
      const first = buffer.lines.get(buffer.ybase + buffer.y);
      // At the edge, or behind it, this goes on in the next row, and the first is left alone.
      const isAnew = x < cols && (x === 0 || (first === anew.line && x === anew.x));
      print.call(this, data, start, end);
      if (buffer !== buffers.normal || end <= start) return;
      const last = buffer.lines.get(buffer.ybase + buffer.y);
      if (last !== first || isAnew) anew = { line: last, x: buffer.x };
      // Up from the cursor to the row it began in. All but the last are full.
      for (let y = buffer.ybase + buffer.y, isFull = buffer.x >= cols; y >= 0; y--, isFull = true) {
        const line = buffer.lines.get(y);
        if (isFull && line.length > cols && (line !== first || isAnew)) line.resize(cols, buffer.getNullCell());
        if (line === first || !line.isWrapped) return;
      }
    };
    known.set(terminal, {
      stateOf() {
        // Only of the screen: the cursor does not come to the lines above it any more, and there can be 10,000.
        const { lines, ybase } = buffers.normal;
        const state = { stood: [], anew: null };
        for (let y = ybase; y < lines.length; y++) {
          const line = lines.get(y);
          if (stood.has(line)) state.stood.push([y, stood.get(line)]);
          if (anew.line === line) state.anew = { y, x: anew.x };
        }
        return state;
      },
      resume(state, gone) {
        const { lines } = buffers.normal;
        for (const [y, at] of state.stood) if (y >= gone) stood.set(lines.get(y - gone), at);
        anew = state.anew && state.anew.y >= gone ? { line: lines.get(state.anew.y - gone), x: state.anew.x } : {};
      },
    });
    return true;
  }

  // For a terminal whose lines go to another page as they are (terminal-carry.js). A window that
  // gets wider there puts the cursor back to where it stood, and that must not be over the text.
  const stateOf = (terminal) => known.get(terminal)?.stateOf() || null;
  /** After the lines are in. gone: so many of the first are not among them. */
  const resume = (terminal, state, gone = 0) => { if (state) known.get(terminal)?.resume(state, gone); };

  return { attach, stateOf, resume };
});
