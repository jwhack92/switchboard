// Which name a session keeps when it has one from Switchboard and one from
// Claude Code (/title).

/**
 * The Claude Code title to store as the session's name, or null to leave the
 * name as it is. A transcript keeps its title for good, so only a title that
 * the last read did not have may replace a name: the others are older than it.
 *   session     the row just read
 *   prev        the cached row of the last read, or null
 *   storedName  the name in session_meta. Without a cached row it is the only
 *               record of what the user chose, so it stays. So it does when the
 *               row has no headHash: it is from before the title was cached.
 */
function titleToStore(session, prev, storedName) {
  if (!session.customTitle) return null;
  if (!storedName) return session.customTitle;
  return prev?.headHash && prev.customTitle !== session.customTitle ? session.customTitle : null;
}

module.exports = { titleToStore };
