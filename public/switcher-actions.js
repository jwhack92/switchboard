// What the quick switcher (quick-switcher.js) offers besides sessions, once
// something is typed: a new session in a project or folder, and what the app can
// do now, the global settings by their names, and where a thing is now that was elsewhere
// (moved-things.js). Everything runs the function that its button or key runs.
//
// The functions down to rememberPick are pure or take what they need. The rest
// reads the page's globals when it is called:
//   app.js: cachedProjects, cachedProjectTree, sessionMap, openSessions,
//     sessionEventTime, confirmAndStopSession, refreshSidebar, gridViewActive
//   view-history.js: viewOnScreen, showStats, showGrid, clickTab; note-graph-view.js: openNoteGraph
//   page-refresh.js: PageRefresh
//   dialogs.js: openFirstSession, showNewSessionDialog, showAddProjectDialog, launchNewSession (app.js)
//   worktree-groups.js: samePathKey
//   sidebar.js: toggleSessionStar, toggleSessionMute, saveSessionName
//   model-choice.js: ModelChoice; saved-prompts.js: SavedPrompts; run-command.js: RunCommand; set-aside.js: SetAside
//   message-all-view.js: messageRecipients
//   ctx-handoff.js: handoffMenuItems
//   task-list.js: TaskList; start-sets.js: StartSets
//   next-messages.js: NextMessages
//   projects-view.js: launchTargetFor, showPromptDialog, resumeCommand
//   copy-text.js: copyText; help-view.js: Help; ask-page.js: AskPage
//   grid-view.js: WINDOW_SHORTCUTS, toggleGridView; settings-panel.js,
//   undo-list.js: UndoList
//   process-view.js, git-graph-panel.js, session-files.js, jsonl-viewer.js
//   settings-list.js: SettingsList; settings-find.js: SettingsFind

/** More than this many projects for one word is a list nobody reads. */
const SWITCHER_MAX_PROJECTS = 8;
const SWITCHER_MAX_SETTINGS = 5;
const PICKS_KEY = 'quickSwitchPicks';
const PICKS_MAX = 200;

const switcherWords = (query) => String(query || '').toLowerCase().replace(/\\/g, '/').split(/\s+/).filter(Boolean);
const startsAWord = (text, word) => text.split(/[^\p{L}\p{N}]+/u).some((part) => part.startsWith(word));

/** One word has to be of the project itself, or "new" would list them all. */
function matchesProject(project, words) {
  const text = `${project.name}\n${project.where}\n${project.group || ''}`.toLowerCase().replace(/\\/g, '/');
  return words.some((word) => text.includes(word))
    && words.every((word) => text.includes(word) || startsAWord('new session in', word));
}

/**
 * From the start of a word only: a letter in the middle of one says nothing about
 * an action. One has to be of its own, for "session" is in nearly all of them.
 * asked: the words without which it is not offered (undo-list.js), from their third letter on.
 */
function matchesAction(action, words) {
  if (action.asked && !words.some((word) => word.length > 2 && startsAWord(action.asked, word))) return false;
  const text = `${action.name} ${action.also || ''}`.toLowerCase();
  const own = text.replace(/\b((this )?session|all sessions|the|of|to|a)\b/g, '');
  return words.every((word) => startsAWord(text, word)) && words.some((word) => startsAWord(own, word));
}

/** The one picked last comes first, then the newest. The rest keep their order. */
function rankPicked(entries, picks) {
  const picked = (entry) => picks.get(entry.key) || 0;
  return [...entries].sort((a, b) => picked(b) - picked(a) || (b.time || 0) - (a.time || 0));
}

/** key → when it was picked last, in any window. */
function readPicks(storage) {
  try {
    const list = JSON.parse(storage.getItem(PICKS_KEY));
    return new Map(list.filter((pick) => Array.isArray(pick) && typeof pick[1] === 'number'));
  } catch { return new Map(); }
}

function rememberPick(storage, key, now) {
  const picks = readPicks(storage).set(key, now);
  const newest = [...picks].sort((a, b) => b[1] - a[1]).slice(0, PICKS_MAX);
  try { storage.setItem(PICKS_KEY, JSON.stringify(newest)); } catch { /* full: the order is all that is lost */ }
}

// --- New session in a project or folder ---

/** Opens in this window what `launch` starts, and brings the terminals to the front for it. */
function launchInView(launch) {
  return viewHistory.during(async () => {
    showTerminalArea(null);
    await launch();
    if (activeTab === 'projects' && sessionOnScreen()) onSessionShown(activeSessionId);
  });
}

/** The open projects and the folders of the sidebar. A folder that a project starts in is that project. */
function switcherProjects() {
  const newest = (sessions) => (sessions || []).reduce((time, s) => Math.max(time, sessionEventTime(s) || 0), 0);
  const entry = (key, name, target, sessions, runtime) => ({
    type: 'project', key, name, time: newest(sessions), target, runtime, sessions: sessions || [], // the last three for start-box.js
    where: shortProjectPath(target.projectPath),
    group: FolderGroups.nameOf(target.projectPath),
    run: () => launchInView(() => openFirstSession(target, { runtime })),
    configure: () => showNewSessionDialog(target, { launch: (at, options) => launchInView(() => launchNewSession(at, options)) }),
  });
  const list = [];
  const taken = new Set();
  for (const project of cachedProjectTree?.projects || []) {
    if (project.status === 'done') continue;
    const target = launchTargetFor(project);
    taken.add(target.projectPath);
    const sessions = [...(project.sessions || []), ...(project.tracks || []).flatMap((t) => t.sessions || [])];
    list.push(entry('project:' + project.id, project.name, target, sessions, 'claude'));
  }
  for (const folder of cachedProjects || []) {
    if (!folder.projectPath || taken.has(folder.projectPath)) continue;
    list.push(entry('folder:' + folder.projectPath, shortProjectPath(folder.projectPath), folder, folder.sessions, null));
  }
  return list;
}

// --- Add a folder ---

/** The full path in what was typed or pasted, or ''. Windows' "Copy as path" puts it in quotes. */
function typedFolder(query, windows) {
  const text = String(query || '').trim().replace(/^(["'])(.*)\1$/, '$2').trim();
  return (windows ? /^(?:[a-z]:[\\/]|\\\\[^\\])/i : /^\/[^/]/).test(text) ? text : '';
}

/** "Add folder" with that path, unless the list has the folder already. Main looks whether there is one. */
function addTypedFolder(query, projects) {
  const folder = typedFolder(query, window.api.platform === 'win32');
  const plain = (at) => samePathKey(at).replace(/[\\/]+$/, '');
  if (!folder || projects.some(({ target }) => plain(target.projectPath) === plain(folder))) return [];
  return [{ type: 'action', key: 'action:add-project', name: 'Add folder', where: folder, run: () => { closeCoveringViews({ focus: false }); showAddProjectDialog(folder); } }];
}

// --- What the app can do now ---

async function askSessionName(session) {
  // As the text field shows it: without line breaks.
  const now = String(SessionChains.titleOf(session) || '').replace(/[\r\n]/g, '').trim();
  const typed = await showPromptDialog({ title: 'Rename session', label: 'Name', value: now, confirm: 'Rename' });
  if (!typed || typed === now) return;
  await saveSessionName(session, typed);
  refreshSidebar();
}

/** here: the session on screen, or null. Then only what needs none is offered. */
function switcherActions(here) {
  const list = [];
  const add = (when, id, name, run, more) => {
    if (when) list.push({ type: 'action', key: 'action:' + id, name, run, ...more });
  };
  const view = viewOnScreen()?.kind;
  const covered = !!(historyPanel || processView);
  const onPage = (open) => () => { closeCoveringViews({ focus: false }); return open(); };

  const entry = here && openSessions.get(here);
  const session = here && (sessionMap.get(here) || entry?.session);
  if (session) {
    const live = !!entry && !entry.closed;
    // Asked when it runs: the id can change while the list is open (/clear, a plan accepted).
    const idNow = () => entry?.session?.sessionId || here;
    const sessionNow = () => sessionMap.get(idNow()) || session;
    const isClaude = session.type !== 'terminal';
    const handoff = typeof handoffMenuItems === 'function' ? handoffMenuItems(here).find((item) => item.does === 'primary') : null;
    // Not only for the voice: a muted session sends no notifications either (session-alerts.js).
    const muted = !!window.speech?.isMuted(here);
    add(live, 'stop', 'Stop this session', () => confirmAndStopSession(idNow()), { also: 'end kill' });
    add(handoff && !handoff.disabled, 'handoff', handoff?.label, () => handoff.onClick(), { also: 'handoff' });
    add(true, 'rename', 'Rename this session', () => askSessionName(sessionNow()), { also: 'name title' });
    add(true, 'star', session.starred ? 'Unpin this session' : 'Pin this session', () => toggleSessionStar(sessionNow()), { also: 'star unstar' });
    add(!!window.speech, 'mute', muted ? 'Unmute this session' : 'Mute this session', () => toggleSessionMute(sessionNow()), { also: 'mute voice speak notifications' });
    const isAside = isSessionSetAside(here);
    add(isAside, 'take-back', 'Bring this session back', () => window.SetAside.takeBack(idNow()), { also: 'set aside later snooze take back' });
    add(isAside || live, 'aside', isAside ? 'Set this session aside until another time…' : 'Set this session aside…', () => window.SetAside.open(sessionNow()), { also: 'later snooze remind postpone' });
    add(isClaude, 'messages', 'Message history of this session', () => showJsonlViewer(sessionNow()), { also: 'messages view transcript conversation' });
    add(isClaude, 'agents', 'Agents of this session', () => window.AgentsPage.open(idNow()), { also: 'subagents running hang failed', shortcut: AppKeys.label('agents') });
    add(isClaude, 'next', 'Next messages of this session', () => window.NextMessages.open(idNow()), { also: 'queue list after turn send later pause' });
    add(isClaude, 'files', 'Changed files of this session', () => openSessionFiles(idNow()), { also: 'edited read touched' });
    add(!!window.TaskList?.canOpen(), 'tasks', 'Tasks of this session', () => window.TaskList.open(), { also: 'todo list progress' });
    add(isClaude, 'work', 'Work of this session', () => openSessionWork(idNow()), { also: 'commits pushed committed branches tasks standup summary left' });
    add(isClaude, 'copy-id', 'Copy the ID of this session', () => copyText(idNow()), { also: 'clipboard' });
    add(isClaude && /^[\w-]+$/.test(here), 'copy-resume', 'Copy the resume command of this session', () => copyText(resumeCommand(sessionNow())), { also: 'clipboard claude --resume' });
    add(!!session.projectPath, 'git', 'Git history of this session', () => openSessionHistory(idNow()), { also: 'commits log project' });
    for (const { id, name, also, run, blocked } of window.RemoteLink?.actionsFor(idNow()) || []) add(!blocked, id, name, run, { also, where: 'Remote Control' });
    add(live, 'move', 'Move this session to a new window', WINDOW_SHORTCUTS['tear-off'], { also: 'tear off', shortcut: AppKeys.label('tear-off') });
  }
  const typesInto = session && session.type !== 'terminal' && !!entry && !entry.closed;
  if (typesInto) for (const { id, name, also, where, run } of window.ModelChoice?.actionsFor(entry.session.sessionId) || []) add(true, id, name, run, { also, where });
  if (typesInto) add(true, 'prompts', 'Put a saved prompt, a command or an agent into this session', WINDOW_SHORTCUTS.prompts, { also: 'text snippet template slash skills', shortcut: AppKeys.label('prompts') });
  const suggested = typesInto && window.RunCommand?.lastOf(entry);
  if (suggested) add(true, 'command', 'Put the suggested command at the prompt', suggested.put, { also: 'run shell type', where: `! ${suggested.command}` });
  for (const { id, name, also, shortcut, run } of covered ? [] : window.GitPageMenu?.actions() || []) add(true, id, name, run, { also, shortcut });
  for (const { id, name, where, also, asked, run } of window.UndoList?.actions() || []) add(true, id, name, run, { where, also, asked, isOnce: true });
  for (const { id, name, also, shortcut, run } of covered ? [] : window.PageRefresh?.actions() || []) add(true, id, name, run, { also, shortcut });
  add(true, 'waiting', 'Needs you: answer the open questions', WINDOW_SHORTCUTS.answers, { also: 'attention permission', shortcut: AppKeys.label('answers') });
  add(!window.WhileAway.isOpen(), 'away', 'Since you were away: what happened', window.WhileAway.open, { also: 'finished done failed summary seen', shortcut: AppKeys.label('away') });
  add(!window.PlanUse.isOpen(), 'plan-use', 'Plan usage: how long it lasts, and who uses it', window.PlanUse.open, { also: 'limit quota tokens five hours week continue' });
  add(!!window.AfterLimit?.any(), 'after-limit', 'Continue the sessions a limit stopped…', () => window.AfterLimit.choose(), { also: 'usage plan go on resume all' });
  add(messageRecipients().length > 0, 'message-all', 'Message all sessions', WINDOW_SHORTCUTS['message-all'], { also: 'messages broadcast send every', shortcut: AppKeys.label('message-all') });
  add(true, 'start', 'New session with a first message', WINDOW_SHORTCUTS.start, { also: 'start claude field', shortcut: AppKeys.label('start') });
  add(true, 'attempts', 'Several attempts at one task…', onPage(() => window.AttemptsStart.open()), { also: 'try compare best parallel' });
  for (const { id, name } of window.Attempts?.all() || []) add(true, `compare-${id}`, `Compare the attempts at ${name}`, () => window.AttemptsCompare.open(id), { also: 'keep best diff' });
  for (const { id, name, run, where } of window.StartSets?.setsToStart() || []) add(true, id, name, run, { also: 'sets sessions open', where });
  add(true, 'start-sets', 'Start sets: start, edit or delete one', () => window.StartSets.open(), { also: 'morning group several' });
  add(true, 'save-set', 'Save as a start set…', () => window.StartSets.save(), { also: 'morning remember open group' });
  add(true, 'add-project', 'Add folder…', onPage(() => showAddProjectDialog()), { also: 'new project open' });
  add(true, 'new-project', 'New project: folders, tracks and a plan…', onPage(() => showNewProjectDialog()), { also: 'create by hand' });
  add(!!window.ProjectsOverview && (view !== 'projects' || covered), 'projects', 'Projects: what waits, what runs, and where each stands', onPage(() => window.ProjectsOverview.open()), { also: 'overview all folders tab' });
  for (const { path, name, where } of window.FolderPage?.ways() || []) add(true, `page-${path}`, `Project ${name}`, onPage(() => window.FolderPage.open(path)), { where, also: 'page open', asked: name });
  add(true, 'edit-prompts', 'Edit the saved prompts', () => window.SavedPrompts.openEditor(null), { also: 'text snippet template list' });
  if (view === 'grid' && !covered) add(true, 'grid', 'Leave the session grid', toggleGridView, { also: 'overview hide', shortcut: AppKeys.label('grid') });
  // The key only switches the grid itself: behind a page it would not be seen.
  else add([...openSessions.values()].some((e) => !e.closed), 'grid', 'Show the session grid', onPage(() => showGrid(openSessions.has(activeSessionId) ? activeSessionId : null)),
    { also: 'overview', shortcut: view === 'session' && !covered ? AppKeys.label('grid') : '' });
  add(view !== 'settings' || covered || window._settingsOf?.scope === 'project', 'settings', 'Open Global settings', onPage(() => openSettingsViewer('global')), { also: 'global preferences options' });
  add(view !== 'stats' || covered, 'stats', 'Open Stats', onPage(showStats), { also: 'statistics usage tokens activity' });
  add(view !== 'changes' || covered, 'changes', 'Open Changes', onPage(() => window.ChangesPage.open()), { also: 'git uncommitted diff review commit' });
  add(true, 'notes', 'Open Notes', onPage(() => clickTab('memory')), { also: 'plans agent files handoffs knowledge claude.md' });
  add(true, 'note-graph', 'Graph of the notes and their links', onPage(() => { clickTab('memory'); openNoteGraph(); }), { also: 'map network connections' });
  add(!!window.AskPage && (view !== 'ask' || covered), 'ask', 'Ask the knowledge base', () => window.AskPage.open(), { also: 'question answer notes search wiki documentation', shortcut: AppKeys.label('ask') });
  add(!processView, 'processes', 'Processes: what is still open, memory and CPU', onPage(openProcessView), { also: 'show stop close end of day uncommitted' });
  add(!window.CloudSessions.isOpen(), 'cloud', 'Cloud sessions', () => window.CloudSessions.open(), { also: 'claude.ai web remote attach teleport' });
  add(true, 'cloud-new', 'New cloud session…', () => window.CloudSessions.startNew(), { also: 'claude.ai web remote start' });
  add(!window.SchedulesPage.isOpen(), 'schedules', 'Scheduled tasks and their last runs', () => window.SchedulesPage.open(), { also: 'schedules cron missed results' });
  add(!stopState.halted?.halted, 'stop-tasks', 'Stop scheduled tasks', () => engageStop(), { also: 'schedule cron halt all kill' });
  add(!!window.speech && !!window.tts?.isAvailable(), 'voice', window.speech?.isEnabled() ? 'Voice: turn it off' : 'Voice: turn it on', () => switchVoice(), { also: 'read aloud speak speech silence mute' });
  add(!window.TidySessions.isOpen(), 'tidy', 'Tidy up sessions', () => window.TidySessions.open(), { also: 'old archive delete many clean disk size' });
  add(!window.Help.isOpen(), 'help', 'Open Help', () => window.Help.open(), { also: 'what is new', shortcut: AppKeys.label('help') });
  add(true, 'moved', 'Where is it now? What is at another place', onPage(() => window.Help.open('moved')), { also: 'help moved gone missing renamed old find changed' });
  add(true, 'keys', 'Keyboard shortcuts', onPage(() => window.Help.open('keys')), { also: 'keys help hotkeys', shortcut: AppKeys.label('help-keys') });
  add(ClosedWindow.canReopen(), 'reopen-window', 'Open the closed window again', ClosedWindow.reopen, { also: 'restore sessions last' });
  add(true, 'window', 'New window', WINDOW_SHORTCUTS['new-window'], { also: 'open', shortcut: AppKeys.label('new-window') });
  return list;
}

/** The global settings with the typed words in their label. */
function switcherSettings(query) {
  return (window.SettingsList?.settingsByLabel(query) || []).map(({ id, label, place }) => ({
    type: 'setting', key: 'setting:' + id, name: label, where: `Setting · ${place}`,
    run: () => viewHistory.during(() => {
      closeCoveringViews({ focus: false });
      return window.SettingsFind.show(id);
    }),
  }));
}

/** What had the typed name in an older version: the row says where it is now, and Enter goes to its line in Help. */
function switcherMoved(query) {
  return (window.MovedThings?.find(query) || []).map(({ entry, name }) => ({
    type: 'moved', key: 'moved:' + entry.id, name: `${name}, ${entry.place}`, where: `Now: ${entry.now}`,
    run: () => { closeCoveringViews({ focus: false }); window.Help.open('moved', { entry: entry.id }); },
  }));
}

/** Projects, then actions, then settings, then what is elsewhere now, for the typed text. sources: what switcherProjects and switcherActions gave, switcherSettings and switcherMoved. */
function findSwitcherExtras(query, { projects, actions, settings = () => [], moved = () => [] }, picks) {
  const words = switcherWords(query);
  if (!words.length) return { projects: [], actions: [], settings: [], moved: [], left: 0 };
  const found = rankPicked(projects.filter((p) => matchesProject(p, words)), picks);
  const named = rankPicked(settings(query), picks);
  return {
    projects: found.slice(0, SWITCHER_MAX_PROJECTS),
    actions: rankPicked(actions.filter((a) => matchesAction(a, words)), picks),
    settings: named.slice(0, SWITCHER_MAX_SETTINGS),
    moved: moved(query),
    left: Math.max(0, found.length - SWITCHER_MAX_PROJECTS) + Math.max(0, named.length - SWITCHER_MAX_SETTINGS),
  };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { typedFolder, findSwitcherExtras, readPicks, rememberPick, SWITCHER_MAX_SETTINGS };
}
