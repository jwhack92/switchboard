// file-by-hand.js: files and folders by hand in the Files tab of a project. Make
// one, rename it in its row, move it with the mouse or with Cut and Paste, copy
// files in from outside, put one in the recycle bin, and take the last rename or
// move back.
//
// Main does it (file-by-hand.js there) and looks at the disk again before each
// step; this asks, says what happened, and keeps the keyboard at the file.
//
//   bind(project, list, before)  the list of the tab, drawn anew; the two buttons
//                                go in front of `before`
//   markRow(row, project)        for each row that is drawn
//   menuRows(entry)              { change, end }: rows for the menu of a file (file-actions.js)
//   binQuestion(name, found)     { text, title }: what is asked before something goes to the recycle bin
//   busy()                       a name is being typed or a row dragged: nothing
//                                may draw the list anew under it
//
// Uses, when it runs: filesState, renderFileTree, openFileInProjectEditor,
// applyProjectFileAction, findTreeProject, selectedProject, showContextMenu,
// PICONS (projects-view.js), applyBrowserFileAction (file-renames.js),
// remapFileActionPath, remapFileActionRelative (file-actions.js), unsavedTexts (unsaved-reload.js),
// confirmDialog, alertDialog (dialogs.js), showStatusNote (status-note.js).
(function () {
  const NOTE_MS = 10000;
  const NOTE = 'files-by-hand';
  const UNDO_KEPT = 50;
  const DRAG_TYPE = 'application/x-switchboard-file';
  // How long a name may be wrong when the next letter can make it right.
  const PATIENCE_MS = 800;

  const mac = window.api.platform === 'darwin';
  const bin = window.api.platform === 'win32' ? 'Recycle Bin' : 'Trash';
  const moveToBin = `Move to ${bin}`;
  const separator = window.api.platform === 'win32' ? '\\' : '/';
  const fold = (value) => (window.api.platform === 'linux' ? value : value.toLowerCase());

  const nameOf = (rel) => rel.slice(rel.lastIndexOf(separator) + 1);
  const folderOf = (rel) => rel.slice(0, Math.max(0, rel.lastIndexOf(separator)));
  const isAtOrBelow = (rel, folder) => fold(rel) === fold(folder) || fold(rel).startsWith(fold(folder + separator));
  const quoted = (name) => `“${name}”`;
  const inFolder = (rel) => (rel ? quoted(nameOf(rel)) : 'the project folder');
  const count = (n, one) => `${n.toLocaleString()} ${one}${n === 1 ? '' : 's'}`;

  let shown = null;        // { project, list }: the list on screen
  let field = null;        // the name that is being typed: { row, input, close }
  let dragged = null;      // the path of the row that is dragged
  let marked = false;      // a place to drop is shown
  let cut = null;          // { projectId, rel }
  const undo = new Map();  // projectId → [{ rel, to, id }]: where it is now, where it was
  const chosen = new Map(); // projectId → the row that had the keyboard last

  const busy = () => !!field?.row.isConnected || dragged !== null;
  const rowOf = (rel) => [...(shown?.list.querySelectorAll('.ws-file-row') || [])].find((row) => row.dataset.rel === rel) || null;
  const isFolder = (row) => row.classList.contains('is-dir');

  // --- Asking main, and what it answers -------------------------------------

  async function ask(project, rel, action, value) {
    try { return await window.api.manageProjectEntry(project.root, rel, action, value); } catch (err) { return { ok: false, error: err.message }; }
  }

  const say = (text, action = null) => showStatusNote({ key: NOTE, text, ms: NOTE_MS, action });
  async function refuse(title, text) { await alertDialog(text || 'There was no answer. Refresh the files to see what is there now.', { title }); }

  /** Reads the folders again and draws them. */
  async function reread(project) {
    const state = filesState(project);
    state.cache.clear();
    state.cacheGeneration = (state.cacheGeneration || 0) + 1;
    await drawn(project);
  }

  /** The rows are there. The page can be drawn again meanwhile, and then the list is another one. */
  async function drawn(project) {
    for (let list = null; shown?.project.id === project.id && shown.list !== list && shown.list.isConnected;) {
      list = shown.list;
      await renderFileTree(project, list, filesState(project));
    }
  }

  /** The keyboard to the row of `rel`, or the nearest one there is. Not when the user went on to something else. */
  function goTo(project, rel) {
    if (shown?.project.id !== project.id || !shown.list.isConnected) return;
    const at = document.activeElement;
    if (!keyboardIsFree() && !shown.list.parentElement.contains(at)) return; // the list was drawn anew behind a question: its row was gone
    // A copy ends when it ends: a name may be half typed by then, or something in the find field.
    if (at?.matches('input, textarea')) return;
    let row = rowOf(rel);
    for (let up = rel; !row && up;) { up = folderOf(up); row = rowOf(up); }
    row ||= shown.list.querySelector('.ws-file-row');
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: 'nearest' });
  }

  /** After main moved something: every place of this window follows, and the open file keeps its text. */
  async function follow(project, change) {
    await applyProjectFileAction(change);
    await applyBrowserFileAction(change);
    const now = (rel) => remapFileActionRelative(project.root, rel, change);
    chosen.set(project.id, now(chosen.get(project.id)));
    if (cut?.projectId === project.id) cut.rel = now(cut.rel);
    await drawn(project);
    goTo(project, change.newRelativePath);
  }

  function remember(project, change) {
    const list = undo.get(project.id) || [];
    list.push({ rel: change.newRelativePath, to: change.relativePath, id: change.id });
    undo.set(project.id, list.slice(-UNDO_KEPT));
  }

  // --- A name, typed in the list ---------------------------------------------

  /**
   * A field in the place of `row`, or as the first thing in the folder `folder`.
   * commit(name) answers null when it is done, or what to say under the field.
   */
  function openField({ row = null, folder, value = '', label, commit }) {
    field?.close();
    const { project, list } = shown;
    const above = row || rowOf(folder);
    const depth = folder ? folder.split(separator).length : 0;
    const el = document.createElement('div');
    el.className = 'fh-field';
    el.style.paddingLeft = `${10 + depth * 14}px`;
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'fh-name';
    input.value = value;
    input.spellcheck = false;
    input.autocomplete = 'off';
    input.setAttribute('aria-label', label);
    input.setAttribute('aria-describedby', 'fh-problem');
    const problem = document.createElement('div');
    problem.id = 'fh-problem';
    problem.className = 'fh-problem';
    problem.setAttribute('role', 'alert');
    el.append(input, problem);
    if (above) above.after(el); else list.prepend(el);
    if (row) row.hidden = true;

    let timer = 0;
    let working = false;
    let start = '';   // what the field made of the old name: it has no line breaks
    const tell = (text) => {
      clearTimeout(timer);
      if (problem.textContent !== text) problem.textContent = text;
      input.setAttribute('aria-invalid', String(!!text));
      if (text) el.scrollIntoView({ block: 'nearest' });
    };
    // What the list knows of the folder. It may be old, so this is only said: main decides.
    const others = (filesState(project).cache.get(folder)?.entries || []).map((entry) => entry.name).filter((name) => !row || name !== value);
    const typed = () => input.value.trim();
    const wrong = () => window.FileNames.nameProblem(typed(), window.api.platform);
    const isTaken = () => others.some((name) => fold(name) === fold(typed()));

    const mine = field = {
      row: el,
      input,
      close() {
        if (field !== mine) return;
        field = null;
        clearTimeout(timer);
        el.remove();
        if (row) row.hidden = false;
      },
    };
    const leave = async ({ keyboard = true } = {}) => {
      mine.close();
      if (keyboard) goTo(project, row ? row.dataset.rel : folder);
      await renderFileTree(project, list, filesState(project));   // what it held back
      if (keyboard) goTo(project, row ? row.dataset.rel : folder);
    };

    async function done({ left = false } = {}) {
      if (working || field !== mine) return;
      const name = typed();
      if (!name || input.value === start) { await leave({ keyboard: !left }); return; }
      const bad = wrong();
      if (bad) {
        if (!left) { tell(bad.text); return; }
        await leave({ keyboard: false });
        say(`${row ? 'Not renamed' : 'Nothing was made'}. ${bad.text}`);
        return;
      }
      working = true;
      input.readOnly = true;
      const why = await commit(name, () => mine.close());
      working = false;
      input.readOnly = false;
      if (!why || field !== mine) return;
      if (left || !el.isConnected) {
        await leave({ keyboard: false });
        say(`${row ? 'Not renamed' : 'Nothing was made'}. ${why}`);
        return;
      }
      tell(why);
    }

    input.addEventListener('input', () => {
      clearTimeout(timer);
      const bad = typed() ? wrong() : null;
      if (bad?.soon) {
        tell('');
        timer = setTimeout(tell, PATIENCE_MS, bad.text);
      } else tell(bad ? bad.text : isTaken() ? `${quoted(typed())} is already there.` : '');
    });
    el.addEventListener('keydown', (e) => {
      // The keys of the list and of the page are none here.
      e.stopPropagation();
      if (e.isComposing) return;
      if (e.key === 'Enter') { e.preventDefault(); done(); }
      if (e.key === 'Escape') { e.preventDefault(); if (!working) leave(); }
    });
    // Another window in front is no answer, nor a box that opened by itself and gives the keyboard back; a click elsewhere is.
    input.addEventListener('blur', (e) => { if (document.hasFocus() && !e.relatedTarget?.closest('.app-dialog')) done({ left: true }); });

    input.focus({ preventScroll: true });
    // The ending mostly stays.
    const dot = row && !isFolder(row) ? value.lastIndexOf('.') : -1;
    input.setSelectionRange(0, dot > 0 ? dot : value.length);
    start = input.value;
    el.scrollIntoView({ block: 'nearest' });
  }

  function startRename(rel) {
    const { project } = shown;
    const row = rowOf(rel);
    if (!row) return;
    openField({
      row, folder: folderOf(rel), value: nameOf(rel), label: `New name for ${nameOf(rel)}`,
      async commit(name, close) {
        const answer = await ask(project, rel, 'rename', name);
        if (!answer.ok && answer.code !== 'gone') return answer.error;
        close();
        if (!answer.ok) { await reread(project); goTo(project, rel); say(answer.error); return null; }
        if (answer.cancelled) { await renderFileTree(project, shown.list, filesState(project)); goTo(project, rel); return null; }
        remember(project, answer);
        await follow(project, answer);
        sayMoved(project, `Renamed ${quoted(nameOf(rel))} to ${quoted(name)}.`);
        return null;
      },
    });
  }

  /** Where something new goes: the folder that has the keyboard, or the one its file is in. */
  function chosenFolder() {
    const { project } = shown;
    const row = rowOf(chosen.get(project.id)) || rowOf(filesState(project).selected);
    if (!row) return '';
    return isFolder(row) ? row.dataset.rel : folderOf(row.dataset.rel);
  }

  async function startNew(kind, folder) {
    const { project, list } = shown;
    const state = filesState(project);
    // What was found stands over the list.
    list.parentElement.querySelector('.ff.finding .ff-clear')?.click();
    if (folder && !state.expanded.has(folder)) {
      state.expanded.add(folder);
      await renderFileTree(project, list, state);
    }
    if (shown.list !== list || !list.isConnected) return;
    if (folder && !rowOf(folder)) { await reread(project); say(`${quoted(nameOf(folder))} is not there any more.`); return; }
    openField({
      folder, label: `Name of the new ${kind} in ${folder ? nameOf(folder) : 'the project folder'}`,
      async commit(name, close) {
        const answer = await ask(project, folder, `create-${kind}`, name);
        if (!answer.ok && answer.code !== 'gone') return answer.error;
        close();
        await reread(project);
        goTo(project, answer.ok ? answer.relativePath : folder);
        say(answer.ok ? `Made ${quoted(name)} in ${inFolder(folder)}.` : answer.error);
        if (answer.ok && kind === 'file' && selectedProject()?.id === project.id) await openFileInProjectEditor(project, answer.relativePath);
        return null;
      },
    });
  }

  // --- Moving, and taking it back --------------------------------------------

  /** Called right after remember(). takeBack() goes from the last one to the first, so later (undo-list.js) this Undo is offered only while its own is the last. */
  function sayMoved(project, text) {
    const mine = undo.get(project.id)?.at(-1);
    say(text, { label: 'Undo', run: () => takeBack(project), still: () => undo.get(project.id)?.at(-1) === mine });
  }

  const canMove = (rel, folder) => folderOf(rel) !== folder && !isAtOrBelow(folder, rel);

  async function move(project, rel, folder, keepBoth = false) {
    const answer = await ask(project, rel, 'move', { folder, keepBoth });
    if (answer.ok) {
      if (answer.cancelled) return;
      if (cut?.rel === rel) cut = null;
      remember(project, answer);
      await follow(project, answer);
      sayMoved(project, `Moved ${quoted(nameOf(answer.newRelativePath))} to ${inFolder(folder)}.`);
      return;
    }
    if (answer.code === 'taken') {
      const question = `One of this name is already in ${inFolder(folder)}.`;
      const again = await confirmDialog(question, { title: `Move ${quoted(nameOf(rel))} with a number behind its name?`, confirm: 'Move with a number' });
      if (again) await move(project, rel, folder, true);
      return;
    }
    await reread(project);
    await refuse('Not moved', answer.error);
  }

  async function takeBack(project) {
    const list = undo.get(project.id) || [];
    const last = list.pop();
    if (!last) { say('There is no rename or move to take back.'); return; }
    const answer = await ask(project, last.rel, 'put-back', { to: last.to, id: last.id });
    if (answer.ok) {
      await follow(project, answer);
      say(folderOf(last.rel) === folderOf(last.to) ? `${quoted(nameOf(last.to))} has its name back.` : `${quoted(nameOf(last.to))} is back in ${inFolder(folderOf(last.to))}.`);
      return;
    }
    // It can be tried again once the place is free.
    if (answer.code === 'taken') list.push(last);
    await reread(project);
    await refuse('Not taken back', answer.error);
  }

  function cutRow(rel) {
    cut = { projectId: shown.project.id, rel };
    drawCut();
    say(`${quoted(nameOf(rel))} moves when you paste it: choose a folder and press ${mac ? 'Cmd' : 'Ctrl'}+V.`);
  }
  function dropCut() {
    cut = null;
    drawCut();
    clearStatusNote(NOTE);
  }
  const isCut = (project, rel) => cut?.projectId === project.id && cut.rel === rel;
  function drawCut() {
    for (const row of shown.list.querySelectorAll('.ws-file-row')) row.classList.toggle('fh-cut', isCut(shown.project, row.dataset.rel));
  }

  // --- The recycle bin --------------------------------------------------------

  /** What is asked before something goes there. `found`: what main says of it. The file panel asks it too. */
  function binQuestion(name, found) {
    const lines = [];
    if (found.isFolder) {
      lines.push(found.more ? `More than ${count(found.files, 'file')} are in it.`
        : found.files || found.folders ? `It has ${count(found.files, 'file')}${found.folders ? ` and ${count(found.folders, 'folder')}` : ''} in it.`
          : 'The folder is empty.');
    }
    const unsaved = [...new Set(window.unsavedTexts().map((one) => one.filePath)
      .filter((filePath) => remapFileActionPath(filePath, found) === null))].map((filePath) => filePath.split(/[\\/]/).pop());
    if (unsaved.length) {
      lines.push(`Text in ${unsaved.slice(0, 5).map(quoted).join(', ')}${unsaved.length > 5 ? ` and ${unsaved.length - 5} more` : ''} is not saved, and is lost.`);
    }
    return { text: lines.join('\n'), title: `Move ${quoted(name)} to the ${bin}?` };
  }

  async function toBin(project, rel) {
    const name = nameOf(rel);
    const found = await ask(project, rel, 'look');
    if (!found.ok) {
      await reread(project);
      goTo(project, rel);
      if (found.code === 'gone') say(found.error); else await refuse('Not moved', found.error);
      return;
    }
    const { text, title } = binQuestion(name, found);
    if (!await confirmDialog(text, { title, confirm: moveToBin, danger: true })) return;

    const rows = [...shown.list.querySelectorAll('.ws-file-row')];
    const at = rows.findIndex((row) => row.dataset.rel === rel);
    const next = rows.slice(at + 1).find((row) => !isAtOrBelow(row.dataset.rel, rel)) || rows[at - 1];
    const answer = await ask(project, rel, 'trash', found.id);
    if (!answer.ok) {
      await reread(project);
      await refuse('Not moved', answer.error);
      return;
    }
    await applyProjectFileAction(answer);
    goTo(project, next?.dataset.rel || '');
    say(`Moved ${quoted(name)} to the ${bin}.`);
  }

  // --- Files from outside -----------------------------------------------------

  const pathsIn = (data) => [...(data?.files || [])].map((file) => {
    try { return window.api.getPathForFile(file); } catch { return ''; }
  }).filter(Boolean);

  async function copyIn(project, folder, sources, keepBoth = false) {
    say(`Copying ${count(sources.length, 'item')} to ${inFolder(folder)}…`);
    const answer = await ask(project, folder, 'copy-in', { sources, keepBoth });
    if (answer.ok && answer.copied.length) filesState(project).expanded.add(folder);
    await reread(project);
    if (!answer.ok) {
      clearStatusNote(NOTE);
      await refuse('Not copied', answer.error);
      return;
    }
    const { copied, taken, errors, leftOut } = answer;
    if (copied.length) goTo(project, copied[0]);
    if (!copied.length) clearStatusNote(NOTE);   // the boxes below say why
    else say(`Copied ${copied.length === 1 ? quoted(nameOf(copied[0])) : count(copied.length, 'item')} to ${inFolder(folder)}.${leftOut ? ` ${count(leftOut, 'link')} left out.` : ''}`);
    if (errors.length) await refuse('Not copied', errors.slice(0, 10).join('\n') + (errors.length > 10 ? `\nand ${errors.length - 10} more` : ''));
    if (!taken.length) return;
    const names = taken.map((source) => quoted(source.split(separator).pop()));
    const question = `Already in ${inFolder(folder)}: ${names.slice(0, 5).join(', ')}${names.length > 5 ? ` and ${names.length - 5} more` : ''}.`;
    const again = await confirmDialog(question, { title: `Copy ${taken.length === 1 ? names[0] : count(taken.length, 'item')} with a number behind the name?`, confirm: 'Copy with a number', cancel: 'Leave out' });
    if (again) await copyIn(project, folder, taken, true);
  }

  // --- The list ---------------------------------------------------------------

  function menuRows(entry) {
    const { project } = shown;
    const rel = entry.relativePath;
    const folder = entry.type === 'directory' ? rel : folderOf(rel);
    const ctrl = mac ? 'Cmd' : 'Ctrl';
    return {
      change: [
        { label: 'Rename', icon: PICONS.pencil(14), hint: 'F2', onClick: () => startRename(rel) },
        { label: 'Cut', hint: `${ctrl}+X`, onClick: () => cutRow(rel) },
        ...pasteRows(folder),
        ...newRows(folder),
      ],
      end: [{ label: `Move to ${bin}…`, icon: PICONS.trash(14), hint: mac ? 'Cmd+Backspace' : 'Delete', danger: true, onClick: () => toBin(project, rel) }],
    };
  }
  const newRows = (folder) => [
    { label: 'New file', icon: PICONS.file(14), onClick: () => startNew('file', folder) },
    { label: 'New folder', icon: PICONS.folder(14), onClick: () => startNew('folder', folder) },
  ];
  function pasteRows(folder) {
    const { project } = shown;
    if (cut?.projectId !== project.id || !canMove(cut.rel, folder)) return [];
    const { rel } = cut;
    return [{ label: `Move ${quoted(nameOf(rel))} here`, hint: `${mac ? 'Cmd' : 'Ctrl'}+V`, onClick: () => move(project, rel, folder) }];
  }

  function markRow(row, project) {
    row.draggable = true;
    row.classList.toggle('fh-cut', isCut(project, row.dataset.rel));
  }

  /** The folder under the pointer: a folder's row, the folder a file is in, or the project's own. */
  function folderAt(target) {
    const row = target.closest?.('.ws-file-row');
    if (!row) return '';
    return isFolder(row) ? row.dataset.rel : folderOf(row.dataset.rel);
  }
  function markDrop(folder) {
    if (folder === null && !marked) return;
    marked = folder !== null;
    const { list } = shown;
    for (const el of list.querySelectorAll('.fh-drop')) el.classList.remove('fh-drop');
    list.classList.remove('fh-drop');
    if (folder !== null) (folder ? rowOf(folder) : list)?.classList.add('fh-drop');
  }
  function stopDrag() {
    if (dragged === null) return;
    dragged = null;
    markDrop(null);
    const { project, list } = shown;
    renderFileTree(project, list, filesState(project));   // what it held back
  }

  /** Where the letters are not Latin, the key counts by its place. */
  function isLetterKey(e, letter) {
    const typed = e.key.toLowerCase();
    return typed === letter || (typed.length === 1 && typed > '\x7f' && e.code === `Key${letter.toUpperCase()}`);
  }

  function onKey(e) {
    const row = e.target.closest('.ws-file-row');
    if (!row || e.repeat) return;
    const { project } = shown;
    const { rel } = row.dataset;
    const command = (mac ? e.metaKey : e.ctrlKey) && !e.shiftKey && !e.altKey;
    const plain = !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey;
    let act = null;
    if (e.key === 'F2' && plain) act = () => startRename(rel);
    else if ((e.key === 'Delete' && plain) || (mac && command && e.key === 'Backspace')) act = () => toBin(project, rel);
    else if (e.key === 'Escape' && plain && cut) act = dropCut;
    else if (command && isLetterKey(e, 'z')) act = () => takeBack(project);
    else if (command && isLetterKey(e, 'x')) act = () => cutRow(rel);
    // Without a cut row it is a paste: of files copied outside.
    else if (command && isLetterKey(e, 'v') && cut?.projectId === project.id) {
      const folder = isFolder(row) ? rel : folderOf(rel);
      act = () => (canMove(cut.rel, folder) ? move(project, cut.rel, folder) : say(`${quoted(nameOf(cut.rel))} cannot go there: choose another folder.`));
    }
    if (!act) return;
    e.preventDefault();
    e.stopPropagation();
    act();
  }

  function bindDrops(list) {
    list.addEventListener('dragstart', (e) => {
      const row = e.target.closest?.('.ws-file-row');
      if (!row || field) { e.preventDefault(); return; }
      dragged = row.dataset.rel;
      e.dataTransfer.effectAllowed = 'move';
      // A type of its own: as text the path could be dropped into an editor.
      e.dataTransfer.setData(DRAG_TYPE, dragged);
    });
    list.addEventListener('dragover', (e) => {
      const folder = folderAt(e.target);
      const files = dragged === null && e.dataTransfer.types.includes('Files');
      const fits = files || (dragged !== null && canMove(dragged, folder));
      markDrop(fits ? folder : null);
      if (!fits) return;   // the pointer says that it cannot go there
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = files ? 'copy' : 'move';
    });
    list.addEventListener('dragleave', (e) => { if (!list.contains(e.relatedTarget)) markDrop(null); });
    list.addEventListener('drop', (e) => {
      const { project } = shown;
      const folder = folderAt(e.target);
      const rel = dragged;
      const sources = rel === null ? pathsIn(e.dataTransfer) : [];
      markDrop(null);
      if (rel === null && !e.dataTransfer.types.includes('Files')) return;
      e.preventDefault();
      e.stopPropagation();
      // A picture out of a browser or a mail: the pointer said that it can go here.
      if (rel === null && !sources.length) { say('Nothing was copied: this is no file on this computer. Save it first.'); return; }
      stopDrag();
      if (rel === null) copyIn(project, folder, sources);
      else if (canMove(rel, folder)) move(project, rel, folder);
    });
    list.addEventListener('dragend', stopDrag);
  }

  function bind(project, list, before) {
    shown = { project, list };
    for (const [kind, icon] of [['file', PICONS.file], ['folder', PICONS.folder]]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'ws-ghost ws-files-action fh-new';
      button.id = `ws-files-new-${kind}`;
      button.title = `New ${kind} in the chosen folder`;
      button.setAttribute('aria-label', `New ${kind}`);
      button.innerHTML = `${icon(14)}<span class="fh-plus" aria-hidden="true">+</span>`;
      button.addEventListener('click', () => startNew(kind, chosenFolder()));
      before.parentElement.insertBefore(button, before);
    }
    list.addEventListener('focusin', (e) => {
      const row = e.target.closest('.ws-file-row');
      if (row) chosen.set(project.id, row.dataset.rel);
    });
    list.addEventListener('keydown', onKey);
    list.addEventListener('contextmenu', (e) => {
      // A row has its own; the field has the one of a text.
      if (e.target.closest('.ws-file-row, .fh-field')) return;
      e.preventDefault();
      showContextMenu([...newRows(''), ...pasteRows('')], { x: e.clientX, y: e.clientY });
    });
    bindDrops(list);
  }

  // The page gets a paste where the keyboard is, or at its body when that takes no text.
  document.addEventListener('paste', (e) => {
    const row = document.activeElement?.closest?.('.ws-file-row');
    if (!row || !shown?.list.contains(row)) return;
    const sources = pathsIn(e.clipboardData);
    if (!sources.length) return;
    e.preventDefault();
    copyIn(shown.project, isFolder(row) ? row.dataset.rel : folderOf(row.dataset.rel), sources);
  });
  // A row that left the page while it was dragged gets no dragend. The page hears
  // nothing of the pointer during a drag, so this is after it.
  // A drag from outside that is given up says nothing either.
  document.addEventListener('pointermove', () => { stopDrag(); markDrop(null); });

  window.FilesByHand = { bind, markRow, menuRows, busy, binQuestion };
})();
