/**
 * panel-tabs.js — the tabs and the history of one session's side panel.
 *
 * A tab is a `file`, a `diff` or the one `folder` view. No DOM and no IPC:
 * file-panel.js draws what this holds. It keeps its own fields on the tab
 * objects; this module reads `type`, `filePath`, `root`, `path`, `dirty` and
 * `resolved`.
 */

function createPanelTabs({ maxClean = 8, maxHistory = 50, foldCase = false, onRemove } = {}) {
  let tabs = [];
  let active = null;
  let visible = false;
  let history = [];       // opened files and folders; diffs are not in it
  let at = -1;
  let clock = 0;

  const key = filePath => (foldCase ? String(filePath).replace(/\\/g, '/').toLowerCase() : String(filePath));
  const entryOf = tab => {
    if (tab?.type === 'file') return { type: 'file', filePath: tab.filePath };
    if (tab?.type === 'folder') return { type: 'folder', root: tab.root, path: tab.path };
    return null;
  };
  const same = (a, b) => !!a && !!b && a.type === b.type
    && (a.type === 'file' ? key(a.filePath) === key(b.filePath) : a.root === b.root && a.path === b.path);

  const findFile = filePath => tabs.find(tab => tab.type === 'file' && key(tab.filePath) === key(filePath));

  /** The new place of a folder: its root was renamed, or something below that. */
  function moveFolder(entry, newPath) {
    const root = newPath(entry.root);
    if (root !== entry.root) {
      entry.root = root;
      return true;
    }
    if (!entry.path) return false;
    const base = root.replace(/[\\/]+$/, '');
    const before = `${base}/${entry.path}`;
    const now = newPath(before);
    if (now === before || !key(now).startsWith(key(base) + '/')) return false;
    entry.path = now.slice(base.length + 1);
    return true;
  }

  function record(entry) {
    if (same(history[at], entry)) return;
    history = history.slice(0, at + 1);
    history.push(entry);
    if (history.length > maxHistory) history = history.slice(-maxHistory);
    at = history.length - 1;
  }

  function put(tab) {
    tab.shownAt = ++clock;
    active = tab;
  }

  function drop(tab) {
    tabs = tabs.filter(other => other !== tab);
    tab.closed = true;
    // A diff that would have returned to this one returns to what was behind it.
    for (const other of tabs) {
      if (other.returnTo?.tab !== tab) continue;
      other.returnTo = tab.returnTo || { tab: null, visible: other.returnTo.visible };
    }
    if (active === tab) active = null;
    onRemove?.(tab);
  }

  function trim() {
    const clean = tabs.filter(tab => tab.type === 'file' && !tab.dirty);
    let extra = clean.length - maxClean;
    for (const tab of clean.filter(one => one !== active).sort((a, b) => a.shownAt - b.shownAt)) {
      if (extra-- <= 0) break;
      drop(tab);
    }
  }

  function showFile(filePath, fields) {
    let tab = findFile(filePath);
    if (!tab) {
      tab = { ...fields, type: 'file', filePath };
      tabs.push(tab);
    }
    put(tab);
    visible = true;
    return tab;
  }

  function showFolder({ root, path }) {
    let tab = tabs.find(one => one.type === 'folder');
    if (!tab) {
      tab = { type: 'folder' };
      tabs.push(tab);
    }
    Object.assign(tab, { root, path });
    put(tab);
    visible = true;
    return tab;
  }

  /** Where back (-1) or forward (+1) lands in the history, or -1. */
  function peek(delta) {
    const screen = entryOf(active);
    // After a close or under a diff the screen is not the current entry, and
    // back goes to that entry itself.
    let i = delta < 0 && !same(screen, history[at]) ? at : at + delta;
    while (i >= 0 && i < history.length && same(history[i], screen)) i += delta;
    return i >= 0 && i < history.length ? i : -1;
  }

  function step(delta) {
    const i = peek(delta);
    if (i < 0) return null;
    at = i;
    const entry = history[i];
    const tab = entry.type === 'file' ? showFile(entry.filePath) : showFolder(entry);
    trim();
    return tab;
  }

  function closeDiff(tab) {
    if (!tabs.includes(tab)) return;
    const behind = tab.returnTo;
    const wasActive = active === tab;
    const index = tabs.indexOf(tab);
    drop(tab);
    if (!wasActive) {
      if (!tabs.length) visible = false;
      return;
    }
    const next = (tabs.includes(behind?.tab) ? behind.tab : null) || tabs[index - 1] || tabs[index];
    if (next) put(next);
    visible = !!next && !!behind?.visible;
  }

  return {
    get tabs() { return tabs; },
    get active() { return active; },
    get visible() { return visible; },
    show() { visible = true; },

    /** The panel is closed: the diffs go, the files and the folder stay. */
    hide() {
      for (const tab of tabs.filter(one => one.type === 'diff').reverse()) closeDiff(tab);
      visible = false;
    },

    openFile(filePath, fields) {
      const tab = showFile(filePath, fields);
      record(entryOf(tab));
      trim();
      return tab;
    },

    /** A tab behind the one on screen, or in the closed panel. fields: for a new one, which is `unseen` until the panel draws it. */
    addFile(filePath, fields) {
      let tab = findFile(filePath);
      if (!tab) {
        tab = { ...fields, type: 'file', filePath, shownAt: ++clock, unseen: true };
        tabs.push(tab);
      }
      active ||= tab;
      trim();
      return tab;
    },

    openFolder(folder) {
      const tab = showFolder(folder);
      record(entryOf(tab));
      return tab;
    },

    openDiff(fields) {
      const tab = { ...fields, type: 'diff', returnTo: { tab: active, visible } };
      tabs.push(tab);
      for (const old of tabs.filter(one => one.type === 'diff' && one.resolved && one !== tab)) drop(old);
      put(tab);
      visible = true;
      return tab;
    },

    activate(tab) {
      if (!tabs.includes(tab)) return;
      put(tab);
      visible = true;
      const entry = entryOf(tab);
      if (entry) record(entry);
    },

    close(tab) {
      if (tab.type === 'diff') return closeDiff(tab);
      if (!tabs.includes(tab)) return;
      const wasActive = active === tab;
      const index = tabs.indexOf(tab);
      drop(tab);
      if (wasActive) {
        const next = tabs[index] || tabs[index - 1];
        if (next) put(next);
      }
      if (!tabs.length) visible = false;
    },

    closeDiff,

    /** Main answered with another spelling of the path. Returns the tab that has it now. */
    settlePath(tab, filePath) {
      if (tab.filePath === filePath) return tab;
      const other = tabs.find(one => one !== tab && one.type === 'file' && key(one.filePath) === key(filePath));
      for (const entry of history) {
        if (entry.type === 'file' && key(entry.filePath) === key(tab.filePath)) entry.filePath = filePath;
      }
      if (!other) {
        tab.filePath = filePath;
        return tab;
      }
      const wasActive = active === tab;
      drop(tab);
      if (wasActive) put(other);
      return other;
    },

    /**
     * Files were renamed: `newPath(filePath)` is where one is now. A tab that has
     * the new name already showed a file that was deleted. The renamed one takes
     * its place, unless the other is the active one: that stays on screen.
     * True when a tab was changed.
     */
    rename(newPath) {
      for (const entry of history) {
        if (entry.type === 'file') entry.filePath = newPath(entry.filePath);
        else moveFolder(entry, newPath);
      }
      const folder = tabs.find(tab => tab.type === 'folder');
      const folderMoved = !!folder && moveFolder(folder, newPath);
      const moved = tabs.filter(tab => tab.filePath && newPath(tab.filePath) !== tab.filePath);
      for (const tab of moved) tab.filePath = newPath(tab.filePath);
      for (const tab of moved.filter(one => one.type === 'file')) {
        const other = tabs.find(one => one !== tab && one.type === 'file' && key(one.filePath) === key(tab.filePath));
        if (other) drop(active === other ? tab : other);
      }
      return folderMoved || moved.length > 0;
    },

    back: () => step(-1),
    forward: () => step(1),
    canBack: () => peek(-1) >= 0,
    canForward: () => peek(1) >= 0,
  };
}

if (typeof window !== 'undefined') window.createPanelTabs = createPanelTabs;
if (typeof module !== 'undefined' && module.exports) module.exports = { createPanelTabs };
