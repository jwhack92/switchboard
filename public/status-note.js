// status-note.js: one line in the status bar with at most one button, for what
// just happened and can be undone or looked at.
//
// A note with `ms` goes away by itself, but not while the mouse or the keyboard
// is on it. One without stays until it is clicked away. The newest note is the
// one shown; when it goes, the one before it is back. One that nobody asked for
// goes in behind a note whose button would be gone by the time it is back.

const statusNotes = [];
const statusNoteUi = { el: null, hover: false, before: null }; // before: what had the keyboard until one of its buttons got it

/**
 *   key      a later note with the same key replaces this one
 *   text     what happened (text, never markup)
 *   error    draws it in the error color
 *   ms       how long it stays; 0 or absent: until it is clicked away
 *   action   { label, run }: the button; pressing it also removes the note. An "Undo" stays in the quick
 *            switcher after the note is gone (undo-list.js, which also says what still, one and main are),
 *            unless it has later: false. what: how it is called there, when the text does not say what was done
 *   waits    a later note stops its time, which begins anew when it is in front again
 *   behind   it goes in under a note with a button and a time, and its own time runs only while it is in front
 * What Node, SQLite or Git said comes in plain words (plain-words.js), and
 * without an action of its own the button shows what it was.
 */
function showStatusNote({ key = null, text, error = false, ms = 0, action = null, behind = false, waits = false }) {
  if (key) clearStatusNote(key);
  const said = globalThis.plainWords?.(text) || { text: String(text), raw: '' };
  const note = { key, text: said.text, error, ms, behind: behind || waits, action: action || (said.raw ? { label: 'Details', run: () => showRaw(said.raw, said.text) } : null), timer: 0 };
  if (action?.label === 'Undo' && action.later !== false) {
    note.undo = globalThis.UndoList?.add({ ...action, text: action.what || said.text });
    if (note.undo) note.undo.taken = () => dropStatusNote(note);
  }
  const under = behind ? statusNotes.findIndex((n) => n.ms && n.action) : -1;
  statusNotes.splice(under < 0 ? statusNotes.length : under, 0, note);
  armStatusNote(note);
  drawStatusNote();
  globalThis.logShown?.(error ? 'status line, an error' : 'status line', shownPlace('status-note.js'));
}

/** Says whether there was one. */
function clearStatusNote(key) {
  const gone = statusNotes.filter((n) => n.key === key);
  gone.forEach(dropStatusNote);
  return gone.length > 0;
}

function armStatusNote(note) {
  clearTimeout(note.timer);
  note.timer = 0;
  if (note.behind && note !== statusNotes[statusNotes.length - 1]) return;
  if (note.ms > 0) note.timer = setTimeout(() => {
    if (statusNoteUi.el?.contains(document.activeElement)) armStatusNote(note); // nobody says when the keyboard leaves
    else if (!statusNoteUi.hover) dropStatusNote(note);
  }, note.ms);
}

function dropStatusNote(note) {
  clearTimeout(note.timer);
  const at = statusNotes.indexOf(note);
  if (at === -1) return;
  statusNotes.splice(at, 1);
  drawStatusNote();
}

/** There from the start and empty between two notes, not hidden: a region that comes with its text is not read by a screen reader. */
function makeStatusNote() {
  const el = document.createElement('span');
  el.id = 'status-bar-note';
  el.setAttribute('role', 'status');
  el.addEventListener('mouseenter', () => { statusNoteUi.hover = true; });
  el.addEventListener('mouseleave', () => {
    statusNoteUi.hover = false;
    statusNotes.forEach(armStatusNote);
  });
  el.addEventListener('focusin', (e) => { if (!el.contains(e.relatedTarget)) statusNoteUi.before = e.relatedTarget; });
  document.getElementById('status-bar-info').insertAdjacentElement('afterend', el);
  statusNoteUi.el = el;
}

function drawStatusNote() {
  const note = statusNotes[statusNotes.length - 1];
  if (!statusNoteUi.el) makeStatusNote();
  // One that goes behind: its time stops when it is covered, and starts when it comes to the front.
  for (const one of statusNotes) if (one.behind && (one !== note || !one.timer)) armStatusNote(one);
  const el = statusNoteUi.el;
  if (!note) {
    // An element that goes reports no mouseleave.
    statusNoteUi.hover = false;
    el.replaceChildren();
    return;
  }
  el.className = note.error ? 'error' : '';
  const text = document.createElement('span');
  text.className = 'status-note-text';
  text.textContent = note.text;
  text.title = note.text;
  const kids = [text];
  const button = (label, title, onClick) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = label;
    if (title) {
      btn.title = title;
      btn.setAttribute('aria-label', title); // the text is only a sign
    }
    btn.addEventListener('click', () => {
      // The button goes, and the keyboard would be nowhere.
      if (statusNoteUi.before?.isConnected && el.contains(document.activeElement)) statusNoteUi.before.focus({ preventScroll: true });
      onClick();
    });
    kids.push(btn);
  };
  if (note.action) button(note.action.label, '', () => { dropStatusNote(note); if (note.undo) UndoList.drop(note.undo); note.action.run(); });
  if (!note.ms) button('\u00d7', 'Dismiss', () => dropStatusNote(note));
  el.replaceChildren(...kids);
}

drawStatusNote();
