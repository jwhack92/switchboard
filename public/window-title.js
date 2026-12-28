// window-title.js: the title of the window, by the session or the project it shows. With three
// windows the taskbar, Alt+Tab and "Move session to" all said "Switchboard".
//
// Main puts its own words for the program behind the name (app-build.js).
//
// Depends on globals: activeSessionId, sessionMap, openSessions (app.js),
// cleanDisplayName, shortProjectPath (utils.js); PinColors (pin-colors.js), projectViewer, selectedProject
// (projects-view.js), isViewShown (view-history.js),
// FolderPage (folder-page.js), ProjectsOverview (projects-overview.js), ChangesPage (changes-page.js), listedFolderName (sidebar.js)

const WINDOW_TITLE_END = ' \u2013 Switchboard';
const WINDOW_NAME_MAX = 60;

/** 'Mend the gate (work/harbor) – Switchboard', 'Harbor – Switchboard' for the page of a project, or 'Switchboard'. */
function windowTitleOf(session, project = null) {
  if (!session && !project) return 'Switchboard';
  const name = (session ? cleanDisplayName(typeof SessionChains === 'undefined' ? session.name || session.aiTitle || session.summary : SessionChains.titleOf(session)) || 'New session' : project.name).replace(/\s+/g, ' ').trim();
  const short = name.length > WINDOW_NAME_MAX ? `${name.slice(0, WINDOW_NAME_MAX).trim()}\u2026` : name;
  if (!session) return short + WINDOW_TITLE_END;
  const sign = typeof PinColors === 'undefined' ? '' : PinColors.signOf(session);
  const folder = session.projectPath ? ` (${shortProjectPath(session.projectPath)})` : '';
  return sign + short + folder + WINDOW_TITLE_END;
}

function showWindowTitle() {
  const session = activeSessionId && (sessionMap.get(activeSessionId) || openSessions.get(activeSessionId)?.session);
  globalThis.PinColors?.dressHeader(session);
  // The session of before is still the active one behind the page of a project.
  const folder = globalThis.FolderPage?.folderNow();
  const project = globalThis.ProjectsOverview?.isOpen() ? { name: 'Projects' } : folder ? { name: listedFolderName(folder) } : globalThis.ChangesPage?.isOpen() ? { name: 'Changes' } : isViewShown(projectViewer) ? selectedProject() : null;
  const title = windowTitleOf(project ? null : session, project);
  if (document.title !== title) document.title = title;
}

/** What a window is called in a menu: { id, title } as main lists it. */
function windowLabel({ id, title }) {
  const at = String(title || '').lastIndexOf(WINDOW_TITLE_END);
  return at > 0 ? title.slice(0, at) : `Window ${id}`;
}

if (typeof module !== 'undefined' && module.exports) module.exports = { windowTitleOf, windowLabel };
