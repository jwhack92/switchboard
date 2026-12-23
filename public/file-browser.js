// The folder list of the side panel, and the breadcrumb of a path inside the
// session's folders. file-panel.js owns the tabs and the history; this draws.
(function (root) {
  const HIDDEN = new Set(['.git', 'node_modules']);
  const SHOW_HIDDEN_KEY = 'fileBrowserShowHidden';
  const TYPE_WINDOW_MS = 1000;
  const PLACES_KEPT = 200;

  /** `{ rows, hidden }`: without the folders .git and node_modules unless wanted. */
  function visibleEntries(entries, showHidden) {
    const isHidden = entry => entry.type === 'directory' && HIDDEN.has(entry.name);
    return {
      rows: showHidden ? entries.slice() : entries.filter(entry => !isHidden(entry)),
      hidden: entries.filter(isHidden).length,
    };
  }

  /** What a key does in the list, or null when it is not one of the list's. */
  function keyAction(key, { rows, index, page = 10 }) {
    const to = { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: rows.length - 1,
      PageUp: index - page, PageDown: index + page }[key];
    if (to !== undefined) return { type: 'select', index: rows.length ? Math.max(0, Math.min(rows.length - 1, to)) : -1 };
    const row = rows[index];
    if (key === 'Enter') return { type: row ? 'open' : 'none' };
    if (key === 'ArrowRight') return { type: row?.type === 'directory' ? 'open' : 'none' };
    if (key === 'ArrowLeft' || key === 'Backspace') return { type: 'up' };
    if (key === 'F5') return { type: 'refresh' };
    if (key === 'Escape') return { type: 'leave' };
    return key.length === 1 ? { type: 'type' } : null;
  }

  /**
   * Jump to a name by typing it. `previous` is what the last call answered. The
   * same letter again walks on through the names that start with it.
   */
  function typeAhead(previous, char, now, names, index) {
    const running = previous && now - previous.at < TYPE_WINDOW_MS;
    const text = (running ? previous.text : '') + char.toLowerCase();
    const repeated = [...text].every(one => one === text[0]);
    const wanted = repeated ? text[0] : text;
    const from = Math.max(repeated ? index + 1 : index, 0);
    for (let step = 0; step < names.length; step++) {
      const at = (from + step) % names.length;
      if (names[at].toLowerCase().startsWith(wanted)) return { text, at: now, index: at };
    }
    return { text, at: now, index: -1 };
  }

  /** The row called `name`, else the one nearest to where it was. */
  function keepSelection(rows, name, index) {
    const at = rows.findIndex(row => row.name === name);
    if (at >= 0) return at;
    return rows.length ? Math.max(0, Math.min(index || 0, rows.length - 1)) : -1;
  }

  /**
   * `{ root, name, segments: [{ name, path }] }` from the deepest of `roots`
   * ([{ path }]) that holds `filePath`, or null when none does.
   */
  function breadcrumbFor(filePath, roots, platform) {
    const windows = platform === 'win32';
    const forward = value => (windows ? String(value).replace(/\\/g, '/') : String(value)).replace(/\/+$/, '');
    const fold = value => (windows ? value.toLowerCase() : value);
    const target = forward(filePath);
    let best = null;
    for (const folder of roots || []) {
      if (!folder?.path) continue;
      const base = forward(folder.path);
      const inside = fold(target) === fold(base) || fold(target).startsWith(fold(base) + '/');
      if (inside && (!best || base.length > best.base.length)) best = { folder, base };
    }
    if (!best) return null;
    const parts = target.slice(best.base.length + 1).split('/').filter(Boolean);
    if (parts.includes('..')) return null;
    return {
      root: best.folder,
      name: best.base.split('/').pop() || best.folder.path,
      segments: parts.map((name, i) => ({ name, path: parts.slice(0, i + 1).join('/') })),
    };
  }

  /**
   * Draw a breadcrumb in a viewer toolbar. Every folder calls `onFolder(path
   * inside the root)` and the root `onRoot(event)`; the last part of a file's
   * crumb is the file and is not clickable, nor is the folder a list shows.
   */
  function renderBreadcrumb({ el, pathEl }, crumb, { document = root.document, menu = false, onFolder, onRoot }) {
    const make = (tag, className, text) => {
      const element = document.createElement(tag);
      element.className = className;
      if (text) element.textContent = text;
      return element;
    };
    const crumbOf = (text, className, run) => {
      const element = make(run ? 'button' : 'span', `crumb ${className}`.trim(), text);
      if (run) {
        element.type = 'button';
        element.addEventListener('click', run);
      }
      return element;
    };
    const part = (...children) => {
      const span = make('span', 'crumb-part');
      for (const child of children) span.appendChild(child);
      return span;
    };
    const separator = () => make('span', 'crumb-sep', '/');

    const first = crumbOf(crumb.name, menu ? 'crumb-root has-menu' : 'crumb-root', onRoot);
    first.title = crumb.root.path;
    const more = crumbOf('...', 'crumb-more', () => onFolder(more.dataset.path || ''));
    const morePart = part(separator(), more);
    morePart.style.display = 'none';
    const last = crumb.segments.length - 1;
    const rest = crumb.segments.map((segment, i) => {
      const element = crumbOf(segment.name, i === last ? 'crumb-last' : '', i === last ? null : () => onFolder(segment.path));
      element.title = segment.path;
      element.dataset.path = segment.path;
      return part(separator(), element);
    });
    pathEl.replaceChildren(part(first), morePart, ...rest);
    // Each part has its own.
    pathEl.title = '';
    pathEl.classList.add('crumbs');
    el.classList.add('has-crumbs');
    fitCrumbs(pathEl);
  }

  /** Fold the middle of a breadcrumb into `...`, then the root, then drop the `...`, until it fits. */
  function fitCrumbs(pathEl) {
    if (!pathEl.classList.contains('crumbs')) return;
    const [first, more, ...segments] = pathEl.children;
    const [separator, button] = more.children;
    pathEl.classList.remove('crumbs-tight');
    for (const part of [first, ...segments]) part.style.display = '';
    const name = segments.at(-1);
    if (name) name.children[0].style.display = '';
    more.style.display = 'none';
    separator.style.display = '';
    button.dataset.path = '';
    const over = () => pathEl.scrollWidth > pathEl.clientWidth;
    for (const part of segments.slice(0, -1)) {
      if (!over()) return;
      part.style.display = 'none';
      more.style.display = '';
      button.dataset.path = part.children[1].dataset.path;
      button.title = button.dataset.path;
    }
    if (over() && name) {
      first.style.display = 'none';
      more.style.display = '';
      separator.style.display = 'none';
      button.title = button.dataset.path || first.children[0].title;
    }
    // Still too narrow: the last part alone, and the folder button beside Back.
    if (over()) {
      more.style.display = 'none';
      if (name) name.children[0].style.display = 'none';
      pathEl.classList.add('crumbs-tight');
    }
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes)) return '';
    if (bytes < 1024) return bytes + ' B';
    const units = ['KB', 'MB', 'GB'];
    let value = bytes / 1024;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
    return (value < 10 ? value.toFixed(1) : Math.round(value)) + ' ' + units[unit];
  }

  let lists = 0;

  /**
   * The list of one folder at a time, as a listbox with one tab stop.
   *
   * `list(root, path)` answers what main's listProjectDirectory does,
   * `isCurrent(tab)` whether that tab is still on screen, `openDir(root, path)`
   * and `openFile(root, path)` go on, `leave()` hands the keyboard back and
   * `openPath()` names the file to mark.
   */
  function createFileBrowser({ listEl, footEl, list, isCurrent, openDir, openFile, leave, openPath = () => null,
    platform, storage, document = root.document, now = Date.now }) {
    const id = `file-browser-${++lists}`;
    // Where each folder was left: { selected, index, scrollTop }.
    const places = new Map();
    let shown = null;      // { root, path } of what was asked for last
    let drawn = null;      // the key of the folder whose rows are on screen
    let tab = null;
    let answer = null;     // the last good listing
    let items = [];
    let elements = [];
    let selected = -1;
    let typed = null;
    let request = 0;

    listEl.tabIndex = 0;
    listEl.setAttribute('role', 'listbox');
    listEl.setAttribute('aria-label', 'Folder contents');

    const windows = platform === 'win32';
    const forward = value => (windows ? String(value).replace(/\\/g, '/') : String(value));
    const keyOf = (rootPath, path) => JSON.stringify([rootPath, forward(path)]);
    const fold = value => (windows ? forward(value).toLowerCase() : value);

    function remember(key, fields) {
      const place = { ...places.get(key), ...fields };
      places.delete(key);
      places.set(key, place);
      if (places.size > PLACES_KEPT) places.delete(places.keys().next().value);
    }

    function make(tag, className, text) {
      const element = document.createElement(tag);
      element.className = className;
      if (text !== undefined) element.textContent = text;
      return element;
    }

    function rowElement(item, index, open) {
      const row = make('div', `file-browser-row ${item.type}`);
      row.id = `${id}-row-${index}`;
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', 'false');
      if (item.type === 'up') row.classList.add('file-browser-up');
      if (item.type === 'file' && !item.viewable) row.classList.add('unviewable');
      if (item.type === 'file' && open && fold(`${shown.root.replace(/[\\/]+$/, '')}/${item.relativePath}`) === open) {
        row.classList.add('fb-open');
        row.setAttribute('aria-current', 'true');
      }
      const icon = make('span', 'file-browser-icon');
      // Picked by the name, which is never part of the markup.
      if (item.type !== 'toggle') {
        icon.innerHTML = root.ICONS?.fileIcon(item.name, item.type === 'up' ? 'directory' : item.type) || '';
      }
      row.appendChild(icon);
      row.appendChild(make('span', 'file-browser-name', item.label || item.name));
      if (item.type === 'file') row.appendChild(make('span', 'file-browser-size', formatBytes(item.size)));
      return row;
    }

    function select(index, { reveal = false } = {}) {
      elements[selected]?.classList.remove('fb-selected');
      elements[selected]?.setAttribute('aria-selected', 'false');
      selected = index;
      const row = elements[index];
      if (!row) return;
      row.classList.add('fb-selected');
      row.setAttribute('aria-selected', 'true');
      listEl.setAttribute('aria-activedescendant', row.id);
      remember(drawn, { selected: items[index].name, index });
      if (!reveal) return;
      const bottom = row.offsetTop + row.offsetHeight;
      if (row.offsetTop < listEl.scrollTop) listEl.scrollTop = row.offsetTop;
      else if (bottom > listEl.scrollTop + listEl.clientHeight) listEl.scrollTop = bottom - listEl.clientHeight;
    }

    function clear() {
      drawn = null;
      answer = null;
      items = [];
      elements = [];
      selected = -1;
      listEl.replaceChildren();
      footEl.replaceChildren();
      listEl.setAttribute('aria-activedescendant', '');
      listEl.scrollTop = 0;
    }

    function note(className, text) {
      const element = make('div', className, text);
      footEl.appendChild(element);
      return element;
    }

    function draw() {
      const showHidden = storage.getItem(SHOW_HIDDEN_KEY) === 'true';
      const { rows, hidden } = visibleEntries(answer.entries, showHidden);
      items = [
        ...(shown.path ? [{ name: '..', type: 'up' }] : []),
        ...rows,
        ...(hidden ? [{ name: '\0hidden', type: 'toggle',
          label: showHidden ? `${hidden} hidden shown, hide` : `${hidden} hidden, show` }] : []),
      ];
      const open = openPath() ? fold(openPath()) : null;
      elements = items.map((item, index) => rowElement(item, index, open));
      listEl.replaceChildren(...elements);
      footEl.replaceChildren();
      if (!answer.entries.length) note('file-browser-empty', 'This folder is empty.');
      // main caps a listing; the file wanted may not be on screen.
      if (answer.truncated) {
        const cut = note('file-browser-truncated', `Showing the first ${answer.entries.length} of ${answer.total} entries.`);
        cut.title = 'This folder is too large to list in full. Open it in your editor or file manager to see everything.';
      }
      const place = places.get(drawn) || {};
      listEl.scrollTop = place.scrollTop || 0;
      selected = -1;
      const start = place.selected === undefined
        ? (items[0]?.type === 'up' && items.length > 1 ? 1 : items.length ? 0 : -1)
        : keepSelection(items, place.selected, place.index);
      select(start, { reveal: !!place.reveal });
      if (place.reveal) remember(drawn, { reveal: false });
    }

    function fail(reason) {
      items = [];
      elements = [];
      selected = -1;
      listEl.replaceChildren();
      footEl.replaceChildren();
      note('file-browser-error', reason || 'This folder could not be read.');
      const retry = make('button', 'fp-toolbar-btn file-browser-retry', 'Try again');
      retry.type = 'button';
      retry.addEventListener('click', () => show(tab));
      footEl.appendChild(retry);
    }

    /** List the folder a tab names. Rows of the same folder stay until the answer is in. */
    async function show(target) {
      const mine = ++request;
      const wanted = { root: target.root, path: target.path };
      const key = keyOf(wanted.root, wanted.path);
      tab = target;
      shown = wanted;
      if (key !== drawn) {
        clear();
        typed = null;
      }
      let result;
      try { result = await list(wanted.root, wanted.path); }
      catch (err) { result = { ok: false, error: err.message }; }
      if (mine !== request || !isCurrent(target)) return;
      drawn = key;
      if (!result.ok) { answer = null; fail(result.error); return; }
      answer = result;
      draw();
    }

    function goUp() {
      if (!shown?.path) return;
      const parts = forward(shown.path).split('/');
      const child = parts.pop();
      const parent = parts.join('/');
      remember(keyOf(shown.root, parent), { selected: child, reveal: true });
      openDir(shown.root, parent);
    }

    function activate(index) {
      const item = items[index];
      if (!item) return;
      if (item.type === 'up') goUp();
      else if (item.type === 'toggle') {
        storage.setItem(SHOW_HIDDEN_KEY, String(storage.getItem(SHOW_HIDDEN_KEY) !== 'true'));
        draw();
      } else if (item.type === 'directory') openDir(shown.root, item.relativePath);
      // A socket or a fifo has nothing to open.
      else if (item.type === 'file') openFile(shown.root, item.relativePath);
    }

    listEl.addEventListener('click', event => {
      const index = elements.indexOf(event.target.closest?.('.file-browser-row'));
      if (index < 0) return;
      select(index);
      activate(index);
    });

    // Hidden rows fire nothing, and rows being replaced are not drawn yet.
    listEl.addEventListener('scroll', () => { if (drawn) remember(drawn, { scrollTop: listEl.scrollTop }); });

    listEl.addEventListener('keydown', event => {
      if (event.ctrlKey || event.metaKey || event.altKey || !shown) return;
      const page = Math.max(1, Math.floor(listEl.clientHeight / (elements[0]?.offsetHeight || 26)) - 1) || 10;
      const action = keyAction(event.key, { rows: items, index: selected, page });
      if (!action) return;
      event.preventDefault();
      event.stopPropagation();
      if (action.type === 'select') select(action.index, { reveal: true });
      else if (action.type === 'open') activate(selected);
      else if (action.type === 'up') goUp();
      else if (action.type === 'refresh') show(tab);
      else if (action.type === 'leave') leave();
      else if (action.type === 'type') {
        const names = items.map(item => (item.type === 'up' || item.type === 'toggle' ? '' : item.name));
        typed = typeAhead(typed, event.key, now(), names, selected);
        if (typed.index >= 0) select(typed.index, { reveal: true });
      }
    });

    return {
      show,
      refresh: () => (tab ? show(tab) : Promise.resolve()),
      focus: () => listEl.focus(),
    };
  }

  const api = { visibleEntries, formatBytes, keyAction, typeAhead, keepSelection, breadcrumbFor, renderBreadcrumb, fitCrumbs,
    createFileBrowser };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FileBrowser = api;
})(typeof window !== 'undefined' ? window : globalThis);
