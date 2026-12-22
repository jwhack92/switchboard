// preview-place.js: which line of a Markdown file is which block of its preview.
// With it the preview opens where the editor was and the editor where the preview
// was (viewer-panel.js), and the headings make an outline.
//
//   PreviewPlace.blocksOf(text)             [{ line, end, depth, title }], one for each
//                                           block of the preview; depth 0: no heading
//   PreviewPlace.outline(text)              the headings among them, with `index`
//   PreviewPlace.lineAt(previewEl, blocks)  the line at the top of the preview, with a
//                                           fraction inside a block, or null
//   PreviewPlace.showLine(previewEl, blocks, line)     false when it cannot be told
//   PreviewPlace.follow({ view, previewEl, text, inPreview })   asked before the switch from
//                                           one to the other; its answer is called after it
//   PreviewPlace.openOutline({ ... }, anchor)   the headings as a menu
//
// The blocks come from the parser that draws the preview, and from the same text:
// HTML in it is masked first (markdown-sanitize.js). When their number is not that
// of the elements, nothing is guessed: the caller does without.
//
// Uses, when it runs: marked, maskRawHtml, splitFrontMatter (front-matter.js),
// showContextMenu, placeMenu (projects-view.js).
(function (root) {
  let last = { text: null, blocks: [] }; // asked for more than once for each look

  const linesIn = (text) => text.split('\n').length - 1;

  /** The words of a heading, without the marks around them. */
  function plain(tokens) {
    return tokens.map((token) => (token.tokens ? plain(token.tokens) : token.type === 'br' ? ' ' : token.text ?? '')).join('');
  }

  const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };
  const titleOf = (token) => plain(token.tokens || []).replace(/\u0001/g, '<')
    .replace(/&(?:amp|lt|gt|quot|#39);/g, (one) => ENTITIES[one]).replace(/\s+/g, ' ').trim();

  function read(source, { marked, mask, split }) {
    const text = String(source ?? '').replace(/\r\n?/g, '\n');
    const front = split(text);
    const body = front ? front.body : text;
    const blocks = [];
    let line = 1 + linesIn(text) - linesIn(body);
    if (front) blocks.push({ line: 1, end: line, depth: 0, title: '' }); // its table
    let paragraph = null; // text without a block of its own is drawn as one paragraph
    for (const token of marked.lexer(mask(body), { gfm: true, breaks: false })) {
      const end = line + linesIn(token.raw);
      if (token.type === 'text' && paragraph) paragraph.end = end;
      else if (token.type !== 'space' && token.type !== 'def') {
        const block = { line, end: Math.max(end, line + 1), depth: token.type === 'heading' ? token.depth : 0, title: token.type === 'heading' ? titleOf(token) : '' };
        blocks.push(block);
        paragraph = token.type === 'text' ? block : null;
      } else paragraph = null;
      line = end;
    }
    return blocks;
  }

  function blocksOf(text) {
    if (last.text === text) return last.blocks;
    let blocks = [];
    // An old bundle has no lexer. A text it cannot read has no preview either.
    if (root.marked?.lexer) {
      try { blocks = read(text, { marked: root.marked, mask: root.maskRawHtml, split: root.splitFrontMatter }); } catch {}
    }
    last = { text, blocks };
    return blocks;
  }

  const outline = (text) => blocksOf(text).map((block, index) => ({ ...block, index })).filter((block) => block.depth);

  /** The elements of the blocks, or null when they are not the same ones. */
  function elementsOf(previewEl, blocks) {
    const elements = [...previewEl.children];
    return elements.length && elements.length === blocks.length ? elements : null;
  }

  function lineAt(previewEl, blocks) {
    const elements = elementsOf(previewEl, blocks);
    if (!elements) return null;
    if (previewEl.scrollTop < 2) return 1;
    const top = previewEl.getBoundingClientRect().top;
    // The first one that is not above the edge; there can be thousands.
    let low = 0;
    let high = elements.length - 1;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (elements[middle].getBoundingClientRect().bottom > top + 1) high = middle; else low = middle + 1;
    }
    const box = elements[low].getBoundingClientRect();
    const inside = box.height ? Math.max(0, Math.min(1, (top - box.top) / box.height)) : 0;
    return blocks[low].line + inside * (blocks[low].end - blocks[low].line);
  }

  function showLine(previewEl, blocks, line) {
    const elements = elementsOf(previewEl, blocks);
    if (!elements) return false;
    if (line <= 1) { previewEl.scrollTop = 0; return true; }
    let at = blocks.findLastIndex((block) => block.line <= line);
    // In the empty lines after a block: the next one.
    if (at < 0 || (line >= blocks[at].end && at + 1 < blocks.length)) at += 1;
    const { line: from, end } = blocks[at];
    const box = elements[at].getBoundingClientRect();
    const inside = Math.max(0, Math.min(1, (line - from) / (end - from))) * box.height;
    previewEl.scrollTop += box.top + inside - previewEl.getBoundingClientRect().top;
    return true;
  }

  /** The line at the top of the editor, with the fraction of it that is above. */
  function editorLine(view) {
    const { scrollTop } = view.scrollDOM;
    if (scrollTop < 2) return 1;
    // The heights of the lines begin below the padding of the text.
    const block = view.lineBlockAtHeight(scrollTop - view.documentPadding.top);
    const inside = block.height ? Math.max(0, Math.min(1, (scrollTop - view.documentPadding.top - block.top) / block.height)) : 0;
    return view.state.doc.lineAt(block.from).number + inside * 0.999;
  }

  function showInEditor(view, line) {
    const { doc } = view.state;
    if (line <= 1) { view.scrollDOM.scrollTop = 0; return; }
    const { from } = doc.line(Math.max(1, Math.min(doc.lines, Math.floor(line))));
    view.dispatch({ effects: root.CMEditorView.scrollIntoView(from, { y: 'start', yMargin: 0 }) });
  }

  const switched = new WeakMap(); // preview element → where both were after the last switch
  const near = (a, b) => Math.abs(a - b) < 2;

  function follow({ view, previewEl, text, inPreview }) {
    if (!view?.scrollDOM || !view.lineBlockAtHeight) return () => {};
    const blocks = blocksOf(text);
    const before = switched.get(previewEl);
    const known = before?.text === text ? before : null;
    if (inPreview) {
      const { scrollTop } = previewEl;
      const line = lineAt(previewEl, blocks);
      return () => {
        // Nobody moved it: back to the very place.
        if (known && near(known.preview, scrollTop)) view.scrollDOM.scrollTop = known.editor;
        else if (line !== null) showInEditor(view, line);
        switched.set(previewEl, { text, preview: scrollTop, editor: null });
      };
    }
    const { scrollTop } = view.scrollDOM;
    const line = editorLine(view);
    return () => {
      if (known && known.editor !== null && near(known.editor, scrollTop)) previewEl.scrollTop = known.preview;
      else showLine(previewEl, blocks, line);
      switched.set(previewEl, { text, preview: previewEl.scrollTop, editor: scrollTop });
    };
  }

  const STEP_PX = 14;
  const MOST = 1000; // rows of the menu; 20,000 held the page for two seconds

  /** The headings the menu has: all, or those around the current one, and how many are left out on each side. */
  function menuPart(headings, current) {
    const from = Math.max(0, Math.min(current - MOST / 2, headings.length - MOST));
    const shown = headings.slice(from, from + MOST);
    return { shown, before: from, after: headings.length - from - shown.length };
  }

  /** goTo(line): in the editor. */
  function openOutline({ view, previewEl, text, inPreview, goTo }, anchor) {
    const all = outline(text);
    if (!all.length) return root.showContextMenu([{ label: 'This file has no headings', disabled: true }], { anchor });
    const now = (inPreview ? lineAt(previewEl, blocksOf(text)) : editorLine(view)) ?? 1;
    const at = Math.max(0, all.findLastIndex((heading) => heading.line <= now + 0.5));
    const { shown: headings, before, after } = menuPart(all, at);
    const current = at - before;
    const more = (count, where) => (count ? [{ head: `${count.toLocaleString('en-US')} more ${where}` }] : []);
    const go = ({ line, index }) => {
      if (!inPreview) { goTo(line); return; }
      if (!showLine(previewEl, blocksOf(text), line)) previewEl.children[index]?.scrollIntoView({ block: 'nearest' });
      previewEl.focus({ preventScroll: true });
    };
    const top = Math.min(...headings.map((heading) => heading.depth));
    // Filled below: a heading goes in as text, never as markup.
    const menu = root.showContextMenu([{ head: 'Headings' }, ...more(before, 'above'), ...headings.map((heading) => ({ label: ' ', onClick: () => go(heading) })), ...more(after, 'below')], { anchor });
    menu.classList.add('outline-menu');
    const rows = [...menu.querySelectorAll('.ctx-item')];
    rows.forEach((row, i) => {
      const { title, depth } = headings[i];
      const label = row.querySelector('.ctx-label');
      label.textContent = title || '(no text)';
      label.style.paddingLeft = `${(depth - top) * STEP_PX}px`;
      row.title = title;
      if (i === current) row.setAttribute('aria-current', 'true');
    });
    root.placeMenu?.(menu, { anchor }); // again, now that it has its width
    rows[current].focus();
    return menu;
  }

  const api = { blocksOf, outline, lineAt, showLine, editorLine, showInEditor, follow, openOutline, menuPart, read };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PreviewPlace = api;
})(typeof window !== 'undefined' ? window : globalThis);
