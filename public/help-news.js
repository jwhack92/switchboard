// What is new, as Help shows it (help-view.js). Newest first: a new batch goes on
// top of the list, and the dot at the Help button comes back for whoever has not
// seen its entries. The dot goes by `id`, so an entry keeps its id for good.
//
//   text   one plain sentence: what one can do now, no praise
//   where  where to find it
//   key    the id of its key in keyboard-keys.js, if it has one
//   show   what "Show me" opens, if it can: a place of help-view.js (SHOW),
//          'action:<id>' of the quick switcher (switcher-actions.js), or
//          'setting:<element>' of the global settings
//
// At most 14 entries to a group of a batch, the useful ones first, and nothing that was only
// repaired. test/help-news.test.js checks the form, and that every key and place
// is there.

const HELP_NEWS_GROUPS = [
  { id: 'sessions', title: 'Sessions' },
  { id: 'terminal', title: 'In the terminal' },
  { id: 'files', title: 'Files' },
  { id: 'git', title: 'Git' },
  { id: 'search', title: 'Search' },
  { id: 'alerts', title: 'Alerts' },
  { id: 'keyboard', title: 'Keyboard' },
  { id: 'safety', title: 'Speed and safety' },
];

const HELP_NEWS = [
  { title: '22 December 2026, 20:00', entries: [
    { id: 'folder-stop', group: 'sessions', text: 'Stop all sessions of a folder at once, after one question that names them.', where: 'Stop all sessions, in the menu of a folder' },
    { id: 'context-end', group: 'sessions', text: 'See how full the context of a stopped session was, before you go on with it.', where: 'The details, when the pointer rests on a session that does not run' },
    { id: 'folder-unarchive', group: 'sessions', text: 'Bring all archived sessions of a folder back into the list.', where: 'Unarchive all sessions, in the menu of a folder, with the filter Archived in the View menu' },
    { id: 'model', group: 'sessions', text: 'See the model and the effort of a session, and change them with a click, also while it works.', where: 'The button in the terminal header, and More in the menu of a session' },
    { id: 'row-card', group: 'sessions', text: 'See where a session works when it went into another folder, and how much memory its programs use.', where: 'The card beside its row: rest the pointer on the row' },
    { id: 'grid-all', group: 'sessions', text: 'Mark all sessions in the grid as read, with Undo, or stop them all after one question.', where: 'Over the cards of the session grid', key: 'grid' },
    { id: 'kept-terminals', group: 'terminal', text: 'Find a plain terminal with a name, a pin or a color again after a restart, as a new shell in its folder.', where: 'The bar at the top after the start. Rename and Pin are in the menu of its row' },
    { id: 'filter-turn', group: 'sessions', text: 'Turn a filter of the list round, to see all sessions but the running, the pinned or those from a schedule.', where: 'View menu: Shift+click on Running, Pinned or Today, and on From a schedule behind More', key: 'filter-turn' },
    { id: 'at-rest', group: 'safety', text: 'Keep several windows open for less processor time: one unused for a minute, or covered, stands still.', where: 'By itself, for the signs that move, such as the ring of a working session' },
    { id: 'pin-colors', group: 'sessions', text: 'Give a pinned session or a folder a color, to find it again in the list, the grid and the quick switcher.', where: 'Color, under More in the menu of a pinned session, and in the menu of a folder' },
    { id: 'line-height', group: 'terminal', text: 'Put more space between the lines of the terminals.', where: 'Terminal line height, in Global settings', show: 'setting:sv-terminal-line-height' },
    { id: 'parts', group: 'keyboard', text: 'Go from the terminal to the list of sessions and back with one key.', where: 'It goes through the file panel too, when that is open', key: 'parts' },
    { id: 'full-screen', group: 'keyboard', text: 'Switch to full screen while the keyboard is in a terminal too.', where: 'Under Keys in Global settings, None leaves F11 to the program', key: 'full-screen' },
  ] },
  { title: '22 December 2026', entries: [
    { id: 'switcher', group: 'sessions', text: 'Go to any session, start one in any folder, or run an action such as Rename, by typing a part of its name.', where: 'Quick switcher, in the View menu', key: 'switcher', show: 'switcher' },
    { id: 'older', group: 'sessions', text: 'See what runs, needs you or is pinned, with all other sessions by folder behind one line.', where: 'Older, at the end of the list of sessions' },
    { id: 'tidy', group: 'sessions', text: 'Archive or delete many old sessions at a time, sorted by last use or size, with a filter for those of no use.', where: 'More in the View menu, Tidy up sessions', show: 'action:tidy' },
    { id: 'cloud', group: 'sessions', text: 'Start a cloud session of Claude Code, and open, attach to or take over those you have.', where: 'New cloud session, beside the +. More in the View menu, Cloud sessions', show: 'action:cloud' },
    { id: 'start-field', group: 'sessions', text: 'Start a session by typing what it is to do, with the folder beside it.', where: 'New session with a first message, beside the +. Alt+Enter leaves the text unsent', key: 'start', show: 'action:start' },
    { id: 'message-all', group: 'sessions', text: 'Send one message to all running sessions, each when it can take it: not into an open question or a line half written.', where: 'Message all sessions, beside the +', key: 'message-all', show: 'action:message-all' },
    { id: 'one-row', group: 'sessions', text: 'See work that went on after /clear or a handoff as one row, with its earlier sessions to read.', where: 'The small number in the row, and All parts, under More in its menu' },
    { id: 'list-views', group: 'sessions', text: 'Group the list by folder, by state or not at all, and order it by last use, by name or by hand.', where: 'Group and order, in the View menu. Closed, the sidebar shows a sign for each open session' },
    { id: 'folder-groups', group: 'sessions', text: 'Put folders that belong together under one name, and fold, move or find them by it.', where: 'Group… in the menu of a folder, or drag a folder onto another one' },
    { id: 'paste-picture', group: 'terminal', text: 'Paste a screenshot or copied files into a session.', where: 'In the terminal', key: 'terminal-paste' },
    { id: 'commands', group: 'terminal', text: 'Click a command that Claude suggests to put it at the prompt, where Enter runs it.', where: 'The link in the terminal, or Put at the prompt in the message history' },
    { id: 'prompts', group: 'sessions', text: 'Keep texts you use often, and put one, or a command, a skill or an agent, at the prompt of a session.', where: 'Saved prompts in the status bar', key: 'prompts', show: 'action:edit-prompts' },
    { id: 'next-messages', group: 'sessions', text: 'Write several messages for one session; each goes when the turn before it has ended.', where: 'More in the terminal header, or the menu of a session', show: 'action:next' },
    { id: 'restore', group: 'sessions', text: 'Reopen the sessions of the last run, or save the ones you need every day as a set and start it with one click.', where: 'A bar at the top after the start. Start sets, beside the +', show: 'action:start-sets' },
    { id: 'remote', group: 'sessions', text: 'See which sessions have Remote Control on, and open the page of one.', where: 'The mark in its row, and More in its menu' },
    { id: 'messages', group: 'sessions', text: 'Read a conversation without starting it, copy from it, list what you wrote, and save it as a Markdown file.', where: 'Message history on a session', key: 'my-messages', show: 'action:messages' },
    { id: 'terminal-menu', group: 'terminal', text: 'Copy, paste, search or open what is under the pointer from a menu in the terminal.', where: 'Right click in a terminal', key: 'terminal-menu' },
    { id: 'keep-copy', group: 'sessions', text: 'Keep a pinned session after Claude Code has deleted it: read its copy, or put it back.', where: 'More in the menu of a session. Settings: Space for copies of sessions', show: 'setting:sv-keep-copies' },
    { id: 'tasks', group: 'sessions', text: 'See how far a session is with its own list of tasks, and which one it works on.', where: 'The count in the terminal header, the card beside the row, and the cards of the grid' },
    { id: 'agents', group: 'sessions', text: 'See what each agent of a session does, also after its turn is over, which hang or failed, and what they answered.', where: 'More in the terminal header, and in the menu of a session', key: 'agents', show: 'action:agents' },
    { id: 'agents-behind', group: 'sessions', text: 'See when agents or shells go on after the turn of a session is over, and which.', where: 'The row of the session, and the card beside it' },
    { id: 'processes', group: 'safety', text: 'See how much memory and CPU each running session uses, and stop one there.', where: 'Processes in the status bar', show: 'action:processes' },

    { id: 'file-links', group: 'files', text: 'Open a file named in a terminal, a message or a note with a click, next to the terminal and in tabs.', where: 'File names in a terminal, a message, a plan or a preview' },
    { id: 'complete-paths', group: 'files', text: 'Type @ to pick a file or folder by a few letters, and / at the start to pick a command or skill.', where: 'New session field, first message, saved prompts, Next messages; @ also in Message all sessions' },
    { id: 'folder', group: 'files', text: 'Look through the folder of a session next to its terminal, and find files by name or words in all of them.', where: 'Files in the terminal header, and the Files tab of a project', show: 'folder' },
    { id: 'session-files', group: 'files', text: 'See which files a session and its agents changed or read, and what its last turn changed.', where: 'Changed files in the terminal header', show: 'action:files' },
    { id: 'reading-size', group: 'files', text: 'Make the text of files, previews and messages larger or smaller, on its own.', where: 'With the pointer over it, or in Settings: Text size in files and messages', key: 'reading-size', show: 'setting:sv-reading-size' },
    { id: 'light', group: 'files', text: 'Use the app in light colors, or as the system is set.', where: 'Settings: Look', show: 'setting:sv-look' },
    { id: 'open-outside', group: 'files', text: 'Go on with a file in your editor, at the line in view.', where: 'Open… beside a file, and in the changes of the Git tab' },
    { id: 'files-by-hand', group: 'files', text: 'Make, rename and move files and folders, copy some in, put one in the recycle bin, and undo a move.', where: 'Files tab of a project: keys, menu, or drag', key: 'file-rename' },
    { id: 'session-work', group: 'files', text: 'See what a session left behind: its commits, open files, pull requests and tasks, and copy it as text.', where: 'More in the terminal header, and in the menu of a session', show: 'action:work' },
    { id: 'replace-files', group: 'files', text: 'Replace a word in all files of a folder, or in one, with the new text shown beside the old one, and undo it.', where: 'The arrows beside the find field over a list of files', key: 'replace-open', show: 'folder' },
    { id: 'symbols', group: 'files', text: 'Go to a function, class or heading of an open file by typing a part of its name.', where: 'The button beside Find over a file', key: 'go-to-symbol' },
    { id: 'diagrams', group: 'files', text: 'See Mermaid diagrams as drawings.', where: 'Preview of a Markdown file, and the message history' },

    { id: 'changes', group: 'git', text: 'Read all changes of a repository below each other or side by side, with the changed words marked.', where: 'Git tab of a project, Changes', key: 'next-change', show: 'git-changes' },
    { id: 'edit-change', group: 'git', text: 'Correct a line where you see it in a diff, and take back one change with Undo.', where: 'Edit beside a file in the Git tab of a project, Changes', key: 'edit-change', show: 'git-changes' },
    { id: 'changed-by', group: 'git', text: 'See which session changed each file, and list the changes by session or as a tree of folders.', where: 'Git tab of a project, Changes', show: 'git-changes' },
    { id: 'reviewed', group: 'git', text: 'Mark a file as reviewed; the mark goes when the file changes again.', where: 'Git tab of a project, Changes', key: 'reviewed', show: 'git-changes' },
    { id: 'attempts', group: 'git', text: 'Let two to four sessions try one task, each in a worktree of its own, compare them, and keep the best.', where: 'Several attempts…, beside New session in the menus of a folder', show: 'action:attempts' },
    { id: 'worktrees', group: 'git', text: 'See what each worktree still holds, start a session in one, make a new one, or remove one without losing work.', where: 'Git tab of a project, Worktrees', show: 'git-worktrees' },
    { id: 'commit-staged', group: 'git', text: 'Stage files, commit them, and take changes back; what a file held goes to the recycle bin.', where: 'Git tab of a project, Changes: below the list, and the menu of a file', key: 'commit-staged', show: 'git-changes' },
    { id: 'merge-into', group: 'git', text: 'Merge the branches of your sessions: see first what comes and whether it fits, and undo it afterwards.', where: 'Git tab of a project, Worktrees: Merge into…, and the menu of a worktree in the list of sessions', show: 'git-worktrees' },
    { id: 'commit-graph', group: 'git', text: 'See the commits as a graph with branches and tags, and compare two of them.', where: 'History in the terminal header, or in the Git tab of a project', show: 'action:git' },

    { id: 'search-all', group: 'search', text: 'Find words anywhere in your conversations, in any order, and click the line found to read on from there.', where: 'The search box over the list of sessions', show: 'search' },
    { id: 'search-best', group: 'search', text: 'Search for a folder, a day such as 14 March, or a word with a typing error, and see the best match first.', where: 'The search box over the list of sessions, and the quick switcher', show: 'search' },
    { id: 'search-id', group: 'search', text: 'Find a session by the start of its ID, or by a pull request it names, such as #123.', where: 'The same search box, and the quick switcher', show: 'search' },

    { id: 'notify', group: 'alerts', text: 'Get a system notification when a session needs you or has finished, and click it to go there.', where: 'Settings: Notify when a session needs you. It is off at first', show: 'setting:sv-notifyNeedsYou' },
    { id: 'answers', group: 'alerts', text: 'Read what each waiting session asks, in one list, and answer there without opening it.', where: 'Needs you, in the View menu, or the count in the status bar. In the grid the answers are on the card', key: 'answers', show: 'action:waiting' },
    { id: 'aside', group: 'alerts', text: 'Set a session aside whose question can wait: until a time, or until it does something new.', where: 'Set aside, in the menu of a session' },
    { id: 'away', group: 'alerts', text: 'See what each session did since you last looked at it: waiting, failed, done or still working.', where: 'Since you were away, in the View menu, or a line in the status bar when you come back', key: 'away', show: 'action:away' },
    { id: 'taskbar', group: 'alerts', text: 'See on the taskbar button how many sessions need you.', where: 'Settings: Count on the taskbar button', show: 'setting:sv-taskbarCount' },

    { id: 'plan-use', group: 'alerts', text: 'See if your plan lasts and which sessions use it, and let those that met a limit go on after it.', where: 'Click the usage in the status bar', show: 'action:plan-use' },

    { id: 'after-limit', group: 'alerts', text: 'Continue the sessions a usage limit stopped, all at once or by themselves when it is over.', where: 'The notice when the limit is over, the menu of a session, and Settings. By itself is off at first', show: 'setting:sv-go-on-after-limit' },
    { id: 'pull-checks', group: 'alerts', text: 'See at a session if checks of its pull request failed, or if it was merged, and ask the session to repair it.', where: 'Settings: State of pull requests. It is off at first, and needs gh, the program of GitHub', show: 'setting:sv-pullChecks' },

    { id: 'everywhere', group: 'keyboard', text: 'Come from any program to the next session that needs you, with a key you choose or an icon beside the clock.', where: 'Settings: From other programs. Both are off at first', show: 'setting:sv-everywhereKey' },
    { id: 'next-waiting', group: 'keyboard', text: 'Go straight to the next session that needs you, then to those that finished and are not read.', where: 'The key, in any view. The longest wait comes first', key: 'next-waiting' },
    { id: 'back', group: 'keyboard', text: 'Go back to the session or page you looked at before, and forward again.', where: 'The side buttons of the mouse, or More in the View menu', key: 'back' },
    { id: 'word-jump', group: 'keyboard', text: 'Go word by word in a terminal; the keys for the previous and next session there are now the ones with Up and Down.', where: 'In the terminal, on Windows and Linux', key: 'left-right' },
    { id: 'all-keys', group: 'keyboard', text: 'Look up any key, and use every list, menu and dialog without the mouse.', where: 'Help, All keys', key: 'help-keys', show: 'keys' },
    { id: 'own-keys', group: 'keyboard', text: 'Give the actions of the app the keys you want, or none.', where: 'Settings: Keys of the app', show: 'setting:sv-keys' },

    { id: 'quit', group: 'safety', text: 'Quit without losing work: a question names the sessions still working and the text that is not saved.', where: 'Settings: Ask before quitting', show: 'setting:sv-ask-quit' },
    { id: 'awake', group: 'safety', text: 'Keep the computer awake while a session works.', where: 'Settings: Keep the computer awake while a session works. It is off at first', show: 'setting:sv-keep-awake' },
    { id: 'carry', group: 'safety', text: 'Take settings, keys, saved prompts and groups to another computer in one file.', where: 'Settings: Another computer', show: 'setting:sv-carry-export' },
    { id: 'elsewhere', group: 'safety', text: 'See which sessions run in another program, and be asked before one is opened a second time.', where: 'The mark “elsewhere” or “background” in its row' },
  ] },
];

if (typeof module !== 'undefined' && module.exports) module.exports = { HELP_NEWS, HELP_NEWS_GROUPS };
