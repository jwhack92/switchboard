// The "waiting" chip: a session asked something and has no answer yet.
//
// The "needs you" highlight (attentionSessions, app.js) goes as soon as the user
// looks at the session. This stays until he answers. main keeps the list
// (session-waiting.js) and sends all of it to every window at each change.
// Loaded before sidebar.js and projects-view.js, which put the chip on their rows.

const waitingSessions = new Set();
const WAITING_TITLE = 'Asked you something and has no answer yet';

/** Always in the row and empty when nothing is wanted (CSS hides it), so it can be filled in place. */
function fillWaitingChip(chip, sessionId) {
  const waits = waitingSessions.has(sessionId);
  chip.textContent = waits ? 'waiting' : '';
  chip.title = waits ? WAITING_TITLE : '';
  return chip;
}

function buildWaitingChip(sessionId) {
  const chip = document.createElement('span');
  chip.className = 'waiting-chip';
  return fillWaitingChip(chip, sessionId);
}

function applyWaitingSessions(ids) {
  waitingSessions.clear();
  for (const id of ids || []) waitingSessions.add(id);
  document.querySelectorAll('.waiting-chip').forEach((chip) => {
    fillWaitingChip(chip, chip.closest('[data-session-id]')?.dataset.sessionId);
  });
  // It reads what app.js makes, and main can send this before that has loaded.
  if (typeof activePtyIds !== 'undefined') updateProjectStatusDots();
}

window.api.onWaitingSessions(applyWaitingSessions);
// A window that opens or reloads while a question is open.
window.addEventListener('load', () => {
  window.api.getWaitingSessions().then(applyWaitingSessions).catch(() => {});
});
