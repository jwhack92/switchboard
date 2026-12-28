// Every key of the app, once. Help (help-view.js) shows this list, and the table in
// README.md is made from it. After a change here: node scripts/readme-keys.js
//
// The handlers stay where they are, next to what they do. `from` says which key of
// which file a row is about, and test/keyboard-keys.test.js reads the files: it
// fails for a key that no row names, and for a row whose key is gone.
//
//   id     the news (help-news.js) name a row by it
//   key    in `backticks`; '–': only a Mac has it. "(Linux only)": Help leaves the
//          row out elsewhere
//   mac    ''      the same with Cmd for Ctrl
//          'same'  the same key
//          '–'     the app has no such key there
//   from   'file: key key', the file without public/ and .js
//   acts   the actions of app-keys.js in the order of the keys. The user can change
//          these keys; `key` is what they are until then
//   own    where it works, or what it does, once the user has changed a key of it
(function () {
  const NOT_OVER_A_DIALOG = 'Everywhere, but not over a dialog';
  const NOT_IN_TEXT = 'Everywhere except text fields and editors';

  const KEY_GROUPS = [
    { place: 'Sessions and windows', keys: [
      { id: 'switcher', key: '`Ctrl+Shift+P`', mac: '', what: 'Open or close the quick switcher', where: NOT_OVER_A_DIALOG, acts: ['switcher'], from: ['quick-switcher: switcher'] },
      { id: 'next-waiting', key: '`Ctrl+Shift+J`', mac: '', what: '**Up next**: go to the session that has waited longest for you; when none needs you, to the one of this window that finished first and is not read', where: NOT_OVER_A_DIALOG, acts: ['next-waiting'], from: ['quick-switcher: next-waiting'] },
      { id: 'answers', key: '`Ctrl+Shift+A`', mac: '', what: 'Open or close **Needs you**: answer the open questions of all sessions', where: NOT_OVER_A_DIALOG, acts: ['answers'], from: ['grid-view: answers', 'answer-outside: answers'] },
      { id: 'away', key: '`Ctrl+Shift+S`', mac: '', what: 'Open or close **Since you were away**: what each session did since you last looked at it', where: NOT_OVER_A_DIALOG, acts: ['away'], from: ['grid-view: away', 'while-away: away'] },
      { id: 'message-all', key: '`Ctrl+Shift+Y`', mac: '', what: 'Open or close **Message all sessions**', where: NOT_OVER_A_DIALOG, acts: ['message-all'], from: ['grid-view: message-all', 'message-all-view: message-all'] },
      { id: 'prompts', key: '`Ctrl+Shift+E`', mac: '', what: 'Open the saved prompts, commands, skills and agents of the session; close them again', where: NOT_OVER_A_DIALOG, acts: ['prompts'], from: ['grid-view: prompts', 'saved-prompts: prompts'] },
      { id: 'start', key: '`Ctrl+Shift+B`', mac: '', what: 'Start a session: type what it is to do; close the field again', where: NOT_OVER_A_DIALOG, acts: ['start'], from: ['grid-view: start', 'start-box: start'] },
      { id: 'list-view', key: '`Ctrl+Shift+F`', mac: '', what: 'Find a session: the list shows **All**, with the keyboard in the search box. Pressed there: back to **Active** and to the session on screen', where: NOT_OVER_A_DIALOG, acts: ['list-view'], from: ['grid-view: list-view'] },
      { id: 'grid', key: '`Ctrl+Shift+G`', mac: '', what: 'Show or leave the session grid', where: NOT_OVER_A_DIALOG, acts: ['grid'], from: ['grid-view: grid'] },
      { id: 'recent-files', key: '`Ctrl+Shift+L`', mac: '', what: 'Open or close the list of the files last opened in this session', where: NOT_OVER_A_DIALOG, acts: ['recent-files'], from: ['grid-view: recent-files', 'recent-files: recent-files'] },
      { id: 'new-session', key: '`Ctrl+Shift+M`', mac: '', what: 'New session in the project or folder of the current one, with the usual settings', where: NOT_OVER_A_DIALOG, acts: ['new-session'], from: ['grid-view: new-session'] },
      { id: 'new-window', key: '`Ctrl+Shift+N`', mac: '', what: 'New window', where: NOT_OVER_A_DIALOG, acts: ['new-window'], from: ['grid-view: new-window'] },
      { id: 'scratch', key: '`Ctrl+Shift+T`', mac: '', what: 'New Scratch session, one that belongs to no project', where: NOT_OVER_A_DIALOG, acts: ['scratch'], from: ['view-menu: scratch'] },
      { id: 'tear-off', key: '`Ctrl+Shift+O`', mac: '', what: 'Move the current session to a new window', where: NOT_OVER_A_DIALOG, acts: ['tear-off'], from: ['grid-view: tear-off'] },
      { id: 'next-session', key: '`Ctrl+Shift+[`, `Ctrl+Shift+]`', mac: '', what: 'Previous, next open session', where: 'Everywhere except the editors, where they fold', acts: ['session-prev', 'session-next'], from: ['grid-view: session-prev session-next'] },
      { id: 'up-down', key: '`Ctrl+Up`, `Ctrl+Down`', mac: '', what: 'Previous, next open session. In the grid: the card above, below', where: NOT_IN_TEXT, acts: ['nav-up', 'nav-down'], from: ['grid-view: nav-up nav-down'] },
      { id: 'left-right', key: '`Ctrl+Left`, `Ctrl+Right`', mac: '', what: 'In a terminal: one word back, forward (Windows and Linux). Elsewhere: previous, next open session. In the grid: the card on that side', where: NOT_IN_TEXT, own: { what: 'Previous, next open session. In the grid: the card on that side' }, acts: ['nav-left', 'nav-right'], from: ['grid-view: nav-left nav-right'] },
      { id: 'parts', key: '`F6`, `Shift+F6`', mac: 'same', what: 'From the terminal to the list of sessions and back. With the file panel open: to the next, previous of the three', where: NOT_OVER_A_DIALOG, acts: ['next-part', 'part-before'], from: ['grid-view: next-part part-before'] },
      { id: 'back', key: '`Alt+Left`, `Alt+Right`, side buttons of the mouse', mac: '`Option+Left`, `Option+Right`', what: 'Back, forward through the sessions and pages of this window. In the file panel: through its files', where: 'Keys: outside terminals and text fields. Mouse: everywhere, but not over a dialog', own: { where: NOT_OVER_A_DIALOG }, acts: ['back', 'forward'], from: ['view-history: back forward', 'file-panel: back forward'] },
      { id: 'agents', key: '`Ctrl+Shift+X`', mac: '', what: 'Open or close **Agents**: what the agents of the current session do', where: NOT_OVER_A_DIALOG, acts: ['agents'], from: ['grid-view: agents'] },
      { id: 'ask', key: '`Ctrl+Shift+Q`', mac: '`Ctrl+Shift+Q`', what: 'Open or close **Ask the knowledge base**: a question, answered from your notes', where: NOT_OVER_A_DIALOG, acts: ['ask'], from: ['grid-view: ask'] },
    ] },
    { place: 'The app', keys: [
      { id: 'help', key: '`F1`', mac: 'same', what: 'Open or close Help', where: 'Everywhere, but not over a dialog. In a terminal the key goes to the program', own: { where: NOT_OVER_A_DIALOG }, acts: ['help'], from: ['help-view: help'] },
      { id: 'help-keys', key: '`Ctrl+Shift+H`', mac: '', what: 'Open Help at the keys; close it again', where: NOT_OVER_A_DIALOG, acts: ['help-keys'], from: ['help-view: help-keys'] },
      { id: 'zoom', key: '`Ctrl++`, `Ctrl+-`, `Ctrl+0`', mac: '', what: 'Zoom in, zoom out, normal size', where: 'Everywhere else', from: ['main: zoomIn zoomOut resetZoom'] },
      { id: 'reading-size', key: '`Ctrl++`, `Ctrl+-`, `Ctrl+0`, `Ctrl+mouse wheel`', mac: '`Cmd++`, `Cmd+-`, `Cmd+0`, `Ctrl+mouse wheel`', what: 'Text size of files, previews and the message history', where: 'While the keyboard or the pointer is there', from: ['reading-size: + = - 0'] },
      { id: 'full-screen', key: '`F11`', mac: '`Ctrl+Cmd+F`', what: 'Full screen', where: 'Everywhere', acts: ['full-screen'], from: ['full-screen-key: full-screen'] },
      { id: 'reload', key: '`Ctrl+R`', mac: '–', what: 'Reload the window. Sessions keep running', where: 'Outside a terminal', from: ['main: reload'] },
      { id: 'quit', key: '`Ctrl+Q` (Linux only)', mac: '`Cmd+Q`', what: 'Quit', where: 'Outside a terminal; Mac: everywhere', from: ['main: quit'] },
      { id: 'hide', key: '–', mac: '`Cmd+H`, `Option+Cmd+H`', what: 'Hide the app, hide the others', where: 'Everywhere', from: ['main: hide hideOthers'] },
      { id: 'terminal-report', key: '`Ctrl+Shift+D`', mac: '', what: 'Save a report on the terminal display and repaint it', where: 'Everywhere', acts: ['terminal-report'], from: ['terminal-diagnostics: terminal-report'] },
      { id: 'dev-tools', key: '`Ctrl+Shift+I`', mac: '`Option+Cmd+I`', what: 'Developer tools', where: 'Everywhere', from: ['main: toggleDevTools'] },
    ] },
    { place: 'Terminal', keys: [
      { id: 'new-line', key: '`Shift+Enter`', mac: 'same', what: 'New line', where: 'Terminal', from: ['terminal-manager: Enter'] },
      { id: 'send-now', key: '`Ctrl+Enter`', mac: '–', what: 'Send now, without waiting for the current turn. In a plain terminal: new line', where: 'Terminal', from: ['terminal-manager: Enter'] },
      { id: 'terminal-copy', key: '`Ctrl+C`', mac: '', what: 'Copy the selected text. On Windows and Linux without a selection it goes to the program', where: 'Terminal', from: ['terminal-manager: c'] },
      { id: 'terminal-paste', key: '`Ctrl+V`', mac: '', what: 'Paste text, a picture, or the paths of copied files', where: 'Terminal', from: ['terminal-manager: v'] },
      { id: 'terminal-menu', key: '`Menu`, `Shift+F10`', mac: 'same', what: 'Open the menu of the terminal at the cursor', where: 'Terminal', from: ['terminal-manager: ContextMenu F10'] },
      { id: 'scroll', key: '`Shift+PageUp`, `Shift+PageDown`', mac: 'same', what: 'Scroll one page up, down', where: 'Terminal', from: [] },
      { id: 'stop-voice', key: '`Esc`, or hold `Space`', mac: 'same', what: 'Go to the program, and also stop the voice of Switchboard', where: 'Terminal', from: ['terminal-manager: Escape Space'] },
      { id: 'font-size', key: '`Ctrl+mouse wheel`', mac: 'same', what: 'Font size of the terminals', where: 'Over a terminal', from: [] },
    ] },
    { place: 'Find', keys: [
      { id: 'find', key: '`Ctrl+F`', mac: '', what: 'Find. In a list of files: in all files of the folder', where: 'Terminal, editors, diffs, files, message history, Agents', from: ['find-in-files: f', 'terminal-manager: f', 'history-find: f', 'codemirror-setup: f Mod-f', 'find-in-view: f', 'file-panel: f', 'viewer-panel: f'] },
      { id: 'find-setting', key: '`Ctrl+F`, `/`', mac: '`Cmd+F`, `/`', what: 'Find a setting. `Enter` goes to the first one found, and saves what is typed into a field', where: 'Settings', from: ['settings-find: f / Enter', 'settings-save: Enter'] },
      { id: 'find-next', key: '`Enter`, `Shift+Enter`', mac: 'same', what: 'Next, previous match', where: 'Find fields', from: ['terminal-manager: Enter', 'history-find: Enter', 'codemirror-setup: Enter', 'git-graph-view: Enter', 'find-in-view: Enter'] },
    ] },
    { place: 'Message history', keys: [
      { id: 'page-refresh', key: '`F5`', mac: 'same', what: 'Read the page again. Your place in it stays', where: 'Message history, Stats, Notes', from: ['page-refresh: F5'] },
      { id: 'my-messages', key: '`Alt+Up`, `Alt+Down`', mac: '`Option+Up`, `Option+Down`', what: 'Previous, next message you wrote. With `Shift`: select up to there', where: 'Message history', from: ['history-jump: ArrowUp ArrowDown'] },
      { id: 'bookmark', key: '`B`', mac: 'same', what: 'Bookmark the message, or take the bookmark off', where: 'Message history', from: ['history-marks: b'] },
      { id: 'next-bookmark', key: '`N`, `P`', mac: 'same', what: 'Next, previous bookmark', where: 'Message history', from: ['history-marks: n p'] },
      { id: 'select-messages', key: '`Ctrl+A`', mac: '', what: 'Select all loaded messages', where: 'Message history', from: ['history-jump: a'] },
    ] },
    { place: 'Notes', keys: [
      { id: 'note-row', key: '`Up`, `Down`, `Home`, `End`', mac: 'same', what: 'Go through groups and files', where: 'Notes list', from: ['plans-memory-view: ArrowUp ArrowDown Home End'] },
      { id: 'note-open', key: '`Enter`, `Space`', mac: 'same', what: 'Open the file; open or close the group', where: 'Notes list', from: ['plans-memory-view: Enter Space'] },
      { id: 'note-fold', key: '`Right`, `Left`', mac: 'same', what: 'Open, close a group; `Left` on a file goes to its group', where: 'Notes list', from: ['plans-memory-view: ArrowRight ArrowLeft'] },
      { id: 'note-choice', key: '`Up`, `Down`', mac: 'same', what: 'Go through the notes that a link can mean', where: 'List under a link of a note', from: ['note-view: ArrowUp ArrowDown'] },
      { id: 'graph-dot', key: '`Up`, `Down`, `Left`, `Right`', mac: 'same', what: 'Go to the next note on that side. `Home`: to the open one, or the one with the most links', where: 'Graph of the notes', from: ['note-graph-view: ArrowUp ArrowDown ArrowLeft ArrowRight Home'] },
      { id: 'graph-open', key: '`Enter`', mac: 'same', what: 'Open the note. In the filter: go to the picture', where: 'Graph of the notes', from: ['note-graph-view: Enter'] },
      { id: 'graph-zoom', key: '`+`, `-`, `0`', mac: 'same', what: 'Zoom in, zoom out, fit the picture to the window', where: 'Graph of the notes', from: ['note-graph-view: + = - 0'] },
    ] },
    { place: 'Agents', keys: [
      { id: 'project-row', key: '`Up`, `Down`', mac: 'same', what: 'Go from project to project. `Enter` opens the page of one', where: 'Projects', from: ['projects-overview: ArrowUp ArrowDown'] },
      { id: 'agent-row', key: '`Up`, `Down`, `Home`, `End`', mac: 'same', what: 'Go through the agents and workflows. `Enter` shows the one that has the keyboard', where: 'List of agents', from: ['agents-page: ArrowUp ArrowDown Home End'] },
    ] },
    { place: 'Ask the knowledge base', keys: [
      { id: 'ask-send', key: '`Enter`', mac: 'same', what: 'Ask. `Shift+Enter`: new line', where: 'Question field of Ask the knowledge base', from: ['ask-page: Enter'] },
    ] },
    { place: 'Tidy up sessions', keys: [
      { id: 'tidy-row', key: '`Up`, `Down`, `Home`, `End`, `PageUp`, `PageDown`', mac: 'same', what: 'Go to a row. With `Shift`: choose up to there', where: 'Tidy up sessions', from: ['tidy-sessions: ArrowUp ArrowDown Home End PageUp PageDown'] },
      { id: 'tidy-choose', key: '`Space`', mac: 'same', what: 'Choose the session, or not', where: 'Tidy up sessions', from: ['tidy-sessions: Space'] },
      { id: 'tidy-all', key: '`Ctrl+A`', mac: '', what: 'Choose all sessions that are shown, but none with a mark', where: 'Tidy up sessions', from: ['tidy-sessions: a'] },
    ] },
    { place: 'Files', keys: [
      { id: 'file-row', key: '`Up`, `Down`, `Home`, `End`, `PageUp`, `PageDown`', mac: 'same', what: 'Choose a file or folder. Typed letters go to a name', where: 'The Files panel next to a terminal', from: ['file-browser: ArrowUp ArrowDown Home End PageUp PageDown'] },
      { id: 'file-open', key: '`Enter`, `Right`', mac: 'same', what: 'Open it. `Right`: folders only', where: 'The Files panel next to a terminal', from: ['file-browser: Enter ArrowRight'] },
      { id: 'file-up', key: '`Alt+Up`, `Left`, `Backspace`', mac: '`Option+Up`, `Left`, `Backspace`', what: 'Go to the folder above, up to the drive', where: 'The Files panel next to a terminal', from: ['file-browser: ArrowLeft Backspace', 'file-panel: ArrowUp'] },
      { id: 'file-path', key: '`Ctrl+L`', mac: '', what: 'Type or paste the path of a folder or file to go to', where: 'The Files panel next to a terminal', from: ['file-panel: l'] },
      { id: 'file-refresh', key: '`F5`', mac: 'same', what: 'Read the folder again', where: 'The Files panel next to a terminal', from: ['file-browser: F5'] },
      { id: 'file-leave', key: '`Esc`', mac: 'same', what: 'Back to the terminal', where: 'The Files panel next to a terminal', from: ['file-browser: Escape'] },
      { id: 'found-row', key: '`Up`, `Down`, `PageUp`, `PageDown`', mac: 'same', what: 'Choose a file or line that was found', where: 'Find field of a list of files', from: ['find-in-files: ArrowUp ArrowDown PageUp PageDown'] },
      { id: 'found-open', key: '`Enter`', mac: 'same', what: 'Open it. The keyboard stays in the list', where: 'Find field of a list of files', from: ['find-in-files: Enter'] },
      { id: 'found-again', key: '`F5`', mac: 'same', what: 'Search again', where: 'Find field of a list of files', from: ['find-in-files: F5'] },
      { id: 'replace-open', key: '`Ctrl+H`', mac: '`Option+Cmd+F`', what: 'Replace in the files of the folder', where: 'A list of files, and its find field', from: ['replace-in-files: h KeyF'] },
      { id: 'replace-one', key: '`Enter`', mac: 'same', what: 'Replace the chosen match and go to the next. `Shift+Enter`: all in this file. `Ctrl+Enter`: all', where: 'Replace field of a list of files', from: ['replace-in-files: Enter'] },
      { id: 'file-menu', key: '`Menu`, `Shift+F10`', mac: 'same', what: 'Open the file menu', where: 'Files tab of a project, the Files panel next to a terminal', from: ['file-actions: ContextMenu F10', 'panel-by-hand: ContextMenu F10'] },
      { id: 'file-rename', key: '`F2`', mac: 'same', what: 'Rename the file or folder', where: 'Files tab of a project, the Files panel next to a terminal', from: ['file-by-hand: F2', 'panel-by-hand: F2'] },
      { id: 'file-bin', key: '`Delete`', mac: '`Delete`, `Cmd+Backspace`', what: 'Move it to the recycle bin, after a question', where: 'Files tab of a project, the Files panel next to a terminal', from: ['file-by-hand: Delete Backspace', 'panel-by-hand: Delete Backspace'] },
      { id: 'file-move', key: '`Ctrl+X`, then `Ctrl+V`', mac: '', what: 'Move it to the chosen folder; `Esc` before that lets go of it. `Ctrl+V` alone copies in the files that were copied outside', where: 'Files tab of a project', from: ['file-by-hand: x v'] },
      { id: 'file-undo', key: '`Ctrl+Z`', mac: '', what: 'Take back the last rename or move', where: 'Files tab of a project. In the Files panel next to a terminal: a rename', from: ['file-by-hand: z', 'panel-by-hand: z'] },
    ] },
    { place: 'Sessions list', keys: [
      { id: 'list-row', key: '`Up`, `Down`, `Home`, `End`', mac: 'same', what: 'Go through sessions and folders. `Tab` goes to the buttons of a session', where: 'Sessions list', from: ['sidebar-keys: ArrowUp ArrowDown Home End', 'sidebar-strip: ArrowUp ArrowDown Home End'] },
      { id: 'list-move', key: '`Alt+Up`, `Alt+Down`', mac: '`Option+Up`, `Option+Down`', what: 'Move the folder or the group of folders up, down. A session too, when the order is **By hand** (View menu). On top: a card within its project, or from the header the whole project', where: 'Sessions list', from: ['list-hand: ArrowUp ArrowDown'] },
      { id: 'list-open', key: '`Enter`', mac: 'same', what: 'Open the session; open or close the folder. On the header of a project on top: its page', where: 'Sessions list', from: ['sidebar-keys: Enter Space', 'sidebar-strip: Enter'] },
      { id: 'list-fold', key: '`Right`, `Left`', mac: 'same', what: 'Open, close a folder; `Left` on a session goes to its folder', where: 'Sessions list', from: ['sidebar-keys: ArrowRight ArrowLeft'] },
      { id: 'list-menu', key: '`Menu`, `Shift+F10`', mac: 'same', what: 'Open the menu of the session or folder', where: 'Sessions list', from: ['sidebar-keys: ContextMenu F10'] },
      { id: 'list-leave', key: '`Esc`', mac: 'same', what: 'Back to the session on screen', where: 'Sessions list', from: ['sidebar-keys: Escape', 'sidebar-strip: Escape'] },
    ] },
    { place: 'Editors and text fields', keys: [
      { id: 'save', key: '`Ctrl+S`', mac: '', what: 'Save', where: 'Editors, not the diffs of a session', from: ['codemirror-setup: s Mod-s', 'viewer-toolbar: s'] },
      { id: 'go-to-line', key: '`Ctrl+G`', mac: '', what: 'Go to line', where: 'Editors, inline diff', from: ['codemirror-setup: g Mod-g'] },
      { id: 'indent', key: '`Tab`, `Shift+Tab`', mac: 'same', what: 'Indent more, less', where: 'Editors', from: ['editor-keys-setup: Tab'] },
      { id: 'tab-leaves', key: '`Ctrl+M`', mac: '`Shift+Option+M`', what: '`Tab` goes to the next button; press it again and `Tab` indents. For once: `Esc`, then `Tab`', where: 'Editors', from: ['editor-keys-setup: Ctrl-m'] },
      { id: 'next-same', key: '`Ctrl+D`', mac: '', what: 'Select the word, then the next same one too', where: 'Editors', from: ['editor-keys-setup: Mod-d'] },
      { id: 'more-cursors', key: '`Alt+click`, `Ctrl+Alt+Up`, `Ctrl+Alt+Down`', mac: '`Option+click`, `Option+Cmd+Up`, `Option+Cmd+Down`', what: 'One more cursor: there, above, below. `Esc` leaves one', where: 'Editors', from: ['editor-keys-setup: defaultKeymap'] },
      { id: 'column', key: '`Alt+drag`', mac: '`Option+drag`', what: 'Select a column', where: 'Editors', from: [] },
      { id: 'comment', key: '`Ctrl+/`', mac: '', what: 'Turn the lines into a comment, or back', where: 'Editors', from: ['editor-keys-setup: defaultKeymap'] },
      { id: 'move-line', key: '`Alt+Up`, `Alt+Down`', mac: '`Option+Up`, `Option+Down`', what: 'Move the lines up, down. With `Shift`: copy them', where: 'Editors', from: ['editor-keys-setup: defaultKeymap'] },
      { id: 'delete-line', key: '`Ctrl+Shift+K`', mac: '', what: 'Delete the lines', where: 'Editors', from: ['editor-keys-setup: defaultKeymap'] },
      { id: 'fold', key: '`Ctrl+Shift+[`, `Ctrl+Shift+]`', mac: '`Option+Cmd+[`, `Option+Cmd+]`', what: 'Fold, unfold', where: 'Editors, diffs', from: ['codemirror-setup: foldKeymap', 'editor-keys-setup: foldKeymap'] },
      { id: 'fold-all', key: '`Ctrl+Alt+[`, `Ctrl+Alt+]`', mac: '`Ctrl+Option+[`, `Ctrl+Option+]`', what: 'Fold all, unfold all', where: 'Editors, diffs', from: ['codemirror-setup: foldKeymap', 'editor-keys-setup: foldKeymap'] },
      { id: 'undo', key: '`Ctrl+Z`, `Ctrl+Y`', mac: '`Cmd+Z`, `Cmd+Shift+Z`', what: 'Undo, redo', where: 'Editors, text fields', from: ['main: undo redo', 'editor-keys-setup: historyKeymap'] },
      { id: 'clipboard', key: '`Ctrl+X`, `Ctrl+C`, `Ctrl+V`, `Ctrl+A`', mac: '', what: 'Cut, copy, paste, select all', where: 'Editors, text fields', from: ['main: cut copy paste selectAll', 'editor-keys-setup: defaultKeymap'] },
      { id: 'open-named', key: '`Ctrl+click`, `F12`', mac: '`Cmd+click`, `F12`', what: 'Open the file that is named there, or at the cursor', where: 'Editors', from: ['editor-refs: F12'] },
      { id: 'go-to-symbol', key: '`Ctrl+J`', mac: '', what: 'Go to symbol: a function, class or heading of the file. `Esc` goes back', where: 'Editors, previews', from: ['viewer-panel: j'] },
    ] },
    { place: 'Git', keys: [
      { id: 'git-refresh', key: '`F5`', mac: 'same', what: 'Read the changes, the history or the worktrees again', where: 'Changes, Git tab of a project, Git history of a session', from: ['git-page-menu: F5', 'git-graph-view: F5'] },
      { id: 'next-change', key: '`N`, `P`', mac: 'same', what: 'Next, previous change', where: 'Changes, also on the Git tab of a project', from: ['git-changes-view: n p'] },
      { id: 'panel-change', key: '`F7`, `Shift+F7`', mac: 'same', what: 'Next, previous change', where: 'A diff that a session shows next to its terminal', from: ['file-panel: F7'] },
      { id: 'open-change', key: '`O`', mac: 'same', what: 'Open the file at this change', where: 'Changes, also on the Git tab of a project', from: ['git-changes-view: o'] },
      { id: 'edit-change', key: '`E`', mac: 'same', what: 'Edit the file in its diff, at this line. `Esc` goes back', where: 'Changes, also on the Git tab of a project', from: ['git-changes-view: e'] },
      { id: 'take-back', key: '`T`', mac: 'same', what: 'Take back this change: the file gets the lines from before', where: 'Changes, also on the Git tab of a project', from: ['git-changes-view: t'] },
      { id: 'reviewed', key: '`R`', mac: 'same', what: 'Mark the file as reviewed, or take the mark off', where: 'Changes, also on the Git tab of a project', from: ['git-changes-view: r'] },
      { id: 'stage', key: '`S`', mac: 'same', what: 'Stage the file; take it out of the index again', where: 'Changes, also on the Git tab of a project', from: ['git-changes-view: s'] },
      { id: 'commit-staged', key: '`Ctrl+Enter`', mac: '', what: 'Commit what is staged', where: 'Commit message in Changes', from: ['git-commit: Enter'] },
      { id: 'pick-change', key: '`Shift+Up`, `Shift+Down`, `Ctrl+Space`, `Ctrl+A`', mac: '`Shift+Up`, `Shift+Down`, `Ctrl+Space`, `Cmd+A`', what: 'Select up to a file, one more, all. `Escape` selects none', where: 'List of files in Changes', from: ['git-picked: ArrowUp ArrowDown Space a Escape'] },
      { id: 'change-row', key: '`Up`, `Down`, `Home`, `End`', mac: 'same', what: 'Go through the files and folders. `Enter` shows a file', where: 'List of files in Changes', from: ['git-file-tree: ArrowUp ArrowDown Home End', 'changes-page: ArrowUp ArrowDown Home End'] },
      { id: 'change-folder', key: '`Right`, `Left`', mac: 'same', what: 'Open, close a folder; `Left` on a file goes to its folder', where: 'List of files in Changes, by folder', from: ['git-file-tree: ArrowRight ArrowLeft'] },
      { id: 'commit', key: '`Up`, `Down`', mac: 'same', what: 'Choose a commit', where: 'Git history', from: ['git-graph-view: ArrowUp ArrowDown'] },
      { id: 'commit-ends', key: '`Home`, `End`', mac: 'same', what: 'First, last loaded commit', where: 'Git history', from: ['git-graph-view: Home End'] },
    ] },
    { place: 'Lists and dialogs', keys: [
      { id: 'choose', key: '`Up`, `Down`', mac: 'same', what: 'Choose a row', where: 'Quick switcher, saved prompts, recent files, folders of the New session field, menus, My messages, Bookmarks, Set aside, files of Compare, Go to symbol', from: ['history-marks: ArrowUp ArrowDown', 'set-aside: ArrowUp ArrowDown', 'start-box: ArrowUp ArrowDown', 'quick-switcher: ArrowUp ArrowDown', 'saved-prompts: ArrowUp ArrowDown', 'menu-keys: ArrowUp ArrowDown', 'file-refs: ArrowUp ArrowDown', 'history-jump: ArrowUp ArrowDown', 'quit-question: ArrowUp ArrowDown', 'recent-files: ArrowUp ArrowDown', 'attempts-compare: ArrowUp ArrowDown', 'symbol-picker: ArrowUp ArrowDown PageUp PageDown'] },
      { id: 'first-last', key: '`Home`, `End`', mac: 'same', what: 'First, last row', where: 'Menus, My messages, Bookmarks', from: ['history-marks: Home End', 'menu-keys: Home End', 'history-jump: Home End'] },
      { id: 'submenu', key: '`Right`, `Left`', mac: 'same', what: 'Open, close a submenu; go through the colors. Typed letters go to an entry', where: 'Menus', from: ['menu-keys: ArrowRight ArrowLeft'] },
      { id: 'filter-turn', key: '`Shift+Enter`', mac: 'same', what: 'Turn the filter round: all but those. With the mouse: `Shift`+click', where: 'Running, Pinned, Today and From a schedule in the View menu', from: ['menu-keys: Enter'] },
      { id: 'press', key: '`Enter`, `Space`', mac: 'same', what: 'Press what has the keyboard', where: 'Rows, tabs, buttons, menus, the small window for answers', from: ['answer-box: Enter Space', 'message-all-view: Enter Space', 'set-aside: Enter Space', 'answer-outside: Enter Space', 'press-keys: Enter Space', 'menu-keys: Enter Space', 'file-refs: Enter Space', 'file-panel: Enter Space', 'viewer-panel: Enter Space', 'dialogs: Enter Space', 'task-runner: Enter Space', 'quit-question: Enter Space', 'session-labels: Enter Space', 'grid-answers: Enter Space', 'next-messages: Enter Space', 'after-limit: Space'] },
      { id: 'open-row', key: '`Enter`', mac: 'same', what: 'Open or run the chosen row; confirm; save a name', where: 'Quick switcher; recent files; Go to symbol; dialogs; name fields', from: ['set-aside: Enter', 'quick-switcher: Enter', 'projects-view: Enter', 'sidebar: Enter', 'codemirror-setup: Enter', 'recent-files: Enter', 'history-marks: Enter', 'session-labels: Enter', 'git-worktrees-dialogs: Enter', 'file-by-hand: Enter', 'folder-path: Enter', 'panel-by-hand: Enter', 'symbol-picker: Enter', 'after-limit: Enter'] },
      { id: 'attempts-go', key: '`Ctrl+Enter`', mac: 'same, or `Cmd+Enter`', what: 'Start the sessions', where: 'Several attempts…', from: ['attempts-start: Enter'] },
      { id: 'switcher-options', key: '`Ctrl+Enter`', mac: '', what: 'On **New session in …**: set the options first', where: 'Quick switcher', from: ['quick-switcher: Enter'] },
      { id: 'start-now', key: '`Enter`', mac: 'same', what: 'Start the session and go there. In the folder field: take the folder', where: 'New session field', from: ['start-box: Enter'] },
      { id: 'start-unsent', key: '`Alt+Enter`', mac: '`Option+Enter`', what: 'Start the session with the text at its prompt, not sent', where: 'New session field', from: ['start-box: Enter'] },
      { id: 'start-behind', key: '`Ctrl+Enter`', mac: 'same, or `Cmd+Enter`', what: 'Start the session and stay here', where: 'New session field', from: ['start-box: Enter'] },
      { id: 'start-line', key: '`Shift+Enter`', mac: 'same', what: 'New line', where: 'New session field', from: ['start-box: Enter'] },
      { id: 'complete-choose', key: '`Up`, `Down`', mac: 'same', what: 'Choose a file, folder, command or skill', where: 'List of files or commands in a text for Claude', from: ['complete-paths: ArrowUp ArrowDown'] },
      { id: 'complete-take', key: '`Enter`', mac: 'same', what: 'Take it. Nothing is sent while the list is open', where: 'List of files or commands in a text for Claude', from: ['complete-paths: Enter'] },
      { id: 'complete-into', key: '`Tab`', mac: 'same', what: 'Take it; of a folder list what is in it', where: 'List of files or commands in a text for Claude', from: ['complete-paths: Tab'] },
      { id: 'prompt-put', key: '`Enter`', mac: 'same', what: 'Put the prompt at the prompt of the session, into the field, or start with it', where: 'Saved prompts', from: ['saved-prompts: Enter'] },
      { id: 'set-name', key: '`Enter`', mac: 'same', what: 'Save the set, or its new name', where: 'Start sets', from: ['start-sets: Enter'] },
      { id: 'prompt-send', key: '`Ctrl+Enter`', mac: 'same, or `Cmd+Enter`', what: 'Send it too. In the list for a new session: show the options first', where: 'Saved prompts', from: ['saved-prompts: Enter'] },
      { id: 'dialog-save', key: '`Ctrl+Enter`', mac: 'same, or `Cmd+Enter`', what: 'Save', where: 'Scheduled task dialog, a saved prompt you edit, Next messages', from: ['schedules: Enter', 'saved-prompts: Enter', 'next-messages: Enter'] },
      { id: 'cloud-start', key: '`Ctrl+Enter`', mac: 'same, or `Cmd+Enter`', what: 'Start it. `Enter` makes a new line', where: 'New cloud session', from: ['cloud-sessions: Enter'] },
      { id: 'message-send', key: '`Ctrl+Enter`', mac: 'same, or `Cmd+Enter`', what: 'Send the message to the ticked sessions', where: 'Message all sessions', from: ['message-all-view: Enter'] },
      { id: 'session-context', key: '`Enter`, `Space`', mac: 'same', what: 'Show the context of a session', where: 'Session table on the Tokens page', from: ['token-stats-view: Enter Space'] },
      { id: 'answer-row', key: '`Up`, `Down`', mac: 'same', what: 'Previous, next session. `Tab` goes to its buttons', where: 'Needs you, Since you were away', from: ['answer-outside: ArrowUp ArrowDown', 'while-away: ArrowUp ArrowDown'] },
      { id: 'answer-choice', key: '`1` to `9`', mac: 'same', what: 'Go to the choice with that number. `Enter` sends it', where: 'Needs you, the small window for answers', from: ['answer-box: 1 2 3 4 5 6 7 8 9', 'answer-outside: 1 2 3 4 5 6 7 8 9'] },
      { id: 'answer-box-move', key: '`Up`, `Down`, `Page Up`, `Page Down`', mac: 'same', what: 'Previous, next answer or button; previous, next session that waits', where: 'The small window for answers', from: ['answer-box: ArrowUp ArrowDown PageUp PageDown'] },
      { id: 'plan-line', key: '`Left`, `Right`, `Home`, `End`', mac: 'same', what: 'Previous, next, first, last value of the line or the bars', where: 'Plan usage', from: ['plan-use: ArrowLeft ArrowRight Home End', 'limit-why: ArrowLeft ArrowRight Home End'] },
      { id: 'next-field', key: '`Tab`, `Shift+Tab`', mac: 'same', what: 'Next, previous button or field', where: 'Dialogs, pages', from: ['keys-settings: Tab', 'dialogs: Tab', 'dialog-keys: Tab', 'quit-question: Tab', 'quick-switcher: Tab', 'menu-keys: Tab', 'recent-files: Tab', 'start-box: Tab'] },
      { id: 'clear-search', key: '`Esc`', mac: 'same', what: 'Clear the search. In the empty box: go to the terminal', where: 'Search box of the lists', from: ['app: Escape'] },
      { id: 'search-in', key: '`Backspace`', mac: 'same', what: 'Search all sessions again, not one folder or project', where: 'The empty search box over the Sessions list', from: ['search-in: Backspace'] },
      { id: 'close', key: '`Esc`', mac: 'same', what: 'Close or cancel', where: 'Dialogs, menus, find fields, name fields, quick switcher, Settings, Help, message history, Processes, Git history, Graph of the notes, Changed files, Needs you, dragging a session, Since you were away, New session field, Message all sessions, the tasks of a session, the details of a session, Agents, Ask the knowledge base, the page of a project, all projects, Next messages, list of files or commands in a text for Claude, Export and Import of the settings, Replace, Go to symbol, the small window for answers', from: ['pin-colors: Escape', 'ask-page: Escape', 'folder-page: Escape', 'projects-overview: Escape', 'note-graph-view: Escape', 'note-view: Escape', 'answer-box: Escape', 'codemirror-setup: Escape', 'dialogs: Escape', 'file-refs: Escape', 'find-in-view: Escape', 'git-file-viewer: Escape', 'git-graph-panel: Escape', 'git-graph-view: Escape', 'help-view: Escape', 'history-find: Escape', 'history-jump: Escape', 'jsonl-viewer: Escape', 'view-history: Escape', 'menu-keys: Escape', 'process-view: Escape', 'projects-view: Escape', 'quick-switcher: Escape', 'quit-question: Escape', 'saved-prompts: Escape', 'schedules: Escape', 'session-drag: Escape', 'session-files: Escape', 'sidebar: Escape', 'task-runner: Escape', 'terminal-manager: Escape', 'recent-files: Escape', 'find-in-files: Escape', 'file-panel: Escape', 'answer-outside: Escape', 'settings-find: Escape', 'start-box: Escape', 'set-aside: Escape', 'message-all-view: Escape', 'history-marks: Escape', 'session-labels: Escape', 'keys-settings: Escape', 'git-worktrees-dialogs: Escape', 'task-list: Escape', 'agents-page: Escape', 'file-by-hand: Escape', 'folder-path: Escape', 'panel-by-hand: Escape', 'folder-groups-view: Escape', 'next-messages: Escape', 'attempts-start: Escape', 'start-sets: Escape', 'complete-paths: Escape', 'settings-carry: Escape', 'replace-in-files: Escape', 'symbol-picker: Escape', 'after-limit: Escape', 'cloud-sessions: Escape', 'sidebar-details: Escape'] },
    ] },
  ];

  /** A row as this computer has it, with the keys of its actions as the user has set them. */
  function asSet(shown, { acts, own }, keys) {
    if (!keys || !acts?.some((id) => keys.isChanged(id) || !keys.keyOf(id))) return shown;
    const labels = acts.map((id) => keys.label(id));
    let at = 0;
    const text = shown.key.replace(/`[^`]*`/g, (one) => (at >= labels.length ? one : labels[at++] ? `\`${labels[at - 1]}\`` : 'no key'));
    return { ...shown, ...own, key: /^no key(?:, no key)*$/.test(text) ? 'No key' : text };
  }

  /**
   * The groups as this computer has them: [{ place, keys: [{ id, key, what, where }] }]. platform: as Node names it.
   * keys: AppKeys (app-keys.js), for the keys as the user has set them.
   */
  function keysFor(platform, keys = null) {
    const mac = platform === 'darwin';
    const cmd = (key) => key.replace(/\bCtrl\b/g, 'Cmd');
    const here = ({ id, key, mac: onMac, what, where: place }) => {
      const [elsewhere, onAMac] = place.split('; Mac: ');
      const where = mac && onAMac ? onAMac[0].toUpperCase() + onAMac.slice(1) : elsewhere;
      if (!mac) {
        if (key === '–' || (key.includes('(Linux only)') && platform !== 'linux')) return null;
        return { id, key: key.replace(' (Linux only)', ''), what, where };
      }
      if (onMac === '–') return null;
      return { id, key: !onMac ? cmd(key) : onMac.startsWith('same') ? onMac.replace('same', key) : onMac, what, where };
    };
    return KEY_GROUPS.map(({ place, keys: rows }) => ({ place, keys: rows.map((row) => { const shown = here(row); return shown && asSet(shown, row, keys); }).filter(Boolean) }))
      .filter((group) => group.keys.length);
  }

  /** The table of the README, line by line. */
  function keyTable() {
    const row = (cells) => '| ' + cells.join(' | ').replace(/\|  \|/g, '| |') + ' |';
    return [row(['Key', 'Mac', 'What it does', 'Where']), '|-----|-----|--------------|-------|',
      ...KEY_GROUPS.flatMap(({ keys }) => keys.map(({ key, mac, what, where }) => row([key, mac, what, where])))];
  }

  const api = { NOT_OVER_A_DIALOG, KEY_GROUPS, keysFor, keyTable };
  if (typeof window !== 'undefined') window.KeyboardKeys = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
