// window-title.js: the title of the window, by the session it shows. With three
// windows the taskbar, Alt+Tab and "Move session to" all said "Switchboard".
//
// Main puts its own words for the program behind the name (app-build.js).
//
// Depends on globals: activeSessionId, sessionMap, openSessions (app.js),
// cleanDisplayName, shortProjectPath (utils.js)

const WINDOW_TITLE_END = ' \u2013 Switchboard';
const WINDOW_NAME_MAX = 60;

/** 'Mend the gate (work/harbor) – Switchboard', or 'Switchboard' without a session. */
function windowTitleOf(session) {
  if (!session) return 'Switchboard';
  const name = (cleanDisplayName(typeof SessionChains === 'undefined' ? session.name || session.aiTitle || session.summary : SessionChains.titleOf(session)) || 'New session').replace(/\s+/g, ' ').trim();
  const short = name.length > WINDOW_NAME_MAX ? `${name.slice(0, WINDOW_NAME_MAX).trim()}\u2026` : name;
  const folder = session.projectPath ? ` (${shortProjectPath(session.projectPath)})` : '';
  return short + folder + WINDOW_TITLE_END;
}

function showWindowTitle() {
  const session = activeSessionId && (sessionMap.get(activeSessionId) || openSessions.get(activeSessionId)?.session);
  const title = windowTitleOf(session);
  if (document.title !== title) document.title = title;
}

/** What a window is called in a menu: { id, title } as main lists it. */
function windowLabel({ id, title }) {
  const at = String(title || '').lastIndexOf(WINDOW_TITLE_END);
  return at > 0 ? title.slice(0, at) : `Window ${id}`;
}

if (typeof module !== 'undefined' && module.exports) module.exports = { windowTitleOf, windowLabel };
