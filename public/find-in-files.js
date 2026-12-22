// Find in the files of a folder: one field, and under it the files whose names
// have the letters and the lines that have the words. The Files panel next to a
// terminal (file-panel.js) and the Files tab of a project (projects-view.js)
// each show one. The search runs in a thread (find-in-files.js in the root).
//
// Names and lines come from files, so every text goes in through textContent.
(function (root) {
  const TYPING_MS = 150;     // words are searched for once they were quiet for this long
  const NAMES_AT_FIRST = 6;
  const PAGE_ROWS = 10;

  const searches = new Map(); // number of a search -> what hears its answers
  let lastSearch = 0;
  let listening = false;
  let views = 0;

  function listen(api) {
    if (listening) return;
    listening = true;
    api.onFindInFiles((message) => searches.get(message.id)?.(message));
  }

  const count = (number, one, many) => `${number.toLocaleString('en-US')} ${number === 1 ? one : many}`;

  /** What is said when a search has ended. */
  function summary({ error, limits = [], large = 0 }, { names, lines, files }) {
    if (error) return error;
    const found = [names ? count(names, 'file by name', 'files by name') : '',
      lines ? `${count(lines, 'line', 'lines')} in ${count(files, 'file', 'files')}` : ''].filter(Boolean).join(', ');
    return [
      found ? `${found}.` : 'Nothing found.',
      limits.includes('time') ? 'Stopped after 20 seconds, there may be more.' : '',
      limits.includes('lines') ? 'There are more lines: type more to narrow it down.' : '',
      limits.includes('files') ? 'The folder has too many files to look at all of them.' : '',
      large ? `${count(large, 'file', 'files')} over 2 MB left out.` : '',
    ].filter(Boolean).join(' ');
  }

  /** `text` in `el`, with the parts [from, to] of it marked. */
  function markedText(document, el, text, marks) {
    let at = 0;
    const plain = (to) => { if (to > at) el.appendChild(document.createTextNode(text.slice(at, to))); };
    for (const [from, to] of marks) {
      plain(from);
      const mark = document.createElement('mark');
      mark.textContent = text.slice(from, to);
      el.appendChild(mark);
      at = to;
    }
    plain(text.length);
  }

  /**
   * open(path, place)  shows a file below the folder; place: { line, column, length } or null
   * leave()            Escape in an empty field: the keyboard goes on from here
   * onClear()          the words were put away, not just deleted to type others
   */
  function create({ api = root.api, document = root.document, open, leave, onClear = () => {},
    setTimer = (run, ms) => setTimeout(run, ms), clearTimer = (timer) => clearTimeout(timer) }) {
    listen(api);
    const id = `find-in-files-${++views}`;
    let folder = '';
    let regex = false;
    let typing = null;
    let search = 0;       // the one that runs, or 0
    let wanted = false;   // hidden before it had ended
    let visible = true;
    let stale = false;    // what is listed belongs to older words
    let allNames = false;
    let names = { list: [], total: 0 };
    let groups = [];      // of lines: { path, el, body, count }
    let rows = [];        // what the arrows go through: { el, path, place } or { el, more }
    let nameRows = 0;     // so many of them are names
    let lines = 0;
    let selected = null;
    let hadFocus = false;
    let scrolled = 0;

    const make = (tag, className, parent, text) => {
      const el = document.createElement(tag);
      el.className = className;
      if (text !== undefined) el.textContent = text;
      parent?.appendChild(el);
      return el;
    };
    const button = (className, parent, label, text) => {
      const el = make('button', className, parent, text);
      el.type = 'button';
      el.title = label;
      el.setAttribute('aria-label', label);
      return el;
    };

    const el = make('div', 'ff');
    el.setAttribute('role', 'search');
    const bar = make('div', 'ff-bar', el);
    const input = make('input', 'ff-input', bar);
    input.type = 'text';
    input.value = '';
    input.spellcheck = false;
    input.autocomplete = 'off';
    input.maxLength = 1000;
    input.placeholder = 'Find files, or words in them';
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-label', 'Find files, or words in them');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-expanded', 'false');
    input.setAttribute('aria-controls', id);
    const regexBtn = button('ff-btn ff-regex', bar, 'Regular expression', '.*');
    regexBtn.setAttribute('aria-pressed', 'false');
    const clearBtn = button('ff-btn ff-clear', bar, 'Clear the search');
    clearBtn.innerHTML = root.ICONS?.close(13) || '';
    const status = make('div', 'ff-status', el);
    status.setAttribute('role', 'status');
    const listEl = make('div', 'ff-list', el);
    listEl.id = id;
    listEl.setAttribute('role', 'listbox');
    listEl.setAttribute('aria-label', 'Found');
    const namesEl = make('div', 'ff-group', listEl);
    const linesEl = make('div', 'ff-lines', listEl);

    const words = () => input.value;
    const active = () => !!words().trim();

    // ── The list ──────────────────────────────────────────────────────────

    function select(row, { reveal = true } = {}) {
      selected?.el.classList.remove('selected');
      selected?.el.setAttribute('aria-selected', 'false');
      selected = row || null;
      input.setAttribute('aria-activedescendant', row ? row.el.id : '');
      if (!row) return;
      row.el.classList.add('selected');
      row.el.setAttribute('aria-selected', 'true');
      if (reveal) row.el.scrollIntoView?.({ block: 'nearest' });
    }

    let lastRow = 0;
    function rowOf(className, parent, fields) {
      const row = { el: make('div', `ff-row ${className}`, parent), ...fields };
      row.el.id = `${id}-${++lastRow}`;
      row.el.setAttribute('role', 'option');
      row.el.setAttribute('aria-selected', 'false');
      row.el.addEventListener('click', () => { input.focus({ preventScroll: true }); select(row, { reveal: false }); run(row); });
      return row;
    }

    function pathInto(row, path, marks) {
      const at = path.lastIndexOf('/') + 1;
      const icon = make('span', 'ff-icon', row);
      // Picked by the name, which is never part of the markup.
      icon.innerHTML = root.ICONS?.fileIcon(path.slice(at), 'file') || '';
      const within = (from, to) => marks.filter(([a, b]) => b > from && a < to).map(([a, b]) => [Math.max(a, from) - from, Math.min(b, to) - from]);
      markedText(document, make('span', 'ff-name', row), path.slice(at), within(at, path.length));
      if (at) markedText(document, make('bdi', 'ff-folder', row), path.slice(0, at - 1), within(0, at - 1));
      row.title = path;
    }

    function drawNames() {
      const chosen = rows.indexOf(selected) < nameRows ? selected : null;
      namesEl.replaceChildren();
      const shown = allNames ? names.list : names.list.slice(0, NAMES_AT_FIRST);
      const made = shown.map(({ path, marks }) => {
        const row = rowOf('ff-file', namesEl, { path, place: null });
        pathInto(row.el, path, marks);
        return row;
      });
      const left = names.total - shown.length;
      if (left > 0) {
        const more = rowOf('ff-more', namesEl, { more: !allNames });
        more.el.textContent = allNames ? `${count(left, 'more file', 'more files')}: type more to narrow it down` : `${count(left, 'more file', 'more files')}, show`;
        if (!allNames) made.push(more);
        else more.el.setAttribute('aria-disabled', 'true');
      }
      rows = [...made, ...rows.slice(nameRows)];
      nameRows = made.length;
      if (chosen) select(made.find((row) => row.path && row.path === chosen.path) || made[0], { reveal: false });
    }

    function groupOf(path) {
      let group = groups.at(-1);
      if (group?.path === path) return group;
      const box = make('div', 'ff-group', linesEl);
      box.setAttribute('role', 'group');
      box.setAttribute('aria-label', path);
      const head = make('div', 'ff-head', box);
      head.setAttribute('role', 'presentation');
      pathInto(head, path, []);
      group = { path, el: box, number: make('span', 'ff-count', head), count: 0 };
      groups.push(group);
      return group;
    }

    function addLines({ path, lines: more, cut }) {
      const group = groupOf(path);
      for (const { line, column, length, text, marks } of more) {
        const row = rowOf('ff-line', group.el, { path, place: { line, column, length } });
        make('span', 'ff-number', row.el, String(line));
        markedText(document, make('span', 'ff-text', row.el), text, marks);
        rows.push(row);
        group.count += 1;
        lines += 1;
      }
      group.number.textContent = String(group.count) + (cut ? '+' : '');
      if (cut) make('div', 'ff-cut', group.el, `Only the first ${group.count} lines of this file are listed.`);
    }

    function empty() {
      select(null);
      namesEl.replaceChildren();
      linesEl.replaceChildren();
      names = { list: [], total: 0 };
      groups = [];
      rows = [];
      nameRows = lines = 0;
      allNames = stale = false;
      listEl.scrollTop = scrolled = 0;
    }

    // ── The search ────────────────────────────────────────────────────────

    function halt() {
      clearTimer(typing);
      typing = null;
      if (!search) return;
      searches.delete(search);
      api.stopFindInFiles(search);
      search = 0;
    }

    function hear(message) {
      // What was there stays until there is something new to show.
      if (stale) empty();
      if (message.type === 'names') {
        names = { list: message.names, total: message.total };
        drawNames();
      } else if (message.type === 'lines') {
        message.files.forEach(addLines);
      } else if (message.type === 'done') {
        searches.delete(search);
        search = 0;
        status.classList.toggle('ff-failed', !!message.error);
        status.textContent = summary(message, { names: names.total, lines, files: groups.length });
      }
    }

    function start({ fresh = false } = {}) {
      halt();
      wanted = false;
      if (!active() || !folder) return;
      if (!visible || document.hidden) { wanted = true; return; }
      search = ++lastSearch;
      searches.set(search, hear);
      stale = true;
      status.classList.remove('ff-failed');
      status.textContent = 'Searching...';
      api.findInFiles({ id: search, root: folder, words: words(), regex, fresh });
    }

    /** The words are others now. */
    function changed() {
      halt();
      el.classList.toggle('finding', active());
      input.setAttribute('aria-expanded', String(active()));
      if (active()) {
        stale = true;
        status.textContent = 'Searching...';
        typing = setTimer(start, TYPING_MS);
      } else {
        wanted = false;
        empty();
        status.textContent = '';
      }
    }

    /** Nothing runs while nobody can see it; what had not ended is searched for again. */
    function look() {
      const seen = visible && !document.hidden;
      if (!seen && (search || typing)) { halt(); wanted = true; }
      else if (seen && wanted) start();
    }

    // ── Keys ──────────────────────────────────────────────────────────────

    function run(row) {
      if (row.more) {
        allNames = true;
        drawNames();
        select(rows[Math.min(NAMES_AT_FIRST, nameRows - 1)]);
      } else if (row.path) open(row.path, row.place);
    }

    function clear() {
      if (!words()) return;
      input.value = '';
      changed();
      onClear();
    }

    input.addEventListener('input', changed);
    input.addEventListener('focus', () => { hadFocus = true; });
    // Also sent just before the page around it is drawn anew. Then mount() comes first.
    input.addEventListener('blur', () => { Promise.resolve().then(() => { hadFocus = document.activeElement === input; }); });
    input.addEventListener('keydown', (e) => {
      if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      const step = { ArrowUp: -1, ArrowDown: 1, PageUp: -PAGE_ROWS, PageDown: PAGE_ROWS }[e.key];
      if (step) {
        const at = rows.indexOf(selected);
        if (rows.length) select(rows[Math.max(0, Math.min(rows.length - 1, at < 0 ? 0 : at + step))]);
      } else if (e.key === 'Enter') {
        // Results of older words are not what Enter is for.
        if (typing) start();
        else if (!stale && !e.repeat && (selected || rows[0])) {
          if (!selected) select(rows[0]);
          run(selected);
        }
      } else if (e.key === 'F5') {
        start({ fresh: true });
      } else if (e.key === 'Escape') {
        if (e.repeat) { /* held: the terminal must not get it */ }
        else if (words()) clear();
        else leave();
      } else return;
      e.preventDefault();
      e.stopPropagation();
    });
    regexBtn.addEventListener('click', () => {
      regex = !regex;
      regexBtn.setAttribute('aria-pressed', String(regex));
      input.focus();
      if (active()) changed();
    });
    clearBtn.addEventListener('click', () => {
      input.focus();
      clear();
    });
    listEl.addEventListener('scroll', () => { if (listEl.clientHeight) scrolled = listEl.scrollTop; });
    // A press on a row leaves the keyboard in the field, where the arrows are.
    listEl.addEventListener('mousedown', (e) => { if (e.target !== listEl) e.preventDefault(); });
    document.addEventListener('visibilitychange', look);
    const observer = root.IntersectionObserver && new root.IntersectionObserver((entries) => setVisible(entries.at(-1).isIntersecting));
    observer?.observe(el);

    function setVisible(now) {
      // Out of sight it forgets where it was scrolled to.
      if (now && !visible && listEl.scrollTop !== scrolled) listEl.scrollTop = scrolled;
      visible = now;
      look();
    }

    return {
      el,
      get active() { return active(); },
      get folder() { return folder; },
      focus() { input.focus(); input.select?.(); },
      setVisible,
      clear,

      /** The folder that is searched. */
      setFolder(path) {
        if (path === folder) return;
        folder = path;
        input.title = `Searches all of ${path}`;
        if (active()) changed();
      },

      /** Puts it into `parent`, before `next`. It keeps the keyboard and its place in the list. */
      mount(parent, next) {
        if (el.parentElement === parent) return;
        const focused = hadFocus;
        // The place of a moment ago: the event that tells of it can still be on its way.
        const at = listEl.clientHeight ? listEl.scrollTop : scrolled;
        const [from, to] = [input.selectionStart, input.selectionEnd];
        parent.insertBefore(el, next);
        listEl.scrollTop = scrolled = at;
        // The list can be lower here.
        if (focused) selected?.el.scrollIntoView?.({ block: 'nearest' });
        const now = document.activeElement;
        if (!focused || (now && now !== document.body && now !== input)) return;
        input.focus({ preventScroll: true });
        input.setSelectionRange?.(from, to);
      },

      /** Off the page. The words and what they found stay, a search does not run on. */
      unmount() {
        setVisible(false);
        el.remove();
        hadFocus = false;
      },

      dispose() {
        halt();
        observer?.disconnect();
        document.removeEventListener('visibilitychange', look);
        el.remove();
      },
    };
  }

  /** Ctrl+F in `el` goes to the field, unless something in it had a use for the key. */
  function onFindKey(el, focus) {
    el.addEventListener('keydown', (e) => {
      const mod = root.api.platform === 'darwin' ? e.metaKey : e.ctrlKey;
      if (e.defaultPrevented || !mod || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'f') return;
      e.preventDefault();
      focus();
    });
  }

  const api = { create, onFindKey, summary };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FindInFiles = api;
})(typeof window !== 'undefined' ? window : globalThis);
