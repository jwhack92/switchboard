// Find in the files of a folder: one field, and under it the files whose names
// have the letters and the lines that have the words. The Files panel next to a
// terminal (file-panel.js) and the Files tab of a project (projects-view.js)
// each show one. The search runs in a thread (find-in-files.js in the root).
// With the field for a replace (replace-in-files.js) the list is of single matches.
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
    const how = { matchCase: false, whole: false, regex: false }; // the switches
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
    let hadFocus = null;  // the field that has the keyboard
    let scrolled = 0;
    let told = '';        // what was done before this search: said in front of what it found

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
    const words = () => input.value;
    const active = () => !!words().trim();
    const switches = [['matchCase', 'ff-case', 'Match case', 'Aa'], ['whole', 'ff-whole', 'Whole words', 'ab'], ['regex', 'ff-regex', 'Regular expression', '.*']];
    for (const [name, className, label, text] of switches) {
      const el = button(`ff-btn ff-switch ${className}`, bar, label, text);
      el.setAttribute('aria-pressed', 'false');
      el.addEventListener('click', () => {
        if (replace?.working) return;
        how[name] = !how[name];
        el.setAttribute('aria-pressed', String(how[name]));
        input.focus();
        if (active()) changed();
      });
    }
    const clearBtn = button('ff-btn ff-clear', bar, 'Clear the search');
    clearBtn.innerHTML = root.ICONS?.close(13) || '';
    const replace = root.ReplaceInFiles?.attach({ api, finder: {
      bar, input, make, button, select, draw, listKey, say, modeChanged,
      request: () => ({ root: folder, words: words(), ...how }),
      isSettled: () => !stale && !typing && !search && !wanted,
      busy: (on) => { el.classList.toggle('ff-working', on); if (!on) look(); },
      rows: () => rows, selected: () => selected,
      search: (options) => start(options), searchNow: () => { if (typing) start(); },
    } });
    if (replace) {
      bar.insertBefore(clearBtn, null);
      el.appendChild(replace.el);
    }
    const status = make('div', 'ff-status', el);
    status.setAttribute('role', 'status');
    const listEl = make('div', 'ff-list', el);
    listEl.id = id;
    listEl.setAttribute('role', 'listbox');
    listEl.setAttribute('aria-label', 'Found');
    const namesEl = make('div', 'ff-group', listEl);
    const linesEl = make('div', 'ff-lines', listEl);

    // ── The list ──────────────────────────────────────────────────────────

    function select(row, { reveal = true } = {}) {
      selected?.el.classList.remove('selected');
      selected?.el.setAttribute('aria-selected', 'false');
      selected = row || null;
      input.setAttribute('aria-activedescendant', row ? row.el.id : '');
      replace?.onSelect(row ? row.el.id : '');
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

    function groupOf(path, entry) {
      let group = groups.at(-1);
      if (!entry && group?.path === path) return group;
      const box = make('div', 'ff-group', linesEl);
      box.setAttribute('role', 'group');
      box.setAttribute('aria-label', path);
      const head = make('div', 'ff-head', box);
      head.setAttribute('role', 'presentation');
      pathInto(head, path, []);
      // As a file that is listed for its name. Its lines have the arrow keys.
      head.addEventListener('click', (e) => { if (!e.target.closest?.('button')) open(path, null); });
      group = { path, el: box, number: make('span', 'ff-count', head), count: 0, rows: [] };
      if (entry) replace.drawHead(head, entry);
      groups.push(group);
      return group;
    }

    function addLines(entry) {
      const { path, lines: more, cut } = entry;
      if (replace?.open) {
        replace.note(entry);
        if (!more.length) return;
      }
      const group = groupOf(path, replace?.open && entry);
      for (const found of more) {
        const { line, column, length, text, marks } = found;
        const row = rowOf('ff-line', group.el, { path, place: { line, column, length }, nth: found.nth });
        make('span', 'ff-number', row.el, String(line));
        const textEl = make('span', 'ff-text', row.el);
        if (replace?.open) replace.drawRow(row, textEl, found);
        else markedText(document, textEl, text, marks);
        rows.push(row);
        group.rows.push(row);
        group.count += 1;
        lines += 1;
      }
      group.number.textContent = entry.matches ?? String(group.count) + (cut ? '+' : '');
      if (cut) make('div', 'ff-cut', group.el, `Only the first ${group.count} ${replace?.open ? 'matches' : 'lines'} of this file are listed.`);
    }

    /** A file of the list has other matches now, or none. */
    function draw(entry) {
      const at = groups.findIndex((group) => group.path === entry.path);
      if (at < 0) return;
      const old = groups[at];
      if (old.rows.includes(selected)) select(null);
      const kept = groups;
      if (entry.lines.length) {
        addLines(entry); // at the end; then it goes to its place
        const group = groups.pop();
        linesEl.insertBefore(group.el, old.el);
        kept[at] = group;
      } else kept.splice(at, 1);
      old.el.remove();
      rows = groups.flatMap((group) => group.rows);
    }

    /** `title`: all of it, when `text` is only a part. */
    function say(text, { title = '', failed = false } = {}) {
      el.classList.add('ff-says');
      status.classList.toggle('ff-failed', failed);
      status.textContent = text;
      status.title = title === text ? '' : title;
    }

    /** The field for a replace was opened or closed: the list is made another way. */
    function modeChanged() {
      if (active()) changed();
      else { el.classList.remove('ff-says'); status.textContent = ''; }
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
      replace?.empty();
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
        const found = replace?.open ? replace.ended(message) : summary(message, { names: names.total, lines, files: groups.length });
        status.textContent = told ? `${told} ${found}` : found;
        replace?.drawButtons();
      }
    }

    function start({ fresh = false, told: before = '' } = {}) {
      // Other words, or another folder: after the replace.
      if (replace?.working) { wanted ||= stale; return; }
      halt();
      wanted = false;
      told = before;
      if (!active() || !folder) return;
      if (!visible || document.hidden) { wanted = true; return; }
      search = ++lastSearch;
      searches.set(search, hear);
      stale = true;
      if (!told) {
        status.classList.remove('ff-failed');
        status.title = '';
        status.textContent = 'Searching…';
      }
      replace?.drawButtons();
      const { regex, matchCase, whole } = how;
      api.findInFiles({ id: search, root: folder, words: words(), regex, fresh,
        ...(matchCase ? { matchCase } : {}), ...(whole ? { whole } : {}), ...(replace?.open ? { replace: true } : {}) });
    }

    /** The words are others now. */
    function changed() {
      halt();
      told = '';
      status.title = '';
      el.classList.remove('ff-says');
      el.classList.toggle('finding', active());
      input.setAttribute('aria-expanded', String(active()));
      if (active()) {
        stale = true;
        status.textContent = 'Searching…';
        typing = setTimer(start, TYPING_MS);
      } else {
        wanted = false;
        empty();
        status.textContent = '';
      }
      replace?.drawButtons();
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
    const fields = [input, ...(replace ? [replace.field] : [])];
    for (const field of fields) {
      field.addEventListener('focus', () => { hadFocus = field; });
      // Also sent just before the page around it is drawn anew. Then mount() comes first.
      field.addEventListener('blur', () => { Promise.resolve().then(() => { hadFocus = fields.find((one) => one === document.activeElement) || null; }); });
    }
    /** The keys that both fields have for the list. */
    function listKey(e) {
      if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return false;
      const step = { ArrowUp: -1, ArrowDown: 1, PageUp: -PAGE_ROWS, PageDown: PAGE_ROWS }[e.key];
      if (step) {
        const at = rows.indexOf(selected);
        if (rows.length) select(rows[Math.max(0, Math.min(rows.length - 1, at < 0 ? 0 : at + step))]);
      } else if (e.key === 'F5') {
        start({ fresh: true });
      } else return false;
      e.preventDefault();
      e.stopPropagation();
      return true;
    }

    input.addEventListener('keydown', (e) => {
      if (replace?.working || listKey(e) || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      if (e.key === 'Enter') {
        // Results of older words are not what Enter is for.
        if (typing) start();
        else if (!stale && !e.repeat && (selected || rows[0])) {
          if (!selected) select(rows[0]);
          run(selected);
        }
      } else if (e.key === 'Escape') {
        if (e.repeat) { /* held: the terminal must not get it */ }
        else if (words()) clear();
        else leave();
      } else return;
      e.preventDefault();
      e.stopPropagation();
    });
    clearBtn.addEventListener('click', () => {
      input.focus();
      if (replace?.working) return;
      clear();
    });
    listEl.addEventListener('scroll', () => { if (listEl.clientHeight) scrolled = listEl.scrollTop; });
    // A press on a row leaves the keyboard in the field, where the arrows are.
    listEl.addEventListener('mousedown', (e) => { if (e.target !== listEl) e.preventDefault(); });
    if (replace) onReplaceKey(el, replace.toField);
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
      replace() { replace?.toField(); },
      setVisible,
      clear,

      /** The folder that is searched. */
      setFolder(path) {
        if (path === folder) return;
        folder = path;
        replace?.drawButtons();
        input.title = `Searches all of ${path}`;
        if (active()) changed();
      },

      /** Puts it into `parent`, before `next`. It keeps the keyboard and its place in the list. */
      mount(parent, next) {
        if (el.parentElement === parent) return;
        const focused = hadFocus;
        // The place of a moment ago: the event that tells of it can still be on its way.
        const at = listEl.clientHeight ? listEl.scrollTop : scrolled;
        const [from, to] = focused ? [focused.selectionStart, focused.selectionEnd] : [];
        parent.insertBefore(el, next);
        listEl.scrollTop = scrolled = at;
        // The list can be lower here.
        if (focused) selected?.el.scrollIntoView?.({ block: 'nearest' });
        const now = document.activeElement;
        if (!focused || (now && now !== document.body && now !== focused)) return;
        focused.focus({ preventScroll: true });
        focused.setSelectionRange?.(from, to);
      },

      /** Off the page. The words and what they found stay, a search does not run on. */
      unmount() {
        setVisible(false);
        el.remove();
        hadFocus = null;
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

  /** The key for a replace in `el`, unless something in it had a use for it. */
  function onReplaceKey(el, open) {
    el.addEventListener('keydown', (e) => {
      if (e.defaultPrevented || !root.ReplaceInFiles.isReplaceKey(e, root.api?.platform === 'darwin')) return;
      e.preventDefault();
      e.stopPropagation();
      open();
    });
  }

  const api = { create, onFindKey, onReplaceKey, summary };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FindInFiles = api;
})(typeof window !== 'undefined' ? window : globalThis);
