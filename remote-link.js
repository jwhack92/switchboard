'use strict';
// Which sessions are connected to Remote Control, for every window. Claude Code
// has it in its status file (cli-status.js). With an older one, that does not,
// the window that owns a terminal reads it off the screen (public/remote-link.js
// says where). Here it is checked again and held on the session's record, so it
// ends with the session and moves with it to a new id (session-signals.js).
//
// The address comes from a program. Only a session at claude.ai is held, only
// what is held is opened, and it is never written to the log.

const { addressOf } = require('./public/remote-link');

/** What is held for the id in the status file. fromFile: the windows need not look at the screen. */
function remoteOfFile(remote) {
  return remote === null ? null : { address: /^session_/.test(remote) ? addressOf(`https://claude.ai/code/${remote}`) : null, cols: 0, fromFile: true };
}

/**
 * findSession(id): { id, session } of a live one, also by an id it had before.
 * fileKnows(session): whether its status file says it.
 */
function registerRemoteLink({ ipcMain, shell, registry, findSession, signals, fileKnows = () => false }) {
  ipcMain.handle('report-remote-link', (event, sessionId, remote) => {
    const { id, session } = findSession(sessionId);
    if (!session || !registry.isOwner(id, registry.windowIdOf(event))) return false;
    if (fileKnows(session)) return true;
    // cols: how wide the terminal was, for the window it moves to.
    signals.noteRemote(session, id, remote && typeof remote === 'object' ? { address: addressOf(remote.address), cols: Number(remote.cols) || 0 } : null);
    return true;
  });
  ipcMain.handle('open-remote-link', async (_event, sessionId) => {
    const { session } = findSession(sessionId);
    const address = !session?.exited && addressOf(session?.sig?.remote?.address);
    if (!address) return false;
    // Electron's reason can have the address in it.
    try { await shell.openExternal(address); return true; } catch { return false; }
  });
}

/** An address as the log may have it: only where it leads. A session printed it, and who has one of claude.ai can find that session. */
function forLog(url) {
  return /^https?:\/\/(?:[^/?#]*[.@])?claude\.ai(?=[:/?#]|$)/i.test(url) ? 'an address at claude.ai' : /^https?:\/\//i.test(url) && URL.canParse(url) ? `an address at ${new URL(url).host}` : 'no web address';
}

module.exports = { registerRemoteLink, remoteOfFile, forLog };
