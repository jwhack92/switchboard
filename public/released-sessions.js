// released-sessions.js: the row of a session whose window has closed.
//
// A session without a transcript yet has a row only in the window that started
// it. When that window closes the session runs on, and no other window had
// anything to click: it could be neither used nor stopped. So a window that
// does not know a session that was let go gives it a row.
//
// A page that loads, a new window or one that is loaded again, has not heard of
// those before it: it asks once, when it has its lists.
//
// Depends on globals: sessionMap, pendingSessions, encodeProjectPath, loadProjects (app.js)

async function listReleasedSession(sessionId) {
  if (sessionMap.has(sessionId)) return;
  const meta = await window.api.getSessionMeta(sessionId).catch(() => null);
  // Null: it has ended, which lets go of a session too.
  if (!meta || meta.exited || meta.ownerWindowId != null || sessionMap.has(meta.sessionId)) return;
  // Main lists plain terminals itself.
  if (!meta.isPlainTerminal) {
    const { projectPath } = meta;
    const now = new Date().toISOString();
    const session = { sessionId: meta.sessionId, projectPath, summary: 'New session', firstPrompt: '', messageCount: 0, modified: now, created: now };
    sessionMap.set(session.sessionId, session);
    // loadProjects drops this once there is a transcript.
    pendingSessions.set(session.sessionId, { session, projectPath, folder: encodeProjectPath(projectPath) });
  }
  loadProjects();
}

/** Those that were let go before this page was there. */
async function listReleasedSessions() {
  const running = await window.api.getActiveSessions().catch(() => []);
  for (const sessionId of running) await listReleasedSession(sessionId);
}
