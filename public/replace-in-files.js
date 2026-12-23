// Replace in the files of a folder: a second field under the one of find-in-files.js.
// While it is open each row of the list is one match, with the new text beside the
// old one. Main writes (replace-in-files.js in the root); this asks first, says what
// became of each file, and has the button that takes it back.
//
// Names, lines and what is put in are text of files or typed: textContent only.
(function (root) {
  const SHOWN_CHARS = 60;   // of an old or a new text in a row; the title has more
  const TITLE_CHARS = 1000;
  const NAMED = 4;          // files by name in one sentence

  // Why a file was left alone (replace-in-files-disk.js).
  const REASONS = {
    changed: 'changed since the search', gone: 'not there any more', large: 'over 2 MB', binary: 'not text', encoding: 'not UTF-8 text',
    outside: 'a link, or outside the folder', protected: 'write-protected', owner: 'belongs to another user',
    several: 'unsaved text in two places', grown: 'would become too large', halved: 'a letter would be cut in two', failed: 'could not be written',
  };

  // What can be taken back, by folder: the field of a project is made anew when the
  // user comes back to it. Main has the texts; here are only its numbers.
  const undos = new Map();
  let lastJob = 0;

  const count = (number, one, many) => `${number.toLocaleString('en-US')} ${number === 1 ? one : many}`;
  const matchesIn = (matches, files) => `${count(matches, 'match', 'matches')} in ${count(files, 'file', 'files')}`;
  const cut = (text, most) => (text.length > most ? `${text.slice(0, most - 1)}…` : text);

  /** What is said when the search for the list has ended. */
  function summary({ error, limits = [], large = 0, odd = 0 }, { matches, files }) {
    if (error) return error;
    return [
      matches ? `${matchesIn(matches, files)}.` : 'Nothing found.',
      limits.includes('time') ? 'Stopped after 20 seconds, there may be more.' : '',
      limits.includes('lines') ? 'Not all of them are listed.' : '',
      limits.includes('files') ? 'The folder has too many files to look at all of them.' : '',
      large ? `${count(large, 'file', 'files')} over 2 MB left out.` : '',
      odd ? `${count(odd, 'file that is', 'files that are')} not UTF-8 text left out.` : '',
    ].filter(Boolean).join(' ');
  }

  /** The question before more than one is replaced. */
  function question({ words, by, matches, files, listed, editors, late }) {
    const more = [
      by ? `“${cut(words, 200)}” becomes “${cut(by, 200)}”.` : `“${cut(words, 200)}” is removed.`,
      listed < matches ? `${count(matches - listed, 'match is', 'matches are')} not in the list, and replaced too.` : '',
      editors ? `${count(editors, 'file has', 'files have')} text that is not saved: there it is changed in the editor.` : '',
      late ? 'The search was stopped after 20 seconds, so only what it found is replaced.' : '',
    ].filter(Boolean);
    return { title: `Replace ${matchesIn(matches, files)}?`, message: more.join('\n') };
  }

  /** What became of it: { text, all }, all with the name of every file that was left alone. */
  function outcome({ files, left = 0, stopped, error }, { back = false } = {}) {
    const done = files.filter(({ state }) => state === 'done');
    const changed = done.reduce((sum, file) => sum + file.count, 0);
    const why = new Map();
    for (const { path, state } of files) if (REASONS[state]) why.set(state, [...(why.get(state) || []), path]);
    const reason = (state) => (back && state === 'changed' ? 'changed since the replace' : REASONS[state]);
    const leftAlone = (most) => [...why].map(([state, paths]) => {
      const names = paths.slice(0, most).join(', ') + (paths.length > most ? ` and ${count(paths.length - most, 'more', 'more')}` : '');
      return `${names} (${reason(state)})`;
    }).join('; ');
    const say = (most) => [
      changed ? `${back ? 'Took back' : 'Replaced'} ${matchesIn(changed, done.length)}.` : `Nothing was ${back ? 'taken back' : 'replaced'}.`,
      error || (stopped ? 'Stopped.' : ''),
      left > 0 ? `${count(left, 'file was', 'files were')} not looked at any more.` : '',
      why.size ? `Left as it is: ${leftAlone(most)}.` : '',
    ].filter(Boolean).join(' ');
    return { text: say(NAMED), all: say(Infinity) };
  }

  /**
   * The field, for one finder. `finder`:
   *   bar, input          where the button goes, and the field for the words
   *   make, button        as there
   *   request()           { root, words, regex, matchCase, whole }
   *   isSettled()         the list is whole, and of the words in the field
   *   rows(), selected(), select(row), draw(entry)   the list; draw() gives a file its new rows
   *   listKey(e)          the keys of the list; true when it was one
   *   busy(on)            a replace runs
   *   search(options)     again; say(text, { title, failed })
   */
  function attach({ api = root.api, finder }) {
    const { make, button, input } = finder;
    const { replacementFor } = root.ReplaceText;
    const mac = api.platform === 'darwin';
    let open = false;
    let working = 0;           // the number of the job that runs, or 0
    let stopId = 0;            // what main knows it by
    let late = false;          // the search ran out of time
    const files = new Map();   // path -> { sum, matches, listed, editor }, also those without a row

    const toggleBtn = button('ff-btn ff-replace', finder.bar, `Replace (${mac ? 'Option+Cmd+F' : 'Ctrl+H'})`);
    toggleBtn.innerHTML = root.ICONS?.replace(14) || '';
    toggleBtn.setAttribute('aria-expanded', 'false');
    const el = make('div', 'ff-with');
    const by = make('input', 'ff-input ff-by', el);
    by.type = 'text';
    by.value = '';
    by.spellcheck = false;
    by.autocomplete = 'off';
    by.maxLength = 1000;
    by.placeholder = 'Replace with';
    by.setAttribute('role', 'combobox');
    by.setAttribute('aria-label', 'Replace with');
    by.setAttribute('aria-autocomplete', 'none');
    by.setAttribute('aria-expanded', 'true');
    by.setAttribute('aria-controls', input.getAttribute?.('aria-controls') ?? input.attributes['aria-controls']);
    const allBtn = button('ff-text-btn ff-all', el, `Replace all, after a question (${mac ? 'Cmd' : 'Ctrl'}+Enter)`, 'Replace all');
    const stopBtn = button('ff-text-btn ff-stop', el, 'Stop (Esc)', 'Stop');
    const undoBtn = button('ff-text-btn ff-undo', el, 'Take the last replace back', 'Undo');

    const folder = () => finder.request().root;
    const undoList = () => undos.get(folder()) || [];

    function drawButtons() {
      allBtn.disabled = !finder.isSettled() || !files.size;
      allBtn.style.display = working ? 'none' : '';
      stopBtn.style.display = working ? '' : 'none';
      undoBtn.style.display = !working && undoList().length ? '' : 'none';
    }

    // ── A row ─────────────────────────────────────────────────────────────

    /** The match in its line, old and new, and the button for it. */
    function drawRow(row, textEl, { line, text, marks: [[from, to]], groups, named }) {
      const old = text.slice(from, to);
      make('span', '', textEl, text.slice(0, from));
      if (old) make('del', '', textEl, cut(old, SHOWN_CHARS));
      const next = make('ins', '', textEl);
      make('span', '', textEl, text.slice(to));
      row.preview = () => {
        const { regex } = finder.request();
        row.put = replacementFor(by.value, regex, groups || [old], named);
        next.textContent = cut(row.put, SHOWN_CHARS);
        row.el.title = cut(`${old}  →  ${row.put}`, TITLE_CHARS);
        row.el.setAttribute('aria-label', `Line ${line}: ${cut(old, 200) || 'here'} becomes ${cut(row.put, 200) || 'nothing'}`);
      };
      row.preview();
      rowButton(row.el, 'Replace', 'Replace this one (Enter in the field below the words)', () => one(row));
    }

    /** For the mouse. With the keyboard it is a key in the field, where the arrows are too. */
    function rowButton(parent, text, label, run) {
      const el = button('ff-row-btn', parent, label, text);
      el.tabIndex = -1;
      el.addEventListener('click', (e) => { e.stopPropagation(); by.focus({ preventScroll: true }); run(); });
    }

    function drawHead(head, entry) {
      if (entry.editor) make('span', 'ff-note', head, 'unsaved');
      rowButton(head, 'Replace in file', 'Replace all in this file, after a question (Shift+Enter in the field below the words)', () => ofFile(entry.path));
    }

    /** A file as the search or a replace has it now. */
    function note(entry) {
      if (entry.matches) files.set(entry.path, { sum: entry.sum, matches: entry.matches, listed: entry.lines.length, editor: !!entry.editor });
      else files.delete(entry.path);
    }

    // ── Replace ───────────────────────────────────────────────────────────

    async function work(act) {
      working = stopId = ++lastJob;
      input.readOnly = by.readOnly = true;
      finder.busy(true);
      const from = folder();
      drawButtons();
      let answer;
      try { answer = await act(working); } catch (err) { answer = { error: err.message, files: [] }; }
      working = 0;
      input.readOnly = by.readOnly = false;
      finder.busy(false);
      // Another folder is searched by now: what is in the list is not from here.
      return { ...answer, here: from === folder(), from };
    }

    async function replace(chosen) {
      const { root: _root, ...search } = finder.request();
      const answer = await work((id) => {
        finder.say('Replacing…');
        return api.replaceInFiles({ id, root: _root, ...search, by: by.value, files: chosen });
      });
      if (answer.undo) undos.set(answer.from, [...(undos.get(answer.from) || []), answer.undo]);
      if (answer.here) {
        for (const file of answer.files) {
          const again = file.again || (['gone', 'outside'].includes(file.state) ? { path: file.path, matches: 0, lines: [] } : null);
          if (again) { note(again); finder.draw(again); }
        }
        const { text, all } = outcome(answer);
        finder.say(text, { title: all, failed: !!answer.error || answer.files.some(({ state }) => REASONS[state]) });
      }
      drawButtons();
      return answer;
    }

    /** Then the next one is chosen, so that Enter goes through them. */
    async function one(row) {
      if (working || !finder.isSettled() || !row?.place) return;
      const { path, place, nth, put } = row;
      const rows = finder.rows();
      const after = rows.slice(rows.indexOf(row) + 1).find((other) => other.path !== path);
      const answer = await replace([{ path, sum: files.get(path).sum, nth }]);
      if (!answer.here) return;
      const same = finder.rows().filter((other) => other.path === path);
      // What was put in can have the words again: it is behind us.
      const next = same.find((other) => other.place.line > place.line || (other.place.line === place.line && other.place.column >= place.column + put.length));
      const other = after && finder.rows().find((one) => one.path === after.path);
      // 'same': "Boat" for "boat" is found again, and Enter has to get past it.
      const behind = answer.files[0]?.state === 'same' ? rows[rows.indexOf(row) + 1] : null;
      finder.select(behind || (['done', 'same'].includes(answer.files[0]?.state) ? next || other || finder.rows()[0] : same[0] || finder.rows()[0]));
    }

    async function several(paths) {
      if (working || !finder.isSettled() || !paths.length) return;
      const asked = finder.request();
      const { words } = asked;
      const chosen = paths.map((path) => ({ path, ...files.get(path) }));
      const sum = (field) => chosen.reduce((total, file) => total + file[field], 0);
      const { title, message } = question({ words, by: by.value, files: chosen.length, matches: sum('matches'), listed: sum('listed'), editors: chosen.filter(({ editor }) => editor).length, late });
      if (!await confirmDialog(message, { title, confirm: 'Replace' })) return;
      // Another session can be on screen by now, with the same files in another folder.
      const now = finder.request();
      if (working || !finder.isSettled() || Object.keys(asked).some((name) => asked[name] !== now[name])) return;
      await replace(chosen.map(({ path, sum: one }) => ({ path, sum: one })));
      if (!finder.selected()) finder.select(finder.rows()[0]);
    }

    const ofFile = (path) => several(files.has(path) ? [path] : []);
    const all = () => several([...files.keys()]);

    async function undo() {
      const id = undoList().at(-1);
      if (working || !id) return;
      const answer = await work(() => {
        finder.say('Taking it back…');
        stopId = `undo ${id}`;
        return api.undoReplaceInFiles(id);
      });
      if (!answer.undo) undos.set(answer.from, (undos.get(answer.from) || []).filter((one) => one !== id));
      drawButtons();
      if (!answer.here) return;
      const { text, all: whole } = outcome(answer, { back: true });
      const told = answer.error && !answer.files.length ? answer.error : text;
      finder.say(told, { title: whole, failed: !!answer.error || answer.files.some(({ state }) => REASONS[state]) });
      finder.search({ fresh: true, told });
    }

    const stop = () => { if (working) api.stopReplaceInFiles(stopId); };

    // ── The field ─────────────────────────────────────────────────────────

    function show(now) {
      if (now === open || working) return;
      open = now;
      el.style.display = open ? '' : 'none';
      toggleBtn.setAttribute('aria-expanded', String(open));
      drawButtons();
      finder.modeChanged();
    }

    /** Where the keyboard goes: to the words when there are none yet. */
    function toField() {
      show(true);
      const to = finder.request().words.trim() ? by : input;
      to.focus();
      to.select?.();
    }

    toggleBtn.addEventListener('click', () => { if (open) { show(false); input.focus(); } else toField(); });
    allBtn.addEventListener('click', () => { by.focus(); all(); });
    stopBtn.addEventListener('click', () => { by.focus(); stop(); });
    undoBtn.addEventListener('click', () => { by.focus(); undo(); });
    by.addEventListener('input', () => { for (const row of finder.rows()) row.preview?.(); });
    by.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      if (e.key === 'Enter' && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        // A held key must not go through the whole list.
        if (e.repeat || working) return;
        const mod = e.ctrlKey || e.metaKey;
        const row = finder.selected();
        if (!finder.isSettled()) finder.searchNow();
        else if (mod) all();
        else if (!row) finder.select(finder.rows()[0]); // to be seen first
        else if (e.shiftKey) ofFile(row.path);
        else one(row);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (e.repeat) return;
        if (working) stop();
        else { show(false); input.focus(); }
      } else finder.listKey(e);
    });
    // The words, while a replace runs: only the end of it.
    input.addEventListener('keydown', (e) => {
      if (working && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (!e.repeat) stop(); }
    });

    el.style.display = 'none';
    drawButtons();
    return {
      el, field: by, note, drawRow, drawHead, drawButtons, toField,
      get open() { return open; },
      get working() { return !!working; },
      onSelect(id) { by.setAttribute('aria-activedescendant', id); },
      empty() { files.clear(); late = false; },
      ended(message) {
        late = !!message.limits?.includes('time');
        return summary(message, { matches: [...files.values()].reduce((sum, file) => sum + file.matches, 0), files: files.size });
      },
    };
  }

  /** Ctrl+H; on a Mac Option+Cmd+F, because Cmd+H hides the app. */
  function isReplaceKey(e, mac) {
    if (mac) return e.metaKey && e.altKey && !e.ctrlKey && !e.shiftKey && e.code === 'KeyF';
    return e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && e.key.toLowerCase() === 'h';
  }

  const api = { attach, isReplaceKey, summary, question, outcome };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ReplaceInFiles = api;
})(typeof window !== 'undefined' ? window : globalThis);
