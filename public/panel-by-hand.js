// panel-by-hand.js: files and folders by hand in the folder list beside a terminal.
// Make one, rename it in its row, put one in the recycle bin, take a rename back.
//
// Main does it (file-by-hand.js there), as for the Files tab of a project, with the
// same rules: nothing is replaced, and nothing outside the listed folder's root is
// reached, also not through a link. This asks, says what happened, and keeps the
// keyboard in the list. Moving and copying in are in the Files tab only.
//
//   bind({ list, listEl, place, home, openFile })   list: the folder list (file-browser.js);
//        place(): { root, path } of the folder on screen; home(): the session's folder
//   menuRows(entry)    { make, change, end }: rows for the menus of file-panel.js
//   busy()             a name is being typed: the list is not drawn anew under it
//   close()            the list goes: the name that is typed goes with it
//
// Uses, when it runs: FilesByHand.binQuestion (file-by-hand.js), FileNames (file-names.js),
// applyProjectFileAction (projects-view.js), applyBrowserFileAction (file-renames.js),
// openSessions (app.js), alertDialog and confirmDialog (dialogs.js), showStatusNote (status-note.js).
(function () {
  const NOTE_MS = 10000;
  const NOTE = 'panel-by-hand';
  const UNDO_KEPT = 50;
  // How long a name may be wrong when the next letter can make it right.
  const PATIENCE_MS = 800;
  const { platform } = window.api;
  const mac = platform === 'darwin';
  const bin = platform === 'win32' ? 'Recycle Bin' : 'Trash';
  const moveToBin = `Move to ${bin}`;
  const fold = (value) => (platform === 'linux' ? value : value.toLowerCase());
  const forward = (value) => fold(String(value)).replace(/\\/g, '/').replace(/\/+$/, '');
  const quoted = (name) => `“${name}”`;

  let on = null;      // what bind() was given
  let field = null;   // the name that is typed: { close }
  const undo = [];    // { root, rel, to, id }: where it is now, where it was

  const say = (text, action = null) => showStatusNote({ key: NOTE, text, ms: NOTE_MS, action });
  const refuse = async (title, text) => { await alertDialog(text || 'There was no answer. Press F5 to see what is there now.', { title }); };
  async function ask(root, rel, action, value) {
    try { return await window.api.manageProjectEntry(root, rel, action, value); } catch (err) { return { ok: false, error: err.message }; }
  }

  /** Reads the folder again, with `name` chosen, when it is still the one on screen. */
  async function reread({ root, path }, name) {
    const now = on.place();
    if (!now || now.root !== root || now.path !== path) return;
    if (name) on.list.mark(name);
    await on.list.refresh();
  }

  /** The session on screen, or another that is open here, works in this folder or below it. */
  function isInUse(place, entry) {
    const folder = `${forward(place.root)}/${forward(entry.relativePath)}`;
    const used = [on.home(), ...[...openSessions.values()].filter((one) => !one.closed).map((one) => one.session.projectPath)];
    return entry.type === 'directory' && used.some((one) => one && `${forward(one)}/`.startsWith(`${folder}/`));
  }
  const refuseInUse = (entry) => say(`${quoted(entry.name)} stays as it is: a session that is open works in it.`);

  // --- A name, typed in the list ---------------------------------------------

  /**
   * A field in the place of `row`, or before `next`. commit(name) answers null when it is
   * done, or what to say under the field.
   */
  function openField({ row = null, next = null, value = '', isFolder = false, label, commit }) {
    field?.close();
    const others = on.list.names().filter((name) => name !== value).map(fold);
    const el = document.createElement('div');
    el.className = 'fh-field';
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'fh-name';
    input.value = value;
    input.spellcheck = false;
    input.autocomplete = 'off';
    input.setAttribute('aria-label', label);
    input.setAttribute('aria-describedby', 'panel-name-problem');
    const problem = document.createElement('div');
    problem.id = 'panel-name-problem';
    problem.className = 'fh-problem';
    problem.setAttribute('role', 'alert');
    el.append(input, problem);
    on.listEl.insertBefore(el, row || next);
    if (row) row.style.display = 'none';

    let timer = 0;
    let working = false;
    const start = input.value;   // a field has no line breaks
    const typed = () => input.value.trim();
    const wrong = () => window.FileNames.nameProblem(typed(), platform);
    const tell = (text) => {
      clearTimeout(timer);
      if (problem.textContent !== text) problem.textContent = text;
      input.setAttribute('aria-invalid', String(!!text));
      if (text) el.scrollIntoView({ block: 'nearest' });
    };
    const mine = field = {
      close() {
        if (field !== mine) return;
        field = null;
        clearTimeout(timer);
        el.remove();
        if (row) row.style.display = '';
      },
    };
    const leave = async (keyboard) => {
      const place = on.place();
      mine.close();
      if (keyboard) on.list.focus();
      if (place) await reread(place);   // what was held back
    };

    /** left: the user went on to something else, and a name that is wrong is not asked for again. */
    async function done(left) {
      if (working || field !== mine) return;
      if (!typed() || input.value === start) { await leave(!left); return; }
      let why = wrong()?.text;
      if (!why) {
        working = true;
        input.readOnly = true;
        why = await commit(typed(), () => { mine.close(); if (!left) on.list.focus(); });
        working = false;
        input.readOnly = false;
      }
      if (!why || field !== mine) return;
      if (!left) { tell(why); return; }
      await leave(false);
      say(`${row ? 'Not renamed' : 'Nothing was made'}. ${why}`);
    }

    input.addEventListener('input', () => {
      clearTimeout(timer);
      const bad = typed() ? wrong() : null;
      if (bad?.soon) {
        tell('');
        timer = setTimeout(tell, PATIENCE_MS, bad.text);
      } else tell(bad ? bad.text : others.includes(fold(typed())) ? `${quoted(typed())} is already there.` : '');
    });
    el.addEventListener('keydown', (e) => {
      // The keys of the list and of the panel are none here.
      e.stopPropagation();
      if (e.isComposing) return;
      if (e.key === 'Enter') { e.preventDefault(); done(false); }
      if (e.key === 'Escape') { e.preventDefault(); if (!working) leave(true); }
    });
    // Another window in front is no answer, nor a box that opened by itself; a click elsewhere is.
    input.addEventListener('blur', (e) => { if (document.hasFocus() && !e.relatedTarget?.closest?.('.app-dialog')) done(true); });

    input.focus({ preventScroll: true });
    // The ending mostly stays.
    const dot = isFolder ? -1 : value.lastIndexOf('.');
    input.setSelectionRange(0, dot > 0 ? dot : value.length);
    el.scrollIntoView({ block: 'nearest' });
  }

  // --- What is done ----------------------------------------------------------

  /** Every place of this window that shows the item follows; the list is among them. */
  async function follow(change) {
    await applyProjectFileAction(change);
    await applyBrowserFileAction(change);
  }

  function startRename(entry) {
    const place = on.place();
    const row = on.list.rowElement(entry);
    if (!row) return;
    if (isInUse(place, entry)) { refuseInUse(entry); return; }
    openField({
      row, value: entry.name, isFolder: entry.type === 'directory', label: `New name for ${entry.name}`,
      async commit(name, close) {
        const answer = await ask(place.root, entry.relativePath, 'rename', name);
        if (!answer.ok && answer.code !== 'gone') return answer.error;
        close();
        if (!answer.ok) say(answer.error);
        else if (!answer.cancelled) {
          const mine = { root: place.root, rel: answer.newRelativePath, to: answer.relativePath, id: answer.id };
          undo.push(mine);
          undo.splice(0, undo.length - UNDO_KEPT);
          await follow(answer);
          say(`Renamed ${quoted(entry.name)} to ${quoted(name)}.`, { label: 'Undo', run: takeBack, still: () => undo.at(-1) === mine });
        }
        await reread(place, answer.ok ? name : null);
        return null;
      },
    });
  }

  async function takeBack() {
    const last = undo.pop();
    if (!last) { say('There is no rename to take back.'); return; }
    const answer = await ask(last.root, last.rel, 'put-back', { to: last.to, id: last.id });
    const name = last.to.split(/[\\/]/).pop();
    if (answer.ok) {
      await follow(answer);
      say(`${quoted(name)} has its name back.`);
    } else {
      if (answer.code === 'taken') undo.push(last);   // it can be tried again once the name is free
      await refuse('Not taken back', answer.error);
    }
    const now = on.place();
    if (now) await reread(now, answer.ok ? name : null);
  }

  function startNew(kind) {
    const place = on.place();
    if (!place) return;
    on.list.focus();
    openField({
      next: on.list.firstRow(), label: `Name of the new ${kind}`,
      async commit(name, close) {
        const answer = await ask(place.root, place.path, `create-${kind}`, name);
        if (!answer.ok && answer.code !== 'gone') return answer.error;
        close();
        await reread(place, answer.ok ? name : null);
        if (!answer.ok) say(answer.error);
        else if (kind === 'file') on.openFile(place.root, answer.relativePath);
        return null;
      },
    });
  }

  async function toBin(entry) {
    const place = on.place();
    if (isInUse(place, entry)) { refuseInUse(entry); return; }
    const { relativePath: rel, name } = entry;
    const found = await ask(place.root, rel, 'look');
    if (!found.ok) {
      if (found.code === 'gone') say(found.error); else await refuse('Not moved', found.error);
      await reread(place);
      return;
    }
    const { text, title } = window.FilesByHand.binQuestion(name, found);
    if (!await confirmDialog(text, { title, confirm: moveToBin, danger: true })) return;
    const answer = await ask(place.root, rel, 'trash', found.id);
    if (answer.ok) {
      await applyProjectFileAction(answer);
      say(`Moved ${quoted(name)} to the ${bin}.`);
    } else await refuse('Not moved', answer.error);
    await reread(place);   // the row that took its place is chosen
  }

  // --- The list ---------------------------------------------------------------

  /** entry: null for the folder itself. */
  function menuRows(entry) {
    const { ICONS } = window;
    return {
      make: [
        { label: 'New file', icon: ICONS.file(14), onClick: () => startNew('file') },
        { label: 'New folder', icon: ICONS.folder(14), onClick: () => startNew('folder') },
      ],
      change: entry ? [{ label: 'Rename', hint: 'F2', onClick: () => startRename(entry) }] : [],
      end: entry ? [{ label: `${moveToBin}…`, hint: mac ? 'Cmd+Backspace' : 'Delete', danger: true, onClick: () => toBin(entry) }] : [],
    };
  }

  function onKey(e) {
    if (e.target !== on.listEl || e.repeat) return;
    const command = (mac ? e.metaKey : e.ctrlKey) && !e.shiftKey && !e.altKey;
    const plain = !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey;
    const entry = on.list.chosen();
    let act = null;
    if (e.key === 'F2' && plain) act = () => entry && startRename(entry);
    else if ((e.key === 'Delete' && plain) || (mac && command && e.key === 'Backspace')) act = () => entry && toBin(entry);
    else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) act = () => on.list.openMenu();
    else if (command && e.key.toLowerCase() === 'z') act = takeBack;
    if (!act) return;
    e.preventDefault();
    e.stopPropagation();
    act();
  }

  function bind(what) {
    on = what;
    on.listEl.addEventListener('keydown', onKey);
  }

  window.PanelByHand = { bind, menuRows, busy: () => !!field, close: () => field?.close() };
})();
