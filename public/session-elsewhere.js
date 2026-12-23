// session-elsewhere.js: the mark on a session that runs in another program, and
// the question before it is opened here too. Main knows which ones do
// (session-elsewhere.js in the root) and refuses to start such a session until
// the answer is there.
//
// Loaded before sidebar.js and projects-view.js, which put the mark on their
// rows. Reads globals when it is called: activeSessionId, activePtyIds (app.js),
// showStatusNote (status-note.js).

let sessionsElsewhere = {}; // session id → { background, state }

const ELSEWHERE_STATE = {
  busy: { chip: 'background: works', title: '. It works now' },
  waiting: { chip: 'background: asks', title: '. It waits for your answer' },
};

const runsElsewhere = (sessionId) => Object.hasOwn(sessionsElsewhere, sessionId);

/** What a session in the background does. Not for one that is open here: its row says it already. */
const elsewhereState = (sessionId) => (activePtyIds.has(sessionId) ? '' : sessionsElsewhere[sessionId]?.state || '');

function elsewhereTitle(sessionId) {
  if (!runsElsewhere(sessionId)) return '';
  return sessionsElsewhere[sessionId].background
    ? `Runs in the background service of Claude Code${ELSEWHERE_STATE[elsewhereState(sessionId)]?.title || ''}`
    : 'Runs in another program, not in Switchboard';
}

/** Always in the row and empty when nothing is to say (CSS hides it), so it can be filled in place. */
function fillElsewhereChip(chip, sessionId) {
  const state = runsElsewhere(sessionId) ? elsewhereState(sessionId) : '';
  chip.textContent = !runsElsewhere(sessionId) ? '' : state ? ELSEWHERE_STATE[state].chip : sessionsElsewhere[sessionId].background ? 'background' : 'elsewhere';
  chip.dataset.state = state;
  chip.title = elsewhereTitle(sessionId);
  return chip;
}

function buildElsewhereChip(sessionId) {
  const chip = document.createElement('span');
  chip.className = 'elsewhere-chip';
  return fillElsewhereChip(chip, sessionId);
}

/**
 * The mark in a row of the Sessions tab, or null: a sign and one word, which goes
 * where the sidebar is narrow. The sign is another one for a question.
 */
const ELSEWHERE_SIGN = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6"/><path d="M20 4 11 13"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>';
const ELSEWHERE_ASKS = '<svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true"><path d="M6 .5 11.5 6 6 11.5.5 6z" fill="currentColor"/></svg>';
function buildElsewhereMark(sessionId) {
  if (!runsElsewhere(sessionId)) return null;
  const state = elsewhereState(sessionId);
  const word = state === 'waiting' ? 'asks' : state === 'busy' ? 'works' : sessionsElsewhere[sessionId].background ? 'background' : 'elsewhere';
  const mark = document.createElement('span');
  mark.className = 'session-outside';
  mark.dataset.state = state;
  mark.title = elsewhereTitle(sessionId);
  mark.innerHTML = `${state === 'waiting' ? ELSEWHERE_ASKS : ELSEWHERE_SIGN}<span class="mark-label">${word}</span>`;
  return mark;
}

let elsewhereNote = null;

/** The header's note. app.js calls it when the header changes. */
function showElsewhereNote(sessionId) {
  const controls = document.getElementById('terminal-header-controls');
  if (!elsewhereNote && controls) {
    elsewhereNote = document.createElement('span');
    elsewhereNote.id = 'elsewhere-note';
    elsewhereNote.setAttribute('role', 'status');
    controls.prepend(elsewhereNote);
  }
  if (!elsewhereNote) return;
  // Short: in a narrow window the session's name has to fit beside it. The title says it in full.
  let text = '';
  if (sessionId && runsElsewhere(sessionId)) {
    text = sessionsElsewhere[sessionId].background ? 'In the background' : activePtyIds.has(sessionId) ? 'Also runs elsewhere' : 'Runs elsewhere';
  }
  if (elsewhereNote.textContent !== text) elsewhereNote.textContent = text;
  const title = sessionId ? elsewhereTitle(sessionId) : '';
  if (elsewhereNote.title !== title) elsewhereNote.title = title;
}

function applySessionsElsewhere(list) {
  const before = JSON.stringify(sessionsElsewhere);
  sessionsElsewhere = list || {};
  document.querySelectorAll('.elsewhere-chip').forEach((chip) => {
    fillElsewhereChip(chip, chip.closest('[data-session-id]')?.dataset.sessionId);
  });
  showElsewhereNote(activeSessionId);
  // One that runs stands above the fold of the Sessions list, so the place of a row changes too.
  if (before !== JSON.stringify(sessionsElsewhere) && typeof refreshSidebar === 'function'
    && typeof projectsLoadedOnce !== 'undefined' && projectsLoadedOnce) refreshSidebar({ reason: 'sessions' });
}

const ELSEWHERE_ATTACH = 'Claude Code runs it in its background service. Attach shows it here. Stop then only closes the view: the session goes on.';
// Claude Code refuses to resume it while it runs, so there is nothing to open.
const ELSEWHERE_LOST = 'It cannot be opened here: Claude Code did not say how to reach it. Run "claude agents" in a terminal to find it.';
const ELSEWHERE_TWICE = 'Opened here as well, two programs write into one conversation. Messages can get lost or mixed up, and both can change the same files. Close it there first.';

// One that went on without Switchboard, and that this one does not reach (kept-return.js in the root).
const ELSEWHERE_KEPT = {
  'in-use': 'It went on when Switchboard closed, and another Switchboard has it now.',
  'other-version': 'It went on when Switchboard closed, in an older version that cannot show it here. The status bar can end it.',
  other: 'It went on when Switchboard closed, and the part that keeps it running does not answer now. When it does, the session comes back by itself.',
};

/**
 * The question, for what main said: { background, canAttach } or { kept }.
 * Resolves to 'open', 'attach', 'messages' or null.
 */
async function askAboutElsewhere(name, { background, canAttach, kept }) {
  if (kept) {
    const text = `${name}\n\n${ELSEWHERE_KEPT[kept] || ELSEWHERE_KEPT.other}\n\n${ELSEWHERE_TWICE.replace(' Close it there first.', '')}`;
    const answer = await confirmDialog(text, { title: 'This session may still run', confirm: 'Message history', other: 'Open here anyway' });
    return answer === 'other' ? 'open' : answer ? 'messages' : null;
  }
  const title = background ? 'This session runs in the background' : 'This session runs in another program';
  if (canAttach) {
    const answer = await confirmDialog(`${name}\n\n${ELSEWHERE_ATTACH}`, { title, confirm: 'Attach', other: 'Message history' });
    return answer === 'other' ? 'messages' : answer ? 'attach' : null;
  }
  if (background) {
    if (!await confirmDialog(`${name}\n\n${ELSEWHERE_LOST}`, { title, confirm: 'Message history' })) return null;
    return 'messages';
  }
  // Enter gives the harmless one: opening it is what can do damage.
  const answer = await confirmDialog(`${name}\n\n${ELSEWHERE_TWICE}`, { title, confirm: 'Message history', other: 'Open here anyway' });
  return answer === 'other' ? 'open' : answer ? 'messages' : null;
}

const elsewhereName = (session) => {
  const name = cleanDisplayName(session.name || session.aiTitle || session.summary) || 'Session';
  return name.length > 120 ? `${name.slice(0, 120).trim()}…` : name;
};

/** Instead of the question when the user has gone on to something else: one line, whose button asks it. */
function noteElsewhere(session, { background, kept }, ask) {
  const name = elsewhereName(session);
  showStatusNote({
    key: 'elsewhere',
    text: `${name.length > 40 ? `${name.slice(0, 40).trim()}…` : name} was not opened: ${kept ? 'it may still run' : `it runs in ${background ? 'the background' : 'another program'}`}.`,
    ms: 15000,
    action: { label: 'Open…', run: ask },
  });
}

/** open(how): opens it after all, 'open' or 'attach'. */
async function settleElsewhere(session, found, open) {
  const answer = await askAboutElsewhere(elsewhereName(session), found);
  if (answer === 'messages') await showJsonlViewer(session);
  else if (answer) await open(answer);
}

if (typeof window !== 'undefined' && window.api?.onSessionsElsewhere) {
  window.api.onSessionsElsewhere(applySessionsElsewhere);
  window.addEventListener('load', () => {
    window.api.getSessionsElsewhere().then(applySessionsElsewhere).catch(() => {});
  });
}
if (typeof module !== 'undefined' && module.exports) module.exports = { settleElsewhere };
