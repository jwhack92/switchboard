// ─────────────────────────────────────────────────────────────────────────
// Ported verbatim from upstream d4a51aa:public/file-actions.js (99 lines).
// The body below is byte-identical to upstream; only this header is added,
// because nothing in the logic is fork-specific — but two things in its
// ENVIRONMENT are, and both are somebody else's file to fix:
//
//   1. ONE window.api entry this file calls does not exist in this tree's
//      preload.js: openFileExternally(filePath, projectRoot) ->
//      'open-file-externally' (upstream preload.js:175). It was removed on
//      purpose in Phase 4; see the note further down before restoring it.
//      window.api.openPath (preload.js:125) is NOT a substitute: main.js:740
//      rejects anything that is not an existing directory, on purpose.
//
//   2. Rename, move and the recycle bin are this fork's own (file-by-hand.js).
//
// The two window.api entries this file needs that DO exist: platform
// (preload.js:204) and writeClipboard (preload.js:126). Every other global
// it reaches for is resolved at call time, not at load: PICONS
// (projects-view.js) and showContextMenu — which is why index.html can load this
// file well before projects-view.js. Consumer: projects-view.js:2170.
// ─────────────────────────────────────────────────────────────────────────
// Shared context menu for the project Files tab and the session file browser.
// Uses the app's context menu and prompt components from projects-view.js.
function projectEntryPath(root, relativePath = '') {
  const separator = window.api.platform === 'win32' ? '\\' : '/';
  return root.replace(/[\\/]$/, '') + (relativePath ? separator + relativePath : '');
}

function remapFileActionPath(value, change) {
  if (!value) return value;
  const normalize = path => {
    const normalized = path.replace(/\\/g, '/');
    return window.api.platform === 'win32' ? normalized.toLowerCase() : normalized;
  };
  const sources = [
    [projectEntryPath(change.projectPath, change.relativePath), change.newRelativePath && projectEntryPath(change.projectPath, change.newRelativePath)],
    [change.filePath, change.newFilePath],
  ];
  for (const [from, to] of sources) {
    const key = normalize(from);
    if (normalize(value) === key || normalize(value).startsWith(key + '/')) {
      return to ? to + value.slice(from.length) : null;
    }
  }
  return value;
}

function remapFileActionRelative(root, relativePath, change) {
  if (!relativePath) return relativePath;
  const original = projectEntryPath(root, relativePath);
  const mapped = remapFileActionPath(original, change);
  return mapped === original ? relativePath : mapped === null ? null : mapped.slice(projectEntryPath(root).length + 1);
}

// A preview read stays side-effect free; only user-initiated open flows call
// this fallback after their stale-request checks. Preserve the current editor.
async function openUnsupportedFile(result, filePath, projectRoot) {
  if (result?.code !== 'PREVIEW_UNAVAILABLE') return false;
  // Another application is not started from here (note 1 at the top), so the click is told why nothing opens.
  if (typeof window.api.openFileExternally !== 'function') { alert(result.error || 'This file cannot be shown here.'); return true; }
  try {
    const opened = await window.api.openFileExternally(filePath, projectRoot);
    if (!opened?.ok) throw new Error(opened?.error || 'Could not open the file in its default application.');
  } catch (error) {
    alert(error.message || 'Could not open the file in its default application.');
  }
  return true;
}

function fileEntryMenuItems(root, entry, open) {
  const manager = window.api.platform === 'darwin' ? 'Finder' : window.api.platform === 'win32' ? 'Explorer' : 'File Manager';
  const run = action => async () => {
    try {
      // Main opens an Explorer window: a marker for the focus watch, named by the action.
      try { window.TermDiag && window.TermDiag.focusMark('manage-' + action); } catch {}
      const result = await window.api.manageProjectEntry(root, entry.relativePath, action);
      if (!result?.ok) throw new Error(result?.error || 'Could not complete the file action.');
    } catch (err) {
      alert(err.message || 'Could not complete the file action.');
    }
  };
  // Only offer what this tree can actually do.
  //
  // manageProjectEntry is there: main's file-management.js shows an entry, and
  // file-by-hand.js changes it. The rows for that are public/file-by-hand.js's.
  //
  // openFileExternally is still absent, deliberately. It was REMOVED in the
  // Phase 4 security pass: it exposed unconstrained shell.openPath on any
  // absolute path over contextBridge, with no extension allowlist and — at
  // that time — no caller. This file is that caller arriving one phase later,
  // which is a reason to restore the capability properly, not to revert the
  // deletion. Restoring it means re-adding it WITH the path containment that
  // removal was about; save-containment.js already has the shape.
  //
  // The gates below stay regardless. Rendering a row that throws into an alert
  // is worse than not rendering it: it tells the user the app can do something
  // it cannot. Each row is gated on the API it needs actually existing, so the
  // menu degrades instead of lying.
  const canManage = typeof window.api.manageProjectEntry === 'function';
  const canOpenExternally = typeof window.api.openFileExternally === 'function';

  const rows = [{ head: entry.name }];
  if (entry.type === 'directory') {
    if (canManage) rows.push({ label: 'Open folder', icon: PICONS.folder(14), onClick: run('open-folder') });
  } else if (entry.viewable || canOpenExternally) {
    rows.push({
      label: entry.viewable ? 'Open in editor / preview' : 'Open in default application',
      icon: PICONS.file(14), disabled: entry.type !== 'file', onClick: open,
    });
  }
  if (canManage) rows.push({ label: 'Reveal in ' + manager, icon: PICONS.open(14), onClick: run('reveal') });
  rows.push({ sep: true });
  rows.push({ label: 'Copy path', onClick: () => copyText(projectEntryPath(root, entry.relativePath)) });
  rows.push({ label: 'Copy relative path', onClick: () => copyText(entry.relativePath) });
  if (canManage) {
    rows.push({ sep: true });
    rows.push(...window.FilesByHand.menuRows(entry));
  }
  return rows;
}

function bindFileEntryMenu(row, root, entry, open) {
  row.addEventListener('contextmenu', event => {
    event.preventDefault();
    event.stopPropagation();
    showContextMenu(fileEntryMenuItems(root, entry, open), { x: event.clientX, y: event.clientY });
  });
  row.addEventListener('keydown', event => {
    if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
    event.preventDefault();
    event.stopPropagation();
    showContextMenu(fileEntryMenuItems(root, entry, open), { anchor: row });
  });
}
