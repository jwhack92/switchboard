// branch-behind.js: how many commits of the main branch a branch does not have, "Fetch",
// and the ways into "Bring in main…", whose dialog is that of "Merge into…" (git-land.js).
//
//   BranchBehind.strip({ place, … })        one line with its buttons, for one branch
//   BranchBehind.place(body, project, state)   that line in the Git tab, below the branch
//   BranchBehind.addTo(entries, session)    the menu of a session, with the entry once main has said that it is behind
//   BranchBehind.fetcher({ place, done })   the button "Fetch" and what came of it
//   BranchBehind.several({ … })             brings the main branch into several branches, one after the other
//
// place: where the repository is, for main (git-land-ipc.js). Nothing fetches by itself:
// what is told is what this computer knows, with the time of the last fetch.
// Names and what git prints are only ever set as text.
//
// Depends on globals: makeEl, formatDate (utils.js), tellIn (plain-words.js), GitLand
// (git-land.js), WorktreeDialogs (git-worktrees-dialogs.js), alertDialog (dialogs.js),
// PICONS (projects-view.js), SidebarMenu (sidebar-menu.js), window.api.

(function (root) {
  const FRESH_MS = 3000; // the Git tab is drawn twice at each change of a session
  const SAID_MS = 60_000; // so long what came of a fetch stays when the page is written anew
  const FILES_TOLD = 5;
  const OUTPUT_TOLD = 1500;

  const count = (n, one, many = one + 's') => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
  const el = (...args) => makeEl(...args);
  const ask = async (action, place, ...args) => {
    try { return await window.api.gitLand(action, place, ...args); } catch (err) { return { ok: false, error: err.message }; }
  };

  // --- Words ---

  const behindText = (n, main) => (n ? `${count(n, 'commit')} behind ${main.branch}` : `Has all of ${main.branch}`);
  /** When this computer last asked origin. '' for a main branch that is only here. */
  const sinceText = ({ main, at }) => (!main.remote ? '' : at ? `last fetched ${formatDate(new Date(at))}` : 'not known when it was last fetched');
  const bringLabel = (main) => `Bring in ${main.name.length > 40 ? `${main.name.slice(0, 39)}…` : main.name}…`;
  const quoted = (names) => names.map((name) => `“${name}”`).join(', ');

  /** What became of one of several: [text, kind]. kind: ok, no, or '' when there was nothing to do. */
  function outcomeOf(answer) {
    if (answer.already) return ['Had everything already.', ''];
    if (answer.ok && answer.done.length) return [answer.hookFailed ? `Up to date. ${answer.hookFailed.why}` : 'Up to date.', answer.hookFailed ? 'no' : 'ok'];
    const files = answer.conflicts || [];
    if (files.length) {
      const more = files.length - FILES_TOLD;
      return [`Left as it was. ${count(files.length, 'file')} would have a conflict: ${files.slice(0, FILES_TOLD).join(', ')}${more > 0 ? ` and ${more} more` : ''}.`, 'no'];
    }
    return [`Left as it was. ${answer.failed?.why || answer.error}`, 'no'];
  }

  /** What is said at the end. results: [{ branch, kind }]; kind undefined: it was not tried. */
  function endText(results) {
    const names = (is) => results.filter(is).map(({ branch }) => branch);
    const [good, left, untried] = [names(({ kind }) => kind === 'ok' || kind === ''), names(({ kind }) => kind === 'no'), names(({ kind }) => kind === undefined)];
    return [
      good.length ? `${count(good.length, 'branch is', 'branches are')} up to date.` : 'No branch was changed.',
      left.length && `Not brought up to date: ${quoted(left)}.`,
      untried.length && `Not tried: ${quoted(untried)}.`,
    ].filter(Boolean).join(' ');
  }

  // --- Fetch ---

  /** { button, said, isActive(), forMenu(state), forget(isOther) }. changed(): it has begun or ended. done(): there may be something new. */
  function fetcher({ place, done, changed = () => {} }) {
    const button = el('button', 'wt-btn', 'Fetch');
    const said = el('div', 'bb-said');
    said.setAttribute('role', 'status');
    let isBusy = false;
    let endedAt = 0;
    const name = (text, label, title) => { button.textContent = text; button.setAttribute('aria-label', label); button.title = title; };
    const rest = () => name('Fetch', 'Fetch from origin', 'Ask origin what is new. No file and no branch of yours changes');
    rest();
    async function run() {
      if (isBusy) { ask('stop-fetch', place); return; }
      isBusy = true;
      name('Stop', 'Stop fetching', '');
      said.className = 'bb-said';
      said.textContent = 'Asking origin what is new…';
      changed();
      const answer = await ask('fetch', place);
      isBusy = false;
      endedAt = Date.now();
      rest();
      if (!answer.ok) {
        said.className = 'bb-said bad';
        if (answer.output) said.textContent = `${answer.error}\n${answer.output.slice(-OUTPUT_TOLD)}`; // as git wrote it
        else tellIn(said, answer.error);
        if (answer.partly) done();
        changed();
        return;
      }
      said.textContent = 'Fetched.';
      done();
      changed();
    }
    button.onclick = (e) => { if (!(e?.detail > 1)) run(); }; // the second click of a double click would stop it
    /**
     * state: main's answer to 'behind', or null while there is none. For the entry in a menu (git-page-menu.js).
     * coming: a promise of that answer, for a menu that is opened before.
     */
    const forMenu = (state, coming = null) => ({ canFetch: !!state?.canFetch, isUnknown: !state, since: state?.main ? sinceText(state) : '', isBusy, run, later: state ? null : coming?.then((now) => (now ? forMenu(now) : null)) });
    // What it says stays until the page is another one: it is the answer to a click.
    /** The page is drawn anew. isOther: another one was there meanwhile. */
    function forget(isOther) {
      if (!isBusy && (isOther || Date.now() - endedAt > SAID_MS)) said.textContent = '';
    }
    return { button, said, forMenu, forget, isBusy: () => isBusy, isActive: () => isBusy || !!said.textContent };
  }

  // --- One branch ---

  /**
   * leave(): the dialog it stands in closes before another one opens. done(): something was merged,
   * undone or fetched. onlyBehind: nothing is there while it has all of the main branch; "Fetch" is in the menu of the page then. Answers { root, load }: load() asks main again.
   */
  function strip({ place, leave = () => {}, done = () => {}, onlyBehind = false }) {
    const line = el('div', 'bb-line');
    line.hidden = true;
    const text = el('span', 'bb-text');
    const bring = el('button', 'wt-btn');
    bring.dataset.key = 'bring-in';
    const fetching = fetcher({ place, done: () => { load(); done(); }, changed: () => { if (last) paint(last); else paintFetch(); } });
    const { button, said } = fetching;
    let last = null; // main's last answer
    let known = null; // the same, also one without a main branch: there can be something to fetch all the same
    let answered = null; // the branch on the page when main last said something, also that it does not know
    button.dataset.key = 'fetch';
    line.append(text, bring, button, said);
    let wanted = null; // the branch the page shows, when it says so
    let painted = null;
    /** What is said of another branch goes at once: the answer for this one can take long, or not come. */
    function showsBranch(branch) {
      wanted = branch;
      if (painted !== null && painted !== branch) line.hidden = true;
    }
    function paint(answer) {
      const { branch, main, counts, canFetch, at } = answer;
      if (wanted !== null && branch !== wanted) return; // from before or after the list that is on screen: that one asks for itself
      painted = branch;
      last = answer;
      const n = counts[branch];
      line.hidden = onlyBehind ? !n && !fetching.isActive() : n === undefined;
      if (line.hidden) return;
      const had = document.activeElement === bring;
      const hadStop = document.activeElement === button;
      const since = sinceText({ main, at });
      text.textContent = onlyBehind && !n ? since.replace(/^./, (first) => first.toUpperCase()) : [behindText(n, main), since].filter(Boolean).join(', ');
      text.classList.toggle('behind', n > 0);
      text.title = main.remote ? `As far as this computer knows${at ? `, by the fetch of ${new Date(at).toLocaleString()}` : ''}. Nothing is fetched by itself.` : '';
      bring.hidden = !n;
      bring.textContent = bringLabel(main);
      bring.setAttribute('aria-label', `Bring ${main.branch} into ${branch}`);
      bring.onclick = () => { leave(); root.GitLand.open({ place, branch, bring: true, done: () => { load(); done(); } }); };
      // In the Git tab it is in the menu; here is the way to stop it, for as long as it runs.
      button.hidden = !canFetch || (onlyBehind && !fetching.isBusy());
      if (!text.textContent && !canFetch) line.hidden = true;
      if (had && bring.hidden && !button.hidden) button.focus();
      // The keyboard was on Stop, and the fetch is over.
      if (hadStop && button.hidden) (bring.hidden ? line.closest('.git-workspace-view')?.querySelector('.gd-steps .gd-more, .gp-more') : bring)?.focus();
    }

    /** Only what a fetch says: nothing is known of the branch. */
    function paintFetch() {
      line.hidden = !fetching.isActive();
      text.textContent = '';
      bring.hidden = true;
      button.hidden = !fetching.isBusy();
    }

    /** One question at a time, and one more after it: the next change can come before the answer. */
    let asking = null;
    let again = false;
    function load() {
      if (asking) again = true;
      else asking = read().finally(() => { asking = null; if (again) { again = false; load(); } });
      return asking;
    }
    async function read() {
      const about = wanted;
      const answer = await ask('behind', place);
      answered = about;
      // Without an answer what it said before stays.
      if (answer.ok) { known = answer; if (answer.main) paint(answer); else { last = null; paintFetch(); } }
    }
    /** The page is written anew: what came of a fetch long ago, or before another page, goes. */
    function anew(isOther) { fetching.forget(isOther); if (last) paint(last); else paintFetch(); }
    return { root: line, load, showsBranch, anew, isKnown: (branch) => answered === branch, fetchState: () => fetching.forMenu(known, known ? null : load().then(() => known)) };
  }

  // --- The Git tab ---

  let shown = null; // { key, at, line }
  const lines = new Map(); // project and repository → the same, so that nothing comes late a second time

  function lineOf(project, repo) {
    const key = `${project.id}\n${repo.path}`;
    if (!lines.has(key)) lines.set(key, { key, at: 0, line: strip({ place: { projectId: project.id, folderPath: repo.path }, onlyBehind: true }) });
    return lines.get(key);
  }

  /** The question to main, unless it was asked just now. Resolves when that is answered. */
  function askFor(mine, repo) {
    mine.line.showsBranch(repo.branch);
    const state = JSON.stringify([repo.branch, repo.commits[0]?.hash]);
    if (state === mine.state && Date.now() - mine.at < FRESH_MS) return mine.answer;
    Object.assign(mine, { state, at: Infinity }); // from its answer on, not from the question
    return mine.answer = mine.line.load().then(() => { mine.at = Date.now(); });
  }

  /** Before the page is drawn for the first time: what stands above the list is known then, and does not push it down. */
  const ready = (project, repo) => askFor(lineOf(project, repo), repo);
  /** Whether main has answered that for this branch. */
  const isKnown = (project, repo) => lineOf(project, repo).line.isKnown(repo.branch);
  /** For the menu of the page: forMenu() of its fetcher, or null while no repository is on the page. */
  const fetchState = () => (shown?.line.root.isConnected ? shown.line.fetchState() : null);
  /** While the page is read for the first time: main has the answer ready then. */
  const ahead = (project, folderPath) => { ask('behind', { projectId: project.id, folderPath }); };

  /** After PullMake.place(), whose button stays next to the branch. */
  function place(body, project, { repositories = [], selectedRepo }) {
    const repo = repositories.find((one) => one.path === selectedRepo);
    const overview = body.querySelector('#git-overview');
    if (!repo?.git || !overview) return;
    const isOther = !!shown && shown !== lineOf(project, repo);
    shown = lineOf(project, repo);
    for (const { line } of lines.values()) if (line !== shown.line && body.contains?.(line.root)) line.root.remove();
    const before = overview.nextElementSibling?.classList.contains('pm-slot') ? overview.nextElementSibling : overview;
    if (before.nextElementSibling !== shown.line.root) {
      before.after(shown.line.root);
      shown.line.anew(isOther);
    }
    askFor(shown, repo);
  }

  // --- The menu of a session ---

  const known = new Map(); // session → { main, n } as main said last, or null when there is nothing to bring in

  /** Behind "More", as "Make a pull request…" (pull-make.js): main has mostly said by then whether it applies. */
  function addTo(entries, session) {
    const id = session.sessionId;
    const list = entries.find((one) => one?.label === 'More')?.submenu;
    if (!list || session.type === 'terminal' || !session.projectPath) return entries;
    const entryFor = (found) => found && { label: bringLabel(found.main), hint: `${found.n} behind`, icon: PICONS.branch(14), onClick: () => root.GitLand.open({ place: { session: id }, bring: true }) };
    const settle = SidebarMenu.addWhenKnown(list, entryFor(known.get(id)), { label: 'Bring in the main branch…', icon: PICONS.branch(14) });
    ask('behind', { session: id }).then((answer) => {
      if (!answer.ok && answer.error) { if (!known.get(id)) settle(null, /not a git repository/i.test(answer.error) ? undefined : 'no answer'); return; } // no answer: what it said before stays
      const n = answer.ok ? answer.counts[answer.branch] : 0;
      const found = n ? { main: answer.main, n } : null;
      known.set(id, found);
      settle(entryFor(found));
    });
    return entries;
  }

  // --- Several ---

  /**
   * items: [{ branch, path, behind }]. places: the folders of all worktrees.
   * One that does not fit, or where somebody works, stays as it is. done(): something was merged.
   * closed(): the dialog is gone, and the button that opened it can be too.
   */
  function several({ place: at, main, items, places, done = () => {}, closed = () => {} }) {
    let state = 'asks'; // then 'runs', then 'over'
    let isStopped = false;
    let canUndo = false; // the main branch itself has no Undo
    const results = items.map(({ branch }) => ({ branch, kind: undefined }));
    const box = root.WorktreeDialogs.openDialog(`Bring “${main.branch}” into ${count(items.length, 'branch', 'branches')}`, 'gl-dialog', () => { isStopped = true; closed(); });
    const { dialog, actions } = box;
    const status = el('div', 'gl-status', 'One after the other, each with a merge commit where the branch has commits of its own. A branch that does not fit, or where a session works, is left as it is. The files in the folders below change. Undo is there for each branch afterwards, but not for the main branch itself.');
    status.setAttribute('role', 'status');
    const list = el('ul', 'bb-list');
    const rows = items.map(({ branch, path, behind }) => {
      const row = el('li', 'gl-branch');
      const verdict = el('div', 'gl-verdict', behindText(behind, main));
      row.append(el('div', 'gl-name mono', branch), el('div', 'gl-note', path), verdict);
      list.append(row);
      return { row, verdict };
    });
    const cancel = el('button', 'add-project-cancel-btn', 'Cancel');
    const go = el('button', 'add-project-add-btn', 'Bring in');
    actions.append(cancel, go);
    dialog.append(status, list, actions);
    cancel.onclick = () => {
      if (state !== 'runs') { box.close(); return; }
      isStopped = true;
      cancel.disabled = true;
      ask('stop', at);
    };
    go.focus();

    go.onclick = async () => {
      if (state !== 'asks') return;
      state = 'runs';
      cancel.textContent = 'Stop';
      cancel.focus();
      go.remove();
      let isChanged = false;
      for (const [i, { branch, path }] of items.entries()) {
        if (isStopped) break;
        const { row, verdict } = rows[i];
        status.textContent = `${i + 1} of ${items.length}: “${branch}”…`;
        verdict.textContent = 'Bringing it in… The hooks of the repository can take a while.';
        row.scrollIntoView?.({ block: 'nearest' });
        const answer = await ask('merge', at, { into: branch, bring: true, asItIs: true });
        const [text, kind] = outcomeOf(answer);
        results[i].kind = kind;
        isChanged ||= !!answer.done?.length;
        canUndo ||= !!answer.undo;
        verdict.className = `gl-verdict ${kind}`;
        tellIn(verdict, text);
        const output = (answer.failed || answer.hookFailed)?.output;
        if (output) {
          const printed = el('pre', 'gl-output', output.slice(-OUTPUT_TOLD));
          printed.tabIndex = 0;
          printed.setAttribute('role', 'group');
          printed.setAttribute('aria-label', `What Git and the hooks printed for ${branch}`);
          row.append(printed);
        }
        if (kind === 'no' && !answer.done?.length && path) row.append(root.GitLand.askPart({ source: { ...main, conflicts: answer.conflicts || [] }, into: branch, folder: path, places, leave: box.close }));
      }
      state = 'over';
      if (isChanged) done();
      const end = endText(results);
      if (box.closed) {
        // Closed with Escape meanwhile: somebody has to hear how it ended.
        if (results.some(({ kind }) => kind === 'no' || kind === undefined)) await alertDialog(end, { title: `Bring in “${main.branch}”` });
        return;
      }
      status.textContent = isChanged ? `${end} Nothing was pushed.${canUndo ? ' Undo is above the list of worktrees.' : ''}` : end;
      cancel.disabled = false;
      cancel.textContent = 'Close';
      if (!dialog.contains(document.activeElement)) cancel.focus();
    };
  }

  const api = { strip, place, ready, isKnown, fetchState, ahead, addTo, fetcher, several, behindText, sinceText, bringLabel, outcomeOf, endText };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BranchBehind = api;
})(typeof window !== 'undefined' ? window : globalThis);
