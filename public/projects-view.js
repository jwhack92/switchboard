// --- Projects tab (v2) ---
// A project is a piece of work with a folder on disk (main: projects.js).
// The Projects tab is not another session tree. The sidebar lists projects,
// nothing else. Selecting one opens its workspace in the main area:
//
//   Overview  — header, then tracks as cards beside the plan, todos
//               and folders. Settings is a second tab of the same page.
//   Working   — opening one of its sessions keeps you in the project: a slim
//               strip on top, then tracks | sessions | terminal side by side.
//
// Right-click works on a project, a track and a session.
//
// FORK NOTE — one CLI. Upstream offers Claude or Codex wherever a session is
// started or a track picks a CLI. This fork registers only the Claude harness
// (harnesses/index.js:29), so every Codex branch is gone rather than carried
// as a dead option: cliIcon, the pane row's is-codex class, the
// track card's CLI chip, the plan/todo Start rows, the New session menu and
// the track menu's CLI submenu. What is KEPT is the shape — startItemRows and
// newSessionItems still return a LIST of CLI rows, and `runtime` is still
// passed through in launch options — so a second harness is another entry,
// not a rewrite of every caller.
//
// This fork has no `runtime` column on a session row (harnesses/index.js:14,
// db.js:48 session_cache), and after the strip above nothing here reads one.
// `session.type === 'terminal'` IS carried by this fork (app.js:409,
// sidebar.js:752, main.js:1530) and is read as upstream reads it.
//
// --- What this file needs from elsewhere ---
//
// app.js globals: projectsContent (#projects-content), cachedProjectTree,
//   cachedProjectTreeAll, activeTab, activeSessionId, activePtyIds,
//   openSessions, sessionMap, sessionBusyState, attentionSessions,
//   responseReadySessions, showArchived, searchMatchIds, searchInput,
//   searchTitlesOnly, gridViewActive, visibleSessionCount, placeholder,
//   terminalArea, terminalHeader, jsonlViewer, loadProjects, refreshSidebar,
//   launchNewSession, openSession, showSession, setActiveSession,
//   pollActiveSessions, hideAllViewers, fitAndScroll, sessionEventTime,
//   isDismissibleSession, dismissSession, clearUnread, markUnread,
//   confirmAndStopSession, showJsonlViewer, showResumeSessionDialog,
//   stopSessionForArchive, stopSessionPlain
// session-chains.js: SessionChains; utils.js: escapeHtml, formatDate, shortProjectPath
// icons.js: ICONS.claude, ICONS.terminal, ICONS.archive, ICONS.gear,
//   ICONS.launchConfig, ICONS.markRead, ICONS.markUnread
// sidebar.js: isSessionRunning
// task-runner.js: showTaskPopover, closeTaskPopover, tasksByPath, activeTaskView
// dialogs.js: showNewSessionDialog, launchTerminalSession, forkSession,
//   resolveDefaultSessionOptions
// jsonl-viewer.js: renderJsonlText
// viewer-panel.js: ViewerPanel
// plan-parser.js: parsePlan, parseTodos
// project-slug.js: ProjectSlug
// snooze.js: projectSnoozed, projectWokeAt, nextWakeDelayMs,
//   resolveSnoozePresets, snoozeWakeDescription, toLocalInputValue
// schedules.js: schedulesForProject, projectScheduleItems,
//   showScheduleDialog, scheduleChipHtml
// project-git-view.js: renderProjectGitWorkspace,
//   renderProjectGitTab, projectGitView
// file-actions.js: bindFileEntryMenu,
//   remapFileActionPath, remapFileActionRelative
// vendor: morphdom
// DOM, which must exist before this script runs: #project-viewer,
//   #project-strip, #project-panes (all read into consts below) and,
//   optionally, #pane-resize-handle.
//
// --- What this file hands back ---
//
// hideProjectChrome, showProjectHome, leaveProjectViews, refreshProjectViews,
// updateProjectStatusDots, onSessionShown, onTaskLogShown,
// rekeyProjectSessionState, forgetProjectSessionState, dedupTree,
// injectPendingIntoTree, removeSessionFromTrees, treeTaskPaths,
// renderProjectList, selectProject, sessionMoveItems, projectRootLabel,
// projectFolderMode, updateProjectTaskIndicators, taskPseudoProject,
// findTreeProject, showContextMenu, showPromptDialog, showNewProjectDialog,
// applyProjectFileAction

let openProjectPopover = null;
let openCtxMenu = null;
let submenuTimer = 0; // the pointer rests on another row (buildMenu)

const projectsUi = {
  selectedProjectId: sessionStorage.getItem('projects.selected') || null,
  // Each project owns its runtime-only navigation state. Nothing here is
  // persisted: projects start on their Overview tab after an app restart.
  navigationByProject: new Map(), // projectId → { tab, mode, sessionId }
  trackByProject: (() => { try { return JSON.parse(sessionStorage.getItem('projects.track') || '{}'); } catch { return {}; } })(),
  groupBy: (() => { try { return JSON.parse(sessionStorage.getItem('projects.groupBy') || '{}'); } catch { return {}; } })(),
  expandedLists: {},
  sessionSearchByProject: new Map(),
  lastStateKey: '',
  working: false,
  doneOpen: false,
  snoozedOpen: false,
  // Ids of the projects the list last showed as snoozed. The session poll
  // compares against it to notice a snoozed project raising its hand.
  snoozedKey: '',
  // 'pane:<projectId>' or 'card:<projectId>:<trackKey>' → true while its archived list is open
  archivedOpen: (() => { try { return JSON.parse(sessionStorage.getItem('projects.archivedOpen') || '{}'); } catch { return {}; } })(),
  files: new Map(), // `${projectId}:${name}` → { content, at }
  git: new Map(), // projectId → { at, byPath } from get-project-git-status
  paneShows: '', // `${projectId}:${sessionId}` whose row the pane was scrolled to
  allTodos: new Set(), // ids of the projects whose card lists every open todo
  paneWidth: null, // working-mode session pane width in px; also kept in the global setting projectPaneWidth
};

function sessionIsBusy(sessionId) {
  return typeof sessionBusyState !== 'undefined' && sessionBusyState.get(sessionId) === true;
}

function saveProjectsUi() {
  if (projectsUi.selectedProjectId) sessionStorage.setItem('projects.selected', projectsUi.selectedProjectId);
  else sessionStorage.removeItem('projects.selected');
  // Tab selection belongs to each project and intentionally resets on restart.
  sessionStorage.removeItem('projects.tab');
  sessionStorage.setItem('projects.track', JSON.stringify(projectsUi.trackByProject));
  sessionStorage.setItem('projects.groupBy', JSON.stringify(projectsUi.groupBy));
  sessionStorage.setItem('projects.archivedOpen', JSON.stringify(projectsUi.archivedOpen));
}

const PROJECT_WORKSPACE_TABS = new Set(['overview', 'plan', 'files', 'git', 'settings']);

function projectTab(projectOrId = projectsUi.selectedProjectId) {
  const projectId = typeof projectOrId === 'string' ? projectOrId : projectOrId?.id;
  return projectNavigation(projectId).tab;
}

function setProjectTab(projectOrId, tab) {
  const projectId = typeof projectOrId === 'string' ? projectOrId : projectOrId?.id;
  if (!projectId || !PROJECT_WORKSPACE_TABS.has(tab)) return;
  projectNavigation(projectId).tab = tab;
}

function projectNavigation(projectOrId = projectsUi.selectedProjectId) {
  const projectId = typeof projectOrId === 'string' ? projectOrId : projectOrId?.id;
  if (!projectId) return { tab: 'overview', mode: 'overview', sessionId: null };
  if (!projectsUi.navigationByProject.has(projectId)) {
    projectsUi.navigationByProject.set(projectId, { tab: 'overview', mode: 'overview', sessionId: null });
  }
  return projectsUi.navigationByProject.get(projectId);
}

function rememberProjectOverview(projectOrId) {
  const state = projectNavigation(projectOrId);
  state.mode = 'overview';
  state.sessionId = null;
}

function rememberProjectSession(projectOrId, sessionId) {
  if (!sessionId) return;
  const state = projectNavigation(projectOrId);
  state.mode = 'session';
  state.sessionId = sessionId;
}

/** Keep remembered sessions valid when a newly launched/forked CLI gets its real id. */
function rekeyProjectSessionState(oldId, newId) {
  if (!oldId || !newId || oldId === newId) return;
  for (const state of projectsUi.navigationByProject.values()) {
    if (state.sessionId === oldId) state.sessionId = newId;
  }
}

/** A destroyed terminal cannot be restored as a project's selected session. */
function forgetProjectSessionState(sessionId) {
  for (const state of projectsUi.navigationByProject.values()) {
    if (state.sessionId !== sessionId) continue;
    state.mode = 'overview';
    state.sessionId = null;
  }
}

const projectViewer = document.getElementById('project-viewer');
const projectStrip = document.getElementById('project-strip');
const projectPanes = document.getElementById('project-panes');
const mainEl = document.getElementById('main');

// --- Icons (stroke SVG, 24 grid) ---

const PICONS = {
  refresh: (s = 14) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 7v5h-5"/><path d="M4 17v-5h5"/><path d="M6.1 7a7 7 0 0 1 11.6-2L20 8M4 16l2.3 3A7 7 0 0 0 17.9 17"/></svg>`,
  plus: (s = 14) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14"/><path d="M5 12h14"/></svg>`,
  chevronDown: (s = 11) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>`,
  chevronRight: (s = 11) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6"/></svg>`,
  back: (s = 13) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>`,
  dots: (s = 14) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>`,
  play: (s = 12) => `<svg width="${s}" height="${s}" viewBox="0 0 16 16" fill="currentColor"><path d="M4 2.8a1 1 0 0 1 1.52-.85l8 5.2a1 1 0 0 1 0 1.7l-8 5.2A1 1 0 0 1 4 13.2V2.8Z"/></svg>`,
  folder: (s = 12) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>`,
  file: (s = 12) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/></svg>`,
  branch: (s = 12) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3v12"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/></svg>`,
  pencil: (s = 14) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>`,
  check: (s = 14) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>`,
  trash: (s = 14) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/></svg>`,
  open: (s = 14) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>`,
  fork: (s = 14) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 3h5v5"/><path d="M8 3H3v5"/><path d="M21 3l-7.5 7.5a5 5 0 0 0-1.5 3.5v7"/><path d="M3 3l7.5 7.5a5 5 0 0 1 1.5 3.5v1"/></svg>`,
  messages: (s = 14) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 9a2 2 0 0 1-2 2H6l-4 4V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2z"/></svg>`,
  // The app's own archive glyph, so this view matches the Sessions tab.
  archive: (s = 14) => ICONS.archive(s),
  list: (s = 14) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h16"/><path d="M4 12h10"/><path d="M4 18h7"/></svg>`,
  clock: (s = 14) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2"/></svg>`,
  terminal: (s = 14) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m4 17 6-6-6-6"/><path d="M12 19h8"/></svg>`,
  search: (s = 13) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>`,
  x: (s = 12) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>`,
};

function cliIcon(session, size = 14) {
  if (session.type === 'terminal') return ICONS.terminal(size);
  return ICONS.claude(size);
}

// --- Tree helpers ---

function currentProjectTree() {
  return (searchMatchIds !== null || showArchived) ? cachedProjectTreeAll : cachedProjectTree;
}

function findTreeProject(id) {
  if (!id) return null;
  for (const tree of [cachedProjectTree, cachedProjectTreeAll]) {
    const found = (tree?.projects || []).find(p => p.id === id);
    if (found) return found;
  }
  return null;
}

function selectedProject() {
  return findTreeProject(projectsUi.selectedProjectId);
}

/**
 * Archived sessions of a project, or of one of its tracks ('general' for
 * none). They come from the full tree, since the working tree leaves them out.
 */
function archivedSessionsOf(project, trackKey = null) {
  const full = (cachedProjectTreeAll?.projects || []).find(p => p.id === project.id) || project;
  let list;
  if (trackKey === null) list = [...(full.sessions || []), ...(full.tracks || []).flatMap(t => t.sessions || [])];
  else if (trackKey === 'general') list = full.sessions || [];
  else list = (full.tracks || []).find(t => t.id === trackKey)?.sessions || [];
  return list.filter(s => s.archived).sort((a, b) => sessionEventTime(b) - sessionEventTime(a));
}

/** The closed-by-default "Archived · N" section: a hairline, a toggle line, and the dimmed rows when open. */
function buildArchivedSection(project, sessions, key, { showTrack, rowClass }) {
  const wrap = document.createElement('div');
  wrap.className = 'archived-sec';
  const open = !!projectsUi.archivedOpen[key];
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'archived-toggle' + (open ? ' open' : '');
  toggle.innerHTML = `${PICONS.chevronRight(9)}<span>Archived</span><b>${sessions.length}</b>`;
  toggle.onclick = () => {
    if (open) delete projectsUi.archivedOpen[key]; else projectsUi.archivedOpen[key] = true;
    saveProjectsUi();
    refreshProjectViews({ reason: 'sessions' });
  };
  wrap.appendChild(toggle);
  if (open) for (const s of sessions) wrap.appendChild(buildSessionRow(project, s, { showTrack, className: rowClass }));
  return wrap;
}

function projectSessionsAll(project) {
  const all = [...(project.sessions || [])];
  for (const track of project.tracks || []) all.push(...(track.sessions || []));
  return all;
}

function pathBasename(p) {
  const parts = String(p || '').split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || p;
}

function isPathInside(child, root) {
  if (!child || !root) return false;
  [child, root] = [samePathKey(child), samePathKey(root)];
  if (child === root) return true;
  return child.startsWith(root + '/') || child.startsWith(root + '\\');
}

/**
 * Label for a Folder (Sessions tab) whose path sits under a project's root:
 * "<project name> · <relative path>". Null for every other folder.
 */
function projectRootLabel(projectPath) {
  for (const project of cachedProjectTreeAll?.projects || []) {
    if (!isPathInside(projectPath, project.root)) continue;
    if (samePathKey(projectPath) === samePathKey(project.root)) return project.name;
    return `${project.name} · ${projectPath.slice(project.root.length + 1)}`;
  }
  return null;
}

/** 'in-place' or 'worktree' for a folder some project attached, else null. */
function projectFolderMode(projectPath) {
  for (const project of cachedProjectTreeAll?.projects || []) {
    const folder = (project.folders || []).find(f => samePathKey(f.path) === samePathKey(projectPath));
    if (folder) return folder.mode;
  }
  return null;
}

/** The branch a project's worktrees use, for labels. */
function projectBranchName(project) {
  return project.sharedBranch === false ? null : (project.branchName || project.slug);
}

/** Project a session belongs to: explicit id first, then its folder's location. */
function projectForSession(session) {
  if (!session) return null;
  if (session.projectId) {
    const explicit = findTreeProject(session.projectId);
    if (explicit) return { project: explicit, byCwd: false };
  }
  for (const project of cachedProjectTreeAll?.projects || []) {
    if (isPathInside(session.projectPath, project.root)) return { project, byCwd: true };
  }
  return null;
}

// Both trees must reference the same session objects as the Sessions tab, so
// a pin, rename or exit changes every view at once.
function dedupTree(tree) {
  for (const project of tree?.projects || []) {
    const lists = [project.sessions, ...(project.tracks || []).map(t => t.sessions)];
    for (const list of lists) {
      for (let i = 0; i < list.length; i++) {
        const s = list[i];
        if (sessionMap.has(s.sessionId)) {
          Object.assign(sessionMap.get(s.sessionId), s);
          list[i] = sessionMap.get(s.sessionId);
        } else {
          sessionMap.set(s.sessionId, s);
        }
      }
    }
  }
}

/** A just-launched session has no transcript yet; show it under its project now. */
function injectPendingIntoTree(session) {
  if (!session?.projectId) return;
  for (const tree of [cachedProjectTree, cachedProjectTreeAll]) {
    const project = (tree?.projects || []).find(p => p.id === session.projectId);
    if (!project) continue;
    const track = session.trackId ? (project.tracks || []).find(t => t.id === session.trackId) : null;
    const list = track ? track.sessions : project.sessions;
    if (!list.some(s => s.sessionId === session.sessionId)) list.unshift(session);
  }
}

function removeSessionFromTrees(sessionId) {
  for (const tree of [cachedProjectTree, cachedProjectTreeAll]) {
    for (const project of tree?.projects || []) {
      project.sessions = project.sessions.filter(s => s.sessionId !== sessionId);
      for (const track of project.tracks || []) {
        track.sessions = track.sessions.filter(s => s.sessionId !== sessionId);
      }
    }
  }
}

/** Every path the task runner should know about for the tree's projects. */
function treeTaskPaths(tree) {
  const paths = new Set();
  for (const project of tree?.projects || []) {
    paths.add(project.root);
    for (const folder of project.folders || []) paths.add(folder.path);
  }
  return [...paths];
}

/** The launch target a project's or track's New session button hands to the popover. */
function launchTargetFor(project, track = null) {
  return {
    projectPath: track?.cwd || project.defaultCwd || project.root,
    projectId: project.id,
    trackId: track?.id || null,
    projectName: project.name,
  };
}

/**
 * A stand-in "project" for the task runner that carries every task from every
 * attached folder plus the project root. Each task remembers the folder it
 * came from so start/stop/log target the right one.
 */
function taskPseudoProject(project) {
  const paths = [project.root, ...(project.folders || []).map(f => f.path)];
  const unique = [...new Set(paths)];
  const contributing = unique.filter(p => (tasksByPath.get(p)?.tasks || []).length);
  const multi = contributing.length > 1;
  const tasks = [];
  let taskError = null;
  let hasTaskFile = false;
  for (const p of unique) {
    const entry = tasksByPath.get(p);
    if (!entry) continue;
    if (entry.error && !taskError) taskError = `${pathBasename(p)}: ${entry.error}`;
    if (entry.hasTaskFile) hasTaskFile = true;
    for (const task of entry.tasks || []) {
      tasks.push({ ...task, projectPath: p, groupLabel: multi ? pathBasename(p) : null });
    }
  }
  return { id: project.id, projectPath: project.root, projectPaths: unique, tasks, taskError, hasTaskFile };
}

function runningTasksFor(project) {
  return taskPseudoProject(project).tasks.filter(t => t.run?.running).length;
}

/** The button for the tasks of tasks.json: there while there are any, or one of the files cannot be read. */
function taskButtonHtml(project, id, small = false) {
  const { tasks, taskError, projectPaths } = taskPseudoProject(project);
  const running = tasks.filter(t => t.run?.running).length;
  return `<button type="button" class="ws-btn${small ? ' ws-btn--sm' : ''} project-task-btn" id="${id}" title="Tasks" data-project-id="${project.id}" data-project-path="${escapeHtml(project.root)}" data-project-paths="${escapeHtml(projectPaths.join('\n'))}" ${tasks.length || taskError ? '' : 'hidden'}>${PICONS.play(small ? 11 : 12)}<span>Tasks</span><span class="project-task-count ws-badge" ${running ? '' : 'style="display:none"'}>${running || ''}</span></button>`;
}

/** A track's +: straight to its CLI when it has one, else the shared Project View menu. */
async function launchFromTrack(project, track, anchor) {
  const target = launchTargetFor(project, track);
  if (track?.cli) {
    const options = await resolveDefaultSessionOptions(target);
    options.runtime = track.cli;
    launchNewSession(target, options);
    return;
  }
  showNewSessionMenu(project, track, anchor);
}

// --- Identity ---

function projectHue(id) {
  let h = 0;
  for (let i = 0; i < String(id).length; i++) h = (h * 31 + String(id).charCodeAt(i)) >>> 0;
  return h % 360;
}

function projectInitials(name) {
  // Only words that start with a letter or digit count, so "Organization & SSO"
  // is OS and not O&. Hyphens and underscores separate words too.
  const words = String(name || '').trim().split(/[\s_-]+/).filter(w => /^[\p{L}\p{N}]/u.test(w));
  if (!words.length) return '?';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

function markHtml(project, size = 28, extraClass = '') {
  const h = projectHue(project.id);
  const fontSize = Math.round(size * 0.4);
  return `<span class="proj-mark ${extraClass}" style="width:${size}px;height:${size}px;font-size:${fontSize}px;background:hsla(${h},70%,60%,0.18);color:hsl(${h} 80% var(--c-hue-light));">${escapeHtml(projectInitials(project.name))}</span>`;
}

/**
 * One color per track, spread around the wheel from the project's own hue so
 * two tracks in a project never share one. General is grey.
 */
function trackColors(project, track) {
  if (!track) return { fg: 'var(--c-quiet-71b)', bg: 'rgb(var(--c-veil) / 0.08)' };
  const index = Math.max(0, (project.tracks || []).findIndex(t => t.id === track.id));
  const h = Math.round((projectHue(project.id) + 40 + index * 137.5) % 360);
  return { fg: `hsl(${h} 78% var(--c-hue-light))`, bg: `hsla(${h},70%,60%,0.16)` };
}

function trackTagHtml(project, track) {
  const c = trackColors(project, track);
  return `<span class="pane-tag" style="color:${c.fg};background:${c.bg}">${escapeHtml(track ? track.name : 'General')}</span>`;
}

function sessionTitle(session) {
  return (SessionChains.nameOf(session) || 'New session') + SessionChains.partText(session); // here every part has a row
}

/**
 * Archive or unarchive a session. Archiving a live session asks, unless it rests
 * (archive-undo.js), then stops it first; a session that has not ended, or whose stop failed, is left as it is.
 */
async function toggleArchiveSession(session) {
  const newVal = session.archived ? 0 : 1;
  // As it is in the question. The record itself gets another id when its
  // terminal moves on to a new conversation while the box is open; that one is
  // then neither stopped nor archived.
  const asked = { ...session };
  const id = asked.sessionId;
  const asks = newVal && activePtyIds.has(id) && archiveAsks(asked);
  if (asks) {
    const question = archiveRunningQuestion(session);
    if (!await confirmDialog(question.message, question)) return;
  }
  const onScreen = activeSessionId === id;
  let stopped = false;
  // Asked again: it can have ended while the box was open.
  if (newVal && activePtyIds.has(id)) {
    const stop = async (how) => typeof stopSessionForArchive === 'function' && await stopSessionForArchive(id, how);
    let found = ''; // main knew of something to lose (stop-rest.js)
    let mayArchive = await stop(asks ? {} : { atRest: true, onRefused: (why) => { found = why; } });
    if (found) {
      const question = archiveRunningQuestion(session, found);
      if (!await confirmDialog(question.message, question)) return;
      mayArchive = await stop();
    }
    pollActiveSessions();
    if (!mayArchive) {
      globalThis.sayFailure?.(`“${archivedName(asked)}” was not archived, because it did not stop`, '', ARCHIVE_NEXT);
      return;
    }
    stopped = true;
  }
  try { await window.api.archiveSession(id, newVal, window.SessionChains?.ownRows(id)); } catch (err) {
    globalThis.sayFailure?.(`“${archivedName(asked)}” was not ${newVal ? 'archived' : 'unarchived'}`, err, stopped ? 'It was stopped. Nothing of the conversation is lost. Archive it again.' : 'Try it again.');
    return;
  }
  // Else its error would come back at once under "Not listed here".
  if (newVal && typeof dismissAlarm === 'function') dismissAlarm(id);
  if (session.sessionId === id) session.archived = newVal;
  loadProjects();
  if (newVal) noteArchived([asked], { stopped: stopped ? [asked] : [], shown: stopped && onScreen ? asked : null });
}

/** The J row: title over one meta line (dot, track label, CLI, age, size). */
function buildSessionRow(project, session, { showTrack = true, className = 'pane-session' } = {}) {
  const row = document.createElement('div');
  const id = session.sessionId;
  // The same state classes the Sessions tab uses, so the two rows read alike.
  const needsYou = typeof stateForSession === 'function' ? stateForSession(session).state === 'attention' : (typeof attentionSessions !== 'undefined' && attentionSessions.has(id));
  const working = typeof stateForSession === 'function' ? ['running', 'long'].includes(stateForSession(session).state) : (typeof sessionBusyState !== 'undefined' && sessionBusyState.get(id) === true);
  const stateClasses = [
    isSessionRunning(id) ? 'running' : '',
    needsYou ? 'needs-attention' : '',
    typeof responseReadySessions !== 'undefined' && responseReadySessions.has(id) && !isSessionSetAside(id) ? 'response-ready' : '',
    working ? 'cli-busy' : '',
  ].filter(Boolean).join(' ');
  row.className = className + (id === activeSessionId ? ' here' : '') + (stateClasses ? ' ' + stateClasses : '');
  row.dataset.sessionId = id;
  const state = sessionState(session);
  const track = session.trackId ? (project.tracks || []).find(t => t.id === session.trackId) : null;
  const parts = [];
  parts.push(`<span class="session-status-dot pane-dot${state === 'running' ? ' running' : ''}${state === 'attention' ? ' needs-attention' : ''}${state === 'error' ? ' error' : ''}"></span>`);
  if (!track && session.formerTrackName) {
    parts.push(`<span class="pane-tag" title="Previously in a deleted track">Formerly: ${escapeHtml(session.formerTrackName)}</span>`);
  } else if (showTrack && track) parts.push(trackTagHtml(project, track));
  // Started by a scheduled task: which one, and when it fired.
  if (session.scheduleId && typeof scheduleChipHtml === 'function') parts.push(scheduleChipHtml(session));
  // Only what is no session of Claude has a mark: on every row it told nothing apart.
  if (session.type === 'terminal') parts.push(`<span class="pane-cli-icon is-terminal" title="Terminal">${cliIcon(session, 12)}</span>`);
  // Ultracode on: the bolt the Sessions tab shows (ctx-handoff.js). Always in
  // the row and empty otherwise, so it can be filled in place between renders.
  const bolt = typeof handoffBoltState === 'function' ? handoffBoltState(id) : null;
  parts.push(`<span class="handoff-bolt"${bolt ? ` title="${escapeHtml(bolt.title)}"` : ''}>${bolt ? bolt.html : ''}</span>`);
  // The last message's time, the same as the Sessions tab. A session with no
  // transcript yet shows when it started.
  parts.push(`<span>${escapeHtml(formatDate(new Date(session.modified || sessionEventTime(session))))}</span>`);
  row.innerHTML = `<span class="pane-title">${escapeHtml(sessionTitle(session))}</span><span class="pane-meta">${parts.join('')}</span>`;
  row.querySelector('.pane-meta').append(buildElsewhereChip(id));
  // The title and not the row: the row holds a button of its own.
  pressable(row.querySelector('.pane-title'));
  if (id === activeSessionId) row.querySelector('.pane-title').setAttribute('aria-current', 'true');
  const pill = buildSessionPill();
  fillAlarmPill(pill, stateForSession(session));
  row.querySelector('.pane-meta').append(pill);
  // A floating button, shown on hover: dismiss a session that never started
  // (nothing to archive), otherwise archive or unarchive.
  const dismissible = typeof isDismissibleSession === 'function' && isDismissibleSession(id);
  if (dismissible || session.type !== 'terminal') {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pane-row-archive';
    btn.title = dismissible ? 'Dismiss' : (session.archived ? 'Unarchive' : 'Archive');
    btn.innerHTML = dismissible ? PICONS.x(12) : PICONS.archive(12);
    btn.onclick = (e) => { e.stopPropagation(); if (dismissible) dismissSession(id); else toggleArchiveSession(session); };
    row.appendChild(btn);
  }
  row.onclick = () => openFromRow(session);
  row.oncontextmenu = (e) => {
    e.preventDefault();
    e.stopPropagation();
    const at = { x: e.clientX, y: e.clientY };
    showContextMenu(sessionMenuItems(session, at), at);
  };
  return row;
}

// --- Status ---

/** A session row's state: an alarm, else 'running' while its terminal is alive. */
function sessionState(session) {
  const { state, alarm } = stateForSession(session);
  if (alarm) return state;
  if (state === 'aside') return '';
  return isSessionRunning(session.sessionId) ? 'running' : '';
}

/** What a session is doing, for the roll-up dot: one of SessionState.STATE_ORDER, or ''. */
function sessionActivity(session) {
  return stateForSession(session).state;
}

const GROUP_STATE_ORDER = SessionState.STATE_ORDER;
const GROUP_STATE_LABEL = { error: 'Error', long: 'Long turn', running: 'Working', ready: 'Finished, not read yet', attention: 'Needs you', idle: 'Idle', aside: 'Set aside', woke: 'Back again' };
// Every class a project dot can carry: the session states plus the woke marker.
const PROJECT_DOT_STATES = [...GROUP_STATE_ORDER, 'woke'];

/**
 * The dot on a project row. A project back from snooze shows violet ahead of
 * everything else: opening it clears the marker at once, and the session
 * state shows from then on. The marker comes from the stored wake time, so
 * it survives a restart.
 */
function projectDotState(project) {
  if (projectWokeAt(project, Date.now())) return 'woke';
  return groupState(projectSessionsAll(project));
}

/** The strongest state among these sessions: error, then needs-you, then long turn, working, unread. */
function groupState(sessions) {
  let best = '';
  for (const s of sessions) {
    const st = sessionActivity(s);
    if (st === 'error') return 'error';
    if (st && (!best || GROUP_STATE_ORDER.indexOf(st) < GROUP_STATE_ORDER.indexOf(best))) best = st;
  }
  return best;
}

const callsForUser = (session) => ['error', 'attention'].includes(sessionActivity(session));

/** Whether any of them is in this state, though a stronger one may head the group. */
function groupHas(sessions, state) {
  return sessions.some((s) => sessionActivity(s) === state);
}

function stateDot(state, extraClass = '') {
  const label = GROUP_STATE_LABEL[state] || '';
  return `<span class="proj-dot ${state} ${extraClass}"${label ? ` title="${label}"` : ''}></span>`;
}

function applyProjectDotState(dot, state) {
  for (const name of PROJECT_DOT_STATES) dot.classList.toggle(name, state === name);
  if (GROUP_STATE_LABEL[state]) dot.title = GROUP_STATE_LABEL[state]; else dot.removeAttribute('title');
}

function updateProjectHeaderStatus(project) {
  const titleLine = projectViewer?.querySelector('.ws-title-line');
  if (!titleLine) return;
  const state = groupState(projectSessionsAll(project));
  const dot = titleLine.querySelector('.proj-dot--lg');
  if (!state) dot?.remove();
  else if (dot) applyProjectDotState(dot, state);
  else titleLine.querySelector('.ws-state').insertAdjacentHTML('beforebegin', stateDot(state, 'proj-dot--lg'));
  const words = titleLine.querySelector('.ws-state');
  const text = projectStateText(projectSessionsAll(project));
  if (words.textContent !== text) words.textContent = text;
}

/** The dot of the header in words: "1 needs you · 2 working · 1 not read yet", or ''. */
function projectStateText(sessions) {
  const of = (...states) => sessions.filter((s) => states.includes(sessionActivity(s))).length;
  const [errors, waiting, working, unread] = [of('error'), of('attention'), of('running', 'long'), of('ready')];
  return [
    errors && `${errors} with an error`, waiting && `${waiting} ${waiting === 1 ? 'needs' : 'need'} you`,
    working && `${working} working`, unread && `${unread} not read yet`,
  ].filter(Boolean).join(' · ');
}

/**
 * Whether the pointer is on this list. What sessions do by themselves does not move their rows
 * then, for a click has to hit the one that stood there. It is drawn when the pointer leaves.
 */
function waitsForPointer(list) {
  if (!list?.matches?.(':hover')) return false;
  list.onmouseleave = () => { list.onmouseleave = null; refreshProjectViews({ reason: 'sessions' }); };
  return true;
}

/** Roll running / attention up onto every project row, card and session row. */
function updateProjectStatusDots() {
  const applyState = (el, state) => {
    const dot = el.querySelector(':scope > .proj-dot, :scope > .proj-status > .proj-dot, :scope > .tcard-h > .proj-dot');
    if (!dot) return;
    applyProjectDotState(dot, state);
  };
  const project = selectedProject();
  if (project) updateProjectHeaderStatus(project);
  const apply = (el, sessions) => applyState(el, groupState(sessions));
  document.querySelectorAll('.proj-row[data-project-id]').forEach(row => {
    const project = findTreeProject(row.dataset.projectId);
    if (!project) return;
    applyState(row, projectDotState(project));
    const subline = row.querySelector('.proj-sub');
    const text = projectSubline(project);
    if (subline && subline.textContent !== text) subline.textContent = text;
    subline?.classList.toggle('needs-you', text === 'needs you');
  });
  document.querySelectorAll('.tcard[data-track-key]').forEach(el => {
    const project = findTreeProject(el.dataset.projectId);
    if (!project) return;
    const key = el.dataset.trackKey;
    const sessions = key === 'general' ? project.sessions : (project.tracks.find(t => t.id === key)?.sessions || []);
    apply(el, sessions);
    // One behind "+ 3 more" comes out as soon as it waits for the user.
    const isListed = (s) => el.querySelector(`.tcard-session[data-session-id="${CSS.escape(s.sessionId)}"]`);
    if (sessionsOfTrack(project, key).some(s => callsForUser(s) && !isListed(s)) && !waitsForPointer(el)) {
      el.replaceWith(buildTrackCard(project, project.tracks.find(t => t.id === key) || null));
    }
  });
  document.querySelectorAll('.pane-session[data-session-id], .tcard-session[data-session-id]').forEach(el => {
    const session = sessionMap.get(el.dataset.sessionId);
    const dot = el.querySelector('.session-status-dot');
    if (!session || !dot) return;
    const state = sessionState(session);
    dot.classList.toggle('running', state === 'running');
    dot.classList.toggle('needs-attention', state === 'attention');
    dot.classList.toggle('error', state === 'error');
    const pill = el.querySelector('.session-pill');
    if (pill) fillAlarmPill(pill, stateForSession(session));
  });
  // The Time and State groupings move a session between sections when it
  // starts or stops, so a change in the set re-renders the pane.
  if (projectsUi.working) {
    const project = selectedProject();
    if (project) {
      const key = projectSessionsAll(project).map(s => s.sessionId + ':' + sessionState(s)).join('|');
      if (key !== projectsUi.lastStateKey && !waitsForPointer(projectPanes.querySelector('.pane-scroll'))) {
        projectsUi.lastStateKey = key;
        renderPanes(project);
      }
    }
  }
  // A session that starts needing input wakes its snoozed project, and a
  // snoozed project has no row while the shelf is closed, so the dots cannot
  // carry that change. Compare the snoozed set instead.
  if (projectSnoozedKey(currentProjectTree()?.projects || []) !== projectsUi.snoozedKey) renderProjectList();
}

// --- Sidebar: the project list ---

/** A project sorts by the latest event among its sessions; a project with none uses its own activity time. */
function projectSortTime(project) {
  let best = 0;
  for (const s of projectSessionsAll(project)) best = Math.max(best, sessionEventTime(s));
  // Coming back from a snooze is an event. Without this a woken project
  // returns to a spot buried under everything that moved while it was away,
  // leaving the violet dot to carry the whole signal. The wake time is a real
  // timestamp, so it decays like any other event, and opening the project
  // clears it back to its natural position along with the dot.
  const woke = projectWokeAt(project, Date.now());
  if (woke) best = Math.max(best, Date.parse(woke));
  if (best) return best;
  const t = new Date(project.lastActivity || project.modified || 0).getTime();
  return Number.isFinite(t) ? t : 0;
}

/** Beside the name in the list: that it waits, until when it is away, or when something happened last. */
function projectSubline(project) {
  if (groupHas(projectSessionsAll(project), 'attention')) return 'needs you';
  if (projectSnoozed(project, Date.now())) return `until ${snoozeWakeDescription(project.snoozedUntil)}`;
  if (projectWokeAt(project, Date.now())) return `back since ${formatDate(new Date(project.snoozedUntil))}`;
  const time = projectSortTime(project);
  return time ? formatDate(new Date(time)) : '';
}

/** What is in it, for who asks: the pointer that rests on its row, and a screen reader. */
function projectContents(project) {
  const of = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
  const tracks = (project.tracks || []).length;
  return [tracks && of(tracks, 'track'), of(projectSessionsAll(project).length, 'session')].filter(Boolean).join(', ');
}

/** A separate badge for task processes, alongside the session status. */
function updateProjectTaskIndicator(row, project) {
  const badge = row.querySelector('.proj-task-indicator');
  if (!badge) return;
  const count = runningTasksFor(project);
  badge.style.display = count ? '' : 'none';
  badge.title = `${count} task${count === 1 ? '' : 's'} running`;
  badge.setAttribute('aria-label', badge.title);
  badge.querySelector('.proj-task-running-count').textContent = count || '';
}

/** Task events can affect several projects when they share an attached folder. */
function updateProjectTaskIndicators(projectPath) {
  document.querySelectorAll('.proj-row[data-project-id]').forEach(row => {
    const project = findTreeProject(row.dataset.projectId);
    if (!project || (project.root !== projectPath && !(project.folders || []).some(f => f.path === projectPath))) return;
    updateProjectTaskIndicator(row, project);
  });
}

function buildProjectRow(project) {
  const row = document.createElement('div');
  row.className = 'proj-row' + (project.id === projectsUi.selectedProjectId ? ' selected' : '') + (project.status === 'done' ? ' done' : '') + (isProjectSnoozed(project) ? ' snoozed' : '');
  row.id = 'proj-' + project.id;
  row.dataset.projectId = project.id;
  row.title = `${project.name}\n${projectContents(project)}\n${project.root}`;
  const sessions = projectSessionsAll(project);
  const state = projectDotState(project);
  const runningCount = sessions.filter(s => isSessionRunning(s.sessionId)).length;
  const said = projectSubline(project);
  row.innerHTML = markHtml(project, 24) +
    `<span class="proj-text"><span class="proj-name">${escapeHtml(project.name)}</span><span class="proj-sub${said === 'needs you' ? ' needs-you' : ''}">${escapeHtml(said)}</span></span>` +
    `<span class="proj-status"><span class="proj-task-indicator" role="img">${PICONS.play(10)}<span class="proj-task-running-count"></span></span>${stateDot(state)}${runningCount ? `<span class="proj-count">${runningCount}</span>` : ''}</span>`;
  updateProjectTaskIndicator(row, project);
  pressable(row, { label: [project.name, said, projectContents(project)].filter(Boolean).join(', ') });
  if (project.id === projectsUi.selectedProjectId) row.setAttribute('aria-current', 'true');
  return row;
}

function renderProjectList() {
  if (!projectsContent) return;
  const tree = currentProjectTree();
  let projects = tree?.projects || [];

  const query = searchMatchIds !== null ? (searchInput.value || '').trim().toLowerCase() : '';
  if (searchMatchIds !== null) {
    projects = projects.filter(p =>
      (query && p.name.toLowerCase().includes(query)) ||
      projectSessionsAll(p).some(s => searchMatchIds.has(s.sessionId)));
  }

  const list = document.createElement('div');

  const toolbar = document.createElement('div');
  toolbar.className = 'proj-toolbar';
  toolbar.id = 'proj-toolbar';
  toolbar.innerHTML = `<button type="button" class="proj-new-btn" id="proj-new-btn">${PICONS.plus(12)}<span>New project</span></button>`;
  list.appendChild(toolbar);

  // Once for each project: the time is made from all of its sessions.
  const times = new Map(projects.map(p => [p, projectSortTime(p)]));
  const byEvent = (a, b) => times.get(b) - times.get(a);
  const active = [], snoozed = [], done = [];
  for (const p of projects) (p.status === 'done' ? done : isProjectSnoozed(p) ? snoozed : active).push(p);
  // With the pointer on the list the rows keep their places, whatever ends meanwhile: a click has to
  // hit the project that stood there. They are put in order when the pointer leaves.
  const shownAt = projectsContent.matches?.(':hover')
    ? new Map([...projectsContent.querySelectorAll('.proj-row:not(.done, .snoozed)')].map((row, at) => [row.dataset.projectId, at])) : new Map();
  const place = (p) => shownAt.get(p.id) ?? -1;
  active.sort((a, b) => ProjectStars.has(b.root) - ProjectStars.has(a.root) || place(a) - place(b) || byEvent(a, b));
  projectsContent.onmouseleave = shownAt.size ? () => renderProjectList() : null;
  done.sort(byEvent);
  // The shelf reads as "what comes back first".
  snoozed.sort((a, b) => Date.parse(a.snoozedUntil) - Date.parse(b.snoozedUntil));

  if (!projects.length) {
    const empty = document.createElement('div');
    empty.className = 'projects-empty';
    empty.id = 'projects-empty';
    empty.innerHTML = `<div class="projects-empty-text">${searchMatchIds !== null ? 'No project matches.' : !tree ? 'Reading the projects\u2026' : 'No projects yet. A project is a folder that holds a brief, a plan, and the sessions that work on it.'}</div>`;
    list.appendChild(empty);
  }

  if (active.length) {
    list.append(...FolderGroupsView.projectBlocks(active, buildProjectRow, { filtered: searchMatchIds !== null }));
  }

  if (snoozed.length) {
    const label = document.createElement('div');
    label.className = 'proj-section proj-section--toggle' + (projectsUi.snoozedOpen ? ' open' : '');
    label.id = 'proj-sec-snoozed';
    label.innerHTML = `${PICONS.chevronRight(9)}<span>Set aside · ${snoozed.length}</span>`;
    pressable(label, { expanded: !!projectsUi.snoozedOpen });
    list.appendChild(label);
    if (projectsUi.snoozedOpen) for (const project of snoozed) list.appendChild(buildProjectRow(project));
  }

  if (done.length) {
    const label = document.createElement('div');
    label.className = 'proj-section proj-section--toggle' + (projectsUi.doneOpen ? ' open' : '');
    label.id = 'proj-sec-done';
    label.innerHTML = `${PICONS.chevronRight(9)}<span>Done · ${done.length}</span>`;
    pressable(label, { expanded: !!projectsUi.doneOpen });
    list.appendChild(label);
    if (projectsUi.doneOpen) for (const project of done) list.appendChild(buildProjectRow(project));
  }

  // A row that goes into a group or out of one loses the keyboard on the way, and a dissolved group takes it along.
  const giveBack = rememberFocus(projectsContent);
  FolderGroupsView.seat('projects', projectsContent, list, '.proj-row');
  morphdom(projectsContent, list, {
    childrenOnly: true,
    getNodeKey(node) { return node.id || undefined; },
  });
  bindProjectList();
  giveBack();
  // Every project, not the search's subset: a wake outside the filter still changes the shelf count.
  const all = tree?.projects || [];
  projectsUi.snoozedKey = projectSnoozedKey(all);
  armProjectWakeTimer(all);
}

function bindProjectList() {
  const newBtn = projectsContent.querySelector('#proj-new-btn');
  if (newBtn) newBtn.onclick = () => showNewProjectDialog();
  const doneToggle = projectsContent.querySelector('#proj-sec-done');
  if (doneToggle) doneToggle.onclick = () => { projectsUi.doneOpen = !projectsUi.doneOpen; renderProjectList(); };
  const snoozedToggle = projectsContent.querySelector('#proj-sec-snoozed');
  if (snoozedToggle) snoozedToggle.onclick = () => { projectsUi.snoozedOpen = !projectsUi.snoozedOpen; renderProjectList(); };
  projectsContent.querySelectorAll('.proj-row').forEach(row => {
    const project = findTreeProject(row.dataset.projectId);
    if (!project) return;
    // Its session is on screen: the click is for the project itself.
    row.onclick = () => (projectsUi.working && project.id === projectsUi.selectedProjectId ? showProjectOverview() : selectProject(project.id));
    row.oncontextmenu = (e) => { e.preventDefault(); showProjectMenu(project, { x: e.clientX, y: e.clientY }); };
  });
}

function selectProject(id, { tab } = {}) {
  globalThis.takeViewTurn?.(); // a session that opens late stays behind this
  // Moving to another project drops the session that was open: it belongs to
  // the project you left, so it must not stay focused in the one you opened.
  const active = activeSessionId ? sessionMap.get(activeSessionId) : null;
  if (active && projectForSession(active)?.project?.id !== id) {
    setActiveSession(null);
    document.querySelectorAll('.terminal-container.visible').forEach(el => el.classList.remove('visible'));
    document.querySelectorAll('.session-item.active, .pane-session.here').forEach(el => el.classList.remove('active', 'here'));
    document.querySelectorAll('.grid-card.focused').forEach(el => el.classList.remove('focused'));
    if (typeof terminalHeader !== 'undefined') terminalHeader.style.display = 'none';
  }
  projectsUi.selectedProjectId = id;
  // Opening a project that woke ends the snooze for good: the "woke" note
  // goes and the columns clear. Until then the note marks what came back.
  const opened = findTreeProject(id);
  if (opened && projectWokeAt(opened, Date.now())) {
    opened.snoozedUntil = null;
    opened.snoozedAt = null;
    window.api.updateProject(id, { snoozedUntil: null }).catch(() => {});
    updateProjectStatusDots(); // the violet dot goes as soon as the project is opened
  }
  if (tab) {
    setProjectTab(id, tab);
    rememberProjectOverview(id);
  }
  saveProjectsUi();
  projectsContent.querySelectorAll('.proj-row').forEach(r => r.classList.toggle('selected', r.dataset.projectId === id));
  showRememberedProjectView();
}

// --- Main area: which project view to show ---

/** Hide every piece of project chrome. Called by hideAllViewers and the other openers. */
function hideProjectChrome() {
  if (projectViewer) projectViewer.style.display = 'none';
  globalThis.showWindowTitle?.();
  leaveWorking();
}

/** Restore this project's own last view without relaunching a closed session. */
function showRememberedProjectView() {
  const project = selectedProject();
  if (project) {
    const state = projectNavigation(project);
    if (state.mode === 'session' && state.sessionId && !gridViewActive) {
      const entry = openSessions.get(state.sessionId);
      const session = sessionMap.get(state.sessionId) || entry?.session;
      const owner = projectForSession(session);
      if (entry && owner?.project?.id === project.id) {
        showSession(state.sessionId);
        return;
      }
    }
    showProjectOverview();
    return;
  }
  hideAllViewers();
  // Not under a terminal that is on screen: Tab would go through buttons that nobody sees.
  if (!gridViewActive && !activeTaskView && !openSessions.has(activeSessionId)) placeholder.style.display = '';
}

/** The main area for the Projects tab: that project's remembered view. */
function showProjectHome() {
  showRememberedProjectView();
}

/** Called when the user leaves the Projects tab. */
function leaveProjectViews() {
  hideProjectChrome();
}

/**
 * The Notes page shows its list and leaves the pane as it is. Coming from
 * the page of a project, which has just gone, there was nothing left in it.
 * The overview of all projects and the Changes belong to icons of their own and go too.
 */
function showPaneAfterProject() {
  globalThis.ProjectsOverview?.hide();
  globalThis.ChangesPage?.hide();
  if ([planViewer, statsViewer, memoryViewer, settingsViewer, jsonlViewer].some((el) => el.style.display !== 'none') || globalThis.AskPage?.isOpen() || globalThis.FolderPage?.isOpen()) return;
  terminalArea.style.display = '';
  if (gridViewActive) markGridCardAgain();
  if (!gridViewActive && !activeTaskView && !openSessions.has(activeSessionId)) placeholder.style.display = '';
}

/**
 * Re-render whatever project view is on screen (after loadProjects).
 *
 * A running session writes its transcript constantly and every write reaches
 * the renderer as projects-changed, so `reason: 'sessions'` means "only the
 * sessions moved". That patches the page in place instead of rebuilding it:
 * a full rebuild throws away the Plan tab, an open Add-todo field and any
 * inline edit several times a minute. A real project change (rename, attach,
 * brief or plan write) still re-renders the page.
 */
function refreshProjectViews({ reason = 'project' } = {}) {
  renderProjectList();
  if (activeTab !== 'projects') return;
  if (projectsUi.working) {
    const session = activeSessionId ? sessionMap.get(activeSessionId) : null;
    const info = projectForSession(session);
    // A stopped or closed session leaves the strip and pane in place, the way
    // the Sessions tab keeps its list. The main area shows whatever that tab
    // would show: the placeholder, or the terminal behind its exit banner.
    const project = info?.project || selectedProject();
    if (project) {
      renderStrip(project);
      if (reason !== 'sessions' || !waitsForPointer(projectPanes.querySelector('.pane-scroll'))) renderPanes(project);
      ensureWorkingTerminalVisible(project);
    } else leaveWorking();
  } else if (projectViewer && projectViewer.style.display !== 'none') {
    const project = selectedProject();
    if (!project) { projectViewer.style.display = 'none'; placeholder.style.display = ''; globalThis.showWindowTitle?.(); }
    else if (reason === 'sessions' || editingInPage()) {
      applySessionStatus(project);
      refreshSideData(project);
    }
    else {
      // A save re-renders the page; keep the field the user is in.
      const active = document.activeElement;
      const focusId = active && projectViewer.contains(active) ? active.id : null;
      renderOverview();
      const again = focusId ? projectViewer.querySelector('#' + CSS.escape(focusId)) : null;
      if (again && again !== document.activeElement) again.focus();
    }
  }
  updateProjectStatusDots();
}

/**
 * Project refreshes rebuild the strip and session pane, not the terminal. Keep
 * the live terminal as an explicit invariant anyway: another viewer can leave
 * the terminal area hidden, and a class lost during a surrounding re-render
 * otherwise produces a blank session view until the row is clicked again.
 *
 * This is called by renderPanes itself, rather than only by the outer project
 * refresh. Busy/idle changes, plan-file changes and pane controls all render
 * the pane directly and used to bypass the repair.
 */
function ensureWorkingTerminalVisible(project, { refit = false } = {}) {
  if (!projectsUi.working || gridViewActive || activeTaskView || !activeSessionId) return;
  // The transcript occupies the same content pane as the terminal, and the
  // settings lie over it: with the terminal back they had no room left.
  if (jsonlViewer.style.display !== 'none' || settingsViewer.style.display !== 'none' || globalThis.AskPage?.isOpen() || globalThis.FolderPage?.isOpen() || globalThis.ProjectsOverview?.isOpen() || globalThis.ChangesPage?.isOpen()) return;
  const entry = openSessions.get(activeSessionId);
  const session = sessionMap.get(activeSessionId) || entry?.session;
  const rememberedHere = projectNavigation(project).mode === 'session' &&
    projectNavigation(project).sessionId === activeSessionId;
  if (!entry || (projectForSession(session)?.project?.id !== project.id && !rememberedHere)) return;

  let repaired = false;
  if (!mainEl.classList.contains('project-working')) {
    mainEl.classList.add('project-working');
    repaired = true;
  }
  if (projectStrip.style.display === 'none') {
    projectStrip.style.display = '';
    repaired = true;
  }
  if (projectPanes.style.display === 'none') {
    projectPanes.style.display = '';
    repaired = true;
  }
  if (terminalArea.style.display === 'none') {
    terminalArea.style.display = '';
    repaired = true;
  }
  if (!entry.element.classList.contains('visible')) {
    document.querySelectorAll('.terminal-container.visible').forEach(el => el.classList.remove('visible'));
    entry.element.classList.add('visible');
    repaired = true;
  }
  placeholder.style.display = 'none';
  const header = document.getElementById('terminal-header');
  if (header && header.style.display === 'none') header.style.display = '';
  // Replacing the pane can change the terminal's available geometry even when
  // none of its visibility classes changed. Refit on that path so xterm's
  // canvas cannot remain sized for the pre-project layout and look blank.
  if (repaired || refit) fitAndScroll(entry);
}

/**
 * True while the user is typing a todo on the page, a name on the Settings tab,
 * in the Files tab's editor or a name in its list. Nothing may rebuild the page under them: the
 * focus restore above brings back a field, not what was typed in it. And a
 * settings field saves when it loses the focus, which it does when it is taken
 * off the page: half a name would be stored as the name.
 */
function editingInPage() {
  if (globalThis.FilesByHand?.busy()) return true;
  const active = document.activeElement;
  if (!active || !projectViewer?.contains(active)) return false;
  return active.classList.contains('ws-todo-input') || active.classList.contains('ws-todo-edit')
    || (!!active.closest('.ws-settings') && active.type === 'text' && active.value !== active.defaultValue)
    || !!active.closest('.viewer-panel-editor');
}

/** What a track card is currently showing of its sessions. */
function cardSessionKey(sessions) {
  return sessions.map(s => [s.sessionId, sessionState(s), sessionTitle(s),
    formatDate(new Date(s.modified || sessionEventTime(s)))].join(':')).join('|');
}

/**
 * What a session changes besides its transcript: files, git state, the plan.
 * Only the open tab is read again, and only what holds no input is drawn again.
 */
function refreshSideData(project) {
  const shown = () => selectedProject()?.id === project.id;
  loadProjectGit(project).then(changed => { if (changed && shown()) applyGitStatus(project); });
  const tab = projectTab(project);
  if (tab === 'git') {
    // History watches its repository itself.
    if (projectGitView(project) === 'changes') renderProjectGitTab(project, projectViewer.querySelector('#git-workspace-view'));
  } else if (tab === 'files') {
    const list = projectViewer.querySelector('#ws-files-list');
    if (list) renderFileTree(project, list, filesState(project));
  }
  if (tab !== 'overview') return;
  const side = projectViewer.querySelector('#ws-side');
  if (!side) return;
  if (projectFolderTrouble(project)) renderSideCards(project, side); // it may be back
  bindRecentFilesCard(project, side);
  showProjectBranches(project, side);
  loadProjectFiles(project).then(() => {
    if (side.isConnected && shown() && !editingInPage() && side._shown !== sideCardsKey(project)) renderSideCards(project, side);
  });
}

function sideCardsKey(project) {
  return JSON.stringify([...['plan-tracker.md', 'plan.md', 'todos.md'].map(name => fileContent(project, name)), project.addedFiles]);
}

/**
 * Patch the project page for a session change: the header dot and task badge,
 * and any track card whose sessions moved. Everything else — the tracks
 * section, the Plan tab, the editor — is left alone, in the same spirit as
 * applyGitStatus, or patched by refreshSideData. updateProjectStatusDots does the dots
 * themselves right after this.
 */
function applySessionStatus(project) {
  if (!projectViewer) return;
  updateProjectHeaderStatus(project);

  const running = runningTasksFor(project);
  const badge = projectViewer.querySelector('#ws-tasks .project-task-count');
  if (badge) {
    badge.textContent = running || '';
    badge.style.display = running ? '' : 'none';
  }

  // Only the Overview tab shows sessions; the others do not care.
  if (projectTab(project) !== 'overview') return;
  for (const card of projectViewer.querySelectorAll('.tcard[data-track-key]')) {
    const key = card.dataset.trackKey;
    const track = key === 'general' ? null : (project.tracks || []).find(t => t.id === key);
    if (key !== 'general' && !track) continue;
    const next = cardSessionKey(sessionsOfTrack(project, key));
    if (next === card.dataset.sessionKey || waitsForPointer(card)) continue;
    card.replaceWith(buildTrackCard(project, track));
  }
}

// --- Session hook: keep the project around the terminal ---

/** Called at the end of showSession(). Turns working mode on or off. */
function onSessionShown(sessionId) {
  if (activeTab !== 'projects') return;
  // Without the page of the project: it would stay beside the terminals.
  if (gridViewActive) { hideProjectChrome(); return; }
  const session = sessionMap.get(sessionId);
  const info = projectForSession(session);
  if (!info) { hideProjectChrome(); return; }
  enterWorking(info.project, session);
}

/**
 * Called by showTaskLog. A task log opens beside the pane, not over the whole
 * project.
 *
 * NAME COLLISION — MUST BE MERGED BEFORE THIS SHIPS. This fork's app.js
 * already declares its own `onTaskLogShown()` (app.js:1108, "if (gridViewActive)
 * hideGridView()"), which upstream does not have. There is exactly one caller
 * (task-runner.js:651), and two top-level `function` declarations of the same
 * name in two classic scripts do not throw — the script that loads LAST simply
 * wins. So whichever of the two loses is silently dropped: load this file
 * before app.js and the project layout hook below never runs (a task log opens
 * over the whole project instead of beside the pane); load it after and the
 * grid unwrap never runs (in grid mode the log lays out as one more cell).
 * The fix belongs in app.js, which cannot be edited from here: its copy must
 * absorb the body below (hideGridView() when gridViewActive, then the
 * enterWorking() call) and this declaration must be renamed or removed at the
 * same time. Nothing here can detect the clobber at runtime.
 */
function onTaskLogShown() {
  if (activeTab !== 'projects') return;
  const project = selectedProject();
  if (!project) return;
  enterWorking(project, null);
}

function enterWorking(project, session) {
  if (projectsUi.selectedProjectId !== project.id) {
    projectsUi.selectedProjectId = project.id;
    projectsContent.querySelectorAll('.proj-row').forEach(r => r.classList.toggle('selected', r.dataset.projectId === project.id));
  }
  if (session) {
    projectsUi.trackByProject[project.id] = session.trackId || 'general';
    rememberProjectSession(project, session.sessionId);
  }
  saveProjectsUi();
  if (projectViewer) projectViewer.style.display = 'none';
  globalThis.showWindowTitle?.(); // it had the name of the project
  const wasWorking = projectsUi.working;
  projectsUi.working = true;
  mainEl.classList.add('project-working');
  projectStrip.style.display = '';
  projectPanes.style.display = '';
  applyPaneWidth();
  renderStrip(project);
  renderPanes(project);
  if (!wasWorking) requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
}

// --- Pane width: drag the handle, remembered per app in the global setting ---
const PANE_MIN = 220;
const PANE_MAX = 560;

function applyPaneWidth() {
  const w = projectsUi.paneWidth;
  if (w) mainEl.style.setProperty('--pane-w', Math.min(PANE_MAX, Math.max(PANE_MIN, w)) + 'px');
  else mainEl.style.removeProperty('--pane-w');
}

{
  const handle = document.getElementById('pane-resize-handle');
  let dragging = false;
  if (handle) {
    handle.addEventListener('mousedown', (e) => {
      e.preventDefault();
      dragging = true;
      handle.classList.add('dragging');
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';
    });
    window.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      const left = mainEl.getBoundingClientRect().left;
      projectsUi.paneWidth = Math.min(PANE_MAX, Math.max(PANE_MIN, Math.round(e.clientX - left)));
      applyPaneWidth();
    });
    window.addEventListener('mouseup', () => {
      if (!dragging) return;
      dragging = false;
      handle.classList.remove('dragging');
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      saveProjectsUi();
      window.dispatchEvent(new Event('resize'));
      window.api.mergeSetting('global', { projectPaneWidth: projectsUi.paneWidth }).catch(() => {});
    });
  }
  // The width outlives the session: read it back from the global setting on start.
  if (!projectsUi.paneWidth) {
    window.api.getSetting('global').then(g => {
      if (g?.projectPaneWidth && !projectsUi.paneWidth) { projectsUi.paneWidth = g.projectPaneWidth; if (projectsUi.working) applyPaneWidth(); }
    }).catch(() => {});
  }
}

function leaveWorking() {
  if (!projectsUi.working) return;
  projectsUi.working = false;
  projectsUi.paneShows = '';
  mainEl.classList.remove('project-working');
  projectStrip.style.display = 'none';
  projectPanes.style.display = 'none';
  requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
}

// --- Overview page ---

function showProjectOverview() {
  const project = selectedProject();
  if (!project) return;
  rememberProjectOverview(project);
  leaveWorking();
  hideAllViewers();
  terminalArea.style.display = 'none';
  placeholder.style.display = 'none';
  document.querySelectorAll('.session-item.active').forEach(el => el.classList.remove('active'));
  projectViewer.style.display = 'flex';
  globalThis.showWindowTitle?.(); // window-title.js
  renderOverview();
}

// --- Folder git state. A worktree's branch is fixed when it is attached; an
// in-place folder is on whatever is checked out right now, so that is read
// live and cached briefly. ---
const GIT_STATUS_TTL_MS = 30000;

function folderGit(project, folder) {
  return projectsUi.git.get(project.id)?.byPath?.[folder.path] || null;
}

function folderBranch(project, folder) {
  if (folder.mode === 'worktree') return folder.branch || '';
  const g = folderGit(project, folder);
  return g?.git ? g.branch : '';
}

function folderChipLabel(project, folder) {
  const g = folderGit(project, folder);
  return [pathBasename(folder.path), g?.gone ? 'folder gone' : folderBranch(project, folder)].filter(Boolean).join(' · ');
}

/** Settings row: branch and dirty marker, then where the folder came from or lives. */
function folderSettingsText(project, folder) {
  const g = folderGit(project, folder);
  if (g?.gone) return `folder gone · ${folder.path}`;
  const dirty = g?.git && g.dirty ? ' · modified' : '';
  if (folder.mode === 'worktree') return `on ${folder.branch || ''}${dirty} · from ${folder.sourcePath || ''}`;
  return g?.git ? `on ${g.branch}${dirty} · ${folder.path}` : folder.path;
}

function folderChipHtml(project, folder) {
  const isWorktree = folder.mode === 'worktree';
  const icon = isWorktree ? PICONS.branch(12) : PICONS.folder(12);
  return `<span class="ws-chip mono ${isWorktree ? 'ws-chip--worktree' : ''}" data-path="${escapeHtml(folder.path)}" title="${escapeHtml(folderSettingsText(project, folder))}">${icon}<span class="ws-chip-label">${escapeHtml(folderChipLabel(project, folder))}</span></span>`;
}

const FOLDERS_IN_HEAD = 3;

/** Where the project works, at the end of its tabs. Without a folder: the way to one, which is else in the menu and in Settings. */
function foldersHtml(project) {
  const folders = project.folders || [];
  if (!folders.length) return `<button type="button" class="ws-chip ws-chip--add" id="ws-add-folder">${PICONS.plus(10)}<span>Attach folder…</span></button>`;
  const rest = folders.slice(FOLDERS_IN_HEAD);
  return folders.slice(0, FOLDERS_IN_HEAD).map(f => folderChipHtml(project, f)).join('') +
    (rest.length ? `<span class="ws-chip mono ws-chips-rest" title="${escapeHtml(rest.map(f => f.path).join('\n'))}">+${rest.length}</span>` : '');
}

/** Fetch git state for the project's folders unless the cache is fresh and covers every folder. Resolves true when something changed. */
async function loadProjectGit(project, { force = false } = {}) {
  const cached = projectsUi.git.get(project.id);
  const covers = !!cached && (project.folders || []).every(f => f.path in (cached.byPath || {}));
  if (!force && covers && Date.now() - cached.at < GIT_STATUS_TTL_MS) return false;
  let result = null;
  try { result = await window.api.getProjectGitStatus(project.id, { force }); } catch {}
  if (!result?.ok) return false;
  const changed = JSON.stringify(cached?.byPath || null) !== JSON.stringify(result.byPath);
  projectsUi.git.set(project.id, { at: Date.now(), byPath: result.byPath });
  return changed;
}

/** Patch the folder chips and rows in place, so a refresh never disturbs a field being edited. */
function applyGitStatus(project) {
  for (const folder of project.folders || []) {
    const sel = `[data-path="${CSS.escape(folder.path)}"]`;
    projectViewer.querySelectorAll(`.ws-chip${sel} .ws-chip-label`).forEach(el => { el.textContent = folderChipLabel(project, folder); el.parentElement.title = folderSettingsText(project, folder); });
    projectViewer.querySelectorAll(`.ws-frow${sel}[data-detail="settings"] .ws-frow-detail`).forEach(el => { el.textContent = folderSettingsText(project, folder); });
  }
}

/**
 * The page of a project is written anew at every change of it: a rename, an archived session, a folder.
 * The same tab of the same project stays where it was scrolled, also after a session was looked at.
 * The views of the Git tab keep their own places. Answers what puts it back.
 */
function keepPagePlace(project, tab) {
  const page = `${project.id}:${tab}`;
  if (projectViewer._page !== page) Object.assign(projectViewer, { _page: page, _top: 0 });
  return () => {
    const el = projectViewer.querySelector('#ws-body');
    el.scrollTop = projectViewer._top;
    // Hidden it says 0.
    el.onscroll = () => { if (el.clientHeight) projectViewer._top = el.scrollTop; };
  };
}

function renderOverview() {
  const project = selectedProject();
  if (!project || !projectViewer) return;
  const tabName = projectTab(project);
  const sessions = projectSessionsAll(project);
  const state = groupState(sessions);
  const back = rememberFocus(projectViewer);
  const place = keepPagePlace(project, tabName);

  projectViewer.innerHTML = `
    <div class="ws-header">
      <div class="ws-title-row">
        ${markHtml(project, 28)}
        <div class="ws-title-line">
          <span class="ws-title">${escapeHtml(project.name)}</span>
          ${projectStatusChip(project)}
          ${state ? stateDot(state, 'proj-dot--lg') : ''}<span class="ws-state">${projectStateText(sessions)}</span>
        </div>
        <div class="ws-actions">
          ${taskButtonHtml(project, 'ws-tasks')}
          <button type="button" class="ws-btn ws-btn--primary" id="ws-new">${PICONS.plus(12)}<span>New session</span>${PICONS.chevronDown(11)}</button>
          <button type="button" class="ws-btn ws-btn--icon" id="ws-more" title="More">${PICONS.dots(14)}</button>
        </div>
      </div>
      <div class="ws-tabs">
        <button type="button" class="ws-tab ${tabName === 'overview' ? 'active' : ''}" ${tabName === 'overview' ? 'aria-current="page" ' : ''}data-tab="overview">Overview</button>
        <button type="button" class="ws-tab ${tabName === 'plan' ? 'active' : ''}" ${tabName === 'plan' ? 'aria-current="page" ' : ''}data-tab="plan">Plan <span class="ws-tab-meta" id="ws-tab-plan-meta"></span></button>
        <button type="button" class="ws-tab ${tabName === 'files' ? 'active' : ''}" ${tabName === 'files' ? 'aria-current="page" ' : ''}data-tab="files">Files</button>
        <button type="button" class="ws-tab ${tabName === 'git' ? 'active' : ''}" ${tabName === 'git' ? 'aria-current="page" ' : ''}data-tab="git">Git</button>
        <button type="button" class="ws-tab ${tabName === 'settings' ? 'active' : ''}" ${tabName === 'settings' ? 'aria-current="page" ' : ''}data-tab="settings">Settings</button>
        <div class="ws-chips">${foldersHtml(project)}</div>
      </div>
    </div>
    <div class="ws-body" id="ws-body"></div>`;

  const body = projectViewer.querySelector('#ws-body');
  if (tabName === 'settings') renderSettings(project, body);
  else if (tabName === 'files') renderFilesTab(project, body);
  else if (tabName === 'plan') renderPlanTab(project, body);
  else if (tabName === 'git') renderProjectGitWorkspace(project, body);
  else renderOverviewBody(project, body);

  projectViewer.querySelectorAll('.ws-tab:not([disabled])').forEach(tab => {
    tab.onclick = () => { setProjectTab(project, tab.dataset.tab); renderOverview(); };
  });
  projectViewer.querySelector('#ws-new').onclick = (e) => showNewSessionMenu(project, null, e.currentTarget);
  projectViewer.querySelector('#ws-more').onclick = (e) => showProjectMenu(findTreeProject(project.id) || project, { anchor: e.currentTarget }, { beside: 'page' });
  projectViewer.querySelector('#ws-tasks').onclick = (e) => showTaskPopover(taskPseudoProject(project), e.currentTarget);
  projectViewer.querySelector('#ws-add-folder')?.addEventListener('click', () => attachFolderAsk(project));
  back();
  place();
  loadProjectFiles(project).then(() => { if (selectedProject()?.id === project.id) renderPlanMeta(project); });
  loadProjectGit(project).then(changed => { if (changed && selectedProject()?.id === project.id) applyGitStatus(project); });
}

function renderPlanMeta(project) {
  const meta = projectViewer?.querySelector('#ws-tab-plan-meta');
  const plan = parsePlan(fileContent(project, 'plan-tracker.md'));
  if (meta) meta.textContent = plan.phases.length ? `${plan.done}/${plan.phases.length}` : '';
}

function renderOverviewBody(project, body) {
  const tracks = project.tracks || [];
  body.innerHTML = `
    <div class="ws-grid">
      <div class="ws-main">
        <div class="ws-cards" id="ws-cards"></div>
      </div>
      <div class="ws-side" id="ws-side"></div>
    </div>`;
  const cards = body.querySelector('#ws-cards');
  // Those in no track come last, as in the list beside a session.
  for (const track of [...tracks, null]) cards.appendChild(buildTrackCard(project, track));
  const side = body.querySelector('#ws-side');
  // The first look waits for the files: "No plan yet" for a moment would be wrong, and what comes after it would jump.
  if (projectsUi.files.has(fileKey(project, 'todos.md'))) renderSideCards(project, side);
  else loadRecentFiles(project);
  loadProjectFiles(project).then(() => {
    if (selectedProject()?.id !== project.id || projectTab(project) !== 'overview') return;
    if (editingInPage()) return;
    const now = projectViewer.querySelector('#ws-side');
    if (now && now._shown !== sideCardsKey(project)) renderSideCards(project, now);
  });
}

function sessionsOfTrack(project, trackKey) {
  const list = trackKey === 'general' || !trackKey ? project.sessions : (project.tracks.find(t => t.id === trackKey)?.sessions || []);
  return list.filter(s => !s.archived).sort((a, b) => sessionEventTime(b) - sessionEventTime(a));
}

/** With tracks the page is a look at all of them, so a card has less of what is over. */
const SESSIONS_IN_TRACK_CARD = 3;
const cardSessionCount = (project) => (project.tracks?.length ? Math.min(visibleSessionCount, SESSIONS_IN_TRACK_CARD) : visibleSessionCount);

function buildCardSessionRow(project, session) {
  return buildSessionRow(project, session, { showTrack: false, className: 'pane-session tcard-session' });
}

function buildTrackCard(project, track) {
  const key = track ? track.id : 'general';
  const sessions = sessionsOfTrack(project, key);
  const card = document.createElement('div');
  card.className = 'tcard' + (track ? '' : ' tcard--general') + (track?.status === 'done' ? ' tcard--done' : '');
  card.dataset.trackKey = key;
  card.dataset.projectId = project.id;
  // What this card is showing, so a session-only refresh can tell whether it
  // has to be rebuilt at all (applySessionStatus).
  card.dataset.sessionKey = cardSessionKey(sessions);
  const state = groupState(sessions);
  // Said only where it is not the folder all of them start in.
  const cwdLabel = !track?.cwd ? '' : samePathKey(track.cwd) === samePathKey(project.root) ? 'project folder' : isPathInside(track.cwd, project.root) ? track.cwd.slice(project.root.length + 1) : pathBasename(track.cwd);
  const head = document.createElement('div');
  head.className = 'tcard-h';
  const colors = trackColors(project, track);
  head.innerHTML = stateDot(state) +
    `<span class="tcard-name" style="color:${colors.fg}">${escapeHtml(track ? track.name : 'General')}${track?.status === 'done' ? '<span class="project-done-chip">done</span>' : ''}</span>` +
    `<span class="tcard-meta mono">${escapeHtml(cwdLabel)}</span>` +
    `<span class="ws-flex"></span>` +
    (track?.cli ? `<span class="ws-chip ws-chip--cli ${escapeHtml(track.cli)}" title="Claude">${ICONS.claude(12)}</span>` : '') +
    // The one for no track is at the top of the page.
    (track ? `<button type="button" class="tcard-more tcard-new" title="New session in ${escapeHtml(track.name)}">${PICONS.plus(12)}</button>` +
      `<button type="button" class="tcard-more tcard-menu" title="More of ${escapeHtml(track.name)}">${PICONS.dots(13)}</button>` : '');
  // Without tracks there is nothing to tell apart, and the button for a new session is at the top.
  if (track || project.tracks?.length) card.appendChild(head);

  // One that runs or waits for the user is never behind "+ 3 more".
  const listKey = trackListKey(project, key);
  const isUnfolded = !!projectsUi.expandedLists[listKey];
  const shown = sessions.filter((s, i) => isUnfolded || i < cardSessionCount(project) || callsForUser(s) || isSessionRunning(s.sessionId));
  for (const s of shown) card.appendChild(buildCardSessionRow(project, s));
  if (!sessions.length) {
    const none = document.createElement('div');
    none.className = 'tcard-empty';
    none.textContent = track ? 'No sessions yet.' : 'No sessions yet. “New session” at the top starts one.';
    card.appendChild(none);
  }

  const foot = document.createElement('div');
  foot.className = 'tcard-f';
  const rest = sessions.length - shown.length;
  foot.innerHTML =
    (rest || (isUnfolded && sessions.length > cardSessionCount(project)) ? `<button type="button" class="ws-ghost ws-ghost--muted tcard-more-sessions" aria-expanded="${!rest}">${rest ? `+ ${rest} more` : SHOW_FEWER}</button>` : '') +
    `<span class="ws-flex"></span>`;
  card.appendChild(foot);
  // Archived sessions of this track sit under the foot, closed until asked for.
  const archived = archivedSessionsOf(project, key);
  if (archived.length) {
    const archKey = `card:${project.id}:${key}`;
    const open = !!projectsUi.archivedOpen[archKey];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ws-ghost ws-ghost--muted tcard-archived' + (open ? ' open' : '');
    btn.innerHTML = `${PICONS.archive(11)}<span>${archived.length} archived</span>`;
    btn.onclick = () => {
      if (open) delete projectsUi.archivedOpen[archKey]; else projectsUi.archivedOpen[archKey] = true;
      saveProjectsUi();
      redrawTrackCard(project, key);
    };
    foot.appendChild(btn);
    if (open) {
      const list = document.createElement('div');
      list.className = 'tcard-archived-list';
      for (const s of archived) list.appendChild(buildSessionRow(project, s, { showTrack: false, className: 'pane-session tcard-session pane-session--archived' }));
      card.appendChild(list);
    }
  }

  // Beside tracks, one with nothing in it says nothing. It is built again when a session comes.
  card.hidden = !track && !!project.tracks?.length && !sessions.length && !archived.length;

  // Nothing left to show in the foot once New session moved up to the head.
  if (!foot.querySelector('button')) foot.remove();
  const more = foot.querySelector('.tcard-more-sessions');
  if (more) more.onclick = () => { projectsUi.expandedLists[listKey] = !isUnfolded; redrawTrackCard(project, key); };
  if (!track) return card;
  head.querySelector('.tcard-new').onclick = (e) => launchFromTrack(project, track, e.currentTarget);
  head.querySelector('.tcard-menu').onclick = (e) => { e.stopPropagation(); showContextMenu(trackMenuItems(project, track), { anchor: e.currentTarget }); };
  card.oncontextmenu = (e) => { e.preventDefault(); showContextMenu(trackMenuItems(project, track), { x: e.clientX, y: e.clientY }); };
  return card;
}

const SHOW_FEWER = 'Show fewer';

/** Whether all sessions of a track are listed: the same in its card and in the pane by track. */
const trackListKey = (project, key) => `${project.id}:track:${key}`;

/** One card alone, where it is: the rest of the page stays as it was scrolled. */
function redrawTrackCard(project, key) {
  const now = findTreeProject(project.id) || project;
  const card = projectViewer?.querySelector(`.tcard[data-track-key="${CSS.escape(key)}"]`);
  if (!card) return;
  const back = rememberFocus(card.parentElement);
  const next = buildTrackCard(now, (now.tracks || []).find(t => t.id === key) || null);
  card.replaceWith(next);
  back();
}

/** All sessions of a track, in the list that is on screen. Nothing is started. */
function showAllOfTrack(project, key) {
  projectsUi.expandedLists[trackListKey(project, key)] = true;
  if (projectsUi.working) renderPanes(project); else redrawTrackCard(project, key);
}

// --- Side cards: plan, todos, recent files, folders ---

function fileKey(project, name) { return `${project.id}:${name}`; }
function fileContent(project, name) { return projectsUi.files.get(fileKey(project, name))?.content ?? null; }

async function loadProjectFiles(project, { force = false } = {}) {
  const names = ['CLAUDE.md', 'plan.md', 'plan-tracker.md', 'todos.md'];
  await Promise.all(names.map(async name => {
    const key = fileKey(project, name);
    const cached = projectsUi.files.get(key);
    if (!force && cached && Date.now() - cached.at < 5000) return;
    let res = null;
    try { res = await window.api.readProjectSideFile(project.id, name); } catch {}
    // Refused: the folder does not answer. What was there last stays, and the next render asks again.
    projectsUi.files.set(key, res?.ok ? { content: res.content, at: Date.now() } : { content: cached?.content || '', at: 0 });
  }));
}


// parsePlan and parseTodos come from plan-parser.js, shared with main so the
// page, the file watcher and the tests read a tracker the same way. Ticks and
// additions go through main (set-plan-item / append-plan-item), which writes
// one line and tells its watcher the page did it.

function planKindFor(name) {
  return name === 'todos.md' ? 'todos' : 'plan';
}

/** The visible way to what a double-click on the text of a checkbox line does. Stands after the text. */
function addItemEditButton(textEl) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'ws-item-start ws-item-edit';
  btn.title = 'Edit';
  btn.setAttribute('aria-label', `Edit: ${textEl.textContent}`);
  btn.innerHTML = PICONS.pencil(11);
  btn.onclick = (e) => { e.preventDefault(); e.stopPropagation(); textEl.ondblclick(); };
  textEl.after(btn);
}

/** Once the button of the mouse is up, and its click was heard. */
const pressOver = () => new Promise(done => {
  const over = () => {
    for (const name of ['pointerup', 'pointercancel']) document.removeEventListener(name, over, true);
    setTimeout(done);
  };
  for (const name of ['pointerup', 'pointercancel']) document.addEventListener(name, over, true);
});

/**
 * Double-click editing for a checkbox line. The text span becomes an input;
 * Enter or leaving the field saves through edit-plan-item, as in the settings
 * and in the list of sessions; Escape puts the text back. Only the checkbox
 * ever changes the tick, and one pressed right after waits for item.saving.
 */
function editItemInline(project, kind, item, textEl, afterSave) {
  if (textEl.parentElement?.querySelector('.ws-todo-edit')) return;
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'ws-input ws-todo-edit';
  input.value = item.text;
  input.spellcheck = false;
  let finished = false;
  const restore = () => { if (finished) return; finished = true; input.replaceWith(textEl); };
  input.onkeydown = async (e) => {
    if (e.key === 'Escape') { e.preventDefault(); await leave(); return; }
    if (e.key !== 'Enter') return;
    e.preventDefault();
    await save();
  };
  // Not at once when something was typed. The box takes the keyboard, which is no reason to save.
  async function leave() {
    if (input.value !== item.text) {
      input.disabled = true;
      const isSure = await confirmDialog('', { title: 'Discard your changes to this line?', confirm: 'Discard', danger: true });
      input.disabled = false;
      if (!isSure) { input.focus(); return; }
    }
    restore();
  }
  async function save() {
    const text = input.value.trim();
    if (!text || text === item.text) { restore(); return; }
    input.disabled = true;
    const result = await window.api.editPlanItem(project.id, kind, item.line, text, item.key);
    // Awaited: the box takes the focus, and the field gets it back only once
    // the message has been dismissed.
    if (result?.error) { await alertDialog(`${result.error}\n\nYour text is still in the field.`, { title: 'The change was not saved' }); input.disabled = false; input.focus(); return; }
    finished = true;
    const was = item.text;
    // A click elsewhere saves too, so a slip is on the disk at once. Main refuses when the line is another one by then.
    globalThis.noteLineChanged?.(project.id, kind, was, text, result);
    Object.assign(item, { text, line: result.line, key: result.key });
    textEl.textContent = text;
    input.replaceWith(textEl);
    afterSave?.();
  }
  // Another program in front takes the focus off the field too, but the field
  // stays the active element: that is not leaving it.
  input.onblur = () => {
    if (finished || input.disabled || document.activeElement === input) return;
    // The save draws the list anew. Between press and click that would take the click away from what was pressed.
    const saving = document.querySelector?.(':active') ? pressOver().then(save) : save();
    Object.defineProperty(item, 'saving', { value: saving, configurable: true });
  };
  textEl.replaceWith(input);
  input.focus();
  input.select();
}

async function toggleFileLine(project, name, item, done) {
  await item.saving;
  const result = await window.api.setPlanItem(project.id, planKindFor(name), item.line, done, item.key);
  if (result?.error) { sayFailure(`“${item.text}” was not marked as ${done ? 'done' : 'open'}`, result.error, ''); return false; }
  await loadProjectFiles(project, { force: true });
  return true;
}

async function appendTodo(project, text) {
  const result = await window.api.appendPlanItem(project.id, 'todos', text);
  if (result?.error) { sayFailure('The todo was not added', result.error, 'Your text is still in the field.'); return false; }
  await loadProjectFiles(project, { force: true });
  return true;
}

// Text typed for a new todo, until it is added (typed-drafts.js). The cards and
// the Plan tab are drawn again meanwhile (a tick on another todo, a file a session
// wrote), and the field comes back with its text. After Escape it only comes back
// with "Add", and still has the text.
const todosLeft = new Set(); // projectIds
const todoPlace = (id) => `todo:${id}`;
const todoDrafts = {
  now: new Map(),
  fields: new Map(), // project → the field that was drawn last
  before: new Set(), // of these the text is from before, and not touched since (typed-kept.js)
  get(id) {
    if (!this.now.has(id)) {
      this.now.set(id, globalThis.TypedDrafts?.take(todoPlace(id)) || '');
      if (this.now.get(id)) this.before.add(id);
    }
    return this.now.get(id);
  },
  set(id, text) { this.now.set(id, text); this.before.delete(id); globalThis.TypedDrafts?.keep(todoPlace(id), text); },
  delete(id) { this.set(id, ''); },
  /** A window that was closed since may have left one. */
  look(id) { if (!this.get(id)) this.now.delete(id); },
  /** The field is drawn by itself. */
  isOpen(id) { return !todosLeft.has(id) && !!this.get(id); },
};

/** The field for a new todo on top of `list`. `onAdded` draws the list again. */
function openTodoField(project, list, onAdded, { focus = true } = {}) {
  if (list.querySelector('.ws-todo-input')) return;
  todosLeft.delete(project.id);
  if (focus) todoDrafts.look(project.id);
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'ws-input ws-todo-input';
  input.placeholder = 'What needs doing?';
  input.value = todoDrafts.get(project.id) || '';
  input.oninput = () => todoDrafts.set(project.id, input.value);
  input.onkeydown = async (e) => {
    if (e.key === 'Escape') { todosLeft.add(project.id); globalThis.KeptText?.clear(input); input.remove(); return; }
    if (e.key !== 'Enter') return;
    const text = input.value.trim();
    if (!text) return;
    input.disabled = true;
    // Gone while main writes it: a field drawn meanwhile would offer it a second time.
    todoDrafts.delete(project.id);
    if (await appendTodo(project, text)) { await onAdded(); return; }
    // A field that was drawn meanwhile can have another text already: both stay.
    const now = todoDrafts.get(project.id);
    todoDrafts.set(project.id, now ? `${text} ${now}` : text);
    const other = todoDrafts.fields.get(project.id);
    if (other && other !== input) other.value = todoDrafts.get(project.id);
    input.disabled = false;
  };
  todoDrafts.fields.set(project.id, input);
  list.prepend(input);
  if (focus || todoDrafts.before.has(project.id)) globalThis.KeptText?.mark(input, { verb: 'save' });
  if (focus) input.focus();
}

/** Open one of the project's own files on the Files tab, in the page's editor. */
function openProjectFileInEditor(project, name) {
  const state = filesState(project);
  state.selected = name;
  // A nested file only has a row in the tree once its folders are open.
  const sep = name.includes('/') ? '/' : '\\';
  const parts = name.split(sep);
  for (let i = 1; i < parts.length; i++) state.expanded.add(parts.slice(0, i).join(sep));
  setProjectTab(project, 'files');
  if (!projectViewer || projectViewer.style.display === 'none') showProjectOverview();
  else renderOverview();
}

/** The tab Plan. atTodos: with the todos in sight, which stand below the phases. */
function openPlanTab(project, { atTodos = false } = {}) {
  planState(project).atTodos = atTodos;
  if (atTodos && projectViewer) projectViewer._page = ''; // not where it was scrolled last
  setProjectTab(project, 'plan');
  if (!projectViewer || projectViewer.style.display === 'none') showProjectOverview();
  else renderOverview();
}

// --- Plan tab: phases from plan-tracker.md, the todos, and who worked on what ---
//
// Data comes from main (get-project-plan): the parsed tracker and todos plus
// the plan_links rows that say which session started or ticked an item. A
// phase or a todo can start a session with the item as its first prompt; the
// session is filed in the project (and a chosen track) and linked to the item.

const planTabState = new Map(); // projectId → { data, error, expanded: Set<phase line>, showDone }

function planState(project) {
  let state = planTabState.get(project.id);
  if (!state) {
    state = { data: null, error: null, expanded: new Set(), showDone: false };
    planTabState.set(project.id, state);
  }
  return state;
}

async function loadProjectPlan(project) {
  const state = planState(project);
  let result;
  try { result = await window.api.getProjectPlan(project.id); } catch (err) { result = { error: err.message }; }
  // The plan that was read before stays when this time there is no answer.
  if (result?.ok || !state.data) state.data = result?.ok ? result : null;
  state.error = state.data ? null : (result?.error || 'The plan could not be read. Open it on the Files tab.');
  return state;
}

function linksFor(data, kind, text) {
  return (data?.links || []).filter(l => l.file === kind && l.itemText === text);
}

/** Sessions linked to an item that are still known, most recent first. */
function linkedSessions(data, kind, text) {
  const seen = new Set();
  const out = [];
  for (const link of linksFor(data, kind, text).slice().reverse()) {
    if (seen.has(link.sessionId)) continue;
    seen.add(link.sessionId);
    const session = sessionMap.get(link.sessionId);
    if (session) out.push({ session, link });
  }
  return out;
}

function phasePrompt(data, phase) {
  const lines = [`Work on this phase of the plan. The tracker is ${data.trackerPath}` + (data.hasPlan ? ` and the plan itself is ${data.planPath}.` : '.'), '', `Phase: ${phase.title}`];
  const open = phase.items.filter(it => !it.done);
  if (open.length) { lines.push('', 'Open items:'); for (const it of open) lines.push(`- ${it.text}`); }
  lines.push('', 'When an item is finished, tick it in the tracker. Tick the phase heading once the whole phase is done.');
  return lines.join('\n');
}

function todoPrompt(data, item) {
  return `Work on this todo from ${data.todosPath}:\n\n${item.text}\n\nWhen it is done, tick it in todos.md.`;
}

/**
 * The rows that launch with a first prompt, filed under the item. One CLI is
 * registered, so there is one row; the list shape is kept so a second harness
 * is another entry rather than a rewrite of every caller.
 */
function startItemRows(project, track, prompt, planItem) {
  const target = launchTargetFor(project, track);
  const launch = async (runtime) => {
    const options = await resolveDefaultSessionOptions(target);
    options.runtime = runtime;
    options.initialPrompt = prompt;
    options.planItem = planItem;
    launchNewSession(target, options);
  };
  return [
    { label: 'Claude', icon: ICONS.claude(14), onClick: () => launch('claude') },
  ];
}

function showStartItemMenu(project, kind, itemText, prompt, anchor) {
  const planItem = { file: kind, itemText };
  const items = [{ head: 'Start a session on this' }, ...startItemRows(project, null, prompt, planItem)];
  const tracks = (project.tracks || []).filter(t => t.status !== 'done');
  if (tracks.length) {
    items.push({ sep: true }, { head: 'In a track' });
    for (const t of tracks) items.push({ label: t.name, icon: PICONS.list(13), submenu: startItemRows(project, t, prompt, planItem) });
  }
  showContextMenu(items, { anchor });
}

function linkedBadge(project, data, kind, text) {
  const linked = linkedSessions(data, kind, text);
  if (!linked.length) return null;
  const badge = document.createElement('button');
  badge.type = 'button';
  badge.className = 'ws-plan-links';
  badge.title = linked.map(({ session }) => sessionTitle(session)).join('\n');
  badge.textContent = `${linked.length} session${linked.length === 1 ? '' : 's'}`;
  badge.onclick = (e) => {
    e.stopPropagation();
    if (linked.length === 1) { openSession(linked[0].session); return; }
    showContextMenu([{ head: 'Sessions that worked on this' }, ...linked.map(({ session, link }) => ({
      label: sessionTitle(session), icon: cliIcon(session, 13),
      hint: `${link.kind === 'started' ? 'started' : 'ticked'} · ${formatDate(new Date(link.at))}`,
      onClick: () => openSession(session),
    }))], { anchor: e.currentTarget });
  };
  return badge;
}

/** What the Plan tab draws from, so a refetch that changed nothing draws nothing. */
function planSignature(state) {
  const data = state.data;
  if (!data) return 'error:' + (state.error || '');
  return JSON.stringify([
    (data.plan?.phases || []).map(p => [p.line, p.title, p.done, (p.items || []).map(i => [i.line, i.text, i.done])]),
    (data.todos || []).map(t => [t.line, t.text, t.done]),
    (data.links || []).map(l => [l.file, l.itemText, l.sessionId, l.kind]),
  ]);
}

function renderPlanTab(project, body) {
  const state = planState(project);
  // Only the first look at a project has nothing to show. A refresh keeps what
  // is on screen — a running session writes constantly, and blanking the tab
  // each time made the todos flicker away and took any open field with them.
  if (state.data || state.error) renderPlanBody(project, body, state);
  else body.innerHTML = '<div class="ws-plan"><div class="ws-card-text muted">Loading the plan…</div></div>';
  const before = planSignature(state);
  loadProjectPlan(project).then(() => {
    if (selectedProject()?.id !== project.id || projectTab(project) !== 'plan') return;
    if (!projectViewer.contains(body)) return;
    // Redraw only when the plan or the todos actually moved, so a field being
    // typed into survives a refresh that changed nothing. A field that is open
    // holds the redraw off entirely; the next refresh picks it up.
    if (editingInPage()) return;
    if (planSignature(state) !== before || (!state.data && !state.error)) renderPlanBody(project, body, state);
    renderPlanMeta(project);
  });
}

function renderPlanBody(project, body, state) {
  const data = state.data;
  const plan = data?.plan || { phases: [], done: 0, total: 0, next: null };
  const todos = data?.todos || [];
  const open = todos.filter(t => !t.done);
  const doneTodos = todos.filter(t => t.done);
  const pct = plan.total ? Math.round((plan.done / plan.total) * 100) : 0;
  const back = rememberFocus(body);

  body.innerHTML = `
    <div class="ws-plan">
      <div class="ws-card ws-plan-card">
        <div class="ws-card-h">
          <span class="ws-card-title">Plan</span>
          <span class="ws-card-meta">${plan.total ? `${plan.done} of ${plan.total} phases` : ''}</span>
          <span class="ws-flex"></span>
          <button type="button" class="ws-ghost ws-ghost--sm" id="plan-open-plan" title="The plan as written">plan.md</button>
          <button type="button" class="ws-ghost ws-ghost--sm" id="plan-open-tracker" title="The phases Switchboard reads">plan-tracker.md</button>
        </div>
        ${plan.total ? `<div class="ws-progress"><div class="ws-progress-fill" style="width:${pct}%"></div></div>` : ''}
        <div class="ws-phases" id="ws-phases"></div>
      </div>
      <div class="ws-card ws-plan-card">
        <div class="ws-card-h">
          <span class="ws-card-title">Todos</span>
          <span class="ws-card-meta">${open.length ? `${open.length} open` : ''}</span>
          <span class="ws-flex"></span>
          ${doneTodos.length ? `<button type="button" class="ws-ghost ws-ghost--sm ws-ghost--muted" id="plan-todo-done">${state.showDone ? 'Hide done' : `Show ${doneTodos.length} done`}</button>` : ''}
          <button type="button" class="ws-ghost ws-ghost--sm" id="plan-todo-add">${PICONS.plus(11)}<span>Add</span></button>
        </div>
        <div class="ws-todos" id="ws-plan-todos"></div>
      </div>
    </div>`;

  body.querySelector('#plan-open-plan').onclick = () => openProjectFileInEditor(project, 'plan.md');
  body.querySelector('#plan-open-tracker').onclick = () => openProjectFileInEditor(project, 'plan-tracker.md');

  const phasesEl = body.querySelector('#ws-phases');
  if (state.error) {
    phasesEl.innerHTML = `<div class="ws-card-text muted">${escapeHtml(plainWords(state.error).text)}</div>`;
  } else if (!plan.total) {
    phasesEl.innerHTML = `<div class="ws-card-text muted">${data?.hasPlan
      ? 'plan.md is written, but plan-tracker.md has no phases yet. Ask a session to keep the tracker up to date, or add phases to it as "## Phase 1: …" headings with "- [ ]" items.'
      : 'No plan yet. Ask a session for one: it writes plan.md and keeps the phases in plan-tracker.md.'}</div>`;
  } else {
    plan.phases.forEach((phase, index) => phasesEl.appendChild(buildPhaseRow(project, state, phase, index)));
  }

  const todosEl = body.querySelector('#ws-plan-todos');
  const shown = state.showDone ? todos : open;
  if (!shown.length) {
    todosEl.innerHTML = `<div class="ws-card-text muted">${todos.length ? 'Everything is done.' : 'Nothing open. Any session can add to todos.md, or add one here.'}</div>`;
  }
  for (const item of shown) todosEl.appendChild(buildTodoRow(project, state, item));

  const toggleDone = body.querySelector('#plan-todo-done');
  if (toggleDone) toggleDone.onclick = () => { state.showDone = !state.showDone; renderPlanBody(project, body, state); };
  const added = async () => { await loadProjectPlan(project); renderPlanBody(project, body, state); };
  body.querySelector('#plan-todo-add').onclick = () => openTodoField(project, todosEl, added);
  if (todoDrafts.isOpen(project.id)) openTodoField(project, todosEl, added, { focus: false });
  back();
  if (state.atTodos && data) {
    state.atTodos = false;
    todosEl.closest('.ws-plan-card').scrollIntoView({ block: 'start' });
  }
}

function buildPhaseRow(project, state, phase, index) {
  const data = state.data;
  const plan = data.plan;
  const isNext = plan.next && plan.next.line === phase.line;
  const hasItems = phase.items.length > 0;
  // The next phase opens by default; the user can still fold it.
  if (!state.collapsed) state.collapsed = new Set();
  const expanded = hasItems && ((isNext && !state.collapsed.has(phase.line)) || state.expanded.has(phase.line));

  const row = document.createElement('div');
  row.className = 'ws-phase' + (phase.done ? ' done' : '') + (isNext ? ' next' : '') + (expanded ? ' expanded' : '');

  const head = document.createElement('div');
  head.className = 'ws-phase-head';
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.className = 'ws-phase-box';
  box.checked = !!phase.done;
  box.title = phase.done ? 'Mark the phase as not done' : 'Mark the whole phase as done';
  box.setAttribute('aria-label', phase.title);
  box.onclick = (e) => e.stopPropagation();
  box.onchange = async () => {
    const back = rememberFocus(projectViewer);
    box.disabled = true;
    const result = await window.api.setPlanItem(project.id, 'plan', phase.line, box.checked, phase.key);
    if (result?.error) { sayFailure(`The phase “${phase.title}” was not marked`, result.error, ''); box.disabled = false; box.checked = !box.checked; return; }
    await reloadPlanAndRender(project, state);
    back();
  };
  const title = document.createElement('span');
  title.className = 'ws-phase-title';
  title.textContent = phase.title;
  const meta = document.createElement('span');
  meta.className = 'ws-phase-meta';
  meta.textContent = hasItems ? `${phase.ticked}/${phase.items.length}` : (isNext ? 'next' : '');
  head.append(box, title, meta);
  const linked = linkedBadge(project, data, 'plan', phase.title);
  if (linked) head.appendChild(linked);
  head.appendChild(Object.assign(document.createElement('span'), { className: 'ws-flex' }));
  if (!phase.done) {
    const start = document.createElement('button');
    start.type = 'button';
    start.className = 'ws-ghost ws-ghost--sm ws-phase-start';
    start.innerHTML = `${PICONS.play(11)}<span>Start</span>`;
    start.title = `Start a session on "${phase.title}"`;
    start.onclick = (e) => { e.stopPropagation(); showStartItemMenu(project, 'plan', phase.title, phasePrompt(data, phase), e.currentTarget); };
    head.appendChild(start);
  }
  if (hasItems) {
    const chevron = document.createElement('span');
    chevron.className = 'ws-phase-chevron';
    chevron.innerHTML = expanded ? PICONS.chevronDown(11) : PICONS.chevronRight(11);
    pressable(chevron, { label: `Items of ${phase.title}`, expanded });
    head.appendChild(chevron);
    head.onclick = () => {
      const open = !row.classList.contains('expanded');
      row.classList.toggle('expanded', open);
      chevron.innerHTML = open ? PICONS.chevronDown(11) : PICONS.chevronRight(11);
      chevron.setAttribute('aria-expanded', String(open));
      if (open) { state.expanded.add(phase.line); state.collapsed.delete(phase.line); }
      else { state.expanded.delete(phase.line); state.collapsed.add(phase.line); }
    };
  }
  row.appendChild(head);

  if (hasItems) {
    const list = document.createElement('div');
    list.className = 'ws-phase-items';
    for (const item of phase.items) {
      const line = document.createElement('div');
      line.className = 'ws-todo ws-phase-item' + (item.done ? ' done' : '');
      const itemBox = document.createElement('input');
      itemBox.type = 'checkbox';
      itemBox.checked = item.done;
      itemBox.setAttribute('aria-label', item.text);
      itemBox.onchange = async () => {
        const back = rememberFocus(projectViewer);
        itemBox.disabled = true;
        await item.saving;
        const result = await window.api.setPlanItem(project.id, 'plan', item.line, itemBox.checked, item.key);
        if (result?.error) { sayFailure(`“${item.text}” was not marked`, result.error, ''); itemBox.disabled = false; itemBox.checked = !itemBox.checked; return; }
        await reloadPlanAndRender(project, state);
        back();
      };
      const text = document.createElement('span');
      text.className = 'ws-todo-text';
      text.title = 'Double-click to edit';
      text.textContent = item.text;
      text.ondblclick = () => editItemInline(project, 'plan', item, text, () => loadProjectPlan(project));
      line.append(itemBox, text);
      addItemEditButton(text);
      const itemLinked = linkedBadge(project, data, 'plan', item.text);
      if (itemLinked) line.appendChild(itemLinked);
      if (!item.done) {
        const startItem = document.createElement('button');
        startItem.type = 'button';
        startItem.className = 'ws-item-start';
        startItem.title = 'Start a session on this item';
        startItem.innerHTML = PICONS.play(10);
        startItem.onclick = (e) => {
          e.preventDefault();
          e.stopPropagation();
          const prompt = `Work on this item from phase "${phase.title}" of the plan. The tracker is ${data.trackerPath}.\n\n${item.text}\n\nWhen it is done, tick it in the tracker.`;
          showStartItemMenu(project, 'plan', item.text, prompt, e.currentTarget);
        };
        line.appendChild(startItem);
      }
      list.appendChild(line);
    }
    row.appendChild(list);
  }
  return row;
}

function buildTodoRow(project, state, item) {
  const data = state.data;
  const line = document.createElement('div');
  line.className = 'ws-todo' + (item.done ? ' done' : '');
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.checked = item.done;
  box.title = item.done ? 'Mark open' : 'Mark done';
  box.setAttribute('aria-label', item.text);
  box.onchange = async () => {
    const back = rememberFocus(projectViewer);
    box.disabled = true;
    await item.saving;
    const result = await window.api.setPlanItem(project.id, 'todos', item.line, box.checked, item.key);
    if (result?.error) { sayFailure(`“${item.text}” was not marked`, result.error, ''); box.disabled = false; box.checked = !box.checked; return; }
    await loadProjectFiles(project, { force: true });
    await reloadPlanAndRender(project, state);
    back();
  };
  const text = document.createElement('span');
  text.className = 'ws-todo-text';
  text.title = 'Double-click to edit';
  text.textContent = item.text;
  text.ondblclick = () => editItemInline(project, 'todos', item, text, () => loadProjectFiles(project, { force: true }));
  line.append(box, text);
  addItemEditButton(text);
  const linked = linkedBadge(project, data, 'todos', item.text);
  if (linked) line.appendChild(linked);
  if (!item.done) {
    const start = document.createElement('button');
    start.type = 'button';
    start.className = 'ws-item-start';
    start.title = 'Start a session on this todo';
    start.innerHTML = PICONS.play(10);
    start.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      showStartItemMenu(project, 'todos', item.text, todoPrompt(data, item), e.currentTarget);
    };
    line.appendChild(start);
  }
  return line;
}

async function reloadPlanAndRender(project, state) {
  await loadProjectPlan(project);
  await loadProjectFiles(project, { force: true });
  const body = projectViewer?.querySelector('#ws-body');
  if (!body || selectedProject()?.id !== project.id || projectTab(project) !== 'plan') return;
  renderPlanBody(project, body, state);
  renderPlanMeta(project);
}

// A session ticked something, or a file changed on disk: refresh what shows it.
window.api.onProjectPlanChanged?.((projectId) => {
  const project = findTreeProject(projectId);
  if (!project) return;
  // The cached plan is kept: renderPlanTab refetches and only redraws when the
  // plan or the todos actually moved, so the tab never blanks.
  loadProjectFiles(project, { force: true }).then(() => {
    if (selectedProject()?.id !== projectId || activeTab !== 'projects') return;
    if (projectsUi.working) { renderPanes(project); return; }
    if (projectViewer && projectViewer.style.display !== 'none') {
      if (editingInPage()) return;
      const tab = projectTab(project);
      if (tab === 'plan') renderPlanTab(project, projectViewer.querySelector('#ws-body'));
      else renderPlanMeta(project); // all that the other tabs show of the plan
      // The cards alone: a tick must not take the page back to its top.
      const side = tab === 'overview' && projectViewer.querySelector('#ws-side');
      if (side && side._shown !== sideCardsKey(project)) renderSideCards(project, side);
    }
  });
});

// --- Files tab: the project folder with an editor beside it ---
//
// One ViewerPanel serves the whole page. Its DOM moves between renders rather
// than being rebuilt, so an unsaved edit survives the re-render that every
// projects-changed event triggers, and the file is not reloaded underneath
// the cursor. Saving CLAUDE.md or AGENTS.md goes through save-project-brief,
// which writes both files as long as they have the same text.

const FILES_LIST_TTL_MS = 10 * 1000;
// Files the brief names and the agent creates on demand; opening one from a
// card creates it so there is something to edit.
const PROJECT_OWN_FILES = ['plan.md', 'plan-tracker.md', 'todos.md', 'memory.md'];
let projectEditor = null; // { host, panel, projectId, rel, requestedPath }

function filesState(project) {
  if (!projectsUi.filesByProject) projectsUi.filesByProject = {};
  let state = projectsUi.filesByProject[project.id];
  if (!state) {
    state = projectsUi.filesByProject[project.id] = { expanded: new Set(), selected: null, cache: new Map() };
  }
  return state;
}

function ensureProjectEditor() {
  if (projectEditor) return projectEditor;
  const host = document.createElement('div');
  host.className = 'ws-editor-panel';
  const panel = new ViewerPanel(host, {
    fileMenu: (...args) => window.FileMenu.showTextMenu(...args),
    language: 'auto', storageKey: 'markdownPreviewMode',
    onSave: (filePath, content, base) => saveProjectEditorFile(filePath, content, base),
    openTarget: openProjectLink,
  });
  projectEditor = { host, panel, projectId: null, rel: null };
  return projectEditor;
}

function isBriefFile(rel) {
  return rel === 'CLAUDE.md' || rel === 'AGENTS.md';
}

async function saveProjectEditorFile(filePath, content, base) {
  const ed = projectEditor;
  const project = ed ? findTreeProject(ed.projectId) : null;
  if (!project) return { ok: false };
  const { rel } = ed;   // another file may be open when the answer comes
  let result;
  if (isBriefFile(rel)) {
    result = await window.api.saveProjectBrief(project.id, content, { file: rel, base });
  } else {
    result = await window.api.saveFileForPanel(filePath, content, base);
  }
  // The panel says why in its notice.
  if (!result || result.error || result.ok === false) return { ...result, ok: false };
  const saved = typeof result.content === 'string' ? result.content : content;
  if (['CLAUDE.md', 'plan.md', 'plan-tracker.md', 'todos.md'].includes(rel)) {
    projectsUi.files.set(fileKey(project, rel), { content: saved, at: Date.now() });
    renderPlanMeta(project);
  }
  // The brief comes back with its folder block restored when the user had
  // removed it; the panel shows what is on disk now.
  return { ok: true, content: saved, note: result.note };
}

/** `file` relative to the project folder, as the rows of the tree have it, or null when it is not inside it. */
function projectRelative(root, file) {
  const forward = value => value.replace(/\\/g, '/').replace(/\/+$/, '');
  const fold = value => (window.api.platform === 'win32' ? value.toLowerCase() : value);
  const base = forward(root) + '/';
  const target = forward(file);
  if (!fold(target).startsWith(fold(base))) return null;
  const relative = target.slice(base.length);
  return window.api.platform === 'win32' ? relative.replace(/\//g, '\\') : relative;
}

// A link in a file of the project opens in the tree's editor. Anything else, and
// a link that would drop unsaved edits, is shown read-only with a way back.
function openProjectLink(target) {
  const ed = projectEditor;
  const project = findTreeProject(ed.projectId);
  const rel = project && projectRelative(project.root, target.filePath);
  if (!rel || ed.panel.isDirty() || ed.panel.viewingLink()) return ed.panel.openLinked(target);
  return openFileInProjectEditor(project, rel, { target });
}

async function openFileInProjectEditor(project, rel, { allowExternal = false, target } = {}) {
  const state = filesState(project);
  state.selected = rel;
  const request = state.openRequest = (state.openRequest || 0) + 1;
  const host = projectViewer?.querySelector('#ws-editor');
  if (!host) return;
  projectViewer.querySelectorAll('.ws-file-row').forEach(r => r.classList.toggle('selected', r.dataset.rel === rel));
  const ed = ensureProjectEditor();
  const filePath = project.root + '/' + rel;
  // Same file already open: keep the editor and whatever is typed in it. The
  // same goes for the file a link was followed from: a click in the tree goes
  // back to it, a re-render of the tab leaves the linked file on screen.
  // Compared with the path that was asked for: panel.filePath is main's answer,
  // a real path, which on Windows has backslashes and so never equals this one.
  // A click on a preview reads it again: nothing is typed there, and the watch
  // does not see it when only the pictures or styles of an HTML page change.
  const again = allowExternal && ed.panel._mediaMode && !ed.panel.viewingLink();
  // A line is one of the source, which a preview does not show.
  const asText = !!target?.length && !ed.panel.showsText();
  if (!again && !asText && ed.projectId === project.id && ed.rel === rel && ed.requestedPath === filePath) {
    host.replaceChildren(ed.host);
    if (allowExternal) ed.panel.backToStart();
    ed.panel.reveal(target);
    return;
  }
  let result;
  try { result = await readWithEditor(window.api.readProjectFile(project.root, rel, { asText: !!target?.length }), host); } catch (err) { result = { ok: false, error: err.message }; }
  // The project's own files are not made up front; opening one to write it
  // is the moment it comes into being.
  if (!result?.ok && PROJECT_OWN_FILES.includes(rel)) {
    const created = await window.api.createProjectFile(project.id, rel);
    if (created?.ok) {
      // Again with the editor: it can be what was missing.
      try { result = await readWithEditor(window.api.readProjectFile(project.root, rel), host); } catch (err) { result = { ok: false, error: err.message }; }
      filesState(project).cache.clear();
    }
  }
  if (state.openRequest !== request || !host.isConnected || selectedProject()?.id !== project.id) return;
  // A click on it shows why, with the ways to open it elsewhere, as the panel beside a terminal does.
  const unavailable = allowExternal && result?.code === 'PREVIEW_UNAVAILABLE' ? result.error : '';
  if (result?.code === 'PREVIEW_UNAVAILABLE' && !unavailable) {
    state.selected = ed.projectId === project.id ? ed.rel : null;
    projectViewer.querySelectorAll('.ws-file-row').forEach(row => row.classList.toggle('selected', row.dataset.rel === state.selected));
    if (target) ed.panel.notice.say(result.error);
    return;
  }
  if (!result?.ok && !unavailable) {
    host.innerHTML = `<div class="ws-editor-empty">${escapeHtml(result?.error || 'This file could not be opened. Refresh the files and try again.')}</div>`;
    return;
  }
  ed.projectId = project.id;
  ed.rel = rel;
  ed.requestedPath = filePath;
  host.replaceChildren(ed.host);
  ed.panel.open(`${project.name} · ${rel}`, result.filePath || filePath, result.content || '', { ...result, unavailable, target });
}

async function listProjectDir(project, state, rel) {
  const cached = state.cache.get(rel);
  if (cached && Date.now() - cached.at < FILES_LIST_TTL_MS) return cached.entries;
  let result;
  const generation = state.cacheGeneration || 0;
  try { result = await window.api.listProjectDirectory(project.root, rel); } catch (err) { result = { ok: false, error: err.message }; }
  if (generation !== (state.cacheGeneration || 0)) return [];
  const entries = result?.ok ? result.entries : [];
  // Main lists only the first entries of a very full folder.
  const more = result?.ok && result.truncated ? result.total - entries.length : 0;
  state.cache.set(rel, { at: Date.now(), entries, more, error: result?.ok ? null : (result?.error || 'This folder could not be read. Refresh the files to try again.') });
  return entries;
}

async function applyProjectFileAction(change) {
  for (const [projectId, state] of Object.entries(projectsUi.filesByProject || {})) {
    const project = findTreeProject(projectId);
    if (!project) continue;
    state.cache.clear();
    state.cacheGeneration = (state.cacheGeneration || 0) + 1;
    state.renderRequest = (state.renderRequest || 0) + 1;
    const selected = remapFileActionRelative(project.root, state.selected, change);
    if (selected !== state.selected) state.openRequest = (state.openRequest || 0) + 1;
    state.selected = selected;
    state.expanded = new Set([...state.expanded].map(rel => remapFileActionRelative(project.root, rel, change)).filter(Boolean));
    for (const key of projectsUi.files.keys()) {
      if (!key.startsWith(projectId + ':')) continue;
      const rel = key.slice(projectId.length + 1);
      if (remapFileActionRelative(project.root, rel, change) !== rel) projectsUi.files.delete(key);
    }
  }
  const ed = projectEditor;
  if (ed) {
    await ed.panel.saveDone();
    // The file of the tree, and the ones its links led to.
    const project = findTreeProject(ed.projectId);
    const rel = project ? remapFileActionRelative(project.root, ed.rel, change) : ed.rel;
    if (rel !== ed.rel) {
      ed.rel = rel;
      // The same file is still open: a click on its new name must not read it
      // again. A preview is read again: the address of an HTML page has its path in it.
      const preview = ed.panel._mediaMode && !ed.panel.viewingLink();
      ed.requestedPath = rel && !preview ? project.root + '/' + rel : null;
      if (!rel) ed.projectId = null;
    }
    const wasOpen = !!ed.panel.filePath;
    const shown = await ed.panel.followMoves(filePath => remapFileActionPath(filePath, change),
      project && rel && `${project.name} · ${rel}`);
    if (wasOpen && !shown) {
      ed.projectId = null;
      ed.rel = null;
      ed.requestedPath = null;
      const host = projectViewer?.querySelector('#ws-editor');
      if (host?.contains(ed.host)) host.innerHTML = '<div class="ws-editor-empty">Pick a file to read or edit it here.</div>';
    }
  }
  const project = selectedProject();
  const list = projectViewer?.querySelector('#ws-files-list');
  if (project && list?.isConnected) await renderFileTree(project, list, filesState(project));
}

async function renderFileTree(project, list, state) {
  const request = state.renderRequest = (state.renderRequest || 0) + 1;
  const rows = [];
  async function walk(rel, depth) {
    const entries = await listProjectDir(project, state, rel);
    for (const entry of entries) {
      rows.push({ entry, depth });
      if (entry.type === 'directory' && state.expanded.has(entry.relativePath)) await walk(entry.relativePath, depth + 1);
    }
    // A list that is not the whole folder, or not read at all, must not look like one.
    const { more, error } = state.cache.get(rel) || {};
    if (more) rows.push({ note: `${more.toLocaleString()} more are not shown`, depth });
    if (error && rel) rows.push({ note: error, depth });
  }
  await walk('', 0);
  window.FoldAll?.paintTree(projectViewer?.querySelector('#ws-files-fold'), state);
  if (!list.isConnected || state.renderRequest !== request) return;
  if (window.FilesByHand?.busy()) return;   // a name is being typed in it: it draws the list afterwards
  // Asked at every change of a session: rows that are the same stay, with the
  // focus and the scroll place in them.
  const shown = JSON.stringify([state.selected, state.cache.get('')?.error, rows.map(({ entry, depth, note }) => (entry
    ? [entry.relativePath, entry.type, entry.viewable, depth, entry.type === 'directory' && state.expanded.has(entry.relativePath)] : [note, depth]))]);
  if (list._shown === shown) return;
  list._shown = shown;
  const back = rememberFocus(list);
  list.replaceChildren();
  const rootError = state.cache.get('')?.error;
  if (rootError) { list.innerHTML = `<div class="ws-card-text muted">${escapeHtml(rootError)}</div>`; return; }
  if (!rows.length) { list.innerHTML = '<div class="ws-card-text muted">The project folder is empty.</div>'; return; }
  for (const { entry, depth, note } of rows) {
    if (note) {
      const line = document.createElement('div');
      line.className = 'ws-card-text muted';
      line.style.paddingLeft = `${10 + depth * 14}px`;
      line.textContent = note;
      list.appendChild(line);
      continue;
    }
    const isDir = entry.type === 'directory';
    const open = isDir && state.expanded.has(entry.relativePath);
    const row = document.createElement('div');
    row.className = 'ws-file-row' + (isDir ? ' is-dir' : '') + (!isDir && entry.type !== 'file' ? ' is-binary' : '') +
      (state.selected === entry.relativePath ? ' selected' : '');
    row.dataset.rel = entry.relativePath;
    pressable(row, isDir ? { expanded: open } : {});
    window.FilesByHand?.markRow(row, project);
    bindFileEntryMenu(row, project.root, entry, () => openFileInProjectEditor(project, entry.relativePath, { allowExternal: true }));
    row.style.paddingLeft = `${10 + depth * 14}px`;
    row.title = entry.type === 'file' && entry.viewable === false ? entry.relativePath + '\nCannot be shown here' : entry.relativePath;
    row.innerHTML = `<span class="ws-file-icon">${isDir ? (open ? '&#9662;' : '&#9656;') : ''}</span><span class="ws-file-name">${escapeHtml(entry.name)}</span>`;
    row.onclick = async () => {
      if (isDir) {
        if (open) state.expanded.delete(entry.relativePath); else state.expanded.add(entry.relativePath);
        await renderFileTree(project, row.parentElement, state); // it can be in another list by now (renderFilesTab)
        return;
      }
      // A link too: main opens the file it leads to, or says why not.
      openFileInProjectEditor(project, entry.relativePath, { allowExternal: true });
    };
    list.appendChild(row);
  }
  back();
}

let projectFinder = null; // { projectId, finder }: the field of find-in-files.js, kept like the editor

function finderOfProject(project) {
  if (projectFinder?.projectId === project.id) return projectFinder.finder;
  projectFinder?.finder.dispose();
  const finder = window.FindInFiles.create({
    open: (path, place) => {
      const now = findTreeProject(project.id);
      // The names of the list are as the system writes them.
      const rel = window.api.platform === 'win32' ? path.replace(/\//g, '\\') : path;
      if (now) openFileInProjectEditor(now, rel, { target: place ? { ...place, focus: false } : undefined });
    },
    leave: () => projectViewer?.querySelector('.ws-file-row')?.focus(),
  });
  projectFinder = { projectId: project.id, finder };
  return finder;
}

let projectFileList = null; // { projectId, list }: the file list that was drawn last

async function renderFilesTab(project, body) {
  body.classList.add('ws-body--files');
  body.innerHTML = `
    <div class="ws-files">
      <div class="ws-files-side">
        <div class="ws-files-head"><span class="ws-card-title">Files</span><span class="ws-flex"></span><button type="button" class="ws-ghost ws-files-action" id="ws-files-fold"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path class="fold-in" d="m7 4 5 5 5-5M7 20l5-5 5 5"/><path class="fold-out" d="m7 9 5-5 5 5M7 15l5 5 5-5"/></svg></button><button type="button" class="ws-ghost ws-files-action" id="ws-files-open" title="Open folder" aria-label="Open folder">${PICONS.open(14)}</button><button type="button" class="ws-ghost ws-files-action" id="ws-files-refresh" title="Refresh files" aria-label="Refresh files">${PICONS.refresh(14)}</button></div>
        <div class="ws-files-list" id="ws-files-list"></div>
        <div class="ws-help ws-files-hint">CLAUDE.md is the brief every session reads. Attached folders are not listed here.</div>
      </div>
      <div class="ws-editor" id="ws-editor"><div class="ws-editor-empty">Pick a file to read or edit it here.</div></div>
    </div>`;
  const state = filesState(project);
  const list = body.querySelector('#ws-files-list');
  // The rows of before stay until the folders are read. Without them the keyboard went from its row
  // to a button beside the list, and the next key was lost.
  if (projectFileList?.projectId === project.id) list.append(...projectFileList.list.querySelectorAll('.ws-file-row'));
  projectFileList = { projectId: project.id, list };
  const finder = finderOfProject(project);
  finder.setFolder(project.root);
  finder.mount(list.parentElement, list);
  window.FindInFiles.onFindKey(list, finder.focus);
  window.FindInFiles.onReplaceKey(list, finder.replace);
  window.FilesByHand?.bind(project, list, body.querySelector('#ws-files-open'));
  body.querySelector('#ws-files-open').onclick = () => window.FileMenu.openFolder(project.root);
  window.FoldAll?.bindTree(body.querySelector('#ws-files-fold'), project, list, state);
  body.querySelector('#ws-files-refresh').onclick = async () => {
    state.cache.clear();
    await renderFileTree(project, list, state);
  };
  await renderFileTree(project, list, state);
  list.scrollTop = state.top || 0;
  list.onscroll = () => { state.top = list.scrollTop; };
  if (state.selected && selectedProject()?.id === project.id) await openFileInProjectEditor(project, state.selected);
}

/** True when plan.md holds more than its heading and the template comment. */
function hasPlanText(content) {
  if (!content) return false;
  const stripped = content.replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/)
    .filter(line => line.trim() && !/^#\s/.test(line.trim()));
  return stripped.length > 0;
}

const DROP_FILES = 'Drop them here: they are copied into added-files/ in the project folder.';

// The words on the card are there while files are dragged over the window, not all the time.
{
  let last = 0;
  const show = (on) => document.body?.classList.toggle('files-dragged', on);
  document.addEventListener?.('dragover', (event) => {
    if (!event.dataTransfer?.types?.includes('Files')) return;
    show(true);
    clearTimeout(last);
    last = setTimeout(show, 400, false); // it comes several times a second, and nothing says that the files left the window
  }, true);
}

function bindAddedFilesCard(project, side) {
  const dropZone = side.querySelector('#ws-added-files-drop');
  if (!dropZone) return;
  let dragDepth = 0;
  const setOver = (over) => dropZone.classList.toggle('is-over', over);

  dropZone.addEventListener('dragenter', (event) => {
    event.preventDefault();
    event.stopPropagation();
    dragDepth++;
    setOver(true);
  });
  dropZone.addEventListener('dragover', (event) => {
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'copy';
  });
  dropZone.addEventListener('dragleave', (event) => {
    event.preventDefault();
    event.stopPropagation();
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) setOver(false);
  });
  dropZone.addEventListener('drop', async (event) => {
    event.preventDefault();
    event.stopPropagation();
    dragDepth = 0;
    setOver(false);
    const sourcePaths = Array.from(event.dataTransfer.files || []).map(file => {
      try { return window.api.getPathForFile(file); } catch { return ''; }
    }).filter(Boolean);
    if (!sourcePaths.length) return;

    dropZone.classList.add('is-busy');
    const label = dropZone.querySelector('.ws-added-drop-label');
    if (label) label.textContent = `Adding ${sourcePaths.length} file${sourcePaths.length === 1 ? '' : 's'}…`;
    let result;
    try { result = await window.api.addProjectFiles(project.id, sourcePaths); }
    catch (err) { result = { error: err.message }; }
    if (!result?.ok) {
      dropZone.classList.remove('is-busy');
      if (label) label.textContent = DROP_FILES;
      sayFailure('The files were not added to the project', result?.error, 'You can also copy them into its folder yourself.');
      return;
    }

    project.addedFiles = result.files || [];
    project.addedFilesPath = result.dirPath || project.addedFilesPath;
    filesState(project).cache.clear();
    recentFilesByProject.delete(project.id);
    renderSideCards(project, side);
    if (result.errors?.length) sayFailure(`${result.added?.length ? 'Not all files were' : 'No file was'} added to the project`, '', result.errors.join('\n'));
  });
}

// Recent Files on the Overview. The side cards redraw several times while a
// page loads, so one listing is reused for a few seconds.
const recentFilesByProject = new Map(); // projectId → { at, files, error, pending }

function loadRecentFiles(project) {
  const entry = recentFilesByProject.get(project.id);
  if (entry?.pending) return entry.pending;
  if (entry && Date.now() - entry.at < FILES_LIST_TTL_MS) return Promise.resolve(entry);
  const pending = Promise.resolve()
    .then(() => window.api.listRecentProjectFiles(project.id))
    .then(result => (result?.ok ? { at: Date.now(), files: result.files, error: null } : { at: 0, files: [], error: result?.error || 'The files could not be listed. The Files tab shows the folder.' }))
    .catch(err => ({ at: 0, files: [], error: err.message }))
    .then(next => { recentFilesByProject.set(project.id, next); return next; });
  recentFilesByProject.set(project.id, { at: 0, files: entry?.files ?? null, error: entry?.error ?? null, pending });
  return pending;
}

function recentFilesHtml(project) {
  const entry = recentFilesByProject.get(project.id);
  if (!entry || entry.files === null) return '<div class="ws-card-text muted">Looking for files…</div>';
  if (entry.error) return `<div class="ws-card-text muted">${escapeHtml(entry.error)}</div>`;
  if (!entry.files.length) return '<div class="ws-card-text muted">Nothing yet besides the brief.</div>';
  return entry.files.map(file => {
    const dir = file.relativePath.slice(0, file.relativePath.length - file.name.length).replace(/[\\/]$/, '');
    return `<button type="button" class="ws-frow ws-recent-file" data-rel="${escapeHtml(file.relativePath)}" title="${escapeHtml(file.relativePath)}">` +
      `<span class="ws-frow-icon">${PICONS.file(13)}</span>` +
      `<span class="ws-recent-file-name">${escapeHtml(file.name)}</span>` +
      (dir ? `<span class="ws-recent-file-dir">${escapeHtml(dir)}</span>` : '') +
      `<span class="ws-flex"></span><span class="ws-card-meta">${escapeHtml(formatDate(new Date(file.added)))}</span>` +
      `</button>`;
  }).join('');
}

function bindRecentFilesCard(project, side) {
  const list = side.querySelector('#ws-recent-files');
  if (!list) return;
  side.querySelector('#ws-recent-files-all').onclick = () => { setProjectTab(project, 'files'); renderOverview(); };
  const bindRows = () => list.querySelectorAll('.ws-recent-file').forEach(row => {
    row.onclick = () => openProjectFileInEditor(project, row.dataset.rel);
  });
  bindRows();
  loadRecentFiles(project).then(() => {
    if (!list.isConnected || selectedProject()?.id !== project.id) return;
    const html = recentFilesHtml(project);
    if (list._html === html) return;
    list._html = html;
    if (projectFolderTrouble(project) && !editingInPage()) { renderSideCards(project, side); return; }
    list.innerHTML = html;
    bindRows();
  });
}

/**
 * Why the folder of the project cannot be read, when nothing of it is known: then "No plan yet"
 * would be wrong. On a share that is silent for a while the plan and the todos of before stay.
 */
function projectFolderTrouble(project) {
  const known = ['plan-tracker.md', 'plan.md', 'todos.md'].some(name => fileContent(project, name));
  return known ? null : recentFilesByProject.get(project.id)?.error || null;
}

const TODOS_IN_CARD = 8;

function renderSideCards(project, side) {
  side._shown = sideCardsKey(project);
  const gone = projectFolderTrouble(project);
  if (gone) {
    side.innerHTML = `<div class="ws-card"><div class="ws-card-h"><span class="ws-card-title">Project folder</span></div><div class="ws-card-text">${escapeHtml(gone)}</div></div>`;
    loadRecentFiles(project).then((entry) => { if (!entry.error && side.isConnected && !editingInPage()) renderSideCards(project, side); });
    return;
  }
  const plan = parsePlan(fileContent(project, 'plan-tracker.md'));
  const planWritten = hasPlanText(fileContent(project, 'plan.md'));
  const todos = parseTodos(fileContent(project, 'todos.md'));
  const open = todos.filter(t => !t.done);
  const allTodos = projectsUi.allTodos.has(project.id);
  const pct = plan.phases.length ? Math.round((plan.done / plan.phases.length) * 100) : 0;
  const back = rememberFocus(side);

  // Without a plan the tab Plan says how one comes about: on every project without one it was in the way.
  side.innerHTML = `
    <div class="ws-card" ${plan.phases.length || planWritten ? '' : 'hidden'}>
      <div class="ws-card-h"><span class="ws-card-title">Plan</span><span class="ws-card-meta">${plan.phases.length ? `${plan.done} of ${plan.phases.length} phases` : ''}</span><span class="ws-flex"></span>${plan.phases.length ? '<button type="button" class="ws-ghost ws-ghost--sm" id="ws-plan-open" title="The phases and their items, on the tab Plan">All phases</button>' : ''}</div>
      ${plan.phases.length ? `
        <div class="ws-progress"><div class="ws-progress-fill" style="width:${pct}%"></div></div>
        <div class="ws-card-row"><span class="ws-card-strong">${plan.next ? `Next: ${escapeHtml(plan.next.title)}` : 'Every phase is done'}</span></div>`
        : `<div class="ws-card-text muted">A plan is written, but plan-tracker.md has no phases yet. Ask a session to keep the tracker up to date.</div>`}
    </div>
    <div class="ws-card">
      <div class="ws-card-h"><span class="ws-card-title">Todos</span><span class="ws-card-meta">${open.length ? `${open.length} open` : ''}</span><span class="ws-flex"></span><button type="button" class="ws-ghost ws-ghost--sm" id="ws-todo-add">${PICONS.plus(11)}<span>Add</span></button></div>
      <div id="ws-todos">${open.length ? open.slice(0, allTodos ? open.length : TODOS_IN_CARD).map(t => `<div class="ws-todo" data-line="${t.line}"><input type="checkbox" data-line="${t.line}" title="Mark done" aria-label="${escapeHtml(t.text)}"><span class="ws-todo-text" title="Double-click to edit">${escapeHtml(t.text)}</span><button type="button" class="ws-item-start" data-line="${t.line}" title="Start a session on this todo">${PICONS.play(10)}</button></div>`).join('') : ''}${open.length > TODOS_IN_CARD ? `<button type="button" class="ws-ghost ws-ghost--muted" id="ws-todo-more" aria-expanded="${allTodos}">${allTodos ? SHOW_FEWER : `+ ${open.length - TODOS_IN_CARD} more`}</button>` : ''}</div>
    </div>
    <div class="ws-card ws-recent-files-card" id="ws-added-files-drop">
      <div class="ws-card-h"><span class="ws-card-title">Recent files</span><span class="ws-flex"></span><button type="button" class="ws-ghost ws-ghost--sm" id="ws-recent-files-all" title="Every file in the project folder">All files</button></div>
      <div class="ws-recent-list" id="ws-recent-files">${recentFilesHtml(project)}</div>
      <div class="ws-card-hint ws-added-drop-label">${DROP_FILES}</div>
    </div>
    <div class="ws-card pb-card" id="ws-branches" hidden></div>`;

  const phases = side.querySelector('#ws-plan-open');
  if (phases) phases.onclick = () => openPlanTab(project);
  bindAddedFilesCard(project, side);
  bindRecentFilesCard(project, side);
  showProjectBranches(project, side);
  // The item is looked up now: an edit in place can give it another line later.
  side.querySelectorAll('.ws-todo input').forEach(box => {
    const item = open.find(t => t.line === Number(box.dataset.line));
    box.onchange = async () => {
      const back = rememberFocus(side);
      box.disabled = true;
      if (await toggleFileLine(project, 'todos.md', item, box.checked)) renderSideCards(project, side);
      else { box.disabled = false; box.checked = !box.checked; }
      back();
    };
  });
  // Double-click the text to edit it in place; a single click does nothing.
  side.querySelectorAll('.ws-todo .ws-todo-text').forEach(span => {
    const item = open.find(t => t.line === Number(span.parentElement.dataset.line));
    span.ondblclick = () => {
      if (item) editItemInline(project, 'todos', item, span, () => loadProjectFiles(project, { force: true }));
    };
  });
  // Same Start as the Plan tab: the todo becomes the session's first prompt.
  side.querySelectorAll('.ws-todo .ws-item-start').forEach(btn => {
    const item = open.find(t => t.line === Number(btn.dataset.line));
    btn.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!item) return;
      const todosPath = project.root + '/todos.md';
      showStartItemMenu(project, 'todos', item.text, todoPrompt({ todosPath }, item), btn);
    };
  });
  side.querySelectorAll('.ws-todo .ws-todo-text').forEach(addItemEditButton); // after the Start buttons were looked up by their class
  const more = side.querySelector('#ws-todo-more');
  if (more) more.onclick = () => { projectsUi.allTodos[allTodos ? 'delete' : 'add'](project.id); renderSideCards(project, side); };
  const todoList = side.querySelector('#ws-todos');
  const added = () => renderSideCards(project, side);
  side.querySelector('#ws-todo-add').onclick = () => openTodoField(project, todoList, added);
  if (todoDrafts.isOpen(project.id)) openTodoField(project, todoList, added, { focus: false });
  back();
}

// --- Settings tab ---

function renderSettings(project, body) {
  const shared = project.sharedBranch !== false;
  body.innerHTML = `
    <div class="ws-settings ws-rows">
      <div class="ws-sec">Project</div>
      <div class="ws-card">
        <div class="ws-row">
          <div class="ws-row-k"><b>Name</b></div>
          <div class="ws-row-v"><input type="text" class="ws-input" id="ws-set-name" value="${escapeHtml(project.name)}" spellcheck="false"><span class="ws-saved" id="ws-set-name-saved">${PICONS.check(11)}<span>Saved</span></span></div>
        </div>
        <div class="ws-row">
          <div class="ws-row-k"><b>Project folder</b><span>The brief, plan and todos live here.</span></div>
          <div class="ws-row-v"><span class="mono ws-path ws-path--clip" title="${escapeHtml(project.root)}">${escapeHtml(shortPathLabel(project.root))}</span><button type="button" class="ws-ghost ws-ghost--sm" id="ws-set-open">${PICONS.open(12)}<span>Open</span></button></div>
        </div>
        <div class="ws-row">
          <div class="ws-row-k"><b>Sessions start in</b><span>A track can pick its own.</span></div>
          <div class="ws-row-v" id="ws-set-cwd"></div>
        </div>
      </div>

      <div class="ws-sec"><span>Folders</span><button type="button" class="ws-ghost ws-ghost--sm ws-ghost--accent" id="ws-set-attach">${PICONS.plus(11)}<span>Attach folder…</span></button></div>
      <div class="ws-card">
        <div id="ws-set-folders"></div>
        <div class="ws-row" id="ws-set-branch-row">
          <div class="ws-row-k"><b>Worktree branch</b><span id="ws-set-branch-help"></span></div>
          <div class="ws-row-v">
            <input type="text" class="ws-input mono" id="ws-set-branch" value="${escapeHtml(project.branchName || '')}" placeholder="${escapeHtml(project.slug)}" spellcheck="false" title="Saved when you leave the field">
            <span class="ws-saved" id="ws-set-branch-saved">${PICONS.check(11)}<span>Saved</span></span>
            <label class="ws-check ws-check--switch"><input type="checkbox" class="ws-switch-input" id="ws-set-shared" ${shared ? 'checked' : ''}><span class="ws-switch"></span>Same in every repository</label>
          </div>
        </div>
      </div>

      <div class="ws-sec"><span>Tracks</span><button type="button" class="ws-ghost ws-ghost--sm ws-ghost--accent" id="ws-set-new-track">${PICONS.plus(11)}<span>New track</span></button></div>
      <div class="ws-card" id="ws-set-tracks"></div>

      <div class="ws-foot">
        ${isProjectSnoozed(project) ? `<button type="button" class="ws-btn" id="ws-set-wake" title="Set aside until ${escapeHtml(snoozeWakeDescription(project.snoozedUntil))}">Bring back</button>` : ''}
        <button type="button" class="ws-btn" id="ws-set-status">${project.status === 'done' ? 'Reopen project' : 'Mark as done'}</button>
        <button type="button" class="ws-link-danger" id="ws-set-remove">Remove project…</button>
        <span class="ws-foot-note">Changes save as you make them.</span>
      </div>
    </div>`;

  const q = (sel) => body.querySelector(sel);

  // Name: saved on Enter or when the field loses focus, with a short "Saved".
  const nameInput = q('#ws-set-name');
  const saveName = async () => {
    const name = nameInput.value.trim();
    if (!name) { nameInput.value = project.name; return; }
    if (name === project.name) return;
    const result = await window.api.updateProject(project.id, { name });
    if (result?.error) { sayFailure(`The project is still called “${project.name}”`, result.error, ''); nameInput.value = project.name; return; }
    project.name = name;
    flashSaved(q('#ws-set-name-saved'));
    loadProjects();
  };
  nameInput.onkeydown = settingsFieldKeys;
  saveWhenLeft(nameInput, `project-name:${project.id}`, saveName);
  q('#ws-set-open').onclick = () => window.FileMenu.openFolder(project.root);

  q('#ws-set-cwd').appendChild(buildCwdField(project, project.defaultCwd, `Project folder (${pathBasename(project.root)})`, [], async (defaultCwd) => {
    const result = await window.api.updateProject(project.id, { defaultCwd });
    if (result?.error) { sayFailure('The folder for new sessions was not changed', result.error, ''); return; }
    loadProjects();
  }));

  const foldersEl = q('#ws-set-folders');
  if (!(project.folders || []).length) foldersEl.innerHTML = '<div class="ws-item ws-item--empty">None attached. Sessions run in the project folder.</div>';
  for (const folder of project.folders || []) {
    const row = document.createElement('div');
    row.className = 'ws-item ws-frow';
    row.dataset.path = folder.path;
    row.dataset.detail = 'settings';
    const isWorktree = folder.mode === 'worktree';
    row.innerHTML = `<span class="ws-frow-icon ${isWorktree ? 'is-worktree' : ''}">${isWorktree ? PICONS.branch(13) : PICONS.folder(13)}</span>` +
      `<span class="ws-frow-name">${escapeHtml(pathBasename(folder.path))}</span>` +
      `<span class="ws-card-meta mono ws-frow-detail">${escapeHtml(folderSettingsText(project, folder))}</span>` +
      `<button type="button" class="ws-ghost ws-ghost--sm ws-item-open" title="Open folder">${PICONS.open(11)}<span>Open</span></button>` +
      (isWorktree ? `<button type="button" class="ws-ghost ws-ghost--sm ws-item-x ws-item-checkout" title="Remove the worktree…" aria-label="Remove the worktree…">${PICONS.trash(12)}</button>` : '') +
      `<button type="button" class="ws-ghost ws-ghost--sm ws-item-x ws-item-detach" title="Detach. Nothing on disk changes">${PICONS.x(12)}</button>`;
    row.querySelector('.ws-item-open').onclick = () => window.FileMenu.openFolder(folder.path);
    row.querySelector('.ws-item-detach').onclick = () => detachFolderFlow(project, folder);
    if (isWorktree) row.querySelector('.ws-item-checkout').onclick = () => removeCheckoutFlow(project, folder);
    foldersEl.appendChild(row);
  }
  q('#ws-set-attach').onclick = () => attachFolderAsk(project);

  // Worktree branch: the name saves on Enter or blur, the switch saves at once.
  const sharedBox = q('#ws-set-shared');
  const branchInput = q('#ws-set-branch');
  const branchHelp = q('#ws-set-branch-help');
  const renderBranchState = () => {
    branchInput.style.display = sharedBox.checked ? '' : 'none';
    branchHelp.textContent = sharedBox.checked
      ? 'Every new worktree checks out this branch.'
      : 'Each worktree names its own branch when you attach it.';
  };
  const saveBranch = async () => {
    const branchName = branchInput.value.trim();
    if (sharedBox.checked === shared && branchName === (project.branchName || '')) return;
    const result = await window.api.updateProject(project.id, { sharedBranch: sharedBox.checked, branchName });
    if (result?.error) { sayFailure('The branch for new worktrees was not saved', result.error, ''); return; }
    project.sharedBranch = sharedBox.checked;
    project.branchName = branchName;
    flashSaved(q('#ws-set-branch-saved'));
    loadProjects();
  };
  branchInput.onkeydown = settingsFieldKeys;
  saveWhenLeft(branchInput, `project-branch:${project.id}`, saveBranch);
  sharedBox.onchange = () => { renderBranchState(); saveBranch(); };
  renderBranchState();

  const tracksEl = q('#ws-set-tracks');
  if (!(project.tracks || []).length) tracksEl.innerHTML = '<div class="ws-item ws-item--empty">No tracks. A track is one line of work with its own sessions, start folder and program.</div>';
  for (const track of project.tracks || []) tracksEl.appendChild(buildTrackSettingsRow(project, track));
  q('#ws-set-new-track').onclick = () => promptNewTrack(project);

  nameFields(body);

  q('#ws-set-status').onclick = () => toggleProjectDone(project);
  const wakeBtn = q('#ws-set-wake');
  if (wakeBtn) wakeBtn.onclick = () => wakeProject(project);
  q('#ws-set-remove').onclick = () => removeProjectFlow(project);

  const flash = projectsUi.savedFlash;
  if (flash && flash.until > Date.now()) {
    const el = flash.id ? q('#' + CSS.escape(flash.id)) : null;
    if (el) showSavedFlash(el, flash.until - Date.now());
  }
}

/** Leaving a field saves it, and Enter and Escape leave it: what was typed is never thrown away by a key. */
function settingsFieldKeys(e) {
  if (e.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return;
  e.preventDefault();
  if (e.key === 'Escape') e.stopPropagation();
  e.target.blur();
}

/**
 * Saves when the field is left. A page that crashes, or an app that is ended, leaves no field: what was
 * typed is kept until then (typed-drafts.js), and saved when the field is there again.
 */
function saveWhenLeft(input, place, save) {
  const leave = () => { globalThis.TypedDrafts?.drop(place); return save(); };
  input.addEventListener('input', () => globalThis.TypedDrafts?.keep(place, input.value));
  input.onblur = leave;
  const left = globalThis.TypedDrafts?.take(place);
  if (left) { input.value = left; leave(); }
}

/** Show a "Saved" mark for a moment. Remembered by id, since a save re-renders the tab. */
function flashSaved(el) {
  if (!el) return;
  projectsUi.savedFlash = { id: el.id, until: Date.now() + 1600 };
  showSavedFlash(el, 1600);
}

function showSavedFlash(el, ms) {
  el.classList.add('on');
  clearTimeout(el._savedTimer);
  el._savedTimer = setTimeout(() => el.classList.remove('on'), ms);
}

/** A path with the home folder as "~". */
function shortPathLabel(p) {
  return typeof shortProjectPath === 'function' ? shortProjectPath(p) : p;
}

function buildTrackSettingsRow(project, track) {
  const row = document.createElement('div');
  row.className = 'ws-item ws-trow' + (track.status === 'done' ? ' done' : '');
  row.dataset.trackKey = track.id;
  const colors = trackColors(project, track);
  row.innerHTML = `
    <span class="ws-trow-dot" style="background:${colors.fg}"></span>
    <input type="text" class="ws-input ws-trow-name" aria-label="Name of the track" value="${escapeHtml(track.name)}" spellcheck="false" title="Rename. Saved when you leave the field">
    <span class="ws-trow-cwd"></span>
    <select class="ws-select ws-trow-cli" title="Program for new sessions"></select>
    <button type="button" class="ws-ghost ws-ghost--sm ws-trow-status">${track.status === 'done' ? 'Reopen' : 'Done'}</button>
    <button type="button" class="ws-ghost ws-ghost--sm ws-trow-delete" title="Delete track">${PICONS.trash(13)}</button>`;
  const patch = async (fields) => {
    const result = await window.api.updateTrack(track.id, fields);
    if (result?.error) { sayFailure(`The track “${track.name}” was not changed`, result.error, ''); return false; }
    loadProjects();
    return true;
  };
  const nameInput = row.querySelector('.ws-trow-name');
  nameInput.onkeydown = settingsFieldKeys;
  saveWhenLeft(nameInput, `track-name:${track.id}`, () => { const name = nameInput.value.trim(); if (name && name !== track.name) patch({ name }); else nameInput.value = track.name; });

  const inherited = project.defaultCwd || project.root;
  const cwdField = buildCwdField(project, track.cwd, `Project default (${pathBasename(inherited)})`,
    project.defaultCwd ? [{ value: project.root, label: `Project folder (${pathBasename(project.root)})` }] : [],
    (cwd) => patch({ cwd }));
  cwdField.classList.add('ws-trow-field');
  row.querySelector('.ws-trow-cwd').replaceWith(cwdField);

  const cli = row.querySelector('.ws-trow-cli');
  const renderCli = (harnesses) => {
    cli.replaceChildren();
    const options = [{ id: '', label: 'Ask each time' }, ...harnesses.map(h => ({ id: h.id, label: h.label }))];
    if (track.cli && !options.some(o => o.id === track.cli)) options.push({ id: track.cli, label: track.cli });
    for (const opt of options) {
      const o = document.createElement('option');
      o.value = opt.id; o.textContent = opt.label; o.selected = (track.cli || '') === opt.id;
      cli.appendChild(o);
    }
  };
  renderCli([{ id: 'claude', label: 'Claude' }]);
  window.api.getHarnesses().then(list => { if (row.isConnected) renderCli((list || []).filter(h => h.enabled)); }).catch(() => {});
  cli.onchange = () => patch({ cli: cli.value || null });

  row.querySelector('.ws-trow-status').onclick = () => toggleTrackDone(project, track, patch);
  row.querySelector('.ws-trow-delete').onclick = () => deleteTrackFlow(project, track);
  return row;
}

// --- Working mode: strip + panes ---

function renderStrip(project) {
  const branch = (project.folders || []).find(f => f.mode === 'worktree')?.branch;
  const back = rememberFocus(projectStrip);
  projectStrip.innerHTML = `
    <button type="button" class="ws-btn ws-btn--sm" id="strip-back">${PICONS.back(13)}<span>Overview</span></button>
    ${markHtml(project, 22, 'proj-mark--sm')}
    <span class="strip-name">${escapeHtml(project.name)}</span>
    ${branch ? `<span class="strip-branch mono">${PICONS.branch(11)}<span>${escapeHtml(branch)}</span></span>` : ''}
    <span class="ws-flex"></span>
    ${taskButtonHtml(project, 'strip-tasks', true)}
    <button type="button" class="ws-btn ws-btn--sm ws-btn--primary" id="strip-new">${PICONS.plus(11)}<span>New session</span>${PICONS.chevronDown(10)}</button>
    <button type="button" class="ws-btn ws-btn--sm ws-btn--icon" id="strip-more" title="More">${PICONS.dots(13)}</button>`;
  projectStrip.querySelector('#strip-back').onclick = () => { setProjectTab(project, 'overview'); showProjectOverview(); };
  projectStrip.querySelector('#strip-tasks').onclick = (e) => showTaskPopover(taskPseudoProject(project), e.currentTarget);
  projectStrip.querySelector('#strip-new').onclick = (e) => showNewSessionMenu(project, null, e.currentTarget);
  projectStrip.querySelector('#strip-more').onclick = (e) => showProjectMenu(project, { anchor: e.currentTarget }, { beside: 'strip' });
  back();
}

const PANE_GROUP_LIMIT = 8;
const GROUP_MODES = [['time', 'Time'], ['track', 'Track'], ['state', 'State']];

function paneGroupMode(project) {
  const mode = projectsUi.groupBy[project.id];
  return GROUP_MODES.some(([m]) => m === mode) ? mode : 'time';
}

function startOfDay(date) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Time buckets: what is live now, then today, yesterday, this week, this month, older. */
function timeBucket(session, now) {
  const t = sessionEventTime(session);
  const today = startOfDay(now);
  if (t >= today) return 'today';
  if (t >= today - 86400000) return 'yesterday';
  if (t >= today - 6 * 86400000) return 'week';
  if (t >= today - 29 * 86400000) return 'month';
  return 'older';
}

/**
 * The same rows, grouped three ways. Each group: { key, title, color, sessions,
 * track (Track view), plus (Track view) }.
 */
function groupSessions(project, mode) {
  // One rule everywhere: the session with the latest event comes first.
  const byEvent = (list) => list.filter(s => !s.archived).sort((a, b) => sessionEventTime(b) - sessionEventTime(a));
  const all = byEvent(projectSessionsAll(project));
  const byRunningFirst = byEvent;

  if (mode === 'track') {
    const groups = (project.tracks || []).map(track => ({
      key: track.id, title: track.name, color: trackColors(project, track).fg, track,
      sessions: byRunningFirst(track.sessions || []), plus: true, done: track.status === 'done',
    }));
    if (project.sessions.length || !groups.length) {
      groups.push({ key: 'general', title: 'General', color: trackColors(project, null).fg, track: null, sessions: byRunningFirst(project.sessions), plus: true });
    }
    return groups;
  }

  if (mode === 'state') {
    const errored = all.filter(s => sessionState(s) === 'error');
    const attention = all.filter(s => sessionState(s) === 'attention');
    const running = all.filter(s => sessionState(s) === 'running');
    const idle = all.filter(s => !sessionState(s));
    return [
      { key: 'error', title: 'Error', color: 'var(--c-failed-69b)', sessions: errored },
      { key: 'attention', title: 'Needs you', color: 'var(--c-waiting-80b)', sessions: attention },
      { key: 'running', title: 'Running', color: 'var(--c-running-78c)', sessions: running },
      { key: 'idle', title: 'Idle', sessions: idle },
    ].filter(g => g.sessions.length);
  }

  const now = Date.now();
  const live = all.filter(s => sessionState(s));
  const rest = all.filter(s => !sessionState(s));
  const buckets = { today: [], yesterday: [], week: [], month: [], older: [] };
  for (const s of rest) buckets[timeBucket(s, now)].push(s);
  return [
    { key: 'now', title: 'Now', sessions: live, unlimited: true },
    { key: 'today', title: 'Today', sessions: buckets.today },
    { key: 'yesterday', title: 'Yesterday', sessions: buckets.yesterday },
    { key: 'week', title: 'Earlier this week', sessions: buckets.week },
    { key: 'month', title: 'Earlier this month', sessions: buckets.month },
    { key: 'older', title: 'Older', sessions: buckets.older },
  ].filter(g => g.sessions.length);
}

/**
 * The middle pane in working mode: the project's sessions as one list,
 * grouped by time, track or state, with plan progress and open todos at the
 * foot.
 */
function projectSessionSearch(project) {
  if (!projectsUi.sessionSearchByProject.has(project.id)) {
    projectsUi.sessionSearchByProject.set(project.id, {
      query: '', displayQuery: '', titlesOnly: searchTitlesOnly, ids: new Set(), pending: false, error: false, version: 0, timer: null,
    });
  }
  return projectsUi.sessionSearchByProject.get(project.id);
}

function updateProjectSessionSearch(project, state) {
  clearTimeout(state.timer);
  window.api.leaveSearch(project.id);
  const version = ++state.version;
  const query = state.query.trim();
  state.pending = !!query && !state.titlesOnly;
  state.error = false;
  // Keep the last completed query and its matches together while the next
  // request is pending. Background pane rerenders must use that snapshot too.
  if (!state.pending) {
    state.ids = new Set();
    state.displayQuery = query;
  }
  const redraw = (updateResults = true) => {
    if (projectsUi.working && selectedProject()?.id === project.id) {
      const bar = projectPanes.querySelector('.pane-search');
      if (bar) {
        const input = bar.querySelector('input');
        if (input.value !== state.query) input.value = state.query;
        bar.querySelector('.pane-search-clear').hidden = !state.query;
        const toggle = bar.querySelector('.pane-search-titles');
        toggle.classList.toggle('active', state.titlesOnly);
        toggle.setAttribute('aria-pressed', String(state.titlesOnly));
      }
      if (updateResults) {
        const current = projectPanes.querySelector('.pane-scroll');
        if (current) {
          const next = buildSessionPaneList(selectedProject());
          // Don't remount identical results or jump back to the top on each
          // refinement of a query.
          if (current.innerHTML !== next.innerHTML) {
            const scrollTop = current.scrollTop;
            current.replaceWith(next);
            next.scrollTop = scrollTop;
          }
        }
      }
    }
  };
  redraw(!state.pending);
  if (!query || state.titlesOnly) return;
  state.timer = setTimeout(async () => {
    try {
      const full = cachedProjectTreeAll?.projects.find(p => p.id === project.id) || project;
      const ids = projectSessionsAll(full).map(s => s.sessionId);
      const results = ids.length ? await window.api.searchSessionIds(query, ids, project.id) : [];
      if (state.version !== version) return;
      state.ids = new Set(results);
      state.displayQuery = query;
    } catch {
      if (state.version !== version) return;
      state.error = true;
    }
    state.pending = false;
    redraw();
  }, 100);
}

function buildSessionPaneList(project) {
  const search = projectSessionSearch(project);
  const searching = !!search.displayQuery;
  const mode = paneGroupMode(project);
  const expanded = projectsUi.expandedLists;
  const scroll = document.createElement('div');
  scroll.className = 'pane-scroll';
  let groups = groupSessions(project, mode);
  if (searching) {
    const full = cachedProjectTreeAll?.projects.find(p => p.id === project.id) || project;
    const query = search.displayQuery.toLowerCase();
    const matches = projectSessionsAll(full).filter(s => search.ids.has(s.sessionId) ||
      (!search.titlesOnly && s.formerTrackName?.toLowerCase().includes(query)) ||
      [s.name, s.aiTitle, s.summary].some(title => title?.toLowerCase().includes(query)))
      .sort((a, b) => sessionEventTime(b) - sessionEventTime(a));
    groups = [
      { key: 'matches', title: 'Active', sessions: matches.filter(s => !s.archived), unlimited: true },
      { key: 'archived-matches', title: 'Archived', sessions: matches.filter(s => s.archived), unlimited: true },
    ].filter(g => g.sessions.length);
  }
  if (!groups.length) {
    const none = document.createElement('div');
    none.className = 'pane-empty';
    none.textContent = searching
      ? (search.error ? 'Search failed. Try again.' : 'No matching sessions in this project.')
      : 'No sessions yet. “New session” at the top starts one.';
    scroll.appendChild(none);
  }
  for (const group of groups) {
    const head = document.createElement('div');
    head.className = 'pane-sec' + (group.done ? ' done' : '');
    if (group.color) head.style.color = group.color;
    head.innerHTML = `<span class="pane-sec-title">${escapeHtml(group.title)}</span><span class="pane-sec-count">${group.sessions.length}</span>` +
      (group.plus ? `<span class="ws-flex"></span><button type="button" class="pane-icon-btn pane-sec-plus" title="${group.track ? `New session in ${escapeHtml(group.track.name)}` : 'New session in the project'}">${PICONS.plus(11)}</button>` : '');
    if (group.plus) {
      head.querySelector('.pane-sec-plus').onclick = (e) => { e.stopPropagation(); launchFromTrack(project, group.track, e.currentTarget); };
      if (group.track) head.oncontextmenu = (e) => { e.preventDefault(); showContextMenu(trackMenuItems(project, group.track), { x: e.clientX, y: e.clientY }); };
    }
    scroll.appendChild(head);

    const id = `${project.id}:${mode}:${group.key}`;
    const defaultLimit = mode === 'track' ? visibleSessionCount : PANE_GROUP_LIMIT;
    const limit = group.unlimited || expanded[id] ? Infinity : defaultLimit;
    for (const s of group.sessions.slice(0, limit)) scroll.appendChild(buildSessionRow(project, s, {
      showTrack: searching || mode !== 'track',
      className: s.archived ? 'pane-session pane-session--archived' : 'pane-session',
    }));
    if (!group.sessions.length) {
      const none = document.createElement('div');
      none.className = 'pane-empty';
      none.textContent = 'No sessions yet.';
      scroll.appendChild(none);
    }
    if (group.sessions.length > limit) {
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'pane-more';
      more.textContent = `+ ${group.sessions.length - limit} ${mode === 'time' ? 'older' : 'more'}`;
      more.onclick = () => { expanded[id] = true; renderPanes(project); };
      scroll.appendChild(more);
    } else if (expanded[id] && group.sessions.length > defaultLimit) {
      const fewer = document.createElement('button');
      fewer.type = 'button';
      fewer.className = 'pane-more';
      fewer.textContent = SHOW_FEWER;
      fewer.onclick = () => { delete expanded[id]; renderPanes(project); };
      scroll.appendChild(fewer);
    }
  }
  const archived = archivedSessionsOf(project);
  if (!searching && archived.length) scroll.appendChild(buildArchivedSection(project, archived, `pane:${project.id}`, { showTrack: mode !== 'track', rowClass: 'pane-session pane-session--archived' }));
  return scroll;
}

/** Below the list beside a session: how far the plan is and what is open. Neither, when there is none. */
function paintPaneFoot(foot, plan, open) {
  const [planRow, todoRow] = ['#pane-plan', '#pane-todos'].map((id) => foot.querySelector(id));
  const total = plan.phases.length;
  planRow.hidden = !total;
  planRow.querySelector('.ws-progress-fill').style.width = `${total ? Math.round((plan.done / total) * 100) : 0}%`;
  planRow.lastElementChild.textContent = `${plan.done}/${total}`;
  todoRow.hidden = !open;
  todoRow.querySelector('b').textContent = String(open);
  foot.hidden = !total && !open;
}

function renderPanes(project) {
  const search = projectSessionSearch(project);
  const searching = !!search.query.trim();
  const oldInput = projectPanes.querySelector('#pane-search-input');
  const selection = oldInput === document.activeElement && oldInput?.dataset.projectId === project.id
    ? [oldInput.selectionStart, oldInput.selectionEnd] : null;
  // Rebuilding the pane resets its scroll. Keep the offset when it is the
  // same project's list, so a click or a status change does not shift the
  // rows under the pointer.
  const keepScroll = oldInput?.dataset.projectId === project.id
    ? projectPanes.querySelector('.pane-scroll')?.scrollTop || 0 : 0;
  const mode = paneGroupMode(project);
  const plan = parsePlan(fileContent(project, 'plan-tracker.md'));
  const todos = parseTodos(fileContent(project, 'todos.md'));
  const open = todos.filter(t => !t.done).length;
  const back = rememberFocus(projectPanes);

  const pane = document.createElement('div');
  pane.className = 'pane';
  // A project without tracks has nothing to group by them.
  const modes = GROUP_MODES.filter(([m]) => m !== 'track' || m === mode || project.tracks?.length);
  pane.innerHTML = `<div class="pane-label"><span class="pane-seg" role="group" aria-label="Group the sessions by">${modes.map(([m, label]) => `<button type="button" class="pane-seg-btn${m === mode ? ' on' : ''}" aria-pressed="${m === mode}" data-mode="${m}">${label}</button>`).join('')}</span></div>`;
  pane.querySelectorAll('.pane-seg-btn').forEach(btn => {
    btn.onclick = () => { projectsUi.groupBy[project.id] = btn.dataset.mode; saveProjectsUi(); renderPanes(project); };
  });

  const searchBar = document.createElement('div');
  searchBar.className = 'pane-search';
  searchBar.innerHTML = `<input id="pane-search-input" type="text" placeholder="Search active & archived…" aria-label="Search sessions in this project" />
    <button type="button" class="pane-search-clear" aria-label="Clear session search" ${search.query ? '' : 'hidden'}>×</button>
    <button type="button" class="pane-search-titles${search.titlesOnly ? ' active' : ''}" title="Search titles only" aria-label="Search titles only" aria-pressed="${search.titlesOnly}">Tt</button>`;
  const input = searchBar.querySelector('input');
  input.value = search.query;
  input.dataset.projectId = project.id;
  input.oninput = () => { search.query = input.value; updateProjectSessionSearch(project, search); };
  const clear = () => {
    search.query = '';
    updateProjectSessionSearch(project, search);
    projectPanes.querySelector('#pane-search-input')?.focus();
  };
  input.onkeydown = e => { if (e.key === 'Escape') { e.stopPropagation(); clear(); } };
  searchBar.querySelector('.pane-search-clear').onclick = clear;
  searchBar.querySelector('.pane-search-titles').onclick = () => {
    search.titlesOnly = !search.titlesOnly;
    updateProjectSessionSearch(project, search);
  };
  pane.appendChild(searchBar);

  pane.appendChild(buildSessionPaneList(project));

  const foot = document.createElement('div');
  foot.className = 'pane-foot';
  foot.innerHTML = `
    <div class="pane-foot-row" id="pane-plan" title="The phases, on the tab Plan"><span>Plan</span><div class="ws-progress ws-progress--sm"><div class="ws-progress-fill"></div></div><span></span></div>
    <div class="pane-foot-row" id="pane-todos" title="The todos, on the tab Plan"><span>Todos</span><span class="ws-flex"></span><span><b></b> open</span></div>`;
  paintPaneFoot(foot, plan, open);
  pressable(foot.querySelector('#pane-plan'));
  pressable(foot.querySelector('#pane-todos'));
  foot.querySelector('#pane-plan').onclick = () => openPlanTab(project);
  foot.querySelector('#pane-todos').onclick = () => openPlanTab(project, { atTodos: true });
  pane.appendChild(foot);

  projectPanes.replaceChildren(pane);
  if (keepScroll) pane.querySelector('.pane-scroll').scrollTop = keepScroll;
  if (selection) {
    input.focus({ preventScroll: true });
    input.setSelectionRange(...selection);
  }
  back();
  projectsUi.lastStateKey = projectSessionsAll(project).map(s => s.sessionId + ':' + sessionState(s)).join('|');
  // Once for each session that comes on screen. At every change of any session it took the list
  // from under somebody who had scrolled it.
  const active = pane.querySelector('.pane-session.here');
  const isNew = projectsUi.paneShows !== `${project.id}:${activeSessionId}`;
  if (active && !searching && isNew) active.scrollIntoView({ block: 'nearest' });
  projectsUi.paneShows = `${project.id}:${activeSessionId}`;
  // renderPanes has several direct callers (most notably the first busy signal
  // from a newly started CLI). They do not pass through refreshProjectViews,
  // so reassert the terminal invariant here after every pane replacement.
  ensureWorkingTerminalVisible(project, { refit: true });

  loadProjectFiles(project).then(() => {
    if (!projectsUi.working || selectedProject()?.id !== project.id) return;
    const p = parsePlan(fileContent(project, 'plan-tracker.md'));
    const t = parseTodos(fileContent(project, 'todos.md')).filter(x => !x.done).length;
    const now = projectPanes.querySelector('.pane-foot');
    if (now) paintPaneFoot(now, p, t);
  });
}


// --- Menus ---

function closeContextMenu() {
  if (!openCtxMenu) return;
  clearTimeout(submenuTimer);
  const { _keys } = openCtxMenu;
  openCtxMenu.remove();
  openCtxMenu = null;
  _keys?.release();
  document.removeEventListener('pointerdown', onCtxPointerDown, true);
  window.removeEventListener('resize', keepMenuInside);
}

/** The window has become smaller while a menu is open: it moves in, and is not built anew. Its submenus go with their rows. */
function keepMenuInside() {
  if (!openCtxMenu) return;
  const { left, top, width, height } = openCtxMenu.getBoundingClientRect();
  openCtxMenu.style.left = `${Math.max(8, Math.min(left, window.innerWidth - width - 8))}px`;
  openCtxMenu.style.top = `${Math.max(8, Math.min(top, window.innerHeight - height - 8))}px`;
  for (const menu of [openCtxMenu, ...openCtxMenu._subs]) for (const row of menu.children) if (row._sub) placeSubmenu(row, row._sub);
}

function onCtxPointerDown(e) {
  if (!openCtxMenu) return;
  // Submenus hang off document.body, not the root menu, so they count as inside too.
  const inside = openCtxMenu.contains(e.target) || openCtxMenu._subs.some(s => s.contains(e.target));
  if (inside) return;
  const { _opener } = openCtxMenu;
  closeContextMenu();
  if (e.button === 0 && _opener?.contains(e.target)) onlyCloses(e); // menu-keys.js
}

function placeMenu(menu, { x, y, anchor }) {
  const w = menu.offsetWidth;
  const h = menu.offsetHeight;
  let left = x;
  let top = y;
  if (anchor) {
    const rect = anchor.getBoundingClientRect();
    left = rect.left;
    top = rect.bottom + 4;
    if (top + h > window.innerHeight - 8) top = Math.max(8, rect.top - h - 4);
    // Too high for the room above and below: beside its button, or a second press would choose an entry.
    if (top < rect.bottom && top + h > rect.top) left = rect.right + 4 + w <= window.innerWidth - 8 ? rect.right + 4 : Math.max(8, rect.left - w - 4);
  }
  // In the corner it would lie under the pointer, with its last entries, and those end or delete something.
  const isInCorner = !anchor && left + w > window.innerWidth - 8 && top + h > window.innerHeight - 8;
  if (isInCorner && x - w >= 8) left = x - w;
  if (left + w > window.innerWidth - 8) left = Math.max(8, window.innerWidth - w - 8);
  if (top + h > window.innerHeight - 8) top = Math.max(8, window.innerHeight - h - 8);
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
}

// The way from a row into its submenu leads over the rows below it. They take
// over only when the pointer rests on one of them.
const SUBMENU_REST_MS = 400; // as Windows waits

/** Beside its row, right or left. With no room on either side under the row or above it, never over it. */
function submenuPlace(row, width, height, view) {
  const end = view.innerHeight - 8;
  let left = row.right + 2;
  if (left + width > view.innerWidth - 8) left = row.left - width - 2;
  if (left >= 8) return { left, top: Math.max(8, Math.min(row.top - 5, end - height)), height: end - 8 };
  left = Math.max(8, view.innerWidth - width - 8);
  const below = end - row.bottom - 2;
  const above = row.top - 2 - 8;
  if (height <= below || below >= above) return { left, top: row.bottom + 2, height: below };
  return { left, top: row.top - 2 - Math.min(height, above), height: above };
}

function placeSubmenu(row, sub) {
  sub.style.maxHeight = ''; // as high as it wants to be
  const place = submenuPlace(row.getBoundingClientRect(), sub.offsetWidth, sub.offsetHeight, window);
  sub.style.left = `${place.left}px`;
  sub.style.top = `${place.top}px`;
  sub.style.maxHeight = `${place.height}px`;
}

function buildMenu(items, depth = 0) {
  const menu = document.createElement('div');
  menu.className = 'ctx-menu';
  const settle = (go) => {
    clearTimeout(submenuTimer);
    if (!menu.querySelector('.ctx-item.open')) go();
    else submenuTimer = setTimeout(() => { if (menu.isConnected) go(); }, SUBMENU_REST_MS);
  };
  let into = menu;
  // dots: entries that are only a sign, side by side. Their names are said above them.
  for (const item of items.flatMap((one) => (one?.dots ? [{ dotsOf: one.dots }, ...one.dots.map((dot) => ({ ...dot, isDot: true })), { dotsOf: null }] : [one]))) {
    if (!item) continue;
    if (item.dotsOf !== undefined) { into = item.dotsOf ? buildDots(menu, item.dotsOf) : menu; continue; }
    if (item.sep) { const sep = document.createElement('div'); sep.className = 'ctx-sep'; sep.setAttribute('role', 'separator'); menu.appendChild(sep); continue; }
    if (item.head) { const head = document.createElement('div'); head.className = 'ctx-head' + (item.isPath ? ' ctx-head--path' : ''); head.textContent = item.head; menu.appendChild(head); continue; }
    const row = document.createElement('div');
    const write = () => {
      row.className = 'ctx-item' + (item.danger ? ' danger' : '') + (item.disabled ? ' disabled' : '') + (item.muted ? ' muted' : '') + (item.isDot ? ' ctx-dot' : '');
      row.innerHTML = `<span class="ctx-icon">${item.icon || ''}</span><span class="ctx-label">${escapeHtml(item.label)}</span>` +
        (item.hint ? `<span class="ctx-hint">${escapeHtml(item.hint)}</span>` : '') +
        (item.submenu ? `<span class="ctx-arrow">${PICONS.chevronRight(10)}</span>` : '');
      row.title = item.title || '';
      if (item.disabled) row.setAttribute('aria-disabled', 'true'); else row.removeAttribute('aria-disabled');
      if (item.checked !== undefined) row.setAttribute('aria-checked', String(item.checked));
    };
    write();
    // For what is only known after the menu has opened: the line stays where it is, and says something else.
    item.onRow?.((change) => {
      Object.assign(item, change);
      if (!row.isConnected) return;
      write();
      keepMenuInside();
    });
    row.setAttribute('role', 'menuitem');
    if (item.checked !== undefined) row.setAttribute('role', item.role || 'menuitemcheckbox');
    if (item.submenu) {
      row.setAttribute('aria-haspopup', 'menu');
      row.setAttribute('aria-expanded', 'false');
      let sub = null;
      const openSub = () => {
        clearTimeout(submenuTimer);
        if (sub) return;
        menu.querySelectorAll('.ctx-item.open').forEach(o => { if (o !== row) { o.classList.remove('open'); o._closeSub?.(); } });
        sub = buildMenu(item.submenu, depth + 1);
        sub.classList.add('ctx-submenu');
        sub.setAttribute('aria-label', item.label);
        document.body.appendChild(sub);
        sub.onmouseenter = () => clearTimeout(submenuTimer);
        placeSubmenu(row, sub);
        row.classList.add('open');
        row.setAttribute('aria-expanded', 'true');
        row._sub = sub;
        openCtxMenu._subs.push(sub);
      };
      row._openSub = openSub;
      row._closeSub = () => { if (sub) { sub.querySelectorAll('.ctx-item.open').forEach(o => o._closeSub?.()); sub.remove(); openCtxMenu._subs = openCtxMenu._subs.filter(s => s !== sub); row._sub = sub = null; row.classList.remove('open'); row.setAttribute('aria-expanded', 'false'); } };
      row.onmouseenter = () => (sub ? openSub() : settle(openSub));
      row.onclick = (e) => { e.stopPropagation(); openSub(); };
    } else if (!item.disabled || item.onRow) {
      row.onmouseenter = () => { if (!item.disabled) settle(() => menu.querySelectorAll('.ctx-item.open').forEach(o => o._closeSub?.())); };
      // onShift: what it does with Shift, for a line that has something (view-menu.js).
      // knowsPlace: it opens something where the entry was.
      row._press = (shift) => {
        if (item.disabled) return;
        const place = item.knowsPlace ? [row.getBoundingClientRect()] : [];
        closeContextMenu();
        (shift && item.onShift ? item.onShift : item.onClick)?.(...place);
      };
      row.onclick = (e) => { e.stopPropagation(); row._press(e.shiftKey); };
    }
    into.appendChild(row);
  }
  return menu;
}

/** The grid for entries that are only a sign, under a line with the name of the one that is meant. */
function buildDots(menu, dots) {
  const name = document.createElement('div');
  name.className = 'ctx-dots-name';
  const now = dots.find((dot) => dot.checked)?.label || `${dots.length} to choose from`;
  name.textContent = now;
  const grid = document.createElement('div');
  grid.className = 'ctx-dots';
  grid.setAttribute('role', 'group');
  const say = (event) => { name.textContent = event.target.closest?.('.ctx-dot')?.querySelector('.ctx-label')?.textContent || now; };
  grid.addEventListener('mouseover', say);
  grid.addEventListener('focusin', say);
  for (const type of ['mouseleave', 'focusout']) grid.addEventListener(type, () => { name.textContent = now; });
  menu.append(name, grid);
  return grid;
}

/** One menu style for every right-click and every "…" button. */
function showContextMenu(items, position) {
  closeContextMenu();
  if (typeof closeProjectPopover === 'function') closeProjectPopover();
  if (typeof closeTaskPopover === 'function') closeTaskPopover();
  const menu = buildMenu(items);
  const { anchor } = position || {};
  menu.setAttribute('aria-label', items.find(Boolean)?.head || anchor?.getAttribute('aria-label') || (anchor?.matches('button') && (anchor.title || anchor.textContent.trim())) || 'Actions');
  menu._subs = [];
  // Not a row, whose menu the menu key opens there: a click on that is for the row.
  menu._opener = anchor?.matches?.('button:not([aria-pressed])') ? anchor : null;
  const remove = menu.remove.bind(menu);
  menu.remove = () => { for (const s of menu._subs) s.remove(); remove(); };
  document.body.appendChild(menu);
  openCtxMenu = menu;
  placeMenu(menu, position || { x: 20, y: 20 });
  menu._keys = holdMenuKeys(menu, { items: '.ctx-item', close: closeContextMenu, menus: () => [menu, ...menu._subs] });
  setTimeout(() => {
    // A menu closed before this ran would leave a listener that nothing takes
    // off again.
    if (openCtxMenu !== menu) return;
    document.addEventListener('pointerdown', onCtxPointerDown, true);
    window.addEventListener('resize', keepMenuInside);
  }, 0);
  return menu;
}

/**
 * Every folder a terminal can open in from a project launch menu. Keep the
 * current project/track cwd first so the first Terminal row preserves the old
 * single-row behavior, then offer the project folder and every attached
 * folder. A track cwd may point inside one of those roots, so include it even
 * when it is not itself an attached-folder row.
 */
function terminalLaunchItems(project, target) {
  const paths = [target.projectPath, project.root, ...(project.folders || []).map(f => f.path)]
    .filter((path, index, all) => path && all.indexOf(path) === index);

  return paths.map(projectPath => {
    return {
      label: 'Terminal',
      icon: ICONS.terminal(14),
      hint: projectPath === project.root ? '' : `in ${shortProjectPath(projectPath)}`,
      onClick: () => launchTerminalSession({ ...target, projectPath }),
    };
  });
}

function newSessionItems(project, track) {
  const target = launchTargetFor(project, track);
  const [claude, options, prompt, attempts] = SidebarMenu.newSessionItems({
    claude: async () => { const o = await resolveDefaultSessionOptions(target); o.runtime = 'claude'; launchNewSession(target, o); },
    // dialogs.js takes the project alone: this fork has one CLI, so the
    // runtime argument upstream passes here would be a dead parameter.
    options: () => showNewSessionDialog(target),
    prompt: () => window.SavedPrompts.startSession(target),
    attempts: () => window.AttemptsStart.open(target),
  });
  return [claude, options, prompt, attempts, ...terminalLaunchItems(project, target)];
}

function showNewSessionMenu(project, track, anchor) {
  const items = [...newSessionItems(project, track)];
  const tracks = (project.tracks || []).filter(t => t.status !== 'done');
  if (tracks.length) {
    items.push({ sep: true }, { head: 'In a track' });
    for (const t of tracks) items.push({ label: t.name, icon: PICONS.list(13), submenu: newSessionItems(project, t) });
  }
  showContextMenu(items, { anchor });
}

/** One Attach: a plain folder attaches as it is; a repository asks how the project should work in it. */
async function attachFolderAsk(project) {
  // A native folder picker is about to open: a marker for the focus watch.
  try { window.TermDiag && window.TermDiag.focusMark('browse-folder'); } catch {}
  const folder = await window.api.browseFolder();
  if (!folder) return;
  let info = { git: false };
  try { info = await window.api.getFolderGitStatus(folder); } catch {}
  // Attached "as it is" without a question would be wrong for a repository.
  if (info?.unknown) {
    await alertDialog('Git took too long to say whether this folder is a repository. Attach it again in a moment.', { title: 'Not attached yet' });
    return;
  }
  const mode = info?.git ? await askRepoMode(folder, info) : 'in-place';
  if (!mode) return;
  await attachFolderFlow(project, mode, folder);
}

/** What git says of a folder that was picked. While it takes too long to say, it is asked again: "checking" is true, "no repository" may not be. */
async function folderGitWhenKnown(folderPath, isWanted) {
  for (let tries = 0; tries < 10 && isWanted(); tries++) {
    const info = await window.api.getFolderGitStatus(folderPath).catch(() => ({ git: false }));
    if (!info?.unknown) return info || { git: false };
  }
  return null;
}

/** The repository question as a small dialog. Resolves 'in-place', 'worktree' or null. */
function askRepoMode(folderPath, info) {
  globalThis.logShown?.('question', shownPlace());
  return new Promise(resolve => {
    const overlay = document.createElement('div');
    overlay.className = 'add-project-overlay';
    const dialog = document.createElement('div');
    dialog.className = 'add-project-dialog ws-prompt np-ask-dialog';
    dialog.innerHTML = `
      <h3>${escapeHtml(pathBasename(folderPath))}</h3>
      <div class="add-project-hint">This is a git repository${info?.branch ? `, on ${escapeHtml(info.branch)}` : ''}. How should the project work in it?</div>
      <div class="np-ask-opts">
        <div class="np-ask-opt"><button type="button" class="ws-btn np-ask-btn" data-mode="in-place">As it is</button><div class="np-help">Sessions work in the folder, on whatever is checked out.</div></div>
        <div class="np-ask-opt"><button type="button" class="ws-btn np-ask-btn np-ask-btn--wt" data-mode="worktree">New worktree</button><div class="np-help">A worktree under the project on its branch. Your checkout is untouched.</div></div>
      </div>
      <div class="add-project-actions"><button class="add-project-cancel-btn" type="button">Cancel</button></div>`;
    const done = (value) => { overlay.remove(); document.removeEventListener('keydown', onKey); keys.release(); resolve(value); };
    function onKey(e) { if (e.key === 'Escape' && isTopLayer(overlay)) done(null); }
    dialog.querySelectorAll('.np-ask-btn').forEach(btn => { btn.onclick = () => done(btn.dataset.mode); });
    dialog.querySelector('.add-project-cancel-btn').onclick = () => done(null);
    document.addEventListener('keydown', onKey);
    overlay.appendChild(dialog);
    document.body.appendChild(overlay);
    const keys = holdDialogKeys(overlay);
    dialog.querySelector('.np-ask-btn').focus();
  });
}

/** "Stop all", with what it would stop, shown only when something is running. */
function stopAllMenuItems(project) {
  const running = runningWorkInProject(project);
  if (!anyRunningWork(running)) return [];
  const parts = [];
  if (running.sessions.length) parts.push(`${running.sessions.length} session${running.sessions.length === 1 ? '' : 's'}`);
  if (running.tasks.length) parts.push(`${running.tasks.length} task${running.tasks.length === 1 ? '' : 's'}`);
  if (running.busy.length) parts.push(`${running.busy.length} working`);
  return [{
    label: 'Stop all…',
    icon: '<svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor"><rect x="2" y="2" width="8" height="8" rx="1"/></svg>',
    hint: parts.join(', '),
    onClick: () => stopAllInProject(project),
  }];
}

/** The menu of a project, with a row for each of its repositories that has a page (repo-link.js). */
function showProjectMenu(project, position, options) {
  return showMenuWithRepo([project.root, ...(project.folders || []).map((f) => f.path)], (repo) => projectMenuItems(project, { ...options, repo }), position);
}

/**
 * beside: 'page' or 'strip', where a button of the project stands that opens it. What is there already is not in it.
 * The order is that of all menus (sidebar-menu.js). "Stop all…", which is not always there, is the last one.
 */
function projectMenuItems(project, { beside = '', repo = [] } = {}) {
  const isDone = project.status === 'done';
  const schedules = schedulesForProject(project);
  const hasTasks = () => { const { tasks, taskError } = taskPseudoProject(project); return tasks.length > 0 || !!taskError; };
  const place = folderPlaceItems(project.root, repo);
  return SidebarMenu.inGroups([
    [
      !beside && { label: 'Open overview', icon: PICONS.open(14), onClick: () => selectProject(project.id, { tab: 'overview' }) },
      !beside && { label: 'New session', icon: PICONS.plus(14), submenu: newSessionItems(project, null) },
      { label: 'New track…', icon: PICONS.list(14), onClick: () => promptNewTrack(project) },
      beside && !hasTasks() && { label: 'Tasks…', icon: PICONS.play(12), onClick: () => showTaskPopover(taskPseudoProject(project), document.getElementById(beside === 'page' ? 'ws-more' : 'strip-more')) },
      { label: 'Rename…', icon: PICONS.pencil(14), onClick: () => renameProjectFlow(project) },
    ],
    [
      { label: 'Search in this project', icon: PICONS.search(14), onClick: () => window.SearchIn.project(project) },
      ...place.open,
      { label: 'More', icon: PICONS.dots(14), submenu: SidebarMenu.inGroups([
        [
          schedules.length
            ? { label: 'Scheduled tasks', icon: ICONS.schedule(14), hint: String(schedules.length), submenu: projectScheduleItems(project) }
            : { label: 'New scheduled task…', icon: ICONS.schedule(14), onClick: () => showScheduleDialog({ projectId: project.id, trackId: null, project }) },
          { label: 'Attach folder…', icon: PICONS.folder(14), onClick: () => attachFolderAsk(project) },
          canSnooze(project) && isProjectSnoozed(project) && { label: 'Set aside until another time', icon: PICONS.clock(14), submenu: snoozeSubmenu(project) },
          ProjectStars.item(project.root),
          { label: 'Group…', icon: SidebarMenu.GROUP_ICON, onClick: () => FolderGroupsView.choose(project.root) },
          beside !== 'page' && { label: 'Project settings', icon: ICONS.gear(14), onClick: () => selectProject(project.id, { tab: 'settings' }) },
        ],
        place.web,
        place.copy,
      ]) },
    ],
    [
      snoozeMenuItem(project),
      { label: isDone ? 'Reopen project' : 'Mark as done', icon: PICONS.check(14), onClick: () => toggleProjectDone(project) },
      { label: 'Remove project…', icon: PICONS.trash(14), danger: true, onClick: () => removeProjectFlow(project) },
      ...stopAllMenuItems(project),
    ],
  ]);
}

function trackMenuItems(project, track) {
  const sessions = sessionsOfTrack(project, track.id);
  const inherited = project.defaultCwd || project.root;
  const cwdOptions = [{ value: null, label: `Project default (${pathBasename(inherited)})` }];
  if (project.defaultCwd) cwdOptions.push({ value: project.root, label: `Project folder (${pathBasename(project.root)})` });
  for (const f of project.folders || []) cwdOptions.push({ value: f.path, label: pathBasename(f.path) });
  const patch = async (fields) => { const r = await window.api.updateTrack(track.id, fields); if (r?.error) sayFailure(`The track “${track.name}” was not changed`, r.error, ''); else loadProjects(); };
  // Nothing asks before a track is deleted. So what comes and goes in this menu is behind "More", or stays gray.
  return SidebarMenu.inGroups([
    [
      { label: 'Resume latest', icon: PICONS.play(13), disabled: !sessions.length, title: sessions.length ? '' : 'This track has no session yet', onClick: () => openSession(sessions[0]) },
      { label: 'New session', icon: PICONS.plus(14), submenu: newSessionItems(project, track) },
      { label: 'Rename…', icon: PICONS.pencil(14), onClick: () => renameTrackFlow(project, track) },
      { label: 'More', icon: PICONS.dots(14), submenu: SidebarMenu.inGroups([
        [
          { label: 'New scheduled task…', icon: ICONS.schedule(14), onClick: () => showScheduleDialog({ projectId: project.id, trackId: track.id, project }) },
          { label: 'Sessions start in', icon: PICONS.folder(14), hint: track.cwd ? pathBasename(track.cwd) : 'default',
            submenu: cwdOptions.map(o => ({ label: o.label, muted: (track.cwd || null) === o.value, hint: (track.cwd || null) === o.value ? 'current' : '', onClick: () => patch({ cwd: o.value }) })) },
          { label: 'Program', icon: PICONS.terminal(14), hint: track.cli ? 'Claude' : 'ask',
            submenu: [
              { label: 'Ask each time', muted: !track.cli, onClick: () => patch({ cli: null }) },
              { label: 'Claude', icon: ICONS.claude(14), muted: track.cli === 'claude', onClick: () => patch({ cli: 'claude' }) },
            ] },
        ],
        [sessions.length > (projectsUi.working ? visibleSessionCount : cardSessionCount(project)) && !projectsUi.expandedLists[trackListKey(project, track.id)]
          && { label: 'Show all sessions', icon: PICONS.list(14), onClick: () => showAllOfTrack(project, track.id) }],
      ]) },
    ],
    [
      { label: track.status === 'done' ? 'Reopen track' : 'Mark as done', icon: PICONS.check(14), onClick: () => toggleTrackDone(project, track, patch) },
      { label: 'Delete track', icon: PICONS.trash(14), danger: true, onClick: () => deleteTrackFlow(project, track) },
      sessions.length > 0 && { label: 'Delete track and archive its sessions', icon: ICONS.archive(14), danger: true, onClick: () => deleteTrackAndArchiveFlow(project, track) },
    ],
  ]);
}

/** Where a session was moved to, for the line after it; '' for no project. */
function whereName(projectId, trackId) {
  const project = (cachedProjectTreeAll?.projects || []).find((p) => p.id === projectId);
  const track = (project?.tracks || []).find((t) => t.id === trackId);
  if (!project) return '';
  if (trackId && !track) return project.name; // made a moment ago, and not in the list yet
  return `${project.name}, ${track ? track.name : 'General'}`;
}

/** Where a session can be moved, for the submenu of its menu: tracks of its project, other projects, or no project. */
function sessionMoveItems(session) {
  const info = projectForSession(session);
  const project = info?.project || null;
  const move = async (projectId, trackId) => {
    const result = await window.api.setSessionAssignment(session.sessionId, projectId, trackId);
    if (result?.error) { sayFailure(`“${sessionTitle(session)}” was not moved`, result.error, 'Open its menu again and choose once more: the project or the track may be gone.'); return; }
    const was = { projectId: session.projectId || null, trackId: session.trackId || null };
    session.projectId = projectId;
    session.trackId = trackId;
    loadProjects();
    noteSessionMoved(session, was, whereName(projectId, trackId)); // change-undo.js
  };
  const moveItems = [];
  if (project) {
    moveItems.push({ head: `Move within ${project.name}` });
    for (const t of (project.tracks || []).filter(t => t.status !== 'done')) {
      const current = session.trackId === t.id;
      moveItems.push({ label: t.name, muted: current, hint: current ? 'current' : '', onClick: current ? null : () => move(project.id, t.id) });
    }
    const inGeneral = !session.trackId;
    moveItems.push({ label: 'General', muted: inGeneral, hint: inGeneral ? 'current' : '', onClick: inGeneral ? null : () => move(project.id, null) });
    moveItems.push({ label: 'New track from here…', onClick: async () => {
      const name = await showPromptDialog({ title: 'New track', label: 'Name', placeholder: 'Build' });
      if (!name) return;
      const created = await window.api.createTrack(project.id, { name, cwd: null });
      if (created?.error) { sayFailure('The track was not made. The session is where it was', created.error, ''); return; }
      move(project.id, created.track.id);
    } });
  }
  const others = (cachedProjectTreeAll?.projects || []).filter(p => p.status !== 'done' && p.id !== project?.id);
  if (others.length) {
    const projectRows = others.map(p => {
      const tracks = (p.tracks || []).filter(t => t.status !== 'done');
      return tracks.length
        ? { label: p.name, submenu: [{ label: 'General', onClick: () => move(p.id, null) }, ...tracks.map(t => ({ label: t.name, onClick: () => move(p.id, t.id) }))] }
        : { label: p.name, onClick: () => move(p.id, null) };
    });
    if (project) moveItems.push({ sep: true }, { head: 'Move to another project' });
    moveItems.push(...projectRows);
  }
  if (session.projectId) moveItems.push(moveItems.length ? { sep: true } : null, {
    label: `Remove from ${project ? project.name : 'project'}`,
    icon: PICONS.x(13),
    title: 'It stays in the Sessions tab',
    onClick: () => move(null, null),
  });
  else if (info?.byCwd) moveItems.push({ sep: true }, { label: 'It is here because of its folder', disabled: true });
  return moveItems.filter(Boolean);
}

/**
 * Claude Code finds the id from any folder (before 2.1.223 only from the session's own).
 * Offered for a plain id only: it is the name of a file, and the text goes into a shell.
 */
const resumeCommand = (session) => `claude --resume ${session.sessionId}`;
/** What the menu of a session has behind "More" beside the rest: its Remote Control (remote-link.js), its pull requests (pull-requests.js), the way to what it was forked from (session-origin.js), and its ids. */
function moreOfSession(session) {
  const id = session.sessionId;
  const remote = window.RemoteLink?.menuItems(id) || [];
  const isCopy = ({ label }) => label.startsWith('Copy');
  return {
    act: remote.filter((item) => !isCopy(item)),
    look: [...(window.PullRequests?.menuItems(id) || []), ...(window.SessionOrigin?.menuItems(id) || [])],
    copy: [
      { label: 'Copy session ID', onClick: () => copyText(session.sessionId) },
      ...(session.type !== 'terminal' && /^[\w-]+$/.test(id) ? [{ label: 'Copy resume command', onClick: () => copyText(resumeCommand(session)) }] : []),
      ...remote.filter(isCopy),
    ],
  };
}

/** The menu of a session on the Projects tab: the one of its row (sidebar.js). */
function sessionMenuItems(session, position) {
  // A fork runs in the source's folder and is filed where the source is, so
  // the pane shows it straight away.
  const info = projectForSession(session);
  const forkTarget = info
    ? { ...launchTargetFor(info.project, (info.project.tracks || []).find(t => t.id === session.trackId) || null), projectPath: session.projectPath }
    : { projectPath: session.projectPath };
  return sessionMenuEntries(session, position, { fork: () => forkSession(session, forkTarget) });
}

// --- Flows (create, rename, attach, detach, done, remove) ---
//
// Dialog rule: a click on the backdrop does nothing. These hold typed work, and
// a stray click used to throw it away. Escape and Cancel are the ways out.

const promptLeft = new Map(); // title -> the new name that was typed when it was closed: it is there the next time

/** A small modal with one text field. Resolves the trimmed value, or null on cancel. */
function showPromptDialog({ title, label, value = '', placeholder = '', confirm = 'Save', help = '', type = 'text', min = '' }) {
  const isNew = !value;
  if (isNew) value = promptLeft.get(title) || '';
  return new Promise(resolve => {
    const overlay = document.createElement('div');
    overlay.className = 'add-project-overlay';
    const dialog = document.createElement('div');
    dialog.className = 'add-project-dialog ws-prompt';
    dialog.innerHTML = `
      <h3>${escapeHtml(title)}</h3>
      ${label ? `<label class="new-project-label" for="ws-prompt-input">${escapeHtml(label)}</label>` : ''}
      <div class="folder-input-row"><input type="${escapeHtml(type)}" id="ws-prompt-input" autocomplete="off" spellcheck="false" placeholder="${escapeHtml(placeholder)}" value="${escapeHtml(value)}"${min ? ` min="${escapeHtml(min)}"` : ''}></div>
      ${help ? `<div class="add-project-hint" style="margin-top:8px;">${escapeHtml(help)}</div>` : ''}
      <div class="add-project-actions">
        <button class="add-project-cancel-btn" type="button">Cancel</button>
        <button class="add-project-add-btn" type="button">${escapeHtml(confirm)}</button>
      </div>`;
    overlay.appendChild(dialog);
    document.body.appendChild(overlay);
    const keys = holdDialogKeys(overlay);
    const input = dialog.querySelector('#ws-prompt-input');
    const finish = (result) => {
      if (isNew) promptLeft.set(title, result === null ? input.value : '');
      overlay.remove(); document.removeEventListener('keydown', onKey); keys.release(); resolve(result);
    };
    const onKey = (e) => { if (!isTopLayer(overlay)) return; if (e.key === 'Escape') finish(null); if (e.key === 'Enter' && !e.target.matches('button')) finish(input.value.trim() || null); };
    document.addEventListener('keydown', onKey);
    dialog.querySelector('.add-project-cancel-btn').onclick = () => finish(null);
    dialog.querySelector('.add-project-add-btn').onclick = () => finish(input.value.trim() || null);
    input.focus();
    input.select();
  });
}

async function promptNewTrack(project) {
  const name = await showPromptDialog({ title: 'New track', label: 'Name', placeholder: 'Build', confirm: 'Create', help: 'A track is one line of work inside the project, with its own sessions. It starts in the project folder unless you change it.' });
  if (!name) return;
  const result = await window.api.createTrack(project.id, { name, cwd: null });
  if (result?.error) { sayFailure(`The track “${name}” was not made`, result.error, ''); return; }
  await loadProjects();
  // It comes last, mostly below what is on screen.
  projectViewer?.querySelector(`[data-track-key="${CSS.escape(result.track.id)}"]`)?.scrollIntoView({ block: 'nearest' });
}

async function renameProjectFlow(project) {
  const name = await showPromptDialog({ title: 'Rename project', label: 'Name', value: project.name, confirm: 'Rename', help: 'The folder on disk keeps its name.' });
  const was = project.name;
  if (!name || name === was) return;
  const result = await window.api.updateProject(project.id, { name });
  if (result?.error) { sayFailure(`The project is still called “${project.name}”`, result.error, ''); return; }
  loadProjects();
  noteProjectRenamed(project.id, was, name);
}

async function renameTrackFlow(project, track) {
  const name = await showPromptDialog({ title: 'Rename track', label: 'Name', value: track.name, confirm: 'Rename' });
  const was = track.name;
  if (!name || name === was) return;
  const result = await window.api.updateTrack(track.id, { name });
  if (result?.error) { sayFailure(`The track is still called “${track.name}”`, result.error, ''); return; }
  loadProjects();
  noteTrackRenamed(track.id, was, name);
}

async function attachFolderFlow(project, mode, folderPath = null) {
  if (!folderPath) { try { window.TermDiag && window.TermDiag.focusMark('browse-folder'); } catch {} }
  const folder = folderPath || await window.api.browseFolder();
  if (!folder) return;
  let branch = null;
  if (mode === 'worktree' && !projectBranchName(project)) {
    branch = await showPromptDialog({ title: `Branch for ${pathBasename(folder)}`, label: 'Branch name', placeholder: project.slug, confirm: 'Attach' });
    if (!branch) return;
  }
  const result = await window.api.attachProjectFolder(project.id, { path: folder, mode, branch });
  if (result?.error) { sayFailure(`“${pathBasename(folder)}” was not attached to ${project.name}`, result.error, attachNext(result.error)); return; }
  loadProjects();
}

/** Nothing on disk changes, so it is done at once and has Undo. */
async function detachFolderFlow(project, folder) {
  const name = pathBasename(folder.path);
  const result = await window.api.detachProjectFolder(project.id, folder.path, {});
  if (result?.error) { sayFailure(`“${name}” is still attached`, result.error, TRY_AGAIN); return; }
  loadProjects();
  noteRemoved(`Detached “${name}” from ${project.name}${folder.mode === 'worktree' ? '. The worktree stays on disk' : ''}`, result.undo);
}

const WORKTREE_CHANGES = 'It is still there. These changes and its new files are lost with it.';

/** Detaches a worktree and deletes its checkout. What is only there is lost, so it is asked first. */
async function removeCheckoutFlow(project, folder) {
  const name = pathBasename(folder.path);
  if (!await confirmDialog(`Its folder is deleted for good: ${folder.path}\nFiles that Git does not keep, such as .env, go with it.`, { title: `Remove the worktree “${name}”?`, confirm: 'Remove', danger: true })) return;
  let result = await window.api.detachProjectFolder(project.id, folder.path, { removeWorktree: true });
  if (result?.dirty) {
    if (!await confirmDialog(WORKTREE_CHANGES, { title: `Remove “${name}” with changes that are not committed?`, confirm: 'Remove anyway', danger: true })) return;
    result = await window.api.detachProjectFolder(project.id, folder.path, { removeWorktree: true, force: true });
  }
  if (result?.error) { sayFailure('The worktree is still there', result.error, `Stop what runs in ${folder.path}, close the programs that have it open, and remove it again.`); return; }
  loadProjects();
}

/** Its sessions and scheduled tasks stay in the project, so it is done at once and has Undo. */
async function deleteTrackFlow(project, track, { archiveSessions = false } = {}) {
  const result = await window.api.deleteTrack(track.id, { archiveSessions });
  if (result?.error) { sayFailure(`The track “${track.name}” is still there`, result.error, TRY_AGAIN); return; }
  for (const session of sessionMap.values()) {
    if (session.trackId !== track.id && !result.sessionIds?.includes(session.sessionId)) continue;
    session.trackId = null;
    session.formerTrackName = result.formerTrackName;
    if (archiveSessions) session.archived = 1;
  }
  if (projectsUi.trackByProject[project.id] === track.id) delete projectsUi.trackByProject[project.id];
  await loadProjects();
  noteRemoved(`Deleted the track “${track.name}”. Its sessions are ${archiveSessions ? 'archived' : 'in General'}`, result.undo);
}

/** Asks only when some of them run: these are stopped, and Undo does not start them again. */
async function deleteTrackAndArchiveFlow(project, track) {
  const question = archiveQuestion(sessionsOfTrack(project, track.id), `Delete the track “${track.name}” and archive its sessions?`);
  if (question.asks && !await confirmDialog(question.message, { ...question, confirm: 'Stop, delete and archive', danger: true })) return;
  await deleteTrackFlow(project, track, { archiveSessions: true });
}

/** After marking a project done: offer to remove its worktrees, one confirm each for dirty ones. */
async function offerWorktreeRemoval(project, worktrees) {
  const n = worktrees.length;
  if (!await confirmDialog(`${n === 1 ? 'Its folder is' : 'Their folders are'} deleted for good, with files that Git does not keep, such as .env:\n${firstNames(worktrees)}`, { title: `Remove ${n === 1 ? 'the worktree' : `the ${n} worktrees`} of ${project.name}?`, confirm: 'Remove', cancel: 'Keep on disk', danger: true })) return;
  for (const p of worktrees) {
    let result = await window.api.detachProjectFolder(project.id, p, { removeWorktree: true });
    if (result?.dirty && await confirmDialog(WORKTREE_CHANGES, { title: `Remove “${pathBasename(p)}” with changes that are not committed?`, confirm: 'Remove anyway', danger: true })) {
      result = await window.api.detachProjectFolder(project.id, p, { removeWorktree: true, force: true });
    }
    // Awaited, as the native box held the loop: one failure is read before
    // the next worktree is touched.
    if (result?.error) await alertDialog(`${result.error}\n\nClose what has it open, then remove it in the settings of the project, under Folders.`, { title: `“${pathBasename(p)}” was not removed` });
  }
}

/**
 * What is still alive in a project: its running sessions, and the tasks
 * running in any folder it works in. Marking a project done leaves both
 * running, so the user is asked first.
 */
function runningWorkInProject(project) {
  // A page or menu keeps the project it was drawn from, and session reloads do not draw it again.
  const current = (cachedProjectTreeAll?.projects || []).find(p => p.id === project.id) || project;
  const sessions = projectSessionsAll(current).filter(s => isSessionRunning(s.sessionId));
  const pseudo = typeof taskPseudoProject === 'function' ? taskPseudoProject(project) : null;
  const tasks = (pseudo?.tasks || []).filter(t => t.run?.running);
  // For the menu. In every window: sessionBusyState has only those of this one.
  const busy = sessions.filter(s => StopWords.doing(s, s.sessionId) === 'working');
  return { sessions, tasks, busy };
}

function anyRunningWork(running) {
  return running.sessions.length > 0 || running.tasks.length > 0;
}

/** Stop every running session and task in one project. */
async function stopRunningWork(running) {
  const failed = [];
  let why = '';
  for (const session of running.sessions) {
    const stopped = typeof stopSessionPlain === 'function' && await stopSessionPlain(session.sessionId);
    if (stopped) activePtyIds.delete(session.sessionId);
  }
  for (const task of running.tasks) {
    try {
      const result = await window.api.stopTask(task.projectPath, task.label);
      if (result?.error && result.error !== 'Task is not running') throw new Error(result.error); // it has just ended
    } catch (err) { failed.push(task.label); why = err; }
  }
  pollActiveSessions();
  if (failed.length) globalThis.sayFailure?.(`Not stopped: ${failed.join(', ')}`, why, 'Press Stop on the task itself, in the list of tasks of its folder.');
}

const pausesText = (count) => (count === 1 ? 'Its scheduled task pauses until you reopen it.' : `Its ${count} scheduled tasks pause until you reopen it.`);

const QUESTION_NAMES = 6;
/** The first names of a question, and how many more there are. */
function firstNames(names, between = '\n') {
  const shown = names.length > QUESTION_NAMES + 1 ? names.slice(0, QUESTION_NAMES) : names;
  const more = names.length - shown.length;
  return shown.join(between) + (more ? `${between === '\n' ? between : ' '}and ${more} more` : '');
}

/**
 * Asks before a project's running work is stopped, on its own ("Stop all") or
 * as part of marking the project done. It names what is stopped, those in the
 * middle of something first. Resolves true to go ahead. goesOn: a sentence
 * about what is not stopped by it.
 */
async function confirmStopWork(project, running, { schedules = [], markDone = false, goesOn = '' } = {}) {
  const { sessions, tasks } = running;
  const counted = (some, word) => (some.length ? `${some.length} ${word}${some.length === 1 ? '' : 's'}` : '');
  const what = [counted(sessions, 'session'), counted(tasks, 'task')].filter(Boolean).join(' and ');
  // One that asks is in the middle of a turn too, though it does not work right now.
  const does = { working: ' · working', asking: ' · needs you', behind: ' · works in the background' };
  const lines = sessions.map(s => sessionTitle(s) + (does[StopWords.doing(s, s.sessionId)] || ''));
  const names = [...lines.filter((line, i) => StopWords.doing(sessions[i], sessions[i].sessionId)), ...lines.filter((line, i) => !StopWords.doing(sessions[i], sessions[i].sessionId)), ...tasks.map(t => t.label)];
  const said = [markDone && what && `This stops ${what}.`, StopWords.unfinishedOf(sessions), StopWords.lost(sessions), schedules.length && pausesText(schedules.length), goesOn];
  const title = markDone ? `Mark “${project.name}” as done?` : `Stop ${what} in ${project.name}?`;
  const confirm = !markDone ? 'Stop all' : what ? 'Stop and mark as done' : 'Mark as done';
  return await confirmDialog([said.filter(Boolean).join(' '), firstNames(names)].filter(Boolean).join('\n\n'), { title, confirm, danger: !!what });
}

/**
 * Marking a track done pauses its scheduled tasks until it is reopened; say
 * so before doing it. `patch` is the caller's updateTrack wrapper.
 */
async function toggleTrackDone(project, track, patch) {
  const toDone = track.status !== 'done';
  if (toDone) {
    const paused = schedulesForProject(project).filter(s => s.trackId === track.id && s.enabled);
    if (paused.length && !await confirmDialog(pausesText(paused.length), { title: `Mark “${track.name}” as done?`, confirm: 'Mark as done' })) return;
  }
  await patch({ status: toDone ? 'done' : 'active' });
}

async function toggleProjectDone(project) {
  const isDone = project.status === 'done';
  if (!isDone) {
    const running = runningWorkInProject(project);
    // Schedules do not need stopping — a done project simply stops firing
    // them — but the user should hear that before it happens.
    const schedules = schedulesForProject(project).filter(s => s.enabled);
    if (anyRunningWork(running) || schedules.length) {
      if (!await confirmStopWork(project, running, { schedules, markDone: true })) return;
      await stopRunningWork(running);
    }
  }
  const result = await window.api.updateProject(project.id, { status: isDone ? 'active' : 'done' });
  if (result?.error) { sayFailure(`“${project.name}” was not ${isDone ? 'reopened' : 'marked as done'}`, result.error, ''); return; }
  if (!isDone && result.worktrees?.length) await offerWorktreeRemoval(project, result.worktrees);
  loadProjects();
}

/** Stop every running session and task in a project, after confirming. */
async function stopAllInProject(project) {
  const running = runningWorkInProject(project);
  if (!anyRunningWork(running)) return;
  if (!await confirmStopWork(project, running)) return;
  await stopRunningWork(running);
  loadProjects();
}

// --- Snooze ---
//
// Hidden until a wake time; the sessions keep running. The decision is made
// from the clock at render (see snooze.js), so waking costs nothing and the
// only timer is the one below, armed at the earliest wake.

let projectWakeTimer = null;

/** Snoozed as the list sees it: the wake time is ahead and no session needs input. */
function isProjectSnoozed(project) {
  // The clock first: asking every session is only for the few that it hides.
  return projectSnoozed(project, Date.now()) && !groupHas(projectSessionsAll(project), 'attention');
}

function projectSnoozedKey(projects) {
  return projects.filter(isProjectSnoozed).map(p => p.id).sort().join('|');
}

/**
 * One timer for the whole list, and none while nothing is snoozed. A late
 * timer (a throttled background window, a laptop asleep past the hour) only
 * delays the repaint: focus and the session poll compare against the clock
 * too, so the list catches up on its own.
 */
function armProjectWakeTimer(projects) {
  if (projectWakeTimer) { clearTimeout(projectWakeTimer); projectWakeTimer = null; }
  const delay = nextWakeDelayMs(projects, Date.now());
  if (delay === null) return;
  projectWakeTimer = setTimeout(() => { projectWakeTimer = null; renderProjectList(); }, delay);
}

async function snoozeProject(project, snoozedUntil) {
  const result = await window.api.updateProject(project.id, { snoozedUntil });
  if (result?.error) { sayFailure(`“${project.name}” was not ${snoozedUntil ? 'set aside' : 'brought back'}`, result.error, ''); return; }
  // Out of sight means the page too: snoozing the open project closes it.
  // The shelf itself is left as the user set it; it starts collapsed.
  if (snoozedUntil && projectsUi.selectedProjectId === project.id) {
    projectsUi.selectedProjectId = null;
    saveProjectsUi();
    leaveProjectViews();
    placeholder.style.display = '';
  }
  loadProjects();
}

function wakeProject(project) {
  return snoozeProject(project, null);
}

async function pickSnoozeTime(project) {
  const now = new Date();
  const suggested = new Date(now.getTime() + 60 * 60 * 1000);
  suggested.setMinutes(0, 0, 0);
  const value = await showPromptDialog({
    title: `Set ${project.name} aside`, label: 'Until', confirm: 'Set aside',
    type: 'datetime-local', value: toLocalInputValue(suggested), min: toLocalInputValue(now),
    help: 'Until then the project is under “Set aside” in the list. Its sessions keep running.',
  });
  if (!value) return;
  const wake = new Date(value);
  if (!Number.isFinite(wake.getTime()) || wake.getTime() <= Date.now()) { sayFailure(`“${project.name}” was not set aside: the time is not in the future`, '', 'Choose “Pick a time…” again.'); return; }
  snoozeProject(project, wake.toISOString());
}

function snoozeSubmenu(project) {
  const items = resolveSnoozePresets(new Date()).map(p => ({ label: p.label, hint: p.whenLabel, onClick: () => snoozeProject(project, p.snoozedUntil) }));
  items.push({ sep: true }, { label: 'Pick a time…', onClick: () => pickSnoozeTime(project) });
  return items;
}

/** A finished project is not set aside, and one that needs the user cannot hide. */
const canSnooze = (project) => project.status !== 'done' && !groupHas(projectSessionsAll(project), 'attention');

/** For the menu of a project. Always one line: what is below it keeps its place. */
function snoozeMenuItem(project) {
  const item = { label: 'Set aside', icon: PICONS.clock(14) };
  if (project.status === 'done') return { ...item, disabled: true, title: 'The project is done' };
  if (!canSnooze(project)) return { ...item, disabled: true, hint: 'needs you', title: 'One of its sessions needs you: answer it first' };
  if (isProjectSnoozed(project)) return { ...item, label: 'Bring back', hint: `until ${snoozeWakeDescription(project.snoozedUntil)}`, onClick: () => wakeProject(project) };
  return { ...item, submenu: snoozeSubmenu(project) };
}

function projectStatusChip(project) {
  if (project.status === 'done') return '<span class="ws-chip ws-chip--status done">Done</span>';
  if (isProjectSnoozed(project)) return `<span class="ws-chip ws-chip--status snoozed" title="Until ${escapeHtml(snoozeWakeDescription(project.snoozedUntil))}">Set aside</span>`;
  return '';
}

// The app can come back from a sleep or a throttled background window after
// a wake time passed. Focus is the moment the user looks, so repaint then.
window.addEventListener('focus', () => {
  // A new window can get the focus while its page still loads, before app.js has run.
  if (typeof projectsLoadedOnce === 'undefined' || !projectsLoadedOnce) return;
  if ((currentProjectTree()?.projects || []).some(p => p.snoozedUntil)) renderProjectList();
});

/** Files of this project with text typed on the Files tab that is not saved: nothing shows it once the project is gone. */
function unsavedProjectFiles(project) {
  const panel = projectEditor?.panel;
  if (!panel) return [];
  const paths = [...panel._drafts.keys()].filter(filePath => isPathInside(filePath, project.root));
  if (projectEditor.projectId === project.id && panel.isDirty()) paths.push(panel.filePath);
  return [...new Set(paths)].map(pathBasename);
}

/** Asks where something can be lost: Undo has the tracks, the tasks and the list of folders only for a while, and never the text. */
async function removeProjectFlow(project) {
  const goes = [];
  const unsaved = unsavedProjectFiles(project);
  if (unsaved.length) goes.push(`Unsaved text in ${firstNames(unsaved, ', ')} is lost.`);
  const schedules = schedulesForProject(project).length;
  if (schedules) goes.push(`Its ${schedules === 1 ? 'scheduled task is' : `${schedules} scheduled tasks are`} deleted.`);
  const tracks = (project.tracks || []).length;
  if (tracks) goes.push(`Its ${tracks === 1 ? 'track is' : `${tracks} tracks are`} deleted.`);
  const folders = (project.folders || []).length;
  if (folders) goes.push(folders === 1 ? 'Its attached folder is detached.' : `Its ${folders} attached folders are detached.`);
  if (goes.length && !await confirmDialog(goes.join('\n'), { title: `Remove “${project.name}” from Switchboard?`, confirm: 'Remove', danger: true })) return;
  const result = await window.api.deleteProject(project.id);
  if (result?.error) { sayFailure(`“${project.name}” was not removed`, result.error, TRY_AGAIN); return; }
  projectsUi.navigationByProject.delete(project.id);
  if (projectsUi.selectedProjectId === project.id) { projectsUi.selectedProjectId = null; saveProjectsUi(); leaveProjectViews(); placeholder.style.display = ''; }
  loadProjects();
  noteRemoved(`Removed “${project.name}” from Switchboard. Its folder and sessions stay`, result.undo);
  window.keyboardSomewhere?.(); // the button that was pressed went with the page
}

// --- "Sessions start in" select (shared by settings rows) ---

function buildCwdField(project, current, firstOptionLabel, extraOptions, onChange) {
  const field = document.createElement('div');
  field.className = 'ws-cwd';
  const label = document.createElement('label');
  label.className = 'ws-label';
  label.textContent = 'Sessions start in';
  const select = document.createElement('select');
  select.className = 'ws-select';
  const options = [{ value: '', label: firstOptionLabel }, ...(extraOptions || [])];
  for (const folder of project.folders || []) {
    if (!options.some(o => o.value === folder.path)) options.push({ value: folder.path, label: pathBasename(folder.path) });
  }
  if (current && !options.some(o => o.value === current)) options.push({ value: current, label: current });
  for (const opt of options) {
    const o = document.createElement('option');
    o.value = opt.value;
    o.textContent = opt.label;
    o.selected = (current || '') === opt.value;
    select.appendChild(o);
  }
  select.onchange = () => onChange(select.value || null);
  select.setAttribute('aria-label', label.textContent);
  field.append(label, select);
  return field;
}

// --- Popovers kept for the Sessions tab's Move button ---

function closeProjectPopover() {
  if (openProjectPopover) {
    openProjectPopover.element.remove();
    document.removeEventListener('pointerdown', dismissProjectPopover);
    openProjectPopover = null;
  }
}

function dismissProjectPopover(event) {
  if (!openProjectPopover) return;
  if (openProjectPopover.element.contains(event.target) || openProjectPopover.anchor.contains(event.target)) return;
  closeProjectPopover();
}

// --- New project dialog ---

function slugifyClient(name) {
  return window.ProjectSlug.slugify(name) || 'project';
}

/**
 * New project: a form on the left, and on the right what Create will make:
 * the project folder and its files, each worktree on its branch, and folders
 * used in place. Pass `folders` to open
 * with folders already attached (a "new project from this folder" flow).
 */
async function showNewProjectDialog({ name: initialName = '', folders: initialFolders = [] } = {}) {
  const overlay = document.createElement('div');
  overlay.className = 'add-project-overlay np-overlay';

  const dialog = document.createElement('div');
  dialog.className = 'add-project-dialog np-dialog';
  dialog.innerHTML = `
    <div class="np-form">
      <h3>New project</h3>
      <label class="new-project-label" for="np-name">Name</label>
      <div class="folder-input-row">
        <input type="text" id="np-name" placeholder="Website redesign" autocomplete="off" spellcheck="false" value="${escapeHtml(initialName)}">
      </div>
      <div class="np-row-head">
        <label class="new-project-label">Works in</label>
        <button type="button" class="np-link" id="np-add-folder">${PICONS.plus(11)}<span>Add folder</span></button>
      </div>
      <div class="np-folders" id="np-folders"></div>
      <div class="np-branch-line" id="np-branch-line" style="display:none;"></div>
      <div class="np-branch" id="np-branch" style="display:none;">
        <label class="new-project-label" for="np-branch-name">Worktree branch</label>
        <div class="np-inline">
          <input type="text" id="np-branch-name" class="np-input mono" spellcheck="false" title="One branch name for every worktree">
          <label class="ws-check"><input type="checkbox" id="np-shared-branch" checked> Same branch in every repository</label>
        </div>
        <div class="np-help" id="np-branch-help"></div>
      </div>
      <div class="add-project-error" id="np-error"></div>
      <div class="add-project-actions">
        <button class="add-project-cancel-btn" type="button">Cancel</button>
        <button class="add-project-add-btn" type="button">Create project</button>
      </div>
    </div>
    <div class="np-preview" id="np-preview"></div>
  `;
  overlay.appendChild(dialog);
  document.body.appendChild(overlay);
  const keys = holdDialogKeys(overlay);

  const q = (sel) => dialog.querySelector(sel);
  const nameInput = q('#np-name');
  const foldersEl = q('#np-folders');
  const branchSection = q('#np-branch');
  const branchLine = q('#np-branch-line');
  const branchInput = q('#np-branch-name');
  const sharedBox = q('#np-shared-branch');
  const branchHelp = q('#np-branch-help');
  const errorEl = q('#np-error');
  const previewEl = q('#np-preview');
  const createBtn = q('.add-project-add-btn');

  // mode is null until the folder is known: a plain folder becomes in-place on
  // its own, a repository asks. A caller may decide up front with f.mode.
  const folders = initialFolders.map(f => ({ path: f.path, mode: f.mode || null, branch: '', git: null, envFiles: [], copyEnv: new Set() }));
  let root = '~/Switchboard';
  try { root = (await window.api.getProjectsRoot()) || root; } catch {}
  const shortPath = (p) => (typeof shortProjectPath === 'function' ? shortProjectPath(p) : p);
  const slug = () => slugifyClient(nameInput.value);
  const branchName = () => (sharedBox.checked && branchInput.value.trim()) || slug();
  // With one shared name every worktree uses it; otherwise each repo names its own, defaulting to the slug.
  const branchFor = (folder) => (sharedBox.checked ? branchName() : (folder.branch.trim() || slug()));
  const hasWorktree = () => folders.some(f => f.mode === 'worktree');

  function renderBranchLine() {
    const any = hasWorktree();
    branchLine.style.display = any ? '' : 'none';
    if (!any) branchSection.style.display = 'none';
    branchLine.innerHTML = sharedBox.checked
      ? `Worktrees use branch <b class="mono">${escapeHtml(branchName())}</b> · <button type="button" class="np-link" id="np-branch-change">Change</button>`
      : `Each worktree names its own branch · <button type="button" class="np-link" id="np-branch-change">Change</button>`;
    branchLine.querySelector('#np-branch-change').onclick = () => {
      const open = branchSection.style.display === 'none';
      branchSection.style.display = open ? '' : 'none';
      if (open && sharedBox.checked) branchInput.focus();
    };
    branchInput.placeholder = slug();
    branchInput.style.display = sharedBox.checked ? '' : 'none';
    branchHelp.textContent = sharedBox.checked
      ? 'One branch name, checked out in every worktree.'
      : 'Each worktree gets its own branch. Name them on the rows above; empty means the project name.';
  }

  function renderFolders() {
    const hadKeys = foldersEl.contains(document.activeElement);
    const back = rememberFocus(foldersEl);
    // Held, the Enter that chose would press what has the focus next: Remove.
    if (hadKeys) ignoreHeldKey();
    foldersEl.replaceChildren();
    if (!folders.length) {
      const none = document.createElement('div');
      none.className = 'np-folder-none';
      none.textContent = 'None yet. A project can work in its own folder alone.';
      foldersEl.appendChild(none);
    }
    for (const folder of folders) {
      const isRepo = folder.git?.git === true;
      const asking = folder.mode === null && isRepo;
      const row = document.createElement('div');
      row.className = 'np-folder' + (asking ? ' np-folder--ask' : '');
      row.dataset.path = folder.path;
      let detail;
      if (folder.git === null) detail = shortPath(folder.path) + ' · checking…';
      else if (folder.mode === 'worktree') detail = `worktree · repos/${pathBasename(folder.path)} · ${branchFor(folder)}`;
      else if (isRepo) detail = `${asking ? '' : 'in place · '}on ${folder.git.branch} · ${shortPath(folder.path)}`;
      else detail = `in place · ${shortPath(folder.path)}`;
      row.innerHTML = `<span class="np-folder-icon${folder.mode === 'worktree' ? ' is-worktree' : ''}">${folder.mode === 'worktree' ? PICONS.branch(13) : PICONS.folder(13)}</span>` +
        `<span class="np-folder-name">${escapeHtml(pathBasename(folder.path))}</span>` +
        `<span class="np-folder-path mono" title="${escapeHtml(folder.path)}">${escapeHtml(detail)}</span>`;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'np-x';
      remove.title = 'Remove';
      remove.setAttribute('aria-label', `Remove ${pathBasename(folder.path)}`);
      remove.innerHTML = '&times;';
      remove.onclick = () => { folders.splice(folders.indexOf(folder), 1); renderFolders(); renderPreview(); };
      row.appendChild(remove);
      if (asking) {
        // The one decision a repository needs, asked once, where it matters.
        const ask = document.createElement('div');
        ask.className = 'np-ask';
        ask.innerHTML = `<div class="np-ask-q">This is a git repository. How should the project work in it?</div>
          <div class="np-ask-opts">
            <div class="np-ask-opt"><button type="button" class="ws-btn np-ask-btn" data-mode="in-place">As it is</button><div class="np-help">Sessions work in the folder, on whatever is checked out.</div></div>
            <div class="np-ask-opt"><button type="button" class="ws-btn np-ask-btn np-ask-btn--wt" data-mode="worktree">New worktree</button><div class="np-help">A worktree under the project on its branch. Your checkout is untouched.</div></div>
          </div>`;
        ask.querySelectorAll('.np-ask-btn').forEach(btn => { btn.onclick = () => { folder.mode = btn.dataset.mode; renderFolders(); renderPreview(); }; });
        row.appendChild(ask);
      }
      // git worktree add checks out tracked files only, so the repository's
      // .env stays behind. Offer the ones it has; an in-place folder keeps its
      // own and needs nothing.
      if (folder.mode === 'worktree' && folder.envFiles.length) {
        const env = document.createElement('div');
        env.className = 'np-folder-env';
        const toolbar = document.createElement('div');
        toolbar.className = 'np-env-toolbar';
        const title = document.createElement('span');
        title.className = 'np-env-title';
        title.textContent = 'Environment files';
        const count = document.createElement('span');
        count.className = 'np-env-count';
        count.setAttribute('aria-live', 'polite');
        const actions = document.createElement('div');
        actions.className = 'np-env-actions';
        const all = document.createElement('button');
        all.type = 'button';
        all.className = 'np-link';
        all.textContent = 'Select all';
        const none = document.createElement('button');
        none.type = 'button';
        none.className = 'np-link';
        none.textContent = 'Select none';
        actions.append(all, none);
        toolbar.append(title, count, actions);
        const help = document.createElement('div');
        help.className = 'np-env-help';
        help.textContent = 'Copy selected files into the new worktree. Existing files are kept.';
        const boxes = document.createElement('div');
        boxes.className = 'np-env-files';
        boxes.setAttribute('role', 'group');
        boxes.setAttribute('aria-label', `Environment files for ${pathBasename(folder.path)}`);
        const inputs = [];
        const updateSelection = () => {
          const selected = folder.envFiles.filter(name => folder.copyEnv.has(name)).length;
          count.textContent = `${selected} of ${folder.envFiles.length} selected`;
          all.disabled = selected === folder.envFiles.length;
          none.disabled = selected === 0;
        };
        const selectFiles = selected => {
          folder.copyEnv = new Set(selected ? folder.envFiles : []);
          for (const input of inputs) input.checked = selected;
          updateSelection();
          renderPreview();
        };
        all.onclick = () => selectFiles(true);
        none.onclick = () => selectFiles(false);
        for (const name of folder.envFiles) {
          const label = document.createElement('label');
          label.className = 'ws-check np-env-file';
          const box = document.createElement('input');
          box.type = 'checkbox';
          box.checked = folder.copyEnv.has(name);
          box.onchange = () => {
            if (box.checked) folder.copyEnv.add(name); else folder.copyEnv.delete(name);
            updateSelection();
            renderPreview();
          };
          inputs.push(box);
          label.appendChild(box);
          label.appendChild(Object.assign(document.createElement('span'), { className: 'mono', textContent: name }));
          boxes.appendChild(label);
        }
        updateSelection();
        env.append(toolbar, help, boxes);
        row.appendChild(env);
      }
      if (folder.mode === 'worktree' && !sharedBox.checked) {
        const line = document.createElement('div');
        line.className = 'np-folder-branch';
        line.innerHTML = `${PICONS.branch(11)}<span>branch</span>`;
        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'np-input mono';
        input.spellcheck = false;
        input.placeholder = slug();
        input.value = folder.branch;
        input.oninput = () => { folder.branch = input.value; renderPreview(); };
        line.appendChild(input);
        row.appendChild(line);
      }
      foldersEl.appendChild(row);
    }
    renderBranchLine();
    const undecided = folders.some(f => f.mode === null && f.git?.git === true);
    createBtn.disabled = undecided;
    createBtn.title = undecided ? 'Choose how to work in each repository first.' : '';
    back();
    if (hadKeys && document.activeElement === document.body) q('#np-add-folder').focus();
  }

  function renderPreview() {
    const s = slug();
    const worktrees = folders.filter(f => f.mode === 'worktree');
    // A repository still being asked about is left out until it is decided.
    const inPlace = folders.filter(f => f.mode === 'in-place' || (f.mode === null && f.git?.git !== true));
    const tree = [
      `<span class="np-tree-root">${escapeHtml(shortPath(root))}/${escapeHtml(s)}/</span>`,
      `<span class="np-tree-item">CLAUDE.md <em>· the brief, read by every session</em></span>`,
      `<span class="np-tree-item">AGENTS.md <em>· the same brief, under the shared agent filename</em></span>`,
      `<span class="np-tree-item">plan.md <em>· todos.md · when a session needs them</em></span>`,
    ];
    if (worktrees.length) {
      tree.push(`<span class="np-tree-item np-tree-dir">repos/</span>`);
      for (const f of worktrees) {
        tree.push(`<span class="np-tree-sub">${PICONS.branch(11)}${escapeHtml(pathBasename(f.path))} <em>· branch ${escapeHtml(branchFor(f))}</em></span>`);
        const env = f.envFiles.filter(name => f.copyEnv.has(name));
        if (env.length) tree.push(`<span class="np-tree-sub np-tree-env"><em>copied in: ${escapeHtml(env.join(', '))}</em></span>`);
      }
    }
    previewEl.innerHTML = `
      <div class="np-preview-title">What you get</div>
      <div class="np-tree mono">${tree.join('')}</div>
      ${inPlace.length ? `<div class="np-preview-sec"><span class="np-preview-label">Also works in place</span>${inPlace.map(f => `<span class="np-preview-row mono" title="${escapeHtml(f.path)}">${PICONS.folder(11)}<span>${escapeHtml(shortPath(f.path))}</span></span>`).join('')}</div>` : ''}
      <div class="np-preview-foot">Sessions start in the project folder and can read every folder listed here.</div>`;
  }

  function showError(text) {
    tellIn(errorEl, text);
    errorEl.style.display = text ? 'block' : 'none';
  }

  function close(back) {
    overlay.remove();
    document.removeEventListener('keydown', onKey);
    keys.release(back);
  }

  async function addFolder(folderPath) {
    if (!folderPath || folders.some(f => f.path === folderPath)) return;
    const folder = { path: folderPath, mode: null, branch: '', git: null, envFiles: [], copyEnv: new Set() };
    folders.push(folder);
    renderFolders();
    renderPreview();
    // A worktree only gets the repository's tracked files, so ask the folder
    // what .env files it has at the same time as its git state.
    const [git, env] = await Promise.all([
      folderGitWhenKnown(folderPath, () => folders.includes(folder) && overlay.isConnected),
      window.api.listEnvFiles(folderPath).catch(() => null),
    ]);
    folder.git = git;
    folder.envFiles = env?.files || [];
    folder.copyEnv = new Set(env?.defaults || []);
    if (git && !git.git && folder.mode === null) folder.mode = 'in-place';
    if (folders.includes(folder)) { renderFolders(); renderPreview(); }
  }

  // One create at a time. Disabling the button does not cover it: Enter in the
  // name or branch box calls create() directly (onKey below), and a second
  // Enter while the first request was out made a second project, and now a
  // second session with it. Given back only when the dialog stays open.
  let creating = false;
  // Cancel and Escape while main is at it: the project is still made, but the
  // user is not taken to it, and no session opens (as in dialogs.js).
  let dismissed = false;
  function dismiss() {
    dismissed = true;
    close();
  }
  const typedNow = () => JSON.stringify([nameInput.value, branchInput.value, folders.map(f => [f.path, f.branch])]);
  const typedAtStart = typedNow();
  const leave = holdFields(overlay, 'a new project', () => !creating && typedNow() !== typedAtStart, dismiss, 'Close without making the project?');

  async function create() {
    if (creating) return;
    const name = nameInput.value.trim();
    if (!name) { showError('Give the project a name.'); nameInput.focus(); return; }
    // Enter does not ask the button. A repository without an answer would be
    // worked in as it is, and until it is looked at nobody knows it is one.
    const open = folders.find(f => f.mode === null);
    if (open) {
      showError(open.git === null ? `Still looking at ${pathBasename(open.path)}. Try again in a moment.` : `Choose how to work in ${pathBasename(open.path)} first.`);
      return;
    }
    showError('');
    creating = true;
    createBtn.disabled = true;
    createBtn.textContent = hasWorktree() ? 'Creating worktrees…' : 'Creating…';
    let result;
    try {
      result = await window.api.createProject({
        name,
        folders: folders.map(f => ({
          path: f.path,
          mode: f.mode || 'in-place',
          branch: f.mode === 'worktree' && !sharedBox.checked ? f.branch.trim() : '',
          copyEnv: f.mode === 'worktree' ? f.envFiles.filter(name => f.copyEnv.has(name)) : [],
        })),
        sharedBranch: sharedBox.checked,
        branchName: branchInput.value.trim(),
      });
    } catch (err) {
      result = { error: err.message };
    }
    createBtn.disabled = false;
    createBtn.textContent = 'Create project';
    if (dismissed) {
      await loadProjects();
      const why = result?.error ? [result.error] : result?.errors || [];
      if (why.length) await alertDialog(why.join('\n'), { title: result.error ? `“${name}” was not made` : `“${name}” was made without some of its worktrees` });
      return;
    }
    if (!result || result.error) { creating = false; showError(result?.error || 'The project was not made. Try again.'); return; }
    close({ focus: false });
    projectsUi.selectedProjectId = result.project?.id || null;
    setProjectTab(projectsUi.selectedProjectId, 'overview');
    saveProjectsUi();
    await loadProjects();
    if (activeTab !== 'projects') clickTab('projects');
    else showProjectOverview();
    if (result.errors?.length) {
      await alertDialog(`${result.errors.join('\n')}\n\nAttach these folders again in the settings of the project, under Folders.`, { title: 'Some worktrees are missing' });
    }
    // A new project opens with a session in it (dialogs.js openFirstSession):
    // the same launch as Claude on the project's + menu, shown in place of the
    // overview, which stays one click away.
    //
    // After worktree errors too, once the alert is dismissed. Jason, asked what
    // should happen when some worktrees could not be made: "Open the session
    // anyway". The session does not start in a worktree: a project that was
    // just made has no default folder set, so launchTargetFor gives its own
    // folder, which createProject makes before it tries any worktree.
    const created = findTreeProject(result.project?.id);
    if (created) await openFirstSession(launchTargetFor(created), { runtime: 'claude' });
  }

  q('#np-add-folder').onclick = async () => {
    try { window.TermDiag && window.TermDiag.focusMark('browse-folder'); } catch {}
    return addFolder(await window.api.browseFolder());
  };
  q('.add-project-cancel-btn').onclick = leave;
  createBtn.onclick = create;
  nameInput.addEventListener('input', () => { renderBranchLine(); renderPreview(); });
  branchInput.addEventListener('input', () => { renderBranchLine(); renderPreview(); });
  sharedBox.addEventListener('change', () => { renderFolders(); renderPreview(); });

  function onKey(e) {
    if (!isTopLayer(overlay)) return;
    if (e.key === 'Escape') leave();
    if (e.key === 'Enter' && (document.activeElement === nameInput || document.activeElement === branchInput)) create();
  }
  document.addEventListener('keydown', onKey);

  renderFolders();
  renderPreview();
  for (const folder of folders) {
    Promise.all([
      folderGitWhenKnown(folder.path, () => folders.includes(folder) && overlay.isConnected),
      window.api.listEnvFiles(folder.path).catch(() => null),
    ]).then(([git, env]) => {
      folder.git = git;
      folder.envFiles = env?.files || [];
      folder.copyEnv = new Set(env?.defaults || []);
      if (git && !git.git && folder.mode === null) folder.mode = 'in-place';
      renderFolders(); renderPreview();
    }).catch(() => {});
  }
  nameInput.focus();
}
