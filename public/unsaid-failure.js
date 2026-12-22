// unsaid-failure.js: the net under every button. A call to main that rejects
// and that nobody catches was only written to the log: the user pressed a
// button and nothing happened. Here that is said, in the status bar.
//
// A place that knows what was asked for says it better (failure-note.js). This
// is for the ones that forgot, and for a rejection nobody thought of.
//
// Depends on globals: showStatusNote (status-note.js), showRaw, plainWords (plain-words.js)

const unsaidFailure = {
  // SQLite alone waits 5 s for its file before it gives up. Later than this it was not what the user did.
  FRESH_MS: 20000,
  actedAt: -Infinity,
};

/** The text for a rejection, or null when it is not a call to main, or nobody asked for it just now. */
function unsaidFailureText(reason, now, actedAt) {
  const message = String(reason?.message ?? reason ?? '');
  if (!/^Error invoking remote method '/.test(message) || now - actedAt > unsaidFailure.FRESH_MS) return null;
  const { text } = plainWords(message);
  return `What you just did may not have worked. ${text}`;
}

for (const type of ['pointerdown', 'keydown']) window.addEventListener(type, () => { unsaidFailure.actedAt = performance.now(); }, { capture: true, passive: true });
// It goes on to the log as before.
window.addEventListener('unhandledrejection', (e) => {
  const text = unsaidFailureText(e.reason, performance.now(), unsaidFailure.actedAt);
  // It stays until it is clicked away, and a second one takes its place.
  if (text) showStatusNote({ key: 'unsaid-failure', error: true, text, action: { label: 'Details', run: () => showRaw(e.reason.message) } });
});
