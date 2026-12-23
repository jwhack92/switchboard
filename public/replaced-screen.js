'use strict';
// --- Lines that stood on the screen when a program went to the other one, on Windows 10 ---
//
// The console of Windows 10 does not say that a program (less, vim) goes to the other screen
// and comes back. It draws the other screen over the lines that stand here, and draws those
// again on the way back: as many as its screen has rows by then. In a lower or narrower
// terminal, also a card of the grid, the first of them did not come again, and were gone.
//
// Going there looks the same as clearing the screen, so nothing is done then but to remember
// the rows that are drawn over. Only when the console later draws the end of such a screen
// again, to its last character, and the console has got another size since, the rows before
// it go above the screen. Also a size that the terminal here did not get (expect()): one column
// more and back, and that console draws the screen from a later row on.
//
// That console begins each of its drawings with ESC[25l, without the question mark. Nothing
// else prints that, and where it does not come nothing is done here. What a program printed
// on the other screen stays above the screen as well: it cannot be told from other text.
// Nor can this: a screen is cleared, the terminal gets narrower, and a program clears again and
// prints the end of the old screen in one write. Then the rows before it come back above.
//
// A page that takes the session over goes on with them (stateOf(), resume()).
//
// There is no public way to do this in xterm: when it looks other than expected, it is
// left as it is. Loaded before terminal-manager.js, after console-redraw.js and
// scrollback-pack.js. Attached before console-redraw.js: xterm asks the handler that came
// last first, and the drawing has to be put right there before it is looked at here.

(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory(require('./console-redraw'), require('./scrollback-pack'));
  else root.ReplacedScreen = factory(root.ConsoleRedraw, root.ScrollbackPack);
})(typeof window !== 'undefined' ? window : globalThis, function ({ textOf, placeOf, cut }, pack) {
  const MOST = 8; // screens that are remembered
  const LEAST = 12; // characters: fewer say nothing
  const known = new WeakMap(); // terminal → { stateOf, resume, expect }

  /** False when the xterm of this terminal is another one than expected. */
  function attach(terminal) {
    const service = terminal._core?._bufferService;
    const normal = service?.buffers?.normal;
    const line = normal?.lines?.get?.(0);
    if (typeof normal?.lines?.splice !== 'function' || typeof line?.clone !== 'function' || typeof line.replaceCells !== 'function') return false;

    const replaced = []; // { lines, text, starts, resizes, isDrawn }, the oldest first
    let resizes = 0;     // sizes the console was given
    let begins = false;  // ESC[25l has just come
    let before = null;   // the screen before the drawing that is under way
    let drawnAt = -1;    // the first row of the screen when a drawing replaced the one before

    const rowsOf = () => Array.from({ length: Math.min(terminal.rows, normal.lines.length - normal.ybase) }, (_, y) => normal.lines.get(normal.ybase + y));

    /** { rows, isCut }: the rows of a remembered screen that the drawing does not have, isCut when it begins in the middle of a line. Null when it is not its end. */
    function rowsBefore(one, now) {
      if (one.resizes === resizes) return null;
      const place = placeOf(one.text, now.text);
      // A prompt may follow, but most of the drawing is that screen: text can begin like the last line of one.
      if (!place?.at || place.at + place.same !== one.text.length || 2 * place.same < now.text.length) return null;
      const row = one.starts.findLastIndex((start) => start <= place.at);
      const rest = place.at - one.starts[row];
      let first = row; // rows without text on top of the drawing are in it
      for (let y = 0; !rest && now.starts[y + 1] === 0 && first > 0 && one.starts[first - 1] === place.at; y++) first--;
      return { rows: [...one.lines.slice(0, first), ...(rest ? [cut(one.lines[row], rest, normal.getNullCell())] : [])], isCut: rest > 0 };
    }

    function putAbove({ rows, isCut }) {
      const { lines } = normal;
      const wasAtEnd = normal.ydisp === normal.ybase;
      const length = lines.length + rows.length;
      lines.splice(normal.ybase, 0, ...rows);
      const gone = length - lines.length; // a full terminal lets go of its oldest
      normal.ybase += rows.length - gone;
      if (isCut) normal.lines.get(normal.ybase).isWrapped = true;
      normal.ydisp = wasAtEnd ? normal.ybase : Math.max(0, normal.ydisp - gone);
    }

    function remember(one) {
      if (replaced.length === MOST) replaced.splice(Math.max(0, replaced.findIndex((other) => other.isDrawn)), 1);
      replaced.push(one);
    }

    function drawn() {
      const was = before;
      before = null;
      if (!was || service.buffer !== normal) return;
      const now = textOf(rowsOf());
      // The way back draws other text. What was printed since stands here already: a shell's
      // prompt after Ctrl+L, with which the cleared screen ended too.
      const isSame = !!was.text && (was.text.endsWith(now.text) || now.text.endsWith(was.text));
      for (let i = replaced.length - 1; i >= 0; i--) {
        const isBack = now.text.includes(replaced[i].text);
        const missing = isBack || isSame ? null : rowsBefore(replaced[i], now);
        if (!isBack && !missing) continue;
        replaced.length = i;
        drawnAt = -1; // what stands here is the text again
        if (isBack) return;
        const { rows } = missing;
        const above = textOf(Array.from({ length: Math.min(normal.ybase, 2 * rows.length) }, (_, y) => normal.lines.get(normal.ybase - 1 - y)).reverse()).text;
        if (!above.endsWith(textOf(rows).text)) { putAbove(missing); terminal.refresh(0, terminal.rows - 1); }
        return;
      }
      // The same text, drawn for a new size or with other lines: nothing was replaced.
      if (was.text.length < LEAST || (now.text && (was.text.includes(now.text) || now.text.includes(was.text)))
        || placeOf(was.text, now.text) || placeOf(now.text, was.text)) return;
      remember({ ...was, resizes, isDrawn: drawnAt === normal.ybase });
      drawnAt = normal.ybase;
    }

    const on = (id, does) => terminal.parser.registerCsiHandler(id, (params) => { does(params); return false; });
    on({ final: 'l' }, (params) => { begins = params[0] === 25; });
    on({ final: 'H' }, ([row, col]) => {
      if (!begins) return;
      begins = false;
      if (row > 1 || col > 1 || service.buffer !== normal) return;
      const lines = rowsOf().map((one) => one.clone());
      before = { lines, ...textOf(lines) };
    });
    on({ prefix: '?', final: 'h' }, (params) => { if (params.includes(25)) { begins = false; drawn(); } });
    terminal.onResize(() => { resizes++; });
    known.set(terminal, {
      expect() { resizes++; },
      stateOf() {
        const screens = replaced.map((one) => ({ resizes: one.resizes, isDrawn: one.isDrawn, rows: pack.collect(one.lines) }));
        return { cols: terminal.cols, rows: terminal.rows, resizes, drawnAt, begins, before: before && pack.collect(before.lines), screens: screens.filter(({ rows }) => rows) };
      },
      resume(state, linkOf) {
        const isOther = state.cols !== terminal.cols || state.rows !== terminal.rows;
        // A drawing that is half done goes on, but not where its first half has other rows.
        begins = !isOther && state.begins;
        const under = isOther ? null : pack.remembered(terminal, state.before, linkOf);
        before = under && { lines: under, ...textOf(under) };
        resizes = state.resizes + (isOther ? 1 : 0);
        drawnAt = isOther ? -1 : state.drawnAt;
        replaced.length = 0;
        for (const one of state.screens) {
          const lines = pack.remembered(terminal, one.rows, linkOf);
          if (lines) replaced.push({ resizes: one.resizes, isDrawn: one.isDrawn, lines, ...textOf(lines) });
        }
      },
    });
    return true;
  }

  // For a page that takes the session over (session-snapshot.js): plain data, only ever in
  // memory. What is kept on the disk has none of it, the user can have cleared it on purpose.
  const stateOf = (terminal) => known.get(terminal)?.stateOf() || null;
  const resume = (terminal, state, linkOf) => { if (state) known.get(terminal)?.resume(state, linkOf); };

  /** Main gives the console a size that this terminal does not get. */
  const expect = (terminal) => { known.get(terminal)?.expect(); };

  return { attach, stateOf, resume, expect };
});
