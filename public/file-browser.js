// The folder list of the side panel, and the breadcrumb of a path.
// file-panel.js owns the tabs and the history; this draws.
(function (root) {
  const HIDDEN = new Set(['.git', 'node_modules']);
  const SHOW_HIDDEN_KEY = 'fileBrowserShowHidden';
  const SORT_KEY = 'fileBrowserSort';
  // The columns beside the name, and whether the newest and the largest come first when one clicks there.
  const COLUMNS = [['name', 'Name', false], ['changed', 'Changed', true], ['size', 'Size', true]];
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

  /** The row called `name`, else the one nearest to where it was. isSame: for a name that was typed. */
  function keepSelection(rows, name, index, isSame = () => false) {
    let at = rows.findIndex(row => row.name === name);
    if (at < 0) at = rows.findIndex(row => isSame(row.name, name));
    if (at >= 0) return at;
    return rows.length ? Math.max(0, Math.min(index || 0, rows.length - 1)) : -1;
  }

  // ── Whole paths ─────────────────────────────────────────────────────

  /** `{ top, parts }`: the drive, the share or "/", and the folders below it. Null when the path has no such start. */
  function splitPath(path, platform) {
    const windows = platform === 'win32';
    const text = windows ? String(path).replace(/\//g, '\\') : String(path);
    const [top] = text.match(windows ? /^(?:[a-z]:(?=\\|$)|\\\\[^\\]+\\[^\\]+)/i : /^\//) || [];
    if (!top) return null;
    // "C:" alone is the folder that some program is in on that drive.
    return { top: /^[a-z]:$/i.test(top) ? `${top.toUpperCase()}\\` : top, parts: text.slice(top.length).split(windows ? '\\' : '/').filter(Boolean) };
  }

  function joinPath(top, parts) {
    const separator = top.startsWith('/') ? '/' : '\\';
    return parts.length ? top.replace(/[\\/]+$/, '') + separator + parts.join(separator) : top;
  }

  /** The folder above, or null at the top of a drive or share. */
  function parentFolder(path, platform) {
    const { top, parts } = splitPath(path, platform) || {};
    return parts?.length ? joinPath(top, parts.slice(0, -1)) : null;
  }

  /** The breadcrumb of a whole path: each part with the folder it stands for, as one can open it. */
  function wholePath(path, platform) {
    const { top, parts } = splitPath(path, platform) || {};
    if (!top) return null;
    return {
      root: { path: top },
      name: top.replace(/(.)[\\/]+$/, '$1'),
      segments: parts.map((name, i) => ({ name, path: joinPath(top, parts.slice(0, i + 1)) })),
    };
  }

  /** What was typed or pasted as a path, seen from `folder`: with quotes, as Explorer copies one, or from there on. */
  function typedPath(text, folder, platform) {
    const plain = text.trim().replace(/^(["'])(.*)\1$/, '$2').trim();
    if (!plain) return null;
    const start = splitPath(plain, platform) || {};
    const from = splitPath(folder, platform);
    const windows = platform === 'win32';
    const top = start.top || from.top;
    const parts = start.top || (windows && /^[\\/]/.test(plain)) ? [] : [...from.parts];
    for (const part of start.parts || plain.split(windows ? /[\\/]/ : '/')) {
      if (part === '..') parts.pop();
      else if (part && part !== '.') parts.push(part);
    }
    return joinPath(top, parts);
  }

  // ── Order and columns ───────────────────────────────────────────────

  /** `{ by, down }` from what is stored. */
  function sortOf(stored) {
    const [by, way] = String(stored || '').split(':');
    return COLUMNS.some(([id]) => id === by) ? { by, down: way === 'down' } : { by: 'name', down: false };
  }

  /** The order after a click on the heading `by`. */
  const nextSort = (now, by) => ({ by, down: now.by === by ? !now.down : COLUMNS.find(([id]) => id === by)[2] });

  /** Folders first. `entries` come by name; those that are equal stay so, and folders have no size. */
  function sortEntries(entries, { by, down }) {
    const value = { changed: entry => entry.mtimeMs || 0, size: entry => entry.size || 0 }[by];
    const sorted = list => (value ? [...list].sort((a, b) => (value(a) - value(b)) * (down ? -1 : 1)) : down ? [...list].reverse() : list);
    const folders = entries.filter(entry => entry.type === 'directory');
    return [...(by === 'size' ? folders : sorted(folders)), ...sorted(entries.filter(entry => entry.type !== 'directory'))];
  }

  const formats = {};
  /** "10:42 AM" today, "Dec 24" this year, else "Dec 24, 2025". */
  function shortDate(ms, now) {
    if (!ms) return '';
    const [at, today] = [new Date(ms), new Date(now)];
    const [name, options] = at.toDateString() === today.toDateString() ? ['time', { hour: 'numeric', minute: '2-digit' }]
      : at.getFullYear() === today.getFullYear() ? ['day', { month: 'short', day: 'numeric' }]
        : ['year', { month: 'short', day: 'numeric', year: 'numeric' }];
    // Made once: a folder can have two thousand rows.
    return (formats[name] ||= new Intl.DateTimeFormat(undefined, options)).format(at);
  }

  const BESIDE_NAME = 50;                    // the icon and the edges of a row
  const NAME_ROOM = 230;                     // a longer name does not take the columns away from all others
  const ROOM = { changed: 90, size: 68 };    // as in style.css, with the gap

  /** Which columns fit beside the names, whose longest is `nameWidth` wide. The size goes first, then the date. */
  function columnsFor(width, nameWidth) {
    const left = width - BESIDE_NAME - Math.min(nameWidth, NAME_ROOM);
    return { changed: left >= ROOM.changed, size: left >= ROOM.changed + ROOM.size };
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
   * of its segment)` and the root `onRoot(event)`; the last part of a file's
   * crumb is the file and is not clickable, nor is the folder a list shows.
   * `onMore(event, segments)`: a click on `...`, with what is folded there, the
   * deepest first. Without it the deepest is opened.
   */
  function renderBreadcrumb({ el, pathEl }, crumb, { document = root.document, menu = false, onFolder, onRoot, onMore = null }) {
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
    // "/" alone is not read out.
    if (onRoot && crumb.name === '/') first.setAttribute('aria-label', 'The top folder');
    const isFolded = part => part.style.display === 'none';
    const more = crumbOf('...', 'crumb-more', event => {
      if (!onMore) return onFolder(more.dataset.path || '');
      const folded = crumb.segments.filter((_segment, i) => isFolded(rest[i])).reverse();
      return onMore(event, isFolded(firstPart) ? [...folded, { name: crumb.name, path: crumb.root.path }] : folded);
    });
    if (onMore) {
      more.setAttribute('aria-haspopup', 'menu');
      more.setAttribute('aria-label', 'The folders between');
    }
    const morePart = part(separator(), more);
    morePart.style.display = 'none';
    const last = crumb.segments.length - 1;
    const rest = crumb.segments.map((segment, i) => {
      const element = crumbOf(segment.name, i === last ? 'crumb-last' : '', i === last ? null : () => onFolder(segment.path));
      element.title = segment.path;
      element.dataset.path = segment.path;
      return part(separator(), element);
    });
    const firstPart = part(first);
    pathEl.replaceChildren(firstPart, morePart, ...rest);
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
   * and `openFile(root, path)` go on, `openAbove(folder)` too, for one above the
   * root, `leave()` hands the keyboard back and `openPath()` names the file to mark.
   * `openOutside(filePath)`: a file with no preview; answers why not, or null.
   * `showInFolder(filePath)` and `menu(entry, position)`; the entry is null beside the rows.
   * `isBusy()`: the rows stay as they are, a name is being typed among them.
   */
  function createFileBrowser({ listEl, footEl, headEl, list, isCurrent, openDir, openAbove, openFile, openOutside, showInFolder, menu, leave,
    openPath = () => null, isBusy = () => false, platform, storage, document = root.document, now = Date.now }) {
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
    let look = null;       // what the rows on screen were drawn from
    let nameWidth = 0;     // of the longest name
    let why = null;        // the line that says why a file was not opened

    listEl.tabIndex = 0;
    listEl.setAttribute('role', 'listbox');
    listEl.setAttribute('aria-label', 'Folder contents');

    const windows = platform === 'win32';
    const forward = value => (windows ? String(value).replace(/\\/g, '/') : String(value));
    const fold = value => (windows ? forward(value).toLowerCase() : value);
    const spelled = value => (windows ? value.replace(/\//g, '\\') : value);
    const absolute = (rootPath, path) => (path ? spelled(`${rootPath.replace(/[\\/]+$/, '')}/${path}`) : rootPath);
    // One folder can be listed from several roots.
    const keyOf = (rootPath, path) => fold(absolute(rootPath, path)).replace(/(.)\/+$/, '$1');
    const above = () => (shown ? parentFolder(absolute(shown.root, shown.path), platform) : null);
    const sort = () => sortOf(storage.getItem(SORT_KEY));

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
      if (item.type === 'up') { row.classList.add('file-browser-up'); row.setAttribute('aria-label', 'Up one folder'); }
      if (item.type === 'file' && open && fold(absolute(shown.root, item.relativePath)) === open) {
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
      if (item.type === 'up' || item.type === 'toggle') return row;
      row.appendChild(make('span', 'file-browser-changed', shortDate(item.mtimeMs, now())));
      row.appendChild(make('span', 'file-browser-size', item.isLink ? 'link' : item.type === 'file' ? formatBytes(item.size) : ''));
      return row;
    }

    // ── The headings ──

    const headings = COLUMNS.map(([by, label]) => {
      const button = make('button', `file-browser-heading file-browser-${by}`);
      button.type = 'button';
      const arrow = make('span', 'file-browser-arrow');
      arrow.setAttribute('aria-hidden', 'true');
      button.appendChild(make('span', '', label));
      button.appendChild(arrow);
      button.addEventListener('click', () => sortBy(by));
      headEl.appendChild(button);
      return { by, label, button, arrow };
    });

    function sortBy(by) {
      const { by: to, down } = nextSort(sort(), by);
      storage.setItem(SORT_KEY, `${to}:${down ? 'down' : 'up'}`);
      if (answer && !isBusy()) draw();
    }

    function drawHeadings() {
      const { by: now, down } = sort();
      for (const { by, label, button, arrow } of headings) {
        arrow.textContent = by !== now ? '' : down ? '\u2193' : '\u2191';
        const order = by === 'name' ? (down ? 'Z to A' : 'A to Z') : by === 'size' ? (down ? 'largest first' : 'smallest first') : down ? 'newest first' : 'oldest first';
        button.setAttribute('aria-label', by === now ? `${label}, ${order}` : `${label}, sort by it`);
      }
      headEl.style.display = answer?.entries.length ? '' : 'none';
    }

    /** How wide the names want to be: the longest ones are written once out of sight. */
    function measureNames() {
      const names = items.filter(item => item.type !== 'toggle').map(item => item.name).sort((a, b) => b.length - a.length).slice(0, 5);
      const probe = make('span', 'file-browser-probe');
      for (const name of names) probe.appendChild(make('span', '', name));
      listEl.appendChild(probe);
      nameWidth = Math.ceil(probe.offsetWidth || 7 * (names[0]?.length || 0));
      probe.remove();
    }

    /** Which columns there is room for beside the names, at this width of the panel. */
    function fitColumns() {
      const fits = columnsFor(listEl.clientWidth || Infinity, nameWidth);
      for (const el of [headEl, listEl]) {
        el.classList.toggle('no-changed', !fits.changed);
        el.classList.toggle('no-size', !fits.size);
        el.style.setProperty?.('--name-width', `${nameWidth}px`);
      }
    }
    if (root.ResizeObserver) new root.ResizeObserver(fitColumns).observe(listEl);

    // ── A file that is not opened here ──

    function sayWhy(index, text) {
      why?.remove();
      why = make('div', 'file-browser-why', '');
      why.setAttribute('role', 'status');
      why.appendChild(make('span', '', text));
      const button = make('button', 'fp-toolbar-btn', 'Show in folder');
      button.type = 'button';
      const { relativePath } = items[index];
      button.addEventListener('click', () => showInFolder(absolute(shown.root, relativePath)));
      why.appendChild(button);
      listEl.insertBefore(why, elements[index + 1] || null);
      why.scrollIntoView?.({ block: 'nearest' });
    }

    /** What an answer of main that comes late is for: the row, when it is still there. */
    const rowOf = item => (drawn === keyOf(shown.root, shown.path) ? items.indexOf(item) : -1);

    async function openElsewhere(item) {
      const problem = await openOutside(absolute(shown.root, item.relativePath));
      if (problem && rowOf(item) >= 0) sayWhy(rowOf(item), problem);
    }

    /** A link inside the folder is opened as what it leads to. Main refuses one that leads out of it. */
    async function openLink(item) {
      const from = shown;
      let result;
      try { result = await list(from.root, item.relativePath); } catch (err) { result = { ok: false, error: err.message }; }
      if (rowOf(item) < 0) return;
      if (result.ok) openDir(from.root, item.relativePath);
      else if (result.code === 'NOT_A_FOLDER') openFile(from.root, item.relativePath);
      else sayWhy(rowOf(item), result.code === 'ENOENT' ? 'This link leads to nothing.' : result.error);
    }

    function select(index, { reveal = false } = {}) {
      if (index !== selected) { why?.remove(); why = null; }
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
      look = why = null;
      listEl.replaceChildren();
      footEl.replaceChildren();
      drawHeadings();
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
        ...(above() ? [{ name: '..', type: 'up' }] : []),
        ...sortEntries(rows, sort()),
        ...(hidden ? [{ name: '\0hidden', type: 'toggle',
          label: showHidden ? `${hidden} hidden shown, hide` : `${hidden} hidden, show` }] : []),
      ];
      const open = openPath() ? fold(openPath()) : null;
      elements = items.map((item, index) => rowElement(item, index, open));
      why = null;
      listEl.replaceChildren(...elements);
      measureNames();
      drawHeadings();
      fitColumns();
      footEl.replaceChildren();
      if (!answer.entries.length) note('file-browser-empty', 'This folder is empty.');
      // main caps a listing; the file wanted may not be on screen.
      if (answer.truncated) {
        const cut = note('file-browser-truncated', `Showing the first ${answer.entries.length} of ${answer.total} entries by name.`);
        cut.title = 'This folder is too large to list in full. Open it in your editor or file manager to see everything.';
      }
      const place = places.get(drawn) || {};
      listEl.scrollTop = place.scrollTop || 0;
      selected = -1;
      const start = place.selected === undefined
        ? (items[0]?.type === 'up' && items.length > 1 ? 1 : items.length ? 0 : -1)
        : keepSelection(items, place.selected, place.index, (a, b) => fold(a) === fold(b));
      select(start, { reveal: !!place.reveal });
      if (place.reveal) remember(drawn, { reveal: false });
      look = lookOf();
    }

    const lookOf = () => JSON.stringify([answer.entries, answer.total, openPath(), sort(), storage.getItem(SHOW_HIDDEN_KEY)]);

    /** Nothing changed since the rows were drawn: they stay, with the line that says why. */
    function isDrawn(key) {
      if (key !== drawn || look !== lookOf() || places.get(key)?.reveal) return false;
      const { scrollTop = 0 } = places.get(key) || {};
      // A list that was hidden has forgotten its place.
      if (listEl.scrollTop !== scrollTop) listEl.scrollTop = scrollTop;
      return true;
    }

    const PLAIN = [[/^ENOENT\b/, 'This folder is not there any more.'], [/^(?:EACCES|EPERM)\b/, 'You are not allowed to read this folder.']];

    function fail(reason) {
      items = [];
      elements = [];
      selected = -1;
      look = why = null;
      listEl.replaceChildren();
      footEl.replaceChildren();
      drawHeadings();
      note('file-browser-error', PLAIN.find(([start]) => start.test(reason))?.[1] || reason || 'This folder could not be read.');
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
      if (mine !== request || !isCurrent(target) || (key === drawn && isBusy())) return;
      if (!result.ok) { drawn = key; answer = null; fail(result.error); return; }
      answer = result;
      if (isDrawn(key)) return;
      drawn = key;
      draw();
    }

    /** To the folder above, with the one that is left marked in it. */
    function goUp() {
      const parent = above();
      if (!parent) return;
      const here = absolute(shown.root, shown.path);
      remember(keyOf(parent, ''), { selected: wholePath(here, platform).segments.at(-1).name, reveal: true });
      if (shown.path) openDir(shown.root, forward(shown.path).split('/').slice(0, -1).join('/'));
      else openAbove(parent);
    }

    function activate(index) {
      const item = items[index];
      if (!item) return;
      if (item.type === 'up') goUp();
      else if (item.type === 'toggle') {
        storage.setItem(SHOW_HIDDEN_KEY, String(storage.getItem(SHOW_HIDDEN_KEY) !== 'true'));
        draw();
      } else if (item.type === 'directory') openDir(shown.root, item.relativePath);
      else if (item.isLink) openLink(item);
      else if (item.type !== 'file') sayWhy(index, 'This is not a file that can be opened.'); // a socket or a fifo
      else if (item.viewable || item.isLong) openFile(shown.root, item.relativePath);
      else openElsewhere(item);
    }

    const rowAt = event => elements.indexOf(event.target.closest?.('.file-browser-row'));

    listEl.addEventListener('click', event => {
      const index = rowAt(event);
      // One click opens. The second of a double click would open what is under the pointer by then.
      if (index < 0 || event.detail > 1) return;
      select(index);
      activate(index);
    });

    /** The entry of a row, or null for `..`, the row of what is hidden, and no row. */
    const entryAt = index => (['up', 'toggle'].includes(items[index]?.type) ? null : items[index] || null);

    listEl.addEventListener('contextmenu', event => {
      if (!answer || event.target.closest?.('.fh-field')) return; // the field has the menu of a text
      event.preventDefault();
      const index = rowAt(event);
      if (index >= 0) select(index);
      menu(entryAt(index), { x: event.clientX, y: event.clientY });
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
      focus: () => listEl.focus({ preventScroll: true }),
      goUp,
      canGoUp: () => !!above(),
      sort,
      sortBy,
      /** The entry the keyboard is on, or null. */
      chosen: () => entryAt(selected),
      /** The menu of that entry, at its row. */
      openMenu: () => menu(entryAt(selected), { anchor: elements[selected] || listEl }),
      open: entry => { if (rowOf(entry) >= 0) activate(rowOf(entry)); },
      rowElement: entry => elements[items.indexOf(entry)] || null,
      /** The first row that is no `..`: something new is named before it. */
      firstRow: () => elements[items[0]?.type === 'up' ? 1 : 0] || null,
      names: () => (answer?.entries || []).map(entry => entry.name),
      /** Chosen when the folder is read next. */
      mark: name => { if (drawn) remember(drawn, { selected: name, reveal: true }); },
    };
  }

  const api = { visibleEntries, formatBytes, keyAction, typeAhead, keepSelection, breadcrumbFor, renderBreadcrumb, fitCrumbs,
    parentFolder, wholePath, typedPath, sortOf, nextSort, sortEntries, shortDate, columnsFor, COLUMNS, createFileBrowser };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FileBrowser = api;
})(typeof window !== 'undefined' ? window : globalThis);
