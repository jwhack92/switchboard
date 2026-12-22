// What Help shows below what is new: the features that are not new, so that a search
// there finds them too (help-view.js). The form of an entry is the one of help-news.js,
// and `group` is one of its groups. No dot comes back for a new one here.
// test/help-news.test.js has the words that have to find each feature.

const HELP_MORE = [
  { id: 'options', group: 'sessions', text: 'Start a session with a permission mode, model, worktree, more folders or other options.', where: 'Claude with options…, behind the + of a folder', also: 'launch plan accept bypass dangerously skip permissions chrome effort tools system prompt directories' },
  { id: 'fork', group: 'sessions', text: 'Continue from a session in a new one, and leave the old one as it is.', where: 'Fork, in the menu of a session', also: 'clone branch duplicate copy' },
  { id: 'interrupt', group: 'sessions', text: 'Stop what Claude is doing, and go back to before a message to say it differently.', where: 'Esc in the session stops the turn. Esc twice at an empty prompt lists your messages to go back to', also: 'rewind undo interrupt cancel wrong edit resend checkpoint' },
  { id: 'name', group: 'sessions', text: 'Rename a session, pin it, or give it labels to find it by.', where: 'The menu of a session. Labels… is under More', also: 'title tag star favorite' },
  { id: 'archive', group: 'sessions', text: 'Archive a session, and delete an archived one for good.', where: 'The menu of a session. The filter Archived in the View menu shows them again', also: 'remove hide trash unarchive restore' },
  { id: 'plain-terminal', group: 'sessions', text: 'Open a plain terminal, or a session that belongs to no project.', where: 'New terminal in the menu beside the +, and the + itself', key: 'scratch', also: 'scratch shell bash powershell console temporary' },
  { id: 'handoff', group: 'sessions', text: 'Go on in a new session when the context is full, with notes from the old one.', where: 'Hand off in the terminal header. It needs the hook ctx-handoff for Claude Code', also: 'compact tokens meter handover' },
  { id: 'scheduled', group: 'sessions', text: 'Start sessions with a saved prompt at set times, and see what became of them.', where: 'New scheduled task…, in the menu of a folder. More in the View menu, Scheduled tasks', show: 'action:schedules', also: 'cron timer automatic daily recurring' },
  { id: 'projects', group: 'sessions', text: 'See the folders, sessions, plan, files and Git of a project on one page, and divide its sessions into tracks.', where: 'The Projects tab', also: 'workspace overview' },
  { id: 'windows', group: 'sessions', text: 'Open more windows, and drag a session from one to another by its handle.', where: 'New window, in the View menu', key: 'new-window', also: 'monitor screen detach tear off move split second' },
  { id: 'grid', group: 'sessions', text: 'See all open sessions of a window at once.', where: 'Session grid, in the View menu', key: 'grid', also: 'overview tile split side cards' },

  { id: 'voice', group: 'alerts', text: 'Have replies and alerts read aloud.', where: 'Voice off in the status bar. Settings: Voice', show: 'setting:sv-speak-replies', also: 'speech speak talk tts audio' },
  { id: 'mute', group: 'alerts', text: 'Turn off the voice and the notifications of one session.', where: 'Mute, under More in the menu of a session', also: 'silent quiet loud unmute' },
  { id: 'sound', group: 'alerts', text: 'Hear a sound when a session needs you.', where: 'Settings: Sound when a session needs you', show: 'setting:sv-questionSound', also: 'beep chime audio' },
  { id: 'stats', group: 'alerts', text: 'See your activity, and the tokens of each folder, day, model and session.', where: 'The Stats tab', show: 'stats', also: 'statistics usage cost heatmap' },

  { id: 'bookmarks', group: 'files', text: 'Set a bookmark on a message, with a note, and list them.', where: 'Message history of a session', key: 'bookmark', also: 'star favorite save' },
  { id: 'recent', group: 'files', text: 'Open a file again that you had open in this session.', where: 'The key, with a session on screen', key: 'recent-files', also: 'recent last history' },
  { id: 'plans', group: 'files', text: 'Read and edit the plans of Claude, CLAUDE.md and its memory files, and go from a plan back to its session.', where: 'The tabs Plans and Agent files', also: 'instructions rules' },
  { id: 'ide', group: 'files', text: 'See the changes Claude proposes as a diff, and edit, accept or reject them.', where: 'Settings: IDE emulation. It is off at first', show: 'setting:sv-mcp-emulation', also: 'vscode cursor editor mcp approve' },
  { id: 'tasks-json', group: 'files', text: 'Run the tasks of .vscode/tasks.json, and keep their output.', where: 'Tasks…, in the menu of a folder', also: 'build script npm' },
  { id: 'repository', group: 'git', text: 'Open the repository of a folder in the browser.', where: 'The menu of a folder or project, with an origin on GitHub, GitLab or Bitbucket', also: 'remote web url' },

  { id: 'settings', group: 'look', text: 'Change how the app works, and find a setting by a word.', where: 'The gear over the list of sessions. Folder settings… in the menu of a folder', show: 'settings', also: 'preferences options configuration customize defaults' },
  { id: 'terminal-look', group: 'look', text: 'Choose the colors and the font of the terminals.', where: 'Settings: Terminal theme, Terminal font', show: 'setting:sv-terminal-theme', key: 'font-size', also: 'colours scheme size typeface zoom dark' },
  { id: 'shell', group: 'terminal', text: 'Choose the shell for terminals and commands.', where: 'Settings: Shell', show: 'setting:sv-shell-profile', also: 'bash zsh powershell pwsh cmd wsl git' },
  { id: 'updates', group: 'safety', text: 'See which version runs, and look for a new one.', where: 'Settings: Help and updates', show: 'setting:sv-check-updates-btn', also: 'upgrade release about' },
  { id: 'log', group: 'safety', text: 'Read the log of the app, and have more written into it before you repeat a fault.', where: 'Settings: Help and updates', show: 'setting:sv-log-show', also: 'debug error bug problem crash report verbose' },
];

if (typeof module !== 'undefined' && module.exports) module.exports = { HELP_MORE };
