'use strict';
// --- A terminal goes to another page as it is ---
//
// At a reload, and when a session moves to another window, its terminal is built anew. It
// used to go there as text: every line was turned into escape sequences, and the new page
// read and drew them line by line, as if the program printed it all again. For 14 full
// terminals that took seconds, in which the page did not answer.
//
// The lines above the screen are kept packed anyway (scrollback-pack.js). They go as they
// are, and the new terminal takes them into its buffer without reading them. With them go
// what is on the screen, the cursor, the colors that are on, the place one had scrolled to,
// what is selected and the web addresses of links. What only a sequence can say goes as
// text after it: the alternate screen, the modes.
//
//   take(entry, from)    { text, rows }, or null for another xterm than expected. from: only the lines from that one on
//   give(entry, rows)    into a terminal that has just been made, at the size of the old one. False: it is not in there
//   textOf(rows)         the same as text, as it went before: for a narrower window, where
//                        lines have to break at another place, and for a terminal give() can't fill
//
// Who asks for it: session-snapshot.js, leave-text.js, crash-copy.js.
// Depends on: ScrollbackPack (scrollback-pack.js), TerminalText (terminal-text.js)

(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory(require('./scrollback-pack'), require('./terminal-text'));
  else root.TerminalCarry = factory(root.ScrollbackPack, root.TerminalText);
})(typeof window !== 'undefined' ? window : globalThis, function (pack, terminalText) {
  const normalOf = (terminal) => terminal._core?._bufferService?.buffers?.normal;

  /** The colors and style that something is printed in, and back. A link that is still open ends there. */
  const styleOf = (attrs) => (attrs ? [attrs.fg, attrs.bg, attrs.extended.ext] : null);
  function setStyle(attrs, style, Extended) {
    if (attrs && style) [attrs.fg, attrs.bg, attrs.extended] = [style[0], style[1], new Extended(style[2], 0)];
  }

  /** The addresses of the links in `more`, by their number in this terminal, and the rows each is in. */
  function linksIn(terminal, more) {
    const service = terminal._core._oscLinkService;
    const links = new Map();
    for (const [y, cells] of more) {
      for (const [, id] of Object.values(cells)) {
        if (!id) continue;
        if (!links.has(id)) links.set(id, { id, data: service?.getLinkData?.(id), rows: [] });
        const { rows } = links.get(id);
        if (rows.at(-1) !== y) rows.push(y);
      }
    }
    return [...links.values()].filter(({ data }) => data);
  }

  function take({ terminal, serializeAddon: addon }, from = 0) {
    const buffer = normalOf(terminal);
    if (!buffer?.lines?.get || typeof addon?._serializeBufferByScrollback !== 'function' || typeof addon._serializeModes !== 'function') return null;
    const { lines, ybase, ydisp, x, y, savedX, savedY, scrollTop, scrollBottom } = buffer;
    const carried = pack.collect(Array.from({ length: lines.length - from }, (_, i) => lines.get(from + i)));
    if (!carried) return null;
    const isOther = terminal.buffer.active.type === 'alternate';
    const selected = isOther ? null : terminal.getSelectionPosition?.() || null;
    const rows = {
      ...carried, cols: terminal.cols, rows: terminal.rows, ybase, ydisp, x: Math.min(x, terminal.cols), y, savedX, savedY, scrollTop, scrollBottom,
      selected: selected && { x: selected.start.x, y: selected.start.y, length: (selected.end.y - selected.start.y) * terminal.cols + selected.end.x - selected.start.x },
      links: linksIn(terminal, carried.more),
      // On the other screen it is in its text.
      style: isOther ? null : styleOf(terminal._core._inputHandler?._curAttrData), savedStyle: styleOf(buffer.savedCurAttrData),
      styleText: isOther ? '' : terminalText.styleNow(terminal),
    };
    const after = isOther ? `\x1b[?1049h\x1b[H${addon._serializeBufferByScrollback(terminal, terminal.buffer.alternate)}` : '';
    return { rows, text: after + addon._serializeModes(terminal) };
  }

  function give({ terminal }, carried) {
    const buffer = normalOf(terminal);
    const core = terminal._core;
    // Only one of the same size that has nothing in it yet.
    if (terminal.cols !== carried.cols || terminal.rows !== carried.rows || !buffer?.lines?.get || buffer.ybase || buffer.x || buffer.y || terminal.buffer.active.type !== 'normal') return false;
    const { lines } = buffer;
    const count = carried.at.length;
    const gone = Math.max(0, count - lines.maxLength); // the terminal of another version kept more
    const Extended = core._inputHandler?._curAttrData?.extended?.constructor;
    const made = Extended && pack.restore(terminal, carried, carried.ybase, (ext, id) => new Extended(ext, id));
    if (!made) return false;
    lines.length = count - gone;
    for (let i = gone; i < count; i++) lines.set(i - gone, made[i]);
    const { x, y, savedX, scrollTop, scrollBottom } = carried;
    const ybase = carried.ybase - gone;
    Object.assign(buffer, { ybase, ydisp: Math.max(0, carried.ydisp - gone), x, y, savedX, savedY: Math.max(0, carried.savedY - gone), scrollTop, scrollBottom });
    core._bufferService.isUserScrolling = buffer.ydisp !== ybase;
    setStyle(core._inputHandler._curAttrData, carried.style, Extended);
    setStyle(buffer.savedCurAttrData, carried.savedStyle, Extended);
    giveLinks(core, carried, made, gone);
    if (core._viewport) {
      core._viewport._latestYDisp = undefined; // the scroll area takes the place from the buffer
      core._viewport.queueSync?.();
    }
    terminal.refresh(0, terminal.rows - 1);
    const { selected } = carried;
    if (selected && selected.y >= gone) terminal.select?.(selected.x, selected.y - gone, selected.length);
    return true;
  }

  /** A link has a number, which is another one in each terminal. */
  function giveLinks(core, { links, more }, made, gone) {
    const service = core._oscLinkService;
    const numbers = new Map();
    for (const { id, data, rows } of links) {
      const inside = rows.filter((y) => y >= gone);
      if (!inside.length || typeof service?.registerLink !== 'function') continue;
      const now = service.registerLink(data);
      for (const y of inside) service.addLineToLink(now, y - gone);
      numbers.set(id, now);
    }
    for (const [y, cells] of more) for (const [x, [, id]] of Object.entries(cells)) if (id) made[y]._extendedAttrs[x].urlId = numbers.get(id) || 0;
  }

  function textOf(carried) {
    const { cols, rows, ybase, x, y } = carried;
    const lines = { length: carried.at.length, get: pack.reader(carried) };
    const plain = { fg: 0, bg: 0, extended: {} };
    return terminalText.textOfRows({ cols, rows, _core: { _inputHandler: { _curAttrData: plain } } },
      { length: lines.length, baseY: ybase, cursorX: x, cursorY: y }, lines, 0, lines.length - 1) + carried.styleText;
  }

  return { take, give, textOf, linksIn };
});
