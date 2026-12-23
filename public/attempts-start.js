// attempts-start.js: "Several attempts…": one task, two to four sessions, each with a
// model and an effort of its own. Main makes a worktree and a branch for each
// (../session-attempts.js), then the sessions are started with the text.
//
//   AttemptsStart.open(target)   target: the folder it was opened from, as the + takes it, or none
//
// What is typed stays until it has started, as in the field for a new session (typed-drafts.js).
//
// Names, paths and branches are only ever set as text.
//
// Depends on globals: makeEl (utils.js), holdDialogKeys, isTopLayer (dialog-keys.js),
// Attempts (attempts.js), SessionConfig (session-config.js), SavedPrompts (saved-prompts.js),
// CompletePaths (complete-paths.js), FieldFiles (field-files.js),
// switcherProjects, launchInView (switcher-actions.js), resolveDefaultSessionOptions,
// alertDialog (dialogs.js), launchNewSession, sessionMap, activeSessionId (app.js), showStatusNote (status-note.js),
// samePathKey (worktree-groups.js), isMac (terminal-manager.js).
(function () {
  'use strict';

  const NAME_MAX = 60;
  const REFS_MAX = 1000;
  const COUNTS = [2, 3, 4]; // as MIN and MAX of ../session-attempts.js

  /** The first line that says something, cut at a word: the name of the task. */
  function nameFrom(text) {
    const line = String(text).split(/\r?\n/).map((one) => one.replace(/^[\s#>*-]+/, '').replace(/\s+/g, ' ').trim()).find(Boolean) || '';
    const chars = Array.from(line);
    if (chars.length <= NAME_MAX) return line;
    const cut = chars.slice(0, NAME_MAX - 1).join('');
    const space = cut.lastIndexOf(' ');
    return `${(space > NAME_MAX / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { nameFrom };
  if (typeof window === 'undefined') return;

  // One row more or less for each count: a model that was typed is there again.
  const draft = { text: '', count: 2, how: Array.from({ length: COUNTS.at(-1) }, () => ({ model: '', effort: '' })) };
  let opened = 0;
  function write(text) {
    draft.text = text;
    window.TypedDrafts?.keep('attempts', text);
  }

  const el = makeEl;
  const fieldOf = (key) => SessionConfig.fieldsFor('claude').find((field) => field.key === key);
  const folderKey = (folder) => samePathKey(folder).replace(/[\\/]+$/, '');

  /** Every folder one can start in. The one it was opened from comes first, also when no list has it. */
  function foldersFor(target) {
    const list = switcherProjects().map(({ name, target: at }) => ({ name, target: at }));
    const placeOf = (folder) => list.findIndex((one) => folderKey(one.target.projectPath) === folderKey(folder));
    if (!target) {
      // From the menu beside the +: the folder of the session on screen, as "New cloud session…" under it does.
      const here = sessionMap.get(activeSessionId)?.projectPath;
      const own = here ? placeOf(here) : -1;
      return own > 0 ? [list[own], ...list.filter((_one, i) => i !== own)] : list;
    }
    const at = placeOf(target.projectPath);
    const [own] = at < 0 ? [{ name: shortProjectPath(target.projectPath) }] : list.splice(at, 1);
    return [{ name: own.name, target }, ...list];
  }

  function open(target = null) {
    const id = `attempts-new-${++opened}`;
    const overlay = el('div', 'add-project-overlay');
    const dialog = el('div', 'add-project-dialog attempts-dialog');
    let fields = 0;
    const label = (text, control) => {
      control.id = `${id}-${++fields}`;
      const name = el('label', 'new-project-label', text);
      name.htmlFor = control.id;
      return name;
    };

    dialog.append(el('h3', '', 'Several attempts'), el('div', 'add-project-hint', 'Several sessions try the same task, each in a worktree with a branch of its own. You compare them and keep one.'));

    draft.text ||= window.TypedDrafts?.take('attempts') || '';
    const text = Object.assign(el('textarea', 'attempts-text'), { rows: 4, placeholder: 'What are they to do?', value: draft.text });
    dialog.append(label('Task', text), text);
    window.KeptText?.mark(text);

    const folders = foldersFor(target);
    const folder = el('select', 'ws-select');
    folders.forEach(({ name, target: { projectPath } }, i) => folder.append(Object.assign(el('option', '', name), { value: String(i), title: projectPath })));
    const from = el('select', 'ws-select');
    const [left, right] = [el('div', 'attempts-field'), el('div', 'attempts-field')];
    left.append(label('Folder', folder), folder);
    right.append(label('Starts from', from), from);
    const line = el('div', 'attempts-line');
    line.append(left, right);
    const note = el('div', 'attempts-note');
    note.setAttribute('role', 'status');
    dialog.append(line, note);

    const how = el('fieldset', 'attempts-how');
    how.append(el('legend', 'new-project-label', 'How many'));
    const counts = el('div', 'attempts-counts');
    for (const n of COUNTS) {
      const pick = Object.assign(el('input'), { type: 'radio', name: `${id}-count`, value: String(n), checked: n === draft.count });
      pick.onchange = () => { draft.count = n; paintRows(); };
      const word = el('label', 'attempts-count');
      word.append(pick, String(n));
      counts.append(word);
    }
    const rows = el('div', 'attempts-rows');
    how.append(counts, rows);
    const models = Object.assign(el('datalist'), { id: `${id}-models` });
    for (const name of fieldOf('model').suggestions) models.append(Object.assign(el('option'), { value: name }));
    dialog.append(how, models);

    const problem = el('div', 'wt-problem');
    problem.setAttribute('role', 'alert');
    const cancel = el('button', 'add-project-cancel-btn', 'Cancel');
    const go = el('button', 'add-project-add-btn');
    const actions = el('div', 'add-project-actions');
    actions.append(cancel, go);
    dialog.append(problem, actions);
    overlay.append(dialog);
    document.body.append(overlay);
    window.SavedPrompts.addButton(text, { place: () => ({ folder: chosen()?.projectPath || '', name: chosen()?.projectName || '' }) });
    const itsFolder = () => chosen()?.projectPath || '';
    window.CompletePaths.attach(text, { folder: itsFolder });
    const files = window.FieldFiles.attach(text, { folder: itsFolder, problem: (words) => { problem.textContent = words; } });
    const keys = holdDialogKeys(overlay);

    let closed = false;
    let busy = false;
    let request = 0;
    let ready = false; // the folder is a repository, and the branches are there

    const chosen = () => folders[Number(folder.value)]?.target || null;

    function paintGo() {
      go.textContent = busy ? 'Making the worktrees…' : `Start ${draft.count} sessions`;
      go.disabled = busy || !ready;
      KeyTitles.put(go, 'Start the sessions', 'attempts-go');
      cancel.textContent = busy ? 'Close' : 'Cancel';
    }

    function paintRows() {
      rows.replaceChildren(...draft.how.slice(0, draft.count).map((mine, i) => {
        const row = el('div', 'attempts-row');
        const model = Object.assign(el('input'), { type: 'text', autocomplete: 'off', spellcheck: false, value: mine.model, placeholder: 'default model' });
        model.setAttribute('list', models.id);
        model.setAttribute('aria-label', `Model of attempt ${i + 1}`);
        model.oninput = () => { mine.model = model.value; };
        const effort = el('select', 'ws-select');
        effort.setAttribute('aria-label', `Effort of attempt ${i + 1}`);
        for (const { value, label: name } of fieldOf('effort').choices) effort.append(Object.assign(el('option', '', value ? `${name} effort` : 'Default effort'), { value }));
        effort.value = mine.effort;
        effort.onchange = () => { mine.effort = effort.value; };
        row.append(el('span', 'attempts-row-name', `Attempt ${i + 1}`), model, effort);
        return row;
      }));
      paintGo();
    }

    async function readFolder() {
      const mine = ++request;
      ready = false;
      paintGo();
      from.replaceChildren();
      note.textContent = '';
      problem.textContent = '';
      const place = chosen();
      if (!place) { problem.textContent = 'There is no folder yet. Add one with the button above the list of sessions.'; return; }
      note.textContent = 'Reading the branches…';
      const plan = await Attempts.ask('plan', place.projectPath);
      if (closed || mine !== request) return;
      note.textContent = '';
      if (!plan.ok) {
        problem.textContent = /not a git repository/i.test(plan.error) ? 'This folder is not in a Git repository, so there can be no worktrees. Choose another folder.' : plan.error;
        return;
      }
      for (const [heading, begin] of [['Branches', 'refs/heads/'], ['Remote branches', 'refs/remotes/']]) {
        const group = Object.assign(el('optgroup'), { label: heading });
        const refs = plan.refs.filter((ref) => ref.startsWith(begin));
        for (const ref of refs.filter((one, i) => i < REFS_MAX || one === plan.from)) group.append(Object.assign(el('option', '', ref.slice(begin.length)), { value: ref }));
        if (group.children.length) from.append(group);
      }
      from.value = plan.from;
      if (plan.open) note.textContent = `${plan.open} ${plan.open === 1 ? 'file' : 'files'} in this folder ${plan.open === 1 ? 'is' : 'are'} not committed. The attempts start without ${plan.open === 1 ? 'it' : 'them'}.`;
      ready = true;
      paintGo();
    }

    function close(back) {
      if (closed) return;
      closed = true;
      overlay.remove();
      document.removeEventListener('keydown', onKey);
      keys.release(back);
    }

    async function submit() {
      if (busy || !ready) return;
      problem.textContent = '';
      const place = chosen();
      if (files.isBusy()) { problem.textContent = 'A file is still being put into the text. Try again.'; return; }
      const words = text.value;
      if (!words.trim()) { problem.textContent = 'Type what they are to do.'; text.focus(); return; }
      const wrong = window.SavedPrompts.putFirstMessage({}, words);
      if (wrong) { problem.textContent = wrong; text.focus(); return; }
      let attempts;
      try {
        attempts = draft.how.slice(0, draft.count).map(({ model, effort }) => SessionConfig.normalizeOverrides('claude', { model, effort }));
      } catch (err) { problem.textContent = err.message; return; }
      busy = true;
      paintGo();
      // Not when they are made: the dialog can be closed and opened again before that, and would start them twice.
      if (draft.text === words) write('');
      note.textContent = 'In a large repository this takes a while. It goes on when you close this.';
      const made = await Attempts.ask('make', place.projectPath, { name: nameFrom(words), from: from.value, attempts });
      busy = false;
      if (!made.ok) {
        if (!closed) write(text.value);
        else write(draft.text.trim() ? `${words}\n\n${draft.text}` : words);
        if (closed) { await alertDialog(`${made.error}\n\nYour text is still in “Several attempts…”.`, { title: 'The worktrees were not made' }); return; }
        note.textContent = '';
        tellIn(problem, made.error);
        paintGo();
        return;
      }
      close();
      await start(made.task, place, words);
    }

    cancel.onclick = () => close();
    go.onclick = submit;
    folder.onchange = readFolder;
    text.oninput = () => write(text.value);
    function onKey(e) {
      if (e.key !== 'Escape' || e.defaultPrevented || !isTopLayer(overlay)) return;
      e.preventDefault();
      close();
    }
    document.addEventListener('keydown', onKey);
    dialog.addEventListener('keydown', (e) => {
      // Enter alone is a new line in the text, and takes a model from the list: it must not start several sessions.
      if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || e.repeat || e.isComposing) return;
      e.preventDefault();
      submit();
    });
    paintRows();
    text.focus();
    text.setSelectionRange(text.value.length, text.value.length);
    readFolder();
  }

  /** The sessions of a task whose worktrees are there. They start behind what is on screen, as from a schedule. */
  async function start(task, target, words) {
    window.SidebarMotion?.letGo(); // asked for just now
    Attempts.taken([...Attempts.all().filter((one) => one.id !== task.id), task]); // main tells it too, maybe after the first row
    const settings = await resolveDefaultSessionOptions(target);
    let failed = 0;
    for (const attempt of task.attempts) {
      if (!Attempts.isWanted(task.id, attempt.n)) return; // the user has decided while they start
      if (!await startOne(task, attempt, target, settings, words)) failed += 1;
    }
    showStatusNote({
      key: `attempts-${task.id}`, error: failed > 0, ms: failed ? 0 : 10000, action: { label: 'Compare', run: () => window.AttemptsCompare.open(task.id) },
      text: failed ? `${failed} of ${task.attempts.length} attempts at “${task.name}” did not start. The row in the list shows why.` : `${task.attempts.length} attempts at “${task.name}” started. They are at the top of the list.`,
    });
  }

  async function startOne(task, attempt, target, settings, words) {
    const options = { ...settings };
    // It is in a worktree already.
    delete options.worktree;
    delete options.worktreeName;
    if (attempt.model) options.model = attempt.model;
    if (attempt.effort) options.effort = attempt.effort;
    if (words) window.SavedPrompts.putFirstMessage(options, words);
    window.SidebarMotion?.letGo(); // for each: the pointer over the list holds the next row back again
    try {
      return await launchNewSession({ ...target, projectPath: attempt.folder }, options, { focus: false, name: Attempts.sessionName(task.name, attempt.n) });
    } catch (err) {
      console.error('[attempts] a session was not started:', err);
      return null;
    }
  }

  window.AttemptsStart = { open };
})();
