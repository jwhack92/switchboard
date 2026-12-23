// git-worktrees-view.js: the Worktrees view of a project's Git tab: what each
// worktree of the repository holds, the ways into it, and the way out for those
// that can go. What can go is decided in main (git-worktrees.js), once for the
// list and once more right before.
//
//   GitWorktrees.render(project, body, folderPath)   an attached folder
//   GitWorktrees.changed()                           read the list again, if it is on screen
//   GitWorktrees.pullsChanged()                      a pull request stands another way
//
// The list comes at once; what takes a look into each worktree comes after it, a
// few at a time, and only while the view can be seen. Nothing polls: it is read
// when it comes on screen, after a change made here, and with "Refresh" (F5).
//
// Depends on globals: makeEl, formatDate (utils.js), confirmDialog, alertDialog,
// resolveDefaultSessionOptions, launchTerminalSession (dialogs.js),
// launchNewSession, pathBasename (app.js), launchInView (switcher-actions.js),
// launchTargetFor, PICONS, firstNames (projects-view.js), rememberFocus (press-keys.js),
// createGitGraphView, watchOnScreen (git-graph-view.js), openPanelOver
// (git-graph-panel.js), showContextMenu (projects-view.js), gitEmptyState (project-git-view.js), GitLand (git-land.js), BranchBehind (branch-behind.js), FileBrowser
// (file-browser.js), WorktreePulls (worktree-pulls.js), WorktreeDialogs (git-worktrees-dialogs.js), window.api.

(function (root) {
  const LOOKS_AT_ONCE = 4; // one git each
  const LOOKING = 'Looking…';
  const MERGES_SHOWN = 3;
  const ABOVE_MS = 1200; // so long at most does the first list wait for what stands above it
  const FRESH_MS = 10_000; // the page is drawn anew at each change of a session

  const el = makeEl;
  const states = new Map(); // project and folder → what is known of its worktrees
  let shown = null;         // the one on the page: { state, host, end }

  function stateOf(project, folderPath) {
    const key = `${project.id}\n${folderPath}`;
    if (!states.has(key)) states.set(key, { key, folderPath, entries: null, facts: new Map(), sizes: new Map(), busy: new Map(), dots: new Map(), left: [], merges: [], pulls: {}, behind: null, chosen: new Set(), looking: 0, request: 0, at: 0, error: '' });
    const state = states.get(key);
    state.project = project;
    return state;
  }

  const ask = async (state, action, ...args) => {
    try { return await window.api.gitWorktrees(action, state.project.id, state.folderPath, ...args); } catch (err) { return { ok: false, error: err.message }; }
  };
  const isShown = (state) => shown?.state === state && shown.visible;

  // --- Reading ---

  /** One list at a time: on a slow computer it takes longer than the next change. isOld: what is asked now is of before a change. */
  async function load(state, { isOld = false } = {}) {
    if (state.listing) {
      state.again = true;
      if (isOld) state.request += 1;
      return;
    }
    const request = ++state.request;
    state.listing = true;
    // Which branches are checked out main knows without the list, so the first time neither waits for the other.
    const early = state.entries ? null : loadBehind(state, request, 'trees');
    const result = await ask(state, 'list');
    state.listing = false;
    state.at = Date.now();
    const isAgain = state.again;
    state.again = false;
    if (isAgain && request !== state.request) { load(state); return; }
    state.error = result.ok ? '' : result.error;
    const isFirst = !state.entries;
    if (result.ok) {
      state.entries = result.entries;
      const there = new Set(result.entries.map((entry) => entry.path));
      for (const path of state.chosen) if (!there.has(path)) state.chosen.delete(path);
      for (const known of [state.facts, state.sizes, state.dots]) for (const path of known.keys()) if (!there.has(path)) known.delete(path);
      state.left = result.entries.filter((entry) => !entry.foreign && !entry.bare).map((entry) => entry.path);
    }
    const isMore = result.ok && !isAgain;
    const above = isMore && Promise.all([loadMerges(state, request), early || loadBehind(state, request)]);
    // The first time what stands above the list is waited for, or it would push the rows down.
    if (above && isFirst) {
      state.waits = true;
      await Promise.race([above, new Promise((done) => { setTimeout(done, ABOVE_MS); })]);
      state.waits = false;
      state.isLate = !state.behind;
    }
    paint(state);
    lookOn(state);
    if (isAgain) load(state); // what came is good to look at meanwhile
    else if (isMore) loadPulls(state, request);
  }

  /** What was merged here and can still be undone. */
  async function loadMerges(state, request) {
    const { ok, merges = [] } = await window.api.gitLand('merges', placeOf(state)).catch(() => ({ ok: false }));
    if (ok === false || request !== state.request || JSON.stringify(merges) === JSON.stringify(state.merges)) return;
    state.merges = merges;
    paint(state);
  }

  /** Which pull request each has, from what the app knows already. GitHub is not asked. */
  async function loadPulls(state, request = state.request) {
    const { ok, pulls = {} } = await ask(state, 'pulls', state.entries.map(({ path, branch, head, main }) => ({ path, branch, head, main })));
    if (ok === false || request !== state.request) return;
    const had = state.pulls;
    state.pulls = pulls;
    for (const { path } of state.entries) if (had[path] || pulls[path]) paintRow(state, path);
  }

  /** How far each branch is behind the main one: one question for all of them. */
  function loadBehind(state, request = state.request, branches = state.entries.map((entry) => entry.branch).filter(Boolean)) {
    return state.behindComing = askBehind(state, request, branches);
  }
  async function askBehind(state, request, branches) {
    const behind = await window.api.gitLand('behind', placeOf(state), { branches }).catch((err) => ({ ok: false, error: err.message }));
    if (request !== state.request || (behind.ok === false && state.behind?.main)) return; // no answer: what is known stays
    const isSame = JSON.stringify(behind) === JSON.stringify(state.behind);
    state.behind = behind;
    for (const entry of state.entries || []) if (!canChoose(state, entry)) state.chosen.delete(entry.path);
    if (!isSame) paint(state);
  }

  const behindOf = (state, entry) => (state.behind?.main ? state.behind.counts[entry.branch] : undefined);
  const canCatchUp = (state, entry) => behindOf(state, entry) > 0 && !entry.gone && !entry.foreign && !entry.absent && !entry.bare;
  /** Its branch can go into another one. The main one is what the others go into. */
  const canMerge = (state, entry) => !!entry.branch && !entry.gone && !entry.foreign && !entry.absent && !entry.bare
    && (state.behind?.main ? entry.branch !== state.behind.main.name : !entry.main);
  const mergeable = (state) => state.entries.filter((entry) => canMerge(state, entry));
  /** With nothing to do for several there is no box: one alone has its buttons. */
  const canChoose = (state, entry) => canCatchUp(state, entry) || (canMerge(state, entry) && mergeable(state).length > 1);

  /** The next ones, while somebody can see them. What is left waits until then. */
  function lookOn(state) {
    while (isShown(state) && state.looking < LOOKS_AT_ONCE && state.left.length) {
      const path = state.left.shift();
      const request = state.request;
      state.looking += 1;
      ask(state, 'details', path).then((facts) => {
        state.looking -= 1;
        if (request === state.request) {
          const isLate = !facts.ok && /timed out/.test(facts.error) && state.facts.get(path) && !state.facts.get(path).error;
          if (!isLate) state.facts.set(path, facts.ok ? facts : { error: facts.error, stays: [] });
          paintRow(state, path);
        }
        lookOn(state);
      });
    }
  }

  function seen(state, visible) {
    if (shown?.state !== state) return;
    shown.visible = visible;
    if (!visible) {
      if ([...state.sizes.values()].includes(null) || [...state.busy.values()].includes(LOOKING)) ask(state, 'stop');
      return;
    }
    if (state.listing) return;
    if (Date.now() - state.at > FRESH_MS) load(state);
    else lookOn(state);
  }

  // --- What can be done ---

  const placeOf = (state) => ({ projectId: state.project.id, folderPath: state.folderPath });

  const removeAt = (state) => (path) => { const one = state.entries.find((other) => other.path === path && !other.main); if (one) removeOne(state, one); };
  const mergeOne = (state, entry) => GitLand.open({ place: placeOf(state), branch: entry.branch, done: () => changed(state), remove: removeAt(state) });

  /** The chosen ones into one branch, in the order of the list. The dialog can change it. */
  function mergeSeveral(state) {
    const those = mergeable(state).filter((entry) => state.chosen.has(entry.path));
    if (!those.length) return;
    GitLand.open({
      place: placeOf(state), branches: those.map((entry) => entry.branch), remove: removeAt(state),
      done: () => { state.chosen.clear(); changed(state); },
      closed: () => { if (isShown(state) && !shown.host.contains(document.activeElement)) shown.host.querySelector('.wt-several:not([hidden]), .wt-tools button')?.focus(); },
    });
  }

  const bringOne = (state, entry) => GitLand.open({ place: placeOf(state), branch: entry.branch, bring: true, done: () => changed(state) });

  function bringSeveral(state) {
    const those = state.entries.filter((entry) => state.chosen.has(entry.path) && canCatchUp(state, entry));
    if (!those.length) return;
    BranchBehind.several({
      place: placeOf(state), main: state.behind.main, places: state.entries.map((entry) => entry.path),
      items: those.map((entry) => ({ branch: entry.branch, path: entry.path, behind: behindOf(state, entry) })),
      done: () => { state.chosen.clear(); changed(state); },
      closed: () => { if (isShown(state) && !shown.host.contains(document.activeElement)) shown.host.querySelector('.wt-base button, .wt-tools button')?.focus(); },
    });
  }

  async function undoMerge(state, { id, into }) {
    if (state.undoing) return;
    state.undoing = true;
    const result = await window.api.gitLand('undo', placeOf(state), id).catch((err) => ({ ok: false, error: err.message }));
    state.undoing = false;
    if (!result.ok) await alertDialog(result.error, { title: `The merge into “${into}” was not undone` });
    changed(state);
  }

  const targetIn = (state, entry) => ({ ...launchTargetFor(state.project), projectPath: entry.path });

  function startSession(state, entry) {
    return launchInView(async () => {
      const target = targetIn(state, entry);
      const options = await resolveDefaultSessionOptions(target);
      if (!entry.main) options.worktree = false; // it is in one already
      await launchNewSession(target, options);
    });
  }
  const startTerminal = (state, entry) => launchInView(() => launchTerminalSession(targetIn(state, entry)));
  const showChanges = (state, entry) => openPanelOver({
    sessionId: null, title: `Changes in ${pathBasename(entry.path)}`,
    view: () => createGitGraphView({ projectId: state.project.id, folderPath: entry.path }, { openNewest: true }),
  });
  async function openFolder(entry) {
    const { error } = await window.api.openPath(entry.path);
    if (error) await alertDialog(error, { title: 'The folder was not opened' });
  }

  async function measure(state, entry) {
    if (state.sizes.get(entry.path) === null) return;
    state.sizes.set(entry.path, null); // on its way
    paintRow(state, entry.path);
    const result = await ask(state, 'size', entry.path);
    if (result.ok) state.sizes.set(entry.path, `${result.partly ? 'more than ' : ''}${FileBrowser.formatBytes(result.bytes)}`);
    else {
      state.sizes.delete(entry.path);
      if (result.error !== 'stopped') await alertDialog(result.error, { title: 'The size was not found out' });
    }
    paintRow(state, entry.path);
  }

  function questionFor(check) {
    const only = check.only ? `, with ${check.only} commit${check.only === 1 ? '' : 's'} that ${check.only === 1 ? 'is' : 'are'} nowhere else` : '';
    return [
      `Its folder is deleted for good: ${check.path}`,
      check.branch && check.only ? `The branch “${check.branch}” stays${only}.` : '',
      WorktreeDialogs.lostText(check),
      WorktreeDialogs.ignoredText(check),
      check.sessions ? `${count(check.sessions, 'session')} that worked in it can be read, but not go on.` : '',
    ].filter(Boolean).join('\n');
  }

  async function removeOne(state, entry) {
    if (state.busy.has(entry.path)) return;
    const during = async (text, action, ...args) => {
      state.busy.set(entry.path, text);
      paintRow(state, entry.path);
      const result = await ask(state, action, entry.path, ...args);
      state.busy.delete(entry.path);
      paintRow(state, entry.path);
      return result;
    };
    const name = pathBasename(entry.path);
    const check = await during(LOOKING, 'check');
    if (check.error === 'stopped') return;
    if (!check.ok || check.stays.length) {
      await alertDialog(check.ok ? check.stays.join('\n\n') : check.error, { title: `“${name}” cannot be removed` });
      if (check.ok) changed(state);
      return;
    }
    const title = `Remove the worktree “${name}”?`;
    if (!await confirmDialog(questionFor(check), { title, confirm: 'Remove', danger: true })) return;
    const result = await during('Removing…', 'remove', { branch: check.branch, head: check.head, question: check.question });
    if (!result.ok) await alertDialog(result.error, { title: `“${name}” was not removed` });
    changed(state);
  }

  async function forget(state) {
    const gone = state.entries.filter((entry) => entry.gone);
    const isLoose = (entry) => !entry.branch && state.facts.get(entry.path)?.only !== 0;
    // A click can be faster than the look at each of them.
    for (const { path } of gone.filter((entry) => !state.facts.has(entry.path))) state.facts.set(path, await ask(state, 'details', path));
    const goes = (entry) => {
      const lost = state.facts.get(entry.path)?.lost;
      if (isLoose(entry)) return ' (on no branch: its commits may be nowhere else)';
      if (lost === undefined) return ' (Git could not say whether commits go with it)';
      return lost ? ` (${count(lost, 'commit')} that no branch has ${lost === 1 ? 'goes' : 'go'} with it)` : '';
    };
    const lines = gone.map((entry) => entry.path + goes(entry));
    const text = `${firstNames(lines)}\n\n${gone.length === 1 ? 'The folder is' : 'The folders are'} gone. Is only the drive not connected? Then connect it first.`;
    const title = gone.length === 1 ? `Take the worktree “${pathBasename(gone[0].path)}” off the list?` : `Take ${gone.length} worktrees off the list?`;
    if (!await confirmDialog(text, { title, confirm: 'Take off the list', danger: true })) return;
    const result = await ask(state, 'prune', gone.map((entry) => entry.path));
    if (!result.ok) await alertDialog(result.error, { title: 'Still on the list' });
    changed(state);
  }

  async function cleanUp(state) {
    if (await WorktreeDialogs.cleanUp({ ask: (...args) => ask(state, ...args), title: pathBasename(state.folderPath) })) changed(state);
  }

  async function create(state) {
    const made = await WorktreeDialogs.create({ ask: (...args) => ask(state, ...args) });
    if (!made) return;
    if (made.start) await startSession(state, { path: made.path, main: false });
    changed(state);
  }

  /** Read it again now, or when it is on screen the next time. */
  function changed(state = shown?.state) {
    if (!state) return;
    state.at = 0;
    if (isShown(state)) load(state, { isOld: true });
  }

  /** One was looked at, or the switch was turned. A view that is not on screen reads all anew when it is. */
  function pullsChanged() {
    if (!shown) return;
    if (!shown.visible) shown.state.at = 0;
    else if (shown.state.entries) loadPulls(shown.state);
  }

  // --- Painting ---

  const count = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

  function button(label, name, onClick, icon) {
    const btn = el('button', 'wt-btn');
    if (icon) { btn.innerHTML = icon; btn.append(' '); }
    btn.append(label);
    btn.setAttribute('aria-label', name);
    btn.onclick = onClick;
    return btn;
  }

  /** What is known of it, as far as there is something: a folder of which nothing is said has nothing open. [text, class] */
  function factsOf(state, entry) {
    const facts = state.facts.get(entry.path);
    const { running, count: all, at } = entry.sessions || { running: 0, count: 0 };
    const list = entry.commit ? [[formatDate(new Date(entry.commit.at)), 'wt-when']] : [];
    if (running) list.push([`${count(running, 'session')} running`, 'running']);
    else if (all) list.push([`${count(all, 'session')}, last used ${formatDate(new Date(at))}`, '']);
    if (entry.gone || entry.foreign || entry.bare || entry.absent) return list;
    if (!facts) return [...list, ['Reading its files…', '']];
    if (facts.error) return [...list, ['Git could not read it', 'wrong']];
    const open = (facts.changed || 0) + (facts.untracked || 0);
    if (open) list.push([`${count(open, 'file')}${facts.cut ? ' or more' : ''} not committed`, 'open']);
    if (facts.only) list.push([`${count(facts.only, 'commit')} only here`, 'open']);
    const behind = behindOf(state, entry);
    if (behind) list.push([BranchBehind.behindText(behind, state.behind.main), '']);
    return list;
  }

  /** What is not needed at each look, behind "⋯" and a right-click. Remove… asks, or says why it stays. */
  function moreItems(state, entry) {
    const there = !entry.foreign && !entry.absent;
    const isMeasured = typeof state.sizes.get(entry.path) === 'string';
    return [
      { head: entry.path, isPath: true },
      there && !entry.bare && { label: 'Terminal', icon: PICONS.terminal(13), onClick: () => startTerminal(state, entry) },
      there && { label: 'Open folder', icon: PICONS.folder(13), onClick: () => openFolder(entry) },
      { label: 'Copy path', onClick: () => copyText(entry.path) },
      // Also when it is known: "Remove…" would come up to where it stood.
      there && { label: 'Size on disk', disabled: isMeasured, hint: isMeasured ? state.sizes.get(entry.path) : '', title: isMeasured ? 'It was measured, and stands in the row' : '', onClick: () => measure(state, entry) },
      !entry.main && { sep: true },
      !entry.main && { label: 'Remove…', icon: PICONS.trash(13), danger: true, onClick: () => removeOne(state, entry) },
    ].filter(Boolean);
  }

  const openMore = (state, path, place) => { const now = state.entries.find((one) => one.path === path); if (now) showContextMenu(moreItems(state, now), place); };

  /** The same button as long as the page lives: a row is written anew while its menu is open, and the keyboard goes back to it. */
  function dotsOf(state, { path }) {
    if (!state.dots.has(path)) {
      const dots = button('⋯', `More of ${pathBasename(path)}`, () => openMore(state, path, { anchor: dots }));
      dots.classList.add('wt-more');
      dots.title = 'More: terminal, folder, size, remove';
      dots.setAttribute('aria-haspopup', 'menu');
      state.dots.set(path, dots);
    }
    return state.dots.get(path);
  }

  function rowFor(state, entry) {
    const name = pathBasename(entry.path);
    const row = el('li', 'wt-row');
    row.dataset.path = entry.path;
    const top = el('div', 'wt-top');
    if (canChoose(state, entry)) {
      const choose = Object.assign(el('input', 'wt-choose'), { type: 'checkbox', checked: state.chosen.has(entry.path) });
      choose.setAttribute('aria-label', `Choose ${name}`);
      choose.onchange = () => { if (choose.checked) state.chosen.add(entry.path); else state.chosen.delete(entry.path); paintBase(state); };
      top.append(choose);
    }
    const title = el('span', 'wt-name', name);
    title.title = entry.path;
    top.append(title);
    const branch = el('span', 'wt-branch mono');
    branch.innerHTML = PICONS.branch(12);
    branch.append(el('span', '', entry.bare ? 'Bare repository' : entry.branch || `No branch, at ${entry.head.slice(0, 8)}`));
    top.append(branch);
    const pull = root.WorktreePulls?.buildFor(state.pulls[entry.path]);
    if (pull) top.append(pull);
    for (const [is, label] of [[entry.main, 'Main folder'], [entry.locked !== null, 'Locked'], [entry.gone || entry.absent, 'Folder gone'], [entry.foreign, 'On another network folder']]) if (is) top.append(el('span', 'wt-mark', label));
    row.append(top);
    const line = el('div', 'wt-facts');
    if (entry.commit) {
      const commit = el('span', 'wt-subject', entry.commit.subject);
      commit.title = `${entry.commit.subject}\n${new Date(entry.commit.at).toLocaleString()}`;
      line.append(commit);
    }
    for (const [text, kind] of factsOf(state, entry)) line.append(el('span', kind ? `wt-fact ${kind}` : 'wt-fact', text));
    const size = state.sizes.get(entry.path);
    if (typeof size === 'string') line.append(el('span', 'wt-fact', `${size} on disk`));
    if (state.sizes.get(entry.path) === null) line.append(el('span', 'wt-fact', 'Measuring…'));
    const busy = state.busy.get(entry.path);
    if (busy) line.append(el('span', 'wt-fact', busy));
    row.append(line);
    if (entry.gone) return row;

    const actions = el('div', 'wt-actions');
    const there = !entry.foreign && !entry.absent;
    if (there && !entry.bare) {
      actions.append(
        button('Session', `Start a session in ${name}`, () => startSession(state, entry), PICONS.plus(11)),
        button('Changes', `Changes in ${name}`, () => showChanges(state, entry)),
      );
      if (entry.branch) actions.append(button('Merge into…', `Merge ${entry.branch} into another branch`, () => mergeOne(state, entry), PICONS.branch(12)));
      if (canCatchUp(state, entry)) actions.append(button(BranchBehind.bringLabel(state.behind.main), `Bring ${state.behind.main.branch} into ${entry.branch}`, () => bringOne(state, entry)));
    }
    if (moreItems(state, entry).length > 1) {
      actions.append(dotsOf(state, entry));
      row.oncontextmenu = (e) => { e.preventDefault(); openMore(state, entry.path, { x: e.clientX, y: e.clientY }); };
    }
    top.append(actions);
    return row;
  }

  const fetcherOf = (state) => (state.fetcher ||= BranchBehind.fetcher({ place: placeOf(state), done: () => loadBehind(state), changed: () => paint(state) }));
  const behindKnown = (state) => (state.behind && state.behind.ok !== false ? state.behind : null);
  const fetchState = (state = shown?.state) => (state ? fetcherOf(state).forMenu(behindKnown(state), state.behindComing?.then(() => behindKnown(state))) : null);
  const canCleanUp = (state = shown?.state) => !!state?.entries?.some((entry) => !entry.main && !entry.gone);

  /** One for as long as the page lives: the list is drawn anew while its menu is open. */
  const pageDots = (state) => (state.pageDots ||= GitPageMenu.button('More for the worktrees', 'More: clean up, fetch, refresh', () => [
    canCleanUp(state) && { label: 'Clean up…', title: 'Remove those whose branch is merged', onClick: () => cleanUp(state) },
    GitPageMenu.fetch(fetchState(state)),
    GitPageMenu.refresh(() => load(state)),
  ]));

  /** Above the list: what the branches are counted from, since when that is known, and what can be done with several. */
  function baseLine(state) {
    const { main, canFetch } = state.behind || {};
    const box = el('div', `wt-base${state.isLate ? ' late' : ''}`);
    const line = el('div', 'bb-line');
    box.append(line);
    // Its place was kept free: it stays, also when there is nothing to say.
    const nothing = state.isLate ? box : null;
    const fetcher = fetcherOf(state);
    if (!main && !canFetch && !fetcher.isActive()) return nothing;
    const those = state.entries.filter((entry) => canCatchUp(state, entry));
    const since = main && BranchBehind.sinceText(state.behind);
    if (!those.length && !fetcher.isActive()) return nothing; // "Fetch" and since when it is known are in the menu
    const text = el('span', 'bb-text', !behindKnown(state) ? '' : !main ? 'No main branch is known here.'
      : !those.length ? since.replace(/^./, (first) => first.toUpperCase())
        : `${count(those.length, 'worktree is', 'worktrees are')} behind ${main.branch}${since ? `, ${since}` : ''}.`);
    text.title = text.textContent; // cut where its place was kept free
    line.append(text);
    if (those.length > 1) {
      const n = those.filter((entry) => state.chosen.has(entry.path)).length;
      const isAll = those.every((entry) => state.chosen.has(entry.path));
      line.append(button(isAll ? 'Choose none' : 'Choose all', isAll ? 'Choose no worktree' : `Choose all ${those.length} worktrees that are behind`, () => {
        for (const { path } of those) if (isAll) state.chosen.delete(path); else state.chosen.add(path);
        paint(state);
      }));
      if (n) line.append(button(`Bring ${main.name} into ${n}…`, `Bring ${main.branch} into the ${n} chosen`, () => bringSeveral(state)));
    }
    if (fetcher.isBusy()) line.append(fetcher.button);
    line.append(fetcher.said);
    return box;
  }

  /** "Merge 3…" for the chosen ones. Until one is chosen it has no place on the screen. */
  function severalButton(state) {
    const n = mergeable(state).filter((entry) => state.chosen.has(entry.path)).length;
    const several = button(`Merge ${n}…`, `Merge the ${count(n, 'chosen branch', 'chosen branches')} into another branch`, () => mergeSeveral(state), PICONS.branch(12));
    several.classList.add('wt-several');
    several.hidden = !n;
    return several;
  }

  function paintBase(state) {
    if (shown?.state !== state) return;
    const old = shown.host.querySelector('.wt-base');
    if (old) old.replaceWith(baseLine(state) || '');
    const several = shown.host.querySelector('.wt-several');
    if (several) several.replaceWith(severalButton(state));
  }

  function paintRow(state, path) {
    if (shown?.state !== state || !shown.host.isConnected) return;
    if (shown.isPressed) { shown.isDue = true; return; }
    const row = [...shown.host.querySelectorAll('.wt-row')].find((one) => one.dataset.path === path);
    const entry = state.entries?.find((one) => one.path === path);
    if (!row || !entry) return;
    const back = rememberFocus(row);
    const next = rowFor(state, entry);
    row.replaceChildren(...next.childNodes);
    back();
  }

  /** A button that goes between the press and the letting go is not clicked: what changes meanwhile is drawn after that. */
  function holdWhilePressed(view) {
    view.host.addEventListener('pointerdown', () => {
      if (view.isPressed) return;
      view.isPressed = true;
      const over = () => {
        for (const type of ['pointerup', 'pointercancel']) root.removeEventListener(type, over, true);
        setTimeout(() => { // the click comes first
          view.isPressed = false;
          if (view.isDue) { view.isDue = false; paint(view.state); }
        });
      };
      for (const type of ['pointerup', 'pointercancel']) root.addEventListener(type, over, true);
    });
  }

  function paint(state) {
    if (shown?.state !== state || !shown.host.isConnected) return;
    if (shown.isPressed) { shown.isDue = true; return; }
    const { host } = shown;
    // A list that git gave before is better than none when it only took too long this time.
    const isLate = !!state.error && !!state.entries && /timed out/.test(state.error);
    if (state.error && !isLate) {
      const notRepo = /not a git repository/i.test(state.error);
      host.replaceChildren(gitEmptyState(notRepo ? 'This folder is not a Git repository' : 'The worktrees could not be read', notRepo ? state.folderPath : state.error, ['Try again', () => load(state)]));
      return;
    }
    if (!state.entries || state.waits) {
      const wait = el('div', 'git-loading');
      wait.append(el('span', 'git-loading-dot'), 'Reading worktrees…');
      host.replaceChildren(wait);
      return;
    }
    const back = rememberFocus(host);
    const linked = state.entries.filter((entry) => !entry.main);
    const gone = linked.filter((entry) => entry.gone);
    const section = el('section', 'git-section wt-section');
    section.setAttribute('aria-label', 'Worktrees');
    const heading = el('div', 'git-section-heading');
    const tools = el('div', 'wt-tools');
    tools.append(button('New worktree…', 'New worktree', () => create(state), PICONS.plus(11)));
    tools.append(severalButton(state));
    tools.append(pageDots(state));
    heading.append(el('span', '', `Worktrees (${linked.length})`), tools);
    section.append(heading);
    if (isLate) {
      const late = el('div', 'git-alert', 'Git is slow now, so this is an older list. ');
      late.append(button('Refresh', 'Refresh the worktrees', () => load(state)));
      late.setAttribute('role', 'status');
      section.append(late);
    }
    if (gone.length) {
      const note = el('div', 'wt-gone');
      note.append(el('span', '', gone.length === 1 ? 'One worktree has no folder any more.' : `${gone.length} worktrees have no folder any more.`),
        button('Take off the list…', 'Take worktrees without a folder off the list', () => forget(state)));
      section.append(note);
    }
    const base = baseLine(state);
    if (base) section.append(base);
    // After several at once the list would begin below the window.
    const older = el('details', 'wt-older');
    older.append(el('summary', '', `${state.merges.length - MERGES_SHOWN} more that can be undone`));
    older.open = !!state.olderOpen;
    older.ontoggle = () => { state.olderOpen = older.open; };
    for (const [i, merge] of state.merges.entries()) {
      const line = el('div', 'wt-landed');
      line.append(el('span', '', `${merge.branches.map((name) => `“${name}”`).join(', ')} ${merge.branches.length === 1 ? 'is' : 'are'} merged into “${merge.into}”.`),
        button('Undo', `Undo the merge into ${merge.into}`, () => undoMerge(state, merge)));
      (i < MERGES_SHOWN ? section : older).append(line);
    }
    if (state.merges.length > MERGES_SHOWN) section.append(older);
    const list = el('ul', 'wt-list');
    list.append(...state.entries.map((entry) => rowFor(state, entry)));
    section.append(list);
    if (!linked.length) section.append(el('div', 'git-empty-row', 'Only the main folder. A worktree is a second folder of the same repository with a branch of its own, so two sessions do not change the same files.'));
    host.replaceChildren(section);
    back();
  }

  function render(project, body, folderPath) {
    const state = stateOf(project, folderPath);
    const isOther = !!shown && shown.state !== state;
    if (isOther) seen(shown.state, false); // it is not told any more
    state.fetcher?.forget(isOther);
    if (state.behind) state.isLate = false;
    shown?.end();
    const host = el('div', 'git-tab-shell wt');
    body.append(host);
    shown = { state, host, visible: false, end: () => {} };
    holdWhilePressed(shown);
    paint(state);
    // The page is written anew at every change of the project. Hidden, body says 0.
    body.scrollTop = state.top || 0;
    body.onscroll = () => { if (body.clientHeight) state.top = body.scrollTop; };
    shown.end = watchOnScreen(host, (visible) => seen(state, visible));
  }

  root.GitWorktrees = { render, changed, pullsChanged, questionFor, fetchState, canCleanUp, cleanUp: () => cleanUp(shown.state) };
})(typeof window !== 'undefined' ? window : globalThis);
