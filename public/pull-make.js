// pull-make.js: "Make a pull request…" in the Git tab and in the menu of a session.
//
//   PullMake.open({ place, sessions, done })   the dialog
//     place      where the branch is, for main (pull-make-ipc.js)
//     sessions   those that have the pull request in their row afterwards
//     done()     the branch was pushed, or a pull request was made
//   PullMake.addTo(entries, session)   the menu of a session, with the entry once main has said that it applies
//   PullMake.place(body, project, state)   the button in the Git tab, below the branch
//
// Opening the dialog changes nothing: main asks origin and GitHub what is there. The
// branch is pushed and the pull request made when the button is pressed, and not
// before. What comes from the repository, from hooks and from GitHub is only ever set
// as text.
//
// Depends on globals: makeEl, formatDate (utils.js), WorktreeDialogs
// (git-worktrees-dialogs.js), PullRequests (pull-requests.js), alertDialog (dialogs.js),
// tellIn (plain-words.js), sessionMap, activePtyIds (app.js), PICONS (projects-view.js),
// GitLand (git-land.js), BranchBehind (branch-behind.js), SidebarMenu (sidebar-menu.js), openWebPage, showCopyNote (copy-text.js), window.api.

(function (root) {
  const count = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
  const el = (...args) => makeEl(...args);
  const LABEL = 'Make a pull request…';

  // --- Words ---

  /** What happens to the branch before, as a sentence. */
  function pushText({ push, branch, repo }) {
    if (push.kind === 'none') return `“${branch}” is on GitHub already, with all of these commits. Nothing has to be pushed.`;
    if (push.kind === 'new') return `“${branch}” is not on GitHub yet. It is pushed to ${repo} first, and the hooks of this repository run as in a terminal.`;
    return `${count(push.count, 'commit')} of “${branch}” ${push.count === 1 ? 'is' : 'are'} not on GitHub yet. ${push.count === 1 ? 'It is' : 'They are'} pushed to ${repo} first, and the hooks of this repository run as in a terminal.`;
  }

  const thereAlready = ({ branch, existing }) => `“${branch}” has an open pull request already, into “${existing.into}”.`;
  const goText = (seen, draft) => `${seen?.push && seen.push.kind !== 'none' ? 'Push and make' : 'Make'} the ${draft ? 'draft' : 'pull request'}`;

  /** The sessions a pull request of this folder is of: those that run there, else the one used last. */
  function sessionsOf(folder, sessions, runs) {
    const those = root.GitLand.sessionsIn(folder, sessions, (session) => Number(runs(session)));
    const running = those.filter(runs);
    return (running.length ? running : those.slice(0, 1)).map((session) => session.sessionId);
  }

  // --- The dialog ---

  let ids = 0;

  function open({ place, sessions = [], done = () => {} }) {
    const ask = async (action, request) => {
      try { return await window.api.pullMake(action, place, request); } catch (err) { return { ok: false, error: err.message }; }
    };
    let seen = null;
    let request = 0;
    let busy = false;
    let isMade = false;
    const written = { title: false, body: false }; // by the user: another branch to go into leaves it

    const box = root.WorktreeDialogs.openDialog('Make a pull request', 'gl-dialog pm-dialog', () => { request += 1; if (busy) stop(); });
    const { dialog, actions } = box;
    const heading = dialog.querySelector('h3');
    const form = el('div', 'pm-form');
    form.hidden = true;
    const status = el('div', 'gl-status');
    status.setAttribute('role', 'status');
    const problem = el('div', 'wt-problem gl-problem');
    problem.setAttribute('role', 'alert');
    const cancel = el('button', 'add-project-cancel-btn', 'Cancel');
    const again = el('button', 'add-project-cancel-btn', 'Look again');
    again.hidden = true;
    const go = el('button', 'add-project-add-btn', goText(null, false));
    go.disabled = true;
    actions.append(again, cancel, go);

    const field = (label, control) => {
      const name = el('label', 'new-project-label', label);
      control.id = name.htmlFor = `pm-field-${++ids}`;
      form.append(name, control);
      return control;
    };
    const into = field('Into', el('select', 'ws-select'));
    const title = field('Title', el('input', 'gl-text pm-title'));
    title.maxLength = 256;
    title.autocomplete = 'off';
    const text = field('Text', el('textarea', 'gl-text pm-text'));
    text.rows = 8;
    text.maxLength = 65536;
    const draftRow = el('label', 'wt-start pm-draft');
    const draft = Object.assign(el('input'), { type: 'checkbox' });
    draftRow.append(draft, 'As a draft: it says that it is not ready yet');
    const more = el('div', 'gl-body');
    const behind = root.BranchBehind?.strip({ place, leave: () => box.close(), done: () => { done(); if (!box.closed) look(into.value); } });
    form.append(draftRow, more, ...(behind ? [behind.root] : []));
    dialog.append(status, form, problem, actions);

    into.onchange = () => look(into.value);
    // What was written for this branch, also when the dialog was closed (typed-drafts.js).
    let draftPlace = ''; // once main has said which branch it is; not from `seen`, which is gone while it looks again
    const keepWritten = () => { if (draftPlace) root.TypedDrafts?.keep(draftPlace, { ...(written.title && { title: title.value }), ...(written.body && { body: text.value }) }); };
    title.oninput = () => { written.title = true; keepWritten(); refresh(); };
    text.oninput = () => { written.body = true; keepWritten(); };
    draft.onchange = refresh;
    again.onclick = () => look(into.value);
    cancel.onclick = () => {
      if (!busy) { box.close(); return; }
      cancel.disabled = true;
      status.textContent = 'Stopping…';
      stop();
    };
    const stop = () => ask('stop', { repo: seen.repo, branch: seen.branch });
    cancel.focus();

    function output(printed) {
      dialog.querySelector('.gl-output')?.remove();
      if (!printed) return;
      const pre = el('pre', 'gl-output', printed);
      pre.tabIndex = 0;
      pre.setAttribute('role', 'group');
      pre.setAttribute('aria-label', 'What Git, the hooks and gh printed');
      problem.after(pre);
      pre.scrollTop = pre.scrollHeight;
    }

    /** What there is to say when nothing can be made. */
    function onlySay(line) {
      status.textContent = line;
      form.hidden = true;
      go.hidden = true;
    }

    async function look(target = '', note = '') {
      const mine = ++request;
      seen = null; // nothing is made of what was seen before
      status.textContent = 'Looking at the branch, at origin and on GitHub…';
      go.disabled = true;
      again.hidden = true;
      problem.textContent = '';
      output('');
      const answer = await ask('look', { into: target, sessions });
      if (mine !== request || box.closed) return;
      if (!answer.ok) {
        status.textContent = '';
        tellIn(problem, [note, answer.error].filter(Boolean).join('\n'));
        output(answer.output);
        again.hidden = false;
        return;
      }
      if (answer.existing) { paintDone(answer.existing, thereAlready(answer)); return; }
      if (answer.why) { onlySay(answer.why); cancel.textContent = 'Close'; return; }
      seen = answer;
      problem.textContent = note;
      if (form.hidden) behind?.load();
      paint();
    }

    function paint() {
      const { repo, targets, commits, commitCount, push, notes, stops } = seen;
      const first = form.hidden;
      form.hidden = false;
      into.replaceChildren(...targets.map((name) => Object.assign(el('option', '', name), { value: name })));
      into.value = seen.into;
      draftPlace = `pull:${repo}:${seen.branch}`;
      const kept = first && root.TypedDrafts?.take(draftPlace);
      if (typeof kept?.title === 'string') { written.title = true; title.value = kept.title; }
      if (typeof kept?.body === 'string') { written.body = true; text.value = kept.body; }
      if (kept) root.KeptText?.mark(kept.body ? text : title, { verb: 'use' });
      if (!written.title) title.value = seen.title;
      if (!written.body) text.value = seen.body;
      const parts = [];
      if (commits.length) {
        const fold = el('details', 'gl-fold');
        fold.open = commitCount <= 10;
        const list = el('ul', 'gl-list');
        list.append(...commits.map(({ short, subject, at }) => {
          const row = el('li', 'gl-commit');
          row.append(el('span', 'mono gl-id', short), el('span', 'gl-subject', subject), el('span', 'wt-quiet', formatDate(new Date(at))));
          row.title = subject;
          return row;
        }));
        if (commitCount > commits.length) list.append(el('li', 'gl-more', `and ${commitCount - commits.length} more`));
        fold.append(el('summary', '', `${count(commitCount, 'commit')} ${commitCount === 1 ? 'goes' : 'go'} along`), list);
        parts.push(fold);
      }
      parts.push(...notes.map((one) => el('div', 'gl-note', one)));
      if (!stops) parts.push(el('div', 'pm-push', pushText(seen)), el('div', 'gl-note', `Everyone who can see ${repo} on GitHub can read the pull request.`));
      more.replaceChildren(...parts);
      refresh();
      if (first && document.activeElement === cancel && !stops) title.focus();
    }

    function refresh() {
      if (!seen) return;
      const noTitle = !title.value.trim();
      go.disabled = busy || !!seen.stops || noTitle;
      go.textContent = goText(seen, draft.checked);
      status.textContent = seen.stops || (noTitle ? 'Write a title first.' : `From “${seen.branch}” into “${seen.into}” of ${seen.repo}.`);
    }

    const controls = () => [into, title, text, draft];

    async function make() {
      if (busy || go.disabled) return;
      busy = true;
      const { repo, branch, head, push } = seen;
      const pushes = push.kind !== 'none';
      for (const one of controls()) one.disabled = true;
      go.disabled = true;
      problem.textContent = '';
      output('');
      status.textContent = pushes ? `Pushing “${branch}”, then making the pull request… The hooks of the repository can take a while.` : 'Making the pull request…';
      cancel.textContent = 'Stop';
      cancel.focus();
      const answer = await ask('make', { repo, branch, head, into: into.value, title: title.value, body: text.value, draft: draft.checked, sessions });
      busy = false;
      cancel.disabled = false;
      cancel.textContent = 'Cancel';
      for (const one of controls()) one.disabled = false;
      if (answer.pushed || answer.pull) done();
      if (answer.pull) root.TypedDrafts?.drop(draftPlace);
      if (box.closed) {
        // Closed with Escape, which stops it as the button does: somebody has to hear how far it was.
        if (answer.pull) showCopyNote(`Pull request #${answer.pull.number} is made.`);
        else if (answer.existing) showCopyNote(`Pull request #${answer.existing.number} was there already.`);
        else await alertDialog([answer.failed?.why || answer.error, answer.failed?.output || answer.output].filter(Boolean).join('\n'), { title: 'The pull request' });
        return;
      }
      if (!dialog.contains(document.activeElement)) cancel.focus();
      if (answer.pull) { paintDone(answer.pull, answer.pushed ? `“${branch}” was pushed, and pull request #${answer.pull.number} is made.` : `Pull request #${answer.pull.number} is made.`); return; }
      if (answer.existing) { paintDone(answer.existing, `${thereAlready(answer)} Nothing was pushed or made.`); return; }
      if (answer.stale) { await look(into.value, answer.error); return; }
      if (answer.pushed) seen = { ...seen, push: { kind: 'none', count: 0 } };
      paint();
      tellIn(problem, answer.failed?.why || answer.error);
      output(answer.failed?.output || answer.output);
      dialog.scrollTop = dialog.scrollHeight; // not into view: the buttons stand over the end of it
    }

    function paintDone(pull, line) {
      isMade = true;
      heading.textContent = `Pull request #${pull.number}`;
      onlySay(line);
      output('');
      cancel.textContent = 'Close';
      const show = el('button', 'add-project-add-btn', 'Open in the browser');
      show.onclick = () => { const link = root.PullRequests.linkOf(pull.url); if (link) openWebPage(link.url); };
      actions.append(show);
      show.focus();
    }

    go.onclick = () => { if (!isMade) make(); };
    look();
  }

  // --- The menu of a session ---

  const known = new Map(); // session → whether it applies, as main said last

  /** Whether the session has one for this repository that is not known to be merged or closed. */
  function hasOne(id, repo) {
    return root.PullRequests.linksFor(id).some((link) => link.repo.toLowerCase() === repo.toLowerCase() && !['merged', 'closed'].includes(root.PullChecks?.of(link.url)?.state));
  }

  /**
   * It stands behind "More", which is built when it opens: main has mostly said by
   * then whether it applies. If not, the entry says that it is being looked for.
   */
  function addTo(entries, session) {
    const id = session.sessionId;
    const list = entries.find((one) => one?.label === 'More')?.submenu;
    if (!list || session.type === 'terminal' || !session.projectPath) return entries;
    const item = { label: LABEL, icon: PICONS.branch(14), onClick: () => open({ place: { session: id }, sessions: [id] }) };
    const settle = SidebarMenu.addWhenKnown(list, known.has(id) ? known.get(id) && item : undefined, { label: LABEL, icon: item.icon });
    const put = (applies, why) => settle(applies ? item : null, why);
    window.api.pullMake('facts', { session: id }).then((answer) => {
      if (!answer.ok) { put(known.get(id), 'no answer'); return; }
      const applies = answer.applies && !hasOne(id, answer.repo);
      known.set(id, applies);
      put(applies);
    }, () => put(known.get(id), 'no answer'));
    return entries;
  }

  // --- The Git tab ---

  const READY_MS = 3000; // the page is drawn that soon after ready(), or somebody went away before
  let slot = null;
  let shown = null; // of allFacts: the branch on the page
  const allFacts = new Map(); // project, repository and branch → { facts, asked }: the button does not come late a second time

  function factsOf(project, repo) {
    const key = JSON.stringify([project.id, repo.path, repo.branch]);
    if (!allFacts.has(key)) allFacts.set(key, { facts: null, asked: '', readyAt: 0, isKnown: false, answer: Promise.resolve() });
    return allFacts.get(key);
  }

  /** Asks main when something may be new. Resolves when it has answered. */
  function look(project, repo) {
    const mine = factsOf(project, repo);
    const key = JSON.stringify([repo.commits[0]?.hash, repo.ahead, repo.behind]);
    if (key === mine.asked) return mine.answer;
    mine.asked = key;
    return mine.answer = window.api.pullMake('facts', { projectId: project.id, folderPath: repo.path }).catch(() => ({ ok: false })).then((answer) => {
      mine.isKnown = true;
      if (mine.asked !== key) return;
      if (answer.ok) mine.facts = answer;
      else mine.asked = ''; // no answer: the next drawing asks again
    });
  }

  function place(body, project, { repositories = [], selectedRepo }) {
    const repo = repositories.find((one) => one.path === selectedRepo);
    const overview = body.querySelector('#git-overview');
    if (!repo?.git || !overview) return;
    if (!slot) {
      slot = el('div', 'pm-slot');
      const button = el('button', 'ws-btn');
      button.id = 'git-pull-make';
      slot.append(button);
    }
    if (slot.previousElementSibling !== overview) overview.after(slot);
    const mine = factsOf(project, repo);
    // Back from another repository: its state may be another one by now. Not when it was asked for this drawing.
    if (shown !== mine && Date.now() - mine.readyAt > READY_MS) mine.asked = '';
    mine.readyAt = 0;
    shown = mine;
    const paint = () => {
      if (shown !== mine) return;
      const { facts } = mine;
      const button = slot.firstChild;
      slot.hidden = !facts?.applies;
      if (slot.hidden) return;
      const link = facts.made && root.PullRequests.linkOf(facts.made);
      const state = link && root.PullChecks?.of(link.url)?.state;
      const isOpen = link && !['merged', 'closed'].includes(state);
      button.textContent = isOpen ? `Open pull request #${link.number}` : LABEL;
      button.title = isOpen ? `Open pull request #${link.number} of ${link.repo} in the browser` : `For “${facts.branch}”, with ${count(facts.commitCount, 'commit')}`;
      button.onclick = isOpen ? () => openWebPage(link.url) : () => open({
        place: { projectId: project.id, folderPath: repo.path },
        sessions: sessionsOf(repo.root, sessionMap.values(), (session) => activePtyIds.has(session.sessionId)),
        done: () => { mine.asked = ''; if (slot.isConnected) place(body, project, { repositories, selectedRepo }); },
      });
    };
    paint(); // what is known stays until the answer: the same branch, with one commit more
    look(project, repo).then(paint);
  }

  /** While the page is read for the first time: main has the answer ready then. */
  const ahead = (project, folderPath) => { window.api.pullMake('facts', { projectId: project.id, folderPath }).catch(() => {}); };

  /** Before the page is drawn for the first time: the button is there then, and does not come late. */
  const ready = (project, repo) => { factsOf(project, repo).readyAt = Date.now(); return look(project, repo); };
  /** Whether main has answered that for this branch. */
  const isKnown = (project, repo) => factsOf(project, repo).isKnown;

  const api = { open, addTo, place, ahead, ready, isKnown, pushText, goText, sessionsOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PullMake = api;
})(typeof window !== 'undefined' ? window : globalThis);
