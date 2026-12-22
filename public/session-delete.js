// session-delete.js: "Delete for good…" in the menu of an archived session.
// Main looks and moves (session-delete.js in the root); this asks in between.
//
// Depends on globals: confirmDialog, alertDialog (dialogs.js), archivedName
// (archive-undo.js), FileBrowser (file-browser.js), showStatusNote (status-note.js),
// openSessions, loadProjects (app.js), dropUnopened (app.js)

const DELETED_NOTE_MS = 12000;

const recycleBin = () => (window.api.platform === 'win32' ? 'Recycle Bin' : 'Trash');

function deleteSessionQuestion(session, { bytes, usedMs }) {
  const used = new Date(usedMs).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  return `Delete “${archivedName(session)}”?\n\n${FileBrowser.formatBytes(bytes)}, last used ${used}.\n\n`
    + `The conversation, those of its agents and what Claude Code keeps to undo its changes go to the ${recycleBin()}. The files of your project stay as they are.`;
}

async function deleteSessionForGood(session) {
  // The record can get another id while the question is open.
  const asked = { ...session };
  const id = asked.sessionId;
  const failed = async (error) => { await alertDialog(error, { title: 'Not deleted' }); };
  try {
    const found = await window.api.lookAtSessionToDelete(id);
    if (found.error) { await failed(found.error); return; }
    if (!await confirmDialog(deleteSessionQuestion(asked, found), { title: 'Delete for good', confirm: 'Delete', danger: true })) return;
    const result = await window.api.deleteSession(id, found.usedMs);
    if (result.error) { await failed(result.error); return; }
    // Its terminal has ended, and there is nothing left to open again.
    if (openSessions.has(id)) dropUnopened(id);
    loadProjects();
    if (result.left.length) await alertDialog(`The ${recycleBin()} did not take all of it. These are still there:\n\n${result.left.join('\n')}`, { title: 'Not all of it was deleted' });
    else showStatusNote({ key: 'deleted', text: `Deleted “${archivedName(asked)}”. It is in the ${recycleBin()}.`, ms: DELETED_NOTE_MS });
  } catch (err) {
    await failed(err.message);
  }
}
