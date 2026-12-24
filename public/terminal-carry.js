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
// what is selected, the web addresses of links, the tab stops, the character sets, and the
// other screen when that is on. The modes go as text after it, as sequences.
//
//   take(entry, from)    { text, rows }, or null for another xterm than expected. from: only the lines from that one on
//   give(entry, rows)    into a terminal that has just been made, at the size of the old one. False: it is not in there
//   linkOf(terminal)     gives what the number of a link in the old one is in this one
//   goOn(entry, rows)    after that text: what is printed next goes on where the old one stopped
//   textOf(rows)         the same as text, as it went before: for a narrower window, where
//                        lines have to break at another place, and for a terminal give() can't fill
//
// Who asks for it: session-snapshot.js, leave-text.js, crash-copy.js.
// Depends on: ScrollbackPack (scrollback-pack.js), TerminalText (terminal-text.js), LineEnds (line-ends.js)

(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory(require('./scrollback-pack'), require('./terminal-text'), require('./line-ends'));
  else root.TerminalCarry = factory(root.ScrollbackPack, root.TerminalText, root.LineEnds);
})(typeof window !== 'undefined' ? window : globalThis, function (pack, terminalText, lineEnds) {
  const ORIGIN = '\x1b[?6h';
  const NOWHERE = -1; // the number of a link whose address xterm has let go of: it still looks like one
  const numberOf = (numbers, id) => (id ? numbers.get(id) || NOWHERE : 0);
  const isNumber = Number.isInteger;
  const NUMBERS = ['ybase', 'ydisp', 'x', 'y', 'savedX', 'savedY', 'scrollTop', 'scrollBottom'];
  const isStyle = (attrs) => isNumber(attrs?.fg) && isNumber(attrs.bg) && typeof attrs.extended === 'object' && isNumber(attrs.extended._ext) && isNumber(attrs.extended._urlId);
  const isBuffer = (buffer) => typeof buffer?.lines?.get === 'function' && typeof buffer.lines.set === 'function' && isNumber(buffer.lines.length) && isNumber(buffer.lines.maxLength)
    && NUMBERS.every((name) => isNumber(buffer[name])) && typeof buffer.tabs === 'object' && isStyle(buffer.savedCurAttrData) && 'savedCharset' in buffer;

  /**
   * Does xterm have all that is read and written here, by these names? Asked before anything is
   * touched: a name that is another one some day must not leave a terminal half filled.
   */
  function isKnown(terminal) {
    const core = terminal._core;
    const service = core?._bufferService;
    const links = core?._oscLinkService;
    const input = core?._inputHandler;
    const sets = core?._charsetService;
    const viewport = core?._viewport;
    return isBuffer(service?.buffers?.normal) && isBuffer(service.buffers.alt) && typeof service.buffers.activateAltBuffer === 'function' && typeof service.isUserScrolling === 'boolean'
      && isStyle(input?._curAttrData) && isNumber(input._parser?.precedingJoinState)
      && ['getLinkData', 'registerLink', 'addLineToLink'].every((name) => typeof links?.[name] === 'function') && links._dataByLinkId instanceof Map && Array.isArray(service.buffers.normal.markers)
      && isNumber(sets?.glevel) && Array.isArray(sets._charsets) && ('charset' in sets || !sets._charsets[sets.glevel]) // set with the first one
      && typeof core.coreService?.decPrivateModes?.origin === 'boolean' && typeof core.coreService.isCursorInitialized === 'boolean'
      && (viewport ? typeof viewport.queueSync === 'function' : !terminal.element); // there is none before it is on the page
  }

  /** The colors and style that something is printed in, and back. Without the look of a link: a cell of one has that by its number. */
  const styleOf = ({ fg, bg, extended }) => ({ fg, bg, ext: extended._ext, link: extended._urlId });
  function setStyle(attrs, { fg, bg, ext, link }, numbers) {
    const Extended = attrs.extended.constructor;
    Object.assign(attrs, { fg, bg, extended: new Extended(ext, numberOf(numbers, link)) });
  }

  /** The links with a line in this buffer from line `from` on: their number in this terminal, the address, and those lines, counted from there. */
  function linksIn(terminal, buffer, from) {
    const here = new Set(buffer.markers);
    return [...terminal._core._oscLinkService._dataByLinkId.values()]
      .map(({ id, data, lines }) => ({ id, data, rows: lines.filter((marker) => here.has(marker) && marker.line >= from).map(({ line }) => line - from) }))
      .filter(({ rows }) => rows.length);
  }

  /** The links of the cells in `more` of collect(), in the same way. `more` can have several lists behind each other: only the numbers count then. */
  function linksOfCells(terminal, more) {
    const service = terminal._core._oscLinkService;
    const links = new Map();
    for (const [y, cells] of more) {
      for (const [, id] of Object.values(cells)) {
        const data = id && !links.has(id) && service.getLinkData(id);
        if (data) links.set(id, { id, data, rows: [] });
        if (links.has(id) && links.get(id).rows.at(-1) !== y) links.get(id).rows.push(y);
      }
    }
    return [...links.values()];
  }

  /** One of the two screens, from line `from` on, or null when its lines are not known. */
  function takeBuffer(terminal, buffer, from = 0) {
    const { lines } = buffer;
    const carried = pack.collect(Array.from({ length: lines.length - from }, (_, i) => lines.get(from + i)));
    return carried && {
      ...carried, ...Object.fromEntries(NUMBERS.map((name) => [name, buffer[name]])), x: Math.min(buffer.x, terminal.cols), most: lines.maxLength,
      tabs: { ...buffer.tabs }, savedStyle: styleOf(buffer.savedCurAttrData), savedCharset: buffer.savedCharset, links: linksIn(terminal, buffer, from),
    };
  }

  /**
   * For a part of a terminal: the links it needs that have no line in it. That is one that is on, or was
   * when the cursor was saved, and those of the lines that are remembered beside the screen: `more` of collect() for each.
   */
  function addLinks(terminal, rows, remembered) {
    const { style, savedStyle, other, links } = rows;
    const known = new Set([...links, ...other.links].map(({ id }) => id));
    const on = [style, savedStyle, other.savedStyle].map(({ link }) => [0, { 0: [0, link] }]);
    links.push(...linksOfCells(terminal, [...on, ...remembered.flat()]).filter(({ id }) => !known.has(id)).map(({ id, data }) => ({ id, data, rows: [] })));
  }

  const linksOf = new WeakMap(); // terminal → the numbers that its links had in the one before
  /** What a number of a link in the terminal before is in this one. */
  const linkOf = (terminal) => (id) => numberOf(linksOf.get(terminal) || new Map(), id);

  function take({ terminal, serializeAddon: addon }, from = 0) {
    if (!isKnown(terminal) || typeof addon?._serializeBufferByScrollback !== 'function' || typeof addon._serializeModes !== 'function') return null;
    const { _bufferService: { buffers, isUserScrolling }, _inputHandler: input, _charsetService: sets, coreService } = terminal._core;
    const isOther = terminal.buffer.active.type === 'alternate';
    const normal = takeBuffer(terminal, buffers.normal, from);
    const other = takeBuffer(terminal, buffers.alt); // without a line when it is not on
    if (!normal || !other) return null;
    const selected = isOther ? null : terminal.getSelectionPosition?.() || null;
    const rows = {
      ...normal, cols: terminal.cols, rows: terminal.rows, other, isOther, style: styleOf(input._curAttrData),
      charsets: { charset: sets.charset, glevel: sets.glevel, all: [...sets._charsets] },
      joins: input._parser.precedingJoinState, origin: coreService.decPrivateModes.origin, hasCursor: coreService.isCursorInitialized, isUserScrolling, ends: lineEnds.stateOf(terminal),
      selected: selected && { x: selected.start.x, y: selected.start.y, length: (selected.end.y - selected.start.y) * terminal.cols + selected.end.x - selected.start.x },
      otherText: isOther ? `\x1b[?1049h\x1b[H${addon._serializeBufferByScrollback(terminal, terminal.buffer.alternate)}` : '', // for textOf()
    };
    // That mode takes the cursor to the first row, so it goes with the lines.
    return { rows, text: addon._serializeModes(terminal).replace(ORIGIN, '') };
  }

  function give({ terminal }, carried) {
    if (!isKnown(terminal)) return false;
    const core = terminal._core;
    const { _bufferService: service, _inputHandler: input, coreService } = core;
    const { normal, alt } = service.buffers;
    // Only one of the same size that has nothing in it yet.
    if (terminal.cols !== carried.cols || terminal.rows !== carried.rows || normal.ybase || normal.x || normal.y || terminal.buffer.active.type !== 'normal') return false;
    const { other, isOther } = carried;
    const Extended = input._curAttrData.extended.constructor;
    const makeExtended = (ext, id) => new Extended(ext, id);
    const made = pack.restore(terminal, carried, carried.ybase, makeExtended);
    const madeOther = pack.restore(terminal, other, 0, makeExtended);
    if (!made || !madeOther) return false;
    const numbers = new Map(); // a link has a number, which is another one in each terminal
    linksOf.set(terminal, numbers);
    giveBuffer(core, normal, carried, made, numbers);
    const gone = carried.at.length - normal.lines.length;
    lineEnds.resume(terminal, carried.ends, gone);
    if (isOther) service.buffers.activateAltBuffer();
    // xterm leaves its height as it was when that screen is empty and the terminal gets lower: it can be scrolled then.
    alt.lines.length = 0;
    alt.lines.maxLength = other.most;
    giveBuffer(core, alt, other, madeOther, numbers);
    service.isUserScrolling = carried.isUserScrolling;
    setStyle(input._curAttrData, carried.style, numbers);
    coreService.decPrivateModes.origin = carried.origin;
    coreService.isCursorInitialized ||= carried.hasCursor;
    if (core._viewport) {
      core._viewport._latestYDisp = undefined; // the scroll area takes the place from the buffer
      core._viewport.queueSync();
    }
    terminal.refresh(0, terminal.rows - 1);
    const { selected } = carried;
    if (selected && selected.y >= gone) terminal.select?.(selected.x, selected.y - gone, selected.length);
    return true;
  }

  /** Into one of the two. One that has links is on. */
  function giveBuffer(core, buffer, carried, made, numbers) {
    const { lines } = buffer;
    const count = made.length;
    const gone = Math.max(0, count - lines.maxLength); // the terminal of another version kept more
    lines.length = count - gone;
    for (let i = gone; i < count; i++) lines.set(i - gone, made[i]);
    for (const name of NUMBERS) buffer[name] = carried[name];
    for (const name of ['ybase', 'ydisp', 'savedY']) buffer[name] = Math.max(0, carried[name] - gone);
    buffer.tabs = { ...carried.tabs };
    buffer.savedCharset = carried.savedCharset;
    setStyle(buffer.savedCurAttrData, carried.savedStyle, numbers);
    const service = core._oscLinkService;
    for (const { id, data, rows } of carried.links) {
      if (!numbers.has(id)) numbers.set(id, service.registerLink(data));
      for (const y of rows) if (y >= gone) service.addLineToLink(numbers.get(id), y - gone);
    }
    for (const [y, cells] of carried.more) for (const [x, [, id]] of Object.entries(cells)) made[y]._extendedAttrs[x].urlId = numberOf(numbers, id);
  }

  /**
   * After the text of take() is written. A character that is made of several can be in two
   * pieces of output: the rest of it goes to the one that stands there already. A sequence ends
   * that, so it comes last. asText: they came as textOf().
   */
  function goOn({ terminal }, { joins, charsets: { charset, glevel, all }, isOther }, { asText = false } = {}) {
    if (!isKnown(terminal)) return;
    const { _inputHandler: input, _charsetService: sets, _bufferService: { buffers: { normal } } } = terminal._core;
    input._parser.precedingJoinState = joins;
    Object.assign(sets, { charset, glevel, _charsets: [...all] });
    if (!asText || isOther) return;
    // It was saved only to get it to its place. Where the program had saved it is another one here.
    const { savedX, savedY, ybase } = normal;
    Object.assign(normal, { x: Math.min(savedX, terminal.cols), y: Math.min(Math.max(savedY - ybase, 0), terminal.rows - 1), savedX: 0, savedY: 0 });
    setStyle(normal.savedCurAttrData, { fg: 0, bg: 0, ext: 0, link: 0 }, new Map());
  }

  function textOf(carried) {
    const { cols, rows, ybase, x, y, style, isOther } = carried;
    // The terminal got narrower while the line was printed: it goes on behind what is out of sight there.
    const [, stood = 0] = carried.ends?.stood.find(([row]) => row === ybase + y) || [];
    const lines = { length: carried.at.length, get: pack.reader(carried) };
    const links = new Map([...carried.links, ...carried.other.links].map(({ id, data }) => [id, data]));
    const extendedOf = ({ underlineStyle: kind, underlineColor: color, urlId }) => ({ kind, color, link: links.get(urlId) || null });
    const { fg, bg, ext, link } = isOther ? { fg: 0, bg: 0, ext: 0, link: 0 } : style; // there it is in the text of that screen
    const now = extendedOf({ underlineStyle: (ext >> 26) & 7, underlineColor: ext & 0x3ffffff, urlId: link });
    return (carried.origin ? ORIGIN : '') + terminalText.textOfRows({ cols, rows, _core: { _inputHandler: { _curAttrData: { fg, bg } } } },
      { length: lines.length, baseY: ybase, cursorX: x >= cols ? Math.max(x, stood) : x, cursorY: y }, lines, 0, lines.length - 1, { extendedAt: (line, at) => extendedOf(line._extendedAttrs[at] || {}), now }) + carried.otherText;
  }

  return { take, give, goOn, linkOf, linksOfCells, addLinks, textOf };
});
