// changes-page.js: the page Changes: every folder and worktree with changes that are not
// committed, in the list, and beside it the Changes view of the one that is open.
//
//   ChangesPage.open({ folderPath })   the page, at this folder; without one at the last
//   ChangesPage.project()              what the Changes view is shown for, or null
//   ChangesPage.told(id, changes)      what that view found out about its folder
//   ChangesPage.selected(id, path)     the file it shows
//
// The view is that of a project's Git tab (project-git-view.js, git-changes-view.js). It
// only needs { id, folders }, and here the id is that of a folder main found among the
// sessions (known-folders.js). There is no project behind it.
//
// Main looks at the folders when the page opens, for "Refresh", and at the few whose
// sessions changed something. What stands in the list keeps its place meanwhile.
//
// Names of files, branches and sessions come from outside: they are only ever set as text.
//
// Reads when called: makeWith (utils.js), activeTab, searchInput, placeholder, terminalArea, sessionMap (app.js),
// sessionFilesName (session-files.js), hideAllViewers (plans-memory-view.js), closeNoteGraph (note-graph-view.js),
// closeCoveringViews (quick-switcher.js), hideProjectChrome (projects-view.js), viewHistory (view-history.js),
// gitTabState, gitChangeCode, renderProjectGitTab, readGitChangesAgain (project-git-view.js), gitChanges (git-changes-view.js),
// gitFile, closeGitFile (git-file-viewer.js), rememberFocus (press-keys.js), showWindowTitle (window-title.js).

(function () {
  const Model = window.ChangesPageModel;
  const viewer = document.getElementById('changes-viewer');
  const list = document.getElementById('changes-content');
  if (!viewer || !list) return;

  const CHOOSE_MS = 900;     // a folder is opened by itself after this, also while others are still looked at
  const TOUCHED_MS = 1500;   // sessions write often: one look for all of that time
  const OLD_MS = 30000;

  const el = (...args) => makeWith(...args);
  const isOpen = () => viewer.style.display !== 'none';
  const isWanted = () => isOpen() || activeTab === 'changes';

  let rows = [];              // as withRow() keeps them
  let unread = [];            // [{ folder, why }]
  let isLooking = false;
  let looks = 0;
  let lookedMs = 0;
  let failed = '';
  let chosen = null;          // { id, name, folders }: the "project" of the view
  let view = null;            // the element the view is in
  let marked = null;          // the file that was clicked last: { folder, path }
  let isListKept = false;     // the order on screen stays
  const unfolded = new Set(); // folders whose files are all shown

  const query = () => (activeTab === 'changes' ? searchInput.value : '');
  const rowOf = (path) => rows.find((row) => row.path === path);
  const openPath = () => chosen?.folders[0].path || null;

  // --- The list ---

  function fileButton(row, file) {
    const { name, folder } = Model.placeOf(file.path);
    const id = row.by.get(file.path);
    const isMarked = marked?.folder === row.path && marked.path === file.path;
    const button = el('button', `cp-file${isMarked ? ' is-open' : ''}`, { type: 'button', title: file.oldPath ? `${file.oldPath} → ${file.path}` : file.path },
      el('span', `git-file-code ${file.status}`, { textContent: gitChangeCode(file) }),
      el('span', 'cp-file-text', {}, el('span', 'cp-name', { textContent: name }), folder ? el('span', 'cp-in', { textContent: folder }) : null,
        id ? el('span', 'cp-by', { textContent: sessionFilesName(id), 'aria-label': `Changed by ${sessionFilesName(id)}` }) : null));
    if (isMarked) button.ariaCurrent = 'true';
    button.dataset.key = `${row.path}\n${file.path}`;
    button.addEventListener('click', () => void openFile(row.path, file.path));
    return button;
  }

  function folderPart(row, name) {
    const isHere = row.path === openPath() && isOpen();
    const head = el('button', `cp-folder${isHere ? ' is-open' : ''}`, { type: 'button', title: row.path },
      el('span', 'cp-folder-name', { textContent: name, dir: 'auto' }),
      row.branch ? el('span', 'cp-branch', { textContent: row.branch }) : null,
      el('span', 'cp-count', { textContent: row.total ? `${row.files.length} of ${Model.filesText(row.total)}` : row.count ? Model.filesText(row.count) : 'all committed' }));
    if (isHere) head.ariaCurrent = 'page';
    head.dataset.key = row.path;
    head.addEventListener('click', () => { marked = null; void openFolder(row.path); });
    const isAll = unfolded.has(row.path) || !!query().trim();
    const shown = isAll ? row.files : row.files.slice(0, Model.FIRST_FILES);
    const part = el('div', 'cp-part', { role: 'group', 'aria-label': name }, head, ...shown.map((file) => fileButton(row, file)));
    const left = row.files.length - shown.length;
    if (left > 0 || (unfolded.has(row.path) && !query().trim() && row.files.length > Model.FIRST_FILES)) {
      const more = el('button', 'cp-more', { type: 'button', textContent: left > 0 ? `${left} more` : 'Fewer' });
      more.dataset.key = `${row.path}\nmore`;
      more.addEventListener('click', () => { if (!unfolded.delete(row.path)) unfolded.add(row.path); draw(); });
      part.append(more);
    }
    if (isAll && !row.total && row.count > row.files.length) part.append(el('div', 'cp-note', { textContent: `${row.count - row.files.length} more are in the list beside the changes.` }));
    return part;
  }

  /** Why the list is empty, in one sentence. */
  function emptyText() {
    if (failed) return `The folders could not be looked at: ${failed}`;
    if (isLooking && !rows.length) return 'Looking at the folders of your sessions…';
    if (query().trim() && rows.length) return 'No changed file and no folder has these words.';
    return 'Everything is committed in the folders of your sessions.';
  }

  function draw() {
    if (activeTab !== 'changes') return;
    const top = list.scrollTop;
    const at = list.contains(document.activeElement) ? document.activeElement.dataset.key : null;
    const names = Model.namesOf(rows);
    const shown = Model.found(rows, query(), sessionFilesName);
    const content = shown.map((row) => folderPart(row, names.get(row.path)));
    // That nothing is uncommitted stands in the big area, once.
    if (!shown.length && (isLooking || failed || rows.length)) content.push(el('div', 'plans-empty', { textContent: emptyText() }));
    if (!isLooking && !query().trim()) {
      for (const { folder, why } of unread) content.push(el('div', 'cp-note cp-unread', { textContent: `Not looked at: ${folder}. ${String(why).split('\n')[0]}` }));
    }
    list.replaceChildren(...content);
    list.scrollTop = top;
    if (at) [...list.querySelectorAll('button')].find((button) => button.dataset.key === at)?.focus({ preventScroll: true });
  }

  let isDue = false;
  /** Twenty folders answer within a second: once per picture is enough. */
  function drawSoon() {
    if (isDue) return;
    isDue = true;
    requestAnimationFrame(() => { isDue = false; draw(); });
  }

  // --- The big area ---

  function buildView() {
    const { name, folders: [{ path }] } = chosen;
    view = el('div', 'git-workspace-view', { role: 'region', 'aria-label': `Changes in ${name}` });
    viewer.replaceChildren(
      el('header', 'cp-head', {}, el('h1', 'cp-title', { textContent: name, dir: 'auto' }), el('span', 'cp-path', { textContent: path, dir: 'ltr' })),
      el('div', 'ws-body git-workspace-body cp-body', {}, view));
  }

  function drawView() {
    if (!isOpen()) return;
    if (!chosen) {
      if (isLooking || failed) { viewer.replaceChildren(); return; } // the list says it
      if (viewer.querySelector('.cp-empty')?.textContent !== emptyText()) viewer.replaceChildren(el('div', 'cp-empty', { textContent: emptyText(), role: 'status' }));
      view = null;
      return;
    }
    // The same view is shown for one folder at a time, also for the one of a project's page: then it is not here any more.
    const isMine = view && gitChanges?.key.startsWith(`${chosen.id}\n`);
    if (!isMine) buildView();
    renderProjectGitTab(chosen, view);
  }

  /** False when a file is open over the changes with text that is not saved, and the user wants to stay with it. */
  async function leaveFile() {
    if (!chosen || !gitFile?.open || gitFile.projectId !== chosen.id) return true;
    await closeGitFile();
    return !gitFile?.open;
  }

  function choose(row) {
    chosen = { id: row.id, name: Model.namesOf(rows).get(row.path) || Model.placeOf(row.path).name, folders: [{ path: row.path }] };
    gitTabState(chosen.id).selectedRepo = row.path;
    view = null;
  }

  async function openFolder(path) {
    const row = rowOf(path);
    if (!row) return;
    if (row.id !== chosen?.id) {
      if (!await leaveFile()) return;
      choose(row);
      rows = rows.filter((one) => one.count || one.path === path); // one that was committed while it was open
    }
    show();
    draw();
    viewHistory.changed();
  }

  async function openFile(folder, path) {
    if (!await leaveFile()) return;
    marked = { folder, path };
    const isShown = folder === openPath() && isOpen() && gitChanges?.key.startsWith(`${chosen.id}\n`);
    if (isShown && gitChanges.view.show(path)) { draw(); return; }
    const row = rowOf(folder);
    if (row) gitTabState(row.id).pick = path; // taken when the view has its list
    await openFolder(folder);
  }

  // --- Looking ---

  function take(more) {
    if (!isWanted()) return;
    if (more.row) {
      rows = Model.withRow(rows, more.row, { keeps: isListKept, open: openPath() });
    } else if (more.by) {
      const row = rowOf(more.path);
      if (!row) return;
      row.by = new Map(more.by);
    }
    drawSoon();
  }

  /** The first folder is opened by itself, and stays when another one turns out to be newer. */
  function openFirst() {
    if (chosen || !isOpen()) return;
    const row = Model.firstOf(rows, null);
    if (row) choose(row);
    drawView();
    drawSoon();
    if (row) viewHistory.changed();
  }

  async function look() {
    const mine = ++looks;
    isLooking = true;
    failed = '';
    lookedMs = Date.now();
    drawSoon();
    const first = setTimeout(() => { if (mine === looks) openFirst(); }, CHOOSE_MS);
    const answer = await window.api.changedFolders().catch((err) => ({ ok: false, error: err.message }));
    clearTimeout(first);
    if (mine !== looks) return;
    isLooking = false;
    if (answer.ok) {
      const there = new Set(answer.paths);
      // One that did not answer now is said to be so below the list. A repository that is gone goes.
      rows = rows.filter((row) => there.has(row.path) || row.path === openPath());
      unread = answer.unread;
      isListKept = true;
    } else failed = answer.error || 'no answer';
    openFirst();
    draw();
  }

  const due = new Set();
  let timer = null;
  function lookSoon(paths) {
    for (const path of paths) due.add(path);
    if (due.size && !document.hidden && isWanted()) timer ??= setTimeout(lookAgain, TOUCHED_MS);
  }
  async function lookAgain() {
    timer = null;
    if (document.hidden || !isWanted()) return;
    const only = [...due];
    due.clear();
    if (isOpen() && only.includes(openPath())) readGitChangesAgain(chosen, rememberFocus(view));
    await window.api.changedFolders({ only }).catch(() => {}); // each comes by itself
  }

  /** "Refresh": the folder that is open, and all others. */
  function refresh() {
    if (chosen && isOpen()) readGitChangesAgain(chosen, rememberFocus(view));
    void look();
  }

  // --- On screen, and away ---

  function show() {
    globalThis.takeViewTurn?.(); // a session that opens late stays behind this
    if (!isOpen()) {
      hideAllViewers();
      if (activeTab === 'projects') hideProjectChrome();
      placeholder.style.display = 'none';
      terminalArea.style.display = 'none';
      viewer.style.display = 'flex';
    }
    drawView();
    showWindowTitle();
  }

  function hide() {
    if (!isOpen()) return;
    viewer.style.display = 'none';
    showWindowTitle();
    drawSoon();
    rest();
  }

  /** Main need not listen for a page nobody sees. */
  function rest() {
    if (isWanted()) return;
    due.clear();
    window.api.changedFoldersClose().catch(() => {});
  }

  /** The tab was clicked: the list and the page. */
  function showTab() {
    list.style.display = '';
    isListKept = false; // now the one changed last is on top again
    show();
    draw();
    void look();
  }

  /** The list went with its tab. */
  function hideTab() {
    list.style.display = 'none';
    rest();
  }

  /** folderPath: with a new id (review-place.js) its row is not known yet. */
  async function open({ projectId = null, folderPath = null } = {}) {
    closeCoveringViews({ focus: false });
    closeNoteGraph({ focus: false });
    if (folderPath && folderPath !== openPath()) {
      if (!await leaveFile()) return false;
      choose(rowOf(folderPath) || { id: projectId || `folder:${folderPath}`, path: folderPath });
    }
    marked = null;
    if (activeTab !== 'changes') document.querySelector('.sidebar-tab[data-tab="changes"]').click();
    else { show(); draw(); viewHistory.changed(); }
    return true;
  }

  /** The Changes view of this folder knows its files: after a stage, a commit, or because it read them. */
  function told(id, changes) {
    if (id !== chosen?.id || !Array.isArray(changes)) return;
    const path = openPath();
    const row = rowOf(path) || { id, path, repo: path, branch: '', head: '', files: [], by: new Map() };
    const next = Model.rowFrom(row, changes, Date.now());
    if (JSON.stringify(next.files) === JSON.stringify(row.files)) return;
    rows = Model.withRow(rows, next, { keeps: isListKept || !!rowOf(path), open: path });
    drawSoon();
  }

  /** The file the view shows: its row in the list is the marked one. */
  function selected(id, path) {
    if (id !== chosen?.id) return;
    marked = path ? { folder: openPath(), path } : null;
    const key = marked && `${marked.folder}\n${marked.path}`;
    for (const button of list.querySelectorAll('.cp-file')) {
      const isMarked = button.dataset.key === key;
      if (isMarked === button.classList.contains('is-open')) continue;
      button.classList.toggle('is-open', isMarked);
      button.ariaCurrent = isMarked ? 'true' : null;
    }
  }

  /** Another window changed something at this place: `concerns(folder)` says whether it is about a folder. */
  function elsewhere(concerns) { lookSoon(rows.filter((row) => concerns(row.path)).map((row) => row.path)); }

  list.addEventListener('keydown', (e) => {
    if (!(e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const all = [...list.querySelectorAll('button')];
    const at = all.indexOf(document.activeElement);
    if (at < 0) return;
    e.preventDefault();
    const next = e.key === 'Home' ? all[0] : e.key === 'End' ? all.at(-1) : all[at + (e.key === 'ArrowDown' ? 1 : -1)];
    next?.focus({ preventScroll: true });
    next?.scrollIntoView({ block: 'nearest' });
  });

  window.api.onChangedFolder?.(take);
  window.api.onChangedFoldersTouched?.(({ paths, again }) => { if (again && isWanted()) void look(); else lookSoon(paths); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || !isWanted()) return;
    if (Date.now() - lookedMs > OLD_MS) refresh(); // a shell or an editor may have written meanwhile
    else lookSoon([]);
  });

  window.ChangesPage = {
    open, show, hide, showTab, hideTab, refresh, draw, isOpen, told, selected, elsewhere, folderNow: () => (isOpen() ? openPath() : null),
    project: () => (isOpen() ? chosen : null), view: () => view, isFolder: (id) => String(id || '').startsWith('folder:'),
  };
})();
