// git-changes-view.js: the diffs in the Changes view of a project's Git tab.
//
//   mountGitChanges(project, repo, host)   shows them in host, or updates them
//
// One view at a time. It is kept when the page is built again and moved to the
// new one, so the place, the folds and the open diffs stay (as the History view
// does, git-graph-panel.js).
//
// Large diffs: a file's rows are in blocks of BLOCK. A block far from the
// screen is an empty box as tall as it was; near it, it gets its rows, and then
// their colors when there is time. A file's diff is asked for when the file
// comes near. Nothing is asked for, and nothing colored, while the view or its
// window is not shown.
//
// A diff is kept with the state of the file it was read in (`key`: the commit
// and git-stamps.js). After a refresh only files with another key are read
// again, and their old diff stays on screen until the new one is there. The
// mark "Reviewed" goes when the new diff is another one, not for a new key alone.
//
// Texts and names come from the repository: they only go into textContent and
// attributes. git-diff-model.js reads the diffs, DiffColors (in the bundle,
// diff-colors-setup.js) knows the languages, git-file-viewer.js opens a file,
// git-edit.js edits one and takes a change back,
// and the list on the left is project-git-view.js's. Which session changed what
// is changed-by.js's: `files` are all changes, `listed` those that are shown.
// The tree of folders is git-file-tree.js's, staging git-stage.js's, and
// lines that do not wrap git-diff-wrap.js's. Several files at once and the menu of
// one are git-picked.js's, the signs of what is chosen in a menu view-menu.js's, the box for a commit git-commit.js's, and to take changes
// back git-discard.js's. What goes from a line to the session that changed it is tell-session.js's.

const GIT_LAYOUT_KEY = 'gitDiffLayout'; // 'unified' | 'split'
const GIT_SCOPE_KEY = 'gitDiffScope';   // 'one' | 'all'
const GIT_GROUP_KEY = 'gitDiffGroups';  // 'kind' | 'session' | 'folder'

const GIT_BLOCK = 50;             // rows
const GIT_ROW_PX = 18;            // as in git-changes.css
const GIT_SPLIT_MIN_PX = 700;     // less room than this is shown unified
const GIT_LOADS_AT_ONCE = 3;
const GIT_FILES_AT_MOST = 2000;   // one below the other
const GIT_LINE_CHARS = 5000;      // shown of one line
const GIT_COLOR_LINES = 40000;    // a diff above either limit stays plain, and says so
const GIT_COLOR_CHARS = 900000;
const GIT_KEPT_CHARS = 24000000;  // of all diffs; above it those far away are let go
const GIT_SLICE_MS = 8;

let gitChanges = null; // { key, view }

function mountGitChanges(project, repo, host) {
  const key = `${project.id}\n${repo.path}`;
  if (!gitChanges || gitChanges.key !== key) {
    if (gitChanges) gitChanges.view.destroy();
    gitChanges = { key, view: createGitChangesView(project, repo) };
  }
  gitChanges.view.update(project, repo);
  gitChanges.view.mount(host);
  gitChanges.view.takePick();
}

const gitEl = (...args) => makeEl(...args); // utils.js

function gitButton(className, text, title) {
  const button = gitEl('button', className, text);
  if (title) button.title = title;
  return button;
}

/** Marks and colors of one line: [[from, to, classes]] in order, none over another of its kind. */
function gitPieces(text, colors, marks) {
  const cuts = new Set([0, text.length]);
  for (const [from, to] of [...colors, ...marks]) { cuts.add(Math.max(0, from)); cuts.add(Math.min(text.length, to)); }
  const at = [...cuts].sort((a, b) => a - b);
  const pieces = [];
  let c = 0;
  let m = 0;
  for (let i = 0; i + 1 < at.length; i += 1) {
    const from = at[i];
    while (c < colors.length && colors[c][1] <= from) c += 1;
    while (m < marks.length && marks[m][1] <= from) m += 1;
    const color = colors[c] && colors[c][0] <= from ? colors[c][2] : '';
    const mark = marks[m] && marks[m][0] <= from ? 'gd-word' : '';
    pieces.push([text.slice(from, at[i + 1]), [color, mark].filter(Boolean).join(' ')]);
  }
  return pieces;
}

function createGitChangesView(firstProject, firstRepo) {
  let project = firstProject;
  let repo = firstRepo;
  let files = [];             // in the order git gives them
  let listed = [];            // those of them that are shown, in the order of the list
  const byPath = new Map();
  let selected = null;        // the file of the scope "one", and the marked row of the list
  let scope = localStorage.getItem(GIT_SCOPE_KEY) === 'all' ? 'all' : 'one';
  let layout = localStorage.getItem(GIT_LAYOUT_KEY) === 'split' ? 'split' : 'unified';
  let groups = ['session', 'folder'].find(name => name === localStorage.getItem(GIT_GROUP_KEY)) || 'kind';
  let review = null;          // { sessionId, paths, show }: opened from a session (reviewChanges in changed-by.js)
  let split = false;          // the layout in use: 'split' needs the room
  let current = null;         // { file, index }: the change gone to last, -1 for the file itself
  let step = 0;               // counts the ways to a change, so that a newer one ends the older
  let scroller = null;
  let near = null;            // IntersectionObserver
  let lastTop = 0;
  let loading = 0;
  let destroyed = false;
  let listKey = '';
  const closed = gitClosedIn(repo.path); // folders of the tree
  let rows = new Map();       // path → its row in the list
  const toColor = new Set();  // blocks
  let coloring = 0;

  // --- The frame ---

  const el = gitEl('div', 'gd');
  const bar = gitEl('div', 'gd-bar');
  const count = gitEl('span', 'gd-count');
  const whose = gitEl('span', 'gd-whose');
  let whoseSwitch = null;
  const narrow = gitEl('span', 'gd-narrow', 'Too narrow for side by side');
  narrow.hidden = true; // until the width is known
  const previous = gitButton('gd-btn', 'Previous ', 'Previous change (P)');
  const next = gitButton('gd-btn', 'Next ', 'Next change (N)');
  previous.append(gitEl('kbd', '', 'P'));
  next.append(gitEl('kbd', '', 'N'));
  previous.setAttribute('aria-label', 'Previous change');
  next.setAttribute('aria-label', 'Next change');
  previous.setAttribute('aria-keyshortcuts', 'P');
  next.setAttribute('aria-keyshortcuts', 'N');
  previous.onclick = () => goChange(-1);
  next.onclick = () => goChange(1);
  // Chosen once and then kept: not in the bar, where they were ten buttons.
  const how = gitButton('gd-btn gd-more', '⋯', 'More: how the changes are shown, fetch, refresh');
  how.setAttribute('aria-label', 'More for the changes');
  how.setAttribute('aria-haspopup', 'menu');
  how.onclick = () => showContextMenu(howItems().filter(Boolean), { anchor: how });
  const place = gitEl('span', 'gd-place');
  const spoken = gitEl('span', 'gd-spoken');
  spoken.setAttribute('role', 'status');
  const steps = gitEl('span', 'gd-steps');
  steps.append(place, previous, next, how);
  bar.append(count, whose, narrow, steps, spoken);
  const main = gitEl('div', 'gd-main');
  const list = gitEl('div', 'git-file-list');
  list.id = 'git-file-list';
  list.addEventListener('keydown', (e) => { if (!e.defaultPrevented && gitListKey(e, list)) e.preventDefault(); });
  const pane = gitEl('div', 'gd-files');
  const side = gitEl('div', 'gd-side');
  const hint = gitEl('div', 'gd-by-hint');
  const stage = createGitStage({
    ask: (files, on) => window.api.projectGitStage(project.id, repo.path, files, on),
    listed: () => listed.map(file => file.change),
    seen: (change) => byPath.get(change.path)?.seenStamp || change.stamp,
    done: (changes, text, now) => { spoken.textContent = text; showGitChanges(project, repo.path, changes, now); },
  });
  const discard = createGitDiscard({
    ask: (files) => window.api.projectGitDiscard(project.id, repo.path, files),
    seen: (change) => byPath.get(change.path)?.seenStamp || change.stamp,
    done: (changes, text, now) => { gitCommit.say(repo.root, text); showGitChanges(project, repo.path, changes, now); },
  });
  const picked = createGitPicked({ list, listed: () => listed.map(file => file.change), onDiscard: discard.discard, items: (changes) => menuItems(changes) });
  const commitSlot = gitEl('div', 'gd-commit-slot');
  side.append(stage.el, picked.el, hint, list, commitSlot);
  main.append(side, pane);
  const who = createChangedBy({ projectId: project.id, folderPath: repo.path, onChange: whoChanged });
  const paintWrap = () => {
    el.classList.toggle('nowrap', !gitWraps());
  };
  paintWrap();
  const unfolded = new Set(); // paths whose other sessions are shown
  el.append(bar, main);

  function howItems() {
    const choice = (label, value, now, choose, title) => ({ ...window.ViewMenu.dot(label, value === now, () => choose(value)), title });
    return [
      { head: 'Diffs' }, choice('One file', 'one', scope, setScope), choice('All files', 'all', scope, setScope),
      { sep: true },
      choice('Inline', 'unified', layout, setLayout), choice('Side by side', 'split', layout, setLayout),
      { sep: true },
      { ...window.ViewMenu.tick('Wrap lines', gitWraps(), () => { setGitWraps(!gitWraps()); applyWrap(); }), title: 'Long lines go on below. Off: each stays on one line, and all move sideways' },
      { sep: true },
      { head: 'List of files' }, choice('By kind', 'kind', groups, setGroups), choice('By session', 'session', groups, setGroups, CHANGED_BY_HINT), choice('By folder', 'folder', groups, setGroups),
      { sep: true },
      ...gitPageItems(project),
    ];
  }

  /** The menu of one file, or of those that are selected. */
  function menuItems(changes) {
    const files = changes.length === 1 ? '' : ` ${changes.length} files`;
    const file = byPath.get(changes[0].path);
    const tell = files ? [] : tellItems(file);
    const [stageable, staged, undoable] = [gitCanStage, gitCanUnstage, gitCanDiscard].map(can => changes.filter(can));
    return [
      !files && canOpen(file) && { label: 'Open file', hint: 'O', onClick: () => openFile(file) },
      !files && canOpen(file) && { label: 'Open outside Switchboard…', onClick: () => openOutside(file) },
      ...tell,
      !files && { label: 'Copy path', onClick: () => copyText(gitPathOf(repo, file.path)) },
      { label: `Stage${files}`, disabled: !stageable.length, title: stageable.length ? '' : 'Nothing is left to stage', onClick: () => stage.run(stageable, true) },
      { label: `Unstage${files}`, disabled: !staged.length, title: staged.length ? '' : 'Nothing is staged', onClick: () => stage.run(staged, false) },
      !files && changes[0].status === 'untracked' && { label: 'Add to .gitignore', onClick: () => addGitIgnore(project, repo, changes[0]) },
      { sep: true },
      { label: files ? `Discard changes of${files}…` : 'Discard changes…', danger: true, disabled: !undoable.length, title: undoable.length ? '' : 'Not possible for a conflict or a folder', onClick: () => discard.discard(undoable) },
    ];
  }

  /** For the prompt of the session that changed it: the one whose changes are shown, else each that did (tell-session.js). */
  function tellItems(file) {
    const ids = (who.known?.get(file.path) || []).map((one) => one.sessionId);
    const sessions = ids.includes(review?.sessionId) ? [review.sessionId] : ids;
    const lines = linesMeant(file);
    const { diff } = file;
    const spanNow = async () => {
      const now = await window.api.getProjectGitDiff(project.id, repo.path, file.path);
      if (!now?.ok) return null;
      return now.diff === diff ? window.TellSession.lineSpan(lines) : window.TellSession.movedSpan(lines, parseGitDiff(now.diff || '').hunks.flatMap((hunk) => hunk.lines));
    };
    return window.TellSession?.items(sessions, `${repo.root || repo.path}/${file.path}`, window.TellSession.lineSpan(lines), spanNow) || [];
  }

  /** What is selected in the diff of this file, and nowhere else on the page, or null. */
  function selectedIn(file) {
    const selection = getSelection();
    const range = selection.isCollapsed || !selection.rangeCount ? null : selection.getRangeAt(0);
    return range && file.body.contains(range.commonAncestorContainer) ? range : null;
  }

  /** The lines that are selected in its diff, else the one clicked last, else those of the change gone to. None that is not in sight. */
  function linesMeant(file) {
    if (!file.el || file.folded || !file.rows) return [];
    const range = selectedIn(file);
    if (range) {
      const side = split && (el.classList.contains('from-old') ? 'old' : 'new');
      return [...file.body.querySelectorAll('.gd-code')].filter((code) => range.intersectsNode(code) && (!side || code.closest('.gd-half').classList.contains(side))
        && !(range.endOffset === 0 && code.contains(range.endContainer))).map((code) => code._line);
    }
    const at = pointedInSight();
    if (at?.file === file) return [at.line];
    const change = current?.file === file && file.changes[current.index];
    if (!change || !inSight(rowsBox(file, change))) return [];
    return file.rows.slice(change.from, change.to).flatMap((row) => [row.line, row.left, row.right]).filter(Boolean);
  }

  const openOutside = (file) => window.FileMenu.showOpenMenu(`${repo.root || repo.path}/${file.path}`, rows.get(file.path) || file.parts.more, file.el ? lineInView(file) : null);

  function switchOf(label, choices, chosen, choose) {
    const group = gitEl('span', 'gd-switch');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', label);
    const buttons = choices.map(([value, text]) => {
      const button = gitButton('gd-switch-btn', text);
      button.onclick = () => choose(value);
      group.append(button);
      return [value, button];
    });
    const paint = () => { for (const [value, button] of buttons) button.setAttribute('aria-pressed', String(value === chosen())); };
    paint();
    return { el: group, paint };
  }

  // --- Where it is ---

  // Asked for often, so it does not make the page work out its layout: `sizes` keeps hasRoom.
  let hasRoom = false;
  const isShown = () => !destroyed && !document.hidden && !!scroller && el.isConnected && hasRoom;

  const sizes = new ResizeObserver(() => {
    if (!scroller) return;
    hasRoom = scroller.clientHeight > 0; // none while another view is in its place
    who.setShown(isShown());
    if (!isShown()) return;
    el.style.setProperty('--gd-bar-px', `${bar.offsetHeight}px`);
    // Chromium holds what is below this in its place when something above grows.
    scroller.style.scrollPaddingTop = `${bar.offsetHeight + 40}px`;
    el.style.setProperty('--gd-view-px', `${scroller.clientHeight}px`);
    applyLayout();
    pump();
    colorSoon();
  });

  function onScroll() {
    // The way to a file that was chosen (scrollBy) is no reason to choose another one: near the end of the page it does not get to the top.
    const byHand = scroller.scrollTop !== lastTop;
    // Hidden, or while the page is built again, it says 0.
    if (scroller.clientHeight) lastTop = scroller.scrollTop;
    if (scope === 'all' && byHand) followSoon();
  }

  function mount(host) {
    if (el.parentElement === host) return;
    unmount();
    host.replaceChildren(el);
    scroller = host.closest('.git-workspace-view');
    scroller.addEventListener('scroll', onScroll, { passive: true });
    near = new IntersectionObserver(onNear, { root: scroller, rootMargin: '700px 0px' });
    for (const file of files) if (file.el?.parentElement === pane) near.observe(file.el);
    for (const block of pane.querySelectorAll('.gd-block')) near.observe(block);
    sizes.observe(scroller);
    sizes.observe(bar);
    sizes.observe(pane);
    hasRoom = scroller.clientHeight > 0;
    scroller.scrollTop = lastTop;
    who.setShown(isShown());
  }

  function unmount() {
    if (!scroller) return;
    scroller.removeEventListener('scroll', onScroll);
    near.disconnect();
    sizes.disconnect();
    for (const file of files) file.near = false;
    scroller = null;
  }

  function onNear(entries) {
    if (!isShown()) return; // it reports again when it is shown
    const selection = getSelection();
    const selecting = !selection.isCollapsed && selection;
    for (const { target, isIntersecting, boundingClientRect } of entries) {
      if (target._file) target._file.near = isIntersecting;
      else if (isIntersecting) fill(target);
      else empty(target, boundingClientRect.height, selecting);
    }
    letGo();
    pump();
  }

  // --- The files ---

  function update(newProject, newRepo) {
    project = newProject;
    // The marks set while main was asked are not in its answer.
    const marks = new Map(newRepo.reviewed || []);
    if (newRepo !== repo && newRepo.marksAsked !== undefined && newRepo.marksAsked !== gitMarksSet) {
      for (const file of files) { if (file.mark) marks.set(file.path, file.mark); else marks.delete(file.path); }
      newRepo.reviewed = [...marks];
    }
    repo = newRepo;
    const there = new Set(repo.changes.map(change => change.path));
    for (const file of files) {
      if (there.has(file.path)) continue;
      file.el?.remove();
      if (near && file.el) near.unobserve(file.el);
      byPath.delete(file.path);
      file.parts?.stage.forget();
      if (current?.file === file) current = null;
    }
    files = repo.changes.map((change) => {
      const key = change.stamp && repo.head ? [repo.head, change.code, change.oldPath, change.stamp].join('\n') : null;
      let file = byPath.get(change.path);
      if (!file) byPath.set(change.path, file = { path: change.path, diff: null, error: '', hash: '', model: null, stale: true, folded: false, changedSince: false, near: false, mark: null, el: null });
      if (!key || key !== file.key || file.late) file.stale = true;
      if (file.change && file.change.code !== change.code) file.renew = true; // its header says another thing
      file.key = key;
      file.change = change;
      const mark = marks.get(change.path) || null;
      if (!!mark !== !!file.mark) { // set or taken off in another window
        file.folded = !!mark;
        file.refold = true;
      }
      file.mark = mark;
      return file;
    });
    const asked = gitTabState(project.id).review;
    if (asked && asked !== review && asked.folderPath === repo.path) startReview(asked);
    who.update(repo, review?.paths || []);
    arrange();
    showFiles();
    for (const file of files) settleMark(file);
    paintList();
    pump();
    globalThis.ChangesPage?.selected(project.id, selected?.path);
  }

  /** The file that was clicked in the list of the page Changes, once this is on screen. One that is not here is not waited for when this is how it is now. */
  function takePick() {
    const state = gitTabState(project.id);
    if (state.pick && (show(state.pick) || !state.reading)) state.pick = null;
  }

  /** Shows this file, whatever the list was narrowed to. False when it has no changes here. */
  function show(path) {
    const file = byPath.get(path);
    if (!file) return false;
    if (review && !listed.includes(file)) {
      review.show = 'all';
      whoseSwitch.paint();
      whoChanged();
    }
    pick(file);
    return true;
  }

  /** Which files are shown, and in which order. */
  function arrange() {
    const shown = review ? changedByShown(repo.changes, review, who.known, who.listed) : repo.changes;
    const inOrder = gitChangeGroups(shown).flatMap(([, changes]) => changes);
    parts = groups === 'session' && who.known ? changedByGroups(inOrder, who.known, sessionFilesName) : null;
    const order = groups === 'folder' ? gitTreeOrder(gitFileTree(shown)) : parts ? parts.flatMap(([, changes]) => changes) : inOrder;
    listed = order.map(change => byPath.get(change.path));
    const wanted = review?.select && listed.find(file => file.path === review.select);
    if (!wanted && who.known && review) review.select = null; // it is not in the list any more
    if (wanted) {
      selected = wanted;
      current = review.select = null;
      if (scope === 'all') requestAnimationFrame(() => { if (scroller && listed.includes(wanted)) toTop(wanted); });
    } else if (!listed.includes(selected)) {
      selected = listed.find(file => file.path === selected?.path) || listed[0] || null;
      current = null;
    }
  }
  let parts = null; // the groups by session, or null for those by kind

  /** Other files, another order, or other sessions at them: what is read stays where it is on the screen. */
  function whoChanged() {
    const keep = holdPlace();
    arrange();
    showFiles();
    for (const file of files) paintBy(file);
    paintList();
    pump();
    keep();
  }

  function setGroups(value) {
    groups = value;
    localStorage.setItem(GIT_GROUP_KEY, value);
    whoChanged();
  }

  function startReview(asked) {
    review = asked;
    selected = current = null;
    step += 1;
    lastTop = 0;
    if (scroller) scroller.scrollTop = 0;
    const name = sessionFilesName(review.sessionId);
    whoseSwitch = switchOf('Whose changes', [['all', 'All changes'], ['session', `Of \u201c${name}\u201d`], ...(review.paths ? [['turn', 'Of its last turn']] : [])], () => review.show, (value) => {
      review.show = value;
      whoseSwitch.paint();
      whoChanged();
    });
    whoseSwitch.el.children[1].title = `The files \u201c${name}\u201d changed. ${CHANGED_BY_HINT}`;
    whose.replaceChildren(whoseSwitch.el);
  }

  /** Said in place of the files when none is left to show. */
  function nothingText() {
    if (!who.known) return 'Reading which session changed what…';
    if (who.error) return who.hint;
    return `No change in this list is known to be ${review.show === 'turn' ? 'from the last turn of' : 'from'} \u201c${sessionFilesName(review.sessionId)}\u201d. What it changed may be committed or undone already.`;
  }

  /** The sections the scope asks for, in order, with as few moves as it takes. */
  function showFiles() {
    const wanted = (scope === 'all' ? listed.slice(0, GIT_FILES_AT_MOST) : selected ? [selected] : []);
    const keep = new Set(wanted.map(file => file.el));
    for (const child of [...pane.children]) {
      if (keep.has(child)) continue;
      if (near && child._file) { near.unobserve(child); child._file.near = false; }
      child.remove();
    }
    let at = pane.firstChild;
    for (const file of wanted) {
      if (!file.el) makeSection(file);
      if (file.renew || file.refold) paintHead(file);
      if (file.refold) paintBody(file);
      file.renew = file.refold = false;
      if (at === file.el) { at = at.nextSibling; continue; }
      pane.insertBefore(file.el, at);
      if (near) near.observe(file.el);
    }
    if (!listed.length && files.length) pane.append(gitEl('div', 'gd-note', nothingText()));
    if (wanted.length < listed.length && scope === 'all') pane.append(gitEl('div', 'gd-note', `The first ${GIT_FILES_AT_MOST} of ${listed.length} files. Pick any other one in the list with "One file", behind ⋯ above.`));
  }

  function makeSection(file) {
    file.el = gitEl('section', 'gd-file');
    file.el._file = file;
    file.head = gitEl('div', 'gd-head');
    file.body = gitEl('div', 'gd-body');
    file.el.append(file.head, file.body);
    paintHead(file);
    paintBody(file);
  }

  // Without a commit there are two diffs, and neither is the file against what was.
  const canEdit = (file) => !!repo.head && canOpen(file) && !file.error && gitTextPossible(file.change, file.model);

  const canOpen = (file) => file.change.status !== 'deleted' && !file.path.endsWith('/') && !file.model?.submodule;

  function paintHead(file) {
    if (!file.el) return;
    const { change, model } = file;
    const name = change.oldPath ? `${change.oldPath} → ${file.path}` : file.path;
    file.el.setAttribute('aria-label', name);
    // Built once, then only changed, so that the keyboard stays on its button.
    if (!file.parts) {
      const fold = gitButton('gd-fold', '');
      const arrow = gitEl('span', 'gd-arrow', '▾');
      arrow.setAttribute('aria-hidden', 'true');
      const code = gitEl('span');
      const path = gitEl('span', 'gd-path mono');
      fold.append(arrow, code, path);
      fold.onclick = () => setFolded(file, !file.folded);
      const since = gitEl('span', 'gd-since', 'Changed since you reviewed it');
      const lines = gitEl('span', 'gd-lines');
      const reviewed = gitEl('label', 'gd-reviewed');
      const box = gitEl('input');
      box.type = 'checkbox';
      box.onchange = () => setReviewed(file, box.checked);
      reviewed.append(box, gitEl('span', '', 'Reviewed'));
      reviewed.title = 'Folds the file until it changes again (R)';
      const edit = gitButton('gd-btn', 'Edit', 'Edit the file in its diff, at the line you point at (E). A double click on a line does it too');
      edit.onclick = () => editFile(file);
      const by = gitEl('span', 'gd-head-by');
      const staging = stage.buttons(change);
      const more = gitButton('gd-btn gd-more', '⋯', 'More: open it, discard its changes…');
      more.setAttribute('aria-label', `More for ${file.path}`);
      more.setAttribute('aria-haspopup', 'menu');
      more.onclick = () => showContextMenu(menuItems([file.change]), { anchor: more });
      file.parts = { fold, code, path, since, lines, box, edit, more, by, stage: staging };
      file.head.append(fold, by, since, lines, reviewed, staging.stage, staging.unstage, edit, more);
      paintBy(file);
    }
    const { fold, code, path, since, lines, box, edit } = file.parts;
    fold.title = name;
    fold.setAttribute('aria-expanded', String(!file.folded));
    code.className = `git-file-code ${change.status}`;
    code.textContent = gitChangeCode(change);
    code.title = gitChangeMeta(change);
    path.textContent = file.path;
    since.hidden = !file.changedSince;
    lines.replaceChildren();
    if (model && (model.added || model.removed)) {
      const more = model.clipped ? '+' : '';
      const plus = gitEl('span', 'git-plus', `+${model.added}${more}`);
      const minus = gitEl('span', 'git-minus', `−${model.removed}${more}`);
      plus.setAttribute('aria-label', `${model.added}${more} lines added`);
      minus.setAttribute('aria-label', `${model.removed}${more} lines removed`);
      plus.setAttribute('role', 'img');
      minus.setAttribute('role', 'img');
      lines.append(plus, minus);
    }
    box.checked = !!file.mark;
    box.disabled = !file.hash; // nobody has seen it yet
    box.setAttribute('aria-label', `Reviewed: ${file.path}`);
    file.parts.stage.paint(change);
    edit.hidden = !canEdit(file);
    edit.setAttribute('aria-label', `Edit ${file.path}`);
    file.el.classList.toggle('folded', file.folded);
  }

  /** Who changed it, in its header. Written anew only when it is another answer: the keyboard may be in it. */
  function paintBy(file) {
    if (!file.parts || !who.known) return;
    const [last, ...others] = who.known.get(file.path) || [];
    const key = last ? `${last.sessionId} ${sessionFilesName(last.sessionId)} ${others.length} ${sessionMap.has(last.sessionId)} ${file.change.status}` : '';
    if (file.byKey === key) return;
    file.byKey = key;
    file.parts.by.replaceChildren(...(last ? [changedByName(last.sessionId, 'gd-by-name', file.change.status === 'deleted' ? 'Before that, changed by' : 'Changed by',
      others.length ? `, and before that by ${others.length} more` : '')] : []));
    if (others.length) file.parts.by.append(` +${others.length}`);
  }

  const rowsOf = (file) => {
    if (file.rowsSplit !== split || !file.rows) {
      const made = gitDiffRows(file.model, split);
      file.rows = made.rows;
      file.changes = made.changes;
      file.takes = new Map(); // first row → its change, where that can be taken back
      if (canEdit(file)) for (const change of made.changes) if (gitBlockPossible(file.change, file.model, gitBlockOf(made.rows, change))) file.takes.set(change.from, change);
      file.rowsSplit = split;
    }
    return file.rows;
  };

  function paintBody(file) {
    if (!file.el) return;
    for (const block of file.blocks || []) { near?.unobserve(block); toColor.delete(block); }
    file.blocks = [];
    file.body.hidden = file.folded;
    file.body.style.minHeight = '';
    if (file.folded) { file.body.replaceChildren(); return; }
    const say = (text) => file.body.replaceChildren(gitEl('div', 'git-diff-empty', text));
    if (file.error) { say(''); tellIn(file.body.firstChild, file.error); return; }
    if (!file.model) {
      if (file.height) file.body.style.minHeight = `${file.height}px`;
      say('Loading diff…');
      return;
    }
    const { model } = file;
    const parts = [];
    const note = (text) => parts.push(gitEl('div', 'gd-note', text));
    const pictures = gitPicturesEl(file.path, file.pictures);
    for (const text of model.notes) if (!pictures || text !== GIT_NO_TEXT) note(text);
    if (pictures) parts.push(pictures);
    file.plain = model.lines > GIT_COLOR_LINES || model.chars > GIT_COLOR_CHARS;
    if (file.lateNote) note('This file could not be read again just now, so this may be an older diff.');
    if (model.clipped) note(`This diff is too long to show all of it. These are its first ${model.lines.toLocaleString('en-US')} lines.`);
    if (file.plain) note('Shown without colors: this diff is too large for them.');
    const rows = rowsOf(file);
    if (!rows.length && !parts.length) { say(file.diff ? 'The file is empty.' : 'There is no text to compare.'); return; }
    const digits = Math.max(3, String(Math.max(0, ...model.hunks.map(hunk => Math.max(hunk.oldNext, hunk.newNext)))).length);
    file.body.style.setProperty('--gd-digits', digits);
    for (let from = 0; from < rows.length; from += GIT_BLOCK) {
      const block = gitEl('div', 'gd-block');
      block._at = { file, from, to: Math.min(rows.length, from + GIT_BLOCK) };
      block.style.height = `${(block._at.to - from) * GIT_ROW_PX}px`;
      file.blocks.push(block);
      parts.push(block);
    }
    const sideways = file.body._sideways?.scrollLeft || 0; // 0 when it is not in the page
    if (!gitWraps() && rows.length) parts.push(gitSideScroll(file.body, gitDiffColumns(model)));
    file.body.replaceChildren(...parts);
    if (sideways && !gitWraps()) file.body._sideways.scrollLeft = sideways;
    if (near) for (const block of file.blocks) near.observe(block);
  }

  // --- The rows ---

  function fill(block) {
    const { file, from, to } = block._at;
    if (block._filled || !file.rows) return;
    block._filled = true;
    const open = canOpen(file);
    block.replaceChildren(...file.rows.slice(from, to).map((row, i) => {
      const el = rowEl(row, open);
      if (file.takes.has(from + i)) el.append(takeEl(file, file.takes.get(from + i)));
      return el;
    }));
    block.style.height = '';
    markCurrent(block);
    if (!file.plain) { toColor.add(block); colorSoon(); }
  }

  /** Far from the screen: an empty box of the same height. Text that is selected stays. */
  function empty(block, height, selection) {
    if (!block._filled || !height) return;
    if (selection && selection.containsNode(block, true)) return;
    block.style.height = `${height}px`;
    block.replaceChildren();
    block._filled = false;
    toColor.delete(block);
  }

  function numberEl(line, value, open) {
    if (value === null || !open) return gitEl('span', 'gd-no', value === null ? '' : value);
    const button = gitButton('gd-no', value, `Open the file at line ${line.at}`);
    button.tabIndex = -1; // O, and "Open file" in its menu, are the way for the keyboard
    button.setAttribute('aria-label', `Open the file at line ${line.at}`);
    button._line = line;
    return button;
  }

  function takeEl(file, change) {
    const button = gitButton('gd-take', '', 'Take back this change: the file gets the lines from before. Undo is in the status bar (T)');
    button.append(gitEl('span', 'gd-take-icon', '\u21a9'), gitEl('span', 'gd-take-text', 'Take back'));
    button.tabIndex = -1; // T is the way for the keyboard
    button.setAttribute('aria-label', `Take back the change at line ${change.line}`);
    button._take = { file, change };
    return button;
  }

  const SIGN = { add: '+', del: '−', ctx: '' };

  function codeEl(line) {
    const code = gitEl('span', 'gd-code');
    code._line = line;
    paintCode(code, []);
    return code;
  }

  function wordsOf(line) {
    if (!line.mate || !window.DiffColors) return [];
    if (line.words === undefined) {
      const [before, after] = line.kind === 'del' ? [line, line.mate] : [line.mate, line];
      const found = window.DiffColors.wordChanges(before.text, after.text);
      before.words = found ? found.old : [];
      after.words = found ? found.new : [];
    }
    return line.words;
  }

  function paintCode(code, colors) {
    const line = code._line;
    const text = line.text.length > GIT_LINE_CHARS ? line.text.slice(0, GIT_LINE_CHARS) : line.text;
    const words = wordsOf(line);
    if (!colors.length && !words.length) code.textContent = text;
    else code.replaceChildren(...gitPieces(text, colors, words).map(([piece, classes]) => (classes ? gitEl('span', classes, piece) : document.createTextNode(piece))));
    if (text !== line.text) code.append(gitEl('span', 'gd-aside', ` … ${(line.text.length - text.length).toLocaleString('en-US')} more characters`));
    if (line.mate && line.mate.cr !== line.cr) code.append(gitEl('span', 'gd-aside', line.cr ? ' line end CRLF' : ' line end LF'));
    if (line.noEnd) code.append(gitEl('span', 'gd-aside', ' no line end at the end of the file'));
  }

  function rowEl(row, open) {
    const el = gitEl('div', `gd-row ${row.kind}`);
    if (row.kind === 'hunk') {
      el.append(gitEl('span', 'gd-hunk', row.hunk.header));
      return el;
    }
    if (!split) {
      const { line } = row;
      el.append(numberEl(line, line.old, open), numberEl(line, line.new, open), gitEl('span', 'gd-sign', SIGN[line.kind]), codeEl(line));
      return el;
    }
    const [left, right] = row.kind === 'pair' ? [row.left, row.right] : [row.line, row.line];
    for (const [side, line] of [['old', left], ['new', right]]) {
      const half = gitEl('div', `gd-half ${side} ${line ? line.kind : 'none'}`);
      if (line) half.append(numberEl(line, line[side], open), gitEl('span', 'gd-sign', SIGN[line.kind]), codeEl(line));
      el.append(half);
    }
    return el;
  }

  // --- Colors ---

  /** Colors the lines of a block, or leaves it for the next time when `ms` for each text is not enough. */
  function colorBlock(block, ms) {
    const { file } = block._at;
    if (!window.DiffColors) { toColor.delete(block); return; } // the bundle could not be loaded
    if (file.language === undefined) {
      file.language = null;
      window.DiffColors.languageFor(file.path).then((language) => {
        if (!language) return;
        file.language = language;
        for (const each of file.blocks || []) if (each._filled) toColor.add(each);
        colorSoon();
      }, () => {}); // it stays plain
    }
    if (!file.language) { toColor.delete(block); return; }
    const texts = new Map(); // hunk → { old, new }: the lines of this block
    const codes = block.querySelectorAll('.gd-code');
    for (const code of codes) {
      const { hunk, kind } = code._line;
      if (!texts.has(hunk)) texts.set(hunk, { old: [], new: [] });
      texts.get(hunk)[kind === 'del' ? 'old' : 'new'].push(code);
    }
    const ready = [];
    for (const [hunk, sides] of texts) {
      for (const side of ['old', 'new']) {
        const lines = sides[side];
        if (!lines.length) continue;
        lines.sort((a, b) => a._line.from - b._line.from);
        const state = (hunk.states ||= {})[side] ||= window.DiffColors.colorText(gitHunkText(hunk, side), file.language);
        const last = lines.at(-1)._line;
        const found = window.DiffColors.colors(state, lines[0]._line.from, last.from + last.text.length, ms);
        if (!found) return; // it is still in toColor, for the next time
        ready.push([lines, found]);
      }
    }
    toColor.delete(block);
    for (const [lines, found] of ready) {
      let i = 0;
      for (const code of lines) {
        const { from, text } = code._line;
        const end = from + text.length;
        while (i < found.length && found[i][1] <= from) i += 1;
        const own = [];
        for (let j = i; j < found.length && found[j][0] < end; j += 1) own.push([found[j][0] - from, found[j][1] - from, found[j][2]]);
        if (own.length) paintCode(code, own);
      }
    }
  }

  function colorSoon() {
    if (coloring || !toColor.size) return;
    coloring = requestIdleCallback(() => {
      coloring = 0;
      if (!isShown()) return;
      const until = performance.now() + GIT_SLICE_MS;
      for (const block of [...toColor]) {
        if (!block._filled || !block.isConnected) { toColor.delete(block); continue; }
        colorBlock(block, GIT_SLICE_MS);
        if (performance.now() > until) break;
      }
      colorSoon();
    }, { timeout: 200 });
  }

  // --- Reading the diffs ---

  /** What to read next: a file near the screen first, then a reviewed one that may have changed. */
  function nextToRead() {
    const isDue = (file) => file.stale && !file.reading;
    if (scope === 'one' && selected && isDue(selected)) return selected;
    return listed.find(file => file.near && isDue(file)) || files.find(file => file.mark && isDue(file) && (!file.key || file.key !== file.mark.key));
  }

  function pump() {
    while (loading < GIT_LOADS_AT_ONCE && isShown()) {
      const file = nextToRead();
      if (!file) return;
      read(file);
    }
  }

  function read(file) {
    const { key } = file;
    const { stamp } = file.change;
    loading += 1;
    file.stale = false;
    const { oldPath, code } = file.change;
    const editor = needEditor();
    const pictures = readGitPictures(file.path, () => window.api.getProjectGitPictures(project.id, repo.path, file.path, code.includes('R') ? oldPath : null));
    return file.reading = window.api.getProjectGitDiff(project.id, repo.path, file.path)
      .then(result => (result?.ok ? { diff: result.diff || '' } : { error: result?.error || 'This diff could not be read. Read the changes again, or open the file.' }))
      .catch(err => ({ error: err?.message || 'This diff could not be read. Read the changes again, or open the file.' }))
      // The words and the colors of a diff need the bundle; without it the text is plain.
      .then(async (answer) => { await editor; return { ...answer, seen: await pictures }; })
      .then(({ diff = '', error = '', seen }) => {
        loading -= 1;
        file.reading = null;
        file.taking = false;
        if (destroyed || byPath.get(file.path) !== file) return;
        // It changed again meanwhile, or nothing says whether it did.
        if (file.key !== key) file.stale = true;
        // No answer in time says nothing about the file: what was read of it stays, and so does its mark.
        // The next reading of the list asks again.
        if (error) {
          file.late = /timed out/.test(error);
          file.lateNote = file.late && !!file.model && !file.error;
          if (!file.lateNote) Object.assign(file, { error, hash: '', diff: '', model: parseGitDiff(''), rows: null });
          paintBody(file);
          paintHead(file);
          pump();
          return;
        }
        const wasLate = file.lateNote;
        file.late = file.lateNote = false;
        const same = file.model && file.diff === diff && file.error === error;
        file.hash = gitDiffHash(diff);
        file.hashKey = key;
        file.seenStamp = stamp;
        if (!same) {
          const keep = file.model ? holdPlace() : null;
          file.diff = diff;
          file.error = error;
          file.pictures = seen; // another picture has another diff: the hash of its content is in it
          file.model = parseGitDiff(diff);
          file.rows = null;
          if (current?.file === file) leaveChange();
          settleMark(file);
          paintBody(file);
          keep?.();
        } else {
          settleMark(file);
          if (wasLate) paintBody(file);
        }
        paintHead(file);
        pump();
      });
  }

  /** The diffs far away go when all of them are too much. They are read again on the way back. */
  function letGo() {
    const sizeOf = (file) => (file.diff?.length || 0) + gitPicturesLength(file.pictures);
    let chars = files.reduce((sum, file) => sum + sizeOf(file), 0);
    if (chars < GIT_KEPT_CHARS) return;
    for (const file of files) {
      if (chars < GIT_KEPT_CHARS) return;
      if (file.near || file === selected || !file.diff) continue;
      chars -= sizeOf(file);
      file.height = file.folded ? 0 : file.body?.offsetHeight || 0;
      Object.assign(file, { diff: null, pictures: null, model: null, rows: null, stale: true, seenStamp: null });
      paintBody(file);
    }
  }

  // --- Folding and marking ---

  function setFolded(file, folded) {
    if (file.folded === folded) return;
    file.folded = folded;
    paintHead(file);
    paintBody(file);
    // Its header was held at the top, with the start of the file above the screen.
    if (scroller && file.el.getBoundingClientRect().top < topLine()) scrollBy(file.el.getBoundingClientRect().top - topLine());
  }

  /** Takes the mark off a file whose diff is not the one that was marked. */
  function settleMark(file) {
    if (!file.mark || !file.hash || file.stale || file.reading || file.hashKey !== file.key) return;
    if (file.mark.hash !== file.hash) {
      file.changedSince = true;
      file.folded = false;
      saveMark(file, null);
      paintBody(file);
      paintHead(file);
      paintCounts();
    } else if (file.mark.key !== file.key) saveMark(file, { hash: file.hash, key: file.key });
  }

  function saveMark(file, mark) {
    file.mark = mark;
    gitMarksSet += 1;
    repo.reviewed = files.filter(each => each.mark).map(each => [each.path, each.mark]);
    window.api.setProjectGitReviewed(project.id, repo.path, file.path, mark)
      .then((reply) => { if (reply?.error) throw new Error(reply.error); })
      .catch((err) => showStatusNote({ key: 'git-reviewed', error: true, text: `The mark on ${file.path} was not saved. It is gone when this list is closed. ${err.message}` }));
  }

  function setReviewed(file, on) {
    if (!file.hash) return;
    file.changedSince = false;
    saveMark(file, on ? { hash: file.hash, key: file.hashKey } : null);
    setFolded(file, on);
    paintHead(file);
    paintCounts();
  }

  function paintCounts() {
    const reviewed = listed.filter(file => file.mark).length;
    count.textContent = reviewed ? `${reviewed} of ${listed.length} reviewed` : `${listed.length} changed ${listed.length === 1 ? 'file' : 'files'}`;
    stage.paintAll();
    gitCommit.place(commitSlot, project, repo, gitStaged(listed.map(file => file.change)).length);
    for (const [path, row] of rows) row.classList.toggle('reviewed', !!byPath.get(path)?.mark);
    markRow();
  }

  let marked = null; // the row of the selected file
  function markRow() {
    const folder = selected && groups === 'folder' ? gitFolderHiding(selected.path, closed) : null;
    const row = rows.get(selected?.path) || null;
    for (const each of list.querySelectorAll('.git-folder-row.holds-selected')) if (each._folder !== folder) each.classList.remove('holds-selected');
    if (folder) folderRow(folder)?.classList.add('holds-selected');
    if (row === marked) return;
    marked?.classList.remove('selected');
    marked?.setAttribute('aria-pressed', 'false');
    row?.classList.add('selected');
    row?.setAttribute('aria-pressed', 'true');
    marked = row;
  }

  // --- The list ---

  /** The line of a closed folder. It can stand in one line with those below it. */
  const folderRow = (folder) => [...list.querySelectorAll('.git-folder-row')].find(row => row._folder === folder);

  function foldFolder(folder, close) {
    if (close) closed.add(folder); else closed.delete(folder);
    paintList();
  }

  function paintList() {
    const { known } = who;
    hint.textContent = known ? who.hint : 'Reading which session changed what…';
    // How it is known is of use where the sessions are the order, or when it could not be found out.
    hint.hidden = groups !== 'session' && !who.error;
    const names = new Map(); // a renamed session, or one that can be opened now, is written anew
    const nameOf = (id) => { if (!names.has(id)) names.set(id, [sessionFilesName(id), sessionMap.has(id)]); return names.get(id); };
    const key = JSON.stringify([!!known, groups, !!parts, groups === 'folder' && [...closed], listed.map(({ change }) => [change.path, change.oldPath, change.code, (known?.get(change.path) || []).map(one => [one.sessionId, nameOf(one.sessionId)])])]);
    if (key !== listKey) {
      listKey = key;
      const hold = gitHoldList(list);
      const back = rememberFocus(list); // press-keys.js
      const at = list.contains(document.activeElement) ? document.activeElement : null;
      const focused = at && (at._path || at.closest('.git-file-line')?.firstChild._path);
      const folder = at?._folder;
      const kind = at?.classList[0];
      paintGitFileList(list, listed.map(file => file.change), {
        tree: groups === 'folder' ? { closed, onFold: foldFolder } : null,
        groups: parts?.map(([id, changes]) => [changedByHeading(id), changes]),
        by: (change) => known && changedByLine(change, known.get(change.path), { grouped: !!parts, unfolded }),
        onPick: (change) => pick(byPath.get(change.path)),
      });
      rows = new Map([...list.querySelectorAll('.git-file-row')].map(row => [row._path, row]));
      hold();
      if (folder) folderRow(folder)?.focus({ preventScroll: true });
      const line = focused && rows.get(focused);
      if (line) (line.parentElement.className === 'git-file-line' && line.parentElement.querySelector(`.${kind}`) || line).focus({ preventScroll: true });
      back(); // the file is not in the list any more
    }
    picked.paint();
    paintCounts();
  }

  function pick(file) {
    if (!file) return;
    step += 1;
    select(file);
    setFolded(file, false); // a click on a name is to see it, also of one that was reviewed
    toTop(file);
    pump();
  }

  function select(file) {
    if (selected === file) return;
    selected = file;
    globalThis.ChangesPage?.selected(project.id, file.path);
    if (scope === 'one') { current = null; showFiles(); paintPlace(); }
    markRow();
    if (marked) gitShowInList(list, marked);
  }

  let following = 0;
  function followSoon() {
    if (!following) following = requestAnimationFrame(() => {
      following = 0;
      const file = isShown() && topFile();
      if (file) select(file);
    });
  }

  // --- Places ---

  /** Where the files begin on the screen: below the bar. */
  const topLine = () => scroller.getBoundingClientRect().top + bar.offsetHeight;
  const headPx = (file) => file.head.offsetHeight;
  function scrollBy(px) { scroller.scrollTop += px; lastTop = scroller.scrollTop; }

  /** The file at the top of the screen. */
  function topFile() {
    const shownFiles = scope === 'all' ? listed.slice(0, GIT_FILES_AT_MOST) : [selected];
    let low = 0;
    let high = shownFiles.length - 1;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (shownFiles[middle].el.getBoundingClientRect().bottom > topLine() + 1) high = middle; else low = middle + 1;
    }
    return shownFiles[low] || null;
  }

  /** Puts something at a height, and again when what comes near has another height than its box had. */
  async function settle(measure, mine = step) {
    for (let i = 0; i < 4; i += 1) {
      if (mine !== step || !scroller) return;
      const off = measure();
      if (i && Math.abs(off) < 2) return;
      scrollBy(off);
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }
  }

  function toTop(file) {
    const off = () => file.el.getBoundingClientRect().top - topLine();
    // In the scope "one" the file is on screen already, unless its start is above it.
    if (scope === 'all' || off() < 0) return settle(off);
  }

  /** Not while the file is read again: settle() asks over several frames. */
  const hasRow = (file, index) => !!file.blocks?.[Math.floor(index / GIT_BLOCK)];

  function rowBox(file, index) {
    const block = file.blocks[Math.floor(index / GIT_BLOCK)];
    const row = block._filled && block.children[index % GIT_BLOCK];
    if (row) return row.getBoundingClientRect().top;
    return block.getBoundingClientRect().top + (index % GIT_BLOCK) * GIT_ROW_PX;
  }

  /** Call it before a change of the rows above or on the screen, and its answer after it. */
  function holdPlace() {
    if (!isShown()) return () => {};
    const file = topFile();
    if (!file?.rows || !file.blocks?.length || file.folded) return () => {};
    const line = topLine() + headPx(file);
    const at = firstRowBelow(file, line);
    if (at < 0) return () => {};
    const row = file.rows[at];
    const wanted = row.line || row.right || row.left || row.hunk;
    const above = rowBox(file, at) - line;
    if (rowBox(file, 0) >= line) return () => {}; // its first row is on screen: nothing to hold
    return () => {
      if (!file.rows || !file.blocks.length) return;
      const now = file.rows.findIndex(each => [each.line, each.left, each.right, each.hunk].some(other => other
        && (other === wanted || (wanted.at && other.at === wanted.at && other.kind === wanted.kind && other.text === wanted.text))));
      if (now < 0) return;
      fill(file.blocks[Math.floor(now / GIT_BLOCK)]);
      settle(() => (hasRow(file, now) ? rowBox(file, now) - topLine() - headPx(file) - above : 0));
    };
  }

  function firstRowBelow(file, y) {
    let low = 0;
    let high = file.rows.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (rowBox(file, middle) >= y - 1) high = middle; else low = middle + 1;
    }
    return low < file.rows.length ? low : -1;
  }

  // --- The layout and the scope ---

  function setLayout(value) {
    layout = value;
    localStorage.setItem(GIT_LAYOUT_KEY, value);
    applyLayout();
  }

  function applyLayout() {
    if (!scroller) return;
    const fits = pane.clientWidth >= GIT_SPLIT_MIN_PX;
    narrow.hidden = !(layout === 'split' && !fits);
    const now = layout === 'split' && fits;
    if (now === split) return;
    const keep = holdPlace();
    split = now;
    el.classList.toggle('split', split);
    for (const file of files) file.rows = null;
    drawAnew(keep);
  }

  function applyWrap() {
    const keep = holdPlace();
    paintWrap();
    drawAnew(keep);
  }

  /** All rows get another height. keep: of holdPlace(), from before. */
  function drawAnew(keep) {
    step += 1;
    for (const file of files) if (file.model && file.el) paintBody(file);
    keep();
  }

  function setScope(value) {
    if (scope === value) return;
    const file = topFile() || selected;
    scope = value;
    localStorage.setItem(GIT_SCOPE_KEY, value);
    selected = file;
    step += 1;
    showFiles();
    markRow();
    if (file) settle(() => file.el.getBoundingClientRect().top - topLine());
    pump();
  }

  // --- From change to change ---

  function markCurrent(block) {
    const { file, from } = block._at;
    const change = current?.file === file && file.changes?.[current.index];
    [...block.children].forEach((row, i) => row.classList.toggle('current', !!change && from + i >= change.from && from + i < change.to));
  }

  function paintPlace(say) {
    for (const block of pane.querySelectorAll('.gd-block')) if (block._filled) markCurrent(block);
    const known = current && current.index >= 0 && current.file.changes;
    place.textContent = known ? `${current.index + 1} of ${current.file.changes.length}` : '';
    if (say) spoken.textContent = say;
  }

  let left = null; // { file, line }: the change gone to last, when the diff of its file became another one
  function leaveChange() {
    left = { file: current.file, line: current.file.changes?.[current.index]?.line || 1 };
    current = null;
    place.textContent = '';
  }

  /** The first change from there on, while the place is on screen: so N goes on after a line was corrected or taken back. */
  function changeAfterLeft(file) {
    if (left?.file !== file) return -1;
    const row = file.rows.findIndex(({ line, left: old, right }) => (line || right || old)?.at >= left.line);
    if (row < 0 || !inSight(rowsBox(file, { from: row, to: row + 1 }))) return -1;
    const index = file.changes.findIndex(change => change.line >= left.line);
    return index < 0 ? file.changes.length : index;
  }

  /** Where a step begins: the change gone to last while it is on screen, else what is at the top. */
  function startOfStep() {
    const line = topLine();
    const bottom = scroller.getBoundingClientRect().bottom;
    if (current && current.file.el?.isConnected) {
      const { file, index } = current;
      const top = index < 0 || file.folded || !file.blocks.length ? file.el.getBoundingClientRect().top : rowBox(file, file.changes[index].from);
      if (top > line - 2 && top < bottom) return { ...current, on: true };
    }
    const file = topFile();
    if (!file) return null;
    if (!file.rows || file.folded || !file.blocks.length) return { file, index: -1, on: false };
    const after = changeAfterLeft(file);
    if (after >= 0) return { file, index: after, on: false };
    const y = line + headPx(file);
    let index = 0;
    while (index < file.changes.length && rowBox(file, file.changes[index].from) < y) index += 1;
    return { file, index, on: false }; // the first change below the top
  }

  async function goChange(way) {
    if (!isShown() || !listed.length) return;
    const mine = step += 1;
    const start = startOfStep();
    if (!start) return;
    let { file, index } = start;
    if (way > 0) index = start.on ? index + 1 : Math.max(index, 0);
    else index -= 1;
    for (;;) {
      if (!file.mark && !file.folded) {
        if (scope === 'one') select(file);
        if (!file.model || file.stale) {
          if (!file.model) await toTop(file);
          if (file.stale && !file.reading) read(file);
          await file.reading;
          if (mine !== step || destroyed || !scroller) return;
        }
        rowsOf(file);
        const { changes } = file;
        if (index === Infinity) index = changes.length - 1;
        if (index >= 0 && index < changes.length) { await arrive(file, index, mine); return; }
        // Nothing to step through in it (a picture, a new name): it is a stop of its own.
        if (!changes.length && !(start.on && file === start.file)) { await arrive(file, -1, mine); return; }
      }
      const other = listed[listed.indexOf(file) + way];
      if (!other || (scope === 'all' && listed.indexOf(other) >= GIT_FILES_AT_MOST)) {
        spoken.textContent = '';
        paintPlace(way > 0 ? 'No change after this one' : 'No change before this one');
        place.textContent = way > 0 ? 'Last change' : 'First change';
        return;
      }
      file = other;
      index = way > 0 ? 0 : Infinity;
    }
  }

  async function arrive(file, index, mine) {
    pointed = left = null;
    current = { file, index };
    select(file);
    current = { file, index }; // select() forgets it
    if (index < 0) {
      paintPlace(`${file.path}: no lines to compare`);
      await settle(() => file.el.getBoundingClientRect().top - topLine(), mine);
      return;
    }
    const { from, line } = file.changes[index];
    for (const at of [Math.floor(from / GIT_BLOCK), Math.floor(from / GIT_BLOCK) + 1]) if (file.blocks[at]) fill(file.blocks[at]);
    paintPlace(`${file.path}, line ${line}, change ${index + 1} of ${file.changes.length}`);
    await settle(() => {
      if (!hasRow(file, from)) return 0;
      const top = topLine() + headPx(file);
      return rowBox(file, from) - top - (scroller.getBoundingClientRect().bottom - top) / 4;
    }, mine);
    if (mine === step && hasRow(file, from)) gitSideShow(file.body, file.blocks[Math.floor(from / GIT_BLOCK)].children[from % GIT_BLOCK]);
  }

  // --- Opening a file, and the keys ---

  function openFile(file, line) {
    if (!canOpen(file)) return;
    const change = file.changes?.[current?.file === file && current.index >= 0 ? current.index : 0];
    keysWait(openGitFile(project, repo, file.path, line || change?.line || 1));
  }

  // A file that is on its way to its editor. The letters typed meanwhile are meant for that one.
  let opening = null;
  function keysWait(opened) {
    opening = opened;
    opened.finally(() => { if (opening === opened) opening = null; });
  }

  let pointed = null; // { file, line }: clicked last
  const inSight = (box) => box.bottom > topLine() && box.top < scroller.getBoundingClientRect().bottom;
  const codeOf = ({ file, line }) => [...(file.el?.querySelectorAll('.gd-code') || [])].find(code => code._line === line);
  const pointedInSight = () => {
    const code = pointed && codeOf(pointed);
    return code && inSight(code.getBoundingClientRect()) ? pointed : null;
  };

  /** The line that was clicked, else that of the change gone to, else the first one in view. */
  function lineToEdit(file) {
    const at = pointedInSight();
    if (at?.file === file) return at.line;
    const wanted = lineInView(file);
    const lines = file.rows.flatMap(row => [row.line, row.right, row.left]).filter(Boolean);
    return lines.find(line => line.at === wanted && line.kind !== 'ctx') || lines.find(line => line.at === wanted) || lines[0];
  }

  function editFile(file, line = null, column = 1) {
    if (!canEdit(file)) return;
    rowsOf(file);
    keysWait(editGitFile({ project, repo, file, line: line || lineToEdit(file), column, split }));
  }

  /** One at a time in a file, and the next one when its new diff is there: read() takes `taking` off. */
  async function takeBack(file, change) {
    if (file.taking || file.takes?.get(change.from) !== change) return;
    file.taking = true;
    if (!await takeBackGitChange({ project, repo, file, change })) file.taking = false;
  }

  /** The change gone to with N and P: the one that has the mark at its side. */
  function takeCurrent() {
    const { file, index } = current || {};
    const change = index >= 0 && !file.folded && file.rows && file.changes[index];
    if (!change || !inSight(rowsBox(file, change))) spoken.textContent = place.textContent = 'Go to a change first (N)';
    else if (!file.takes.has(change.from)) spoken.textContent = place.textContent = 'This change cannot be taken back here';
    else takeBack(file, change);
  }

  const rowsBox = (file, { from, to }) => ({ top: rowBox(file, from), bottom: rowBox(file, to - 1) + GIT_ROW_PX });

  /** For an editor outside: the change gone to while it is on screen, else the first line of the file that can be seen. */
  function lineInView(file) {
    if (!file.rows?.length || file.folded || !file.blocks.length) return file.changes?.[0]?.line || null;
    const top = topLine() + headPx(file);
    const bottom = scroller.getBoundingClientRect().bottom;
    const change = current?.file === file && file.changes[current.index];
    if (change && rowBox(file, change.from) >= top && rowBox(file, change.from) < bottom) return change.line;
    for (let i = Math.max(0, firstRowBelow(file, top)); i < file.rows.length; i += 1) {
      const row = file.rows[i];
      const at = (row.line || row.right || row.left)?.at;
      if (at) return at;
    }
    return file.changes[0]?.line || null;
  }

  /** The file a key is meant for: that of the change gone to, else the one at the top. */
  function fileOfKey() {
    if (scope === 'one') return selected;
    const box = current?.file.el?.getBoundingClientRect();
    return box && box.bottom > topLine() && box.top < scroller.getBoundingClientRect().bottom ? current.file : topFile();
  }

  function onKey(e) {
    if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || !isShown() || scroller.inert) return;
    const at = document.activeElement;
    const page = scroller.closest('#project-viewer, #changes-viewer');
    if (at && at !== document.body && !page?.contains(at)) return;
    if (at && (at.isContentEditable || at.matches('input:not([type="checkbox"]), textarea, select'))) return;
    const act = {
      n: () => goChange(1),
      p: () => goChange(-1),
      e: () => { const file = pointedInSight()?.file || fileOfKey(); if (file && !e.repeat) editFile(file); },
      t: () => { if (!e.repeat) takeCurrent(); },
      o: () => { const file = fileOfKey(); if (file && !e.repeat) openFile(file); },
      r: () => { const file = fileOfKey(); if (file && !e.repeat) setReviewed(file, !file.mark); },
      s: () => { const file = fileOfKey(); if (file && !e.repeat) stage.toggle(file.change); },
    }[e.key.toLowerCase()];
    if (!act) return;
    e.preventDefault();
    if (!opening) act();
  }

  pane.addEventListener('click', (e) => {
    const button = e.target.closest('button.gd-no');
    if (button) openFile(button.closest('.gd-file')._file, button._line.at);
    const take = e.target.closest('button.gd-take');
    if (take) takeBack(take._take.file, take._take.change);
    const code = e.target.closest('.gd-code');
    if (code) pointed = { file: code.closest('.gd-file')._file, line: code._line };
  });
  // Where the eye is when something is wrong: the menu of the file, for the lines that are selected or this one.
  pane.addEventListener('contextmenu', (e) => {
    const file = e.target.closest('.gd-file')?._file;
    if (!file) return;
    e.preventDefault();
    const code = (e.target.closest('.gd-half') || e.target.closest('.gd-row'))?.querySelector('.gd-code');
    const text = selectedIn(file) ? getSelection().toString() : '';
    if (code && !text) pointed = { file, line: code._line };
    showContextMenu([...(text ? [{ label: 'Copy', onClick: () => copyText(text) }, { sep: true }] : []), ...menuItems([file.change])], { x: e.clientX, y: e.clientY });
  });
  pane.addEventListener('dblclick', (e) => {
    const code = e.target.closest('.gd-code');
    if (!code || e.button) return;
    // The browser has chosen the word: its start is the place in the line.
    const word = getSelection();
    let column = 1;
    if (word.rangeCount && code.contains(word.getRangeAt(0).startContainer)) {
      const before = document.createRange();
      before.setStart(code, 0);
      before.setEnd(word.getRangeAt(0).startContainer, word.getRangeAt(0).startOffset);
      column += before.toString().length;
    }
    editFile(code.closest('.gd-file')._file, code._line, column);
  });
  // A selection side by side takes the text of the side it began on.
  pane.addEventListener('mousedown', (e) => {
    const half = e.target.closest('.gd-half');
    el.classList.toggle('from-old', !!half?.classList.contains('old'));
    el.classList.toggle('from-new', !!half?.classList.contains('new'));
  });
  const onVisible = () => { who.setShown(isShown()); if (isShown()) { pump(); colorSoon(); } };
  document.addEventListener('keydown', onKey);
  document.addEventListener('visibilitychange', onVisible);

  function destroy() {
    destroyed = true;
    who.destroy();
    unmount();
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('visibilitychange', onVisible);
    if (coloring) cancelIdleCallback(coloring);
    el.remove();
  }

  return { mount, update, show, takePick, destroy, touched: who.touched };
}

// Counts the marks set in this window. An answer that was asked for before the
// last one does not know it.
let gitMarksSet = 0;
