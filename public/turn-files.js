// turn-files.js: the note in the terminal header about the files the last turn
// of the session on screen changed, and the list behind it.
//
//   showTurnFilesNote(sessionId)            the header is about this session now
//   reviewSessionFiles(sessionId, paths)    the Changes view at these files, or why not
//
// Main reads the last turn out of the transcript (session-turn-read.js), once
// when the turn ends and once when the session comes on screen. Nothing is
// asked for a header nobody sees.
//
// Names and paths come from transcripts: they are only ever set as text.
//
// Depends on globals: SessionState, sessionSignals (signals-client.js),
// sessionMap, openSessions, activeSessionId (app.js), openPanelOver,
// openSessionHistory, historyPanel (git-graph-panel.js), openSessionFiles, sessionFilesEl,
// sessionFilePlace, sessionFileDoings (session-files.js), reviewChanges,
// CHANGED_BY_HINT (changed-by.js), alertDialog (dialogs.js).

const TURN_WRITTEN_MS = 1000; // the last lines of a turn are written after its title says that it ended
const TURN_LATE_MS = 3000;    // looked at once more when they were not there

const turnFileCount = (n) => `${n} ${n === 1 ? 'file' : 'files'}`;

/**
 * What the header says about the last turn, or null. live: the program of the session still runs.
 * short, shorter: for a header with less room (changed-by.css). ended: why it did not come to its end.
 */
function turnFilesNote(turn, live) {
  if (!turn || !turn.files.length || (turn.state === 'open' && live)) return null;
  const n = turnFileCount(turn.files.length);
  if (turn.state === 'done') return { text: `${n} changed in this turn`, short: `${n} changed`, shorter: n, ended: '' };
  return turn.state === 'interrupted'
    ? { text: `${n} changed, then interrupted`, short: `${n}, interrupted`, shorter: n, ended: 'This turn was interrupted. These files were changed before that' }
    : { text: `${n} changed, then it ended`, short: `${n}, then ended`, shorter: n, ended: 'The session ended before this turn was finished. These files were changed before that' };
}

let turnNote = null;
let turnShown = null;      // { sessionId, running, live } of the header
let turnRequest = 0;
let turnDue = false;       // to be asked when the header can be seen
let turnTimer = null;

const turnSignals = (sessionId) => sessionSignals.get(sessionId) || null;
const turnIsRunning = (signals) => !!signals?.live && SessionState.turnOf(signals).running;

function askTurnFiles(ms = 0, late = false) {
  clearTimeout(turnTimer);
  turnTimer = setTimeout(async () => {
    const of = turnShown;
    if (!of || of.running) return;
    if (document.hidden || !turnNote.parentElement.offsetParent) { turnDue = true; return; }
    turnDue = false;
    const mine = ++turnRequest;
    const turn = await window.api.sessionTurnFiles(of.sessionId).catch(() => null);
    if (mine !== turnRequest || of !== turnShown || of.running) return;
    const signals = turnSignals(of.sessionId);
    paintTurnNote(of.sessionId, turn && !turn.error ? turn : null, !!signals?.live);
    if (turn?.state === 'open' && signals?.live && !signals.needsYou && !late) askTurnFiles(TURN_LATE_MS, true);
  }, ms);
}

function paintTurnNote(sessionId, turn, live) {
  const note = turnFilesNote(turn, live);
  turnNote.hidden = !note;
  if (!note) return;
  for (const size of ['text', 'short', 'shorter']) turnNote.querySelector(`.tf-${size}`).textContent = note[size];
  turnNote.classList.toggle('ended', !!note.ended);
  turnNote.title = `${note.text}:\n${turn.files.slice(0, 10).map((file) => file.path).join('\n')}${turn.files.length > 10 ? `\nand ${turn.files.length - 10} more` : ''}`;
  turnNote.setAttribute('aria-label', `${note.text}. Show them.`);
  turnNote.onclick = () => openTurnFiles(sessionId, turn, note);
}

/** Called often, with the same session too: then only what could not be asked before is asked. */
function showTurnFilesNote(sessionId) {
  if (!turnNote) return;
  if (turnShown?.sessionId === sessionId) { if (turnDue) askTurnFiles(); return; }
  clearTimeout(turnTimer);
  turnRequest++;
  turnNote.hidden = true;
  const session = sessionId && (sessionMap.get(sessionId) || openSessions.get(sessionId)?.session);
  turnShown = session && session.type !== 'terminal' ? { sessionId, running: turnIsRunning(turnSignals(sessionId)), live: !!turnSignals(sessionId)?.live } : null;
  if (turnShown) askTurnFiles();
}

/** A turn began: what the last one changed is no news any more. Or it ended, or the program did. */
function onTurnSignal(sessionId, signals) {
  if (!turnShown || turnShown.sessionId !== sessionId) return;
  const running = turnIsRunning(signals);
  const ended = turnShown.live && !signals?.live;
  turnShown.live = !!signals?.live;
  if (running === turnShown.running && !ended) return;
  turnShown.running = running;
  if (running) { turnRequest++; turnNote.hidden = true; } else askTurnFiles(TURN_WRITTEN_MS);
}

// --- The list behind the note ---

function createTurnFilesView(sessionId, turn, note) {
  const projectPath = (sessionMap.get(sessionId) || openSessions.get(sessionId)?.session)?.projectPath;
  const el = sessionFilesEl('div', 'sf-view tf-view');
  const time = turn.endMs ? new Date(turn.endMs).toLocaleString() : '';
  const status = sessionFilesEl('div', 'tf-status', note.ended ? `${note.ended}.` : `${turnFileCount(turn.files.length)} changed in the turn that ended${time ? ` on ${time}` : ''}.`);
  if (note.ended) status.classList.add('ended');
  const list = sessionFilesEl('ul', 'sf-list');
  const where = sessionFilesEl('div', 'sf-hint');
  where.setAttribute('role', 'status');
  const actions = sessionFilesEl('div', 'tf-actions');
  const review = sessionFilesEl('button', 'gg-btn tf-review', 'Review');
  review.title = 'Show these files in the Changes view';
  review.disabled = true;
  const all = sessionFilesEl('button', 'gg-btn', 'All files of this session');
  all.addEventListener('click', () => openSessionFiles(sessionId));
  // For a folder of no project, which the Changes view does not have.
  const git = sessionFilesEl('button', 'gg-btn tf-git', 'Git history');
  git.hidden = true;
  git.addEventListener('click', () => openSessionHistory(sessionId));
  actions.append(review, git, all);
  el.append(status, list, where, sessionFilesEl('div', 'sf-hint', CHANGED_BY_HINT), actions);
  let gone = false;

  const rows = new Map(turn.files.map((file) => {
    const row = sessionFilesEl('li', 'sf-row tf-row');
    const { name, folder } = sessionFilePlace(file.path, projectPath);
    row.title = file.path;
    row.append(sessionFilesEl('span', 'sf-name', name), sessionFilesEl('span', 'sf-folder', folder),
      sessionFilesEl('span', 'sf-doings', sessionFileDoings(file.counts, true) + (file.agent ? ', by an agent' : '')));
    return [file.path, row];
  }));
  list.append(...rows.values());

  async function findPlace() {
    const place = await window.api.sessionReviewPlace(sessionId, turn.files.map((file) => file.path)).catch((err) => ({ error: err.message }));
    if (gone) return;
    if (!place || place.error) {
      where.textContent = place?.error ? `They cannot be reviewed: ${place.error}` : 'To review them here, attach the folder of their repository to a project. Git history shows what is not committed yet, without a project.';
      if (!place) {
        review.hidden = true;
        git.hidden = false;
        if (document.activeElement === all) git.focus();
      }
      return;
    }
    const inside = new Set(place.inside);
    const outside = turn.files.filter((file) => !inside.has(file.path));
    for (const file of outside) rows.get(file.path).append(sessionFilesEl('span', 'tf-outside', 'Outside the repository'));
    if (outside.length) where.textContent = `Review shows what is in ${place.folderPath}.`;
    review.disabled = false;
    review.addEventListener('click', () => reviewChanges({ ...place, sessionId, paths: place.inside }));
    if (document.activeElement === all) review.focus();
  }

  return {
    mount(body) {
      body.closest('.gg-panel').classList.add('tf-panel');
      body.append(el);
      findPlace();
    },
    focus() { if (!el.contains(document.activeElement)) (!review.disabled ? review : git.hidden ? all : git).focus({ preventScroll: true }); },
    destroy() { gone = true; },
  };
}

function openTurnFiles(sessionId, turn, note) {
  openPanelOver({ sessionId, title: 'Files changed in the last turn', view: () => createTurnFilesView(sessionId, turn, note) });
}

async function reviewSessionFiles(sessionId, paths) {
  const place = await window.api.sessionReviewPlace(sessionId, paths).catch((err) => ({ error: err.message }));
  if (place && !place.error) reviewChanges({ ...place, sessionId });
  else await alertDialog(place?.error || 'None of these files is in a repository that is attached to a project. Attach its folder to a project first.', { title: 'Review changes' });
}

function addTurnFilesNote() {
  const other = document.getElementById('session-files-note');
  if (!other) return;
  turnNote = sessionFilesEl('button', 'sf-note tf-note');
  turnNote.id = 'session-turn-note';
  turnNote.hidden = true;
  turnNote.append(...['text', 'short', 'shorter'].map((size) => sessionFilesEl('span', `sf-note-text tf-${size}`)));
  other.after(turnNote);
  window.api.onSessionSignals?.(onTurnSignal);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && turnDue) askTurnFiles(); });
}

if (typeof document !== 'undefined') addTurnFilesNote();
if (typeof module !== 'undefined' && module.exports) module.exports = { turnFilesNote };
