// taken-keys.js: who else has a key that the user wants for an action (keys-settings.js).
//
//   takenKey(key, { id, keyOf, platform, typed }) → null, or { refuse, text }
//     typed: the same key by what it types (typedChord in app-keys.js), for others go by that
//     refuse: it cannot be set. Otherwise it is a warning, and the user may take it anyway.
//
// The actions are in app-keys.js, and the other keys of the app in keyboard-keys.js: those
// are read from there. What Claude Code uses is from its public documentation
// (interactive-mode and keybindings, read 2026-12-22). A system's own keys mostly never get here.
(function () {
  'use strict';

  const { TEXT_KEY, keyFromLabel, defaultKey, ACTIONS } = typeof require === 'function' ? require('./app-keys') : window.AppKeyRules;
  const { KEY_GROUPS } = typeof require === 'function' ? require('./keyboard-keys') : window.KeyboardKeys;

  const F_KEY = /(?:^|\+)F\d+$/;
  const has = (list) => new Map(Object.entries(list));

  const ENDS_A_PROGRAM = has({
    'Ctrl+KeyC': 'The terminal has it: it interrupts, or copies the selected text.',
    'Ctrl+KeyD': 'The terminal has it: it ends Claude Code or a shell.',
    'Ctrl+KeyZ': 'The terminal has it: it suspends a program. In a text field it is Undo.',
    'Ctrl+KeyR': 'The terminal has it: it searches what you typed before. Outside of one it reloads the window.',
    'Ctrl+KeyM': 'In a terminal it is the same as Enter.',
    'Ctrl+KeyI': 'In a terminal it is the same as Tab.',
    'Ctrl+KeyH': 'In a terminal it is the same as Backspace.',
    'Ctrl+BracketLeft': 'In a terminal it is the same as Esc.',
  });

  const CLAUDE_CODE = has({
    'Ctrl+KeyT': 'shows its to-do list', 'Ctrl+KeyO': 'shows the transcript', 'Ctrl+BracketRight': 'opens the last artifact',
    'Ctrl+KeyL': 'draws the screen again', 'Ctrl+KeyJ': 'makes a new line', 'Ctrl+KeyG': 'opens your editor', 'Ctrl+KeyS': 'puts the prompt aside',
    'Ctrl+KeyV': 'pastes a picture', 'Ctrl+KeyB': 'puts a task into the background', 'Ctrl+KeyX': 'begins its keys of two strokes',
    'Ctrl+KeyE': 'goes to the end of the line', 'Ctrl+KeyA': 'goes to the start of the line', 'Ctrl+KeyK': 'deletes to the end of the line',
    'Ctrl+KeyU': 'deletes to the start of the line', 'Ctrl+KeyW': 'deletes the word before', 'Ctrl+KeyY': 'puts deleted text back',
    'Ctrl+KeyP': 'goes one up', 'Ctrl+KeyN': 'goes one down',
    'Ctrl+Shift+Minus': 'undoes the last edit', 'Ctrl+Shift+KeyC': 'copies the selected text',
    'Ctrl+Home': 'goes to the start of the conversation', 'Ctrl+End': 'goes to the last message',
    'Ctrl+ArrowUp': 'scrolls its list of files', 'Ctrl+ArrowDown': 'scrolls its list of files', 'Alt+ArrowUp': 'scrolls its list of files', 'Alt+ArrowDown': 'scrolls its list of files',
    'Alt+KeyP': 'chooses the model', 'Alt+KeyO': 'turns fast mode on or off', 'Alt+KeyT': 'turns thinking on or off', 'Alt+KeyW': 'puts a keyword aside',
    'Alt+KeyV': 'pastes a picture', 'Alt+KeyM': 'changes the permission mode', 'Alt+KeyB': 'goes one word back', 'Alt+KeyF': 'goes one word forward',
    'Alt+KeyD': 'deletes the next word', 'Alt+KeyY': 'goes through deleted texts',
  });

  // Of the system, or of what draws the pages: the app would not get them, or both would act.
  const SYSTEM = {
    win32: has({
      'Alt+F4': 'closes the window', 'Alt+Tab': 'changes the window', 'Alt+Shift+Tab': 'changes the window', 'Alt+Space': 'opens the menu of the window',
      'Ctrl+Alt+Delete': 'is the key of Windows for signing in', 'Ctrl+Alt+Tab': 'changes the window', 'Alt+PrintScreen': 'takes a picture of the window',
    }),
    darwin: has({
      'Meta+KeyW': 'closes windows', 'Meta+KeyM': 'puts the window away', 'Meta+Tab': 'changes the app', 'Meta+Shift+Tab': 'changes the app',
      'Meta+Space': 'opens Spotlight', 'Alt+Meta+Space': 'opens the Finder search', 'Ctrl+Meta+Space': 'shows emoji', 'Ctrl+Meta+KeyQ': 'locks the screen', 'Meta+Shift+KeyQ': 'signs you out',
      'Alt+Meta+Escape': 'ends programs', 'Meta+Backquote': 'changes the window', 'Meta+Shift+Digit3': 'takes a picture of the screen',
      'Meta+Shift+Digit4': 'takes a picture of the screen', 'Meta+Shift+Digit5': 'takes a picture of the screen', 'Meta+Comma': 'opens settings',
      'Ctrl+ArrowUp': 'opens Mission Control', 'Ctrl+ArrowDown': 'shows the windows of the app', 'Ctrl+ArrowLeft': 'changes the desktop', 'Ctrl+ArrowRight': 'changes the desktop',
    }),
    linux: has({ 'Alt+F4': 'closes the window', 'Alt+Tab': 'changes the window', 'Alt+Shift+Tab': 'changes the window', 'Alt+Space': 'opens the menu of the window',
      'Ctrl+Alt+Delete': 'is a key of the system', 'Ctrl+Alt+KeyT': 'opens a terminal', 'Alt+F2': 'runs a command' }),
  };
  const SYSTEM_NAME = { win32: 'Windows', darwin: 'macOS', linux: 'The desktop' };

  // By what the keys of these places say, not in keyboard-keys.js because nobody needs to know them.
  const EDITORS = has({
    'Mod+Shift+KeyK': 'deletes the line', 'Mod+Shift+Backslash': 'goes to the matching bracket', 'Mod+Shift+KeyZ': 'is Redo', 'Mod+Shift+KeyV': 'pastes without formatting',
    'Mod+KeyD': 'selects the next match', 'Mod+Slash': 'makes a comment of the line', 'Mod+BracketLeft': 'indents less', 'Mod+BracketRight': 'indents more', 'Mod+KeyI': 'selects the block',
    'Mod+KeyB': 'is Bold',
  });
  const MENU = has({ 'Mod+Shift+KeyR': 'It is held back, so that nothing reloads the window by accident.', 'Mod+Equal': '“Zoom in” has it.', 'Mod+Shift+Equal': '“Zoom in” has it.' });

  /** key -> what a row of keyboard-keys.js without `acts` does with it, on this kind of computer. */
  function fixedKeys(mac, platform) {
    const found = new Map();
    for (const { keys } of KEY_GROUPS) {
      for (const { key, mac: onMac, what, where, acts } of keys) {
        if (acts || (!mac && (key.includes('(Linux only)') && platform !== 'linux')) || (mac && onMac === '–')) continue;
        const text = !mac || onMac.startsWith('same') ? key : onMac || key.replace(/\bCtrl\b/g, 'Cmd');
        for (const [, label] of text.matchAll(/`([^`]+)`/g)) {
          const one = keyFromLabel(label);
          if (one && !found.has(one)) found.set(one, { what: what.split(/[.:]/)[0], where: where.split(/[.;]/)[0] });
        }
      }
    }
    return found;
  }

  /** id: the action it is for. keyOf: what an action has now, AppKeys.keyOf. */
  function takenKey(key, { id, keyOf, platform = 'win32', typed = key }) {
    const mac = platform === 'darwin';
    const no = (text) => ({ refuse: true, text });
    const warn = (text) => ({ refuse: false, text });
    const last = key.split('+').at(-1);
    const of = (table) => table.get(typed) || table.get(typed.replace(mac ? 'Meta' : 'Ctrl', 'Mod'));

    const other = ACTIONS.find((one) => one.id !== id && keyOf(one.id) === key);
    if (other) return no(`“${other.name}” has it. Give that one another key or none first.`);
    if (key === defaultKey(ACTIONS.find((one) => one.id === id), mac)) return null;

    if (last === 'Enter' || last === 'Escape') return no('Enter and Esc answer questions, dialogs and Claude.');
    if (last === 'Tab' && !/Ctrl/.test(key)) return no(SYSTEM[platform]?.has(key) ? `${SYSTEM_NAME[platform]} has it: it ${SYSTEM[platform].get(key)}.` : 'Tab goes from field to field. In Claude Code, Shift+Tab changes the permission mode.');
    if (!/Ctrl|Alt|Meta/.test(key) && !F_KEY.test(key)) return no('It would type, or move in a text. Hold Ctrl or Alt with it, or take an F key.');
    if (/Meta/.test(key) && !mac) return no(`${SYSTEM_NAME[platform] || 'The system'} has the keys with ${platform === 'win32' ? 'Win' : 'Super'}.`);
    const system = SYSTEM[platform]?.get(typed);
    if (system) return no(`${SYSTEM_NAME[platform]} has it: it ${system}.`);
    if (ENDS_A_PROGRAM.has(typed)) return no(ENDS_A_PROGRAM.get(typed));
    if (of(MENU)) return no(of(MENU));
    const fixed = fixedKeys(mac, platform).get(typed);
    if (fixed) return no(`“${fixed.what}” has it (${fixed.where}).`);

    if (CLAUDE_CODE.has(typed)) return warn(`Claude Code has it: it ${CLAUDE_CODE.get(typed)}. That would no longer work.`);
    if (of(EDITORS)) return warn(`Editors and text fields have it: it ${of(EDITORS)}. Both would happen there.`);
    if (TEXT_KEY.test(key)) return warn('Text fields and terminals use it to move. In a text field it would not work.');
    if (F_KEY.test(key)) return warn('Programs in a terminal, such as mc or htop, use F keys. They would no longer get it.');
    if (!mac && /Ctrl\+Alt/.test(key)) return warn('On many keyboards this is AltGr, which types a sign.');
    if (/^Alt\+/.test(key) && !/Meta/.test(key)) return warn(mac ? 'Option types a sign with it.' : 'Programs in a terminal use keys with Alt. They would no longer get it.');
    if (/^Ctrl\+(?!Shift)/.test(key)) return warn('Programs in a terminal use keys with Ctrl. They would no longer get it.');
    return null;
  }

  const api = { takenKey, fixedKeys };
  if (typeof window !== 'undefined') window.TakenKeys = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
