// git-graph-view.js: one History view: the commit list with its graph, and
// beside it the chosen commit, its files and a file's diff. Read only.
//
//   const view = createGitGraphView(source);   { sessionId } or { projectId, folderPath }
//   view.mount(host);  view.focus();  view.destroy();
//   view.show({ hash, ref })       chooses this commit; one that is not in the list is looked for in its branch
//   { openNewest: true } opens the first row at once: the files that are not committed, if there are any
//   watchOnScreen(element, tell)   for git-worktrees-view.js too
//
// Follows doctly/switchboard fedffd5 (public/project-git-graph-view.js) in
// what it shows. It is written anew: upstream paints HTML strings over the
// whole tab for each click; this builds elements, and puts every commit text,
// name, branch, path and diff line in through textContent.
//
// It asks main to watch the repository only while it can be seen: not hidden,
// not on another tab, not in a minimized or covered window.
//
// Depends on: git-graph-layout.js, git-graph-render.js, git-page-menu.js, view-menu.js, window.api.

(function (root) {
  const FIRST_PAGE = 300;
  const NEXT_PAGE = 200;
  const MAX_ROWS = 10_000;     // every refresh reads and places all of them
  const SPARE_ROWS = 40;       // built above and below those that can be seen
  const ANSWER_MAX = 5000;     // main's own limit for one answer
  const KEY_DELAY_MS = 120;    // holding an arrow key does not load every commit
  const PREFS_KEY = 'gitGraph.ui';

  const STATES = {
    'no-folder': 'This folder does not exist any more',
    'no-git': 'Git was not found on this computer',
    'not-a-repo': 'This folder is not a Git repository',
  };
  const CODES = { added: 'A', modified: 'M', deleted: 'D', renamed: 'R', untracked: '?', conflicted: '!' };

  const el = makeEl; // utils.js

  function button(className, label, title, onClick) {
    const btn = el('button', className, label);
    if (title) btn.title = title;
    btn.addEventListener('click', onClick);
    return btn;
  }

  function loadPrefs() {
    try { return JSON.parse(localStorage.getItem(PREFS_KEY)) || {}; } catch { return {}; }
  }
  function savePrefs(prefs) {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch {}
  }

  /** Calls back with true when the element comes on screen and false when it leaves it. Returns the way to stop. */
  function watchOnScreen(element, tell) {
    let shown = false;
    const report = () => tell(shown && !document.hidden);
    // Hidden with display:none, taken off the page, on another tab: all of
    // them reach the observer, so nobody has to remember to call.
    const observer = new IntersectionObserver((entries) => { shown = entries[entries.length - 1].isIntersecting; report(); });
    observer.observe(element);
    document.addEventListener('visibilitychange', report);
    return () => { observer.disconnect(); document.removeEventListener('visibilitychange', report); };
  }

  // One listener for the window; each view hears of its own repository.
  const views = new Map();
  let nextId = 1;
  let listening = false;
  function listen() {
    if (listening) return;
    listening = true;
    window.api.onGitGraphChanged((viewId, stamp) => { const changed = views.get(viewId); if (changed) changed(stamp); });
  }

  function createGitGraphView(source, { onScreen = watchOnScreen, openNewest = false } = {}) {
    const id = nextId++;
    const prefs = loadPrefs();
    const show = { ref: '', remotes: prefs.remotes !== false, tags: prefs.tags !== false };
    let destroyed = false;
    let visible = false;
    let stamp = null;          // the repository as the list shows it
    let data = null;           // main's answer, with every page loaded so far
    let signature = '';
    let rows = [];
    let layout = [];           // a place in the graph for each row
    let lines = null;          // gitGraphLines(rows, layout)
    let drawn = new Map();     // the rows that are on the page: index -> element
    let refsByHash = new Map();
    // What the pane shows. hash is the row it belongs to ('' for the open
    // changes). from and to are there when two sides are compared; to is null
    // for the files on disk. other is the second row of a comparison.
    let chosen = null;
    let openFile = '';         // the path whose diff is shown
    let diffEl = null;         // where it is shown, once the pane has files
    let loading = null;        // 'first' | 'names' (other names at the commits: the place stays) | 'refresh' | 'more'
    let again = false;         // a change came during a load
    let loadSeq = 0;
    let paneSeq = 0;
    let keyTimer = null;
    let found = [];
    let foundAt = -1;
    let hits = new Set();      // found, for a quick look
    let wanted = null;         // { hash, ref } of show(), until it is found
    let listTop = 0;
    let paneTop = 0;

    // --- The frame ---

    const rootEl = el('div', 'gg-view');
    rootEl.tabIndex = -1; // has the keyboard while there is no list
    rootEl.setAttribute('role', 'region');
    rootEl.setAttribute('aria-label', 'Commits');
    const bar = el('div', 'gg-bar');
    const refSelect = el('select', 'gg-ref');
    refSelect.id = `gg-ref-${id}`;
    refSelect.title = 'Which history to show';
    refSelect.addEventListener('change', () => { show.ref = refSelect.value; load('first'); });
    // Chosen once and then kept: behind the dots, as in the other views of the Git tab.
    const tick = (key, label) => root.ViewMenu.tick(label, show[key], () => {
      show[key] = !show[key];
      savePrefs({ remotes: show.remotes, tags: show.tags });
      load('names');
    });
    const find = el('input', 'gg-find');
    find.type = 'text';
    find.id = `gg-find-${id}`;
    find.placeholder = 'Find in the loaded commits';
    find.addEventListener('input', () => search(0));
    find.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); step(e.shiftKey ? -1 : 1); }
      // The first Escape clears the search; the next one may close the panel.
      if (e.key === 'Escape' && find.value) { e.preventDefault(); e.stopPropagation(); find.value = ''; search(0); }
    });
    const findCount = el('span', 'gg-find-count');
    const more = root.GitPageMenu.button('More for the history', 'More: which names are shown, refresh', () => [
      { head: 'Names at the commits' }, tick('remotes', 'Remote branches'), tick('tags', 'Tags'), { sep: true }, root.GitPageMenu.refresh(() => load('refresh')),
    ]);
    bar.append(refSelect, find, findCount, more);
    rootEl.addEventListener('keydown', (e) => {
      if (e.key !== 'F5' || e.repeat || e.ctrlKey || e.shiftKey || e.altKey || e.metaKey) return;
      e.preventDefault();
      load('refresh');
    });

    const where = el('div', 'gg-where');
    const note = el('div', 'gg-note');
    note.setAttribute('role', 'status');

    const split = el('div', 'gg-split');
    const list = el('div', 'gg-list');
    list.id = `gg-list-${id}`;
    list.tabIndex = 0;
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', 'Commits, newest first');
    list.addEventListener('keydown', onListKey);
    list.addEventListener('scroll', () => {
      listTop = list.scrollTop;
      draw();
      if (list.scrollTop + list.clientHeight >= list.scrollHeight - 200) loadMore();
    });
    // As high as all rows, with only the rows near the visible ones in it.
    const canvas = el('div', 'gg-canvas');
    const part = el('div', 'gg-drawn');
    const graph = el('div', 'gg-graph');
    for (const box of [canvas, part]) box.setAttribute('role', 'presentation');
    canvas.append(part);
    list.append(canvas);
    const sizes = new ResizeObserver(() => draw());
    sizes.observe(list);
    const pane = el('div', 'gg-pane');
    pane.addEventListener('scroll', () => { paneTop = pane.scrollTop; });
    split.append(list, pane);
    const message = el('div', 'gg-message');
    rootEl.append(bar, where, note, split, message);
    paneText('Choose a commit to see what it changed. Ctrl+click a second one to compare the two.');
    showMessage('Reading the repository…');

    /** Words instead of the list. '' brings the list back. */
    function showMessage(text, { detail = '', retry = false } = {}) {
      // What has the keyboard may be about to go: hand it on, but never take it
      // from another place.
      const active = document.activeElement;
      const held = split.style.display === 'none' ? active === rootEl || message.contains(active) : !!text && split.contains(active);
      message.replaceChildren();
      message.style.display = text ? '' : 'none';
      split.style.display = text ? 'none' : '';
      if (held) focus();
      if (!text) return;
      message.append(el('div', 'gg-message-title', text));
      if (detail) message.append(el('div', 'gg-message-detail', detail));
      if (retry) message.append(button('gg-btn', 'Try again', '', () => load('first')));
    }

    /** The list, or the view itself while the list is hidden: a hidden element cannot have the focus. */
    function focus() { (split.style.display === 'none' ? rootEl : list).focus(); }

    // --- Loading the list ---

    async function load(mode) {
      if (destroyed) return;
      // A refresh waits for the load that runs; anything the user asked for
      // replaces it.
      if (loading && mode !== 'first' && mode !== 'names') { if (mode === 'refresh') again = true; return; }
      const seq = ++loadSeq;
      loading = mode;
      again = false;
      rootEl.setAttribute('aria-busy', 'true');
      const have = data ? data.commits.length : 0;
      const current = () => !destroyed && seq === loadSeq;
      const result = mode === 'more' ? await ask({ limit: NEXT_PAGE, skip: have, more: true })
        : mode === 'first' ? await ask({ limit: FIRST_PAGE }) : await askAgain(have, current);
      if (!current()) return;
      loading = null;
      rootEl.setAttribute('aria-busy', 'false');
      if (!result.ok) failed(mode, result.error);
      else if (mode === 'more') addPage(result);
      else setData(result, mode);
      if (again) load('refresh');
    }

    async function ask({ limit, skip = 0, more = false }) {
      try {
        const page = { ref: show.ref || null, remotes: show.remotes, tags: show.tags, limit, skip, more };
        return (await window.api.gitGraphLog(source, page)) || { ok: false, error: 'No answer' };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    }

    /** As many commits as are loaded now. That can take more than one answer; without all of them there is none. */
    async function askAgain(have, current) {
      const want = Math.max(FIRST_PAGE, have);
      let all = await ask({ limit: Math.min(ANSWER_MAX, want) });
      while (all.ok && all.state === 'ok' && all.hasMore && all.commits.length < want && current()) {
        const skip = all.commits.length;
        const part = await ask({ limit: Math.min(ANSWER_MAX, want - skip), skip, more: true });
        if (!part.ok || part.state !== 'ok') return part;
        all = join(all, part);
        if (all.commits.length === skip) break; // nothing new in it
      }
      return all;
    }

    /** What is loaded, and a further page below it. */
    function join(all, part) {
      // A commit made since the first page moves the pages down by one.
      const known = new Set(all.commits.map(commit => commit.hash));
      const fresh = part.commits.filter(commit => !known.has(commit.hash));
      return { ...all, commits: [...all.commits, ...fresh], hasMore: part.hasMore && part.commits.length > 0 };
    }

    /** Two answers with the same signature look the same in the list. */
    const signatureOf = (answer) => JSON.stringify([answer.repo, answer.head, answer.commits.map(commit => commit.hash),
      answer.hasMore, answer.refs, answer.stashes, answer.uncommitted, answer.statusUnknown, answer.stashesUnknown, answer.refsUnknown, answer.refsTruncated]);

    /** The lines above the list: `first`, and what the answer leaves out. */
    function paintNote(answer, first = '') {
      note.textContent = [first, ...gitGraphNotes(answer, !show.ref)].filter(Boolean).join('\n');
    }

    function failed(mode, error) {
      // A list that is on screen stays there; only what is new is missing.
      wanted = null;
      if (mode !== 'first' && data) { paintNote(data, `The history could not be read again: ${error}`); paintMore(); return; }
      data = null;
      signature = '';
      where.replaceChildren();
      showMessage('The history could not be read', { detail: error, retry: true });
    }

    function loadMore() {
      if (!loading && data && data.hasMore && data.commits.length < MAX_ROWS && list.clientHeight) load('more');
    }

    function addPage(result) {
      if (result.state !== 'ok') { load('refresh'); return; }
      data = join(data, result);
      signature = signatureOf(data);
      paintNote(data);
      paintList();
    }

    function setData(result, mode) {
      if (result.state !== 'ok') {
        data = wanted = null;
        signature = '';
        where.replaceChildren();
        note.textContent = '';
        showMessage(result.problem || STATES[result.state] || 'There is no history to show', { detail: result.state === 'no-git' ? 'Install it, then restart Switchboard.' : result.folder, retry: true });
        if (result.state === 'no-git') message.append(button('gg-btn', 'Get Git', '', () => openWebPage(INSTALL_GIT_URL)));
        return;
      }
      if (result.refMissing) show.ref = '';
      paintNote(result, result.refMissing ? 'That branch or tag is gone. This is the whole history.' : '');
      result.refMissing = false;
      const now = signatureOf(result);
      if (mode === 'refresh' && now === signature) { readOpenChanges(); return; }
      signature = now;
      data = result;
      paintWhere();
      paintRefs();
      if (!data.commits.length && !data.head && !data.uncommitted) {
        showMessage('No commits yet', { detail: data.repo.root });
        return;
      }
      showMessage('');
      if (mode === 'first') { listTop = 0; list.scrollTop = 0; }
      paintList();
      if (mode === 'refresh') readOpenChanges();
      // The first row is the files on disk when they differ from the last commit.
      if (openNewest) { openNewest = false; choose(0); }
      findWanted();
    }

    function findWanted() {
      if (!wanted || !data) return;
      const { hash, ref } = wanted;
      const index = indexOf(hash);
      const isLast = wanted.looked;
      if (index < 0 && !isLast) {
        // Older than what is loaded, or left out by the choice above the list.
        wanted.looked = true;
        show.ref = ref;
        load('first');
        return;
      }
      wanted = null;
      if (index < 0) return;
      choose(index);
      reveal(index);
    }

    /** Read the pane again when it shows the files on disk: they change without a trace in the list. A commit never does. */
    function readOpenChanges() {
      if (!chosen || chosen.to !== null) return;
      if (!chosen.two) chosen.from = data.head; // a commit was made meanwhile
      openPane(chosen, { again: true });
    }

    // --- Painting the list ---

    function paintWhere() {
      const { repo, head } = data;
      const at = repo.bare ? 'Bare repository'
        : repo.detached ? (head ? `HEAD is detached at ${head.slice(0, 8)}` : 'No branch') : repo.branch;
      const root = el('span', 'gg-root', repo.root);
      root.title = repo.root;
      where.replaceChildren(root, el('span', 'gg-at' + (repo.detached && !repo.bare ? ' gg-detached' : ''), at));
    }

    function paintRefs() {
      refsByHash = new Map();
      for (const ref of data.refs || []) {
        if (!refsByHash.has(ref.hash)) refsByHash.set(ref.hash, []);
        refsByHash.get(ref.hash).push(ref);
      }
      const option = (value, label) => { const o = el('option', '', label); o.value = value; return o; };
      const options = [option('', 'All branches'), option('HEAD', 'The current branch only')];
      for (const [type, label] of [['head', 'Branches'], ['remote', 'Remote branches'], ['tag', 'Tags']]) {
        const refs = (data.refs || []).filter(ref => ref.type === type);
        if (!refs.length) continue;
        const group = el('optgroup');
        group.label = label;
        // Numbers by value, so that v1.10 comes after v1.9.
        refs.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
        for (const ref of refs) group.append(option(ref.ref, ref.name));
        options.push(group);
      }
      // What is shown stays the choice, also when its name is not in the answer.
      if (show.ref && show.ref !== 'HEAD' && !(data.refs || []).some(ref => ref.ref === show.ref)) options.push(option(show.ref, show.ref.replace(/^refs\/[^/]+\//, '')));
      refSelect.replaceChildren(...options);
      refSelect.value = show.ref;
    }

    function pills(row) {
      return (refsByHash.get(row.hash) || [])
        .filter(ref => (ref.type !== 'remote' || show.remotes) && (ref.type !== 'tag' || show.tags))
        .map((ref) => {
          const pill = el('span', `gg-pill gg-pill-${ref.type}${ref.isHead ? ' gg-pill-current' : ''}`, ref.name);
          pill.title = ref.isHead ? `${ref.name} (checked out)` : ref.name;
          return pill;
        });
    }

    function rowEl(row, index) {
      const line = el('div', `gg-row gg-row-${row.kind}`);
      line.id = `gg-row-${id}-${index}`;
      line.setAttribute('role', 'option');
      line.setAttribute('aria-posinset', String(index + 1));
      line.setAttribute('aria-setsize', String(rows.length));
      const text = el('div', 'gg-text');
      if (row.isHead && data.repo.detached) text.append(el('span', 'gg-pill gg-pill-current', 'HEAD'));
      text.append(...pills(row));
      if (row.kind === 'stash') text.append(el('span', 'gg-pill gg-pill-stash', `stash ${row.stashIndex}`));
      const subject = el('span', 'gg-subject', row.subject || '(no message)');
      subject.title = row.subject;
      text.append(subject);
      const author = el('div', 'gg-author', row.authorName);
      author.title = row.authorName;
      line.append(el('div', 'gg-lane'), text, el('div', 'gg-date', gitGraphDate(row.authorDate)), author, el('div', 'gg-hash', row.hash.slice(0, 8)));
      line.addEventListener('click', (e) => choose(index, { compare: e.ctrlKey || e.metaKey }));
      return line;
    }

    let older = null;
    function paintMore() {
      const held = !!older && document.activeElement === older;
      if (older) older.remove();
      older = null;
      if (held) focus();
      if (!data || !data.hasMore) return;
      older = data.commits.length < MAX_ROWS
        ? button('gg-more', 'Load older commits', '', loadMore)
        : el('div', 'gg-more', `These are the newest ${MAX_ROWS.toLocaleString('en-US')} commits. Choose one branch or tag above to see an older part.`);
      list.append(older);
    }

    function paintList() {
      // The row at the top stays at the top when commits arrive above it.
      const topIndex = Math.floor(listTop / GG_ROW_HEIGHT);
      const top = listTop > 0 ? rows[topIndex] : null;
      const offset = listTop - topIndex * GG_ROW_HEIGHT;

      rows = gitGraphRows(data);
      layout = computeGitGraphLayout(rows);
      lines = gitGraphLines(rows, layout);
      list.style.setProperty('--gg-lanes', `${lines.width}px`);
      canvas.style.height = `${rows.length * GG_ROW_HEIGHT}px`;
      paintMore();
      if (top) {
        const now = rows.findIndex(row => row.hash === top.hash && row.kind === top.kind);
        list.scrollTop = now >= 0 ? now * GG_ROW_HEIGHT + offset : listTop;
      }
      draw({ again: true });
      search(null);
    }

    /** Build the rows that can be seen and some around them. again: also those that are there already. */
    function draw({ again: all = false } = {}) {
      if (!data || !lines || (!all && !list.clientHeight)) return; // nothing to show, or hidden
      const first = Math.floor(list.scrollTop / GG_ROW_HEIGHT);
      const last = first + Math.ceil(list.clientHeight / GG_ROW_HEIGHT) + 1;
      const span = (spare) => [Math.max(0, Math.min(rows.length, first) - spare), Math.min(rows.length, last + spare)];
      const [needFrom, needTo] = span(SPARE_ROWS / 2);
      if (!all && drawn.has(needFrom) && drawn.has(needTo - 1)) return;
      const [from, to] = span(SPARE_ROWS);
      const before = drawn;
      drawn = new Map();
      for (let i = from; i < to; i += 1) drawn.set(i, (!all && before.get(i)) || rowEl(rows[i], i));
      graph.replaceChildren(gitGraphSvg(rows, layout, lines, from, to));
      part.style.top = `${from * GG_ROW_HEIGHT}px`;
      part.replaceChildren(graph, ...drawn.values());
      mark();
    }

    /** Scroll no further than it takes to have a row on screen. */
    function reveal(index) {
      const top = index * GG_ROW_HEIGHT;
      if (top < list.scrollTop) list.scrollTop = top;
      else if (top + GG_ROW_HEIGHT > list.scrollTop + list.clientHeight) list.scrollTop = top + GG_ROW_HEIGHT - list.clientHeight;
      listTop = list.scrollTop;
      draw();
    }

    // --- Choosing ---

    const indexOf = (hash) => rows.findIndex(row => row.hash === hash);

    /** Show on the drawn rows which are chosen and which are found. */
    function mark() {
      const marked = new Set(chosen ? [chosen.hash, chosen.other] : []);
      let active = '';
      for (const [i, line] of drawn) {
        const on = marked.has(rows[i].hash);
        line.classList.toggle('gg-chosen', on);
        line.classList.toggle('gg-found', hits.has(i));
        line.setAttribute('aria-selected', on ? 'true' : 'false');
        if (on && rows[i].hash === chosen.hash) active = line.id;
      }
      list.setAttribute('aria-activedescendant', active);
    }

    /** Put a row in the pane, or compare it with the one that is there. */
    function choose(index, { compare = false, wait = 0 } = {}) {
      const row = rows[index];
      if (!row) return;
      const first = compare && chosen ? indexOf(chosen.hash) : -1;
      if (first >= 0 && first !== index) {
        // The lower row is the older one: git lists children before parents.
        const [newer, older] = first < index ? [rows[first], row] : [row, rows[first]];
        chosen = { hash: rows[first].hash, other: row.hash, from: older.hash, to: newer.hash || null, two: true };
      } else {
        chosen = row.kind === 'uncommitted' ? { hash: '', from: data.head, to: null } : { hash: row.hash };
      }
      mark();
      clearTimeout(keyTimer);
      const opened = chosen;
      if (wait) keyTimer = setTimeout(() => { if (chosen === opened) openPane(opened); }, wait);
      else openPane(opened);
    }

    function onListKey(e) {
      if (e.ctrlKey || e.metaKey || e.altKey || !rows.length) return;
      const now = chosen ? indexOf(chosen.hash) : -1;
      const next = { ArrowDown: now + 1, ArrowUp: now < 0 ? 0 : now - 1, Home: 0, End: rows.length - 1 }[e.key];
      if (next === undefined) return;
      e.preventDefault();
      if (next < 0 || next >= rows.length || next === now) return;
      choose(next, { wait: KEY_DELAY_MS });
      reveal(next);
    }

    // --- Find ---

    /** at: which result to go to, or null to keep the place after a repaint. */
    function search(at) {
      found = gitGraphFind(rows, refsByHash, find.value);
      foundAt = at === null ? Math.min(foundAt, found.length - 1) : -1;
      hits = new Set(found);
      mark();
      countFound();
      if (at !== null && found.length) reveal(found[0]);
    }

    function countFound() {
      findCount.textContent = !find.value.trim() ? '' : foundAt < 0 ? `${found.length} found` : `${foundAt + 1} of ${found.length}`;
    }

    function step(by) {
      if (!found.length) return;
      foundAt = foundAt < 0 ? (by > 0 ? 0 : found.length - 1) : (foundAt + by + found.length) % found.length;
      countFound();
      choose(found[foundAt], { wait: KEY_DELAY_MS });
      reveal(found[foundAt]);
    }

    // --- The pane: one commit, or two compared ---

    function paneText(text) { diffEl = null; pane.replaceChildren(el('div', 'gg-pane-text', text)); }

    /** again: the same thing once more, so what is on screen stays until the answer. */
    async function openPane(what, { again: sameAgain = false } = {}) {
      const seq = ++paneSeq;
      const single = what.from === undefined;
      const keep = sameAgain ? openFile : '';
      if (!sameAgain) paneText('Reading…');
      let result;
      try {
        result = single ? await window.api.gitGraphCommit(source, what.hash, { parents: data?.commits.find((one) => one.hash === what.hash)?.parents }) : await window.api.gitGraphCompare(source, what.from, what.to);
      } catch (err) {
        result = { ok: false, error: err.message };
      }
      if (destroyed || seq !== paneSeq) return;
      if (sameAgain && diffEl && !result?.ok) { note.textContent = `What is open could not be read again: ${result?.error || 'no answer'}`; return; }
      if (!result || !result.ok) { paneText(`This could not be read: ${(result && result.error) || 'no answer'}`); return; }
      const sides = single ? { from: result.commit.parents[0] || null, to: result.commit.hash } : { from: what.from, to: what.to };
      const head = single ? commitHead(result.commit) : compareHead(what);
      const side = paneTop;
      const diff = (sameAgain && diffEl) || el('div', 'gg-diff');
      diffEl = diff;
      pane.replaceChildren(head, fileList(result, sides, diff, seq, keep), diff);
      pane.scrollTop = sameAgain ? side : 0;
    }

    function field(label, ...parts) {
      const line = el('div', 'gg-field');
      line.append(el('span', 'gg-label', label), ...parts);
      return line;
    }

    /** A commit's name as a button that shows it. */
    function commitLink(hash) {
      return button('gg-link', hash.slice(0, 8), hash, () => {
        const index = indexOf(hash);
        if (index >= 0) { choose(index); reveal(index); return; }
        chosen = { hash }; // not loaded in the list; it can still be read
        mark();
        openPane(chosen);
      });
    }

    function person(name, email, date) {
      const text = el('span', 'gg-person', `${name}${email ? ` <${email}>` : ''}`);
      const when = el('span', 'gg-when', gitGraphDate(date));
      when.title = date;
      return [text, when];
    }

    function commitHead(commit) {
      const box = el('div', 'gg-head');
      box.append(el('div', 'gg-title', commit.subject || '(no message)'));
      if (commit.body || commit.bodyCut) {
        box.append(el('div', 'gg-body', [commit.body, commit.bodyCut && '… the rest of the message is not shown'].filter(Boolean).join('\n')));
      }
      const hash = el('span', 'gg-full-hash', commit.hash);
      const copy = button('gg-link', 'Copy', 'Copy the commit hash', () => {
        copyText(commit.hash).then((copied) => { if (copied) copy.textContent = 'Copied'; });
      });
      box.append(field('Commit', hash, copy));
      if (commit.parents.length) box.append(field(commit.parents.length > 1 ? 'Parents' : 'Parent', ...commit.parents.map(commitLink)));
      box.append(field('Author', ...person(commit.authorName, commit.authorEmail, commit.authorDate)));
      if (commit.committerName !== commit.authorName || commit.commitDate !== commit.authorDate) {
        box.append(field('Committer', ...person(commit.committerName, commit.committerEmail, commit.commitDate)));
      }
      if (commit.parents.length > 1) box.append(el('div', 'gg-hint', 'A merge: the changes are those against its first parent.'));
      return box;
    }

    function compareHead(what) {
      const box = el('div', 'gg-head');
      if (!what.two) { box.append(el('div', 'gg-title', 'Uncommitted changes')); return box; }
      box.append(el('div', 'gg-title', 'Two commits compared'));
      box.append(field('From', commitLink(what.from)));
      box.append(field('To', what.to ? commitLink(what.to) : el('span', '', 'the files on disk')));
      return box;
    }

    function fileList(result, sides, diff, seq, keep) {
      const box = el('div', 'gg-files');
      const { files, fileCount, filesCut, newUnknown } = result;
      let heading = files.length ? `${fileCount} file${fileCount === 1 ? '' : 's'}` + (filesCut ? ' and more' : '') : newUnknown ? 'No tracked file changed' : 'No file changed';
      if (newUnknown) heading += '. New files are not shown: git took too long to list them';
      if (fileCount > files.length) heading += `, the first ${files.length} shown`;
      box.append(el('div', 'gg-files-title', heading));
      let current = null;
      const lines = files.map((file) => {
        const line = button('gg-file', '', file.oldPath ? `${file.oldPath} → ${file.path}` : file.path, () => open(file, line));
        const code = el('span', `gg-code gg-code-${CODES[file.status] ? file.status : 'modified'}`, CODES[file.status] || 'M');
        line.append(code, el('span', 'gg-path', file.oldPath ? `${file.oldPath} → ${file.path}` : file.path));
        if (file.binary) line.append(el('span', 'gg-numbers', 'binary'));
        if (file.insertions) line.append(el('span', 'gg-plus', `+${file.insertions}`));
        if (file.deletions) line.append(el('span', 'gg-minus', `−${file.deletions}`));
        return line;
      });
      box.append(...lines);
      let diffSeq = 0;
      /** quiet: the diff on screen is an older one of this file, and stays until the answer. */
      async function open(file, line, quiet = false) {
        if (current) current.classList.toggle('gg-chosen', false);
        current = line;
        openFile = file.path;
        line.classList.toggle('gg-chosen', true);
        const mine = ++diffSeq;
        if (!quiet) diff.replaceChildren(el('div', 'gg-diff-title', file.path), el('div', 'gg-pane-text', 'Reading…'));
        const spec = { ...sides, path: file.path, oldPath: file.oldPath };
        const pictures = readGitPictures(file.path, () => window.api.gitGraphFilePictures(source, spec));
        let answer;
        try {
          answer = await window.api.gitGraphFileDiff(source, spec);
        } catch (err) {
          answer = { ok: false, error: err.message };
        }
        const seen = gitPicturesEl(file.path, await pictures);
        if (destroyed || seq !== paneSeq || mine !== diffSeq) return;
        if (quiet && !answer?.ok) { note.textContent = `The diff of ${file.path} could not be read again: ${answer?.error || 'no answer'}`; return; }
        paintDiff(diff, file, answer, seen);
      }
      const kept = keep ? files.findIndex(file => file.path === keep) : -1;
      const start = Math.max(0, kept);
      if (files.length) open(files[start], lines[start], kept >= 0);
      else diff.replaceChildren();
      return box;
    }

    /** The head of a diff names the file four times, and it stands above it. What else is in it, a new mode or name, is said. */
    const isSaid = ({ kind, text }) => kind !== 'header' || !/^(diff --|index |--- |\+\+\+ )/.test(text);

    function paintDiff(diff, file, answer, pictures) {
      const title = el('div', 'gg-diff-title', file.path);
      // Of a binary file the diff only says that it is one.
      if (pictures && (!answer?.ok || !answer.diff || /^Binary files /m.test(answer.diff))) { diff.replaceChildren(title, pictures); return; }
      if (!answer || !answer.ok) { diff.replaceChildren(title, el('div', 'gg-pane-text', `This diff could not be read: ${(answer && answer.error) || 'no answer'}`)); return; }
      if (!answer.diff) { diff.replaceChildren(title, el('div', 'gg-pane-text', 'There is no text to compare.')); return; }
      const text = el('div', 'gg-lines');
      for (const { kind, text: line } of gitGraphDiffLines(answer.diff).filter(isSaid)) text.append(el('div', `gg-line${kind ? ` gg-line-${kind}` : ''}`, line || ' '));
      diff.replaceChildren(title, ...(pictures ? [pictures] : []), text);
      if (answer.truncated) diff.append(el('div', 'gg-hint', 'This diff is too large to show in full.'));
    }

    // --- On screen, off screen ---

    async function setVisible(now) {
      if (destroyed || now === visible) return;
      visible = now;
      if (!now) { window.api.gitGraphUnwatch(id); return; }
      let answer = null;
      try { answer = await window.api.gitGraphWatch(id, source); } catch {}
      if (destroyed || !visible) return;
      const seen = (answer && answer.stamp) || null;
      // Files that are put back as they were leave no trace in the stamp.
      const changed = seen !== stamp || !!(data && data.uncommitted);
      stamp = seen;
      // The first time, or something happened while nobody looked, or can have.
      if (!data && !loading) load('first');
      else if (changed) load('refresh');
    }

    listen();
    views.set(id, (seen) => { stamp = seen; if (visible) load('refresh'); });
    const stopLooking = onScreen(rootEl, setVisible);

    return {
      el: rootEl,
      show(commit) { wanted = { ...commit, looked: false }; findWanted(); },
      /** Put the view somewhere, also a second time: a moved element forgets how far it was scrolled. */
      mount(host) {
        const [top, side] = [listTop, paneTop];
        host.appendChild(rootEl);
        list.scrollTop = top;
        draw();
        pane.scrollTop = side;
      },
      focus,
      refresh: () => load('refresh'),
      destroy() {
        if (destroyed) return;
        destroyed = true;
        clearTimeout(keyTimer);
        stopLooking();
        sizes.disconnect();
        views.delete(id);
        if (visible) window.api.gitGraphUnwatch(id);
        rootEl.remove();
      },
    };
  }

  root.createGitGraphView = createGitGraphView;
  root.watchOnScreen = watchOnScreen;
})(typeof window !== 'undefined' ? window : globalThis);
