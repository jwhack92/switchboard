// Files named in the plain text of a rendered document or message, outside of
// links and of code that is nothing but a name: which places of the text, and
// the element that is laid around one. file-refs.js asks main about them and
// opens them. Text stays text: a node is split, never written as markup.
(function (root) {
  const node = typeof module !== 'undefined' && module.exports;
  const links = node ? require('./terminal-links.js') : root.TerminalFileLinks;

  const MAX_CHARS = 200000;  // of one message: the rest of a very long output has no links
  const MAX_PLACES = 1200;
  const NEXT_CHARS = 4000;   // of what stands before and after
  const AT_ONCE = 4000;      // of one line: some have no end, in the output of a tool
  const MAY_NAME = /\.[a-z]|[\\/]|\[\[|README|LICENSE|Makefile|Dockerfile|CHANGELOG/i;
  const INLINE = new Set(['A', 'B', 'CODE', 'DEL', 'EM', 'I', 'INS', 'KBD', 'MARK', 'S', 'SMALL', 'SPAN', 'STRONG', 'SUB', 'SUP', 'U']);
  const CLOSED = 'a, button, input, textarea, select, svg, .file-ref, [data-file-ref], .md-diagram, .code-block-head';

  /** Whether it is worth a look: cheap, for every part of a long document. */
  const mayName = element => MAY_NAME.test(element.textContent || '');

  // The texts under `element`, each up to where a new block or, in a code block,
  // a new line begins: [{ text, parts: [{ node, at, from, length }] }]. `at` is the
  // place in the text, `from` the one in the node.
  function textsIn(element) {
    const texts = [];
    let current = null;
    let chars = 0;
    const end = () => { if (current?.parts.length) texts.push(current); current = null; };
    const put = (text, part) => {
      current ||= { text: '', parts: [] };
      if (part) current.parts.push({ ...part, at: current.text.length, length: text.length });
      current.text += text;
    };
    const walk = (parent, inPre) => {
      for (const child of parent.childNodes) {
        if (chars > MAX_CHARS) return;
        if (child.nodeType === 3) {
          chars += child.data.length;
          if (!inPre) { put(child.data.replace(/\s/g, ' '), { node: child, from: 0 }); continue; }
          let from = 0;
          for (const line of child.data.split('\n')) {
            if (from) end();
            if (line) put(line, { node: child, from });
            from += line.length + 1;
          }
        } else if (child.nodeType === 1) {
          if (child.tagName === 'BR') { end(); continue; }
          const inline = INLINE.has(child.tagName);
          if (!inline) end();
          // What has a link of its own still parts the words beside it.
          if (child.matches(CLOSED)) { put(' '); continue; }
          // Quoted, as it was written: a name in it may have spaces.
          const quoted = child.tagName === 'CODE' && !inPre;
          if (quoted) put('`');
          walk(child, inPre || child.tagName === 'PRE');
          if (quoted) put('`');
          if (!inline) end();
        }
      }
    };
    walk(element, !!element.closest('pre'));
    end();
    return texts;
  }

  /**
   * Every reading of every name under `element`: `[{ text, parts, places:
   * [{ reference, start, end }] }]`, the fullest first in each text.
   */
  function findPlaces(element) {
    let left = MAX_PLACES;
    const found = [];
    for (const one of textsIn(element)) {
      if (left <= 0) break;
      if (!MAY_NAME.test(one.text)) continue;
      for (let from = 0; from < one.text.length && left > 0;) {
        // Up to a space, so that no name is cut.
        const space = one.text.length - from > AT_ONCE ? one.text.lastIndexOf(' ', from + AT_ONCE) : one.text.length;
        const to = space > from ? space : from + AT_ONCE;
        const offset = from;
        const places = links.findReadings(one.text.slice(from, to)).slice(0, left)
          .map(({ reference, start, end }) => ({ reference, start: start + offset, end: end + offset }));
        left -= places.length;
        if (places.length) found.push({ ...one, places });
        from = to;
      }
    }
    return found;
  }

  /**
   * What names without a folder can lie in, as `{ near, around }` for main: `near`
   * are the places that the same text names, `around` those of the rest of the
   * element and of the ones before and after it. `{}` for a text that needs none.
   */
  function placesBeside(element, found) {
    const isBare = ({ reference }) => !/^(?:[a-z]:|~)?[\\/]/i.test(reference);
    if (!found.some(one => one.places.some(isBare))) return found.map(() => ({}));
    const isFull = place => /^(?:[a-z]:|~)?[\\/]/i.test(place);
    const nextTo = [element.previousElementSibling, element.nextElementSibling]
      .filter(one => one && (one.textContent || '').length <= NEXT_CHARS && /[\\/]/.test(one.textContent)).flatMap(findPlaces);
    const around = links.placesNamed([...found, ...nextTo].flatMap(one => one.places)).filter(isFull);
    return found.map(one => {
      if (!one.places.some(isBare)) return {};
      const near = links.placesNamed(one.places);
      return { ...(near.length ? { near } : {}), ...(around.length ? { around } : {}) };
    });
  }

  // A selection has its ends in the node that is split; they stay on their letters.
  function keepSelection(text, change) {
    const selection = root.getSelection?.();
    const ends = selection?.rangeCount ? ['anchor', 'focus'].map(end => [selection[`${end}Node`], selection[`${end}Offset`]]) : [];
    const pieces = change();
    if (!ends.some(([where]) => where === text)) return pieces;
    const moved = ends.map(([where, offset]) => {
      if (where !== text) return [where, offset];
      let rest = offset;
      const piece = pieces.find(item => rest <= item.data.length || ((rest -= item.data.length), false)) || pieces.at(-1);
      return [piece, Math.min(rest, piece.data.length)];
    });
    selection.setBaseAndExtent(...moved[0], ...moved[1]);
    return pieces;
  }

  /**
   * The element for a place that `findPlaces` gave, or null when the text is
   * another one by now. A name that is all of a `code` gets that; else a span is
   * laid around it. A name over several nodes, half of it bold, has its link on
   * the first part. Go from the last place to the first: a split moves what follows.
   */
  function elementFor({ parts }, { start, end }) {
    const part = parts.find(item => item.at <= start && start < item.at + item.length);
    if (!part?.node.isConnected) return null;
    const text = part.node;
    const from = part.from + start - part.at;
    const to = Math.min(part.from + end - part.at, part.from + part.length);
    if (to > text.data.length) return null;
    const parent = text.parentElement;
    if (parent.tagName === 'CODE' && from === 0 && to === text.data.length && parent.childNodes.length === 1 && !parent.closest('pre')) return parent;
    let span;
    const pieces = keepSelection(text, () => {
      const middle = from ? text.splitText(from) : text;
      const after = to - from < middle.data.length ? middle.splitText(to - from) : null;
      span = text.ownerDocument.createElement('span');
      middle.replaceWith(span);
      span.appendChild(middle);
      return [...(from ? [text] : []), middle, ...(after ? [after] : [])];
    });
    // A search over the text holds its nodes (history-find.js, find-in-view.js).
    span.dispatchEvent(new root.CustomEvent('text-linked', { bubbles: true, detail: { node: text, nodes: pieces } }));
    return span;
  }

  const api = { mayName, textsIn, findPlaces, placesBeside, elementFor };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TextRefs = api;
})(typeof window !== 'undefined' ? window : globalThis);
