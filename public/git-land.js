// git-land.js: the dialog "Merge into…" of the Worktrees view and of a worktree's
// menu in the list of sessions, and "Ask a session" for branches that do not fit.
// And "Bring in main…" (branch-behind.js), the same the other way round.
//
//   GitLand.open({ place, branch, branches, remove, done, closed, bring })
//     place    where the repository is, for main (git-land-ipc.js)
//     branch   the one to merge; without it the one that is checked out in the place
//     branches several to merge, one after the other in this order, instead of the one
//     remove(path)  offers to remove the worktree afterwards, if given
//     done()   something was merged or undone
//     closed() the dialog is gone, and the button that opened it can be too
//     bring    the main branch comes into this branch, and not this one into another
//   GitLand.askPart({ source, into, folder, places, leave })   asks the session of a folder to
//     bring the main branch in, by its list of next messages
//
// What would happen is looked up in main each time the choice changes, and once
// more right before the merge. Until then nothing in the repository is changed.
// Names, subjects and what hooks print are only ever set as text.
//
// Depends on globals: makeEl, formatDate (utils.js), WorktreeDialogs
// (git-worktrees-dialogs.js), alertDialog, resolveDefaultSessionOptions
// (dialogs.js), sessionMap, openSessions, activePtyIds, launchNewSession,
// pathBasename (app.js, projects-view.js), openSessionHere (quick-switcher.js),
// samePathKey (worktree-groups.js), copyText, showCopyNote (copy-text.js),
// PromptTyping, SessionChains (session-chains.js), NextMessages (next-messages.js), window.api.

(function (root) {
  const FILES_IN_PROMPT = 30;

  const count = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
  const quoted = (names) => names.map((name) => `“${name}”`).join(', ');

  // --- Words ---

  /** One line about a branch: [text, kind]. kind: ok, no, or '' for nothing to do. */
  function verdictOf(source, into) {
    if (source.why) return [source.why, 'no'];
    if (source.already) return [`All of its commits are in “${into}” already.`, ''];
    if (source.fits) return [`Fits: ${count(source.commitCount, 'commit')}, ${count(source.fileCount, 'file')}.`, 'ok'];
    const where = source.conflicts.length ? ` ${count(source.conflicts.length, 'file')} would have a conflict.` : '';
    return [`Does not fit with ${quoted(source.clashes.length ? source.clashes : [into])}.${where}`, 'no'];
  }

  /** What did not go well, or ''. asked: the branches in their order. */
  function troubleOf({ done = [], failed, hookFailed }, asked) {
    if (!done.length) {
      if (!failed || asked.length < 2) return failed?.why || '';
      if (failed.isUnsure) return `Nobody can say whether “${failed.branch}” is merged, and the rest was not tried. ${failed.why}`;
      // Where the target is in no folder all of them go in, or none.
      return failed.branch === asked[0] ? `“${failed.branch}” came first and did not go in, so the rest was not tried. ${failed.why}` : `“${failed.branch}” did not go in, so none of them did. ${failed.why}`;
    }
    const rest = asked.filter((name) => name !== failed?.branch && !done.includes(name));
    const untried = rest.length ? `${quoted(rest)} ${rest.length === 1 ? 'was' : 'were'} not tried` : '';
    if (!failed) return [untried && `${untried}.`, hookFailed?.why].filter(Boolean).join(' ');
    return `${failed.isUnsure ? `Nobody can say whether “${failed.branch}” is merged` : `“${failed.branch}” was not merged`}${untried && `, and ${untried}`}. ${failed.why}`;
  }

  /** What became of each of several: [{ branch, text, kind }]. sources: all that were looked at; asked: the names of those that were to go in. */
  function outcomesOf({ done = [], failed, hookFailed }, sources, asked, into) {
    return sources.map((source) => {
      const { branch } = source;
      if (!asked.includes(branch)) return { branch, text: `Left out. ${verdictOf(source, into)[0]}`, kind: source.already ? '' : 'no' };
      if (done.includes(branch)) return hookFailed && branch === done.at(-1) ? { branch, text: 'Merged, but a hook that runs after it did not end well.', kind: 'no' } : { branch, text: 'Merged.', kind: 'ok' };
      return branch === failed?.branch ? { branch, text: failed.isUnsure ? 'Not known whether it is merged.' : 'Not merged.', kind: 'no' } : { branch, text: 'Not tried.', kind: '' };
    });
  }

  /** What Undo would take back, before the main branch comes in. The main branch itself is where origin is after a fast-forward. */
  const undoText = ({ branch, remote }, into, isForward) => (remote && isForward && branch === `origin/${into}`
    ? `There is no Undo here: “${into}” is then where “${branch}” is.`
    : `Undo takes just this out of “${into}” again, until it has a newer commit or is pushed.`);

  const canGo = (source) => source.fits && !source.why;

  /** The names of files are from the repository: one line each, and nothing that a terminal would act on. */
  const plainName = (name) => name.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, '\ufffd');

  /** What is put at the prompt of the session of a branch. */
  function promptFor({ branch, conflicts, clashes }, into) {
    const other = clashes.length === 1 ? clashes[0] : into;
    const names = conflicts.slice(0, FILES_IN_PROMPT).map((name) => `- ${plainName(name)}`);
    if (conflicts.length > FILES_IN_PROMPT) names.push(`- and ${conflicts.length - FILES_IN_PROMPT} more`);
    return [`Merge the local branch ${other} into this branch (${branch}) and solve the conflicts${names.length ? ' in these files:' : '.'}`, ...names,
      'Keep what both sides were meant to do. Then commit the merge. Do not push.'].join('\n');
  }

  /** For the session of a branch that is behind: the main branch comes into it. source: { branch, remote, conflicts }. */
  function bringPrompt({ branch, remote, conflicts = [] }, into) {
    const names = conflicts.slice(0, FILES_IN_PROMPT).map((name) => `- ${plainName(name)}`);
    if (conflicts.length > FILES_IN_PROMPT) names.push(`- and ${conflicts.length - FILES_IN_PROMPT} more`);
    return [`Merge ${remote ? '' : 'the local branch '}${plainName(branch)} into this branch (${plainName(into)}), then run the tests.`,
      ...(names.length ? ['These files have conflicts. Solve them, and keep what both sides were meant to do:', ...names] : ['If files have conflicts, solve them, and keep what both sides were meant to do.']),
      'Commit your open changes first, and the merge at the end. Do not rebase, and do not push.'].join('\n');
  }

  // --- Ask a session ---

  const isInside = (path, folder) => {
    const [other, key] = [samePathKey(path || ''), samePathKey(folder).replace(/[\\/]+$/, '')];
    return other === key || (other.startsWith(key) && /[\\/]/.test(other[key.length]));
  };

  /**
   * Those of a folder, the one to ask first: one that runs, then the one used last.
   * places: all worktrees. One that lies in this folder is on another branch.
   */
  function sessionsIn(folder, sessions, runs, places = []) {
    const others = places.filter((place) => isInside(place, folder) && !isInside(folder, place));
    const isIn = (path) => isInside(path, folder) && !others.some((place) => isInside(path, place));
    return [...sessions].filter((session) => session.type !== 'terminal' && !session.archived && !session.onlyCopy && isIn(session.projectPath))
      .sort((a, b) => runs(b) - runs(a) || String(b.modified).localeCompare(String(a.modified)));
  }

  /** Puts the text at the prompt of the session of this folder, or of a new one. It is never sent. */
  async function askSession(folder, text, places) {
    let why = '';
    try {
      const runs = (session) => Number(activePtyIds.has(session.sessionId));
      const [session] = sessionsIn(folder, sessionMap.values(), runs, places);
      const isOpen = !!session && openSessions.has(session.sessionId);
      if (session) await openSessionHere(session);
      else {
        const project = { projectPath: folder };
        await launchNewSession(project, { ...await resolveDefaultSessionOptions(project), worktree: false });
      }
      const target = root.PromptTyping.targetOnScreen();
      const isIt = target && sessionsIn(folder, [target.entry.session], runs, places).length;
      if (!isIt) why = 'The session did not open.';
      // One that is open already says at once why not. Another one takes a while until it shows its prompt.
      else ({ why } = await (isOpen ? root.PromptTyping.typeText(target, text, { atEmpty: true }) : root.PromptTyping.typeWhenReady(target, text)));
    } catch (err) {
      console.warn('[merge]', err);
      why = 'Something went wrong.';
    }
    if (why && await copyText(text)) showCopyNote(`Nothing was typed. ${why} The text is in the clipboard instead.`);
  }

  const el = (...args) => makeEl(...args);
  let ids = 0;

  /**
   * A button and what it does. The message goes into the list of next messages, so a session that
   * works gets it when its turn has ended. Without a session in the folder a new one is asked, at its prompt.
   */
  function askPart({ source, into, folder, places, leave }) {
    const text = bringPrompt(source, into);
    const [session] = sessionsIn(folder, sessionMap.values(), (one) => Number(activePtyIds.has(one.sessionId)), places);
    const row = el('div', 'gl-ask');
    const button = el('button', 'wt-btn', session ? `Ask the session to ${source.conflicts.length ? 'solve' : 'do'} it` : 'Ask a new session');
    const hint = el('span', 'gl-note');
    hint.setAttribute('role', 'status');
    hint.id = `gl-hint-${++ids}`;
    button.setAttribute('aria-describedby', hint.id);
    row.append(button, hint);
    if (!session) {
      hint.textContent = 'No session is in its folder. This starts one with a message at its prompt. You send it.';
      button.onclick = () => { leave(); askSession(folder, text, places); };
      return row;
    }
    const name = SessionChains.nameOf(session) || 'New session';
    hint.textContent = `Puts a message into the next messages of “${name}”. It is sent when no turn runs.`;
    let isBusy = false;
    button.onclick = async () => {
      if (isBusy) return;
      isBusy = true;
      const id = session.sessionId;
      const call = (...args) => window.api.nextMessages(...args).catch((err) => ({ error: err.message }));
      const added = await call('add', id, text);
      isBusy = false;
      if (added.error) { hint.textContent = `The message was not added. ${added.error}`; return; }
      const list = await call('list', id);
      hint.textContent = `The message is in the next messages of “${name}”.${list.paused ? ` The list is paused. ${list.why}` : ''}`;
      button.textContent = 'Show the list';
      button.onclick = () => { leave(); root.NextMessages.open(id); };
    };
    return row;
  }

  // --- The dialog ---

  function open({ place, branch = '', branches = branch ? [branch] : [], remove = null, done = () => {}, closed = () => {}, bring = false }) {
    const ask = async (action, ...args) => {
      try { return await window.api.gitLand(action, place, ...args); } catch (err) { return { ok: false, error: err.message }; }
    };
    let chosen = bring ? [] : [...branches];
    let into = bring ? branch : '';
    let seen = null;      // what main has said about this choice
    let request = 0;
    let busy = false;
    let isForward = null;       // until there is a choice
    const messages = new Map(); // branch → what the user has written
    const messageAt = (name) => `merge:${JSON.stringify(place)}:${into}:${name}`; // typed-drafts.js
    const opened = new Set();   // the parts that are folded out

    const box = root.WorktreeDialogs.openDialog(bring ? 'Bring in the main branch' : branches.length > 1 ? `Merge ${branches.length} branches` : branches.length ? `Merge “${branches[0]}”` : 'Merge', 'gl-dialog', () => { request += 1; closed(); });
    const { dialog, actions } = box;
    const title = dialog.querySelector('h3');
    const target = bring ? el('select') : root.WorktreeDialogs.field(dialog, 'Into', el('select', 'ws-select')); // to bring in, there is nothing to choose
    const status = el('div', 'gl-status');
    status.setAttribute('role', 'status');
    const body = el('div', 'gl-body');
    const problem = el('div', 'wt-problem gl-problem');
    problem.setAttribute('role', 'alert');
    const cancel = el('button', 'add-project-cancel-btn', 'Cancel');
    const go = el('button', 'add-project-add-btn', bring ? 'Bring in' : 'Merge');
    actions.append(cancel, go);
    dialog.append(status, body, problem, actions);
    target.disabled = go.disabled = true;
    cancel.onclick = () => { if (busy) { cancel.disabled = true; ask('stop'); } else box.close(); };
    target.onchange = () => { into = target.value; look(); };
    cancel.focus();

    async function look(note = '') {
      const mine = ++request;
      status.textContent = 'Looking whether it fits…';
      go.disabled = true;
      dialog.querySelector('.gl-output')?.remove(); // of a merge before this look
      const answer = await ask('look', bring ? { into, bring } : { into, branches: chosen });
      if (mine !== request || box.closed) return;
      problem.textContent = note;
      if (!answer.ok) {
        status.textContent = '';
        tellIn(problem, [note, answer.error].filter(Boolean).join('\n'));
        body.replaceChildren();
        target.disabled = !seen?.targets.length; // another one can be chosen
        return;
      }
      seen = answer;
      if (answer.sources.length) chosen = answer.sources.map((source) => source.branch);
      into = answer.target?.branch || '';
      paint();
    }

    function fillTargets() {
      if (bring) return;
      const had = document.activeElement === target;
      const names = [...new Set([seen.main, ...seen.targets].filter((name) => seen.targets.includes(name)))];
      const options = names.map((name) => Object.assign(el('option', '', name), { value: name }));
      if (!into) options.unshift(Object.assign(el('option', '', names.length ? 'Choose a branch' : 'There is no other branch'), { value: '', disabled: true }));
      target.replaceChildren(...options);
      target.value = into;
      target.disabled = !names.length;
      if (!had && document.activeElement === cancel && names.length) target.focus();
    }

    /** A part that folds, and stays as it was when the dialog is written anew. */
    function fold(key, label, rows, more) {
      const part = el('details', 'gl-fold');
      part.open = opened.has(key);
      part.ontoggle = () => { if (part.open) opened.add(key); else opened.delete(key); };
      const list = el('ul', 'gl-list');
      list.append(...rows);
      if (more > 0) list.append(el('li', 'gl-more', `and ${more} more`));
      part.append(el('summary', '', label), list);
      return part;
    }

    function commitRow({ short, subject, at }) {
      const row = el('li', 'gl-commit');
      row.append(el('span', 'mono gl-id', short), el('span', 'gl-subject', subject), el('span', 'wt-quiet', formatDate(new Date(at))));
      row.title = subject;
      return row;
    }

    function fileRow({ path, oldPath, added, removed }) {
      const row = el('li', 'gl-file');
      const name = el('span', 'mono gl-path', oldPath ? `${oldPath} → ${path}` : path);
      if (added === null) row.append(name, el('span', 'wt-quiet', 'not text'));
      else {
        const [plus, minus] = [el('span', 'gl-plus', `+${added}`), el('span', 'gl-minus', `−${removed}`)];
        plus.setAttribute('aria-label', `${added} added`);
        minus.setAttribute('aria-label', `${removed} removed`);
        for (const one of [plus, minus]) one.setAttribute('role', 'img');
        row.append(name, plus, minus);
      }
      return row;
    }

    const small = (label, name, onClick) => {
      const button = el('button', 'wt-btn', label);
      button.setAttribute('aria-label', name);
      button.onclick = onClick;
      return button;
    };

    /** Moves a branch by one place, or takes it out. The keyboard stays where it was. */
    function change(name, by) {
      // By its name: until the look has ended the buttons are those of the list before this press.
      const at = chosen.indexOf(name);
      if (at < 0 || chosen.length < 2) return;
      chosen.splice(at, 1);
      if (by) chosen.splice(Math.max(0, at + by), 0, name);
      look().then(() => { (body.querySelector(`[data-key="${by}-${CSS.escape(name)}"]:not(:disabled)`) || target).focus(); });
    }

    function partOf(source, at) {
      const { branch: name } = source;
      const part = el('section', 'gl-branch');
      part.setAttribute('aria-label', name);
      const head = el('div', 'gl-head');
      head.append(el('span', 'gl-name mono', chosen.length > 1 ? `${at + 1}. ${name}` : name));
      if (chosen.length > 1) {
        const [up, down, out] = [small('↑', `Merge ${name} earlier`, () => change(name, -1)), small('↓', `Merge ${name} later`, () => change(name, 1)), small('Leave out', `Leave ${name} out`, () => change(name, 0))];
        [up, down, out].forEach((button, i) => { button.dataset.key = `${[-1, 1, 0][i]}-${name}`; });
        up.disabled = at === 0;
        down.disabled = at === chosen.length - 1;
        head.append(up, down, out);
      }
      const [text, kind] = verdictOf(source, into);
      part.append(head, el('div', `gl-verdict ${kind}`, text));
      if (!source.fits && source.conflicts.length) {
        const list = el('ul', 'gl-list gl-conflicts');
        list.append(...source.conflicts.slice(0, FILES_IN_PROMPT).map((file) => el('li', 'mono', file)));
        if (source.conflicts.length > FILES_IN_PROMPT) list.append(el('li', 'gl-more', `and ${source.conflicts.length - FILES_IN_PROMPT} more`));
        part.append(list);
      }
      for (const note of source.notes) part.append(el('div', 'gl-note', note));
      if (bring) { if (canAsk() && !canGo(source)) part.append(askFor(source)); } else if (!source.fits && !source.why && !source.already) {
        if (source.place) {
          const button = small('Ask a session', `Ask a session to make ${name} fit`, () => { box.close(); askSession(source.place, promptFor(source, into), seen.places); });
          const hint = el('span', 'gl-note', 'Puts a message at the prompt of the session in its folder. You send it.');
          hint.id = `gl-hint-${++ids}`;
          button.setAttribute('aria-describedby', hint.id);
          const row = el('div', 'gl-ask');
          row.append(button, hint);
          part.append(row);
        } else part.append(el('div', 'gl-note', 'It is checked out in no folder, so no session works on it.'));
      }
      if (source.commits.length) part.append(fold(`c-${name}`, count(source.commitCount, 'commit'), source.commits.map(commitRow), source.commitCount - source.commits.length));
      if (source.fileCount) {
        const lines = `${count(source.fileCount, 'file')}, +${source.added} −${source.removed}`;
        part.append(fold(`f-${name}`, lines, source.files.map(fileRow), source.fileCount - source.files.length));
      }
      if (canGo(source)) part.append(messageFor(source));
      return part;
    }

    /** Its session can commit what is open, and wait for its own turn. */
    const canAsk = () => seen.target.isThere && seen.sources.some((source) => !source.already && !source.why);
    const askFor = (source) => askPart({ source, into, folder: seen.target.place, places: seen.places, leave: box.close });

    function messageFor(source) {
      const wrap = el('div', 'gl-message');
      const label = el('label', 'new-project-label', 'Message of the merge commit');
      const text = el('textarea', 'gl-text');
      text.id = label.htmlFor = `gl-message-${++ids}`;
      text.rows = 2;
      text.maxLength = 8000;
      const kept = messages.has(source.branch) ? null : root.TypedDrafts?.take(messageAt(source.branch));
      if (kept) messages.set(source.branch, kept);
      text.value = messages.get(source.branch) ?? source.message;
      text.oninput = () => {
        if (text.value === source.message) { messages.delete(source.branch); root.TypedDrafts?.drop(messageAt(source.branch)); }
        else { messages.set(source.branch, text.value); root.TypedDrafts?.keep(messageAt(source.branch), text.value); }
        refresh();
      };
      wrap.append(label, text);
      if (kept) root.KeptText?.mark(text, { verb: 'use' });
      return wrap;
    }

    const going = () => (seen?.target ? seen.sources.filter(canGo) : []);
    const messageOf = (source) => messages.get(source.branch) ?? source.message;
    const canForward = () => { const those = going(); return those.length === 1 && those[0].canForward; };

    function howParts() {
      if (!canForward()) { isForward = null; return []; }
      isForward ??= bring; // a branch without commits of its own needs no merge commit
      const group = el('fieldset', 'gl-how');
      group.append(el('legend', 'new-project-label', 'How'));
      for (const [value, text] of [[false, 'With a merge commit'], [true, `Fast-forward: “${into}” moves to the last commit of the branch, without a merge commit`]]) {
        const label = el('label', 'wt-start');
        const radio = Object.assign(el('input'), { type: 'radio', name: 'gl-how', checked: !!isForward === value });
        radio.onchange = () => { isForward = value; refresh(); };
        label.append(radio, text);
        group.append(label);
      }
      return [group];
    }

    function addPart() {
      if (bring) return [];
      const free = seen.targets.filter((name) => name !== into && !chosen.includes(name));
      if (!free.length) return [];
      const select = el('select', 'ws-select gl-add');
      select.setAttribute('aria-label', 'Merge one more branch');
      select.append(Object.assign(el('option', '', 'Add a branch…'), { value: '' }), ...free.map((name) => Object.assign(el('option', '', name), { value: name })));
      select.onchange = () => {
        if (!select.value) return;
        chosen.push(select.value);
        look().then(() => body.querySelector('.gl-add')?.focus());
      };
      return [select];
    }

    function whereText() {
      if (!seen.target.place) return `“${into}” is checked out in no folder, so no file on disk changes. The hooks of the repository do not run.`;
      return `${bring ? 'The files change in' : 'The merge runs in'} ${seen.target.place}, with hooks and signing as in a terminal.`;
    }

    function paint() {
      fillTargets();
      if (bring) title.textContent = `Bring “${chosen[0]}” into “${into}”`;
      else if (seen.sources.length) title.textContent = chosen.length > 1 ? `Merge ${chosen.length} branches` : `Merge “${chosen[0]}”`;
      if (!seen.target) { status.textContent = 'Choose the branch to merge into.'; body.replaceChildren(); refresh(); return; }
      const parts = seen.sources.map(partOf);
      const { why } = seen.target;
      const stops = why.length ? [el('div', 'gl-stops', `“${into}” cannot be merged into now. ${why.join(' ')}`)] : [];
      const programs = seen.programs.length && seen.sources.some((source) => source.conflicts.length)
        ? [el('div', 'gl-note', `This repository sets up a merge program of its own (${seen.programs[0].slice(0, 40)}). Switchboard does not run it, and takes its files for conflicts. A terminal runs it.`)] : [];
      // Of one that would fit: what keeps it out is in the folder, and the session there can wait for it or end it.
      if (bring && why.length && canAsk() && seen.sources.every(canGo)) stops.push(askFor(seen.sources[0]));
      if (seen.sources[0].remote) stops.push(el('div', 'gl-note', `“${chosen[0]}” is taken as this computer has it. Nothing is fetched.`));
      body.replaceChildren(...stops, ...parts, ...addPart(), ...programs, ...howParts(), el('div', 'gl-note', whereText()), ...(bring && going().length ? [el('div', 'gl-note gl-undo')] : []));
      refresh();
    }

    /** The button, and what the choice of the way changes. */
    function refresh() {
      const those = going();
      const written = isForward || those.every((source) => messageOf(source).trim());
      for (const part of body.querySelectorAll('.gl-message')) part.hidden = !!isForward;
      const undo = body.querySelector('.gl-undo');
      if (undo) undo.textContent = undoText(those[0], into, isForward);
      go.disabled = busy || !those.length || !!seen.target?.why.length || !written;
      go.textContent = bring ? 'Bring in' : those.length > 1 ? `Merge ${those.length} branches` : 'Merge';
      if (!seen.target) return;
      const left = seen.sources.length - those.length;
      if (seen.target.why.length) status.textContent = 'Nothing can be merged now.';
      else if (!those.length) status.textContent = seen.sources.every((source) => source.already) ? 'There is nothing to merge.' : 'Nothing can be merged.';
      else if (!written) status.textContent = 'Write a message first.';
      else status.textContent = left ? `${count(those.length, 'branch', 'branches')} can be merged, ${left} ${left === 1 ? 'is' : 'are'} left out.` : 'It fits.';
    }

    async function merge() {
      if (busy || go.disabled) return;
      busy = true;
      const those = going();
      const { target: { branch: name, head } } = seen;
      for (const control of dialog.querySelectorAll('select, textarea, input, .gl-body button')) control.disabled = true;
      go.disabled = true;
      problem.textContent = '';
      status.textContent = 'Merging… The hooks of the repository can take a while.';
      cancel.textContent = 'Stop';
      cancel.focus();
      const result = await ask('merge', { into: name, head, bring, sources: those.map((source) => ({ branch: source.branch, head: source.head, forward: !!isForward, message: messageOf(source) })) });
      busy = false;
      cancel.disabled = false;
      cancel.textContent = 'Cancel';
      if (!dialog.contains(document.activeElement)) cancel.focus(); // Stop had the keyboard until it was pressed
      if (result.ok) for (const name of result.done) root.TypedDrafts?.drop(messageAt(name));
      if (result.ok && result.done.length) done();
      if (box.closed) {
        // Closed with Escape meanwhile: somebody has to hear how it ended.
        const failed = !result.ok ? result.error
          : [troubleOf(result, those.map((source) => source.branch)), (result.failed || result.hookFailed)?.output].filter(Boolean).join('\n');
        if (failed) await alertDialog(failed, { title: `Merge into “${name}”` });
        return;
      }
      if (!result.ok) {
        if (result.stale) { await look(result.error); cancel.focus(); return; }
        paint();
        tellIn(problem, result.error);
        return;
      }
      if (result.done.length) paintDone(name, those, result);
      else { await look(troubleOf(result, those.map((source) => source.branch))); paintOutput(result.failed.output); }
    }

    function paintOutput(output) {
      if (!output) return;
      const text = el('pre', 'gl-output', output);
      text.tabIndex = 0;
      text.setAttribute('role', 'group');
      text.setAttribute('aria-label', 'What Git and the hooks printed');
      problem.after(text);
      text.scrollTop = text.scrollHeight;
    }

    function paintDone(name, those, result) {
      const { done: merged, failed, hookFailed, undo } = result;
      title.textContent = `Merged into “${name}”`;
      if (!bring) for (const part of [target.parentElement, target.parentElement.previousElementSibling]) part.remove();
      status.textContent = `${quoted(merged)} ${merged.length === 1 ? 'is' : 'are'} merged into “${name}”. Nothing was pushed.`;
      body.replaceChildren();
      problem.textContent = troubleOf(result, those.map((source) => source.branch));
      paintOutput(failed?.output || hookFailed?.output);
      if (seen.sources.length > 1) {
        const list = el('ul', 'gl-list gl-ends');
        list.setAttribute('aria-label', 'What became of each branch');
        list.append(...outcomesOf(result, seen.sources, those.map((source) => source.branch), name).map(({ branch: one, text, kind }) => {
          const row = el('li');
          row.append(el('span', 'gl-name mono', one), el('span', `gl-verdict ${kind}`, text));
          return row;
        }));
        body.append(list);
      }
      const places = those.filter((source) => source.place && merged.includes(source.branch));
      if (remove) {
        for (const source of places) {
          body.append(small(`Remove the worktree ${pathBasename(source.place)}…`, `Remove the worktree ${pathBasename(source.place)}`, () => { box.close(); remove(source.place); }));
        }
        if (places.length) body.append(el('div', 'gl-note', 'You are asked first, and the branch stays.'));
      }
      cancel.textContent = 'Close';
      go.remove();
      if (undo) {
        const back = el('button', 'add-project-cancel-btn', 'Undo');
        back.setAttribute('aria-label', `Undo the merge into ${name}`);
        back.onclick = async () => {
          cancel.focus(); // a button that is disabled loses the keyboard
          back.disabled = true;
          const undone = await ask('undo', undo);
          if (undone.ok) done();
          if (box.closed) return;
          tellIn(problem, undone.ok ? '' : undone.error);
          back.disabled = false;
          if (!undone.ok) { back.focus(); return; }
          title.textContent = 'Undone';
          status.textContent = `“${name}” is where it was before the merge.`;
          body.replaceChildren();
          back.remove();
          cancel.focus();
        };
        actions.prepend(back);
      }
      cancel.focus();
    }

    go.onclick = () => { dialog.querySelector('.gl-output')?.remove(); merge(); };
    look();
  }

  const api = { open, askSession, askPart, verdictOf, undoText, promptFor, bringPrompt, sessionsIn, troubleOf, outcomesOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GitLand = api;
})(typeof window !== 'undefined' ? window : globalThis);
