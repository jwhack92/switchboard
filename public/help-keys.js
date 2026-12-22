// Every key the app has: the one list behind Help (help-view.js) and the table in
// README.md. After a change here: node scripts/readme-keys.js
//
// The handlers stay where they are, next to what they do. `from` says which key of
// which file an entry is about, and test/help-keys.test.js reads the files: it
// fails for a key that no entry names, and for an entry whose key is gone.
//
//   keys   on Windows and Linux; [] is none
//   mac    left out: the same with Cmd for Ctrl. A list: those. []: none
//   also   what is no key, such as a mouse button; note: said behind the keys
//   group  its heading in Help; the README has them in this order, without headings
//   from   'file: key key', the file without public/ and .js
//   global it works everywhere in the window: the test presses it

const HELP_KEY_GROUPS = [
  { id: 'app', title: 'Everywhere' },
  { id: 'terminal', title: 'Terminal' },
  { id: 'lists', title: 'Lists and dialogs' },
  { id: 'editor', title: 'Editors and diffs' },
  { id: 'history', title: 'Message history' },
  { id: 'git', title: 'Git' },
];

const HELP_KEYS = [
  { id: 'help', group: 'app', keys: ['F1'], mac: ['F1'], what: 'Open or close Help', where: 'Everywhere, but not over a dialog. In a terminal the key goes to the program', from: ['help-view: F1'] },
  { id: 'switcher', group: 'app', global: true, keys: ['Ctrl+Shift+P'], what: 'Open or close the quick switcher', where: 'Everywhere, but not over a dialog', from: ['quick-switcher: KeyP'] },
  { id: 'next-waiting', group: 'app', global: true, keys: ['Ctrl+Shift+J'], what: 'Go to the next session that needs you', where: 'Everywhere, but not over a dialog', from: ['quick-switcher: KeyJ'] },
  { id: 'back', group: 'app', global: true, keys: ['Alt+Left', 'Alt+Right'], mac: ['Option+Left', 'Option+Right'], also: 'side buttons of the mouse', what: 'Back, forward through the sessions and pages of this window', where: 'Keys: outside terminals and text fields. Mouse: everywhere, but not over a dialog', from: ['view-history: ArrowLeft ArrowRight'] },
  { id: 'prompts', group: 'app', global: true, keys: ['Ctrl+Shift+E'], what: 'Open the saved prompts; close them again', where: 'Everywhere, but not over a dialog', from: ['grid-view: KeyE', 'saved-prompts: KeyE'] },
  { id: 'grid', group: 'app', global: true, keys: ['Ctrl+Shift+G'], what: 'Show or leave the grid', where: 'Everywhere, but not over a dialog', from: ['grid-view: KeyG'] },
  { id: 'new-window', group: 'app', global: true, keys: ['Ctrl+Shift+N'], what: 'New window', where: 'Everywhere, but not over a dialog', from: ['grid-view: KeyN'] },
  { id: 'tear-off', group: 'app', global: true, keys: ['Ctrl+Shift+O'], what: 'Move the current session to a new window', where: 'Everywhere, but not over a dialog', from: ['grid-view: KeyO'] },
  { id: 'next-session', group: 'app', global: true, keys: ['Ctrl+Shift+[', 'Ctrl+Shift+]'], what: 'Previous, next open session', where: 'Everywhere except the editors, where they fold', from: ['grid-view: BracketLeft BracketRight'] },
  { id: 'up-down', group: 'app', global: true, keys: ['Ctrl+Up', 'Ctrl+Down'], what: 'Previous, next open session. In the grid: the card above, below', where: 'Everywhere except text fields and editors', from: ['grid-view: ArrowUp ArrowDown'] },
  { id: 'left-right', group: 'app', global: true, keys: ['Ctrl+Left', 'Ctrl+Right'], what: 'In a terminal: one word back, forward (Windows and Linux). Elsewhere: previous, next open session. In the grid: the card on that side', where: 'Everywhere except text fields and editors', from: ['grid-view: ArrowLeft ArrowRight'] },
  { id: 'font-size', group: 'terminal', keys: ['Ctrl+mouse wheel'], mac: ['Ctrl+mouse wheel'], what: 'Font size of the terminals', where: 'Over a terminal', from: [] },
  { id: 'terminal-report', group: 'app', global: true, keys: ['Ctrl+Shift+D'], what: 'Save a report on the terminal display and repaint it', where: 'Everywhere', from: ['terminal-diagnostics: KeyD'] },
  { id: 'reload', group: 'app', keys: ['Ctrl+R'], mac: [], what: 'Reload the window. Sessions keep running', where: 'Outside a terminal', from: ['main: reload'] },
  { id: 'zoom', group: 'app', keys: ['Ctrl++', 'Ctrl+-', 'Ctrl+0'], what: 'Zoom in, zoom out, normal size', where: 'Everywhere', from: ['main: zoomIn zoomOut resetZoom'] },
  { id: 'full-screen', group: 'app', keys: ['F11'], mac: ['Ctrl+Cmd+F'], what: 'Full screen', where: 'Outside a terminal; Mac: everywhere', from: ['main: togglefullscreen'] },
  { id: 'dev-tools', group: 'app', keys: ['Ctrl+Shift+I'], mac: ['Option+Cmd+I'], what: 'Developer tools', where: 'Everywhere', from: ['main: toggleDevTools'] },
  { id: 'quit', group: 'app', keys: ['Ctrl+Q'], note: 'Linux only', what: 'Quit', where: 'Outside a terminal; Mac: everywhere', from: ['main: quit'] },
  { id: 'hide', group: 'app', keys: [], mac: ['Cmd+H', 'Option+Cmd+H'], what: 'Hide the app, hide the others', where: 'Everywhere', from: ['main: hide hideOthers'] },
  { id: 'find', group: 'terminal', keys: ['Ctrl+F'], what: 'Find', where: 'Terminal, editors, diffs, message history', from: ['terminal-manager: f', 'history-find: f', 'codemirror-setup: f Mod-f'] },
  { id: 'find-next', group: 'terminal', keys: ['Enter', 'Shift+Enter'], mac: ['Enter', 'Shift+Enter'], what: 'Next, previous match', where: 'Find fields', from: ['terminal-manager: Enter', 'history-find: Enter', 'codemirror-setup: Enter', 'git-graph-view: Enter'] },
  { id: 'my-messages', group: 'history', keys: ['Alt+Up', 'Alt+Down'], mac: ['Option+Up', 'Option+Down'], what: 'Previous, next message you wrote. With `Shift`: select up to there', where: 'Message history', from: ['history-jump: ArrowUp ArrowDown'] },
  { id: 'new-line', group: 'terminal', keys: ['Shift+Enter'], mac: ['Shift+Enter'], what: 'New line', where: 'Terminal', from: ['terminal-manager: Enter'] },
  { id: 'send-now', group: 'terminal', keys: ['Ctrl+Enter'], mac: [], what: 'Send now, without waiting for the current turn. In a plain terminal: new line', where: 'Terminal', from: ['terminal-manager: Enter'] },
  { id: 'terminal-copy', group: 'terminal', keys: ['Ctrl+C'], what: 'Copy the selected text. On Windows and Linux without a selection it goes to the program', where: 'Terminal', from: ['terminal-manager: c'] },
  { id: 'terminal-paste', group: 'terminal', keys: ['Ctrl+V'], what: 'Paste text, a picture, or the paths of copied files', where: 'Terminal', from: ['terminal-manager: v'] },
  { id: 'stop-voice', group: 'terminal', keys: ['Esc', 'Space'], mac: ['Esc', 'Space'], what: 'Go to the program, and also stop the voice of Switchboard', where: 'Terminal', from: ['terminal-manager: Escape Space'] },
  { id: 'go-to-line', group: 'editor', keys: ['Ctrl+G'], what: 'Go to line', where: 'Editors, inline diff', from: ['codemirror-setup: g Mod-g'] },
  { id: 'save', group: 'editor', keys: ['Ctrl+S'], what: 'Save', where: 'Editors, not diffs', from: ['codemirror-setup: s Mod-s', 'viewer-toolbar: s'] },
  { id: 'indent', group: 'editor', keys: ['Tab', 'Shift+Tab'], mac: ['Tab', 'Shift+Tab'], what: 'Indent more, less', where: 'Editors', from: ['codemirror-setup: indentWithTab'] },
  { id: 'fold', group: 'editor', keys: ['Ctrl+Shift+[', 'Ctrl+Shift+]'], mac: ['Option+Cmd+[', 'Option+Cmd+]'], what: 'Fold, unfold', where: 'Editors, diffs', from: ['codemirror-setup: foldKeymap'] },
  { id: 'fold-all', group: 'editor', keys: ['Ctrl+Alt+[', 'Ctrl+Alt+]'], mac: ['Ctrl+Option+[', 'Ctrl+Option+]'], what: 'Fold all, unfold all', where: 'Editors, diffs', from: ['codemirror-setup: foldKeymap'] },
  { id: 'undo', group: 'editor', keys: ['Ctrl+Z', 'Ctrl+Y'], mac: ['Cmd+Z', 'Cmd+Shift+Z'], what: 'Undo, redo', where: 'Editors, text fields', from: ['main: undo redo', 'codemirror-setup: historyKeymap'] },
  { id: 'clipboard', group: 'editor', keys: ['Ctrl+X', 'Ctrl+C', 'Ctrl+V', 'Ctrl+A'], what: 'Cut, copy, paste, select all', where: 'Editors, text fields', from: ['main: cut copy paste selectAll', 'codemirror-setup: defaultKeymap'] },
  { id: 'choose', group: 'lists', keys: ['Up', 'Down'], mac: ['Up', 'Down'], what: 'Choose a row', where: 'Quick switcher, saved prompts, Git history, My messages, the menu of the + buttons', from: ['quick-switcher: ArrowUp ArrowDown', 'saved-prompts: ArrowUp ArrowDown', 'git-graph-view: ArrowUp ArrowDown', 'history-jump: ArrowUp ArrowDown', 'open-menus: ArrowUp ArrowDown', 'quit-question: ArrowUp ArrowDown'] },
  { id: 'first-last', group: 'lists', keys: ['Home', 'End'], mac: ['Home', 'End'], what: 'First, last row that is loaded', where: 'Git history, My messages', from: ['git-graph-view: Home End', 'history-jump: Home End'] },
  { id: 'open-row', group: 'lists', keys: ['Enter'], mac: ['Enter'], what: 'Open or run the chosen row; confirm; save a name', where: 'Quick switcher; dialogs; name fields', from: ['quick-switcher: Enter', 'dialogs: Enter Space', 'projects-view: Enter', 'sidebar: Enter', 'task-runner: Enter Space', 'quit-question: Enter Space', 'codemirror-setup: Enter'] },
  { id: 'prompt-put', group: 'lists', keys: ['Enter'], mac: ['Enter'], what: 'Put the prompt at the prompt of the session, into the field, or start with it', where: 'Saved prompts', from: ['saved-prompts: Enter'] },
  { id: 'switcher-options', group: 'lists', keys: ['Ctrl+Enter'], what: 'On **New session in …**: set the options first', where: 'Quick switcher', from: ['quick-switcher: Enter'] },
  { id: 'prompt-send', group: 'lists', keys: ['Ctrl+Enter'], mac: ['Ctrl+Enter', 'Cmd+Enter'], what: 'Send it too. In the New Session list: show the options first', where: 'Saved prompts', from: ['saved-prompts: Enter'] },
  { id: 'dialog-save', group: 'lists', keys: ['Ctrl+Enter'], mac: ['Ctrl+Enter', 'Cmd+Enter'], what: 'Save', where: 'Scheduled task dialog, a saved prompt you edit', from: ['schedules: Enter', 'saved-prompts: Enter'] },
  { id: 'session-context', group: 'lists', keys: ['Enter', 'Space'], mac: ['Enter', 'Space'], what: 'Show the context of a session', where: 'Session table on the Tokens page', from: ['token-stats-view: Enter Space'] },
  { id: 'file-menu', group: 'lists', keys: ['Menu', 'Shift+F10'], mac: ['Menu', 'Shift+F10'], what: 'Open the file menu', where: 'Files tab of a project', from: ['file-actions: ContextMenu F10'] },
  { id: 'next-field', group: 'lists', keys: ['Tab', 'Shift+Tab'], mac: ['Tab', 'Shift+Tab'], what: 'Next, previous button or field', where: 'Dialogs, menus, pages', from: ['dialogs: Tab', 'quit-question: Tab', 'saved-prompts: Tab', 'open-menus: Tab', 'quick-switcher: Tab'] },
  { id: 'close', group: 'lists', keys: ['Esc'], mac: ['Esc'], what: 'Close or cancel', where: 'Dialogs, menus, find fields, name fields, quick switcher, Help, Processes, Git history, Changed files, dragging a session', from: ['codemirror-setup: Escape', 'dialogs: Escape', 'git-file-viewer: Escape', 'git-graph-panel: Escape', 'git-graph-view: Escape', 'help-view: Escape', 'history-find: Escape', 'history-jump: Escape', 'open-menus: Escape', 'process-view: Escape', 'projects-view: Escape', 'quick-switcher: Escape', 'quit-question: Escape', 'saved-prompts: Escape', 'schedules: Escape', 'session-drag: Escape', 'session-files: Escape', 'sidebar: Escape', 'task-runner: Escape', 'terminal-manager: Escape'] },

  { id: 'select-messages', group: 'history', keys: ['Ctrl+A'], what: 'Select all loaded messages', where: 'Message history', from: ['history-jump: a'] },
  { id: 'next-change', group: 'git', keys: ['N', 'P'], mac: ['N', 'P'], what: 'Next, previous change', where: 'Changes in the Git tab of a project', from: ['git-changes-view: n p'] },
  { id: 'open-change', group: 'git', keys: ['O'], mac: ['O'], what: 'Open the file at the change', where: 'Changes in the Git tab of a project', from: ['git-changes-view: o'] },
  { id: 'reviewed', group: 'git', keys: ['R'], mac: ['R'], what: 'Mark the file as reviewed, or take the mark off', where: 'Changes in the Git tab of a project', from: ['git-changes-view: r'] },
];

/** The keys of an entry on this kind of computer. [] when it has none there. */
function helpKeysOn(entry, mac) {
  if (!mac) return entry.keys;
  return entry.mac || entry.keys.map((key) => key.replace(/\bCtrl\b/, 'Cmd'));
}

if (typeof module !== 'undefined' && module.exports) module.exports = { HELP_KEYS, HELP_KEY_GROUPS, helpKeysOn };
