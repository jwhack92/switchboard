// What is new, as Help shows it (help-view.js). Newest first: a new batch goes on
// top of the list, and the dot at the Help button comes back for whoever has not
// seen its entries. The dot goes by `id`, so an entry keeps its id for good.
//
//   text   one plain sentence: what one can do now, no praise
//   where  where to find it
//   also   what else one would type to find it: words that text and where do not have
//   key    the id of its key in keyboard-keys.js, if it has one
//   show   what "Show me" opens, if it can: a place of help-view.js (SHOW),
//          'action:<id>' of the quick switcher (switcher-actions.js), or
//          'setting:<element>' of the global settings
//
// At most 20 entries to a group of a batch, the ones used most first, and nothing that was only
// repaired. test/help-news.test.js checks the form, and that every key and place
// is there.

const HELP_NEWS_GROUPS = [
  { id: 'sessions', title: 'Sessions' },
  { id: 'alerts', title: 'Alerts' },
  { id: 'search', title: 'Search' },
  { id: 'terminal', title: 'In the terminal' },
  { id: 'files', title: 'Files' },
  { id: 'git', title: 'Git' },
  { id: 'keyboard', title: 'Keyboard' },
  { id: 'look', title: 'Look' },
  { id: 'safety', title: 'Speed and safety' },
];

const HELP_NEWS = [
  { title: '28 December 2026, 18:00', entries: [
    { id: 'update-at-start', group: 'safety', text: 'Get new versions by themselves: npm start installs a released one before Switchboard opens.', where: 'A copy that runs from a source folder. Settings, Updates and data: Install a new version at each start', show: 'setting:sv-check-updates-btn', also: 'upgrade automatic autoupdate git pull merge latest' },
  ] },
  { title: '28 December 2026, 12:30', entries: [
    { id: 'waits-for-you', group: 'sessions', text: 'See which resting sessions wait for you: a yellow You on the card, and how many of them beside the gear.', where: 'The Sessions list, Active, with Descriptions by Haiku on. A click on the number opens the next one, and then it does not count any more', also: 'turn step idle time decide' },
  ] },
  { title: '27 December 2026, 23:30', entries: [
    { id: 'active-groups', group: 'sessions', text: 'See the sessions of one project together on top, under one header with + for a new one and the menu of the project.', where: 'The Sessions list, Active. Drag a header, or press the key on it, to move the whole project', key: 'list-move', also: 'group grouped box same folder headers cards order worktree' },
  ] },
  { title: '27 December 2026, 19:30', entries: [
    { id: 'changes-page', group: 'git', text: 'See all that is not committed, in every folder of your sessions, and review, stage and commit it in one place.', where: 'The Changes icon over the list. Review opens it too, and no longer asks for a project', show: 'git-changes', also: 'uncommitted diff worktree repository discard dirty' },
    { id: 'projects-overview', group: 'sessions', text: 'See all projects at once: what waits for you, what runs, and where each one stands.', where: 'Projects, second among the tabs over the list. A click opens the page of a project, and + starts a session there', also: 'overview dashboard folders progress', show: 'action:projects' },
    { id: 'notes-page', group: 'files', text: 'See memory files, plans, handoffs and your own notes in one list, the one that changed last on top.', where: 'Notes, the tab with the notebook. The buttons over its list show one kind alone, and are kept', key: 'note-row', show: 'notes', also: 'agent recent newest project claude.md knowledge' },
    { id: 'links-blue', group: 'terminal', text: 'See which names in a terminal open something: they are blue, whoever wrote them.', where: 'File and folder names in a terminal. Text that has a color of its own keeps it, as in a diff', also: 'link click path underline' },
  ] },
  { title: '27 December 2026, 14:00', entries: [
    { id: 'folder-page', group: 'sessions', text: 'Open the page of a project: where it stands, its sessions, and a field that starts a new one there.', where: 'Click the name of the project over its cards, or Open project page in the menu of a folder', also: 'overview summary done next status dashboard' },
    { id: 'folders-30-days', group: 'sessions', text: 'Find every folder of the last 30 days in the list; temporary ones and older ones are at its end.', where: 'The Sessions list, All. A star keeps a folder there for good', also: 'tidy hide unused week recent scratch' },
    { id: 'names-in-folder', group: 'files', text: 'Open a file by its bare name when the text beside it says the folder; an Excel or Word file opens in its program.', where: 'File names in a terminal, a message or a note', also: 'link click xlsx docx report spaces' },
    { id: 'folder-up', group: 'files', text: 'Go up from the folder of a session, as far as the drive, and back to its folder with one click.', where: 'Files in the terminal header: the arrow up, the row .. and the house in front of the path', key: 'file-up', show: 'folder', also: 'parent directory above navigate home explorer' },
    { id: 'folder-path', group: 'files', text: 'Type or paste a path to go to a folder or file, or click any part of the path to go there.', where: 'Files in the terminal header: click beside the path', key: 'file-path', show: 'folder', also: 'address bar breadcrumb location directory' },
    { id: 'folder-sort', group: 'files', text: 'Sort the files beside a terminal by name, date or size; what changes on disk appears by itself.', where: 'Files in the terminal header: Name, Changed and Size over the list', show: 'folder', also: 'order latest modified biggest columns refresh' },
    { id: 'folder-by-hand', group: 'files', text: 'Make, rename and delete files beside a terminal, and start a session in any folder you see there.', where: 'Files in the terminal header: right click on a row, or below the rows', key: 'file-menu', show: 'folder', also: 'create trash recycle bin context' },
    { id: 'folder-outside', group: 'files', text: 'Open a workbook or another file without a preview in its own program with one click in the list.', where: 'Files in the terminal header', show: 'folder', also: 'excel word default application xlsx docx' },
  ] },
  { title: '25 December 2026, 08:30', entries: [
    { id: 'workflow-page', group: 'sessions', text: 'See what a workflow is for, how each of its phases goes and what came out, and go from there to each agent.', where: 'Click a workflow on the card of its session, or its name on the Agents page', also: 'progress result log error subagents overview dig details' },
    { id: 'planned-agents', group: 'sessions', text: 'See how far a workflow really is: the bar runs to the number of agents its session says it will start.', where: 'The card of the session. The session says it with plannedAgents in the args of the workflow', also: 'total progress percent almost done' },
  ] },
  { title: '25 December 2026, 02:00', entries: [
    { id: 'card-texts', group: 'sessions', text: 'Read on each card where the session stands, what it does now and what comes next, in two or three plain lines.', where: 'The Sessions list, Active. Settings: Write where each session stands', show: 'setting:sv-card-texts', also: 'haiku summary description model cost price tokens overview off' },
    { id: 'card-texts-cost', group: 'sessions', text: 'See in the View menu what the descriptions on the cards cost today, and turn them on or off there.', where: 'View, above the Sessions list: Descriptions by Haiku', show: 'setting:sv-card-texts', also: 'sonnet live price money spend usage tokens switch' },
    { id: 'project-colors', group: 'sessions', text: 'Give a project one of 16 colors, or any other, and see by the color of its cards what belongs to it.', where: 'Project color, under More in the menu of a session, or Color in that of its folder', also: 'band distinguish tell apart hue palette colour' },
    { id: 'compacts-at', group: 'sessions', text: 'See how near a session is to the point where it compacts itself, not only to the whole window of the model.', where: 'The cards, the terminal header, and Details in the menu of a session', also: 'context autocompact limit 1M full' },
    { id: 'ask', group: 'search', text: 'Ask your notes a question: those that match come first, then a short reply with the lines it is from.', where: 'Ask, beside the search of the Notes. Which folder is asked is in Settings: Ask the knowledge base', key: 'ask', show: 'action:ask', also: 'wiki claude haiku documentation explain follow-up' },
  ] },
  { title: '24 December 2026, 21:00', entries: [
    { id: 'list-view', group: 'sessions', text: 'See much more of what runs in Active, and find any other session in All: two buttons beside the search.', where: 'Beside the search of the Sessions list. A search shows All by itself, and Esc goes back', key: 'list-view', also: 'detail mode workflow progress bar tokens agents cards compact' },
  ] },
  { title: '24 December 2026, 03:00', entries: [
    { id: 'file-folder', group: 'files', text: 'Import from the folder you last exported to: the dialog for a file opens where the last one was, also after a restart.', where: 'Settings: Import from a file. Also in the saved prompts, and for the export of a message history', show: 'setting:sv-carry-export', also: 'directory downloads save open location remember' },
  ] },
  { title: '23 December 2026, 22:00', entries: [
    { id: 'active-top', group: 'sessions', text: 'Keep the sessions you work with on top of the list, as cards that say what each is at; a search finds all others.', where: 'The Sessions list. View menu, Group and order, Active sessions on top turns it off', also: 'only filter focus pinned workflow agents context summary' },
  ] },
  { title: '23 December 2026, 20:00', entries: [
    { id: 'calm-pages', group: 'look', text: 'See twice as many plans and memory files at once, and read a page again with F5 without losing your place.', where: 'Notes, Stats and the message history. Refresh is also in the menu … of a page', key: 'page-refresh', also: 'reload update new messages calm short list' },
    { id: 'calm-grid', group: 'sessions', text: 'See at once which card of the session grid needs you, and go to it with one click when it is out of view.', where: 'Session grid, in the View menu. The arrows on a card show it alone, and Grid leads back', key: 'grid', show: 'action:grid', also: 'overview tile enlarge maximize waiting' },
    { id: 'moved', group: 'look', text: 'Miss something that was there last week: one short list says where each thing is now.', where: 'Where is it now?, at the top of Help. The quick switcher and the search in the settings know the old names too', show: 'moved', also: 'moved gone missing renamed find changed elsewhere button menu' },
    { id: 'many-sessions', group: 'safety', text: 'Find a session by its name without waiting while twenty others work: the first rows are there at once.', where: 'Quick switcher', key: 'switcher', also: 'fast slow busy performance speed lag' },
    { id: 'notice-type-on', group: 'files', text: 'Go on typing at once after you have chosen what becomes of a file that changed on disk while you edited it.', where: 'The bar over the text: Load the file, Keep my text or Save my text', also: 'keyboard conflict newer overwrite notice' },
  ] },
  { title: '23 December 2026, 18:00', entries: [
    { id: 'answer-to', group: 'terminal', text: 'Give the last answer of a session to another one, or start one with it: one plans, another builds.', where: 'Right click in the terminal: Take its last answer to', key: 'terminal-menu', also: 'plan copy hand over pass forward compare result' },
    { id: 'reviewed-by', group: 'git', text: 'Have what a session changed reviewed by any other session: the files go to its prompt, and you send it.', where: 'Changed files in the terminal header: Have it reviewed by', show: 'action:files', also: 'second opinion check critic feedback' },
    { id: 'lines-to-other', group: 'files', text: 'Give the file beside a terminal, with what you selected in it, to any other session.', where: 'The menu … over the file, and that of its tab: Put at the prompt of', also: 'path reference mention tell line' },
    { id: 'undo-later', group: 'safety', text: 'Take back a slip also later: a deleted scheduled task, a new name, a move, an archive.', where: 'Undo in the status bar, or type undo in the quick switcher', key: 'switcher', also: 'restore revert mistake labels bookmark drag' },
    { id: 'calm-panel', group: 'git', text: 'See less at once in the Git tab and in files: what is rare is in the menu … of each page.', where: 'Git tab of a project, and a file or a diff beside the terminal: …', key: 'git-refresh', show: 'git-changes', also: 'refresh reload clean up open outside' },
  ] },
  { title: '23 December 2026, 17:00', entries: [
    { id: 'take-back', group: 'terminal', text: 'Take a message that went to the wrong session to the right one: the turn it began is stopped, and you send it there.', where: 'Right click in the terminal it went to: Stop, and take my last message to', key: 'terminal-menu', also: 'mistake move undo unsend other resend' },
    { id: 'continue-failed', group: 'alerts', text: 'Tell all sessions whose turn failed to go on, with one click, after sleep or without network.', where: 'Continue the ones that failed, over the list of Since you were away', key: 'away', show: 'action:away', also: 'error connection retry overloaded resume offline' },
    { id: 'left-off', group: 'terminal', text: 'Go back to the last line you saw in a session that printed a lot while you were away.', where: 'Right click in the terminal: Scroll to where you left off', key: 'terminal-menu', also: 'position place reading unread lines' },
  ] },
  { title: '23 December 2026, 15:00', entries: [
    { id: 'tell-line', group: 'git', text: 'Tell a session which line of its changes is wrong: the file and the line go to its prompt, and you write the rest.', where: 'Git tab of a project, Changes: right click on the line, or on what you selected. Also in the menu … of the file', show: 'git-changes', also: 'comment feedback review fix correct mention' },
    { id: 'ended-files', group: 'sessions', text: 'See which sessions that have ended left files that are not committed.', where: 'Processes in the status bar: Files not committed of ended sessions', show: 'action:processes', also: 'morning yesterday forgotten uncommitted' },
    { id: 'stop-undo', group: 'sessions', text: 'Stop a session that rests at an empty prompt with one click, and take it back with Undo.', where: 'Stop, wherever it is. One that works, asks or has text at its prompt is still asked about first', also: 'end close finished evening resume' },
  ] },
  { title: '23 December 2026, 13:00', entries: [
    { id: 'start-again', group: 'sessions', text: 'Do the same again as last week: start a new session with the first message of an old one.', where: 'New session with its first message…, under More in the menu of a session', also: 'repeat redo rerun reuse copy prompt duplicate' },
    { id: 'file-sessions', group: 'files', text: 'Find who changed a file, also long ago or in another worktree, and read on at that change in the message history.', where: 'Sessions that changed it…, in the menu of a file beside the terminal and in the Files tab of a project', also: 'blame author commit' },
    { id: 'search-weekday', group: 'search', text: 'Find what you did on a day of the week: type Tuesday, alone or with other words.', where: 'The search box over the list of sessions, and the quick switcher', show: 'search', also: 'date monday friday yesterday' },
  ] },
  { title: '23 December 2026, 12:00', entries: [
    { id: 'whole-answer', group: 'alerts', text: 'Read the whole last answer of each finished session in one list, without going to the sessions.', where: 'Whole answer, at each session in Since you were away', key: 'away', show: 'action:away', also: 'full unread expand summary catch up' },
    { id: 'keep-claude', group: 'terminal', text: 'Put a decision from an answer at the end of CLAUDE.md, for all later sessions of the folder; you read it and save it.', where: 'Select it in the terminal, then right click: Keep in, CLAUDE.md of this folder', key: 'terminal-menu', also: 'memory rule instructions remember agent' },
    { id: 'keep-todos', group: 'terminal', text: 'Put the open points of an answer into the todos of the project, each point as one.', where: 'Select them in the terminal, then right click: Keep in, Todos of the project', key: 'terminal-menu', also: 'tomorrow later task list next steps' },
    { id: 'calm-settings', group: 'look', text: 'Change a setting without Save: each counts and is kept as you make it, and Undo takes the last one back.', where: 'The gear over the list of sessions. The rare ones are under More in each group, and the search finds all of them', show: 'settings', also: 'preferences options find reset default short' },
    { id: 'calm-menus', group: 'keyboard', text: 'Use every menu in one order, with what stops or deletes at its end, and type a letter to go to an entry.', where: 'A right click on a session, a folder, a project, a file or in a terminal. What is rare is under More', key: 'submenu', also: 'context short tidy place' },
  ] },
  { title: '23 December 2026, 11:00', entries: [
    { id: 'last-tests', group: 'sessions', text: 'See which tests a session ran last, how they ended, and how many files it edited since.', where: 'Last tests in Details, in the menu of a session and in that of the terminal header', also: 'claim pass verify proof true' },
    { id: 'shared-go', group: 'sessions', text: 'Go to the other session that changed the same file, with a click on its name.', where: 'Shared files in Details, in the menu of a session and in that of the terminal header', also: 'conflict overlap both collide' },
    { id: 'lines-to-prompt', group: 'files', text: 'Put the file beside a terminal at its prompt, with the numbers of the lines you selected.', where: 'The menu … over the file, and that of its tab: Put at the prompt', also: 'path reference mention tell line' },
  ] },
  { title: '23 December 2026, 08:00', entries: [
    { id: 'asked-last', group: 'sessions', text: 'See what you asked a session last, what it said, and what it does right now and for how long.', where: 'Details, in the menu of a session and in that of the terminal header', also: 'stuck hang frozen working on topic remember' },
    { id: 'not-sent', group: 'alerts', text: 'See in the list when a message stands at the prompt of a session and was never sent.', where: 'By itself: “not sent” in the row, until you look at the session', also: 'draft unsent forgotten typed enter' },
    { id: 'new-terminal', group: 'terminal', text: 'Put a command that Claude shows into a new terminal in the folder of the session, where Enter runs it.', where: 'Select it, then right click: Put into a new terminal', key: 'terminal-menu', also: 'shell execute copy bash powershell' },
  ] },
  { title: '22 December 2026, 22:00', entries: [
    { id: 'limit-why', group: 'alerts', text: 'See what used a limit of your plan: the sessions by their share, hour by hour, and how much was not from this computer.', where: 'Click the usage in the status bar, then What used it on a limit. Settings: Note when a limit rises fast', show: 'action:plan-use', also: 'quota expensive jump tokens cost why spent agents week' },
    { id: 'answer-box', group: 'alerts', text: 'Answer what waits in a small window over any program, one session after the other, without leaving your work.', where: 'Settings: Key for a small answer window. It is off at first. Also in the menu of the icon beside the clock', show: 'setting:sv-answerKey', also: 'global hotkey reply question popup' },
    { id: 'knowledge', group: 'files', text: 'Read your own folders of notes, and the handoffs of your sessions, beside the memory files, with links you can follow.', where: 'Notes: Knowledge and Handoffs. Choose the folders under Knowledge folders in Global settings', key: 'note-row', show: 'setting:sv-knowledge', also: 'markdown wiki obsidian vault backlinks documentation' },
    { id: 'note-graph', group: 'files', text: 'See your notes and the links between them as a picture, or as a list.', where: 'Notes: the button beside the search', key: 'graph-dot', also: 'map network connections orphan' },
    { id: 'search-also', group: 'search', text: 'Find your knowledge folders and your sessions with one search: what matches of the other kind stands above the list.', where: 'The search box over the Sessions list and the Notes', also: 'memory both together' },
    { id: 'pull-make', group: 'git', text: 'Make a pull request on GitHub for the branch of a session: see first what goes and what is pushed.', where: 'Git tab of a project, Changes, and More in the menu of a session. It needs gh, the program of GitHub', show: 'git-changes', also: 'pr push publish draft' },
    { id: 'pull-log', group: 'git', text: 'Read what a failed check of a pull request said, and hand that part of its log to the session.', where: 'Show the log, in the menu of a pull request whose check failed', show: 'setting:sv-pullChecks', also: 'ci actions build error repair' },
    { id: 'bring-in', group: 'git', text: 'See how far a branch is behind the main one, and bring the main branch in, for one worktree or several at once.', where: 'Git tab of a project, Changes and Worktrees, Work of this session, and More in the menu of a session', show: 'git-worktrees', also: 'fetch pull update sync catch up rebase conflict outdated' },
    { id: 'merge-several', group: 'git', text: 'Merge several branches into one, one after the other, and see at the end what became of each.', where: 'Git tab of a project, Worktrees: choose them in the list, then Merge… above it', show: 'git-worktrees', also: 'queue batch land together' },
    { id: 'worktree-pull', group: 'git', text: 'See the pull request of a worktree and what its checks said, also when its session has ended.', where: 'Git tab of a project, Worktrees, beside the branch', show: 'git-worktrees', also: 'pr github ci merged' },
    { id: 'keep-running', group: 'safety', text: 'Let sessions go on when Switchboard is closed, is updated or crashes, and find them again at the next start.', where: 'Settings: Keep sessions running when Switchboard closes. It is off at first', show: 'setting:sv-keep-running', also: 'stays background survive persist exit update restart crash' },
  ] },
  { title: '22 December 2026, 20:00', entries: [
    { id: 'model', group: 'sessions', text: 'See the model and the effort of a session, and change them with a click; while it works, from its next turn on.', where: 'The button in the terminal header, and More in the menu of a session', also: 'opus sonnet haiku fable switch thinking' },
    { id: 'row-card', group: 'sessions', text: 'See where a session works when it went into another folder, and how much memory its programs use.', where: 'Details, in the menu of a session', also: 'card tooltip hover worktree branch id' },
    { id: 'pin-colors', group: 'sessions', text: 'Give a pinned session or a folder a color, to find it again in the list, the grid and the quick switcher.', where: 'Color, under More in the menu of a pinned session or a folder', also: 'colour star mark' },
    { id: 'context-end', group: 'sessions', text: 'See how full the context of a stopped session was, before you go on with it.', where: 'Details, in the menu of a session that does not run', also: 'handoff compact tokens' },
    { id: 'grid-all', group: 'sessions', text: 'Mark all sessions in the grid as read, with Undo, or stop them all after one question.', where: 'Over the cards of the session grid', key: 'grid', also: 'overview tile' },
    { id: 'folder-stop', group: 'sessions', text: 'Stop all sessions of a folder at once, after one question that names them.', where: 'Stop all sessions, in the menu of a folder', also: 'kill end' },
    { id: 'filter-turn', group: 'sessions', text: 'Turn a filter of the list round, to see all sessions but the running, the pinned or those from a schedule.', where: 'View menu: Shift+click on Running, Pinned or Today, and on From a schedule behind More', key: 'filter-turn', also: 'hide invert exclude without not' },
    { id: 'folder-unarchive', group: 'sessions', text: 'Bring all archived sessions of a folder back into the list.', where: 'Unarchive all sessions, under More in the menu of a folder, with the filter Archived in the View menu', also: 'restore' },
    { id: 'kept-terminals', group: 'terminal', text: 'Find a plain terminal with a name, a pin or a color again after a restart, as a new shell in its folder.', where: 'The bar at the top after the start. Rename and Pin are in the menu of its row', also: 'restore reopen' },
    { id: 'line-height', group: 'terminal', text: 'Put more space between the lines of the terminals.', where: 'Terminal line height, in Global settings', show: 'setting:sv-terminal-line-height', also: 'spacing font' },
    { id: 'parts', group: 'keyboard', text: 'Go from the terminal to the list of sessions and back with one key.', where: 'It goes through the file panel too, when that is open. None under Keys in Global settings leaves F6 to the program', key: 'parts', also: 'focus sidebar' },
    { id: 'full-screen', group: 'keyboard', text: 'Switch to full screen while the keyboard is in a terminal too.', where: 'Under Keys in Global settings, None leaves F11 to the program', key: 'full-screen', also: 'fullscreen maximize' },
    { id: 'keep-limit', group: 'safety', text: 'Limit the space for copies of sessions: over it the oldest go, but none that is pinned, open or the last one.', where: 'Space for copies of sessions, in Global settings', show: 'setting:sv-keep-copies', also: 'kept copy disk size full delete 2 GB' },
    { id: 'at-rest', group: 'safety', text: 'Keep several windows open for less processor time: one unused for a minute, or covered, stands still.', where: 'By itself, for the signs that move, such as the ring of a working session', also: 'performance cpu battery slow idle' },
  ] },
  { title: '22 December 2026', entries: [
    { id: 'switcher', group: 'sessions', text: 'Go to any session, start one in any folder, or run an action such as Rename, by typing a part of its name.', where: 'Quick switcher, in the View menu', key: 'switcher', show: 'switcher', also: 'search jump find open command palette' },
    { id: 'start-field', group: 'sessions', text: 'Start a session by typing what it is to do, with the folder beside it.', where: 'New session with a first message, beside the +. Alt+Enter leaves the text unsent', key: 'start', show: 'action:start', also: 'create launch prompt' },
    { id: 'older', group: 'sessions', text: 'See what runs, needs you, is not read or is pinned, with the old sessions by folder behind one line.', where: 'Older, at the end of the list of sessions. A click on a folder in which nothing runs shows its own right there. Settings: Sessions shown for each folder, and Days a session is shown', also: 'sidebar hidden closed' },
    { id: 'messages', group: 'sessions', text: 'Read a conversation without starting it, copy from it, list what you wrote, and save it as a Markdown file.', where: 'Message history on a session. Export is behind …', key: 'my-messages', show: 'action:messages', also: 'transcript log' },
    { id: 'prompts', group: 'sessions', text: 'Keep texts you use often, and put one, or a command, a skill or an agent, at the prompt of a session.', where: 'Saved prompts in the status bar', key: 'prompts', show: 'action:edit-prompts', also: 'template snippet slash' },
    { id: 'message-all', group: 'sessions', text: 'Send one message to all running sessions, each when it can take it: not into an open question or a line half written.', where: 'Message all sessions, beside the +', key: 'message-all', show: 'action:message-all', also: 'broadcast everyone' },
    { id: 'next-messages', group: 'sessions', text: 'Write several messages for one session; each goes when the turn before it has ended.', where: 'More in the terminal header, and in the menu of a session', show: 'action:next', also: 'queue later' },
    { id: 'restore', group: 'sessions', text: 'Reopen the sessions of the last run, or save the ones you need every day as a set and start it with one click.', where: 'A bar at the top after the start. Start sets, beside the +', show: 'action:start-sets', also: 'startup resume restart morning' },
    { id: 'agents', group: 'sessions', text: 'See what each agent of a session does, which hang or failed, and what they answered.', where: 'More in the terminal header, and in the menu of a session', key: 'agents', show: 'action:agents', also: 'subagent task' },
    { id: 'agents-behind', group: 'sessions', text: 'See when agents or shells go on after the turn of a session is over, and which.', where: 'The row of the session, and Details in its menu', also: 'subagent background' },
    { id: 'tasks', group: 'sessions', text: 'See how far a session is with its own list of tasks, and which one it works on.', where: 'The count in the terminal header, Details in the menu of a session, and the cards of the grid', also: 'todo progress' },
    { id: 'one-row', group: 'sessions', text: 'See work that went on after /clear or a handoff as one row, with its earlier sessions to read.', where: 'The small number in the row, and All parts, under More in its menu', also: 'compact context chain' },
    { id: 'list-views', group: 'sessions', text: 'Group the list by folder, by state or not at all, and order it by last use, by name or by hand.', where: 'Group and order, in the View menu. Closed, the sidebar shows a sign for each open session', also: 'sort collapse' },
    { id: 'folder-groups', group: 'sessions', text: 'Put folders that belong together under one name, and fold, move or find them by it.', where: 'Group…, under More in the menu of a folder, or drag a folder onto another one', also: 'project' },
    { id: 'remote', group: 'sessions', text: 'See which sessions have Remote Control on, and open the page of one.', where: 'The mark in its row, and More in its menu', also: 'phone mobile web browser' },
    { id: 'cloud', group: 'sessions', text: 'Start a cloud session of Claude Code, and open, attach to or take over those you have.', where: 'New cloud session, beside the +. More in the View menu, Cloud sessions', show: 'action:cloud', also: 'web claude.ai teleport remote' },
    { id: 'tidy', group: 'sessions', text: 'Archive or delete many old sessions at a time, sorted by last use or size, with a filter for those of no use.', where: 'More in the View menu, Tidy up sessions', show: 'action:tidy', also: 'clean remove disk space' },
    { id: 'keep-copy', group: 'sessions', text: 'Keep a pinned session after Claude Code has deleted it: read its copy, or put it back.', where: 'By itself for a pinned one, else Keep a copy, under More in its menu. Put back is in the menu of a row that has only the copy', show: 'setting:sv-keep-copies', also: 'backup cleanup 30 days transcript' },

    { id: 'answers', group: 'alerts', text: 'Read what each waiting session asks, in one list, and answer there without opening it.', where: 'Needs you, in the View menu, or the count in the status bar. In the grid the answers are on the card', key: 'answers', show: 'action:waiting', also: 'permission approve allow reject questions' },
    { id: 'notify', group: 'alerts', text: 'Get a system notification when a session needs you or has finished, and click it to go there.', where: 'Settings: Notify when a session needs you, and Notify when a session finishes. Both are off at first', show: 'setting:sv-notifyNeedsYou', also: 'notifications desktop popup toast alert' },
    { id: 'away', group: 'alerts', text: 'See what each session did since you last looked at it: waiting, failed, done or still working.', where: 'Since you were away, in the View menu, or a line in the status bar when you come back', key: 'away', show: 'action:away', also: 'summary missed' },
    { id: 'after-limit', group: 'alerts', text: 'Continue the sessions a usage limit stopped, all at once or by themselves when it is over.', where: 'The status bar when the limit is over, the menu of a session, and Settings. By itself is off at first', show: 'setting:sv-go-on-after-limit', also: 'quota resume reset' },
    { id: 'plan-use', group: 'alerts', text: 'See whether your plan lasts until it is reset, and which sessions use it.', where: 'Click the usage in the status bar. Settings: Note when a limit will be met early', show: 'action:plan-use', also: 'quota tokens cost five hours week pace' },
    { id: 'aside', group: 'alerts', text: 'Set a session aside whose question can wait: until a time, or until it does something new.', where: 'Set aside, in the menu of a session', also: 'snooze later postpone remind' },
    { id: 'pull-checks', group: 'alerts', text: 'See at a session if checks of its pull request failed, or if it was merged, and ask the session to repair it.', where: 'Settings: State of pull requests. It is off at first, and needs gh, the program of GitHub', show: 'setting:sv-pullChecks', also: 'pr ci actions review comments' },
    { id: 'taskbar', group: 'alerts', text: 'See on the taskbar button how many sessions need you.', where: 'Settings: Count on the taskbar button', show: 'setting:sv-taskbarCount', also: 'badge dock number' },

    { id: 'search-all', group: 'search', text: 'Find words anywhere in your conversations, in any order, and click the line found to read on from there.', where: 'The search box over the list of sessions. Tt, in the box while you search, looks at titles only', show: 'search', also: 'grep transcript text' },
    { id: 'search-best', group: 'search', text: 'Search for a folder, a day such as 14 March, or a word with a typing error, and see the best match first.', where: 'The search box over the list of sessions, and the quick switcher', show: 'search', also: 'date typo fuzzy rank' },
    { id: 'search-id', group: 'search', text: 'Find a session by the start of its ID, or by a pull request it names, such as #123.', where: 'The same search box, and the quick switcher', show: 'search', also: 'github' },

    { id: 'paste-picture', group: 'terminal', text: 'Paste a screenshot or copied files into a session.', where: 'In the terminal', key: 'terminal-paste', also: 'image clipboard photo drop' },
    { id: 'commands', group: 'terminal', text: 'Click a command that Claude suggests to put it at the prompt, where Enter runs it.', where: 'The link in the terminal, or Put at the prompt in the message history', also: 'shell run bash !' },
    { id: 'terminal-menu', group: 'terminal', text: 'Copy, paste, search or open what is under the pointer from a menu in the terminal.', where: 'Right click in a terminal', key: 'terminal-menu', also: 'clipboard context right-click' },

    { id: 'file-links', group: 'files', text: 'Open a file named in a terminal, a message or a note with a click, next to the terminal and in tabs.', where: 'File names in a terminal, a message, a plan or a preview. In an editor with Ctrl+click', key: 'open-named', also: 'path' },
    { id: 'folder', group: 'files', text: 'Look through the folder of a session next to its terminal, and find files by name or words in all of them.', where: 'Files in the terminal header, and the Files tab of a project', show: 'folder', also: 'explorer browse tree grep' },
    { id: 'session-files', group: 'files', text: 'See which files a session and its agents changed or read, and what its last turn changed.', where: 'Changed files in the terminal header', show: 'action:files', also: 'edited touched modified' },
    { id: 'complete-paths', group: 'files', text: 'Type @ to pick a file or folder by a few letters, and / at the start to pick a command or skill.', where: 'New session field, first message, saved prompts, Next messages, Several attempts; @ also in Message all sessions', also: 'autocomplete mention slash' },
    { id: 'session-work', group: 'files', text: 'See what a session left behind: its commits, open files, pull requests and tasks, and copy it as text.', where: 'More in the terminal header, and in the menu of a session', show: 'action:work', also: 'summary standup report pushed' },
    { id: 'files-by-hand', group: 'files', text: 'Make, rename and move files and folders, copy some in, put one in the recycle bin, and undo a move.', where: 'Files tab of a project: keys, menu, or drag', key: 'file-rename', also: 'create delete trash explorer' },
    { id: 'symbols', group: 'files', text: 'Go to a function, class or heading of an open file by typing a part of its name.', where: 'Behind … over an open file', key: 'go-to-symbol', also: 'outline jump definition line wrap lines copy path' },
    { id: 'replace-files', group: 'files', text: 'Replace a word in all files of a folder, or in one, with the new text shown beside the old one, and undo it.', where: 'The arrows beside the find field over a list of files', key: 'replace-open', show: 'folder', also: 'refactor rename' },
    { id: 'open-outside', group: 'files', text: 'Go on with a file in your editor, at the line in view.', where: 'The menu … beside a file, and in the menu of one in the changes of the Git tab', also: 'vscode cursor external ide' },
    { id: 'diagrams', group: 'files', text: 'See Mermaid diagrams as drawings.', where: 'Preview of a Markdown file, and the message history', also: 'chart graph' },

    { id: 'changes', group: 'git', text: 'Read all changes of a repository below each other or side by side, with the changed words marked.', where: 'Git tab of a project, Changes. One file or all, Inline or Side by side, and Wrap lines are behind the dots above them', key: 'next-change', show: 'git-changes', also: 'diff review modified' },
    { id: 'changed-by', group: 'git', text: 'See which session changed each file, and list the changes by session or as a tree of folders.', where: 'Git tab of a project, Changes: the names in the list, and the dots above it', show: 'git-changes', also: 'blame who author' },
    { id: 'edit-change', group: 'git', text: 'Correct a line where you see it in a diff, and take back one change with Undo.', where: 'Edit beside a file in the Git tab of a project, Changes', key: 'edit-change', show: 'git-changes', also: 'revert discard' },
    { id: 'reviewed', group: 'git', text: 'Mark a file as reviewed; the mark goes when the file changes again.', where: 'Git tab of a project, Changes', key: 'reviewed', show: 'git-changes', also: 'seen viewed' },
    { id: 'commit-staged', group: 'git', text: 'Stage files, commit them, and take changes back; what a file held goes to the recycle bin.', where: 'Git tab of a project, Changes: below the list, and the menu of a file', key: 'commit-staged', show: 'git-changes', also: 'discard revert index gitignore ignore' },
    { id: 'commit-graph', group: 'git', text: 'See the commits as a graph with branches and tags, and compare two of them.', where: 'Git history, behind the dots in the terminal header, or History in the Git tab of a project', show: 'action:git', also: 'log' },
    { id: 'worktrees', group: 'git', text: 'See what each worktree still holds, start a session in one, make a new one, or remove one without losing work.', where: 'Git tab of a project, Worktrees, and the dots at each', show: 'git-worktrees', also: 'branch branches parallel' },
    { id: 'merge-into', group: 'git', text: 'Merge the branches of your sessions: see first what comes and whether it fits, and undo it afterwards.', where: 'Git tab of a project, Worktrees: Merge into…, and the menu of a worktree in the list of sessions', show: 'git-worktrees', also: 'land rebase conflict' },
    { id: 'attempts', group: 'git', text: 'Let two to four sessions try one task, each in a worktree of its own, compare them, and keep the best.', where: 'Several attempts…, behind the + of a folder and in the menu beside the + over the list', show: 'action:attempts', also: 'parallel variants' },

    { id: 'next-waiting', group: 'keyboard', text: 'Go straight to the next session that needs you, then to those that finished and are not read.', where: 'The key, in any view. The longest wait comes first', key: 'next-waiting', also: 'jump queue' },
    { id: 'word-jump', group: 'keyboard', text: 'Go word by word in a terminal; the keys for the previous and next session there are now the ones with Up and Down.', where: 'In the terminal, on Windows and Linux', key: 'left-right', also: 'ctrl arrow' },
    { id: 'back', group: 'keyboard', text: 'Go back to the session or page you looked at before, and forward again.', where: 'The side buttons of the mouse, or More in the View menu', key: 'back', also: 'previous history navigate' },
    { id: 'all-keys', group: 'keyboard', text: 'Look up any key, and use every list, menu and dialog without the mouse.', where: 'Help, All keys', key: 'help-keys', show: 'keys', also: 'shortcuts hotkeys keyboard' },
    { id: 'own-keys', group: 'keyboard', text: 'Give the actions of the app the keys you want, or none.', where: 'Settings: Keys of the app', show: 'setting:sv-keys', also: 'shortcuts hotkeys remap bindings customize' },
    { id: 'everywhere', group: 'keyboard', text: 'Come from any program to the next session that needs you, with a key you choose or an icon beside the clock.', where: 'Settings: Key that works everywhere. Both are off at first', show: 'setting:sv-everywhereKey', also: 'global hotkey tray shortcut background' },

    { id: 'light', group: 'look', text: 'Use the app in light colors, or as the system is set.', where: 'Settings: Look', show: 'setting:sv-look', also: 'theme dark mode white colours appearance' },
    { id: 'reading-size', group: 'look', text: 'Make the text of files, previews and messages larger or smaller, on its own.', where: 'With the pointer over it, or in Settings: Text size in files and messages', key: 'reading-size', show: 'setting:sv-reading-size', also: 'zoom font bigger' },

    { id: 'quit', group: 'safety', text: 'Quit without losing work: a question names the sessions still working and the text that is not saved.', where: 'Settings: Ask before quitting', show: 'setting:sv-ask-quit', also: 'exit close' },
    { id: 'processes', group: 'safety', text: 'See what is still open in each running session, and its memory and CPU, and stop one there.', where: 'Processes in the status bar', show: 'action:processes', also: 'uncommitted close evening ram kill slow task manager performance' },
    { id: 'elsewhere', group: 'safety', text: 'See which sessions run in another program, and be asked before one is opened a second time.', where: 'The mark “elsewhere” or “background” in its row', also: 'vscode editor twice duplicate' },
    { id: 'awake', group: 'safety', text: 'Keep the computer awake while a session works.', where: 'Settings: Keep the computer awake while a session works. It is off at first', show: 'setting:sv-keep-awake', also: 'sleep standby laptop' },
    { id: 'carry', group: 'safety', text: 'Take settings, keys, saved prompts and groups to another computer in one file.', where: 'Settings: Export to a file', show: 'setting:sv-carry-export', also: 'import backup sync transfer' },
  ] },
];

if (typeof module !== 'undefined' && module.exports) module.exports = { HELP_NEWS, HELP_NEWS_GROUPS };
