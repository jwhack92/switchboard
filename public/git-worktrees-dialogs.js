// git-worktrees-dialogs.js: the two dialogs of the Worktrees view
// (git-worktrees-view.js): "Clean up…" and "New worktree…".
//
//   WorktreeDialogs.cleanUp({ ask, title, words })   true when something was removed. words: what it says
//                                             when it is about others than the merged ones (attempts.js)
//   WorktreeDialogs.create({ ask })           { path, start } of the new one, or null
//   WorktreeDialogs.openDialog, .field        what a dialog is made of, for git-land.js
//
// ask(action, ...args) is main (git-worktrees-ipc.js). Whatever comes from the
// repository, names and paths, is only ever text.
//
// Depends on globals: makeEl, formatDate (utils.js), holdDialogKeys, isTopLayer
// (dialog-keys.js), branchNameProblem, folderNameOf (branch-name.js),
// pathBasename (app.js), window.api.

(function (root) {
  const el = makeEl;
  const REFS_MAX = 1000;

  /** An empty dialog: { dialog, actions, close, closed }. onClose() once, however it is closed. */
  function openDialog(title, className, onClose) {
    const overlay = el('div', 'add-project-overlay');
    const dialog = el('div', `add-project-dialog wt-dialog ${className}`);
    const actions = el('div', 'add-project-actions');
    dialog.append(el('h3', '', title));
    overlay.append(dialog);
    document.body.append(overlay);
    const keys = holdDialogKeys(overlay);
    const box = {
      dialog, actions, closed: false,
      close() {
        if (box.closed) return;
        box.closed = true;
        overlay.remove();
        document.removeEventListener('keydown', onKey);
        keys.release();
        onClose();
      },
    };
    function onKey(e) {
      if (e.key !== 'Escape' || e.defaultPrevented || !isTopLayer(overlay)) return;
      e.preventDefault();
      box.close();
    }
    document.addEventListener('keydown', onKey);
    return box;
  }

  const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  const more = (n, names) => names.join(', ') + (n > names.length ? ` and ${n - names.length} more` : '');

  /** Commits that only the history of this folder has: git-worktrees.js lostWith(). */
  function lostText({ lost, lostNames }) {
    if (!lost) return '';
    return `${count(lost, 'older commit')} that no branch has ${lost === 1 ? 'goes' : 'go'} with it: ${more(lost, lostNames)}.`;
  }

  /** What one more line says about a worktree that is about to go. */
  function ignoredText({ ignored, ignoredNames }) {
    if (!ignored) return '';
    return `Files that Git ignores go with it: ${more(ignored, ignoredNames)}.`;
  }

  function cleanUp({ ask, title, words = {} }) {
    return new Promise((resolve) => {
      let removed = 0;
      let looking = true;
      const box = openDialog(words.title || 'Clean up worktrees', 'wt-clean app-dialog', () => {
        if (looking) ask('stop');
        resolve(removed > 0);
      });
      const { dialog, actions } = box;
      const text = el('div', 'add-project-hint', words.looking || `Looking for worktrees of ${title} that can go…`);
      text.setAttribute('role', 'status');
      const list = el('div', 'wt-clean-list');
      const cancel = el('button', 'add-project-cancel-btn', words.cancel || 'Cancel');
      const go = el('button', 'add-project-add-btn app-dialog-danger', 'Remove');
      go.disabled = true;
      cancel.onclick = box.close;
      actions.append(cancel, go);
      dialog.append(text, list, actions);
      cancel.focus();

      function paintStaying(staying) {
        if (!staying.length) return;
        list.append(el('div', 'wt-clean-head', words.staying || 'Merged too, but they stay'));
        for (const one of staying) {
          const row = el('div', 'wt-clean-stay');
          row.append(el('b', '', pathBasename(one.path)), el('span', '', one.stays.join(' ')));
          list.append(row);
        }
      }

      function paint({ main, safe, staying }) {
        if (!main && !words.found) { text.textContent = 'This repository has no branch named main or master, so nothing can be told to be merged into it.'; return; }
        text.textContent = words.found ? words.found({ safe }) : safe.length
          ? `These are merged into ${main}, and all their files are committed. The folders of those you choose are deleted, the branches stay.`
          : `No worktree can go: none that is merged into ${main} is free of files or sessions that keep it.`;
        const rows = safe.map((one, i) => {
          const row = el('div', 'wt-clean-row');
          const check = el('input');
          check.type = 'checkbox';
          check.id = `wt-clean-${i}`;
          const label = el('label');
          label.htmlFor = check.id;
          label.append(el('b', '', pathBasename(one.path)), el('span', 'wt-branch mono', one.branch),
            el('span', 'wt-quiet', one.commit ? `last commit ${formatDate(new Date(one.commit.at))}` : ''));
          const note = el('div', 'wt-clean-note', [lostText(one), ignoredText(one)].filter(Boolean).join('\n'));
          note.id = `${check.id}-note`;
          check.setAttribute('aria-describedby', note.id);
          label.title = one.path;
          row.append(check, label, note);
          check.onchange = refresh;
          list.append(row);
          return { one, check, note, row };
        });
        const chosen = () => rows.filter(({ check }) => check.checked && !check.disabled);
        function refresh() {
          const n = chosen().length;
          go.disabled = !n;
          go.textContent = n ? `Remove ${n}` : 'Remove';
          go.setAttribute('aria-label', n ? `Remove ${count(n, 'worktree')}` : 'Remove');
        }
        refresh();
        paintStaying(staying);
        rows[0]?.check.focus();
        go.onclick = async () => {
          const those = chosen();
          go.disabled = true;
          cancel.textContent = 'Stop';
          cancel.focus();
          for (const { check } of rows) check.disabled = true;
          let failed = 0;
          for (const { one, note, row } of those) {
            if (box.closed) break; // the one that is under way goes on to its end
            note.textContent = 'Removing…';
            const result = await ask('remove', one.path, { branch: one.branch, head: one.head, question: one.question });
            row.classList.add(result.ok ? 'done' : 'failed');
            tellIn(note, result.ok ? 'Removed.' : result.error);
            if (result.ok) removed += 1; else failed += 1;
          }
          // Closed meanwhile: the list was read before the last one was gone.
          if (box.closed) { root.GitWorktrees.changed(); return; }
          text.textContent = `${count(removed, 'worktree')} removed.${failed ? ` ${failed} could not be removed.` : ''}`;
          cancel.textContent = 'Close';
        };
      }

      ask('merged').then((found) => {
        looking = false;
        if (box.closed) return;
        if (found.ok) paint(found);
        else tellIn(text, `The worktrees could not be read. ${found.error}`);
      });
    });
  }

  let fieldId = 0;
  /** A label and what it is for, below each other. */
  function field(dialog, label, control, beside = []) {
    control.id = `wt-field-${++fieldId}`;
    const name = el('label', 'new-project-label', label);
    name.htmlFor = control.id;
    const line = el('div', 'folder-input-row');
    line.append(control, ...beside);
    dialog.append(name, line);
    return control;
  }

  let nameLeft = ''; // typed when the dialog was closed without a worktree: it is there the next time

  function create({ ask }) {
    return new Promise((resolve) => {
      let made = null;
      let busy = false;
      const box = openDialog('New worktree', 'wt-new', () => { nameLeft = made ? '' : name.value; resolve(made); });
      const { dialog, actions } = box;
      dialog.append(el('div', 'add-project-hint', 'A folder of its own with a new branch, so that a session there does not touch the files of another.'));

      const text = () => Object.assign(el('input'), { type: 'text', autocomplete: 'off', spellcheck: false });
      const name = field(dialog, 'New branch', text());
      name.placeholder = 'fix/login';
      const from = field(dialog, 'Starts from', el('select', 'ws-select'));
      const browse = el('button', 'add-project-browse-btn', 'Browse');
      browse.setAttribute('aria-label', 'Browse for the folder to put it in');
      const target = field(dialog, 'Folder', text(), [browse]);
      const problem = el('div', 'wt-problem');
      problem.setAttribute('role', 'alert');
      const reading = el('div', 'add-project-hint', 'Reading the branches…');
      reading.setAttribute('role', 'status');
      const start = el('input');
      start.type = 'checkbox';
      start.checked = true;
      const startLabel = el('label', 'wt-start');
      startLabel.append(start, 'Start a session in it');
      const cancel = el('button', 'add-project-cancel-btn', 'Cancel');
      const go = el('button', 'add-project-add-btn', 'Create');
      go.disabled = true;
      actions.append(cancel, go);
      dialog.append(problem, reading, startLabel, actions);
      name.value = nameLeft;
      name.focus();
      name.select();

      let base = '';
      let typed = false; // the folder is the user's own
      const placeFor = (branch) => (base ? base + (base.includes('\\') ? '\\' : '/') + folderNameOf(branch) : '');
      const suggest = () => {
        if (typed) return;
        target.value = target.title = placeFor(name.value.trim());
        target.scrollLeft = target.scrollWidth; // the end is what changes
      };
      name.oninput = () => {
        suggest();
        problem.textContent = name.value ? branchNameProblem(name.value.trim()) : '';
      };
      target.oninput = () => { target.title = target.value; typed = target.value.trim() !== ''; };
      browse.onclick = async () => {
        const folder = await window.api.browseFolder();
        if (!folder || box.closed) return;
        base = folder.replace(/[\\/]+$/, '');
        typed = false;
        suggest();
      };
      cancel.onclick = box.close;

      async function submit() {
        if (busy || go.disabled) return;
        const branch = name.value.trim();
        problem.textContent = branchNameProblem(branch) || (target.value.trim() ? '' : 'Enter the full path of the new folder.');
        if (problem.textContent) { (branchNameProblem(branch) ? name : target).focus(); return; }
        busy = true;
        go.disabled = true;
        go.textContent = 'Creating…';
        const result = await ask('add', { name: branch, from: from.value, target: target.value.trim() });
        busy = false;
        // Sent away meanwhile: the worktree is there, but nobody waits for a session.
        if (box.closed) { root.GitWorktrees.changed(); return; }
        if (result.ok) {
          made = { path: result.path, start: start.checked };
          box.close();
          return;
        }
        tellIn(problem, result.error);
        go.disabled = false;
        go.textContent = 'Create';
      }
      go.onclick = submit;
      dialog.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || e.repeat || e.isComposing || (e.target !== name && e.target !== target)) return;
        e.preventDefault();
        submit();
      });

      ask('plan').then((plan) => {
        if (box.closed) return;
        reading.textContent = '';
        if (!plan.ok) { tellIn(problem, plan.error); return; }
        if (!plan.refs.length) { problem.textContent = 'The repository has no commit yet, so there is nothing to start from.'; return; }
        for (const [heading, begin] of [['Branches', 'refs/heads/'], ['Remote branches', 'refs/remotes/']]) {
          const group = el('optgroup');
          group.label = heading;
          const refs = plan.refs.filter((ref) => ref.startsWith(begin));
          // The one it starts from is there, however long the list is.
          for (const ref of refs.filter((one, i) => i < REFS_MAX || one === plan.from)) {
            group.append(Object.assign(el('option', '', ref.slice(begin.length)), { value: ref }));
          }
          if (group.children.length) from.append(group);
        }
        from.value = plan.from;
        base = plan.base;
        suggest();
        go.disabled = false;
      });
    });
  }

  root.WorktreeDialogs = { cleanUp, create, ignoredText, lostText, openDialog, field };
})(typeof window !== 'undefined' ? window : globalThis);
