// kept-copies-note.js: the line in the status bar when copies of sessions were deleted, because
// they were over their limit (session-keep.js in main), or none may be. One window says it, once:
// the first that asks has it. It stays until it is clicked away, as the user may be out.
//
// Depends on globals: SessionKeep (session-keep.js), and when it runs: showStatusNote
// (status-note.js), viewHistory (view-history.js), closeCoveringViews (app.js),
// SettingsFind (settings-find.js).

(function () {
  'use strict';
  const { sizeText } = typeof window !== 'undefined' ? window.SessionKeep : require('./session-keep');
  const limitText = (gb) => (gb < 1 ? `${Math.round(gb * 1000)} MB` : `${gb} GB`);

  function noteText({ count, bytes, stuck, isComing, limitGb }) {
    if (isComing) return `Old copies of sessions will be deleted from the next start on: the space for them is full (${limitText(limitGb)}).`;
    const limit = `All copies may use ${limitText(limitGb)}`;
    if (!count) return `No space left for copies of sessions. ${limit}, and none may be deleted.`;
    // A narrow window shows only the beginning.
    const said = `Deleted ${count} old ${count === 1 ? 'copy of a session' : 'copies of sessions'} (${sizeText(bytes)}).`;
    return `${said} ${stuck ? `${limit}, and no other one may be deleted.` : `The ${count === 1 ? 'session stays' : 'sessions stay'}. ${limit}.`}`;
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { noteText };
  if (typeof window === 'undefined') return;

  const toSetting = () => viewHistory.during(() => {
    closeCoveringViews({ focus: false });
    return window.SettingsFind.show('sv-keep-copies');
  });
  const take = () => window.api.takeKeptCopiesNote().then((note) => {
    if (note) showStatusNote({ key: 'kept-copies', text: noteText(note), action: { label: 'Settings', run: toSetting } });
  }, () => {});
  window.api.onKeptCopiesNote(take);
  // The start of the app is when most of them go, and no page was there yet.
  document.addEventListener('DOMContentLoaded', take);
})();
