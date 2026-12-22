// Go to symbol in an open file: a field over the text and under it the functions,
// classes, headings and so on (symbols-setup.js), or the headings of a preview. The
// file goes along with the choice. Enter stays there; Escape goes back to where the
// user was.
(function (root) {
  const MOST_ROWS = 1000;
  const PAGE_ROWS = 10;

  /**
   * The rows for what was typed, in the order of the file: [{ item, at }], and which of them
   * fits best. Every word has to be in the name; when no name has them, its letters in order do.
   */
  function filter(items, typed) {
    const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return { rows: items, best: -1 };
    const named = items.map((item) => ({ item, name: item.name.toLowerCase() }));
    let found = named.filter(({ name }) => words.every((word) => name.includes(word)));
    if (!found.length) {
      const letters = [...words.join('')];
      found = named.filter(({ name }) => {
        let at = -1;
        return letters.every((letter) => (at = name.indexOf(letter, at + 1)) >= 0);
      });
    }
    const begins = new RegExp(`(?:^|[^a-z0-9])${words[0].replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')}`, 'u');
    const points = ({ name }) => (name === words[0] ? 3 : name.startsWith(words[0]) ? 2 : begins.test(name) ? 1 : 0);
    let best = 0;
    found.forEach((one, i) => { if (points(one) > points(found[best])) best = i; });
    return { rows: found.map(({ item }) => item), best: found.length ? best : -1 };
  }

  /** What the picker needs of the text on screen: { items, note, current, show(item), keep(), back() }. */
  function sourceOf(panel) {
    if (panel.previewMode && !panel._isMarkdown(panel.filePath)) panel._setPreview(false);
    if (panel.previewMode) {
      const el = panel.previewEl;
      const place = el.scrollTop;
      const items = [...el.querySelectorAll('h1, h2, h3, h4, h5, h6')].map((heading) => ({
        name: heading.textContent.replace(/\s+/g, ' ').trim(), kind: 'heading', depth: Number(heading.tagName[1]) - 1, heading,
      })).filter(({ name }) => name);
      const top = el.getBoundingClientRect().top;
      return {
        items, current: items.findLastIndex(({ heading }) => heading.getBoundingClientRect().top <= top + 8),
        show: ({ heading }) => heading.scrollIntoView({ block: 'start' }),
        keep: () => el.focus({ preventScroll: true }),
        back: () => { el.scrollTop = place; },
      };
    }
    const view = panel.editorView;
    const { selection } = view.state;
    const place = view.scrollDOM.scrollTop;
    const { symbols, line } = root.cmSymbols(view);
    const at = selection.main.head;
    return {
      items: symbols, note: line ? `Only up to line ${line.toLocaleString('en-US')}: the file is long.` : '',
      current: symbols.findLastIndex(({ from }) => from <= at),
      show: ({ from }) => view.dispatch({ selection: { anchor: from }, effects: root.CMEditorView.scrollIntoView(from, { y: 'center' }) }),
      keep: () => view.focus(),
      back: () => {
        // Longer than the text when somebody wrote the file meanwhile.
        if (selection.main.to <= view.state.doc.length) view.dispatch({ selection });
        view.scrollDOM.scrollTop = place;
      },
    };
  }

  let opened = 0;

  function open(panel, { document = root.document, source = sourceOf(panel) } = {}) {
    const make = (tag, className, parent, text) => {
      const el = document.createElement(tag);
      el.className = className;
      if (text !== undefined) el.textContent = text;
      parent?.appendChild(el);
      return el;
    };
    const id = `symbol-list-${++opened}`;
    const before = document.activeElement;
    const el = make('div', 'symbol-picker');
    const input = make('input', 'symbol-input', el);
    input.type = 'text';
    input.value = '';
    input.spellcheck = false;
    input.autocomplete = 'off';
    input.placeholder = 'Go to symbol';
    for (const [name, value] of Object.entries({ role: 'combobox', 'aria-label': 'Go to symbol', 'aria-autocomplete': 'list', 'aria-expanded': 'true', 'aria-controls': id })) input.setAttribute(name, value);
    const list = make('div', 'symbol-list', el);
    list.id = id;
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', 'Symbols of the file');
    const status = make('div', 'symbol-status', el);
    status.setAttribute('role', 'status');
    let rows = [];
    let chosen = -1;
    let isOpen = true;
    let moved = false;

    function choose(at, { show = true } = {}) {
      rows[chosen]?.el.classList.remove('selected');
      rows[chosen]?.el.setAttribute('aria-selected', 'false');
      chosen = rows[at] ? at : -1;
      input.setAttribute('aria-activedescendant', chosen < 0 ? '' : rows[chosen].el.id);
      if (chosen < 0) return;
      const { el: row, item } = rows[chosen];
      row.classList.add('selected');
      row.setAttribute('aria-selected', 'true');
      row.scrollIntoView?.({ block: 'nearest' });
      if (show) { moved = true; source.show(item); }
    }

    function draw() {
      const typed = input.value.trim();
      const { rows: found, best } = filter(source.items, typed);
      list.replaceChildren();
      rows = found.slice(0, MOST_ROWS).map((item, i) => {
        const row = make('div', 'symbol-row', list);
        row.id = `${id}-${i}`;
        row.setAttribute('role', 'option');
        row.setAttribute('aria-selected', 'false');
        const name = make('span', 'symbol-name', row, item.name);
        // Without those around it the place to the right says nothing.
        if (!typed) name.style.paddingLeft = `${Math.min(item.depth, 6) * 12}px`;
        row.title = item.name;
        make('span', 'symbol-kind', row, item.kind);
        row.addEventListener('click', () => { choose(i); keep(); });
        return { el: row, item };
      });
      chosen = -1;
      const none = typed ? 'Nothing with that name.' : 'No functions, classes or headings found in this file.';
      status.textContent = [found.length ? '' : none, found.length > MOST_ROWS ? `The first ${MOST_ROWS.toLocaleString('en-US')} of ${found.length.toLocaleString('en-US')}: type to narrow it down.` : '', source.note].filter(Boolean).join(' ');
      // Where the user is already does not have to be shown.
      choose(typed ? best : Math.max(0, source.current), { show: !!typed });
    }

    /** Off the page. The text stays where it is. */
    function leave() {
      if (!isOpen) return;
      isOpen = false;
      el.remove();
    }
    function keep() {
      if (chosen >= 0 && !moved) source.show(rows[chosen].item);
      leave();
      source.keep();
    }
    function close() {
      if (!isOpen) return;
      if (moved) source.back();
      leave();
      if (before && before !== document.body && panel.container.contains(before) && before.isConnected !== false) before.focus({ preventScroll: true });
      else source.keep();
    }

    input.addEventListener('input', () => {
      // All of the words are gone: back to where it began.
      if (!input.value.trim() && moved) { moved = false; source.back(); }
      draw();
    });
    input.addEventListener('keydown', (e) => {
      if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      const step = { ArrowUp: -1, ArrowDown: 1, PageUp: -PAGE_ROWS, PageDown: PAGE_ROWS }[e.key];
      if (step) { if (rows.length) choose(Math.max(0, Math.min(rows.length - 1, chosen + step))); }
      else if (e.key === 'Enter') { if (!e.repeat && chosen >= 0) keep(); }
      else if (e.key === 'Escape') { if (!e.repeat) close(); }
      else return;
      e.preventDefault();
      e.stopPropagation();
    });
    // The keyboard went elsewhere: the user reads on where the text is now.
    input.addEventListener('blur', () => { if (document.hasFocus?.() !== false) leave(); });
    el.addEventListener('mousedown', (e) => { if (e.target !== input) e.preventDefault(); });

    const { toolbar } = panel;
    // First: the place of the toolbar is measured from the viewer only with it.
    panel.container.classList.add('has-symbol-picker');
    el.style.top = `${(toolbar.el.offsetTop || 0) + (toolbar.el.offsetHeight || 0)}px`;
    panel.container.appendChild(el);
    draw();
    input.focus();
    return { el, close, leave, get isOpen() { return isOpen; } };
  }

  const api = { open, filter };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SymbolPicker = api;
})(typeof window !== 'undefined' ? window : globalThis);
