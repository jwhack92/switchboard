// tidy-sessions.js: the page "Tidy up sessions": all sessions that do not run, to
// archive them, take them out of the archive or delete them, many at a time.
//
//   TidySessions.open()   from the View menu and the quick switcher
//
// One more view of the panel over the window (git-graph-panel.js). What is shown and
// chosen is in tidy-sessions-model.js; the files are read by main (tidy-sessions.js in
// the root), a few sessions for each question, and none while the window is hidden.
// Rows are only built for what can be seen, and names are only ever set as text.
//
// Deleting asks session-delete.js in main for each session, with the time its files had
// when they were read: one that was used since then stays. Closing the page stops a run.
//
// Reads these when it is called:
//   git-graph-panel.js: openPanelOver, historyPanel; quick-switcher.js: closeCoveringViews
//   open-menus.js: closeOpenMenus; dialogs.js: confirmDialog; status-note.js: showStatusNote
//   utils.js: makeEl, shortProjectPath, cleanDisplayName, formatDate; file-browser.js: FileBrowser
//   session-delete.js: recycleBin; sidebar-layout.js: dismissAlarm
//   app.js: openSessions, dropUnopened; terminal-manager.js: isMac

(function () {
  'use strict';

  const ROW = 32;          // pixels, as in tidy-sessions.css
  const SPARE = 6;         // rows built above and below what can be seen
  const READ_AT_ONCE = 24; // sessions for one question to main
  const ARCHIVE_AT_ONCE = 50;
  const ASK_AT_ONCE = 200;
  const NAMES_SHOWN = 100; // of those that were not done, for each reason
  const DAY = 86400000;
  const NOTE_MS = 12000;

  const { createModel, MARKS, deleteQuestion, resultText, reasons, sessions: inWords } = window.TidySessionsModel;
  const el = makeEl; // utils.js

  let panel = null; // of git-graph-panel.js

  const isOpen = () => !!panel && historyPanel === panel;
  const sizeText = (bytes) => FileBrowser.formatBytes(bytes);

  const dates = new Intl.DateTimeFormat([], { dateStyle: 'medium' });
  const times = new Intl.DateTimeFormat([], { dateStyle: 'medium', timeStyle: 'short' });
  // The year counts here, and the lists of the app leave it out.
  const usedText = (ms, now) => (!ms ? '–' : now - ms < 7 * DAY ? formatDate(new Date(ms)) : dates.format(ms));

  function button(label, onClick, className = 'gg-btn') {
    const node = el('button', className, label);
    node.addEventListener('click', onClick);
    return node;
  }

  /** Archives or takes out, in groups. Answers { done, left, stopped }. */
  async function archive(ids, archived, { isStopped = () => false, progress = () => {} } = {}) {
    const done = [];
    const left = [];
    let at = 0;
    while (at < ids.length && !isStopped()) {
      const some = ids.slice(at, at + ARCHIVE_AT_ONCE);
      at += some.length;
      let answer;
      try { answer = await window.api.archiveSessions(some, archived); } catch (err) { answer = { error: err.message }; }
      if (answer.error) left.push(...some.map((id) => ({ id, why: answer.error })));
      else { done.push(...answer.done); left.push(...answer.left); }
      progress(at);
    }
    // Else its error would come back at once under "Not listed here".
    if (archived) for (const id of done) dismissAlarm(id);
    return { done, left, stopped: ids.length - at };
  }

  /** How they are now, in groups. Throws when main cannot say. */
  async function sessionsNow(ids) {
    const found = [];
    for (let at = 0; at < ids.length; at += ASK_AT_ONCE) {
      const answer = await window.api.sessionsNow(ids.slice(at, at + ASK_AT_ONCE));
      if (answer.error) throw new Error(answer.error);
      found.push(...answer.sessions);
    }
    return found;
  }

  /** Undo while the page is closed: the status bar has the button and the answer. */
  async function takeBack({ ids, archived }) {
    const { done, left } = await archive(ids, archived);
    noteResult(resultText(archived ? 'archive' : 'unarchive', { done: done.length, left: left.length }), null);
  }
  function noteResult(text, undo) {
    showStatusNote({ key: 'archived', text, ms: NOTE_MS, action: undo && { label: 'Undo', run: () => takeBack(undo), still: () => undo.ids.some((id) => !sessionMap.has(id) || !!sessionMap.get(id).archived !== !!undo.archived) } });
  }

  function createView() {
    const model = createModel();
    let undo = null;      // what Undo takes back: { ids, archived }
    let gone = false;
    let running = null;   // { stopped } while a run goes on
    let failed = '';      // why the files are not read
    let now = Date.now();
    let cursor = 0;       // the row the keyboard is at
    let anchor = 0;       // where Shift starts from
    let queue = [];       // ids still to be read
    let reading = false;

    // --- The parts of the page ---

    const root = el('div', 'ts-view');
    const filters = el('div', 'ts-filters');
    filters.setAttribute('role', 'group');
    filters.setAttribute('aria-label', 'Show only');

    const words = el('input', 'gg-find');
    words.type = 'search';
    words.placeholder = 'Words of the name';
    words.setAttribute('aria-label', 'Words of the name');
    words.spellcheck = false;
    words.addEventListener('input', () => filterBy({ words: words.value }));

    function choices(name, options, change) {
      const select = el('select', 'gg-ref');
      select.setAttribute('aria-label', name);
      for (const [value, label] of options) {
        const option = el('option', '', label);
        option.value = value;
        select.append(option);
      }
      select.addEventListener('change', () => filterBy(change(select.value)));
      return select;
    }
    function tick(label, name) {
      const box = el('label', 'gg-check');
      const input = el('input');
      input.type = 'checkbox';
      input.addEventListener('change', () => filterBy({ [name]: input.checked }));
      box.append(input, label);
      return box;
    }
    filters.append(words,
      choices('In the archive or not', [['all', 'Archived or not'], ['listed', 'Not archived'], ['archived', 'Archived']], (state) => ({ state })),
      choices('Last used', [[0, 'Used at any time'], [1, 'Not used for 1 month'], [3, 'Not used for 3 months'], [6, 'Not used for 6 months'], [12, 'Not used for 12 months']], (months) => ({ months: Number(months) })),
      tick('Fewer than 3 messages', 'few'), tick('Folder gone', 'gone'), tick('Started by a program', 'byProgram'));
    filters.lastChild.title = 'By claude -p, the Agent SDK or a scheduled task';

    const head = el('div', 'ts-row ts-head');
    head.setAttribute('role', 'group');
    head.setAttribute('aria-label', 'Sort by');
    head.append(el('span'));
    const columns = new Map([['name', 'Name'], ['folder', 'Folder'], ['used', 'Last used'], ['messages', 'Messages'], ['size', 'Size']].map(([by, label]) => {
      const node = button(label, () => { model.sortBy(by); backToTop(); }, `ts-sort ts-${by}`);
      head.append(node);
      return [by, { node, label }];
    }));
    columns.get('size').node.title = 'With its agents and what Claude Code keeps to undo its changes';

    const list = el('div', 'ts-list');
    list.tabIndex = 0;
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-multiselectable', 'true');
    list.setAttribute('aria-label', 'Sessions');
    const space = el('div', 'ts-space'); // as high as all rows together
    space.setAttribute('role', 'presentation');
    const empty = el('div', 'ts-empty');
    list.append(space, empty);

    const readNote = el('div', 'ts-reading');
    const result = el('div', 'ts-result');
    const resultLine = el('span', 'ts-result-text');
    resultLine.setAttribute('role', 'status');
    const details = el('div', 'ts-left');
    details.id = 'ts-left';
    details.tabIndex = 0;
    details.setAttribute('role', 'region');
    details.setAttribute('aria-label', 'Not done');
    details.hidden = true;
    result.append(resultLine);

    const progress = el('div', 'ts-progress');
    const bar = el('progress');
    const progressText = el('span');
    const stopBtn = button('Stop', () => { running.stopped = true; stopBtn.disabled = true; stopBtn.textContent = 'Stopping…'; });
    progress.append(bar, progressText, stopBtn);
    progress.hidden = true;

    const foot = el('div', 'ts-foot');
    const chosenText = el('span', 'ts-chosen');
    chosenText.setAttribute('role', 'status');
    const allBtn = button('Choose all', chooseAll);
    KeyTitles.put(allBtn, 'Choose all that are shown, but none with a mark', 'tidy-all');
    const noneBtn = button('Choose none', () => { model.chooseNone(); say(''); draw(); list.focus(); });
    const archiveBtn = button('Archive', () => runArchive(true));
    const unarchiveBtn = button('Unarchive', () => runArchive(false));
    const deleteBtn = button('Delete for good…', runDelete, 'gg-btn ts-danger');
    foot.append(chosenText, allBtn, noneBtn, archiveBtn, unarchiveBtn, deleteBtn);

    root.append(filters, head, list, readNote, progress, result, details, foot);

    // --- What is shown ---

    let note = ''; // beside what is chosen: how many were left out
    const say = (text) => { note = text; };

    function row(one, i) {
      const chosen = model.isChosen(one.id);
      const node = el('div', `ts-row ts-item${chosen ? ' is-chosen' : ''}${i === cursor ? ' is-cursor' : ''}`);
      node.id = `ts-row-${i}`;
      node.style.top = `${i * ROW}px`;
      node.setAttribute('role', 'option');
      node.setAttribute('aria-selected', String(chosen));
      node.setAttribute('aria-posinset', i + 1);
      node.setAttribute('aria-setsize', model.shown.length);

      const name = el('span', 'ts-name');
      name.append(el('span', 'ts-title', one.name));
      const chips = [...one.marks.map((mark) => [MARKS[mark][0], 'ts-mark']),
        ...(one.archived ? [['archived', 'ts-state']] : []), ...(one.byProgram ? [['by a program', 'ts-state']] : [])];
      for (const [text, className] of chips.slice(0, chips.length > 3 ? 2 : 3)) name.append(el('span', `ts-chip ${className}`, text));
      if (chips.length > 3) name.append(el('span', 'ts-chip', `+${chips.length - 2}`));
      const folder = el('span', `ts-folder${one.gone ? ' is-gone' : ''}`, one.where || '–');
      const size = one.bytes === undefined ? '…' : one.bytes === null ? '–' : sizeText(one.bytes);
      const used = usedText(one.used, now);
      node.append(el('span', 'ts-tick'), name, folder, el('span', 'ts-used', used), el('span', 'ts-messages', one.messages.toLocaleString()), el('span', 'ts-size', size));

      const said = [...one.marks.map((mark) => MARKS[mark][1]), ...(one.archived ? ['Archived'] : []),
        ...(one.byProgram ? ['Started by a program'] : []), ...(one.gone ? ['Its folder is gone'] : [])];
      node.title = [one.name, one.folder, ...said].filter(Boolean).join('\n');
      node.setAttribute('aria-label', [one.name, one.where, `last used ${used}`, one.messages === 1 ? '1 message' : `${one.messages} messages`,
        one.bytes === undefined ? 'size not read yet' : size, ...said].filter(Boolean).join(', '));
      return node;
    }

    let built = new Map(); // all a row shows -> the row
    function drawRows() {
      const { shown } = model;
      space.style.height = `${shown.length * ROW}px`;
      const first = Math.max(0, Math.floor(list.scrollTop / ROW) - SPARE);
      const last = Math.min(shown.length, Math.ceil((list.scrollTop + list.clientHeight) / ROW) + SPARE);
      // Most of them are as they were: a size has come for another one.
      const before = built;
      built = new Map();
      for (let i = first; i < last; i++) {
        const one = shown[i];
        const key = JSON.stringify([i, i === cursor, model.isChosen(one.id), one, shown.length]);
        built.set(key, before.get(key) || row(one, i));
      }
      const rows = [...built.values()];
      if (rows.length !== space.children.length || rows.some((node, i) => node !== space.children[i])) space.replaceChildren(...rows);
      if (cursor >= first && cursor < last) list.setAttribute('aria-activedescendant', `ts-row-${cursor}`);
      else list.removeAttribute('aria-activedescendant');
    }

    function drawFoot() {
      const { list: chosen, archived, toDelete, listed, bytes, sizesKnown, marksWait, deleteWaits } = model.choice();
      const text = !chosen.length ? 'Nothing chosen' : `${inWords(chosen.length)} chosen, ${sizeText(bytes)}${sizesKnown ? '' : ' so far'}`;
      const line = [text, note, marksWait && !failed ? 'Waits until all histories are read for links.' : ''].filter(Boolean).join('. ').replace('.. ', '. ');
      if (chosenText.textContent !== line) chosenText.textContent = line;
      const label = (node, words, some, waits) => {
        node.textContent = some.length ? `${words} (${some.length.toLocaleString()})` : words;
        node.disabled = !!running || !some.length || marksWait || waits;
      };
      label(archiveBtn, 'Archive', listed, false);
      label(unarchiveBtn, 'Unarchive', archived, false);
      label(deleteBtn, 'Delete for good…', toDelete, deleteWaits);
      deleteBtn.title = !archived.length ? 'Only archived sessions can be deleted' : deleteWaits ? (failed ? 'Their files cannot be read' : 'Waits until their files are read')
        : !toDelete.length ? 'Its transcript is not there any more' : '';
      allBtn.disabled = !!running || !model.shown.length;
      noneBtn.disabled = !!running || !chosen.length;
    }

    function drawHead() {
      const { by, order } = model.sort;
      for (const [name, { node, label }] of columns) {
        const on = name === by;
        node.classList.toggle('is-up', on && order === 'up');
        node.classList.toggle('is-down', on && order === 'down');
        node.setAttribute('aria-pressed', String(on));
        node.setAttribute('aria-label', on ? `${label}, ${order === 'up' ? 'ascending' : 'descending'}` : label);
      }
    }

    function drawReading() {
      const { done, of, isDone } = model.reading();
      readNote.textContent = failed ? `${failed} Sessions can still be chosen one by one and archived.`
        : isDone ? '' : `Reading sizes and links: ${done.toLocaleString()} of ${of.toLocaleString()}`;
    }

    function draw() {
      cursor = Math.max(0, Math.min(cursor, model.shown.length - 1));
      anchor = Math.min(anchor, Math.max(0, model.shown.length - 1));
      empty.textContent = model.shown.length ? '' : model.total ? 'No session matches.' : 'There are no sessions.';
      drawHead();
      drawRows();
      drawReading();
      drawFoot();
    }

    /** change() may move rows: the keyboard, and where Shift starts, stay at their sessions. */
    function keepPlace(change) {
      const [at, from] = [cursor, anchor].map((i) => model.shown[i]?.id);
      change();
      if (model.placeOf(at) !== -1) cursor = model.placeOf(at);
      cursor = Math.max(0, Math.min(cursor, model.shown.length - 1));
      anchor = model.placeOf(from) === -1 ? cursor : model.placeOf(from);
    }

    function backToTop() {
      list.scrollTop = 0;
      cursor = anchor = 0;
      draw();
    }

    function filterBy(change) {
      model.setFilter(change);
      say('');
      backToTop();
    }

    let frame = 0;
    list.addEventListener('scroll', () => { frame ||= requestAnimationFrame(() => { frame = 0; if (!gone) drawRows(); }); });
    const resized = new ResizeObserver(() => { if (!gone) drawRows(); });

    // --- Choosing ---

    const leftOut = (n) => say(n ? `${n.toLocaleString()} with a mark left out` : '');

    function chooseAll() {
      if (running) return;
      leftOut(model.chooseAll());
      draw();
      list.focus();
    }

    function choose(i, { range = false } = {}) {
      const one = model.shown[i];
      if (!one || running) return;
      cursor = i;
      if (range) leftOut(model.chooseRange(anchor, i));
      else { model.toggle(one.id); anchor = i; say(''); }
      draw();
    }

    list.addEventListener('mousedown', (e) => { if (e.shiftKey) e.preventDefault(); }); // it would select text
    // By its place: a row that was built anew between press and release is no target of the click.
    const placeAt = (e) => Math.floor((e.clientY - space.getBoundingClientRect().top) / ROW);
    let pressed = null; // the session under the button when it went down: the rows can move before it comes up
    list.addEventListener('mousedown', (e) => { pressed = model.shown[placeAt(e)]?.id ?? null; });
    list.addEventListener('click', (e) => {
      const at = placeAt(e);
      const other = pressed !== null && model.shown[at]?.id !== pressed;
      pressed = null;
      list.focus({ preventScroll: true });
      if (e.target !== list && !other) choose(at, { range: e.shiftKey });
    });

    function moveTo(i, range) {
      const to = Math.max(0, Math.min(i, model.shown.length - 1));
      const top = to * ROW;
      if (top < list.scrollTop) list.scrollTop = top;
      else if (top + ROW > list.scrollTop + list.clientHeight) list.scrollTop = top + ROW - list.clientHeight;
      cursor = to;
      if (range && !running) { choose(to, { range: true }); return; }
      if (!range) anchor = to;
      drawRows();
    }

    list.addEventListener('keydown', (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const page = Math.max(1, Math.floor(list.clientHeight / ROW) - 1);
      const to = { ArrowDown: cursor + 1, ArrowUp: cursor - 1, PageDown: cursor + page, PageUp: cursor - page, Home: 0, End: model.shown.length - 1 }[e.key];
      if (to !== undefined) moveTo(to, e.shiftKey);
      else if (e.key === ' ') { if (!e.repeat) choose(cursor, { range: e.shiftKey }); } else return;
      e.preventDefault();
    });
    root.addEventListener('keydown', (e) => {
      // In the field for words it selects the words.
      if (e.key.toLowerCase() !== 'a' || !(isMac ? e.metaKey : e.ctrlKey) || e.shiftKey || e.altKey || e.target === words) return;
      e.preventDefault();
      if (!e.repeat) chooseAll();
    });

    // --- Reading the sizes ---

    /** What can be seen first, then what is chosen, then the rest in its order. */
    function nextIds() {
      const first = Math.floor(list.scrollTop / ROW);
      const seen = model.shown.slice(first, first + Math.ceil(list.clientHeight / ROW));
      const some = new Set([...seen, ...model.choice().archived].filter((one) => one.bytes === undefined).slice(0, READ_AT_ONCE).map((one) => one.id));
      while (some.size < READ_AT_ONCE && queue.length) {
        const id = queue.pop();
        if (!isRead(id)) some.add(id);
      }
      return [...some];
    }
    const readIds = new Set();
    const isRead = (id) => readIds.has(id);

    async function readOn() {
      if (reading || failed) return;
      reading = true;
      while (!gone && !document.hidden) {
        const ids = nextIds();
        if (!ids.length) break;
        let answer;
        try { answer = await window.api.measureSessions(ids); } catch (err) { answer = { error: err.message }; }
        if (gone) return;
        if (answer.error) { failed = `The sizes cannot be read: ${answer.error}`; break; }
        // One that got no answer has no files: it must not be asked for again.
        const got = new Map(answer.sizes.map((one) => [one.id, one]));
        for (const id of ids) readIds.add(id);
        model.addSizes(ids.map((id) => got.get(id) || { id, bytes: null, usedMs: null, points: [] }));
        // The rows find their places at the end: until then they would run away under the pointer.
        if (model.reading().isDone) keepPlace(model.settle);
        draw();
      }
      reading = false;
      if (failed) draw();
    }
    const seen = () => { if (!document.hidden) readOn(); };
    document.addEventListener('visibilitychange', seen);

    async function load() {
      readNote.textContent = 'Reading the list…';
      drawFoot();
      let answer;
      try { answer = await window.api.openTidySessions(); } catch (err) { answer = { error: err.message }; }
      if (gone || !answer) return;
      if (answer.error) { tellIn(readNote, `The sessions cannot be read. ${answer.error}`); return; }
      now = Date.now();
      for (const one of answer.sessions) {
        one.name = cleanDisplayName(one.name) || 'New session';
        one.where = shortProjectPath(one.folder);
      }
      model.load(answer.sessions, answer.running, now);
      queue = [...model.shown.map((one) => one.id), ...answer.running].reverse();
      draw();
      readOn();
      const folders = [...new Set(answer.sessions.map((one) => one.folder).filter(Boolean))];
      const found = await window.api.goneFolders(folders).catch(() => null);
      if (gone || !found?.gone) return;
      keepPlace(() => model.setGone(found.gone));
      draw();
    }

    // --- Doing it ---

    function showProgress(done, of, verb) {
      bar.max = of;
      bar.value = done;
      bar.setAttribute('aria-label', verb);
      progressText.textContent = `${verb}: ${done.toLocaleString()} of ${of.toLocaleString()}`;
    }

    function showResult(text, left, canUndo) {
      resultLine.textContent = text;
      details.hidden = true;
      details.replaceChildren(...reasons(left).flatMap(({ why, names }) => {
        const some = el('ul');
        some.append(...names.slice(0, NAMES_SHOWN).map((name) => el('li', '', name)));
        if (names.length > NAMES_SHOWN) some.append(el('li', '', `and ${(names.length - NAMES_SHOWN).toLocaleString()} more`));
        return [el('div', 'ts-why', `${names.length.toLocaleString()}: ${why}`), some];
      }));
      const more = left.length ? button('Which and why', () => {
        details.hidden = !details.hidden;
        more.setAttribute('aria-expanded', String(!details.hidden));
      }) : null;
      more?.setAttribute('aria-expanded', 'false');
      more?.setAttribute('aria-controls', details.id);
      result.replaceChildren(...[resultLine, canUndo ? button('Undo', runUndo) : null, more].filter(Boolean));
    }

    /** work(isStopped, progress) answers { text, left }. */
    async function run(verb, of, work) {
      if (running) return;
      const mine = running = { stopped: false };
      showResult('', [], false);
      stopBtn.disabled = false;
      stopBtn.textContent = 'Stop';
      progress.hidden = false;
      showProgress(0, of, verb);
      drawFoot();
      stopBtn.focus();
      let end;
      try {
        end = await work(() => mine.stopped || gone, (done) => showProgress(done, of, verb));
      } catch (err) {
        end = { text: `It stopped with an error: ${err.message}`, left: [] };
      }
      running = null;
      if (gone) {
        // The page was closed over it: what was done is said in the status bar.
        noteResult(end.text, undo);
        return;
      }
      keepPlace(model.refresh);
      progress.hidden = true;
      showResult(end.text, end.left, !!undo);
      say('');
      draw();
      if (!root.contains(document.activeElement) || document.activeElement === stopBtn) list.focus();
    }

    const named = (left) => left.map(({ id, why }) => ({ name: model.get(id)?.name || id, why }));

    let looking = false;
    /**
     * The list can be hours old. What was pinned, taken out of the archive, started or deleted
     * since then loses its choice, and those are the answer; null when nothing can be done now.
     */
    async function lookAgain() {
      if (looking || running) return null;
      looking = true;
      try {
        const before = model.choice().list;
        const now = await sessionsNow(before.map((one) => one.id));
        if (gone) return null;
        keepPlace(() => model.update(before.map((one) => one.id), now));
        const lost = before.filter((one) => !model.isChosen(one.id));
        say(lost.length ? `${inWords(lost.length)} left out: changed since the list was read` : '');
        draw();
        return lost;
      } catch (err) {
        if (!gone) showResult(`Nothing was changed. ${err.message}`, [], !!undo);
        return null;
      } finally { looking = false; }
    }

    async function runArchive(archived, ids = null) {
      const undoing = !!ids;
      if (!undoing && model.choice().marksWait) return;
      const lost = archived && !undoing ? await lookAgain() : [];
      if (!lost || running) return;
      const choice = model.choice();
      ids ||= (archived ? choice.listed : choice.archived).map((one) => one.id);
      if (!ids.length) return;
      undo = null;
      const kind = archived ? 'archive' : 'unarchive';
      run(archived ? 'Archiving' : 'Unarchiving', ids.length, async (isStopped, tell) => {
        const { done, left, stopped } = await archive(ids, archived, { isStopped, progress: tell });
        const missed = new Set(left.map(({ id }) => id));
        // Those in neither list were so already.
        model.setArchived(ids.slice(0, ids.length - stopped).filter((id) => !missed.has(id)), archived);
        if (done.length && !undoing) undo = { ids: done, archived: !archived };
        if (undoing && stopped) undo = { ids: ids.slice(ids.length - stopped), archived }; // the rest of it
        if (!undoing) model.chooseNone();
        const all = [...named(left), ...lost.map(({ name }) => ({ name, why: 'It was pinned, labeled, archived, started or deleted since the list was read.' }))];
        return { text: resultText(kind, { done: done.length, left: all.length, stopped }), left: all };
      });
    }

    function runUndo() {
      const { ids, archived } = undo;
      runArchive(archived, ids);
    }

    async function runDelete() {
      if (model.choice().deleteWaits || model.choice().marksWait || !await lookAgain()) return;
      const { toDelete: list, archived, listed } = model.choice();
      if (!list.length) return;
      const question = deleteQuestion(list, { notArchived: listed.length, missing: archived.length - list.length, sizeText, timeText: (ms) => times.format(ms), bin: recycleBin() });
      if (!await confirmDialog(question.message, { title: question.title, confirm: 'Delete', danger: true })) return;
      if (gone || running) return;
      undo = null;
      run('Deleting', list.length, async (isStopped, tell) => {
        const left = [];
        const done = [];
        const stayed = [];
        let at = 0;
        for (; at < list.length && !isStopped(); at++) {
          const one = list[at];
          let answer;
          try {
            // One that was marked over the question, or while the others went, was not chosen with that mark.
            const mark = (await sessionsNow([one.id]))[0]?.marks.find((name) => !one.marks.includes(name));
            if (mark) model.mark(one.id, mark);
            answer = mark ? { error: `Since you chose it: ${MARKS[mark][1]}.` } : await window.api.deleteSession(one.id, one.usedMs);
          } catch (err) { answer = { error: err.message }; }
          if (answer.error) left.push({ name: one.name, why: answer.error });
          else {
            done.push(one);
            if (openSessions.has(one.id)) dropUnopened(one.id); // its terminal has ended, and there is nothing to open again
            if (answer.left.length) stayed.push({ name: `${one.name}: ${answer.left.join(', ')}`, why: `The ${recycleBin()} did not take all of it. These are still there` });
          }
          tell(at + 1);
        }
        model.remove(done.map((one) => one.id));
        model.chooseNone();
        const bytes = done.reduce((sum, one) => sum + (one.bytes || 0), 0);
        const text = resultText('delete', { done: done.length, bytes, left: left.length, partly: stayed.length, stopped: list.length - at, sizeText, bin: recycleBin() });
        return { text, left: [...left, ...stayed] };
      });
    }

    drawHead();
    return {
      mount(body) { body.append(root); resized.observe(list); load(); },
      focus() { if (!root.contains(document.activeElement)) list.focus(); },
      destroy() {
        gone = true;
        document.removeEventListener('visibilitychange', seen);
        resized.disconnect();
        window.api.closeTidySessions().catch(() => {});
        if (undo && !running) noteResult(resultLine.textContent, undo);
      },
    };
  }

  function open() {
    if (isOpen()) return;
    closeOpenMenus();
    closeCoveringViews({ focus: false });
    openPanelOver({ sessionId: null, title: 'Tidy up sessions', view: createView });
    panel = historyPanel;
  }

  window.TidySessions = { open, isOpen };
})();
