// file-menu.js: what can be done with a file of the viewer outside the viewer.
// The "..." button of a toolbar and the menu of a tab show it (file-panel.js,
// jsonl-viewer.js), and a file with no preview has it as buttons.
//
// Whether a file may be opened in another program is main's to say
// (open-outside.js); one that may not has "Show in folder" only.
//
// Uses, when it runs: showContextMenu (projects-view.js), copyText
// (copy-text.js), alertDialog (dialogs.js), FileBrowser (file-browser.js).
(function (root) {
  // Main looks at the file first. A dead drive must not keep the menu away.
  const ANSWER_MS = 400;

  const OPEN = 'Open in the default program';
  const SHOW = 'Show in folder';

  function canOpen(filePath) {
    const late = new Promise(resolve => { setTimeout(resolve, ANSWER_MS, false); });
    return Promise.race([root.api.canOpenInDefaultProgram(filePath).catch(() => false), late]);
  }

  async function run(call, filePath) {
    // The other program takes the focus: a marker for the focus watch.
    try { window.TermDiag && window.TermDiag.focusMark('open-outside'); } catch {}
    let answer;
    try { answer = await call(filePath); } catch (err) { answer = { ok: false, error: err.message }; }
    if (!answer?.ok) await alertDialog(answer?.error || 'This did not work.', { title: 'Not opened' });
  }
  const open = filePath => run(root.api.openInDefaultProgram, filePath);
  const show = filePath => run(root.api.showFileInFolder, filePath);

  /** A folder in the file manager. Main opens nothing here that is not a folder. */
  const openFolder = folder => run(async path => {
    const { error } = await root.api.openPath(path);
    return { ok: !error, error };
  }, folder);

  /** The path below the deepest of `roots` ([{ path }]) that holds the file, as the system writes it, or null. */
  function relativePath(filePath, roots) {
    const windows = root.api.platform === 'win32';
    const inside = root.FileBrowser.breadcrumbFor(filePath, roots, root.api.platform)?.segments.at(-1)?.path;
    return inside ? (windows ? inside.replace(/\//g, '\\') : inside) : null;
  }

  function copyItems(filePath, roots) {
    const relative = relativePath(filePath, roots);
    return [
      { label: 'Copy path', icon: root.ICONS.copyPath(14), onClick: () => copyText(filePath) },
      ...(relative ? [{ label: 'Copy relative path', onClick: () => copyText(relative) }] : []),
    ];
  }

  /**
   * The menu of a file. `before` and `after` are rows of the caller. `position`
   * is showContextMenu's: { anchor } or { x, y }.
   */
  async function showFileMenu(filePath, position, { roots = [], before = [], after = [] } = {}) {
    const opens = await canOpen(filePath);
    // The tab or the toolbar can be gone by now.
    if (position.anchor?.isConnected === false) return null;
    return showContextMenu([
      ...before, before.length ? { sep: true } : null,
      opens ? { label: OPEN, icon: root.ICONS.outside(14), onClick: () => open(filePath) } : null,
      { label: SHOW, icon: root.ICONS.folder(14), onClick: () => show(filePath) },
      { sep: true },
      ...copyItems(filePath, roots),
      after.length ? { sep: true } : null, ...after,
    ], position);
  }

  /** The same for a file the viewer has no preview of: two buttons, the first when main allows it. */
  function outsideButtons(filePath) {
    const group = document.createElement('div');
    group.className = 'viewer-outside';
    const add = (label, act) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'fp-toolbar-btn viewer-outside-btn';
      button.textContent = label;
      button.addEventListener('click', () => act(filePath));
      return button;
    };
    group.appendChild(add(SHOW, show));
    canOpen(filePath).then(opens => { if (opens) group.insertBefore(add(OPEN, open), group.firstChild); });
    return group;
  }

  const api = { showFileMenu, openFolder, outsideButtons, relativePath, copyItems };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FileMenu = api;
})(typeof window !== 'undefined' ? window : globalThis);
