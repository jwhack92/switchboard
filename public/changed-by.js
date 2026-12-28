// changed-by.js: which session changed which file, for the Changes view
// (git-changes-view.js).
//
//   createChangedBy({ projectId, folderPath, onChange })   what is known, and asks for it
//   reviewChanges({ projectId, folderPath, sessionId, paths })
//                                       opens the Changes view at the changes of a
//                                       session, or with paths at those of its last turn
//
// Main reads it out of the transcripts (changed-by.js in the root): it is what
// the sessions reported, so a file that a shell command changed is not in it.
// Asked while the view is on screen, and again when main says that one of the
// sessions changed something.
//
// Names come from transcripts and files: they are only ever set as text.
//
// Depends on globals: sessionMap (app.js), sessionFilesName (session-files.js),
// formatDate (utils.js), openSessionHere, closeCoveringViews (quick-switcher.js),
// selectProject (projects-view.js), gitTabState, setProjectGitView
// (project-git-view.js), gitChanges (git-changes-view.js), ChangesPage (changes-page.js).

const CHANGED_BY_NONE = 'No session known';
const CHANGED_BY_HINT = 'Known from what the sessions reported. What a shell command (Bash) changed is not known.';

/** The files of a list that belong to what is shown: 'all', 'session' (ever changed by it) or 'turn'. */
function changedByShown(changes, { show, sessionId }, by, listed) {
  if (show === 'session') return changes.filter((change) => (by?.get(change.path) || []).some((one) => one.sessionId === sessionId));
  if (show === 'turn') return changes.filter((change) => listed.has(change.path));
  return changes;
}

/**
 * [[session id or null, changes]]: each file with the session that changed it last. The groups are in
 * the order of the names, so that they stay where they are while the sessions work; null is the last.
 */
function changedByGroups(changes, by, nameOf) {
  const groups = new Map();
  for (const change of changes) {
    const id = by.get(change.path)?.[0]?.sessionId || null;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(change);
  }
  return [...groups].sort(([a], [b]) => (a === null) - (b === null) || nameOf(a).localeCompare(nameOf(b)) || (a < b ? -1 : 1));
}

function createChangedBy({ projectId, folderPath, onChange }) {
  let by = null;             // path -> [{ sessionId, ms }], the last one first; null: not known yet
  let listed = new Set();    // the files of the turn
  let error = '';
  let left = 0;
  let question = null;       // { head, files, paths }
  let key = '';
  let shown = false, due = false, again = true, asking = false, gone = false;

  async function ask() {
    if (!shown || !due || asking || gone || !question) return;
    asking = true;
    due = false;
    const missed = again;
    again = false;
    const got = await window.api.changedBy(projectId, folderPath, { ...question, again: missed }).catch((err) => ({ error: err.message }));
    asking = false;
    if (gone) return;
    error = got.ok ? '' : got.error || 'No answer';
    if (got.ok) {
      by = new Map(got.by);
      listed = new Set(got.listed);
      left = got.left;
    } else if (!by) by = new Map();
    onChange();
    ask(); // asked for meanwhile
  }

  return {
    /** The list as git gives it now, and the paths of a turn. Asks when another commit or file is in it. */
    update({ head, changes }, paths = []) {
      const files = changes.map(({ path, oldPath }) => ({ path, oldPath }));
      const now = JSON.stringify([head, files, paths]);
      if (now === key) return;
      key = now;
      question = { head, files, paths };
      due = true;
      ask();
    },
    /** Main says that a session changed files; more.again: it may have missed some. */
    touched(more) {
      due = true;
      if (more?.again) again = true;
      ask();
    },
    setShown(now) {
      if (now === shown || gone) return;
      shown = now;
      if (!now) { window.api.changedByView(document.hidden ? 'hidden' : 'closed').catch(() => {}); return; }
      due = again = true; // nothing was read meanwhile
      ask();
    },
    destroy() {
      if (shown) window.api.changedByView('closed').catch(() => {});
      gone = true;
    },
    get known() { return by; },
    get listed() { return listed; },
    get error() { return error; },
    /** The line above the list. */
    get hint() {
      if (error) return `Which session changed what cannot be told: ${error}`;
      return CHANGED_BY_HINT + (left ? ` ${left} ${left === 1 ? 'session was' : 'sessions were'} left out: only those used last are read.` : '');
    },
  };
}

const changedByAgo = (ms) => (ms ? ` (${formatDate(new Date(ms))})` : '');

/** The name of a session. A click opens it, unless it is not in the lists any more. what: said before the name. */
function changedByName(sessionId, className, what, title = '') {
  const session = sessionMap.get(sessionId);
  const el = document.createElement(session ? 'button' : 'span');
  el.className = className;
  el.textContent = sessionFilesName(sessionId);
  el.title = `${what} \u201c${el.textContent}\u201d${title}`;
  if (!session) return el;
  el.type = 'button';
  el.setAttribute('aria-label', `${what} \u201c${el.textContent}\u201d. Open the session`);
  el.title += '\nClick to open the session';
  el.addEventListener('click', () => openSessionHere(sessionMap.get(sessionId) || session));
  return el;
}

/**
 * "<name> +2" for one file: who changed it. Null when nobody is known, or the heading says it all.
 *   sessions  of createChangedBy().known; the first is the last one that changed it
 *   grouped   the row stands under the name of the first
 *   unfolded  Set of the paths whose other sessions are shown
 */
function changedByLine(change, sessions, { grouped = false, unfolded = new Set() } = {}) {
  if (!sessions?.length || (grouped && sessions.length === 1)) return null;
  const line = document.createElement('div');
  line.className = 'gd-by';
  const [last, ...others] = sessions;
  // No session has a tool that deletes a file: a shell command did it, or somebody else.
  const what = change.status === 'deleted' ? 'Before that, changed by' : 'Changed by';
  if (!grouped) {
    // A name below a changed file is of who changed it. Only the other case needs a word.
    if (change.status === 'deleted') {
      const said = document.createElement('span');
      said.className = 'gd-by-what';
      said.textContent = what;
      line.append(said);
    }
    line.append(changedByName(last.sessionId, 'gd-by-name', what, changedByAgo(last.ms)));
  }
  if (!others.length) return line;
  const more = document.createElement('button');
  more.type = 'button';
  more.className = 'gd-by-more';
  more.textContent = grouped ? `Also changed by ${others.length} more` : `+${others.length}`;
  more.title = `Before that, changed by ${others.map((one) => `\u201c${sessionFilesName(one.sessionId)}\u201d${changedByAgo(one.ms)}`).join(', ')}`;
  more.setAttribute('aria-label', `${others.length} more ${others.length === 1 ? 'session' : 'sessions'} changed ${change.path}`);
  const rest = document.createElement('div');
  rest.className = 'gd-by-rest';
  const fold = () => {
    const open = unfolded.has(change.path);
    more.setAttribute('aria-expanded', String(open));
    rest.replaceChildren(...(open ? others.map((one) => {
      const row = document.createElement('div');
      row.append(changedByName(one.sessionId, 'gd-by-name', 'Changed by', changedByAgo(one.ms)), changedByAgo(one.ms));
      return row;
    }) : []));
  };
  more.addEventListener('click', () => {
    if (!unfolded.delete(change.path)) unfolded.add(change.path);
    fold();
  });
  fold();
  line.append(more, rest);
  return line;
}

/** The heading of a group of files: the session's name, or that none is known. */
function changedByHeading(sessionId) {
  if (sessionId) return changedByName(sessionId, 'gd-by-group', 'Changed last by');
  const el = document.createElement('span');
  el.textContent = CHANGED_BY_NONE;
  el.title = CHANGED_BY_HINT;
  return el;
}

/**
 * Opens the changes of one session, or of its last turn: in the Git tab of the project, or for a folder of no project on
 * the page Changes. select: the file to show first, as git names it.
 */
function reviewChanges({ projectId, folderPath, sessionId, paths = null, select = null }) {
  const state = gitTabState(projectId);
  state.selectedRepo = folderPath;
  state.review = { folderPath, sessionId, paths, show: paths ? 'turn' : 'session', select };
  setProjectGitView(projectId, 'changes');
  if (ChangesPage.isFolder(projectId)) return void ChangesPage.open({ projectId, folderPath });
  closeCoveringViews({ focus: false });
  if (activeTab !== 'projects') document.querySelector('.sidebar-tab[data-tab="projects"]').click();
  selectProject(projectId, { tab: 'git' });
}

if (typeof window !== 'undefined' && window.api?.onChangedByTouched) {
  window.api.onChangedByTouched((more) => { if (gitChanges) gitChanges.view.touched(more); });
}
if (typeof module !== 'undefined' && module.exports) module.exports = { changedByShown, changedByGroups, createChangedBy };
