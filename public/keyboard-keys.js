// Every key of the app, once. The dialog "Keyboard shortcuts" (keyboard-help.js)
// shows this list, and the table in README.md is made from it:
// test/keyboard-keys.test.js compares the two and prints the table to paste.
//
// A row: [key, on a Mac, what it does, where]. Keys stand in `backticks`.
//   on a Mac  ''      the same with Cmd for Ctrl
//             'same'  the same key
//             '–'     the app has no such key there
//   key '–'           only a Mac has it
// A key in "(Linux only)" is left out of the dialog elsewhere.
(function () {
  const NOT_OVER_A_DIALOG = 'Everywhere, but not over a dialog';
  const NOT_IN_TEXT = 'Everywhere except text fields and editors';

  const KEY_GROUPS = [
    { place: 'Sessions and windows', keys: [
      ['`Ctrl+Shift+P`', '', 'Open or close the quick switcher', NOT_OVER_A_DIALOG],
      ['`Ctrl+Shift+J`', '', 'Go to the next session that needs you', NOT_OVER_A_DIALOG],
      ['`Ctrl+Shift+A`', '', 'Open or close **Waiting for you**: answer the open questions of all sessions', NOT_OVER_A_DIALOG],
      ['`Ctrl+Shift+E`', '', 'Open the saved prompts; close them again', NOT_OVER_A_DIALOG],
      ['`Ctrl+Shift+G`', '', 'Show or leave the grid', NOT_OVER_A_DIALOG],
      ['`Ctrl+Shift+N`', '', 'New window', NOT_OVER_A_DIALOG],
      ['`Ctrl+Shift+O`', '', 'Move the current session to a new window', NOT_OVER_A_DIALOG],
      ['`Ctrl+Shift+[`, `Ctrl+Shift+]`', '', 'Previous, next open session', 'Everywhere except the editors, where they fold'],
      ['`Ctrl+Up`, `Ctrl+Down`', '', 'Previous, next open session. In the grid: the card above, below', NOT_IN_TEXT],
      ['`Ctrl+Left`, `Ctrl+Right`', '', 'In a terminal: one word back, forward (Windows and Linux). Elsewhere: previous, next open session. In the grid: the card on that side', NOT_IN_TEXT],
      ['`Alt+Left`, `Alt+Right`, side buttons of the mouse', '`Option+Left`, `Option+Right`', 'Back, forward through the sessions and pages of this window', 'Keys: outside terminals and text fields. Mouse: everywhere, but not over a dialog'],
    ] },
    { place: 'The app', keys: [
      ['`Ctrl+Shift+H`', '', 'Show this list of keys; close it again', NOT_OVER_A_DIALOG],
      ['`Ctrl++`, `Ctrl+-`, `Ctrl+0`', '', 'Zoom in, zoom out, normal size', 'Everywhere'],
      ['`F11`', '`Ctrl+Cmd+F`', 'Full screen', 'Outside a terminal; Mac: everywhere'],
      ['`Ctrl+R`', '–', 'Reload the window. Sessions keep running', 'Outside a terminal'],
      ['`Ctrl+Q` (Linux only)', '`Cmd+Q`', 'Quit', 'Outside a terminal; Mac: everywhere'],
      ['–', '`Cmd+H`, `Option+Cmd+H`', 'Hide the app, hide the others', 'Everywhere'],
      ['`Ctrl+Shift+D`', '', 'Save a report on the terminal display and repaint it', 'Everywhere'],
      ['`Ctrl+Shift+I`', '`Option+Cmd+I`', 'Developer tools', 'Everywhere'],
    ] },
    { place: 'Terminal', keys: [
      ['`Shift+Enter`', 'same', 'New line', 'Terminal'],
      ['`Ctrl+Enter`', '–', 'Send now, without waiting for the current turn. In a plain terminal: new line', 'Terminal'],
      ['`Ctrl+C`', '', 'Copy the selected text. On Windows and Linux without a selection it goes to the program', 'Terminal'],
      ['`Ctrl+V`', '', 'Paste text, a picture, or the paths of copied files', 'Terminal'],
      ['`Shift+PageUp`, `Shift+PageDown`', 'same', 'Scroll one page up, down', 'Terminal'],
      ['`Esc`, `Space`', 'same', 'Go to the program, and also stop the voice of Switchboard', 'Terminal'],
      ['`Ctrl+mouse wheel`', '', 'Font size of the terminals', 'Over a terminal'],
    ] },
    { place: 'Find', keys: [
      ['`Ctrl+F`', '', 'Find', 'Terminal, editors, diffs, message history'],
      ['`Enter`, `Shift+Enter`', 'same', 'Next, previous match', 'Find fields'],
    ] },
    { place: 'Message history', keys: [
      ['`Alt+Up`, `Alt+Down`', '`Option+Up`, `Option+Down`', 'Previous, next message you wrote. With `Shift`: select up to there', 'Message history'],
      ['`Ctrl+A`', '', 'Select all loaded messages', 'Message history'],
    ] },
    { place: 'Editors and text fields', keys: [
      ['`Ctrl+S`', '', 'Save', 'Editors, not diffs'],
      ['`Ctrl+G`', '', 'Go to line', 'Editors, inline diff'],
      ['`Tab`, `Shift+Tab`', 'same', 'Indent more, less', 'Editors'],
      ['`Ctrl+Shift+[`, `Ctrl+Shift+]`', '`Option+Cmd+[`, `Option+Cmd+]`', 'Fold, unfold', 'Editors, diffs'],
      ['`Ctrl+Alt+[`, `Ctrl+Alt+]`', '`Ctrl+Option+[`, `Ctrl+Option+]`', 'Fold all, unfold all', 'Editors, diffs'],
      ['`Ctrl+Z`, `Ctrl+Y`', '`Cmd+Z`, `Cmd+Shift+Z`', 'Undo, redo', 'Editors, text fields'],
      ['`Ctrl+X`, `Ctrl+C`, `Ctrl+V`, `Ctrl+A`', '', 'Cut, copy, paste, select all', 'Editors, text fields'],
    ] },
    { place: 'Git', keys: [
      ['`N`, `P`', 'same', 'Next, previous change', 'Changes, on the Git tab of a project'],
      ['`O`', 'same', 'Open the file at this change', 'Changes, on the Git tab of a project'],
      ['`R`', 'same', 'Mark the file as reviewed, or take the mark off', 'Changes, on the Git tab of a project'],
      ['`Up`, `Down`', 'same', 'Choose a commit', 'Git history'],
      ['`Home`, `End`', 'same', 'First, last loaded commit', 'Git history'],
    ] },
    { place: 'Lists and dialogs', keys: [
      ['`Up`, `Down`', 'same', 'Choose a row', 'Quick switcher, saved prompts'],
      ['`Enter`', 'same', 'Open or run the chosen row; confirm; save a name', 'Quick switcher; dialogs; name fields'],
      ['`Ctrl+Enter`', '', 'On **New session in …**: set the options first', 'Quick switcher'],
      ['`Up`, `Down`', 'same', 'Previous, next session. `Tab` goes to its choices', 'Waiting for you'],
      ['`Enter`', 'same', 'Put the prompt at the prompt of the session, into the field, or start with it', 'Saved prompts'],
      ['`Ctrl+Enter`', 'same, or `Cmd+Enter`', 'Send it too. In the New Session list: show the options first', 'Saved prompts'],
      ['`Ctrl+Enter`', 'same, or `Cmd+Enter`', 'Save', 'Scheduled task dialog, a saved prompt you edit'],
      ['`Enter`, `Space`', 'same', 'Show the context of a session', 'Session table on the Tokens page'],
      ['`Menu`, `Shift+F10`', 'same', 'Open the file menu', 'Files tab of a project'],
      ['`Esc`', 'same', 'Close or cancel', 'Dialogs, menus, find fields, name fields, quick switcher, Processes, Git history, Changed files, Waiting for you, this list, dragging a session'],
    ] },
  ];

  /** The groups as this computer has them: [{ place, keys: [{ key, what, where }] }]. platform: as Node names it. */
  function keysFor(platform) {
    const mac = platform === 'darwin';
    const cmd = (key) => key.replace(/\bCtrl\b/g, 'Cmd');
    const here = ([key, onMac, what, place]) => {
      const [elsewhere, onAMac] = place.split('; Mac: ');
      const where = mac && onAMac ? onAMac[0].toUpperCase() + onAMac.slice(1) : elsewhere;
      if (!mac) {
        if (key === '–' || (key.includes('(Linux only)') && platform !== 'linux')) return null;
        return { key: key.replace(' (Linux only)', ''), what, where };
      }
      if (onMac === '–') return null;
      return { key: !onMac ? cmd(key) : onMac.startsWith('same') ? onMac.replace('same', key) : onMac, what, where };
    };
    return KEY_GROUPS.map(({ place, keys }) => ({ place, keys: keys.map(here).filter(Boolean) }))
      .filter((group) => group.keys.length);
  }

  /** The groups with only the rows that have every word of the query. The name of a place counts for its rows. */
  function findKeys(groups, query) {
    const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
    const has = (place) => ({ key, what, where }) => {
      const text = `${place}\n${key}\n${what}\n${where}`.replace(/[`*]/g, '').toLowerCase();
      return words.every((word) => text.includes(word));
    };
    return groups.map(({ place, keys }) => ({ place, keys: keys.filter(has(place)) })).filter((group) => group.keys.length);
  }

  /** The table of the README, line by line. */
  function keyTable() {
    const row = (cells) => '| ' + cells.join(' | ').replace(/\|  \|/g, '| |') + ' |';
    return [row(['Key', 'Mac', 'What it does', 'Where']), '|-----|-----|--------------|-------|',
      ...KEY_GROUPS.flatMap(({ keys }) => keys.map(row))];
  }

  const api = { KEY_GROUPS, keysFor, findKeys, keyTable };
  if (typeof window !== 'undefined') window.KeyboardKeys = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
