// What Help shows below what is new: the features that are not new, so that a search
// there finds them too (help-view.js). The form of an entry is the one of help-news.js,
// and `group` is one of its groups. No dot comes back for a new one here.
// test/help-news.test.js has the words that have to find each feature.

const HELP_MORE = [
  { id: 'options', group: 'sessions', text: 'Start a session with a permission mode, model, worktree, more folders or other options.', where: 'Claude with options…, behind the + of a folder', also: 'launch plan accept bypass dangerously skip permissions chrome effort tools system prompt directories' },
  { id: 'fork', group: 'sessions', text: 'Continue from a session in a new one, and leave the old one as it is.', where: 'Fork, under More in the menu of a session', also: 'clone branch duplicate copy' },
  { id: 'interrupt', group: 'sessions', text: 'Stop what Claude is doing, and go back to before a message to say it differently.', where: 'Esc in the session stops the turn. Esc twice at an empty prompt lists your messages to go back to', also: 'rewind undo interrupt cancel wrong edit resend checkpoint' },
  { id: 'name', group: 'sessions', text: 'Rename a session, pin it, or give it labels to find it by.', where: 'The menu of a session. Labels… is under More', also: 'title tag star favorite' },
  { id: 'archive', group: 'sessions', text: 'Archive a session, and delete an archived one for good.', where: 'The menu of a session. The filter Archived in the View menu shows them again', also: 'remove hide trash unarchive restore' },
  { id: 'unread', group: 'sessions', text: 'Mark a session as unread to come back to it, or as read.', where: 'The menu of a session', also: 'seen later reminder' },
  { id: 'stop', group: 'sessions', text: 'Stop a session; its conversation stays, and a click on its row resumes it.', where: 'Stop, in the terminal header, in the row and in its menu', also: 'end kill quit terminate' },
  { id: 'copy-id', group: 'sessions', text: 'Copy the ID of a session, or the command that resumes it in another terminal.', where: 'More in the menu of a session', also: 'clipboard' },
  { id: 'hide-folder', group: 'sessions', text: 'Hide a folder or a worktree from the list, without deleting anything.', where: 'Hide folder, in the Folder settings. The cross in the header of a worktree. Add folder… shows it again', also: 'remove' },
  { id: 'folder-moved', group: 'sessions', text: 'Say where a folder is now that was moved or renamed, and keep its settings, scheduled tasks and saved prompts.', where: 'Choose the folder…, shown when a session of it does not open', also: 'missing gone path relocate' },
  { id: 'plain-terminal', group: 'sessions', text: 'Open a plain terminal, or a session that belongs to no project.', where: 'New terminal in the menu beside the +, and the + itself', key: 'scratch', also: 'scratch shell bash powershell console temporary' },
  { id: 'handoff', group: 'sessions', text: 'Go on in a new session when the context is full, with what the old one wrote down.', where: 'Hand off in the terminal header, before the limit behind its dots. It needs the hook ctx-handoff for Claude Code', also: 'compact tokens meter handover' },
  { id: 'scheduled', group: 'sessions', text: 'Start sessions with a saved prompt at set times, and see what became of them.', where: 'New scheduled task…, under More in the menu of a folder. More in the View menu, Scheduled tasks. Stop scheduled tasks, in the status bar, halts all of them', show: 'action:schedules', also: 'cron timer automatic daily recurring' },
  { id: 'projects', group: 'sessions', text: 'See the folders, sessions, plan, files and Git of a project on one page, and divide its sessions into tracks.', where: 'The Projects tab, there once you have made one: New project…, in the quick switcher. New track… and Mark as done are behind … on the page, and in the menu of a project. Attach folder… and its scheduled tasks are under More there', also: 'workspace overview phases todos' },
  { id: 'windows', group: 'sessions', text: 'Open more windows, and drag a session from one to another by its handle.', where: 'New window, in the View menu', key: 'new-window', also: 'monitor screen detach tear off move split second' },
  { id: 'closed-window', group: 'sessions', text: 'Open a closed window again, with its sessions that still run.', where: 'The status bar of the other windows for 20 seconds, then the quick switcher', also: 'reopen restore' },
  { id: 'grid', group: 'sessions', text: 'See all open sessions of a window at once.', where: 'Session grid, in the View menu', key: 'grid', also: 'overview tile split side cards' },

  { id: 'voice', group: 'alerts', text: 'Have replies and alerts read aloud.', where: 'Voice, under More in the View menu. Settings: Voice', show: 'setting:sv-speak-replies', also: 'speech speak talk tts audio' },
  { id: 'mute', group: 'alerts', text: 'Turn off the voice and the notifications of one session.', where: 'Mute, under More in the menu of a session', also: 'silent quiet loud unmute' },
  { id: 'sound', group: 'alerts', text: 'Hear a sound when a session needs you.', where: 'Settings: Sound when a session needs you', show: 'setting:sv-questionSound', also: 'beep chime audio' },
  { id: 'stats', group: 'alerts', text: 'See your activity, and the tokens of each folder, day, model and session.', where: 'The Stats tab', show: 'stats', also: 'statistics usage limits cost heatmap' },

  { id: 'bookmarks', group: 'files', text: 'Set a bookmark on a message, with a note, and list them.', where: 'Message history of a session. The list has a button once there is a bookmark', key: 'bookmark', also: 'bookmarks star favorite save' },
  { id: 'recent', group: 'files', text: 'Open a file again that you had open in this session.', where: 'The key, with a session on screen', key: 'recent-files', also: 'recent last history' },
  { id: 'plans', group: 'files', text: 'Read and edit the plans of Claude, CLAUDE.md and its memory files, and go from a plan back to its session.', where: 'Notes: Plans and Memory', show: 'notes', also: 'instructions rules agent' },
  { id: 'ide', group: 'files', text: 'See the changes Claude proposes as a diff, and edit, accept or reject them.', where: 'Settings: IDE emulation. It is off at first', show: 'setting:sv-mcp-emulation', also: 'vscode cursor editor mcp approve' },
  { id: 'link-again', group: 'files', text: 'Bring back the connection that Claude Code lost while Switchboard was closed, without stopping the session.', where: 'Connect again, in the terminal header while the connection is lost', also: 'ide emulation reconnect mcp disconnected diff restart' },
  { id: 'tasks-json', group: 'files', text: 'Run the tasks of .vscode/tasks.json, and keep their output.', where: 'Tasks…, in the menu of a folder, and behind … on the page of a project', also: 'build script npm' },
  { id: 'repository', group: 'git', text: 'Open the repository of a folder in the browser.', where: 'More in the menu of a folder or project, with an origin on GitHub, GitLab or Bitbucket', also: 'remote web url' },

  { id: 'settings', group: 'look', text: 'Change how the app works, and find a setting by a word.', where: 'The gear over the list of sessions. The rare ones are under More. Folder settings…, under More in the menu of a folder', show: 'settings', also: 'preferences options configuration customize defaults' },
  { id: 'terminal-look', group: 'look', text: 'Choose the colors and the font of the terminals.', where: 'Settings: Terminal theme, Terminal font', show: 'setting:sv-terminal-theme', key: 'font-size', also: 'colours scheme size typeface zoom dark' },
  { id: 'shell', group: 'terminal', text: 'Choose the shell for terminals and commands.', where: 'Settings: Shell', show: 'setting:sv-shell-profile', also: 'bash zsh powershell pwsh cmd wsl git' },
  { id: 'updates', group: 'safety', text: 'See which version runs, and look for a new one.', where: 'Settings: Updates and data', show: 'setting:sv-check-updates-btn', also: 'upgrade update release about' },
  { id: 'log', group: 'safety', text: 'Read the log of the app, and have more written into it before you repeat a fault.', where: 'Settings: Updates and data', show: 'setting:sv-log-show', also: 'debug error bug problem crash report verbose' },
];

if (typeof module !== 'undefined' && module.exports) module.exports = { HELP_MORE };
