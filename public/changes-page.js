// changes-page.js: the page Changes: every folder and worktree with changes that are not
// committed, in the list, and beside it the Changes view of the one that is open.
//
//   ChangesPage.open({ folderPath })   the page, at this folder; without one at the last
//   ChangesPage.project()              what the Changes view is shown for, or null
//   ChangesPage.told(id, changes, branch, readMs)   what that view found out about its folder, and when it began to read it (now)
//   ChangesPage.selected(id, path)     the file it shows
//
// The view is that of a project's Git tab (project-git-view.js, git-changes-view.js). It
// only needs { id, folders }, and here the id is that of a folder main found among the
// sessions (known-folders.js). There is no project behind it.
//
// Main looks at the folders when the page opens, for "Refresh", and at the few whose
// sessions changed something. The folder changed last is on top when the page opens. After
// that nothing in the list changes its place: what is new comes last. While the pointer moves over
// the list nothing in it goes or is pushed down, and between press and release it is not drawn.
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
  const GATHER_MS = 2000;    // and the list is shown, with what is there by then on top
  const TOUCHED_MS = 1500;   // sessions write often: one look for all of that time
  const OLD_MS = 30000;
  const LATE_MS = 60000;     // no answer after so long: the folder can be asked for again
  const RESTS_MS = 8000;     // a pointer that has not moved for so long was left there

  const el = (...args) => makeWith(...args);
  const isOpen = () => viewer.style.display !== 'none';
  const isWanted = () => isOpen() || activeTab === 'changes';

  let rows = [];              // as withRow() keeps them, a new list for each change
  let drawn = [];             // those that stand in the list
  let unread = [];            // [{ folder, why }]
  let isLooking = false;
  let looks = 0;
  let lookedMs = 0;
  let failed = '';
  let chosen = null;          // { id, name, folders }: the "project" of the view
  let view = null;            // the element the view is in
  let marked = null;          // the file that was clicked last: { folder, path }
  let isGathering = false;    // the page was just opened: what comes is put in order first
  const toldMs = new Map();   // path of a folder → when the Changes view read what it last said is in it
  let movedMs = 0;
  let isPressed = false;
  let isWaiting = false;      // something new is not drawn while the pointer is there
  let restTimer = null;
  const unfolded = new Set(); // folders whose files are all shown

  const query = () => (activeTab === 'changes' ? searchInput.value : '');
  const rowOf = (path) => rows.find((row) => row.path === path);
  /** One that has just gone can still stand under the pointer. */
  const rowOnScreen = (path) => rowOf(path) || drawn.find((row) => row.path === path);
  const isHeld = () => Date.now() - movedMs < RESTS_MS && list.matches(':hover');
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
      el('span', 'cp-count', { textContent: row.total ? `${row.files.length} of ${Model.filesText(row.total)}` : row.count ? Model.filesText(row.count) : row.gone ? 'not there any more' : 'all committed' }));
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

  /** Why there is nothing, in one sentence. */
  function emptyText(all = rows) {
    if (failed) return `The folders could not be looked at: ${failed}`;
    if (isLooking && !all.length) return 'Looking at the folders of your sessions…';
    if (query().trim() && all.length) return 'No changed file and no folder has these words.';
    return 'Everything is committed in the folders of your sessions.';
  }

  /** What is known now goes into the list, unless something would move under the pointer. */
  function takeRows() {
    if (isGathering) return;
    if (!drawn.length || !isHeld()) { drawn = rows; isWaiting = false; return; }
    if (rows === drawn) return;
    isWaiting = true;
    restTimer ??= setTimeout(() => { restTimer = null; if (isWaiting) draw(); }, RESTS_MS);
  }

  /** From the top of what can be seen, a button that is still there stays where it was. */
  function keepPlace(before, top) {
    const now = new Map([...list.querySelectorAll('button')].map((button) => [button.dataset.key, button]));
    list.scrollTop = top;
    const same = before.find(({ key }) => now.has(key));
    if (same) list.scrollTop += now.get(same.key).getBoundingClientRect().top - same.y;
  }

  function draw() {
    if (activeTab !== 'changes') return;
    if (isPressed) { isWaiting = true; return; }
    takeRows();
    const top = list.scrollTop;
    const was = [...list.querySelectorAll('button')];
    const edge = top > 0 ? list.getBoundingClientRect().top : 0;
    const seen = top > 0 ? was.map((button) => ({ key: button.dataset.key, ...button.getBoundingClientRect().toJSON() })).filter((one) => one.bottom > edge) : [];
    const at = was.indexOf(document.activeElement);
    const names = Model.namesOf(drawn);
    nameChosen(names.get(openPath()));
    const shown = Model.found(drawn, query(), sessionFilesName);
    const content = shown.map((row) => folderPart(row, names.get(row.path)));
    // That nothing is uncommitted stands in the big area, once.
    if (!shown.length && (isLooking || failed || drawn.length)) content.push(el('div', 'plans-empty', { textContent: emptyText(drawn) }));
    if (!isLooking && !query().trim()) {
      for (const { folder, why } of unread) content.push(el('div', 'cp-note cp-unread', { textContent: `Not looked at: ${folder}. ${String(why).split('\n')[0]}` }));
    }
    list.replaceChildren(...content);
    if (top > 0) keepPlace(seen.map(({ key, top: y }) => ({ key, y })), top);
    if (at < 0) return;
    // The one that had the keyboard, or the nearest that is left.
    const now = [...list.querySelectorAll('button')];
    (now.find((button) => button.dataset.key === was[at].dataset.key) || now[Math.min(at, now.length - 1)])?.focus({ preventScroll: true });
  }

  let isDue = false;
  /** Twenty folders answer within a second: once per picture is enough. */
  function drawSoon() {
    if (isDue) return;
    isDue = true;
    requestAnimationFrame(() => { isDue = false; draw(); });
  }

  // --- The big area ---

  /** The title is the name in the list, which gets longer when another folder of that name comes. */
  function nameChosen(name) {
    if (!name || name === chosen.name) return;
    chosen.name = name;
    if (!view) return;
    viewer.querySelector('.cp-title').textContent = name;
    view.setAttribute('aria-label', `Changes in ${name}`);
  }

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
    const row = rowOnScreen(path);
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
    const row = rowOnScreen(folder);
    if (row) gitTabState(row.id).pick = path; // taken when the view has its list
    await openFolder(folder);
  }

  // --- Looking ---

  function take(more) {
    if (!isWanted()) return;
    if (more.row) {
      const { row } = more;
      unread = unread.filter(({ folder }) => folder !== row.path);
      secondTry.delete(row.path);
      // Its files were read before a commit here, and the answer came after it.
      if (row.readMs < toldMs.get(row.path) && !Model.isSameList(row, rowOf(row.path) || { count: 0, files: [] })) { lookSoon([row.path]); return; }
      rows = Model.withRow(rows, row, { keeps: !isGathering, open: openPath() });
      if (!isLooking) openFirst(); // until now there was nothing
    } else if (more.by) {
      const row = rowOf(more.path);
      if (!row) return;
      rows = rows.map((one) => (one === row ? { ...row, by: new Map(more.by) } : one));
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

  /** From now on what stands in the list keeps its place. */
  function endGathering() {
    if (!isGathering) return;
    isGathering = false;
    drawSoon();
  }

  async function look() {
    const mine = ++looks;
    asked.clear(); // this one asks for all of them
    isLooking = true;
    failed = '';
    lookedMs = Date.now();
    drawSoon();
    const first = setTimeout(() => { if (mine === looks) openFirst(); }, CHOOSE_MS);
    const gathered = isGathering && setTimeout(endGathering, GATHER_MS);
    const answer = await window.api.changedFolders().catch((err) => ({ ok: false, error: err.message }));
    clearTimeout(first);
    if (mine !== looks) return;
    if (gathered) clearTimeout(gathered);
    isLooking = false;
    if (answer.ok) {
      const there = new Set(answer.paths);
      // One that did not answer now is said to be so below the list. A repository that is gone goes.
      rows = rows.filter((row) => there.has(row.path) || row.path === openPath());
      unread = answer.unread;
    } else failed = answer.error || 'no answer';
    isGathering = false;
    openFirst();
    draw();
  }

  const due = new Set();
  let timer = null;
  const asked = new Map(); // folder → the look at it that is not answered yet: a large repository can take longer than sessions write
  const secondTry = new Set(); // folders that could not be read, and are looked at once more
  const next = () => [...due].filter((path) => !asked.has(path));
  function lookSoon(paths) {
    for (const path of paths) due.add(path);
    if (next().length && !document.hidden && isWanted()) timer ??= setTimeout(lookAgain, TOUCHED_MS);
  }
  async function lookAgain() {
    timer = null;
    if (document.hidden || !isWanted()) return;
    const only = next();
    if (!only.length) return;
    const mine = {};
    for (const path of only) { due.delete(path); asked.set(path, mine); }
    const end = () => {
      const isMine = only.filter((path) => asked.get(path) === mine);
      for (const path of isMine) asked.delete(path);
      lookSoon([]);
      return isMine;
    };
    const late = setTimeout(end, LATE_MS);
    if (isOpen() && only.includes(openPath())) readGitChangesAgain(chosen, rememberFocus(view));
    const answer = await window.api.changedFolders({ only }).catch((err) => ({ ok: false, error: err.message })); // each comes by itself
    clearTimeout(late);
    notRead(end(), answer.ok ? answer.unread : only.map((folder) => ({ folder, why: answer.error || 'no answer' })));
  }

  /** What could not be read of the folders of a small look is said below the list, and each is looked at once more later. */
  function notRead(paths, failures) {
    const isOne = ({ folder }) => paths.includes(folder);
    const now = failures.filter(isOne);
    if (!now.length && !unread.some(isOne)) return;
    unread = [...unread.filter((one) => !isOne(one)), ...now];
    const again = now.map(({ folder }) => folder).filter((folder) => !secondTry.delete(folder));
    for (const folder of again) secondTry.add(folder);
    if (again.length) setTimeout(() => lookSoon(again.filter((folder) => secondTry.has(folder))), OLD_MS);
    drawSoon();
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
    isGathering = true; // now the one changed last is on top again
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
  function told(id, changes, branch, readMs = Date.now()) {
    if (!Array.isArray(changes)) return;
    if (id !== chosen?.id) {
      // A commit in it ended after another folder was opened.
      const other = rows.find((row) => row.id === id);
      if (other) lookSoon([other.path]);
      return;
    }
    const path = openPath();
    const known = rowOf(path);
    if (readMs < known?.readMs) return; // the look at the folders began later
    toldMs.set(path, readMs);
    const row = known || { id, path, repo: path, branch: '', head: '', count: 0, files: [], by: new Map() };
    const { gone, ...next } = Model.rowFrom({ ...row, branch: branch ?? row.branch }, changes, Date.now());
    if (!gone && next.branch === row.branch && JSON.stringify(next.files) === JSON.stringify(row.files)) return;
    rows = Model.withRow(rows, next, { keeps: true, open: path });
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

  list.addEventListener('pointermove', () => { movedMs = Date.now(); }, { passive: true });
  list.addEventListener('pointerdown', () => { isPressed = true; });
  // The click comes right after the release, on the element that was pressed.
  const release = () => { if (isPressed) setTimeout(() => { isPressed = false; if (isWaiting) draw(); }, 0); };
  for (const end of ['pointerup', 'pointercancel']) document.addEventListener(end, release, true);
  list.addEventListener('pointerleave', () => { movedMs = 0; if (isWaiting) draw(); });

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
