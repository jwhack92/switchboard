// What is new, as Help shows it (help-view.js). Newest first: a new batch goes on
// top of the list, and the dot at the Help button comes back for whoever has not
// seen its entries. The dot goes by `id`, so an entry keeps its id for good.
//
//   text   one plain sentence: what one can do or sees now, no praise
//   where  where to find it
//   key    the id of its key in help-keys.js, if it has one
//   show   what "Show me" opens, if it can: a place of help-view.js (SHOW),
//          'action:<id>' of the quick switcher (switcher-actions.js), or
//          'setting:<element>' of the global settings
//
// Only what a user notices, not what was repaired inside. test/help-news.test.js
// checks the form, and that every key and place is there.

const HELP_NEWS_GROUPS = [
  { id: 'sessions', title: 'Sessions and windows' },
  { id: 'terminal', title: 'Terminal' },
  { id: 'files', title: 'Files' },
  { id: 'git', title: 'Git' },
  { id: 'history', title: 'Search and message history' },
  { id: 'projects', title: 'Projects, schedules and tasks' },
  { id: 'notifications', title: 'Notifications' },
];

const HELP_NEWS = [
  { title: '22 December 2026', entries: [
    { id: 'switcher', group: 'sessions', text: 'Go to any session by typing part of its name, folder or project.', where: 'Quick switcher', key: 'switcher', show: 'switcher' },
    { id: 'switcher-actions', group: 'sessions', text: 'Start a session in any folder, or run an action such as Rename, from the same list.', where: 'Quick switcher, once something is typed', key: 'switcher', show: 'switcher' },
    { id: 'next-waiting', group: 'sessions', text: 'Go straight to the next session that needs you.', where: 'With its key only', key: 'next-waiting' },
    { id: 'back', group: 'sessions', text: 'Go back to the session or page you looked at before, and forward again.', where: 'The side buttons of the mouse; its keys work outside a terminal', key: 'back' },
    { id: 'restore', group: 'sessions', text: 'After a restart, the sessions of the last run can be reopened in the windows they were in.', where: 'A bar at the top after the start. Settings: Reopen last sessions at startup', show: 'setting:sv-restore-startup' },
    { id: 'quit', group: 'sessions', text: 'Quitting asks first when it would stop a session that works or lose text that is not saved.', where: 'Settings: Ask before quitting', show: 'setting:sv-ask-quit' },
    { id: 'prompts', group: 'sessions', text: 'Keep texts you use often, and put one at the prompt of the session on screen.', where: 'Prompts in the status bar', key: 'prompts', show: 'action:edit-prompts' },
    { id: 'prompt-fields', group: 'sessions', text: 'A saved prompt can fill in the project, the branch, the date or the clipboard, and ask you for a word.', where: 'Prompts, Edit list…', show: 'action:edit-prompts' },
    { id: 'prompt-start', group: 'sessions', text: 'Start a new session with a saved prompt.', where: '+ on a folder, Claude with a saved prompt' },
    { id: 'elsewhere', group: 'sessions', text: 'A session that runs in another program is marked, and the app asks before it opens it a second time.', where: 'The mark “elsewhere” or “background” in its row' },
    { id: 'copy-resume', group: 'sessions', text: 'Copy the ID of a session, or the command that resumes it.', where: 'Right-click a session' },
    { id: 'processes', group: 'sessions', text: 'See how much memory and CPU each running session uses, and end one there.', where: 'Processes in the status bar', show: 'action:processes' },
    { id: 'crash', group: 'sessions', text: 'A window that crashes loads again with its sessions, which go on running meanwhile.', where: 'Happens by itself' },
    { id: 'no-start', group: 'sessions', text: 'A session that cannot start shows the reason.', where: 'In the terminal of the session' },

    { id: 'paste-picture', group: 'terminal', text: 'Paste a screenshot or copied files into a session.', where: 'In the terminal', key: 'terminal-paste' },
    { id: 'font', group: 'terminal', text: 'Choose the font of the terminals and its size.', where: 'Settings: Terminal Font. The mouse wheel changes the size too', key: 'font-size', show: 'setting:sv-terminal-font' },
    { id: 'find-count', group: 'terminal', text: 'Find says how many matches there are and marks the one you are at.', where: 'In the terminal', key: 'find' },
    { id: 'scroll', group: 'terminal', text: 'Text you scrolled up to stays where it is while the session prints.', where: 'In the terminal' },
    { id: 'theme', group: 'terminal', text: 'A new terminal theme shows in every window and in the output of tasks.', where: 'Settings: Terminal Theme', show: 'setting:sv-terminal-theme' },
    { id: 'move-output', group: 'terminal', text: 'A session that moves to another window brings all its output and its open diff.', where: 'Drag the handle at the left of its row' },

    { id: 'session-files', group: 'files', text: 'See which files a session and its agents changed or read.', where: 'Changed files in the terminal header', show: 'action:files' },
    { id: 'shared-file', group: 'files', text: 'A note says when another running session changed one of the same files in the last hour.', where: 'Terminal header' },
    { id: 'save-newer', group: 'files', text: 'Saving asks first when the file on disk has become a newer one.', where: 'Every editor' },
    { id: 'unsaved', group: 'files', text: 'Text that is not saved comes back when you close what was opened over it.', where: 'File panel next to the terminal' },
    { id: 'rename-open', group: 'files', text: 'Rename a file or its folder while you edit it; what you typed stays.', where: 'Files tab of a project, right-click a file', key: 'file-menu' },
    { id: 'diagrams', group: 'files', text: 'Mermaid diagrams are drawn in the preview of a Markdown file and in the message history.', where: 'Preview of a Markdown file' },
    { id: 'front-matter', group: 'files', text: 'The block at the top of a memory, skill or agent file is shown as a small table.', where: 'Preview of a Markdown file, on the Agent Files tab for example', show: 'memory' },
    { id: 'read-only', group: 'files', text: 'A file that is not UTF-8 opens read only, so that saving cannot damage it.', where: 'Every editor' },

    { id: 'changes', group: 'git', text: 'Read all changes of a repository below each other, in the colors of the language and with the changed words marked.', where: 'Git tab of a project, Changes', show: 'git-changes' },
    { id: 'split', group: 'git', text: 'Show a change side by side or in one column.', where: 'Git tab of a project, Changes', show: 'git-changes' },
    { id: 'change-keys', group: 'git', text: 'Go from change to change with the keyboard.', where: 'Git tab of a project, Changes', key: 'next-change', show: 'git-changes' },
    { id: 'reviewed', group: 'git', text: 'Mark a file as reviewed; the mark goes when the file changes again.', where: 'Git tab of a project, Changes', key: 'reviewed', show: 'git-changes' },
    { id: 'open-line', group: 'git', text: 'Open a file at the line of a change.', where: 'Click a line number in Changes', key: 'open-change', show: 'git-changes' },
    { id: 'commit-graph', group: 'git', text: 'See the commits of a repository as a graph, with branches, tags and stashes.', where: 'History in the terminal header, or in the Git tab of a project', show: 'action:git' },
    { id: 'compare', group: 'git', text: 'Compare two commits.', where: 'Git history: click one, then Ctrl+click the other (Cmd on a Mac)', show: 'action:git' },
    { id: 'gitignore', group: 'git', text: 'Add a new file to .gitignore.', where: 'Git tab of a project, Changes, at a new file', show: 'git-changes' },

    { id: 'search-all', group: 'history', text: 'Search finds words anywhere in a conversation, in any order.', where: 'The search box over the list of sessions', show: 'search' },
    { id: 'search-place', group: 'history', text: 'A line under each session found shows the place; a click opens the messages there.', where: 'The search box over the list of sessions', show: 'search' },
    { id: 'search-id', group: 'history', text: 'Find a session by the start of its ID, or by a pull request it names, such as #123.', where: 'The search box, or the quick switcher', show: 'search' },
    { id: 'history-find', group: 'history', text: 'Find a word in all messages of a session.', where: 'View messages on a session, Find', key: 'find', show: 'action:messages' },
    { id: 'my-messages', group: 'history', text: 'List what you wrote in a session, and go from one of your messages to the next.', where: 'View messages on a session, My messages', key: 'my-messages', show: 'action:messages' },
    { id: 'copy-message', group: 'history', text: 'Copy a message or a block of code.', where: 'The button on it, in the message history', show: 'action:messages' },
    { id: 'export', group: 'history', text: 'Save a conversation, or the part you selected, as a Markdown file.', where: 'View messages on a session, Export', show: 'action:messages' },
    { id: 'agents', group: 'history', text: 'Open the conversation of an agent from the place where it was started.', where: 'The link at an agent call, in the message history', show: 'action:messages' },
    { id: 'step-times', group: 'history', text: 'See how long a step took and how many tokens it used.', where: 'The time next to a message, in the message history', show: 'action:messages' },

    { id: 'moved-folder', group: 'projects', text: 'A project whose folder was moved or deleted says so.', where: 'Overview of the project' },
    { id: 'remove-project', group: 'projects', text: 'The question before a project is removed names what goes with it.', where: 'Right-click a project, Remove project…' },
    { id: 'plan-windows', group: 'projects', text: 'A plan item or todo ticked in one window is ticked in the others too.', where: 'Overview and Plan tab of a project' },
    { id: 'after-sleep', group: 'projects', text: 'A scheduled run that was missed while the computer slept can run after it wakes.', where: 'Scheduled task, Catch up on missed runs' },
    { id: 'schedule-failed', group: 'projects', text: 'A scheduled task that did not start is named in a notice, with the reason.', where: 'Happens by itself' },
    { id: 'task-stop', group: 'projects', text: 'A running task can be stopped also when tasks.json has an error or no longer names it.', where: 'The task button on a folder' },

    { id: 'notify', group: 'notifications', text: 'Get a system notification when a session needs you, and click it to go there.', where: 'Settings: Notify When a Session Needs You. It is off at first', show: 'setting:sv-notifyNeedsYou' },
    { id: 'notify-finished', group: 'notifications', text: 'Get a system notification when a session has finished.', where: 'Settings: Notify When a Session Finishes. It is off at first', show: 'setting:sv-notifyFinished' },
    { id: 'taskbar', group: 'notifications', text: 'The taskbar button shows how many sessions need you.', where: 'Settings: Count on the Taskbar Button', show: 'setting:sv-taskbarCount' },
    { id: 'sooner', group: 'notifications', text: 'The marks for working and waiting come from Claude Code itself, and no longer seconds late.', where: 'The rows of the sessions' },
    { id: 'mute-windows', group: 'notifications', text: 'A session you mute in one window is mute in the others too.', where: 'The speaker in its row, while the voice is on' },
  ] },
];

if (typeof module !== 'undefined' && module.exports) module.exports = { HELP_NEWS, HELP_NEWS_GROUPS };
