const { contextBridge, ipcRenderer, webFrame, webUtils } = require('electron');

// The scripts of a page run one by one, and what main sends can come between two of them: what takes it may
// need a script that has not run yet. So everything waits until all have, messages and answers in the order
// they came in: the output of a terminal belongs before the answer that it is open.
//
// So no script of a page may be a module or wait for an answer before it is through: DOMContentLoaded would
// wait for the script, and the answer for DOMContentLoaded.
let held = globalThis.document?.readyState === 'loading' ? [] : null;
if (held) {
  const on = ipcRenderer.on.bind(ipcRenderer);
  const invoke = ipcRenderer.invoke.bind(ipcRenderer);
  ipcRenderer.on = (channel, take) => on(channel, (...message) => {
    if (held) held.push({ run: () => take(...message) });
    else take(...message);
  });
  ipcRenderer.invoke = (...call) => {
    const answer = invoke(...call);
    return held ? answer.finally(() => held && new Promise((run) => { held.push({ run, answer: true }); })) : answer;
  };
  const { port1, port2 } = new MessageChannel();
  const handOver = () => {
    const until = performance.now() + 8;
    while (held.length) {
      const { run, answer } = held.shift();
      try { run(); } catch (err) { globalThis.reportError(err); }
      // What the page does with an answer comes before the next one. And with many, a key comes between.
      if (answer || performance.now() > until) { port1.postMessage(null); return; }
    }
    held = null;
    port1.close();
  };
  port2.onmessage = handOver;
  globalThis.document.addEventListener('DOMContentLoaded', handOver, { once: true });
}

contextBridge.exposeInMainWorld('api', {
  // Invoke (request-response)
  getPlans: () => ipcRenderer.invoke('get-plans'),
  readPlan: (filename) => ipcRenderer.invoke('read-plan', filename),
  // `base` in the saves is the text the edit started from; main refuses when the
  // file holds something else by now (text-file.js).
  savePlan: (filePath, content, base) => ipcRenderer.invoke('save-plan', filePath, content, base),
  getStats: () => ipcRenderer.invoke('get-stats'),
  refreshStats: (options) => ipcRenderer.invoke('refresh-stats', options),
  getUsage: () => ipcRenderer.invoke('get-usage'),
  // Token analytics (Stats > Tokens). Each resolves to its result or to
  // { error }; with an OLD main process (no handler yet) the invoke rejects,
  // so callers catch.
  getTokenStatsSummary: (q) => ipcRenderer.invoke('token-stats-summary', q),
  getTokenStatsModels: (q) => ipcRenderer.invoke('token-stats-models', q),
  getTokenStatsDaily: (q) => ipcRenderer.invoke('token-stats-daily', q),
  getTokenStatsSessions: (q) => ipcRenderer.invoke('token-stats-sessions', q),
  getTokenStatsContext: (q) => ipcRenderer.invoke('token-stats-context', q),
  rescanTokenStats: () => ipcRenderer.invoke('token-stats-rescan'),
  disableTokenStats: () => ipcRenderer.invoke('token-stats-disable'),
  enableTokenStats: () => ipcRenderer.invoke('token-stats-enable'),
  onTokenStatsChanged: (cb) => ipcRenderer.on('token-stats-changed', (_e, info) => cb(info)),
  // The context-handoff hook's sidecar + state for one session, read by main.
  readCtxState: (sessionId) => ipcRenderer.invoke('read-ctx-state', sessionId),
  readHandoffOff: (sessionId) => ipcRenderer.invoke('read-handoff-off', sessionId),
  readCtxLimits: (projectPath) => ipcRenderer.invoke('read-ctx-limits', projectPath),
  writeCtxLimits: (projectPath, limit, rearm) => ipcRenderer.invoke('write-ctx-limits', projectPath, limit, rearm),
  setHandoffOff: (sessionId, off) => ipcRenderer.invoke('set-handoff-off', sessionId, off),
  getMemories: () => ipcRenderer.invoke('get-memories'),
  readMemory: (filePath) => ipcRenderer.invoke('read-memory', filePath),
  saveMemory: (filePath, content, base) => ipcRenderer.invoke('save-memory', filePath, content, base),
  // Knowledge folders and handoffs, read only (knowledge-ipc.js). `fresh`: look at the disk again as well;
  // onNotesChanged tells what comes of it. A folder is only ever chosen in main's own picker.
  getNotes: (fresh) => ipcRenderer.invoke('get-notes', fresh),
  readNote: (filePath) => ipcRenderer.invoke('read-note', filePath),
  searchNotes: (query, titlesOnly) => ipcRenderer.invoke('search-notes', query, titlesOnly),
  getNoteLinks: (filePath, keys) => ipcRenderer.invoke('note-links', filePath, keys),
  getNotesGraph: () => ipcRenderer.invoke('notes-graph'),
  getKnowledgeFolders: () => ipcRenderer.invoke('get-knowledge-folders'),
  addKnowledgeFolder: () => ipcRenderer.invoke('add-knowledge-folder'),
  removeKnowledgeFolder: (dir) => ipcRenderer.invoke('remove-knowledge-folder', dir),
  putBackKnowledgeFolder: (dir) => ipcRenderer.invoke('put-back-knowledge-folder', dir),
  onNotesChanged: (callback) => ipcRenderer.on('notes-changed', (_event, what) => callback(what)),
  // A question to a knowledge folder (ask-notes-ipc.js). verb: 'state', 'set', 'find', 'ask', 'stop', 'end' or 'full'.
  // Answers { ok: true, ... } or { ok: false, error }; what comes of an 'ask' is told to this window alone.
  askNotes: (verb, data) => ipcRenderer.invoke('ask-notes', verb, data),
  onAskNotes: (callback) => ipcRenderer.on('ask-notes-said', (_event, what) => callback(what)),
  // JSON text, see main.js
  getProjectLists: () => ipcRenderer.invoke('get-project-lists'),
  // Which CLIs this build can drive, as [{ id, label, enabled }]. One row
  // (Claude) in this fork; the schedule dialog still asks, so that a build
  // that registers more needs no renderer change.
  getHarnesses: () => ipcRenderer.invoke('get-harnesses'),
  getActiveSessions: () => ipcRenderer.invoke('get-active-sessions'),
  getActiveTerminals: () => ipcRenderer.invoke('get-active-terminals'),
  stopSession: (id, options) => ipcRenderer.invoke('stop-session', id, options),
  getStopStates: () => ipcRenderer.invoke('get-stop-states'),
  getSessionSignals: () => ipcRenderer.invoke('get-session-signals'),
  reportPromptScreen: (id, state) => ipcRenderer.invoke('report-prompt-screen', id, state),
  reportUnsentText: (id, unsent, isLeft) => ipcRenderer.invoke('report-unsent-text', id, unsent, isLeft),
  // part: 'hints', 'top' or 'choices' (question-screen.js)
  reportUnknownQuestion: (id, part) => ipcRenderer.send('unknown-question', id, part),
  // The model and the effort of a session (session-model.js). choice: { what: 'model' | 'effort' | 'ide', value }
  sessionModelUse: (id) => ipcRenderer.invoke('session-model-use', id),
  onSessionModelChanged: (callback) => { ipcRenderer.on('session-model-changed', (_event, id) => callback(id)); },
  sessionModelNames: () => ipcRenderer.invoke('session-model-names'),
  sessionModelChoose: (choice, ids) => ipcRenderer.invoke('session-model-choose', choice, ids),
  // Remote Control of a session (remote-link.js). remote: { address, cols } or null
  reportRemoteLink: (id, remote) => ipcRenderer.invoke('report-remote-link', id, remote),
  openRemoteLink: (id) => ipcRenderer.invoke('open-remote-link', id),
  // Sessions set aside until later (session-aside.js)
  setSessionAside: (id, wish) => ipcRenderer.invoke('set-session-aside', id, wish),
  takeSessionBack: (id) => ipcRenderer.invoke('take-session-back', id),
  returnedSessions: () => ipcRenderer.invoke('returned-sessions'),
  onSessionReturned: (callback) => {
    ipcRenderer.on('session-returned', (_event, id) => callback(id));
  },
  // Next messages for one session (next-messages.js). Answers { error } when it says no.
  nextMessages: (action, ...args) => ipcRenderer.invoke('next-messages', action, ...args),
  nextMessageDone: (no, result) => ipcRenderer.send('next-message-done', no, result),
  nextMessageLook: (id) => ipcRenderer.send('next-message-look', id),
  onNextMessagesChanged: (callback) => {
    ipcRenderer.on('next-messages-changed', (_event, change) => callback(change));
  },
  onNextMessageSend: (callback) => {
    ipcRenderer.on('next-message-send', (_event, job) => callback(job));
  },
  dismissSessionExit: (id) => ipcRenderer.invoke('dismiss-session-exit', id),
  // "Message all sessions": message-all.js decides and types; the window that shows a session reads its screen.
  messageAllCreate: (text, sessionIds) => ipcRenderer.invoke('message-all-create', text, sessionIds),
  messageAllGoOn: (text, sessionIds) => ipcRenderer.invoke('message-all-go-on', text, sessionIds),
  messageAllCancel: (messageId, copyId) => ipcRenderer.invoke('message-all-cancel', messageId, copyId),
  messageAllList: () => ipcRenderer.invoke('message-all-list'),
  // mark: the last piece of output on the screen that was read (terminal-data)
  messageAllOffer: (sessionId, screen, mark) => ipcRenderer.invoke('message-all-offer', sessionId, screen, mark),
  messageAllEnter: (copyId, mark) => ipcRenderer.invoke('message-all-enter', copyId, mark),
  messageAllDone: (copyId, outcome, said) => ipcRenderer.invoke('message-all-done', copyId, outcome, said),
  messageAllWait: (ms) => ipcRenderer.invoke('message-all-wait', ms),
  // look: read the sessions of this window now
  onMessageAllChanged: (callback) => {
    ipcRenderer.on('message-all-changed', (_event, list, look) => callback(list, look));
  },
  getBookmarks: () => ipcRenderer.invoke('get-bookmarks'),
  putBookmark: (mark, options) => ipcRenderer.invoke('put-bookmark', mark, options),
  deleteBookmark: (messageId) => ipcRenderer.invoke('delete-bookmark', messageId),
  onBookmarksChanged: (cb) => ipcRenderer.on('bookmarks-changed', () => cb()),
  sessionKeepInfo: (id) => ipcRenderer.invoke('session-keep-info', id),
  sessionKeepOverview: () => ipcRenderer.invoke('session-keep-overview'),
  takeKeptCopiesNote: () => ipcRenderer.invoke('take-kept-copies-note'),
  onKeptCopiesNote: (cb) => ipcRenderer.on('kept-copies-note', () => cb()),
  setKeepCopy: (id, on) => ipcRenderer.invoke('set-keep-copy', id, on),
  putSessionBack: (id) => ipcRenderer.invoke('put-session-back', id),
  deleteSessionCopy: (id) => ipcRenderer.invoke('delete-session-copy', id),
  setSessionLabels: (id, labels, before) => ipcRenderer.invoke('set-session-labels', id, labels, before),
  toggleStar: (id) => ipcRenderer.invoke('toggle-star', id),
  setSessionColor: (id, color) => ipcRenderer.invoke('set-session-color', id, color),
  renameSession: (id, name, was) => ipcRenderer.invoke('rename-session', id, name, was),
  archiveSession: (id, archived, ownRows) => ipcRenderer.invoke('archive-session', id, archived, ownRows),
  tellWorkNames: (names) => ipcRenderer.send('work-names', names),
  setOneRow: (on) => ipcRenderer.invoke('set-one-row', on),
  sessionTokens: (ids) => ipcRenderer.invoke('session-tokens', ids),
  // What was chosen for a session when it was started, over the settings (start-options.js).
  keepStartOptions: (id, chosen) => ipcRenderer.invoke('keep-start-options', id, chosen),
  getStartOptions: (id) => ipcRenderer.invoke('get-start-options', id),
  // An archived one: { bytes, usedMs }, then with that usedMs to the recycle bin: { ok, left }. Or { error }.
  lookAtSessionToDelete: (id) => ipcRenderer.invoke('session-delete-look', id),
  deleteSession: (id, usedMs) => ipcRenderer.invoke('session-delete', id, usedMs),
  // Cloud sessions of Claude Code (cloud-sessions.js)
  cloudSessions: () => ipcRenderer.invoke('cloud-sessions'),
  addCloudSession: (link, name, folder) => ipcRenderer.invoke('cloud-session-add', link, name, folder),
  removeCloudSession: (id) => ipcRenderer.invoke('cloud-session-remove', id),
  putBackCloudSession: (id) => ipcRenderer.invoke('cloud-session-put-back', id),
  openCloudSession: (id) => ipcRenderer.invoke('cloud-session-open', id),
  onCloudSessionsChanged: (callback) => ipcRenderer.on('cloud-sessions-changed', () => callback()),
  // "Tidy up sessions" (tidy-sessions.js), while its page is open.
  openTidySessions: () => ipcRenderer.invoke('tidy-sessions-open'),
  measureSessions: (ids) => ipcRenderer.invoke('tidy-sessions-measure', ids),
  goneFolders: (folders) => ipcRenderer.invoke('tidy-sessions-folders', folders),
  sessionsNow: (ids) => ipcRenderer.invoke('tidy-sessions-now', ids),
  archiveSessions: (ids, archived) => ipcRenderer.invoke('tidy-sessions-archive', ids, archived),
  closeTidySessions: () => ipcRenderer.invoke('tidy-sessions-close'),
  // Never rejects: every caller shows a refusal, and none of them an error that was thrown.
  openTerminal: (id, projectPath, isNew, sessionOptions, size) => ipcRenderer.invoke('open-terminal', id, projectPath, isNew, sessionOptions, size)
    .catch((err) => ({ ok: false, error: err.message })),
  // { ids, shown, words, ... }: every match, and how many of them to show (conversation-search.js).
  // only: the ids of the sessions that may be found, or null for all. page: 'switcher', or nothing for the search box.
  // A newer search of the same box, or of the same project, ends the older one: its answer is empty.
  search: (type, query, titleOnly, only, page) => ipcRenderer.invoke('search', type, query, titleOnly, only, page),
  // Project-scoped search: which of THESE session ids match. Returns an
  // array of ids (empty on a malformed request), never an { error } object.
  searchSessionIds: (query, sessionIds, projectId) => ipcRenderer.invoke('search-session-ids', query, sessionIds, projectId),
  // Nobody waits any more for the search of the box, of the switcher ('switcher') or of that project's page.
  leaveSearch: (page) => ipcRenderer.send('search-leave', page),
  // { ready, behind, failed, done, files }: how far the conversations are read for the search.
  onSearchState: (cb) => ipcRenderer.on('search-state', (_e, state) => cb(state)),
  // One page, { entries, start }: the last one, or the one in front of it with `before` = its start.
  // size: that of the page behind it. The file has become shorter since: it is another conversation, which is said.
  readSessionJsonl: (sessionId, before, size) => ipcRenderer.invoke('read-session-jsonl', sessionId, before, size),
  // place: { uuid }, { call } or { first: true }, far from the end; readSessionOn goes on from the `end` of the answer.
  readSessionPlace: (sessionId, place) => ipcRenderer.invoke('read-session-place', sessionId, place),
  readSessionOn: (sessionId, from, upTo) => ipcRenderer.invoke('read-session-on', sessionId, from, upTo),
  // The agents of a session; `key` is one of the list's. Pages as above.
  listSessionAgents: (sessionId) => ipcRenderer.invoke('list-session-agents', sessionId),
  readSessionAgent: (sessionId, key, before) => ipcRenderer.invoke('read-session-agent', sessionId, key, before),
  // options: { agentKey, title, tools, only: uuids or null }. Main asks where to. { messages, name }, { canceled } or { error }.
  exportHistory: (sessionId, options) => ipcRenderer.invoke('export-history', sessionId, options),
  // { text, truncated } for the project page's turn preview, or { error }.

  // Settings
  getSetting: (key) => ipcRenderer.invoke('get-setting', key),
  setSetting: (key, value) => ipcRenderer.invoke('set-setting', key, value),
  syncProjectOrder: (folders) => ipcRenderer.invoke('sync-project-order', folders),
  getProjectStars: () => ipcRenderer.invoke('get-project-stars'),
  setProjectStar: (folder, on) => ipcRenderer.invoke('set-project-star', folder, on),
  getFolderColors: () => ipcRenderer.invoke('get-folder-colors'),
  setFolderColor: (folder, color) => ipcRenderer.invoke('set-folder-color', folder, color),
  onFolderColors: (callback) => {
    ipcRenderer.on('folder-colors', (_event, folders) => callback(folders));
  },
  onProjectStars: (callback) => {
    ipcRenderer.on('project-stars', (_event, folders) => callback(folders));
  },
  // Groups of folders (folder-groups.js, which lists the actions). A change answers { groups, order }.
  getFolderGroups: () => ipcRenderer.invoke('get-folder-groups'),
  changeFolderGroups: (action) => ipcRenderer.invoke('change-folder-groups', action),
  onFolderGroups: (callback) => { ipcRenderer.on('folder-groups', (_event, groups) => callback(groups)); },
  getScratchPath: () => ipcRenderer.invoke('get-scratch-path'),
  // { ok: true, path } or { ok: false, error }
  ensureScratchFolder: () => ipcRenderer.invoke('ensure-scratch-folder'),
  onProjectOrder: (callback) => {
    ipcRenderer.on('project-order', (_event, order) => callback(order));
  },
  // Atomic merge — use this, not setSetting, for any partial update, or a
  // concurrent save from another window silently reverts your keys.
  // `unset`: keys to remove in the same write.
  mergeSetting: (key, patch, unset, was) => ipcRenderer.invoke('merge-setting', key, patch, unset, was),
  // The same paste as with the keyboard: it goes to what has the focus, with files and pictures (session-paste.js).
  pasteHere: () => ipcRenderer.send('paste-here'),
  // The computer is kept awake because a session works (keep-awake.js).
  getKeepAwake: () => ipcRenderer.invoke('get-keep-awake'),
  // The keys that work everywhere, by the name of the setting: { key, held }, and whether one is free (from-anywhere.js).
  everywhereKey: (name) => ipcRenderer.invoke('everywhere-key', name),
  everywhereKeyFree: (key, name) => ipcRenderer.invoke('everywhere-key-free', key, name),
  // That key or the icon in the notification area brought this window to the front: what to do now.
  onFromAnywhere: (cb) => ipcRenderer.on('from-anywhere', (_e, what) => cb(what)),
  onKeepAwake: (cb) => ipcRenderer.on('keep-awake', (_e, on) => cb(on)),
  // The keys the user changed (app-keys.js). key: '' for none, null for the default
  toggleFullScreen: () => ipcRenderer.invoke('toggle-full-screen'),
  onWindowPart: (cb) => ipcRenderer.on('window-part', (_e, step) => cb(step)), // F6 in a preview (frame-keys.js)
  getAppKeys: () => ipcRenderer.invoke('app-keys-get'),
  setAppKey: (id, key) => ipcRenderer.invoke('app-keys-set', id, key),
  onAppKeysChanged: (cb) => ipcRenderer.on('app-keys-changed', (_e, changes) => cb(changes)),
  onFolderSettingsChanged: (cb) => ipcRenderer.on('folder-settings-changed', (_e, key, patch, unset) => cb(key, patch, unset)),
  onSettingsChanged: (cb) => ipcRenderer.on('settings-changed', (_e, patch) => cb(patch)),
  onTerminalFontChanged: (cb) => ipcRenderer.on('terminal-font-changed', (_e, settings) => cb(settings)),
  // Global stop
  getDriverStatus: () => ipcRenderer.invoke('driver-status'),
  haltDriver: (reason) => ipcRenderer.invoke('driver-halt', reason),
  clearDriverHalt: () => ipcRenderer.invoke('driver-clear-halt'),
  onDriverHalted: (cb) => ipcRenderer.on('driver-halted', (_e, payload) => cb(payload)),
  // Spoken output
  speechNewText: (sessionId, sinceBytes) => ipcRenderer.invoke('speech-new-text', sessionId, sinceBytes),
  speechSummarize: (text, maxWords) => ipcRenderer.invoke('speech-summarize', text, maxWords),
  speechWarmUp: () => ipcRenderer.invoke('speech-warmup'),
  speechShutdown: () => ipcRenderer.invoke('speech-shutdown'),
  // Outside the app: a session needs an answer or has finished (session-outside.js)
  sessionAlert: (alert) => ipcRenderer.send('session-alert', alert),
  sessionAlertSeen: (sessionId) => ipcRenderer.send('session-alert-seen', sessionId),
  // How the pull requests of the sessions stand (pull-checks.js): which sessions this window shows, one that was
  // opened from here, whether gh is there; onPullChecksNews: checks failed, or it was merged.
  pullChecks: () => ipcRenderer.invoke('pull-checks'),
  pullChecksGh: () => ipcRenderer.invoke('pull-checks-gh'),
  pullChecksWatch: (sessionIds) => ipcRenderer.send('pull-checks-watch', sessionIds),
  pullChecksOpened: (url) => ipcRenderer.send('pull-checks-opened', url),
  onPullChecks: (callback) => ipcRenderer.on('pull-checks', (_event, news) => callback(news)),
  onPullChecksNews: (callback) => ipcRenderer.on('pull-checks-news', (_event, sessionId, kind, text) => callback(sessionId, kind, text)),
  onUnshownSessionAsks: (callback) => {
    ipcRenderer.on('unshown-session-asks', (_event, sessionId, text) => callback(sessionId, text));
  },
  notifyAllowed: () => ipcRenderer.invoke('notify-allowed'),
  notifyExample: () => ipcRenderer.invoke('notify-example'),
  getSettingDefaults: () => ipcRenderer.invoke('get-setting-defaults'),
  // A folder that was moved: folder-moved.js. The first only counts what there is to move.
  countFolderMoved: (from, to) => ipcRenderer.invoke('count-folder-moved', from, to),
  folderMoved: (from, to) => ipcRenderer.invoke('folder-moved', from, to),
  folderExists: (folder) => ipcRenderer.invoke('folder-exists', folder),
  getEffectiveSettings: (projectPath) => ipcRenderer.invoke('get-effective-settings', projectPath),
  createScheduleSession: (projectPath) => ipcRenderer.invoke('create-schedule-session', projectPath),
  runScheduleNow: (filePath) => ipcRenderer.invoke('run-schedule-now', filePath),
  getShellProfiles: () => ipcRenderer.invoke('get-shell-profiles'),

  browseFolder: () => ipcRenderer.invoke('browse-folder'),
  addProject: (projectPath) => ipcRenderer.invoke('add-project', projectPath),
  removeProject: (projectPath) => ipcRenderer.invoke('remove-project', projectPath),
  unhideProject: (projectPath) => ipcRenderer.invoke('unhide-project', projectPath),

  // ── Projects (a piece of work with a folder on disk; see projects.js) ─
  // Every one of these goes through main's `guarded` wrapper, so a failure
  // arrives as a resolved { error: message } rather than a rejected promise.
  createProject: (spec) => ipcRenderer.invoke('create-project', spec),
  updateProject: (id, patch) => ipcRenderer.invoke('update-project', id, patch),
  deleteProject: (id) => ipcRenderer.invoke('delete-project', id),
  attachProjectFolder: (id, spec) => ipcRenderer.invoke('attach-project-folder', id, spec),
  detachProjectFolder: (id, folderPath, opts) => ipcRenderer.invoke('detach-project-folder', id, folderPath, opts),
  setSessionAssignment: (sessionId, projectId, trackId) => ipcRenderer.invoke('set-session-assignment', sessionId, projectId, trackId),
  createTrack: (projectId, spec) => ipcRenderer.invoke('create-track', projectId, spec),
  updateTrack: (id, patch) => ipcRenderer.invoke('update-track', id, patch),
  undoProjectRemoval: (undo) => ipcRenderer.invoke('undo-project-removal', undo),
  deleteTrack: (id, options) => ipcRenderer.invoke('delete-track', id, options),
  getProjectsRoot: () => ipcRenderer.invoke('get-projects-root'),
  getProjectGitStatus: (id, opts) => ipcRenderer.invoke('get-project-git-status', id, opts),
  // { repositories: [{ path, base, branches: [{ name, hash, ms, subject, ahead }], more }] }, or { error }.
  getProjectBranches: (id) => ipcRenderer.invoke('project-branches', id),
  // Who made these commits [{ hash, ms }], where a transcript tells: { ok, by: [[hash, sessionId]] }.
  getCommittedBy: (id, folderPath, commits) => ipcRenderer.invoke('committed-by', id, folderPath, commits),
  getProjectGitInfo: (id) => ipcRenderer.invoke('get-project-git-info', id),
  getProjectGitDiff: (id, folderPath, filePath) => ipcRenderer.invoke('get-project-git-diff', id, folderPath, filePath),
  getProjectGitPictures: (id, folderPath, filePath, oldPath) => ipcRenderer.invoke('get-project-git-pictures', id, folderPath, filePath, oldPath),
  setProjectGitReviewed: (id, folderPath, filePath, mark) => ipcRenderer.invoke('set-project-git-reviewed', id, folderPath, filePath, mark),
  projectGitIgnore: (id, folderPath, filePath) => ipcRenderer.invoke('project-git-ignore', id, folderPath, filePath),
  projectGitStage: (id, folderPath, files, on) => ipcRenderer.invoke('project-git-stage', id, folderPath, files, on),
  projectGitCommit: (id, folderPath, request) => ipcRenderer.invoke('project-git-commit', id, folderPath, request),
  projectGitCommitStop: (id, folderPath) => ipcRenderer.invoke('project-git-commit-stop', id, folderPath),
  projectGitLastCommit: (id, folderPath) => ipcRenderer.invoke('project-git-last-commit', id, folderPath),
  projectGitDiscard: (id, folderPath, files) => ipcRenderer.invoke('project-git-discard', id, folderPath, files),
  getFolderGitStatus: (folderPath) => ipcRenderer.invoke('get-folder-git-status', folderPath),
  // Git history (read only; see git-graph-ipc.js). `source` is { sessionId } or { projectId, folderPath }.
  gitGraphLog: (source, opts) => ipcRenderer.invoke('git-graph-log', source, opts),
  gitGraphCommit: (source, hash, known) => ipcRenderer.invoke('git-graph-commit', source, hash, known),
  gitGraphCompare: (source, from, to) => ipcRenderer.invoke('git-graph-compare', source, from, to),
  gitGraphFileDiff: (source, spec) => ipcRenderer.invoke('git-graph-file-diff', source, spec),
  gitGraphFilePictures: (source, spec) => ipcRenderer.invoke('git-graph-file-pictures', source, spec),
  gitGraphWatch: (viewId, source) => ipcRenderer.invoke('git-graph-watch', viewId, source),
  gitGraphUnwatch: (viewId) => ipcRenderer.invoke('git-graph-unwatch', viewId),
  onGitGraphChanged: (callback) => ipcRenderer.on('git-graph-changed', (_event, viewId, stamp) => callback(viewId, stamp)),
  // One task for several sessions (session-attempts.js has the actions): { ok, … } or { ok: false, error }.
  sessionAttempts: (action, ...args) => ipcRenderer.invoke('session-attempts', action, ...args),
  onSessionAttempts: (callback) => { ipcRenderer.on('session-attempts', (_event, tasks) => callback(tasks)); },
  // "Make a pull request…" and the log of a failed check: pull-make-ipc.js has the actions, and says what a place is.
  pullMake: (action, place, request) => ipcRenderer.invoke('pull-make', action, place, request),
  pullLog: (url) => ipcRenderer.invoke('pull-log', url),
  // "Merge into…": git-land-ipc.js has the actions, and says what a place is.
  gitLand: (action, place, ...args) => ipcRenderer.invoke('git-land', action, place, ...args),
  // The worktrees of an attached folder's repository: git-worktrees-ipc.js has the actions.
  gitWorktrees: (action, projectId, folderPath, ...args) => ipcRenderer.invoke('git-worktrees', action, projectId, folderPath, ...args),
  // { ok, files, defaults } — the .env files a folder has, and the ones the
  // new-worktree dialog should tick by default.
  listEnvFiles: (folderPath) => ipcRenderer.invoke('list-env-files', folderPath),
  saveProjectBrief: (id, content, from) => ipcRenderer.invoke('save-project-brief', id, content, from),
  createProjectFile: (id, name, content) => ipcRenderer.invoke('create-project-file', id, name, content),
  addProjectFiles: (id, sourcePaths) => ipcRenderer.invoke('add-project-files', id, sourcePaths),
  listRecentProjectFiles: (id) => ipcRenderer.invoke('list-recent-project-files', id),
  getProjectPlan: (id) => ipcRenderer.invoke('get-project-plan', id),
  readProjectSideFile: (id, name) => ipcRenderer.invoke('read-project-side-file', id, name),
  setPlanItem: (id, kind, line, done, key) => ipcRenderer.invoke('set-plan-item', id, kind, line, done, key),
  appendPlanItem: (id, kind, text) => ipcRenderer.invoke('append-plan-item', id, kind, text),
  editPlanItem: (id, kind, line, text, key) => ipcRenderer.invoke('edit-plan-item', id, kind, line, text, key),
  // A plan tracker or todos file changed on disk (main watches every project
  // root). Payload is the projectId.
  onProjectPlanChanged: (callback) => {
    ipcRenderer.on('project-plan-changed', (_event, projectId) => callback(projectId));
  },

  // Sets of sessions that start together (start-sets-run.js has the actions). Each resolves to its result or to { error }.
  startSets: (action, ...args) => ipcRenderer.invoke('start-sets', action, ...args),
  onStartSetsChanged: (cb) => ipcRenderer.on('start-sets-changed', () => cb()),
  onStartSetProgress: (cb) => ipcRenderer.on('start-set-progress', (_event, state) => cb(state)),
  onStartSetAsk: (cb) => ipcRenderer.on('start-set-ask', (_event, askId, what, data) => cb(askId, what, data)),
  // Saved prompts (saved-prompts.js). Each resolves to its result or to { error }.
  savedPrompts: (action, ...args) => ipcRenderer.invoke('saved-prompts', action, ...args),
  // Settings in a file for another computer (settings-carry.js). Each resolves to its result or to { error }.
  settingsCarry: (action, ...args) => ipcRenderer.invoke('settings-carry', action, ...args),
  // The commands, skills and agents of a session: { commands } or { error } (session-commands.js)
  getSessionCommands: (sessionId) => ipcRenderer.invoke('session-commands', sessionId),
  getFolderCommands: (folder) => ipcRenderer.invoke('folder-commands', folder),
  onSavedPromptsChanged: (cb) => ipcRenderer.on('saved-prompts-changed', () => cb()),

  // ── Scheduled tasks (DB-backed; see projects.js) ─────────────────────
  // These replace the file-based trio above for everything except the legacy
  // schedule-*.md files, which main imports into this table once per launch.
  listSchedules: () => ipcRenderer.invoke('list-schedules'),
  createSchedule: (spec) => ipcRenderer.invoke('create-schedule', spec),
  updateSchedule: (id, patch) => ipcRenderer.invoke('update-schedule', id, patch),
  deleteSchedule: (id) => ipcRenderer.invoke('delete-schedule', id),
  // The user starts one now, or makes up for a missed run: { schedule, target, runtime, runId } or { error }.
  startScheduleRun: (id, makesUp) => ipcRenderer.invoke('start-schedule-run', id, makesUp),
  // { schedule id: its last runs, newest first } (schedule-runs-db.js has their fields)
  listScheduleRuns: () => ipcRenderer.invoke('list-schedule-runs'),
  onScheduleRunsChanged: (callback) => ipcRenderer.on('schedule-runs-changed', () => callback()),
  // Takes a DIALOG SPEC (what the user has picked so far), not a saved row.
  getScheduleContext: (spec) => ipcRenderer.invoke('get-schedule-context', spec),
  // A schedule is due NOW. Main has already decided that — it owns the clock,
  // because a renderer timer is throttled while its window is hidden — and it
  // sends this to exactly ONE window, so the handler must not re-check the
  // time or coordinate with other windows.
  //
  // `launch` is { schedule, target, runtime, runId }: open a
  // terminal at target.projectPath with schedule.prompt as initialPrompt and
  // schedule.id as scheduleId and runId as scheduleRunId on the launch options, and WITHOUT stealing
  // focus. Recording the run is main's job (open-terminal does it), so the
  // handler must not try to.
  onScheduleDue: (callback) => {
    ipcRenderer.on('schedule-due', (_event, launch) => callback(launch));
  },
  // isTold: the user has been told already.
  reportScheduleNotStarted: (name, error, runId, isTold) => ipcRenderer.send('schedule-not-started', name, error, runId, isTold),
  // https address of the folder's repository on GitHub, GitLab or Bitbucket, or null.
  getRepoWebUrl: (folder) => ipcRenderer.invoke('get-repo-web-url', folder),
  // The log: { on, file, bytes, most }; more detail until the app closes (log-detail.js)
  getLogState: () => ipcRenderer.invoke('log-state'),
  setLogDetail: (on) => ipcRenderer.invoke('log-detail-set', on),
  showLog: () => ipcRenderer.invoke('log-show'),
  getDataFolder: () => ipcRenderer.invoke('data-folder'),
  onLogDetail: (cb) => ipcRenderer.on('log-detail', (_e, on) => cb(on)),
  logShown: (kind, place) => ipcRenderer.send('shown', kind, place),
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
  findClaude: () => ipcRenderer.invoke('find-claude'),
  // Reveal a FOLDER in the OS file manager. Main refuses anything that is
  // not an existing directory, so this can never launch a file.
  openPath: (target) => ipcRenderer.invoke('open-path', target),
  writeClipboard: (text) => ipcRenderer.invoke('clipboard-write-text', text),

  // Terminal display diagnostics — see public/terminal-diagnostics.js. `report`
  // is the renderer's account of the xterm buffer; main pairs it with a PNG of
  // the window so the cells and the pixels can be compared.
  diagCapture: (report) => ipcRenderer.invoke('diag-capture', report),
  diagOpenFolder: () => ipcRenderer.invoke('diag-open-folder'),
  diagDir: () => ipcRenderer.invoke('diag-dir'),

  // Send (fire-and-forget)
  sendInput: (id, data) => ipcRenderer.send('terminal-input', id, data),
  inputArrived: () => ipcRenderer.invoke('input-arrived'),
  stopTurn: (id, sinceMs) => ipcRenderer.invoke('stop-turn', id, sinceMs),
  // Before a window types by itself, and after it (typing-turns-page.js): one part of the app at a time.
  takeTypingTurn: (id) => ipcRenderer.invoke('typing-turn-take', id),
  giveTypingTurn: (token, typed) => ipcRenderer.send('typing-turn-give', token, typed),
  // Terminals get another size in a moment: main holds no output back meanwhile (session-output.js).
  sizesSoon: () => ipcRenderer.send('sizes-soon'),
  resizeTerminal: (id, cols, rows) => ipcRenderer.send('terminal-resize', id, cols, rows),
  closeTerminal: (id) => ipcRenderer.send('close-terminal', id),

  // Listeners (main → renderer)
  /** What a running session has printed so far comes next. `sizeKey`: the number in the sizes main has put into it (output-tail.js). */
  onHistoryBegins: (callback) => {
    ipcRenderer.on('history-begins', (_event, sessionId, sizeKey) => callback(sessionId, sizeKey));
  },
  /** All a running session has printed so far has been sent. The answer to openTerminal can come before it. */
  onHistorySent: (callback) => {
    // `round`: only with the terminal of another page in it, for historyIn().
    ipcRenderer.on('history-sent', (_event, sessionId, round) => callback(sessionId, round));
  },
  /** The lines of the terminal it was in before (terminal-carry.js), and the text that comes right after them. */
  onHistoryRows: (callback) => {
    ipcRenderer.on('history-rows', (_event, sessionId, rows) => callback(sessionId, rows));
  },
  /** The console of a session has got a size that its terminal here does not get. */
  onConsoleSize: (callback) => {
    ipcRenderer.on('console-size', (_event, sessionId, cols, rows) => callback(sessionId, cols, rows));
  },
  historyIn: (sessionId, round) => ipcRenderer.send('history-in', sessionId, round),
  onTerminalData: (callback) => {
    // `mark`: the number of the last piece of output in it (session-handover.js).
    ipcRenderer.on('terminal-data', (_event, sessionId, data, mark) => callback(sessionId, data, mark));
  },
  onProcessExited: (callback) => {
    // `startError`: only when the program could not start: Windows refused it, or Git Bash had no console left.
    // `endReason`: what the exit code does not say of one that had started.
    ipcRenderer.on('process-exited', (_event, sessionId, exitCode, signal, userStopped, startError, endReason) =>
      callback(sessionId, exitCode, signal, userStopped, startError, endReason));
  },
  onTerminalNotification: (callback) => {
    ipcRenderer.on('terminal-notification', (_event, sessionId, message, notice) => callback(sessionId, message, notice));
  },
  // "Needs you" (session-answer.js). readQuestion: main asks the window that shows a session what is on its screen.
  getWaitingQuestions: () => ipcRenderer.invoke('waiting-questions'),
  answerQuestion: (answer) => ipcRenderer.invoke('answer-question', answer),
  onQuestionsChanged: (callback) => { ipcRenderer.on('questions-changed', () => callback()); },
  onReadQuestion: (read) => {
    ipcRenderer.on('read-question', async (_event, request, sessionId) => {
      ipcRenderer.send('question-read', request, await Promise.resolve(read(sessionId)).catch(() => null));
    });
  },
  // "Since you were away" (while-away.js). seen: these were on screen at that time, with the user there; mark: all
  // of these are seen, in every window; back: the user is in this window again, and gets what no window has told of
  // yet; read: { text, more, files } of one session, answer: { text, isCut }, all of what the text is from.
  awaySeen: (ids, at) => ipcRenderer.send('away-seen', ids, at),
  awayMark: (ids, at) => ipcRenderer.send('away-mark', ids, at),
  awayBack: () => ipcRenderer.invoke('away-back'),
  awayList: () => ipcRenderer.invoke('away-list'),
  awayRead: (sessionId, since) => ipcRenderer.invoke('away-read', sessionId, since),
  awayAnswer: (sessionId, since) => ipcRenderer.invoke('away-answer', sessionId, since),
  onAwayMarked: (callback) => ipcRenderer.on('away-marked', (_event, ids) => callback(ids)),
  // "Plan usage" (plan-use.js). planUse: the limits, their readings and the sessions that stopped at one; planUseSessions:
  // who used the tokens of a limit ('hour', 'today', 'five', 'week' or { fromMs, toMs }), planUseLimit: how it rose then; onPlanGoOn: main wants a message typed into a session, planWentOn is the answer.
  planUse: () => ipcRenderer.invoke('plan-use'),
  planUseSessions: (range, key) => ipcRenderer.invoke('plan-use-sessions', range, key),
  planUseLimit: (range, key) => ipcRenderer.invoke('plan-use-limit', range, key),
  planUseGoOn: (sessionId, on) => ipcRenderer.invoke('plan-use-go-on', sessionId, on),
  planUseWords: (text) => ipcRenderer.invoke('plan-use-words', text),
  planUseHideHint: (kind) => ipcRenderer.invoke('plan-use-hide-hint', kind),
  planWentOn: (request, answer) => ipcRenderer.send('plan-went-on', request, answer),
  onPlanGoOn: (callback) => ipcRenderer.on('plan-go-on', (_event, request, sessionId, text, untilMs) => callback(request, sessionId, text, untilMs)),
  onPlanUseChanged: (callback) => ipcRenderer.on('plan-use-changed', () => callback()),
  onPlanUseEarly: (callback) => ipcRenderer.on('plan-use-early', (_event, early) => callback(early)),
  onPlanUseRise: (callback) => ipcRenderer.on('plan-use-rise', (_event, rise) => callback(rise)),
  // The notice when a limit is over (public/after-limit.js): { kind, count, ... } or null, the same in every window.
  afterLimit: () => ipcRenderer.invoke('after-limit'),
  afterLimitList: () => ipcRenderer.invoke('after-limit-list'),
  afterLimitContinue: (ids) => ipcRenderer.invoke('after-limit-continue', ids),
  afterLimitDismiss: () => ipcRenderer.invoke('after-limit-dismiss'),
  onAfterLimit: (callback) => ipcRenderer.on('after-limit', (_event, notice) => callback(notice)),
  onPlanUseNotSent: (callback) => ipcRenderer.on('plan-use-not-sent', (_event, title, why, more) => callback(title, why, more)),
  onAwayNoteOver: (callback) => ipcRenderer.on('away-note-over', () => callback()),
  onCliBusyState: (callback) => {
    ipcRenderer.on('cli-busy-state', (_event, sessionId, busy, sinceMs) => callback(sessionId, busy, sinceMs));
  },
  onSessionSignals: (callback) => {
    ipcRenderer.on('session-signals', (_event, sessionId, entry) => callback(sessionId, entry));
  },
  onCtxChanged: (callback) => {
    ipcRenderer.on('ctx-changed', (_event, change) => callback(change));
  },
  onSessionForked: (callback) => {
    ipcRenderer.on('session-forked', (_event, oldId, newId, reason, info) => callback(oldId, newId, reason, info));
  },
  onProjectsChanged: (callback) => {
    ipcRenderer.on('projects-changed', (_event, reason, sessions) => callback(reason, sessions));
  },
  onStatusUpdate: (callback) => {
    ipcRenderer.on('status-update', (_event, text, type) => callback(text, type));
  },

  // The process view: 'visible', 'hidden' or 'closed', then a list every few seconds.
  watchSessionMemory: (mode) => ipcRenderer.invoke('session-memory-watch', mode),
  onSessionMemory: (callback) => {
    ipcRenderer.on('session-memory', (_event, memory) => callback(memory));
  },
  sessionsLeft: () => ipcRenderer.invoke('sessions-left'),
  endedSessionsLeft: () => ipcRenderer.invoke('sessions-left-ended'),
  watchProcessView: (mode) => ipcRenderer.invoke('process-view-watch', mode),
  onProcessView: (callback) => {
    ipcRenderer.on('process-view', (_event, list) => callback(list));
  },

  // The sessions another program runs: { id: { background } }, whenever that changes (session-elsewhere.js)
  getSessionsElsewhere: () => ipcRenderer.invoke('get-sessions-elsewhere'),
  onSessionsElsewhere: (callback) => ipcRenderer.on('sessions-elsewhere', (_event, list) => callback(list)),
  // The Agents page (agents-page.js): { agents, runs, aliveSince } or { error }, and what is new of it until the
  // page is 'hidden' or 'closed'. more: what was written to a conversation from a byte on.
  // workflow: what one is for and how it ended (workflowOf in agents-read.js).
  agentsPageOpen: (sessionId, run, task) => ipcRenderer.invoke('agents-page-open', sessionId, run, task),
  agentsPageLeave: (state) => ipcRenderer.invoke('agents-page-leave', state),
  agentsPageFind: (text) => ipcRenderer.invoke('agents-page-find', text),
  agentsPageTexts: (key) => ipcRenderer.invoke('agents-page-texts', key),
  agentsPageWorkflow: (run) => ipcRenderer.invoke('agents-page-workflow', run),
  agentsPageMore: (key, from) => ipcRenderer.invoke('agents-page-more', key, from),
  onAgentsPageNews: (callback) => ipcRenderer.on('agents-page-news', (_event, sessionId, news) => callback(sessionId, news)),
  // The files a session touched: { files } or { error }. watch: whose panel is open (null: none) and
  // whether it can be seen; touched says that its list has more, overlaps which files two sessions changed.
  sessionFilesList: (sessionId) => ipcRenderer.invoke('session-files-list', sessionId),
  sessionFilesWatch: (sessionId, visible) => ipcRenderer.invoke('session-files-watch', sessionId, visible),
  sessionFilesOverlaps: () => ipcRenderer.invoke('session-files-overlaps'),
  onSessionFilesTouched: (callback) => ipcRenderer.on('session-files-touched', (_event, sessionId) => callback(sessionId)),
  // "Work of this session" (work-page.js): what is known without git, then each repository of that answer.
  sessionWork: (sessionId) => ipcRenderer.invoke('session-work', sessionId),
  sessionWorkRepository: (sessionId, root) => ipcRenderer.invoke('session-work-repository', sessionId, root),
  onSessionWorkTouched: (callback) => ipcRenderer.on('session-work-touched', (_event, sessionId) => callback(sessionId)),
  // Which session changed what (changed-by.js). ask: { head, files, paths, again } of a list of changes; the
  // view says when it is 'hidden' or 'closed'. The files of a session's last turn, and where they can be reviewed.
  changedBy: (projectId, folderPath, ask) => ipcRenderer.invoke('changed-by', projectId, folderPath, ask),
  changedByView: (state) => ipcRenderer.invoke('changed-by-view', state),
  // The sessions that changed a file, whenever that was: { ok, sessions: [{ sessionId, ms, event, tree }], left, elsewhere, unread } or { error }.
  fileSessions: (filePath) => ipcRenderer.invoke('file-sessions', filePath),
  onChangedByTouched: (callback) => ipcRenderer.on('changed-by-touched', (_event, more) => callback(more)),
  sessionBranch: (sessionId) => ipcRenderer.invoke('session-branch', sessionId),
  sessionFolderNow: (sessionId) => ipcRenderer.invoke('session-folder-now', sessionId),
  sessionMemoryOf: (sessionId) => ipcRenderer.invoke('session-memory-of', sessionId),
  // Tokens, or null: for one that does not run.
  sessionContextEnd: (sessionId) => ipcRenderer.invoke('session-context-end', sessionId),
  // { atMs, was } of one that was compacted after its last answer, was in tokens, or null.
  sessionCompactedEnd: (sessionId) => ipcRenderer.invoke('session-compacted-end', sessionId),
  // { asked, then, said, doing, lastMs } of session-asked-read.js, or null.
  sessionAsked: (sessionId) => ipcRenderer.invoke('session-asked', sessionId),
  // { said, full, end, last, asks, notes, doing, did, typed, asked } of session-now-read.js, or null.
  sessionNow: (sessionId) => ipcRenderer.invoke('session-now', sessionId),
  // The sessions with a card on this page now, [] when it is hidden: { ok, texts: { [id]: { where, now, next, atMs } }, isOn } (card-texts.js).
  cardTexts: (sessionIds) => ipcRenderer.invoke('card-texts', sessionIds),
  // The user went to this session.
  cardTextSeen: (sessionId) => ipcRenderer.send('card-text-seen', sessionId),
  // A new one: { sessionId, where, now, next, atMs }.
  onCardText: (callback) => ipcRenderer.on('card-text', (_event, text) => callback(text)),
  // Where a folder stands, for its page (folder-texts.js). of: { folder, name, ids }, ids: its sessions, the one used last first.
  // What is there: { ok, isOn, text: { done, open, next, atMs } or null, cards: { [id]: its text on a card }, isWriting }.
  folderText: (of) => ipcRenderer.invoke('folder-text', of),
  // The same of many, for the overview of the projects. of: { folders: [{ folder, ids }] } → { ok, isOn, folders: [{ text, cards, isWriting }] }, in their order.
  folderTexts: (of) => ipcRenderer.invoke('folder-texts', of),
  // Reads what was said last, and has a newer text written when there is something new: { ok, words: [{ id, said }], isWriting }.
  // mayWrite in `of`: false, it only reads; 'few', for the overview, whose windows share a limit.
  folderTextLook: (of) => ipcRenderer.invoke('folder-text-look', of),
  // The end of that: { folder, how: 'written', 'held' or 'failed', text }.
  onFolderText: (callback) => ipcRenderer.on('folder-text', (_event, said) => callback(said)),
  // Where each of them compacts, in tokens: { [id]: { at, isMeasured } }, without those nobody knows it of (compact-points.js).
  compactPoints: (sessionIds) => ipcRenderer.invoke('compact-points', sessionIds),
  // One that changed: { sessionId, at, isMeasured }. at 0: nobody knows it any more.
  onCompactPoint: (callback) => ipcRenderer.on('compact-point', (_event, point) => callback(point)),
  // What Claude Code cost that the app ran for itself: { today, week, month }, each { cards, notes, speech } of { runs, tokens, usd } (own-use.js).
  ownUse: () => ipcRenderer.invoke('own-use'),
  // The same, each time something was added.
  onOwnUseChanged: (callback) => ipcRenderer.on('own-use-changed', (_event, sums) => callback(sums)),
  // The message it began with: { text, hasPicture, isTooLong } of session-first-read.js, or null.
  sessionFirstAsked: (sessionId) => ipcRenderer.invoke('session-first-asked', sessionId),
  // The message sent last: { text, hasPicture, isTooLong, atMs, how } of session-last-read.js, or null.
  sessionLastAnswer: (sessionId) => ipcRenderer.invoke('session-last-answer', sessionId),
  sessionLastTyped: (sessionId) => ipcRenderer.invoke('session-last-typed', sessionId),
  // It goes to the prompt of a session that another window shows (message-pass.js): how that went, or null when none does.
  passMessage: (sessionId, text) => ipcRenderer.invoke('pass-message', sessionId, text),
  onMessagePassed: (callback) => ipcRenderer.on('message-passed', async (_event, number, sessionId, text) => ipcRenderer.send('message-arrived', number, await callback(sessionId, text))),
  passNote: (sessionId, text) => ipcRenderer.invoke('pass-note', sessionId, text),
  onNotePassed: (callback) => ipcRenderer.on('note-passed', (_event, text) => callback(text)),
  sessionTurnFiles: (sessionId) => ipcRenderer.invoke('session-turn-files', sessionId),
  sessionReviewPlace: (sessionId, paths) => ipcRenderer.invoke('session-review-place', sessionId, paths),
  sessionReviewRepo: (paths, sessionId) => ipcRenderer.invoke('session-review-repo', paths, sessionId),
  // The page Changes (changed-folders.js): looks at the folders of the sessions, or only: at some it has. Each comes by itself,
  // { row } and later { path, by }; the answer says which were looked at. touched: sessions changed something in these folders.
  changedFolders: (options) => ipcRenderer.invoke('changed-folders', options),
  // { id, path, count } of the repository a folder of the list is in, or null.
  folderChanges: (folder) => ipcRenderer.invoke('folder-changes', folder),
  changedFoldersClose: () => ipcRenderer.invoke('changed-folders-close'),
  onChangedFolder: (callback) => ipcRenderer.on('changed-folder', (_event, more) => callback(more)),
  onChangedFoldersTouched: (callback) => ipcRenderer.on('changed-folders-touched', (_event, more) => callback(more)),
  onSessionFilesOverlaps: (callback) => ipcRenderer.on('session-files-overlaps', (_event, overlaps) => callback(overlaps)),

  // The question before a quit (quit-question.js). step 'look': which files have text that is not
  // saved; 'ask': show the question in data. The reply names the same step, or 'answer'.
  // Before a quit that leaves sessions running: main asks for the text of their terminals.
  onKeepScreens: (callback) => ipcRenderer.on('keep-screens', (_event, token, ids) => callback(token, ids)),
  keepScreen: (token, sessionId, snapshot) => ipcRenderer.send('keep-screen', token, sessionId, snapshot),
  screensKept: (token) => ipcRenderer.send('screens-kept', token),
  // What to say of the sessions that go on without the app (kept-notice.js): { text, … } or null.
  getKeptNotice: () => ipcRenderer.invoke('kept-notice'),
  onKeptNotice: (callback) => ipcRenderer.on('kept-notice', (_event, notice) => callback(notice)),
  endOlderSessions: () => ipcRenderer.invoke('kept-end-older'),
  sessionsEndWithStarter: () => ipcRenderer.invoke('kept-end-with-starter'),
  onQuitQuestion: (callback) => ipcRenderer.on('quit-question', (_event, step, token, data) => callback(step, token, data)),
  replyQuitQuestion: (step, token, value) => ipcRenderer.send('quit-question', step, token, value),

  // ── Multi-window + session tear-off ──────────────────────────────────
  getWindowInfo: () => ipcRenderer.invoke('get-window-info'),
  listWindows: () => ipcRenderer.invoke('list-windows'),
  newWindow: () => ipcRenderer.invoke('new-window'),
  reopenClosedWindow: () => ipcRenderer.invoke('reopen-closed-window'),
  closedWindowSessions: () => ipcRenderer.invoke('closed-window-sessions'),
  onClosedWindow: (callback) => { ipcRenderer.on('closed-window', (_event, count, told) => callback(count, told)); },

  // ── The sessions of the last run ─────────────────────────────────────
  // { sessions, windows }: how many there are to reopen. Null: nothing to ask here.
  restoreStatus: () => ipcRenderer.invoke('restore-status'),
  restoreAccept: () => ipcRenderer.invoke('restore-accept'),
  restoreDismiss: () => ipcRenderer.invoke('restore-dismiss'),
  // What this window has yet to reopen, { sessions, activeSessionId }, or null.
  restoreTake: () => ipcRenderer.invoke('restore-take'),
  // Drops what did not reopen in this window.
  restoreForget: () => ipcRenderer.invoke('restore-forget'),
  // After a crash of this window's page: { sessions, activeSessionId }, the running sessions it showed. Else null.
  restoreAfterCrash: () => ipcRenderer.invoke('restore-after-crash'),
  // Sessions that ended while no page of this window could hear it, and the word that this page has the end of one.
  endedUnheard: () => ipcRenderer.invoke('ended-unheard'),
  endHeard: (sessionId) => ipcRenderer.send('end-heard', sessionId),
  // The button of window-down.html.
  reloadAfterCrash: () => ipcRenderer.send('reload-after-crash'),
  noteActiveSession: (sessionId) => ipcRenderer.send('restore-note-active', sessionId),

  getSessionOwners: () => ipcRenderer.invoke('get-session-owners'),
  getSessionMeta: (sessionId) => ipcRenderer.invoke('get-session-meta', sessionId),
  // Bring the window that shows this session to the front; it gets show-session.
  focusSession: (sessionId) => ipcRenderer.invoke('focus-session', sessionId),
  onShowSession: (callback) => {
    ipcRenderer.on('show-session', (_event, sessionId) => callback(sessionId));
  },
  // The side buttons of the mouse: -1 back, 1 forward (view-history.js).
  onViewHistory: (callback) => {
    ipcRenderer.on('view-history', (_event, step) => callback(step));
  },
  // Asked before the snapshot for a move is taken: main keeps more output from then on.
  holdOutput: (sessionId) => ipcRenderer.invoke('hold-output', sessionId),
  // The page is going, and nothing it only sends is sure to arrive. But what it sends arrives in its order, so
  // one question at the end that waits for its answer is enough for all before it (leave-text.js).
  textWanted: () => ipcRenderer.sendSync('text-wanted'),
  leaveText: (sessionId, snapshot) => ipcRenderer.send('leave-text', sessionId, snapshot),
  textLeft: () => ipcRenderer.sendSync('text-left'),
  // What is new in a terminal, for when this page crashes (crash-copy.js). The answer comes only when main needs all of it.
  copyTerminal: (sessionId, message) => ipcRenderer.send('copy-terminal', sessionId, message),
  onCopyAgain: (callback) => { ipcRenderer.on('copy-again', (_event, sessionId) => callback(sessionId)); },
  leaveUnsent: (sessionIds) => ipcRenderer.sendSync('leave-unsent', sessionIds),
  // Which window this is and which there are; and its store is to be written to the disk (typed-drafts.js).
  // claimTyped: whether what a closed window left is this one's. keepLoose: what may not be on the disk, null: it is gone.
  typedOwners: () => ipcRenderer.sendSync('typed-owners'),
  claimTyped: (key) => ipcRenderer.sendSync('typed-claim', key),
  keepLoose: (key, text) => ipcRenderer.send('typed-loose', key, text),
  flushTyped: (isLeaving = false) => (isLeaving ? ipcRenderer.sendSync('flush-typed') : ipcRenderer.send('flush-typed')),
  // targetWindowId null → tear off into a new window. Pages use moveSessionTo (session-snapshot.js).
  moveSession: (sessionId, targetWindowId, snapshot, point) =>
    ipcRenderer.invoke('move-session', { sessionId, targetWindowId, snapshot, point }),
  // The drag is driven from main (cursor tracking + a floating ghost window),
  // because HTML5 drag-and-drop cannot cross BrowserWindows.
  sessionDragStart: (sessionId, label, subtitle) =>
    ipcRenderer.invoke('session-drag-start', { sessionId, label, subtitle }),
  // Answers where it was dropped: { ok, targetWindowId, point }, or noop.
  sessionDragEnd: () => ipcRenderer.invoke('session-drag-end'),
  sessionDragCancel: () => ipcRenderer.invoke('session-drag-cancel'),

  // Take over a session another window (or no window) is holding.
  onAdoptSession: (callback) => {
    ipcRenderer.on('adopt-session', (_event, payload) => callback(payload));
  },
  // Drop this session's view — it now lives somewhere else. Must NOT trigger
  // close-terminal: the new owner is already attached.
  onReleaseSession: (callback) => {
    ipcRenderer.on('release-session', (_event, sessionId) => callback(sessionId));
  },
  onSessionDragHover: (callback) => {
    ipcRenderer.on('session-drag-hover', (_event, payload) => callback(payload));
  },
  onWindowsChanged: (callback) => {
    ipcRenderer.on('windows-changed', (_event, windows) => callback(windows));
  },
  onSessionOwnerChanged: (callback) => {
    ipcRenderer.on('session-owner-changed', (_event, payload) => callback(payload));
  },

  // Renderer zoom — the UI scale control. Scales text, spacing and icons
  // together, so dense layouts stay intact at any size.
  setZoomFactor: (f) => webFrame.setZoomFactor(f),
  getZoomFactor: () => webFrame.getZoomFactor(),

  // File drag-and-drop
  getPathForFile: (file) => webUtils.getPathForFile(file),
  // Pictures and files for a terminal: see session-paste.js.
  sessionPasteHow: (id) => ipcRenderer.invoke('session-paste-how', id),
  sessionPastePaths: (id, paths) => ipcRenderer.invoke('session-paste-paths', id, paths),
  sessionPastePicture: (id, bytes) => ipcRenderer.invoke('session-paste-picture', id, bytes),

  // Platform
  platform: process.platform,
  // The temporary folder of the system, for the list (sidebar-model.js). '' where the data of the app itself is in it: a
  // trial has all its folders there.
  tempFolder: (({ TEMP, TMPDIR, SWITCHBOARD_DATA_DIR = '' } = {}) => {
    const temp = TEMP || TMPDIR || (process.platform === 'win32' ? '' : '/tmp');
    return temp && !SWITCHBOARD_DATA_DIR.toLowerCase().startsWith(temp.toLowerCase()) ? temp : '';
  })(process.env),

  // App version
  getAppVersion: () => ipcRenderer.invoke('get-app-version'),
  // Which copy this is, and the notice that the one on disk is another (public/program-notice.js)
  getProgramState: () => ipcRenderer.invoke('get-program-state'),
  onProgramChanged: (callback) => { ipcRenderer.on('program-changed', () => callback()); },
  dismissProgramNotice: () => ipcRenderer.invoke('dismiss-program-notice'),
  restartProgram: () => ipcRenderer.invoke('restart-program'),
  // What "npm start" did about a new version, for one page, once
  takeUpdateNote: () => ipcRenderer.invoke('take-update-note'),

  // Auto-updater
  updaterCheck: () => ipcRenderer.invoke('updater-check'),
  updaterInstall: () => ipcRenderer.invoke('updater-install'),
  onUpdaterEvent: (callback) => {
    ipcRenderer.on('updater-event', (_event, type, data) => callback(type, data));
  },
  // The corner notice of main's faults (public/main-fault-notice.js); against an older main process the four invokes reject, so callers catch.
  onMainFault: (callback) => {
    ipcRenderer.on('main-fault', (_event, record) => callback(record));
  },
  getMainFaults: () => ipcRenderer.invoke('get-main-faults'),
  dismissMainFault: (id) => ipcRenderer.invoke('dismiss-main-fault', id),
  clearMainFault: (id) => ipcRenderer.invoke('clear-main-fault', id),
  openMainLog: () => ipcRenderer.invoke('open-main-log'),

  // MCP bridge (main → renderer)
  onMcpOpenDiff: (callback) => {
    ipcRenderer.on('mcp-open-diff', (_event, sessionId, diffId, data) => callback(sessionId, diffId, data));
  },
  onMcpOpenFile: (callback) => {
    ipcRenderer.on('mcp-open-file', (_event, sessionId, data) => callback(sessionId, data));
  },
  onMcpCloseAllDiffs: (callback) => {
    ipcRenderer.on('mcp-close-all-diffs', (_event, sessionId) => callback(sessionId));
  },
  onMcpLost: (callback) => {
    ipcRenderer.on('mcp-lost', (_event, sessionId, lost) => callback(sessionId, lost));
  },
  onMcpCloseTab: (callback) => {
    ipcRenderer.on('mcp-close-tab', (_event, sessionId, diffId) => callback(sessionId, diffId));
  },

  // MCP bridge (renderer → main)
  mcpDiffResponse: (sessionId, diffId, action, editedContent) => {
    ipcRenderer.send('mcp-diff-response', sessionId, diffId, action, editedContent);
  },
  // The text of an open diff the user has changed and not answered yet.
  mcpDiffDraft: (sessionId, diffId, text) => ipcRenderer.send('mcp-diff-draft', sessionId, diffId, text),
  readFileForPanel: (filePath, options) => ipcRenderer.invoke('read-file-for-panel', filePath, options),
  // Main refuses a save to a file it never surfaced (save-containment.js), so
  // this fails with an explanatory error rather than writing an arbitrary path.
  saveFileForPanel: (filePath, content, base, repo) => ipcRenderer.invoke('save-file-for-panel', filePath, content, base, repo),
  watchFile: (filePath) => ipcRenderer.invoke('watch-file', filePath),
  unwatchFile: (filePath) => ipcRenderer.invoke('unwatch-file', filePath),
  // Main opens types that only show something, by the real file behind a link
  // (open-outside.js). Anything else can be shown in its folder.
  canOpenInDefaultProgram: (filePath) => ipcRenderer.invoke('can-open-in-default-program', filePath),
  openInDefaultProgram: (filePath) => ipcRenderer.invoke('open-in-default-program', filePath),
  showFileInFolder: (filePath) => ipcRenderer.invoke('show-file-in-folder', filePath),
  // The editors on this computer, and one of them with a file at a line (open-in-editor.js).
  listEditors: () => ipcRenderer.invoke('list-editors'),
  openInEditor: (wanted) => ipcRenderer.invoke('open-in-editor', wanted),
  onFileChanged: (callback) => {
    // change: { gone: true } when the file was deleted.
    ipcRenderer.on('file-changed', (_event, filePath, change) => callback(filePath, change));
  },

  // ── Project file browser + previews ──────────────────────────────────
  // Reads are confined to the project root in main (project-files.js); an HTML
  // preview must be rendered from the returned `previewUrl`, never `fileUrl`.
  //
  // The listing is async and CAPPED in main: the reply is
  // { ok, entries, total, truncated }, and `truncated` means `entries` holds
  // only the first slice of `total` -- say so in the UI rather than letting a
  // partial list read as the whole folder.
  listProjectDirectory: (projectPath, relativePath) =>
    ipcRenderer.invoke('list-project-directory', projectPath, relativePath),
  // The folder that the file panel has on screen, or null: main says when something in it changes (folder-look.js).
  folderOnScreen: (folder) => ipcRenderer.send('folder-on-screen', folder),
  onFolderOnScreenChanged: (callback) => ipcRenderer.on('folder-on-screen-changed', (_event, folder) => callback(folder)),
  // options: { asText } as for readFileForPanel.
  readProjectFile: (projectPath, relativePath, options) =>
    ipcRenderer.invoke('read-project-file', projectPath, relativePath, options),
  // Find in the files of a folder (find-in-files.js): { id, root, words, regex, fresh }.
  findInFiles: (request) => ipcRenderer.send('find-in-files-start', request),
  stopFindInFiles: (id) => ipcRenderer.send('find-in-files-stop', id),
  // What fits what is typed after "@": { root, words, more } → { items: [{ path, folder, marks }], error }.
  completePaths: (request) => ipcRenderer.invoke('complete-paths', request),
  onFindInFiles: (callback) => ipcRenderer.on('find-in-files', (_event, message) => callback(message)),
  // Replace what was found there (replace-in-files.js), and take it back by the number in the answer.
  replaceInFiles: (request) => ipcRenderer.invoke('replace-in-files', request),
  undoReplaceInFiles: (undo) => ipcRenderer.invoke('replace-in-files-undo', undo),
  stopReplaceInFiles: (id) => ipcRenderer.send('replace-in-files-stop', id),
  onReplaceInEditors: (callback) => ipcRenderer.on('replace-in-editors', (_event, what, token, data) => callback(what, token, data)),
  answerReplaceInEditors: (token, answer) => ipcRenderer.send('replace-in-editors-answer', token, answer),
  // open-folder and reveal (file-management.js), and what file-by-hand.js does;
  // `value` is what the action needs besides the path.
  manageProjectEntry: (projectPath, relativePath, action, value) =>
    ipcRenderer.invoke('manage-project-entry', projectPath, relativePath, action, value),
  // Another window changed something in a folder: { path, wide } (folder-told.js).
  onFolderChangedElsewhere: (callback) => ipcRenderer.on('folder-changed-elsewhere', (_event, place) => callback(place)),
  // Another window renamed something: the same object manageProjectEntry answers there.
  onProjectEntryRenamed: (callback) => ipcRenderer.on('project-entry-renamed', (_event, change) => callback(change)),

  // ── Terminal file links ──────────────────────────────────────────────
  // Batch-validates references scraped from terminal output. Main stats them;
  // nothing here reaches a shell.
  resolveTerminalFiles: (references, context) => ipcRenderer.invoke('resolve-terminal-files', references, context),
  getSessionFileRoots: (sessionId) => ipcRenderer.invoke('session-file-roots', sessionId),

  // ── Project tasks (.vscode/tasks.json) ───────────────────────────────
  listTasksForProjects: (projectPaths) => ipcRenderer.invoke('list-tasks-for-projects', projectPaths),
  listProjectTasks: (projectPath) => ipcRenderer.invoke('list-project-tasks', projectPath),
  getTaskRun: (projectPath, label) => ipcRenderer.invoke('get-task-run', projectPath, label),
  // `options` is { confirmed, fingerprint } from the confirmation dialog and
  // MUST be forwarded: without it main can never see the grant, so every run
  // asks again forever.
  startTask: (projectPath, label, options) => ipcRenderer.invoke('start-task', projectPath, label, options),
  restartTask: (projectPath, label, options) => ipcRenderer.invoke('restart-task', projectPath, label, options),
  stopTask: (projectPath, label) => ipcRenderer.invoke('stop-task', projectPath, label),
  stopAllTasks: (projectPath) => ipcRenderer.invoke('stop-all-tasks', projectPath),
  sendTaskInput: (projectPath, label, data) => ipcRenderer.send('task-input', projectPath, label, data),
  resizeTask: (projectPath, label, cols, rows) => ipcRenderer.send('task-resize', projectPath, label, cols, rows),
  onTaskOutput: (callback) => {
    ipcRenderer.on('task-output', (_event, projectPath, label, data) => callback(projectPath, label, data));
  },
  onTaskStateChanged: (callback) => {
    ipcRenderer.on('task-state-changed', (_event, run) => callback(run));
  },
  onProjectTasksChanged: (callback) => {
    ipcRenderer.on('project-tasks-changed', (_event, projectPath) => callback(projectPath));
  },
});

// The page has its ground: main shows the window (app-look.js). The second frame,
// because the first is asked for before it is drawn. Tests run this without a page.
const nextFrame = globalThis.requestAnimationFrame;
nextFrame?.(() => nextFrame(() => ipcRenderer.send('page-drawn')));

// Main puts the process of a page that can be seen first (keys-first.js). For Chromium it is one
// like any other again whenever it comes back into sight. The second frame: by then that is done.
const drawnPage = nextFrame && globalThis.document;
const sayInSight = () => { if (!drawnPage.hidden) nextFrame(() => nextFrame(() => ipcRenderer.send('page-in-sight'))); };
if (drawnPage) {
  sayInSight();
  drawnPage.addEventListener('visibilitychange', sayInSight);
}
