// history-marks.js: bookmarks in the message history: a mark on a message, with a
// note if one is wanted, a list of them below the header, and keys to go through
// them. Main keeps them by the id of the message (session-bookmarks.js).
//
// The list of a session begins with the ones made in it. A fork has the messages
// of the session it came from, and which of those are marked is known once they
// are read: while the list is open, and while a key looks for the next one, the
// rest of the conversation is read, as for "My messages" (history-jump.js).
//
// Depends on globals: jsonlViewerBody (app.js), historyPage, formatEntryTime
// and showHistoryPlace (jsonl-viewer.js), createHistoryPanel, HISTORY_JUMP_TOP (history-jump.js),
// historyFacts, historySay (history-read.js), historyAgents (history-agents.js),
// historyFirstInView, historyGoTo, historyKeyPlace, historyIsCovered
// (history-page.js).

/** The ids a message goes by: its own, and the one it had where a fork took it from. */
const historyMarkIds = (entry) => [entry.uuid, entry.forkedFrom?.messageUuid].filter((id) => typeof id === 'string' && id);

/** marks: [{ at, ... }] in the order of the conversation; one without a time comes first. */
const historyMarkOrder = (marks) => marks.map((mark, i) => [Date.parse(mark.at) || 0, i, mark]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(([, , mark]) => mark);

/**
 * The mark to go to from where the reader is, round at the ends. here: { id, ms }, id when
 * the reader stands on a mark. Answers { mark, round }, or null without any.
 */
function historyNextMark(ordered, here, by) {
  if (!ordered.length) return null;
  const on = ordered.findIndex((mark) => mark.messageId === here.id);
  let to;
  if (on !== -1) to = on + by;
  else if (by > 0) { to = ordered.findIndex((mark) => (Date.parse(mark.at) || 0) >= here.ms); if (to === -1) to = ordered.length; }
  else to = ordered.findLastIndex((mark) => (Date.parse(mark.at) || 0) < here.ms);
  const round = to < 0 || to >= ordered.length;
  return { mark: ordered[(to + ordered.length) % ordered.length], round };
}

const HistoryMarks = (() => {
  if (typeof document === 'undefined') return null;
  const body = document.getElementById('jsonl-viewer-body');
  const listButton = document.getElementById('history-marks-btn');
  const NOTE_MOST = 300;
  const TEXT_MOST = 200;

  let marks = new Map();   // message id -> { messageId, sessionId, note, text, at }
  let seen = new Set();    // of these, the ones a message of this conversation has
  let sessionId = null;
  let seeking = null;      // { page, id }: a message that is still to be read
  let turning = null;      // { page, by }: a key that waits until all marks are known
  let shown = null;        // while the list is open: { list, note }
  const lastNotes = new Map(); // of marks that were taken off: put on again they have it back
  const ofElement = new WeakMap(); // message -> { id, ids, at }

  async function load(id) {
    let answer;
    try { answer = await window.api.getBookmarks(); } catch (err) { answer = { ok: false, error: err.message }; }
    if (!answer.ok) console.error('[history] the bookmarks could not be read:', answer.error);
    return () => { // once the history of that session is the one to show
      marks = new Map((answer.marks || []).map((mark) => [mark.messageId, mark]));
      seen = new Set();
      sessionId = id;
      seeking = turning = null;
      count();
    };
  }

  const own = () => historyMarkOrder([...marks.values()].filter((mark) => mark.sessionId === sessionId || seen.has(mark.messageId)));
  const foreign = () => [...marks.values()].some((mark) => mark.sessionId !== sessionId && !seen.has(mark.messageId));

  function count() {
    const n = own().length;
    listButton.textContent = n ? `Bookmarks (${n})` : 'Bookmarks';
    listButton.hidden = !n; // the empty list, which says how to mark a message, is behind the dots (history-more.js)
  }

  // --- On a message ---

  const markOf = (el) => { const it = ofElement.get(el); return it && marks.get(it.ids.find((id) => marks.has(id))); };

  /** Called for each message that has a text (jsonl-viewer.js). */
  function dress(el, entry) {
    const ids = historyMarkIds(entry);
    if (!ids.length || historyAgents.shown().agentKey) return;
    ofElement.set(el, { id: ids[0], ids, at: entry.timestamp });
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'jsonl-mark';
    el.append(button);
    paint(el);
    const mark = markOf(el);
    if (mark && !seen.has(mark.messageId)) { seen.add(mark.messageId); count(); }
  }

  function paint(el) {
    const mark = markOf(el);
    const button = el.querySelector(':scope > .jsonl-mark');
    button.ariaPressed = String(!!mark);
    button.ariaLabel = 'Bookmark';
    button.title = mark ? 'Remove the bookmark (B)' : 'Bookmark this message (B)';
    el.classList.toggle('jsonl-marked', !!mark);
    let note = el.querySelector(':scope > .jsonl-note');
    const typed = note?.firstElementChild.value.trim();
    const isTyping = !!note && note.firstElementChild === document.activeElement && typed !== note.dataset.saved;
    if (!mark) {
      if (isTyping) lastNotes.set(ofElement.get(el).id, typed); // removed in another window: marked again, it has what was typed
      if (note?.contains(document.activeElement)) stand(el);
      note?.remove();
      return;
    }
    if (!note) {
      note = document.createElement('div');
      note.className = 'jsonl-note';
      const input = document.createElement('input');
      input.type = 'text';
      input.maxLength = NOTE_MOST;
      input.placeholder = 'Add a note';
      input.ariaLabel = 'Note of this bookmark';
      note.append(input);
      el.prepend(note);
    }
    // What is being typed stays: it is saved, or taken back, when the keyboard leaves.
    if (!isTyping) note.firstElementChild.value = note.dataset.saved = mark.note;
  }

  /** Any window has set, changed or removed one: this one must not go by what was before, and write over a note. */
  async function changed() {
    const id = sessionId;
    if (!id) return;
    let answer;
    try { answer = await window.api.getBookmarks(); } catch { return; }
    if (!answer.ok || id !== sessionId) return;
    marks = new Map(answer.marks.map((mark) => [mark.messageId, mark]));
    seen = new Set([...seen].filter((one) => marks.has(one)));
    for (const button of body.querySelectorAll('.jsonl-mark')) {
      const el = button.parentElement, mark = markOf(el);
      if (mark) seen.add(mark.messageId);
      if (mark || el.classList.contains('jsonl-marked')) paint(el);
    }
    count();
    if (shown) list();
  }
  window.api.onBookmarksChanged?.(changed);

  async function save(call, undo) {
    let answer;
    try { answer = await call; } catch (err) { answer = { ok: false, error: err.message }; }
    if (answer.ok) return;
    undo();
    count();
    historySay(`The bookmark was not saved. ${answer.error}`);
  }

  /** The history may be closed by now, so the status bar has the answer. Every window hears of it, this one too: changed(). */
  async function putBack(mark) {
    const answer = await window.api.putBookmark(mark, { onlyNew: true }).catch((err) => ({ ok: false, error: err.message }));
    if (!answer.ok) showStatusNote({ text: `Not undone. ${answer.error}`, error: true, ms: 10000 });
  }

  function toggle(el, { focus = false } = {}) {
    const it = ofElement.get(el), was = markOf(el);
    if (was) {
      marks.delete(was.messageId);
      seen.delete(was.messageId);
      lastNotes.set(was.messageId, was.note);
      save(window.api.deleteBookmark(was.messageId), () => { marks.set(was.messageId, was); seen.add(was.messageId); paint(el); });
      historySay('Bookmark removed');
      // The note is nowhere else. B puts it back too, while this window has the page.
      if (was.note) showStatusNote({ text: 'Removed a bookmark and its note', ms: 10000, action: { label: 'Undo', still: () => !marks.has(was.messageId),
        run: () => putBack(was) } });
    } else {
      const mark = { messageId: it.id, sessionId, note: lastNotes.get(it.id) || '', text: historyFacts.get(el).markdown.slice(0, TEXT_MOST).replace(/\s+/g, ' ').trim(), at: it.at };
      marks.set(it.id, mark);
      seen.add(it.id);
      save(window.api.putBookmark(mark), () => { marks.delete(it.id); seen.delete(it.id); paint(el); });
      historySay('Bookmark set');
    }
    paint(el);
    count();
    if (!was && focus) el.querySelector('.jsonl-note input').focus({ preventScroll: true });
  }

  body.addEventListener('click', (e) => {
    const button = e.target.closest('.jsonl-mark');
    if (button) toggle(button.parentElement, { focus: true });
  });

  body.addEventListener('change', (e) => {
    const input = e.target.closest('.jsonl-note input'), el = input?.closest('.jsonl-entry'), mark = el && markOf(el);
    if (!mark || input.value.trim() === mark.note) return;
    const before = mark.note;
    mark.note = input.value.trim();
    save(window.api.putBookmark(mark), () => { mark.note = before; if (markOf(el)) paint(el); });
  });
  body.addEventListener('keydown', (e) => {
    const input = e.target.closest('.jsonl-note input');
    if (!input || e.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return;
    e.preventDefault();
    e.stopPropagation(); // Escape would leave the history
    const el = input.closest('.jsonl-entry');
    if (e.key === 'Escape') input.value = markOf(el)?.note || '';
    stand(el); // which saves what was typed
  });

  // --- Going there ---

  function stand(el) {
    el.tabIndex = -1;
    el.focus({ preventScroll: true });
  }

  const elementOf = (page, id) => [...page.el.querySelectorAll('.jsonl-marked')].find((el) => markOf(el)?.messageId === id);

  function show(el) {
    const place = { entry: el, from: HISTORY_JUMP_TOP };
    historyGoTo(place);
    stand(el);
    // What came into view may have another height than was reckoned with.
    requestAnimationFrame(() => { if (document.activeElement === el) historyGoTo(place); });
  }

  async function goTo(mark) {
    let page = historyPage;
    if (!page) return;
    let el = elementOf(page, mark.messageId);
    if (el) { show(el); return; }
    const mine = seeking = { page, id: mark.messageId };
    historySay('Loading earlier messages\u2026');
    if (page.isFar?.()) {
      const moved = await showHistoryPlace(page, { uuid: mark.messageId });
      if (seeking !== mine) return;
      if (moved && historyPage) {
        page = historyPage;
        el = elementOf(page, mark.messageId);
        if (el) { seeking = null; historySay(''); show(el); return; }
        seeking = { page, id: mark.messageId };
      }
    }
    page.readOn();
    page.whenDone(() => {
      if (seeking?.page !== page) return;
      needs(page);
      if (!seeking) return;
      seeking = null;
      historySay('This message is not in the conversation any more');
    });
  }

  /** The message with the keyboard, else the first in view. */
  function here() {
    const held = document.activeElement?.closest?.('.jsonl-entry');
    const view = body.getBoundingClientRect(), at = held && body.contains(held) && held.getBoundingClientRect();
    return at && at.bottom > view.top && at.top < view.bottom ? held : historyFirstInView();
  }

  function markHere() {
    let el = here();
    while (el && !ofElement.has(el)) el = el.nextElementSibling;
    if (!el) { historySay('This message cannot have a bookmark'); return; }
    toggle(el);
    stand(el);
  }

  function next(by) {
    if (historyAgents.shown().agentKey) { historySay('The bookmarks are in the conversation of the session'); return; }
    const page = historyPage;
    // The next one may be one that this fork has from elsewhere.
    if (page?.loading && foreign()) {
      turning = { page, by };
      historySay('Loading earlier messages\u2026');
      page.readOn();
      page.whenDone(() => { if (turning?.page !== page) return; turning = null; turn(by); });
    } else turn(by);
  }

  function turn(by) {
    let el = here();
    while (el && !historyFacts.has(el)) el = el.nextElementSibling; // the line of a day
    const to = historyNextMark(own(), { id: el && markOf(el)?.messageId, ms: Date.parse(el && historyFacts.get(el).ts) || 0 }, by);
    if (!to) { historySay('There is no bookmark in this conversation'); return; }
    goTo(to.mark);
    if (to.round) historySay(by > 0 ? 'From the first bookmark again' : 'From the last bookmark again');
  }

  /** Whether the page has to read on. Asked after every part that was written. */
  function needs(page) {
    if (shown && page === historyPage) list();
    if (seeking?.page === page) {
      const el = elementOf(page, seeking.id);
      if (!el) return true;
      seeking = null;
      show(el);
    }
    return turning?.page === page || (!!shown && page === historyPage && foreign());
  }

  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || /^(?:INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || historyKeyPlace(e) !== 'inside' || !e.target.closest('#jsonl-viewer-body')) return;
    const act = {
      b: () => markHere(),
      n: () => next(1),
      p: () => next(-1),
    }[e.key.toLowerCase()];
    if (!act || historyIsCovered()) return;
    e.preventDefault();
    if (!e.repeat) act();
  });

  // --- The list ---

  listButton.title = 'The messages you marked. N and P go to the next and the previous one, B marks a message';
  const panel = createHistoryPanel(listButton, 'Bookmarks', (box) => {
    const note = document.createElement('div');
    note.className = 'history-panel-note';
    note.setAttribute('role', 'status');
    const el = document.createElement('div');
    el.className = 'history-mine-list history-marks-list';
    box.append(note, el);
    if (historyAgents.shown().agentKey) note.textContent = 'The bookmarks are in the conversation of the session. Go back to it first.';
    else {
      shown = { list: el, note };
      list();
      const page = historyPage;
      page?.whenDone(() => { if (shown && page === historyPage) list(); });
      page?.readOn();
    }
    if (el.firstElementChild) return el.firstElementChild;
    box.tabIndex = -1;
    return box;
  }, () => { shown = null; });

  function list() {
    const all = own();
    const key = JSON.stringify(all.map((mark) => [mark.messageId, mark.note]));
    if (shown.key !== key) {
      const had = document.activeElement?.dataset?.mark;
      shown.key = key;
      shown.list.replaceChildren(...all.map((mark) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.mark = mark.messageId;
        const time = document.createElement('span');
        time.className = 'history-mine-time';
        time.textContent = formatEntryTime(mark.at);
        const text = document.createElement('span');
        text.className = 'history-mine-text';
        text.textContent = mark.text;
        button.append(time, text);
        if (mark.note) {
          const note = document.createElement('strong');
          note.textContent = mark.note;
          text.prepend(note, ' · ');
        }
        button.addEventListener('click', () => { panel.close({ focus: false }); goTo(mark); });
        return button;
      }));
      if (had) [...shown.list.children].find((el) => el.dataset.mark === had)?.focus();
    }
    const reading = historyPage?.loading && !historyPage.failed && foreign();
    shown.note.textContent = [
      all.length ? `${all.length} ${all.length === 1 ? 'bookmark' : 'bookmarks'}` : reading ? '' : 'No message is marked. Press B on one, or the mark at its right edge',
      reading ? 'Loading earlier messages\u2026' : '',
    ].filter(Boolean).join('. ');
  }
  panel.box.addEventListener('keydown', (e) => {
    const at = e.target.parentElement;
    if (!at?.classList.contains('history-marks-list')) return;
    const to = { ArrowUp: e.target.previousElementSibling, ArrowDown: e.target.nextElementSibling, Home: at.firstElementChild, End: at.lastElementChild }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    to?.focus();
  });

  /** The history is closed: what a mark waited for would keep the whole page. */
  function forget() { seeking = turning = null; }

  return { load, dress, needs, forget, openList: panel.open };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = { historyMarkIds, historyMarkOrder, historyNextMark };
