// recent-files.js: the files last looked at in a session, and the list to go
// back to one: Ctrl+Shift+L (grid-view.js WINDOW_SHORTCUTS) or the "..." menu of
// the panel. Type part of a name or folder, Enter opens it in the panel.
//
// Kept in localStorage: the windows share it, and a session has its files again
// after it moved to another window, was loaded again or was opened tomorrow.
//
// Uses, when it runs: sessionRoots, openFileInPanel,
// fileOnScreen, focusPanel (file-panel.js), FileBrowser (file-browser.js), sessionOnScreen,
// showQuickSwitchNote, ignoreHeldKey, quickSwitchKey, handleQuickSwitchKey,
// filterQuickSwitchItems and the look of the list (quick-switcher.js), isMac
// (terminal-manager.js), restoreFocusAfterAppDialog and isDialogOpen (dialogs.js).
(function (root) {
  const STORE_KEY = 'recentFiles';
  const FILES_KEPT = 30;
  const SESSIONS_KEPT = 60;

  // ── The store ───────────────────────────────────────────────────────

  function read(storage) {
    try {
      const all = JSON.parse(storage.getItem(STORE_KEY));
      return Array.isArray(all) ? all.filter(one => one && typeof one.id === 'string' && Array.isArray(one.files)) : [];
    } catch { return []; }
  }

  // [{ id, files }], the session used last first, and so are its files.
  function createStore({ storage, foldCase = false }) {
    const key = filePath => (foldCase ? filePath.replace(/\\/g, '/').toLowerCase() : filePath);
    const write = all => {
      // Full, or not allowed: the list is a comfort, opening the file is not.
      try { storage.setItem(STORE_KEY, JSON.stringify(all.slice(0, SESSIONS_KEPT))); } catch {}
    };
    const of = id => (read(storage).find(one => one.id === id)?.files || []).filter(file => typeof file === 'string');
    return {
      of,
      note(id, filePath) {
        if (!id || !filePath) return;
        const files = of(id);
        if (files[0] === filePath) return;
        const next = [filePath, ...files.filter(file => key(file) !== key(filePath))].slice(0, FILES_KEPT);
        write([{ id, files: next }, ...read(storage).filter(one => one.id !== id)]);
      },
      /** The session goes on under another id. */
      rekey(oldId, newId) {
        const all = read(storage);
        const old = all.find(one => one.id === oldId);
        if (old && oldId !== newId) write([{ id: newId, files: old.files }, ...all.filter(one => one !== old && one.id !== newId)]);
      },
      /** Files were renamed: `newPath(filePath)` is where one is now, or null. */
      rename(newPath) {
        const all = read(storage);
        write(all.map(({ id, files }) => ({ id, files: files.map(file => newPath(file) || file) })));
      },
    };
  }

  let store = null;
  const files = () => (store ||= createStore({ storage: localStorage, foldCase: root.api.platform === 'win32' }));

  // ── The list ────────────────────────────────────────────────────────

  let list = null; // { close } while it is on screen

  function toggle() {
    ignoreHeldKey();
    if (!close()) open();
  }

  /** For whatever takes the place of the list. False when there was none. */
  function close() {
    if (!list) return false;
    list.close();
    return true;
  }

  function rowsFor(sessionId) {
    const roots = sessionRoots(sessionId);
    return files().of(sessionId).map(filePath => {
      const crumb = root.FileBrowser.breadcrumbFor(filePath, roots, root.api.platform);
      const parts = filePath.split(/[\\/]/);
      const name = parts.pop();
      // `folder` and `project` are what filterQuickSwitchItems looks in.
      const folder = crumb ? [crumb.name, ...crumb.segments.slice(0, -1).map(one => one.name)].join('/') : filePath.slice(0, -name.length - 1);
      return { filePath, name, folder, project: '' };
    });
  }

  function open() {
    const sessionId = sessionOnScreen();
    if (!sessionId) { showQuickSwitchNote('No session is on screen'); return; }
    const previous = document.activeElement;
    const items = rowsFor(sessionId);
    const shownNow = fileOnScreen(sessionId);
    let shown = [];
    let selected = 0;

    const make = (className, parent, tag = 'div') => {
      const el = document.createElement(tag);
      el.className = className;
      parent?.appendChild(el);
      return el;
    };
    const overlay = make('quick-switch-overlay');
    const box = make('quick-switch', overlay);
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', 'Recent files of this session');
    const input = make('quick-switch-input', box, 'input');
    input.type = 'text';
    input.spellcheck = false;
    input.placeholder = 'Recent files of this session: name or folder';
    input.setAttribute('aria-label', 'Recent files of this session');
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-expanded', 'true');
    input.setAttribute('aria-controls', 'recent-files-list');
    const listEl = make('quick-switch-list', box);
    listEl.id = 'recent-files-list';
    listEl.setAttribute('role', 'listbox');
    listEl.setAttribute('aria-label', 'Files');
    const footer = make('quick-switch-footer', box);
    footer.setAttribute('role', 'status');

    function select(index) {
      selected = index;
      [...listEl.children].forEach((row, i) => {
        row.classList.toggle('selected', i === index);
        row.setAttribute('aria-selected', String(i === index));
      });
      const row = listEl.children[index];
      if (!row) { input.removeAttribute('aria-activedescendant'); return; }
      input.setAttribute('aria-activedescendant', row.id);
      row.scrollIntoView({ block: 'nearest' });
    }

    function render() {
      shown = filterQuickSwitchItems(items, input.value);
      listEl.replaceChildren(...shown.map((item, i) => {
        const row = make('quick-switch-row recent-file');
        row.id = `recent-file-${i}`;
        row.title = item.filePath;
        row.setAttribute('role', 'option');
        // Picked by the name, which is never part of the markup.
        make('recent-file-icon', row, 'span').innerHTML = root.ICONS.fileIcon(item.name, 'file', 14);
        const text = make('quick-switch-text', row);
        make('quick-switch-name', text).textContent = item.name;
        make('quick-switch-where', text).textContent = item.folder;
        if (item.filePath === shownNow) make('quick-switch-state', row, 'span').textContent = 'Current';
        row.addEventListener('click', () => go(i));
        return row;
      }));
      listEl.style.display = shown.length ? '' : 'none';
      footer.textContent = !items.length ? 'No file was opened in this session yet. A click on a file name in the terminal opens one.'
        : shown.length ? 'Enter opens · Esc closes' : 'No file matches';
      // The file on screen is not where you want to go.
      select(!input.value.trim() && shown.length > 1 && shown[0].filePath === shownNow ? 1 : 0);
    }

    function onFocusIn(e) {
      if (!overlay.contains(e.target) && isTopLayer(overlay)) input.focus();
    }

    function close({ focus = true } = {}) {
      document.removeEventListener('focusin', onFocusIn, true);
      overlay.remove();
      list = null;
      if (focus) restoreFocusAfterAppDialog(previous);
    }

    async function go(index) {
      const item = shown[index];
      if (!item) return;
      close({ focus: false });
      // The session on screen is still this one, but /clear may have given it another id.
      const from = document.activeElement;
      await openFileInPanel(sessionOnScreen() || sessionId, item.filePath);
      // The first file waits for the editor, and the user may type to the session by then.
      if (document.activeElement === from) focusPanel();
    }

    input.addEventListener('input', render);
    overlay.addEventListener('keydown', e => {
      // Nothing typed here is a shortcut of the page underneath.
      e.stopPropagation();
      // Enter and the arrows belong to an input method while it composes.
      if (e.isComposing || e.keyCode === 229) return;
      // The two of the quick switcher work here as over the panels, and this list makes room.
      if (quickSwitchKey(e, isMac)) {
        if (!e.repeat) close();
        handleQuickSwitchKey(e);
        return;
      }
      const mod = root.api.platform === 'darwin' ? e.metaKey : e.ctrlKey;
      if (e.key === 'Escape' || (e.code === 'KeyL' && mod && e.shiftKey && !e.altKey)) {
        e.preventDefault();
        if (!e.repeat) { ignoreHeldKey(); close(); }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (!e.repeat) { ignoreHeldKey(); go(selected); }
      } else if (e.key === 'Tab') e.preventDefault();
      else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && shown.length) {
        e.preventDefault();
        select((selected + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length);
      }
    });
    overlay.addEventListener('mousedown', e => {
      if (e.target === overlay) { e.preventDefault(); close(); }
      else if (e.target !== input) e.preventDefault(); // the field keeps the keyboard
    });

    list = { close };
    document.body.appendChild(overlay);
    document.addEventListener('focusin', onFocusIn, true);
    render();
    input.focus();
  }

  const api = { createStore, toggle, close,
    note: (...args) => files().note(...args),
    rekey: (...args) => files().rekey(...args),
    rename: (...args) => files().rename(...args) };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.RecentFiles = api;
})(typeof window !== 'undefined' ? window : globalThis);
