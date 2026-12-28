/**
 * file-panel.js — Renderer-side file/diff side panel for Switchboard.
 *
 * Manages a collapsible panel to the right of the terminal that shows files and
 * diffs: opened from a link or the folder list, or received from the MCP bridge.
 * Each session has its own tabs and history (panel-tabs.js).
 *
 * For files: one ViewerPanel instance (shared component) shows the active tab;
 * a tab that is left keeps a snapshot, edits included.
 * For diffs: uses its own MergeView rendering with accept/reject.
 *
 * The folder list and the breadcrumb are file-browser.js's.
 *
 * Globals expected: window.api, window.ViewerPanel, createPanelTabs,
 *   window.FileBrowser, window.createMergeViewer, window.createUnifiedMergeViewer,
 *   window.createViewerToolbar, confirmDialog, window.TextBase (text-base.js),
 *   DiffDraft (diff-draft.js), createDiffFollow (diff-follow.js), openSessions (from app.js),
 *   focusSessionView (open-failure.js),
 *   showContextMenu (from projects-view.js)
 */

// ── Per-Session State ───────────────────────────────────────────────

const filePanelState = new Map();

// ── DOM References ──────────────────────────────────────────────────

let filePanelEl = null;
let filePanelContentEl = null;  // container for ViewerPanel or diff content
let filePanelResizeHandle = null;
let terminalSplitEl = null;
let currentPanelSessionId = null;

// ViewerPanel instance for file-type tabs, and the tab it holds now
let fpViewerPanel = null;
let shownTab = null;

// Tab strip, and the view of a file that is loading or could not be read
let panelStripEl = null;
let messageToolbar = null;
let messageBodyEl = null;

// Diff-specific DOM
let diffToolbar = null;
let diffBodyEl = null;
let diffActionsEl = null;
let diffFollow = null;

// Project file browser DOM
let browserToolbar = null;
let folderList = null;
let browserHeadEl = null;
let folderPath = null;
let filesToggleEl = null;

// One width for all sessions: the last one dragged.
const PANEL_WIDTH_KEY = 'filePanelWidth';
const DEFAULT_PANEL_WIDTH = 450;
const MIN_PANEL_WIDTH = 280;
const MIN_TERMINAL_WIDTH = 200;
const RESIZE_HANDLE_WIDTH = 4;

const DIFF_MODE_KEY = 'filePanelDiffMode';
let diffMode = localStorage.getItem(DIFF_MODE_KEY) || 'side-by-side';

// ── Initialization ──────────────────────────────────────────────────

function initFilePanel() {
  const terminalArea = document.getElementById('terminal-area');
  const terminalsEl = document.getElementById('terminals');
  if (!terminalArea || !terminalsEl) return;

  // Create the split container
  terminalSplitEl = document.createElement('div');
  terminalSplitEl.id = 'terminal-split';

  terminalArea.removeChild(terminalsEl);
  terminalSplitEl.appendChild(terminalsEl);

  // Create resize handle
  filePanelResizeHandle = document.createElement('div');
  filePanelResizeHandle.id = 'file-panel-resize-handle';
  terminalSplitEl.appendChild(filePanelResizeHandle);

  // Create the file panel
  filePanelEl = document.createElement('div');
  filePanelEl.id = 'file-panel';

  panelStripEl = document.createElement('div');
  panelStripEl.id = 'file-panel-tabs';
  panelStripEl.setAttribute('role', 'tablist');
  panelStripEl.setAttribute('aria-label', 'Open files');
  panelStripEl.style.display = 'none';
  filePanelEl.appendChild(panelStripEl);
  setupStripScroll();
  // Alt+Left and Alt+Right are meant for the panel once it was clicked.
  filePanelEl.tabIndex = -1;
  filePanelEl.setAttribute('role', 'region');
  filePanelEl.setAttribute('aria-label', 'Files beside the session');

  // Content container — holds either ViewerPanel or diff UI
  filePanelContentEl = document.createElement('div');
  filePanelContentEl.id = 'file-panel-content';
  filePanelEl.appendChild(filePanelContentEl);

  // ── ViewerPanel for file-type tabs ──
  const vpContainer = document.createElement('div');
  vpContainer.id = 'file-panel-viewer';
  vpContainer.style.display = 'none';
  filePanelContentEl.appendChild(vpContainer);

  fpViewerPanel = new ViewerPanel(vpContainer, {
    language: 'auto',
    onSave: (filePath, content, base) => window.api.saveFileForPanel(filePath, content, base),
    onClose: handleClose,
    linkContext: () => ({ sessionId: currentPanelSessionId }),
    openTarget: openLinkInPanel,
    openFolder: target => openFolderInPanel(currentPanelSessionId, target.filePath),
    history: {
      back: () => navigate('back'),
      forward: () => navigate('forward'),
      folder: openCurrentFolder,
      state: historyState,
    },
    fileMenu: (anchor, before) => showPanelMenu(anchor, before),
    onDirtyChange: handleDirtyChange,
    onThrownAway: () => { // the tab says that its file is not there
      if (shownTab) Object.assign(shownTab, { dirty: false, error: null });
      shownTab = null;
      renderPanel();
    },
    showPath,
  });

  // ── A file that is loading, or could not be read ──
  const messageContainer = document.createElement('div');
  messageContainer.id = 'file-panel-message';
  messageContainer.style.display = 'none';
  filePanelContentEl.appendChild(messageContainer);

  messageToolbar = createPanelToolbar();
  messageContainer.appendChild(messageToolbar.el);

  messageBodyEl = document.createElement('div');
  messageBodyEl.className = 'fp-message';
  messageBodyEl.setAttribute('role', 'status');
  messageContainer.appendChild(messageBodyEl);

  // ── Project file browser ──
  const browserContainer = document.createElement('div');
  browserContainer.id = 'file-panel-browser';
  browserContainer.className = 'file-browser';
  browserContainer.style.display = 'none';
  filePanelContentEl.appendChild(browserContainer);

  browserToolbar = createPanelToolbar({ up: true, home: true });
  browserToolbar.setTitle('Files');
  browserContainer.appendChild(browserToolbar.el);
  const pathNoteEl = document.createElement('div');
  pathNoteEl.className = 'folder-path-note';
  pathNoteEl.setAttribute('role', 'alert');
  browserContainer.appendChild(pathNoteEl);

  browserHeadEl = document.createElement('div');
  browserHeadEl.className = 'file-browser-head';
  browserContainer.appendChild(browserHeadEl);
  const browserListEl = document.createElement('div');
  browserListEl.className = 'file-browser-list';
  browserContainer.appendChild(browserListEl);
  const browserFootEl = document.createElement('div');
  browserFootEl.className = 'file-browser-foot';
  browserContainer.appendChild(browserFootEl);

  folderList = window.FileBrowser.createFileBrowser({
    listEl: browserListEl,
    footEl: browserFootEl,
    headEl: browserHeadEl,
    document,
    platform: window.api.platform,
    storage: localStorage,
    list: (root, path) => window.api.listProjectDirectory(root, path),
    isCurrent: tab => {
      const state = filePanelState.get(currentPanelSessionId);
      return !!state && isOnScreen(state, tab);
    },
    openDir: (root, path) => openFolderInPanel(currentPanelSessionId, path ? below(root, path) : root),
    openAbove: folder => openFolderInPanel(currentPanelSessionId, folder),
    openFile: openListedFile,
    openOutside: filePath => window.FileMenu.openOrWhy(filePath),
    showInFolder: filePath => window.FileMenu.show(filePath),
    menu: showEntryMenu,
    leave: focusTerminal,
    openPath: lastShownFile,
    isBusy: () => window.PanelByHand.busy(),
  });
  folderPath = window.FolderPath.createPathField({
    document, platform: window.api.platform, pathEl: browserToolbar.pathEl, noteEl: pathNoteEl,
    folder: () => folderOf(folderOnScreen()), go: goToPath, leave: () => folderList.focus(),
  });
  window.PanelByHand.bind({
    list: folderList, listEl: browserListEl, openFile: openListedFile,
    place: () => { const tab = folderOnScreen(); return tab && { root: tab.root, path: tab.path }; },
    home: () => sessionProjectPath(currentPanelSessionId),
  });
  // With the key on the button the keyboard stays there, to go up further.
  browserToolbar.upBtn.addEventListener('click', event => { folderList.goUp(); if (!event.detail) browserToolbar.upBtn.focus(); });
  browserToolbar.homeBtn.addEventListener('click', event => pickRoot(event, currentPanelSessionId, sessionRoots(currentPanelSessionId), sessionProjectPath(currentPanelSessionId)));
  browserContainer.addEventListener('keydown', folderKeys);
  window.api.onFolderOnScreenChanged?.(folder => { if (folder === lookedAt) folderList.refresh(); });
  // Nobody sees the list of a hidden window. It is read again when it is seen.
  document.addEventListener('visibilitychange', () => { if (lookAtFolder() && !document.hidden) folderList.refresh(); });
  window.FindInFiles.onFindKey(browserContainer, () => shownFinder?.focus());
  window.FindInFiles.onReplaceKey(browserContainer, () => shownFinder?.replace());

  // ── Diff-specific UI ──
  const diffContainer = document.createElement('div');
  diffContainer.id = 'file-panel-diff';
  diffContainer.style.display = 'none';
  filePanelContentEl.appendChild(diffContainer);

  // The toolbar of the other two views; what only a diff has is in its menu (diffItems).
  diffToolbar = createPanelToolbar();
  diffContainer.appendChild(diffToolbar.el);

  diffFollow = createDiffFollow({ redraw: (tab) => { dropDiffView(tab); renderPanel(); } });
  diffContainer.appendChild(diffFollow.el);

  diffBodyEl = document.createElement('div');
  diffBodyEl.id = 'file-panel-body';
  diffContainer.appendChild(diffBodyEl);

  diffActionsEl = document.createElement('div');
  diffActionsEl.id = 'file-panel-actions';
  diffActionsEl.style.display = 'none';
  diffContainer.appendChild(diffActionsEl);

  terminalSplitEl.appendChild(filePanelEl);
  terminalArea.appendChild(terminalSplitEl);

  wireIpcListeners();
  setupPanelResizeHandle();
  setupHistoryInput();
  setupFindInput();
  watchCrumbWidths(fpViewerPanel.toolbar, messageToolbar, browserToolbar, diffToolbar);
  addMcpToggle();
}

/** The toolbar of the two views that are not the ViewerPanel's. */
function createPanelToolbar(extra) {
  const toolbar = window.createViewerToolbar({ back: true, forward: true, close: true, more: true, ...extra });
  toolbar.backBtn.addEventListener('click', () => navigate('back'));
  toolbar.forwardBtn.addEventListener('click', () => navigate('forward'));
  toolbar.closeBtn.addEventListener('click', handleClose);
  toolbar.moreBtn.addEventListener('click', () => showPanelMenu(toolbar.moreBtn));
  return toolbar;
}

// ── Menus ───────────────────────────────────────────────────────────

/** The menu of the "..." button, for the file or the folder on screen. */
function showPanelMenu(anchor, before = []) {
  const tab = filePanelState.get(currentPanelSessionId)?.tabs.active;
  const recent = { label: 'Recent files…', isRare: true, hint: AppKeys.label('recent-files'),
    onClick: () => window.RecentFiles.toggle() };
  if (tab?.type === 'diff' && !tab.filePath) return showContextMenu(diffItems(tab), { anchor });
  if (tab) return showTabMenu(tab, { anchor }, [...(tab.type === 'diff' ? diffItems(tab) : before), recent]);
}

/** In the words and the order of the Changes view (git-changes-view.js). */
const diffItems = (tab) => [
  window.ViewMenu.dot('Inline', diffMode === 'inline', () => setDiffMode('inline')),
  window.ViewMenu.dot('Side by side', diffMode !== 'inline', () => setDiffMode('side-by-side')),
  ...(tab.filePath && tab.editorView ? [{ label: 'Save changes', icon: window.ICONS.save(14), title: 'Write the text of this diff into the file, without an answer to the session', onClick: handleDiffSave }] : []),
];

function showTabMenu(tab, position, before = [], after = []) {
  const roots = sessionRoots(currentPanelSessionId);
  const onScreen = tab === filePanelState.get(currentPanelSessionId).tabs.active;
  if (tab.type !== 'folder') return window.FileMenu.showFileMenu(tab.filePath, position, { roots, before, beside: window.FileToPrompt.items(currentPanelSessionId, tab.filePath, onScreen && tab.type === 'file' && !tab.dirty ? fpViewerPanel : null).concat(window.FileSessions.item(tab.filePath, position)), after, line: !onScreen ? null : tab.type === 'diff' ? window.FileMenu.lineInView(tab.editorView?.b || tab.editorView) : fpViewerPanel.lineInView() });
  return showContextMenu([
    ...before, before.length ? { sep: true } : null,
    // What is done in the list, when it is the list one sees.
    ...(onScreen ? [...window.PanelByHand.menuRows(null).make, { sep: true }, ...listItems(), { sep: true }] : []),
    ...folderItems(folderOf(tab), roots),
    after.length ? { sep: true } : null, ...after,
  ], position);
}

const FILE_MANAGER = { win32: 'Explorer', darwin: 'Finder' }[window.api.platform] || 'the file manager';

/** Where a folder goes from here, and its path. */
const folderItems = (folder, roots, label = 'Open folder') => [
  { label, icon: window.ICONS.outside(14), onClick: () => window.FileMenu.openFolder(folder) },
  { label: 'New session here', icon: window.ICONS.claude(14), onClick: () => startSessionIn(folder) },
  ...window.FileToPrompt.items(currentPanelSessionId, folder),
  { sep: true },
  ...window.FileMenu.copyItems(folder, roots),
];

const listItems = () => [
  { label: 'Sort by', submenu: window.FileBrowser.COLUMNS.map(([id, label]) => window.ViewMenu.dot(label, folderList.sort().by === id, () => folderList.sortBy(id))) },
  { label: 'Go to a path…', hint: window.api.platform === 'darwin' ? 'Cmd+L' : 'Ctrl+L', onClick: () => folderPath.open() },
  { label: 'Refresh', icon: window.ICONS.refresh(14), hint: 'F5', onClick: () => folderList.refresh() },
];

/** The menu of a row of the folder list; beside the rows, that of the folder. */
function showEntryMenu(entry, position) {
  const tab = folderOnScreen();
  if (!tab) return null;
  if (!entry) return showTabMenu(tab, position);
  const roots = sessionRoots(currentPanelSessionId);
  const path = below(tab.root, entry.relativePath);
  const { make, change, end } = window.PanelByHand.menuRows(entry);
  const byHand = [{ label: 'New', submenu: make }, ...change, ...end];
  const open = { label: 'Open', onClick: () => folderList.open(entry) };
  if (entry.type === 'directory') return showContextMenu([open, ...folderItems(path, roots, `Open in ${FILE_MANAGER}`), { sep: true }, ...byHand], position);
  return window.FileMenu.showFileMenu(path, position, {
    roots, before: entry.viewable || entry.isLong || entry.isLink ? [open] : [], after: byHand,
    beside: [...window.FileToPrompt.items(currentPanelSessionId, path), window.FileSessions.item(path, position)],
  });
}

function startSessionIn(folder) {
  return launchInView(async () => {
    const target = { projectPath: folder };
    await launchNewSession(target, await resolveDefaultSessionOptions(target));
  });
}

/** What only a tab of the strip has. */
function closeItems(tab) {
  const others = filePanelState.get(currentPanelSessionId).tabs.tabs
    // Neither unsaved text nor an unanswered diff goes away in passing.
    .filter(one => one !== tab && !one.dirty && !isUnanswered(one));
  return [
    { label: 'Close', icon: window.ICONS.close(14), onClick: () => closeTab(tab) },
    { label: 'Close the others', disabled: !others.length, onClick: async () => { for (const one of others) await closeTab(one); } },
  ];
}

// A link in a previewed file opens as a terminal link does, in a tab of its own.
function openLinkInPanel(target) {
  return openFileInPanel(currentPanelSessionId, target.filePath, target);
}

// ── Handlers ────────────────────────────────────────────────────────

// One that was accepted a moment ago is answered as soon as its file was looked at.
const isUnanswered = tab => tab.type === 'diff' && !tab.resolved && !tab.asking;

function answerDiff(tab, action, content = null, sessionId = currentPanelSessionId) {
  tab.resolved = true;
  window.api.mcpDiffResponse(sessionId, tab.diffId, action, content);
}

function handleClose() {
  const state = filePanelState.get(currentPanelSessionId);
  if (!state) return;
  markShown();
  // Every one of them, not only the one on screen: the CLI must not wait for an
  // answer to something out of sight.
  for (const tab of state.tabs.tabs.filter(isUnanswered)) answerDiff(tab, 'reject');
  state.tabs.hide();
  renderAfterClose();
}

/** The keyboard was in the panel, and the panel is gone: it goes to the terminal. */
function renderAfterClose() {
  const focused = filePanelEl.contains(document.activeElement);
  renderPanel();
  if (!focused || filePanelEl.classList.contains('open')) return;
  ignoreHeldKey();
  focusTerminal();
}

async function closeTab(tab) {
  const state = filePanelState.get(currentPanelSessionId);
  if (!state) return;
  markShown();
  if (tab.type === 'file' && tab.dirty) {
    window.keepUnsavedTexts?.();
    const question = `The text is there when you open the file here again${window.isTextKept?.(tab.filePath) ? '' : ', until this window is closed'}.`;
    if (!await confirmDialog(question, { title: `Close “${basename(tab.filePath)}” without saving?`, confirm: 'Close the file' })) return;
  }
  if (!state.tabs.tabs.includes(tab)) return;
  if (isUnanswered(tab)) answerDiff(tab, 'reject');
  state.tabs.close(tab);
  renderAfterClose();
}

function activateTab(tab) {
  const state = filePanelState.get(currentPanelSessionId);
  if (!state) return;
  markShown();
  state.tabs.activate(tab);
  renderPanel();
}

// ── Back and Forward ────────────────────────────────────────────────

function historyState() {
  const tabs = filePanelState.get(currentPanelSessionId)?.tabs;
  return { back: !!tabs?.canBack(), forward: !!tabs?.canForward(), folder: !!sessionProjectPath(currentPanelSessionId) };
}

function navigate(direction) {
  const state = filePanelState.get(currentPanelSessionId);
  if (!state?.tabs.visible) return;
  const focused = filePanelEl.contains(document.activeElement);
  markShown();
  if (!state.tabs[direction]()) return;
  renderPanel();
  if (focused && state.tabs.active?.type === 'folder') focusFolder(state);
  // The element that had the focus may be gone, or hidden with the view it belongs to; the panel keeps it.
  else if (focused && (!filePanelEl.contains(document.activeElement) || document.activeElement.getClientRects?.().length === 0)) filePanelEl.focus();
}

function setupHistoryInput() {
  // Capture: the editor binds Alt+Left, and the terminal would send it on.
  document.addEventListener('keydown', (e) => {
    // anywhere: with the pointer over the panel also what a terminal or an editor would take.
    const direction = { back: 'back', forward: 'forward' }[AppKeys.actionOf(e, { anywhere: true })];
    if (!direction) return;
    if (!filePanelState.get(currentPanelSessionId)?.tabs.visible) return;
    if (!filePanelEl.contains(document.activeElement) && !filePanelEl.matches(':hover')) return;
    e.preventDefault();
    e.stopPropagation();
    navigate(direction);
  }, true);

  // The mouse's back and forward buttons.
  filePanelEl.addEventListener('mousedown', (e) => { if (e.button === 3 || e.button === 4) e.preventDefault(); });
  filePanelEl.addEventListener('mouseup', (e) => {
    if (e.button !== 3 && e.button !== 4) return;
    e.preventDefault();
    navigate(e.button === 3 ? 'back' : 'forward');
  });
}

// ── Tab strip scrolling ─────────────────────────────────────────────

const WHEEL_LINE_PX = 24;

// The wheel moves the strip, and an end with more tabs behind it is faded
// (style.css).
function setupStripScroll() {
  panelStripEl.addEventListener('wheel', (e) => {
    const sideways = Math.abs(e.deltaX) > Math.abs(e.deltaY);
    if (sideways || e.ctrlKey || e.shiftKey || !(panelStripEl.scrollWidth > panelStripEl.clientWidth)) return;
    e.preventDefault();
    panelStripEl.scrollLeft += e.deltaMode ? e.deltaY * WHEEL_LINE_PX : e.deltaY;
  }, { passive: false });
  panelStripEl.addEventListener('scroll', markStripEnds, { passive: true });
  if (window.ResizeObserver) new window.ResizeObserver(markStripEnds).observe(panelStripEl);
}

function markStripEnds() {
  const { scrollLeft, clientWidth, scrollWidth } = panelStripEl;
  panelStripEl.classList.toggle('more-left', scrollLeft > 1);
  panelStripEl.classList.toggle('more-right', scrollLeft + clientWidth < scrollWidth - 1);
}

// ── Find ────────────────────────────────────────────────────────────

// For the focus on the panel itself: the views take Ctrl+F on their own. Escape
// is the way back to the terminal, when nothing in the panel had a use for it.
function setupFindInput() {
  filePanelEl.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !e.defaultPrevented && !e.repeat && !e.isComposing) {
      e.preventDefault();
      // Held, it would interrupt the session.
      ignoreHeldKey();
      focusTerminal();
      return;
    }
    if (e.key === 'F7' && !e.defaultPrevented && !e.ctrlKey && !e.altKey && !e.metaKey) {
      const diff = filePanelState.get(currentPanelSessionId)?.tabs.active;
      if (diff?.type !== 'diff' || !diff.editorView) return;
      e.preventDefault();
      window.cmGoToChange?.(diff.editorView.b || diff.editorView, e.shiftKey ? -1 : 1);
      return;
    }
    const mod = window.api.platform === 'darwin' ? e.metaKey : e.ctrlKey;
    if (e.defaultPrevented || !mod || e.shiftKey || e.altKey || e.key?.toLowerCase() !== 'f') return;
    const tab = filePanelState.get(currentPanelSessionId)?.tabs.active;
    if (shownTab) fpViewerPanel.find();
    else if (tab?.type === 'diff' && tab.editorView) window.cmOpenSearch?.(tab.editorView.b || tab.editorView);
    else return;
    e.preventDefault();
  });
}

// ── Find in the files of the folder (find-in-files.js) ──────────────

let shownFinder = null;

/** The field of a session, with what it has found. */
function finderOf(state) {
  return state.finder ||= window.FindInFiles.create({
    document,
    open: (path, place) => openFound(state, path, place),
    leave: () => folderList.focus(),
    // Above a file: the file gets the height back, and the keyboard.
    onClear: () => {
      const above = !!state.tabs.active?.fromFinder;
      for (const tab of state.tabs.tabs) tab.fromFinder = false;
      if (!above) return;
      renderPanel();
      focusPanel();
    },
  });
}

/** A file from the list. The list stays above it, and the keyboard in the list. */
function openFound(state, path, place) {
  openProjectFile(currentPanelSessionId, state.finder.folder, path, { asText: !!place, target: place ? { ...place, focus: false } : undefined, fromFinder: true });
}

function dropFinder(state) {
  if (!state?.finder) return;
  if (shownFinder === state.finder) shownFinder = null;
  state.finder.dispose();
  state.finder = null;
}

/** Over the folder list, and over a file that was opened from what it found. */
function showFinder(state, tab) {
  let next = null;
  if (tab?.type === 'folder') {
    next = finderOf(state);
    next.setFolder(tab.root);
    next.mount(document.getElementById('file-panel-browser'), browserHeadEl);
  } else if (tab?.fromFinder && state.finder) {
    next = state.finder;
    next.mount(filePanelContentEl, filePanelContentEl.firstChild);
  }
  if (shownFinder !== next) shownFinder?.unmount();
  shownFinder = next;
  next?.setVisible(true);
}

// ── Breadcrumb ──────────────────────────────────────────────────────

/** The launch folder and the other folders main names for the session. */
function sessionRoots(sessionId) {
  const launch = sessionProjectPath(sessionId);
  const others = (filePanelState.get(sessionId)?.roots || []).filter(root => root.path !== launch);
  return [...(launch ? [{ path: launch, label: 'Launch folder' }] : []), ...others];
}

// Asked for on each open: the session's folder moves as it works.
async function loadRoots(sessionId) {
  const state = filePanelState.get(sessionId);
  if (!state || !window.api.getSessionFileRoots) return;
  const request = state.rootsRequest = (state.rootsRequest || 0) + 1;
  let roots;
  try { roots = await window.api.getSessionFileRoots(sessionId); } catch { return; }
  if (request !== state.rootsRequest || !Array.isArray(roots)) return;
  if (JSON.stringify(roots) === JSON.stringify(state.roots || [])) return;
  state.roots = roots;
  if (filePanelState.get(currentPanelSessionId) === state) redrawPaths();
}

function redrawPaths() {
  const tab = filePanelState.get(currentPanelSessionId)?.tabs.active;
  if (!tab) return;
  if (shownTab === tab) fpViewerPanel.showPath();
  else if (tab.type === 'folder') showFolderPath(tab);
  else if (tab.type === 'file') showPath(messageToolbar, tab.filePath);
  else if (tab.type === 'diff' && tab.filePath) showPath(diffToolbar, tab.filePath);
}

function watchCrumbWidths(...toolbars) {
  if (!window.ResizeObserver) return;
  const observer = new window.ResizeObserver(entries => {
    for (const { target } of entries) window.FileBrowser.fitCrumbs(target);
  });
  for (const toolbar of toolbars) observer.observe(toolbar.pathEl);
}

/** A file's path in a toolbar: a breadcrumb inside the session's folders, else plain text. */
function showPath(toolbar, filePath) {
  const sessionId = currentPanelSessionId;
  const roots = sessionRoots(sessionId);
  const crumb = window.FileBrowser.breadcrumbFor(filePath, roots, window.api.platform);
  if (!crumb) toolbar.setPath(filePath);
  else drawCrumbs(toolbar, crumb, sessionId, roots);
}

/** The path of the folder list, from the drive on: every folder of it can be opened. */
function showFolderPath(tab) {
  const sessionId = currentPanelSessionId;
  const crumb = window.FileBrowser.wholePath(folderOf(tab), window.api.platform);
  if (!crumb) return browserToolbar.setPath(folderOf(tab));
  const open = folder => openFolderInPanel(sessionId, folder);
  window.FileBrowser.renderBreadcrumb(browserToolbar, crumb, {
    document,
    onFolder: open,
    onRoot: () => open(crumb.root.path),
    onMore: (event, folders) => showContextMenu(folders.map(({ name, path }) => (
      { label: name, icon: window.ICONS.folder(14), onClick: () => open(path) })), { anchor: event.currentTarget }),
  });
}

function drawCrumbs(toolbar, crumb, sessionId, roots) {
  const root = crumb.root.path;
  window.FileBrowser.renderBreadcrumb(toolbar, crumb, {
    document,
    menu: roots.length > 1,
    onFolder: path => openFileBrowser(sessionId, path, { root, focus: true }),
    onRoot: event => pickRoot(event, sessionId, roots, root),
  });
}

// With one folder the root opens it; with several it asks which.
function pickRoot(event, sessionId, roots, current) {
  const open = root => openFileBrowser(sessionId, '', { root, focus: true });
  if (roots.length < 2 || typeof showContextMenu !== 'function') return open(current);
  const anchor = event.currentTarget;
  const menu = showContextMenu([
    { head: 'List the files of' },
    // Filled below: a path goes in as text, never as markup.
    ...roots.map(root => ({ label: ' ', hint: ' ', onClick: () => open(root.path) })),
  ], { anchor });
  // Long paths are cut on the left, as in the chooser of a file name.
  menu.classList.add('file-choice-menu');
  [...menu.querySelectorAll('.ctx-item')].forEach((row, i) => {
    const path = document.createElement('bdi');
    path.dir = 'ltr';
    path.textContent = roots[i].path;
    row.querySelector('.ctx-label').replaceChildren(path);
    row.querySelector('.ctx-hint').textContent = roots[i].label || '';
    row.title = roots[i].path;
  });
  // Again, now that it has its width.
  if (typeof placeMenu === 'function') placeMenu(menu, { anchor });
}

// ── Diff toolbar ────────────────────────────────────────────────────

/** Main keeps what was changed in an open diff, for the page that shows the session next. */
function sendDraft(tab, draft) {
  // Looked up now: the session's id can have changed since the diff was drawn,
  // and another session can be on screen.
  for (const [sessionId, state] of filePanelState) {
    if (state.tabs.tabs.includes(tab)) window.api.mcpDiffDraft(sessionId, tab.diffId, draft);
  }
}

/** Take a diff's editor away. What was changed in it is kept, and main is told. */
function dropDiffView(tab) {
  if (!tab.editorView) return;
  tab.lookForDraft();
  tab.draft = DiffDraft.diffText(tab);
  tab.editorView.destroy();
  tab.editorView = null;
}

async function handleDiffSave() {
  const tab = filePanelState.get(currentPanelSessionId)?.tabs.active;
  if (!tab || tab.type !== 'diff' || !tab.filePath) return;

  const content = DiffDraft.diffText(tab);
  if (content == null) return;

  // The left side of the diff is the file as it was when the diff came in.
  let result = await window.api.saveFileForPanel(tab.filePath, content, tab.savedContent ?? tab.oldContent);
  if (result.code === 'CONFLICT') {
    if (tab.keptOver !== result.disk && !await diffFollow.mayReplace(tab, result.disk)) return;
    result = await window.api.saveFileForPanel(tab.filePath, content, result.disk);
  }
  if (!result.ok) {
    alert('Not saved. Your text is still here. ' + (result.error || 'The file could not be written.'));
    return;
  }
  tab.savedContent = content;
  showStatusNote({ key: 'diff-saved', ms: 5000, text: `${basename(tab.filePath)} is saved.` });
}

function setDiffMode(mode) {
  if (diffMode === mode) return;
  diffMode = mode;
  localStorage.setItem(DIFF_MODE_KEY, diffMode);
  renderPanel();
}

// ── IPC Wiring ──────────────────────────────────────────────────────

function wireIpcListeners() {
  window.api.onMcpOpenDiff((sessionId, diffId, data) => {
    openDiffTab(sessionId, diffId, data);
  });

  window.api.onMcpOpenFile((sessionId, data) => {
    openFileTab(sessionId, data);
  });

  window.api.onMcpCloseAllDiffs((sessionId) => {
    closeAllDiffs(sessionId);
  });

  window.api.onMcpLost((sessionId, lost) => {
    getSessionState(sessionId).mcpLost = lost;
    if (currentPanelSessionId === sessionId) updateMcpIndicator();
  });

  window.api.onMcpCloseTab((sessionId, diffId) => {
    closeDiffByDiffId(sessionId, diffId);
  });

  // A line in a window nobody sees would run out unread.
  document.addEventListener('visibilitychange', () => { if (document.hidden) holdClaudeLine(); else sayClaudeFile(); });
}

// ── Session State Helpers ───────────────────────────────────────────

function getSessionState(sessionId) {
  if (!filePanelState.has(sessionId)) {
    filePanelState.set(sessionId, {
      tabs: createPanelTabs({ foldCase: window.api.platform === 'win32', onRemove: disposeTab }),
      mcpActive: false,
    });
  }
  return filePanelState.get(sessionId);
}

/** leftId: the conversation its terminal went on from by /resume. A lost link is of the terminal, and goes along. */
function setSessionMcpActive(sessionId, active, leftId = null) {
  const state = getSessionState(sessionId);
  state.mcpActive = active;
  const left = leftId && filePanelState.get(leftId);
  if (left) { state.mcpLost = left.mcpLost; left.mcpLost = false; }
  if (currentPanelSessionId === sessionId) updateMcpIndicator();
}

function rekeyFilePanelState(oldId, newId) {
  const state = filePanelState.get(oldId);
  if (!state) return;
  filePanelState.delete(oldId);
  filePanelState.set(newId, state);
  window.RecentFiles.rekey(oldId, newId);
  // app.js makes the new id the active one before it calls this.
  if (currentPanelSessionId === oldId || currentPanelSessionId === newId) switchPanel(newId);
}

// ── Tab Operations ──────────────────────────────────────────────────

/** Note on the session's tabs whether they have edits, before the model is asked. A
 *  save can end after its tab was left. */
function markShown() {
  if (shownTab) shownTab.dirty = fpViewerPanel.isDirty();
  for (const tab of filePanelState.get(currentPanelSessionId)?.tabs.tabs || []) {
    if (tab.snapshot) tab.dirty = unsavedIn(tab.snapshot) !== null;
  }
}

/** Take the file off the viewer, keeping what is needed to put it back. */
function leaveShown() {
  const tab = shownTab;
  if (!tab) return;
  markShown();
  shownTab = null;
  // An image or a PDF keeps only its path, and is read again.
  const snapshot = fpViewerPanel.snapshot();
  tab.snapshot = snapshot?.state && (tab.dirty || !tab.released) ? snapshot : null;
  fpViewerPanel.destroy({ discard: true });
}

/**
 * The session's terminal is gone. Its tabs stay for when it is opened again, but
 * a file without edits keeps only its path: the text and the undo history of
 * every closed session would add up while the window lives.
 */
function releaseFilePanel(sessionId) {
  const state = filePanelState.get(sessionId);
  if (state) state.mcpLost = false; // it can come back while another window shows it. Main says it again to the one that opens it
  if (state?.finder && state.finder !== shownFinder) dropFinder(state);
  for (const tab of filePanelState.get(sessionId)?.tabs.tabs || []) {
    if (tab.type !== 'file') continue;
    tab.released = true;
    if (tab !== shownTab && !tab.dirty) tab.snapshot = null;
  }
}

/** The session is gone for good, and its tabs with it (app.js forgetGoneSessions). */
function forgetFilePanel(sessionId) {
  for (const tab of filePanelState.get(sessionId)?.tabs.tabs || []) {
    tab.closed = true;
    disposeTab(tab);
  }
  dropFinder(filePanelState.get(sessionId));
  filePanelState.delete(sessionId);
}

/** A tab the model removed. Unsaved text in it waits in the viewer for the file. */
function disposeTab(tab) {
  if (tab.type === 'diff') dropDiffView(tab);
  if (tab.snapshot) fpViewerPanel.keepDraft(tab.snapshot);
  if (shownTab === tab) {
    shownTab = null;
    fpViewerPanel.destroy();
  }
}

/**
 * Files were renamed: `newPath(filePath)` is where one is now. The viewer's own
 * paths are the caller's part (file-renames.js), which then calls renderPanel()
 * if this answers true: a tab of the session on screen moved, or the folder list
 * is on screen, whose rows may have the old name.
 */
function moveTabs(newPath) {
  const current = filePanelState.get(currentPanelSessionId);
  let redraw = !!current?.tabs.visible && current.tabs.active?.type === 'folder';
  for (const state of filePanelState.values()) {
    for (const tab of state.tabs.tabs) {
      if (!tab.filePath || newPath(tab.filePath) === tab.filePath) continue;
      if (tab.snapshot) moveSnapshot(tab.snapshot, newPath);
      // What is being read, or was read through the project's list, is at the old path.
      tab.read = null;
      tab.error = null;
      tab.loading = false;
      tab.request = (tab.request || 0) + 1;
    }
    if (state.tabs.rename(newPath) && state === current) redraw = true;
  }
  window.RecentFiles.rename(newPath);
  return redraw;
}

function handleDirtyChange(dirty) {
  if (!shownTab || !!shownTab.dirty === dirty) return;
  shownTab.dirty = dirty;
  const state = filePanelState.get(currentPanelSessionId);
  if (state) renderTabStrip(state);
}

function openDiffTab(sessionId, diffId, data) {
  const state = getSessionState(sessionId);
  markShown();
  state.tabs.openDiff({
    label: data.tabName || basename(data.oldFilePath),
    filePath: data.oldFilePath,
    diffId,
    oldContent: data.oldContent,
    newContent: data.newContent,
    // What the user had made of it in a page that is gone (diff-draft.js).
    draft: data.draft,
    resolved: false,
    editorView: null,
  });
  if (currentPanelSessionId === sessionId) renderPanel();
}

// A file Claude opens. The pushed `content` is not used: it is '' when main could
// not read the file, and an image or a PDF is not text. The path is read like any
// other, but as text where it is that, so that an HTML page can be edited too.
// The user may be typing somewhere else, so the keyboard stays there.
//
// Nobody asked for it: the panel does not open over what is read, and another file in it
// stays. The file has a tab, and the status bar says so for a while: at once, or when the user
// comes to its session and the window can be seen. The line does not say which session it
// means, so it goes with its session, and is there again with it.
const CLAUDE_FILE_MS = 20000;
let claudeLine = null; // { state, file } of the line that was said last
function openFileTab(sessionId, data) {
  const target = data.startText ? { text: data.startText, endText: data.endText, focus: false } : undefined;
  const state = getSessionState(sessionId);
  const tab = state.tabs.addFile(data.filePath, { asText: true });
  if (state.tabs.visible && state.tabs.active === tab) { openFile(sessionId, data.filePath, { target, asText: true }); return; }
  // The place is on the tab too: a click there or on Files opens the file without the line.
  if (target) tab.target = target;
  tab.toSay = true;
  state.unsaid = { tab, target };
  if (currentPanelSessionId !== sessionId) return;
  if (state.tabs.visible) renderTabStrip(state);
  sayClaudeFile();
}

/** Say the file Claude opened last in the session on screen, if nobody has seen it or been told. */
function sayClaudeFile() {
  const state = filePanelState.get(currentPanelSessionId);
  const file = state?.unsaid;
  if (!file || document.hidden) return;
  state.unsaid = null;
  if (file.tab.closed || !file.tab.toSay) return;
  claudeLine = { state, file };
  showStatusNote({
    key: 'claude-file', text: `Claude opened ${basename(file.tab.filePath)}`, ms: CLAUDE_FILE_MS, behind: true,
    // The session can have a new id by now.
    action: {
      label: 'Show',
      run: () => {
        if (filePanelState.get(currentPanelSessionId) !== state) return;
        const isCovered = filePanelEl.offsetParent === null; // by Settings or another page, over the terminal and the panel
        if (isCovered) showTerminalArea(currentPanelSessionId);
        openFile(currentPanelSessionId, file.tab.filePath, { target: file.target, asText: true });
        if (isCovered) focusTerminal();
      },
    },
  });
}

/** Take the line away while it is still up, and keep it for when it can be read again. */
function holdClaudeLine() {
  if (claudeLine && clearStatusNote('claude-file')) claudeLine.state.unsaid = claudeLine.file;
  claudeLine = null;
}

/**
 * Show a file's tab, making it if there is none. `read` replaces the plain read
 * by path, `asText` asks that read for the source of a page, `fromFinder` keeps
 * the list of what was found above it; the promise is for the read, when one was
 * needed.
 */
function openFile(sessionId, filePath, { target, read, asText, fromFinder = false } = {}) {
  const state = getSessionState(sessionId);
  markShown();
  const tab = state.tabs.openFile(filePath, read ? { read } : undefined);
  // Where to land: { line, column } from a terminal link, for one showing.
  if (target) tab.target = target;
  tab.fromFinder = fromFinder;
  tab.error = null;
  if (asText && !tab.asText) {
    // What is shown or being read may be the page. Text that is open stays.
    Object.assign(tab, { asText, read: read || null, loading: false });
    if (shownTab === tab && !fpViewerPanel.showsText()) leaveShown();
  }
  if (currentPanelSessionId === sessionId) renderPanel();
  loadRoots(sessionId);
  return tab.loading ? tab.pending : undefined;
}

/**
 * Shows a file of the session on screen with text added at its end, not saved, and the keyboard
 * behind it. Answers whether it is there: not when the file cannot be edited, or the user has
 * gone on to something else meanwhile.
 */
async function openFileToAdd(sessionId, filePath, text) {
  await openFile(sessionId, filePath, { target: { line: 1 }, asText: true });
  const isShown = currentPanelSessionId === sessionId && shownTab && fpViewerPanel.filePath === filePath;
  return !!isShown && fpViewerPanel.addAtEnd(text);
}

function takeTarget(tab) {
  const { target } = tab;
  tab.target = null;
  return target || undefined;
}

/** Whether the tab is what the panel shows now. */
function isOnScreen(state, tab) {
  return filePanelState.get(currentPanelSessionId) === state && state.tabs.visible && state.tabs.active === tab;
}

/**
 * A file with a place to go to takes the keyboard. When it comes late, the user may
 * be in the middle of a sentence to the session, whose rest would go into the file.
 * Answers what ends the listening and says whether something was typed in a field.
 */
function hearTyping() {
  let typed = false;
  const hear = (e) => {
    // Ctrl and Alt together are AltGr, which types.
    if (e.key.length === 1 && e.ctrlKey === e.altKey && !e.metaKey && e.target.closest?.('input, textarea')) typed = true;
  };
  document.addEventListener('keydown', hear, true);
  return () => {
    document.removeEventListener('keydown', hear, true);
    return typed;
  };
}

function loadTab(state, tab) {
  const request = tab.request = (tab.request || 0) + 1;
  tab.loading = true;
  const typedElsewhere = hearTyping();
  tab.pending = (async () => {
    let result;
    try { result = await readWithEditor(tab.read ? tab.read() : window.api.readFileForPanel(tab.filePath, { asText: !!tab.asText }), messageBodyEl); }
    catch (err) { result = { ok: false, error: err.message }; }
    const typed = typedElsewhere();
    if (request !== tab.request) return;
    if (typed && tab.target) tab.target = { ...tab.target, focus: false };
    tab.loading = false;
    if (!tab.closed) showLoaded(state, tab, result);
  })();
  return tab.pending;
}

function showLoaded(state, tab, result) {
  // PREVIEW_UNAVAILABLE means "a real file, just not one we can show": a
  // placeholder, not a failure.
  const unavailable = !result.ok && result.code === 'PREVIEW_UNAVAILABLE';
  if (!result.ok && !unavailable) {
    // Deleted, with text that was typed in it and never saved.
    if ((result.code === 'ENOENT' || /^ENOENT\b/.test(result.error || '')) && isOnScreen(state, tab) && fpViewerPanel.holdsUnsaved(tab.filePath)) {
      shownTab = tab;
      showView('file-panel-viewer');
      fpViewerPanel.openKept(basename(tab.filePath), tab.filePath);
      renderTabStrip(state);
      return;
    }
    tab.error = result.error || 'The file could not be read.';
    if (isOnScreen(state, tab)) renderPanel();
    return;
  }
  if (result.filePath) {
    const kept = state.tabs.settlePath(tab, result.filePath);
    if (kept !== tab) {
      kept.target = tab.target || kept.target;
      if (isOnScreen(state, kept)) renderPanel();
      return;
    }
  }
  // Not on screen any more: it is read again when it is next shown.
  if (!isOnScreen(state, tab)) return;
  const { ok, content, filePath: _filePath, error, code: _code, ...preview } = result;
  shownTab = tab;
  window.RecentFiles.note(currentPanelSessionId, tab.filePath);
  showView('file-panel-viewer');
  fpViewerPanel.open(basename(tab.filePath), tab.filePath, content || '', {
    ...preview,
    ...(ok ? {} : { unavailable: error }),
    asText: tab.asText,
    target: takeTarget(tab),
  });
  renderTabStrip(state);
}

/**
 * Open an absolute path in the panel.
 *
 * @param {string} sessionId
 * @param {string} filePath  absolute
 * @param {Object} [target]  { line, column } — where to put the cursor. The
 *   terminal link provider passes its resolved target here as the third
 *   argument (public/terminal-links.js:121), which is how a click on
 *   `main.js:523` lands on line 523 instead of at the top of the file.
 */
async function openFileInPanel(sessionId, filePath, target) {
  if (target?.directory) return openFolderInPanel(sessionId, filePath, { focus: target.focus !== false });
  const outside = window.FileMenu?.openedOutside(filePath);
  if (outside) return outside;
  await openFile(sessionId, filePath, { target });
}

// ── Project File Browser ────────────────────────────────────────────
//
// The root is one of the session's folders, or the folder itself when it is in
// none of them, and every path crossing IPC is RELATIVE to it. project-files.js
// resolves and re-checks it against that root (resolveProjectEntry), so a `..`
// or a symlink out of the tree is refused in the main process rather than
// trusted from here.

/**
 * The project root for a session, or '' if it has none yet.
 *
 * try/catch rather than `typeof sessionMap === 'undefined'`: sessionMap is a
 * top-level `const` in app.js (app.js:902), and `typeof` on a const still in
 * its temporal dead zone THROWS a ReferenceError instead of answering
 * 'undefined'. Today initFilePanel() is invoked at app.js:1837, below that
 * declaration, so the window never opens — but that is a fact about the line
 * order of a file this one does not own.
 */
function sessionProjectPath(sessionId) {
  if (window.FolderPage?.folderOfPanel(sessionId)) return window.FolderPage.folderOfPanel(sessionId);
  try {
    const session = sessionMap.get(sessionId);
    return (session && session.projectPath) || '';
  } catch {
    return '';
  }
}

function openFileBrowser(sessionId, relativePath = '', { root, focus } = {}) {
  const projectPath = root || sessionProjectPath(sessionId);
  if (!projectPath) return;

  const state = getSessionState(sessionId);
  markShown();
  state.tabs.openFolder({ root: projectPath, path: relativePath });
  if (currentPanelSessionId === sessionId) {
    renderPanel();
    if (focus) focusFolder(state);
  }
  loadRoots(sessionId);
}

/** List an absolute folder: below the session's folder that holds it, else on its own. */
function openFolderInPanel(sessionId, folder, { focus = true } = {}) {
  const crumb = window.FileBrowser.breadcrumbFor(folder, sessionRoots(sessionId), window.api.platform);
  openFileBrowser(sessionId, crumb?.segments.at(-1)?.path || '', { root: crumb ? crumb.root.path : folder, focus });
}

const folderOf = tab => (tab ? (tab.path ? below(tab.root, tab.path) : tab.root) : '');

/** The tab of the folder list, when that is what the panel shows. */
function folderOnScreen() {
  const tabs = filePanelState.get(currentPanelSessionId)?.tabs;
  return tabs?.visible && tabs.active?.type === 'folder' ? tabs.active : null;
}

let lookedAt = null;

/** Main says when something in the folder on screen changes (folder-look.js). Answers that folder. */
function lookAtFolder() {
  const folder = document.hidden ? null : folderOf(folderOnScreen()) || null;
  if (folder !== lookedAt) window.api.folderOnScreen?.(folder);
  lookedAt = folder;
  return folder;
}

/** What the folder list does with the keyboard anywhere in it, also on a button. */
function folderKeys(event) {
  const mod = window.api.platform === 'darwin' ? event.metaKey : event.ctrlKey;
  if (event.defaultPrevented || event.shiftKey) return;
  if (event.altKey && !mod && event.key === 'ArrowUp') folderList.goUp();
  else if (mod && !event.altKey && event.key.toLowerCase() === 'l') folderPath.open();
  else return;
  event.preventDefault();
  event.stopPropagation();
}

function openListedFile(root, path) {
  openProjectFile(currentPanelSessionId, root, path);
  // The list is hidden now; the panel keeps the keyboard.
  filePanelEl.focus();
}

/** Opens the folder or the file of a path that was typed. Answers what is wrong with it, or null. */
async function goToPath(path) {
  const sessionId = currentPanelSessionId;
  let answer;
  try { answer = await window.api.listProjectDirectory(path, ''); } catch (err) { answer = { ok: false, error: err.message }; }
  if (sessionId !== currentPanelSessionId || !folderOnScreen()) return null;
  if (answer.ok) openFolderInPanel(sessionId, path);
  else if (answer.code === 'NOT_A_FOLDER') {
    openFileInPanel(sessionId, path);
    filePanelEl.focus();
  } else return /^ENOENT\b/.test(answer.error) ? 'There is no folder or file with this path.' : answer.error;
  // Also when it is the folder that is on screen.
  folderPath.close();
  return null;
}

/** The folder of the file on screen, or the launch folder. */
function openCurrentFolder() {
  const tab = filePanelState.get(currentPanelSessionId)?.tabs.active;
  const crumb = tab?.type === 'file'
    ? window.FileBrowser.breadcrumbFor(tab.filePath, sessionRoots(currentPanelSessionId), window.api.platform) : null;
  openFileBrowser(currentPanelSessionId, crumb?.segments.at(-2)?.path || '', { root: crumb?.root.path, focus: true });
}

/** The file the panel showed last, which the list marks. */
function lastShownFile() {
  const files = filePanelState.get(currentPanelSessionId)?.tabs.tabs.filter(tab => tab.type === 'file' && !tab.unseen) || [];
  return files.sort((a, b) => b.shownAt - a.shownAt)[0]?.filePath || null;
}

/** The file the session's panel shows, or null. */
function fileOnScreen(sessionId) {
  const tabs = filePanelState.get(sessionId)?.tabs;
  return (tabs?.visible && tabs.active?.type === 'file' && tabs.active.filePath) || null;
}

/** The keyboard goes to what the panel shows, so that the arrows move in it. */
function focusPanel() {
  if (shownTab && fpViewerPanel.editorView && !fpViewerPanel.previewMode) fpViewerPanel.editorView.focus();
  else if (shownTab && fpViewerPanel.previewMode) fpViewerPanel.previewEl.focus();
  else filePanelEl.focus();
}

/** What a search has found lies over the list, which can take no keys then. */
function focusFolder(state) {
  if (state.finder?.active) state.finder.focus();
  else folderList.focus();
}

function focusTerminal() {
  const entry = typeof openSessions !== 'undefined' && openSessions.get(currentPanelSessionId);
  if (entry) focusSessionView(entry);
}

/** folder: a drive or "/" too, which end with their separator. */
const below = (folder, relativePath) => (folder.includes('\\')
  ? `${folder.replace(/\\+$/, '')}\\${relativePath.replace(/\//g, '\\')}` : `${folder.replace(/\/+$/, '')}/${relativePath}`);

// The first read goes through read-project-file, which keeps the path inside
// the project; its tab is keyed by the absolute path like any other.
function openProjectFile(sessionId, projectPath, relativePath, { asText = false, ...options } = {}) {
  return openFile(sessionId, below(projectPath, relativePath), { ...options, asText,
    read: () => window.api.readProjectFile(projectPath, relativePath, { asText }) });
}

// The CLI closed these itself, so there is nothing to answer.
function closeDiffs(sessionId, wanted) {
  const state = filePanelState.get(sessionId);
  if (!state) return;
  const diffs = state.tabs.tabs.filter(tab => tab.type === 'diff' && wanted(tab));
  if (!diffs.length) return;
  markShown();
  for (const tab of diffs) {
    tab.resolved = true;
    state.tabs.closeDiff(tab);
  }
  if (currentPanelSessionId === sessionId) renderPanel();
}

function closeAllDiffs(sessionId) {
  closeDiffs(sessionId, () => true);
}

function closeDiffByDiffId(sessionId, diffId) {
  closeDiffs(sessionId, tab => tab.diffId === diffId);
}

// ── Panel Show/Hide ─────────────────────────────────────────────────

/** The stored or wanted width, leaving the terminal its share of the split. */
function panelWidth(wanted = parseInt(localStorage.getItem(PANEL_WIDTH_KEY), 10) || DEFAULT_PANEL_WIDTH) {
  const split = (filePanelEl?.parentElement || terminalSplitEl).clientWidth; // the page of a folder has it too
  const most = split ? split - MIN_TERMINAL_WIDTH - RESIZE_HANDLE_WIDTH : Infinity;
  return Math.max(MIN_PANEL_WIDTH, Math.min(wanted, most));
}

function showPanel() {
  filePanelEl.classList.add('open');
  filePanelEl.style.width = panelWidth() + 'px';
  filePanelResizeHandle.style.display = 'block';
  refitActiveTerminal();
}

function hidePanel() {
  // Its session can leave this window while the keyboard is in the panel.
  if (filePanelEl.contains(document.activeElement)) document.activeElement.blur?.();
  filePanelEl.classList.remove('open');
  filePanelEl.style.width = '0';
  filePanelResizeHandle.style.display = 'none';
  refitActiveTerminal();
}

function switchPanel(sessionId) {
  markShown();
  if (claudeLine && claudeLine.state !== filePanelState.get(sessionId)) holdClaudeLine();
  currentPanelSessionId = sessionId;
  updateMcpIndicator();
  renderPanel();
  if (filePanelState.get(sessionId)?.tabs.visible) loadRoots(sessionId);
  sayClaudeFile();
}

function updateMcpIndicator() {
  // The Files button is only meaningful for a session that has a project
  // root to browse — a bare terminal session has none.
  if (filesToggleEl) {
    filesToggleEl.style.display = (currentPanelSessionId && sessionProjectPath(currentPanelSessionId))
      ? '' : 'none';
  }
  window.LinkAgain?.show(currentPanelSessionId, filePanelState.get(currentPanelSessionId)?.mcpLost);
}

/** For the "…" menu of the header (header-more.js), while it is on. */
function ideEmulationItems(sessionId) {
  const state = filePanelState.get(sessionId);
  if (state?.mcpLost) return window.LinkAgain?.menuItems() || [];
  if (!state?.mcpActive) return [];
  return [{
    label: 'IDE emulation', hint: 'on', title: 'Claude Code shows its diffs and files here. A click shows the setting.',
    onClick: () => viewHistory.during(() => window.SettingsFind.show('sv-mcp-emulation')),
  }];
}

// ── Panel Rendering ─────────────────────────────────────────────────

let listedFolder = '';

/** The path does not lead to the session's folder, or the session has several. */
function isAwayFromHome(tab) {
  const roots = sessionRoots(currentPanelSessionId);
  return roots.length > 1 || !window.FileBrowser.breadcrumbFor(folderOf(tab), roots, window.api.platform);
}

/** Draw the current session's active tab, or hide the panel. */
function renderPanel() {
  if (!filePanelEl) return;
  const state = filePanelState.get(currentPanelSessionId);
  const tab = state?.tabs.visible ? state.tabs.active : null;
  // Before anything is hidden: a hidden element forgets where it was scrolled.
  if (shownTab && shownTab !== tab) leaveShown();
  diffFollow.show(tab?.type === 'diff' ? tab : null);
  showFinder(state, tab);
  lookAtFolder();
  if (tab?.type !== 'folder' || folderOf(tab) !== listedFolder) {
    folderPath.close();
    window.PanelByHand.close();
  }
  listedFolder = folderOf(tab?.type === 'folder' ? tab : null);
  if (!tab) {
    hidePanel();
    return;
  }
  showPanel();
  renderTabStrip(state);
  sayWhatCloseDoes(state);

  if (tab.type === 'diff' && !window.createMergeViewer) {
    showView('file-panel-message');
    renderMessage(tab);
    if (!tab.error) waitForDiffEditor(state, tab);
  } else if (tab.type === 'diff') {
    showView('file-panel-diff');
    renderDiffContent(tab);
  } else if (tab.type === 'folder') {
    showView('file-panel-browser');
    browserToolbar.setTitle(basename(folderOf(tab)));
    showFolderPath(tab);
    folderList.show(tab);
    browserToolbar.setNav({ ...historyState(), up: folderList.canGoUp(), home: isAwayFromHome(tab) });
  } else {
    renderFileTab(state, tab);
  }
}

/** The X answers every diff that waits, also one behind another tab (handleClose). */
function sayWhatCloseDoes(state) {
  const waiting = state.tabs.tabs.filter(isUnanswered).length;
  const says = !waiting ? 'Close panel' : waiting === 1 ? 'Close panel and reject the change' : `Close panel and reject ${waiting} changes`;
  for (const button of filePanelContentEl.querySelectorAll('.fp-close-btn')) button.title = says;
}

/** The first diff of the window can come before the editor (editor-load.js). */
async function waitForDiffEditor(state, tab) {
  tab.error = await needEditor(messageBodyEl) || null;
  if (isOnScreen(state, tab)) renderPanel();
}

function showView(id) {
  for (const view of ['file-panel-viewer', 'file-panel-message', 'file-panel-browser', 'file-panel-diff']) {
    document.getElementById(view).style.display = view === id ? 'flex' : 'none';
  }
}

function renderFileTab(state, tab) {
  tab.released = false;
  tab.unseen = tab.toSay = false;
  if (shownTab === tab || tab.snapshot) window.RecentFiles.note(currentPanelSessionId, tab.filePath);
  if (shownTab === tab) {
    showView('file-panel-viewer');
    const target = takeTarget(tab);
    if (target) fpViewerPanel.reveal(target);
    fpViewerPanel.showNav();
  } else if (tab.snapshot) {
    showView('file-panel-viewer');
    const { snapshot } = tab;
    tab.snapshot = null;
    shownTab = tab;
    fpViewerPanel.restore(snapshot, { target: takeTarget(tab) });
  } else {
    showView('file-panel-message');
    renderMessage(tab);
    if (!tab.error && !tab.loading) loadTab(state, tab);
  }
}

function renderMessage(tab) {
  messageToolbar.setTitle(basename(tab.filePath));
  showPath(messageToolbar, tab.filePath);
  messageToolbar.setNav(historyState());
  messageBodyEl.replaceChildren();
  // The system's own message ends in the path, which has a line of its own.
  const reason = /^ENOENT\b/.test(tab.error || '') ? 'This file does not exist any more.'
    : tab.error?.replace(/, \w+ '([^']*)'$/, (end, named) => (named === tab.filePath ? '' : end));
  for (const text of [reason || 'Loading…', tab.filePath]) {
    const line = document.createElement('div');
    line.className = 'fp-message-line';
    line.textContent = text;
    messageBodyEl.appendChild(line);
  }
  if (!tab.error) return;
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.className = 'fp-toolbar-btn fp-message-retry';
  retry.textContent = 'Try again';
  retry.addEventListener('click', () => {
    tab.error = null;
    renderPanel();
  });
  messageBodyEl.appendChild(retry);
}

const tabName = tab => (tab.type === 'folder' ? 'Files' : tab.type === 'diff' ? tab.label : basename(tab.filePath));

const stripTabOf = new WeakMap(); // element of the strip -> its tab

/** From two tabs on. */
function renderTabStrip(state) {
  const { tabs, active } = state.tabs;
  markShown();
  const scrolled = panelStripEl.scrollLeft;
  // A tab that was clicked or picked has the keyboard, and is drawn anew.
  const focused = panelStripEl.contains(document.activeElement) ? document.activeElement.closest('.fp-tab') : null;
  const focusedTab = stripTabOf.get(focused);
  panelStripEl.replaceChildren();
  panelStripEl.style.display = tabs.length > 1 ? 'flex' : 'none';
  if (tabs.length < 2) {
    if (focused) filePanelEl.focus();
    return;
  }

  const names = tabs.map(tabName);
  let current = null;
  let refocus = null;
  for (const [i, tab] of tabs.entries()) {
    const el = stripTab(tab, names[i], names.indexOf(names[i]) !== names.lastIndexOf(names[i]));
    if (tab === active) {
      el.classList.add('active');
      current = el;
    }
    el.setAttribute('aria-selected', String(tab === active));
    stripTabOf.set(el, tab);
    if (tab === focusedTab) refocus = el;
    panelStripEl.appendChild(el);
  }
  if (focused) (refocus || current || filePanelEl).focus({ preventScroll: true });

  // By hand: scrollIntoView would also shift the app around the strip.
  panelStripEl.scrollLeft = scrolled;
  if (current) {
    const left = current.offsetLeft;
    const right = left + current.offsetWidth;
    if (left < panelStripEl.scrollLeft) panelStripEl.scrollLeft = left;
    else if (right > panelStripEl.scrollLeft + panelStripEl.clientWidth) panelStripEl.scrollLeft = right - panelStripEl.clientWidth;
  }
  markStripEnds();
}

function stripTab(tab, name, shared) {
  const el = document.createElement('div');
  el.className = 'fp-tab';
  el.tabIndex = 0;
  el.setAttribute('role', 'tab');
  el.title = tab.type === 'folder' ? (tab.path || tab.root) : tab.filePath;

  const part = (className, text) => {
    const span = document.createElement('span');
    span.className = className;
    if (text) span.textContent = text;
    el.appendChild(span);
    return span;
  };
  part('fp-tab-icon').innerHTML = tab.type === 'file'
    ? window.ICONS.fileIcon(basename(tab.filePath), 'file', 12) : window.ICONS[tab.type](12);
  part('fp-tab-name', name);
  if (shared && tab.type === 'file') {
    part('fp-tab-dir', basename(tab.filePath.replace(/[\\/][^\\/]*$/, '')));
  }
  if (tab.dirty) part('fp-tab-dot').title = 'Unsaved changes';

  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'fp-tab-close';
  close.title = isUnanswered(tab) ? 'Close tab and reject the change' : 'Close tab';
  close.innerHTML = window.ICONS.close(11);
  close.addEventListener('click', (e) => {
    e.stopPropagation();
    closeTab(tab);
  });
  el.appendChild(close);

  el.addEventListener('click', () => activateTab(tab));
  el.addEventListener('keydown', (e) => {
    if (e.target !== el || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    activateTab(tab);
  });
  const menu = position => showTabMenu(tab, position, [], closeItems(tab));
  el.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    // The menu key has no place of its own.
    menu(e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : { anchor: el });
  });
  // Middle click closes; its mousedown would start autoscrolling.
  el.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });
  el.addEventListener('auxclick', (e) => { if (e.button === 1) closeTab(tab); });
  return el;
}

function renderDiffContent(tab) {
  // Drawn in the other layout while another tab was on screen.
  if (tab.editorView && tab._diffMode !== diffMode) dropDiffView(tab);
  // One that is in place stays untouched: put in again, it would lose its scroll
  // position and the keyboard.
  const inPlace = !!tab.editorView && tab.editorView.dom.parentElement === diffBodyEl;
  if (!inPlace) {
    diffBodyEl.innerHTML = '';
    // The search and go-to-line bars went with that, and belonged to one view.
    delete diffBodyEl._cmSearchBar;
    delete diffBodyEl._cmGotoLine;
  }

  // Update diff toolbar info
  diffToolbar.setTitle(tab.label);
  if (tab.filePath) showPath(diffToolbar, tab.filePath);
  else diffToolbar.setPath('');
  diffToolbar.setNav(historyState());

  if (!tab.editorView) {
    const content = tab.draft ?? tab.newContent;
    const create = diffMode === 'inline' ? window.createUnifiedMergeViewer : window.createMergeViewer;
    tab.editorView = create(diffBodyEl, tab.oldContent, content, tab.filePath);
    if (diffMode === 'inline' && tab.editorView.contentDOM) tab.editorView.contentDOM.ariaLabel = `The file as Claude wants it, with the lines from before: ${tab.label}`;
    tab._diffMode = diffMode === 'inline' ? 'inline' : 'side-by-side';
    tab.editorView.dom.addEventListener('click', () => tab.editorView.dom.focus());
    tab.lookForDraft = DiffDraft.watchDiffDraft(tab, draft => sendDraft(tab, draft));
  } else if (!inPlace) {
    diffBodyEl.appendChild(tab.editorView.dom);
  }

  // Accept/reject buttons
  if (!tab.resolved) {
    diffActionsEl.style.display = 'flex';
    diffActionsEl.innerHTML = '';

    const acceptBtn = document.createElement('button');
    acceptBtn.className = 'file-panel-accept-btn';
    acceptBtn.textContent = 'Accept';
    acceptBtn.addEventListener('click', () => handleDiffAction(tab, 'accept'));

    const rejectBtn = document.createElement('button');
    rejectBtn.className = 'file-panel-reject-btn';
    rejectBtn.textContent = 'Reject';
    rejectBtn.addEventListener('click', () => handleDiffAction(tab, 'reject'));

    diffActionsEl.appendChild(acceptBtn);
    diffActionsEl.appendChild(rejectBtn);
  } else {
    diffActionsEl.style.display = 'none';
  }
}

// ── Diff Actions ────────────────────────────────────────────────────

async function handleDiffAction(tab, action) {
  if (tab.resolved || tab.asking) return;
  const sessionId = currentPanelSessionId;
  const { tabs } = getSessionState(sessionId);
  // Accept makes the session write the file, over what is in it by then.
  if (action === 'accept') {
    tab.asking = true;
    try {
      const newer = await diffFollow.newerText(tab);
      if (newer !== null && !await diffFollow.mayReplace(tab, newer)) {
        // Closed in the meantime: nobody can answer it any more, and the CLI waits.
        if (!tab.resolved && !tabs.tabs.includes(tab)) answerDiff(tab, 'reject', null, sessionId);
        return;
      }
    } finally { tab.asking = false; }
    if (tab.resolved) return; // the CLI has closed it
  }

  // The editor gives "\n" line ends only. Without this an accepted CRLF file
  // always counted as edited, and went back to the CLI with "\n".
  let edited = action === 'accept' ? DiffDraft.diffText(tab) ?? tab.draft ?? null : null;
  // '' is an answer too: the user emptied the file.
  if (edited !== null) edited = window.TextBase.keepFileFormat(edited, tab.newContent);
  if (edited !== null && edited !== tab.newContent) answerDiff(tab, 'accept-edited', edited, sessionId);
  else answerDiff(tab, action, null, sessionId);

  if (sessionId === currentPanelSessionId) sayWhatCloseDoes(getSessionState(sessionId));
  // Another diff can be on screen by now.
  if (filePanelState.get(currentPanelSessionId)?.tabs.active === tab) diffActionsEl.style.display = 'none';
}

// ── IDE emulation Indicator ─────────────────────────────────────────

let mcpIndicatorEl = null; // link-again.js

function addMcpToggle() {
  const controls = document.getElementById('terminal-header-controls');
  if (!controls) return;

  // Entry point for the project file browser. Nothing else opens it — the
  // panel is otherwise only ever pushed open by the MCP bridge.
  filesToggleEl = document.createElement('button');
  filesToggleEl.className = 'fp-toolbar-btn header-icon-btn fp-files-btn';
  filesToggleEl.title = 'Browse the folder of the session';
  filesToggleEl.setAttribute('aria-label', 'Files');
  const label = document.createElement('span');
  label.className = 'header-btn-label'; // hidden in a narrow header
  label.textContent = 'Files';
  filesToggleEl.appendChild(label);
  filesToggleEl.addEventListener('click', handleFilesButton);
  controls.appendChild(filesToggleEl);

  // Only what went wrong. While it is on, "…" says so.
  mcpIndicatorEl = window.LinkAgain.create({ leave: focusTerminal });

  const stopBtn = document.getElementById('terminal-stop-btn');
  if (stopBtn) {
    controls.insertBefore(mcpIndicatorEl, stopBtn);
  } else {
    controls.appendChild(mcpIndicatorEl);
  }
}

/**
 * Shows the panel as it was left, or the folder list at the launch folder;
 * pressed again it hides the panel. While a diff waits for an answer it goes
 * between that diff and the folder list instead: hiding would reject the diff,
 * and only the X does that.
 */
function handleFilesButton() {
  if (!currentPanelSessionId) return;
  const { tabs } = getSessionState(currentPanelSessionId);
  const [waiting] = tabs.tabs.filter(isUnanswered).sort((a, b) => b.shownAt - a.shownAt);
  if (tabs.visible && waiting && tabs.active?.type === 'folder') {
    activateTab(waiting);
  } else if (tabs.visible && !waiting) {
    handleClose();
    if (!tabs.visible) {
      // The button has the keyboard after a click, and the panel is as before the first one.
      ignoreHeldKey();
      focusTerminal();
    }
  } else if (!tabs.visible && tabs.active) {
    tabs.show();
    renderPanel();
    if (tabs.active.type === 'folder') focusFolder(filePanelState.get(currentPanelSessionId));
  } else {
    const folder = tabs.tabs.find(tab => tab.type === 'folder');
    openFileBrowser(currentPanelSessionId, folder?.path || '', { root: folder?.root, focus: true });
  }
}

// ── Resize Handle ───────────────────────────────────────────────────

function setupPanelResizeHandle() {
  if (!filePanelResizeHandle) return;

  let startX = 0;
  let startWidth = 0;

  function onMouseDown(e) {
    if (e.button) return;
    e.preventDefault();
    startX = e.clientX;
    startWidth = filePanelEl.offsetWidth;
    filePanelResizeHandle.classList.add('dragging');
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
  }

  function onMouseMove(e) {
    const delta = startX - e.clientX;
    filePanelEl.style.width = panelWidth(startWidth + delta) + 'px';
  }

  function onMouseUp() {
    filePanelResizeHandle.classList.remove('dragging');
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    document.removeEventListener('mousemove', onMouseMove);
    document.removeEventListener('mouseup', onMouseUp);

    // A click that moved nothing must not store a width that was held in.
    if (filePanelEl.offsetWidth !== startWidth) localStorage.setItem(PANEL_WIDTH_KEY, filePanelEl.offsetWidth);

    refitActiveTerminal();
  }

  filePanelResizeHandle.addEventListener('mousedown', onMouseDown);
  filePanelResizeHandle.addEventListener('dblclick', () => {
    localStorage.setItem(PANEL_WIDTH_KEY, DEFAULT_PANEL_WIDTH);
    filePanelEl.style.width = panelWidth() + 'px';
    refitActiveTerminal();
  });
}

// ── Terminal Refit ──────────────────────────────────────────────────

function refitActiveTerminal() {
  requestAnimationFrame(() => {
    if (typeof openSessions !== 'undefined' && currentPanelSessionId) {
      const entry = openSessions.get(currentPanelSessionId);
      if (!entry) return;
      // Must go through safeFit, never fitAddon.fit() directly.
      //
      // FitAddon.fit() applies proposeDimensions() verbatim, and that number
      // overshoots for `.terminal-container`: it is measured from the border
      // box, which includes 8px of padding and the 5px the element is pulled up
      // by its negative top inset, while overflow:hidden clips at that border
      // box. The last row then straddles the clip edge and renders as a
      // half-height sliver.
      //
      // This ran on every session switch — switchPanel() calls showPanel() or
      // hidePanel(), both of which land here — one frame after showSession()
      // had already fitted correctly, silently overwriting the good value with
      // the bad one. Symptom: the bottom line cut in half after switching
      // sessions, and staying that way until the window was resized (which goes
      // through safeFit and repairs it).
      // No fallback to fitAddon.fit() on purpose: if safeFit is somehow not
      // there, leaving the pane alone is better than sizing it wrongly.
      try { if (typeof safeFit === 'function') safeFit(entry); } catch {}
    }
  });
}

// ── Utility ─────────────────────────────────────────────────────────

function basename(filePath) {
  if (!filePath) return 'untitled';
  const parts = filePath.replace(/\\/g, '/').split('/');
  return parts[parts.length - 1] || 'untitled';
}
