// app-keys.js: which action of the app a key press is. The user can change these keys
// (Settings, Keys), so no other script compares a key by itself for one of them: it asks
//   AppKeys.actionOf(e)   the id of the action, or null. test/app-keys.test.js holds them to it.
//
// A key is kept as text, "Ctrl+Shift+KeyP": modifiers in one order, then the key. Letters,
// digits and signs go by the place of the key (event.code), so they stay where they are on
// any keyboard layout; keys with a name (arrows, F1) go by that name.
//
// What the user changed is one row of the settings: { action: key, or '' for none }. Main
// keeps it and tells every window (app-keys-ipc.js).
//
// Who else could want a key is in taken-keys.js. Loaded before every script that has a handler.
(function () {
  'use strict';

  const MOD = 'Mod'; // Ctrl, on a Mac Cmd
  const withShift = (code) => `${MOD}+Shift+${code}`;

  // id, name: in the table of the settings. key: what it has until the user changes it; mac: there, if not with Cmd for Ctrl.
  // The rows of keyboard-keys.js name these ids in `acts`.
  const ACTIONS = [
    { id: 'switcher', key: withShift('KeyP'), name: 'Quick switcher' },
    { id: 'next-waiting', key: withShift('KeyJ'), name: 'Up next: a session that needs you, then an unread one' },
    { id: 'answers', key: withShift('KeyA'), name: 'Needs you' },
    { id: 'away', key: withShift('KeyS'), name: 'Since you were away' },
    { id: 'message-all', key: withShift('KeyY'), name: 'Message all sessions' },
    { id: 'agents', key: withShift('KeyX'), name: 'Agents of this session' },
    { id: 'ask', key: withShift('KeyQ'), mac: 'Ctrl+Shift+KeyQ', name: 'Ask the knowledge base' }, // Cmd+Shift+Q signs out of a Mac
    { id: 'prompts', key: withShift('KeyE'), name: 'Saved prompts and commands' },
    { id: 'start', key: withShift('KeyB'), name: 'New session with a first message' },
    { id: 'new-session', key: withShift('KeyM'), name: 'New session in the folder of this one' },
    { id: 'scratch', key: withShift('KeyT'), name: 'New Scratch session' },
    { id: 'new-window', key: withShift('KeyN'), name: 'New window' },
    { id: 'tear-off', key: withShift('KeyO'), name: 'Move this session to a new window' },
    { id: 'recent-files', key: withShift('KeyL'), name: 'Recent files of this session' },
    { id: 'list-view', key: withShift('KeyF'), name: 'Sessions list: from Active to All with its search, and back' },
    { id: 'grid', key: withShift('KeyG'), name: 'Show or leave the session grid' },
    { id: 'session-prev', key: withShift('BracketLeft'), name: 'Previous open session' },
    { id: 'session-next', key: withShift('BracketRight'), name: 'Next open session' },
    { id: 'nav-up', key: `${MOD}+ArrowUp`, name: 'Card above; outside the grid: previous session' },
    { id: 'nav-down', key: `${MOD}+ArrowDown`, name: 'Card below; outside the grid: next session' },
    { id: 'nav-left', key: `${MOD}+ArrowLeft`, name: 'Card to the left; outside the grid: previous session' },
    { id: 'nav-right', key: `${MOD}+ArrowRight`, name: 'Card to the right; outside the grid: next session' },
    { id: 'next-part', key: 'F6', name: 'Next part of the window: list, terminal, file panel' },
    { id: 'part-before', key: 'Shift+F6', name: 'Part of the window before' },
    { id: 'back', key: 'Alt+ArrowLeft', name: 'Back to the view before' },
    { id: 'forward', key: 'Alt+ArrowRight', name: 'Forward again' },
    { id: 'help', key: 'F1', name: 'Help' },
    { id: 'help-keys', key: withShift('KeyH'), name: 'Help, at the keys' },
    { id: 'full-screen', key: 'F11', mac: 'Ctrl+Meta+KeyF', name: 'Full screen' },
    { id: 'terminal-report', key: withShift('KeyD'), name: 'Report on the terminal display' },
  ];
  const NAV = new Set(['session-prev', 'session-next', 'nav-up', 'nav-down', 'nav-left', 'nav-right']);

  const MODIFIERS = ['Ctrl', 'Alt', 'Meta', 'Shift'];
  const HELD = new Set(['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'NumLock', 'Fn', 'OS']);
  const NO_KEY = new Set(['Dead', 'Process', 'Unidentified']);
  const FORM = /^(?:Ctrl\+)?(?:Alt\+)?(?:Meta\+)?(?:Shift\+)?[A-Z][A-Za-z0-9]{0,30}$/;

  // Keys that move or delete in every text field, whatever is held with them.
  const TEXT_KEY = /(?:^|\+)(?:Arrow(?:Up|Down|Left|Right)|Home|End|PageUp|PageDown|Backspace|Delete|Insert)$/;
  const FOLD_KEY = /\+Shift\+Bracket(?:Left|Right)$/; // the editors fold with it

  /** The key of the event as text, or null: only a modifier, or none of this keyboard. */
  function chordOf(e) {
    const { key = '', code = '' } = e;
    if (HELD.has(key) || e.getModifierState?.('AltGraph')) return null; // AltGr types a character
    const name = /^[A-Z][A-Za-z0-9]+$/.test(key) && !NO_KEY.has(key) ? key : code;
    if (!name) return null;
    const held = { Ctrl: e.ctrlKey, Alt: e.altKey, Meta: e.metaKey, Shift: e.shiftKey };
    return [...MODIFIERS.filter((one) => held[one]), name].join('+');
  }

  /**
   * The same key for whoever goes by what it types: programs in a terminal, the menu of the app,
   * the browser. On a French keyboard Ctrl with the key at the place of W is Ctrl+Z to them.
   */
  function typedChord(e) {
    const chord = chordOf(e);
    const { key = '' } = e;
    if (!chord || e.altKey || key.length !== 1) return chord;
    if (/[a-z]/i.test(key)) return chord.replace(/[^+]+$/, `Key${key.toUpperCase()}`);
    // A letter that is not Latin: they go by the place too.
    if (key > '\x7f' || !/(?:^|\+)Key[A-Z]$/.test(chord)) return chord;
    return chord.replace(/[^+]+$/, Object.keys(SIGNS).find((name) => SIGNS[name] === key) || 'Sign');
  }

  const defaultKey = (action, mac) => (mac && action.mac) || action.key.replace(MOD, mac ? 'Meta' : 'Ctrl');
  /** Can it be the key of an action? Not one that types, nor Enter and Esc: a damaged row of the settings would take them from every field. */
  const isKey = (text) => typeof text === 'string' && FORM.test(text) && /^(?:Ctrl|Alt|Meta)\+|^(?:Shift\+)?F\d+$/.test(text) && !/\+(?:Enter|Escape)$/.test(text);

  /**
   * action -> key ('': none) for what the user changed. A key is at one action only: what the
   * user chose comes before a default, for a new version can bring an action whose default is taken.
   */
  function resolveKeys(changed, mac) {
    const own = changed && typeof changed === 'object' ? changed : {};
    const keys = new Map(ACTIONS.map(({ id }) => [id, '']));
    const taken = new Set();
    const give = (id, key) => { if (key && !taken.has(key)) { keys.set(id, key); taken.add(key); } };
    const isOwn = ({ id }) => Object.hasOwn(own, id) && (own[id] === '' || isKey(own[id]));
    for (const action of ACTIONS) if (isOwn(action)) give(action.id, own[action.id]);
    for (const action of ACTIONS) if (!isOwn(action)) give(action.id, defaultKey(action, mac));
    return keys;
  }

  // --- In words ---

  const SIGNS = {
    BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/',
    Minus: '-', Equal: '=', Backquote: 'Backquote', IntlBackslash: '<', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
    Escape: 'Esc', ContextMenu: 'Menu',
  };
  const nameOfKey = (key) => SIGNS[key] || key.replace(/^(?:Key|Digit)(?=.$)/, '').replace(/^Numpad(?=.)/, 'Num ');

  /** "Ctrl+Shift+P", as on a US keyboard. '' for no key. */
  function keyLabel(key, mac) {
    if (!key) return '';
    const parts = key.split('+');
    const words = mac ? { Alt: 'Option', Meta: 'Cmd' } : { Meta: 'Win' };
    return [...parts.slice(0, -1).map((one) => words[one] || one), nameOfKey(parts.at(-1))].join('+');
  }

  /** The key for a label of keyboard-keys.js, or null for one that is none of these ("Ctrl+mouse wheel"). */
  function keyFromLabel(label) {
    const held = new Set();
    const words = { Option: 'Alt', Cmd: 'Meta' };
    let rest = label;
    for (let match; (match = /^(Ctrl|Alt|Option|Cmd|Shift)\+(?=.)/.exec(rest)); rest = rest.slice(match[0].length)) held.add(words[match[1]] || match[1]);
    const named = Object.keys(SIGNS).find((key) => SIGNS[key] === rest);
    const key = named || (/^[A-Z]$/.test(rest) ? `Key${rest}` : /^\d$/.test(rest) ? `Digit${rest}` : /^[A-Z][A-Za-z0-9]+$/.test(rest) ? rest : null);
    return key && [...MODIFIERS.filter((one) => held.has(one)), key].join('+');
  }

  // --- The answer ---

  /** inGrid: is the grid on screen. */
  function createAppKeys({ mac = false, inGrid = () => false } = {}) {
    let changed = {};
    let keys = resolveKeys(changed, mac);
    let byKey = new Map();
    let held = false;
    let heard = true; // what the user changed is known
    const listeners = new Set();
    const index = () => { byKey = new Map([...keys].filter(([, key]) => key).map(([id, key]) => [key, id])); };
    index();

    // In a terminal these go to the program, whichever action has them: word by word, and help in mc or vim.
    const PROGRAM_KEYS = new Set(['F1', 'Alt+ArrowLeft', 'Alt+ArrowRight', ...(mac ? [] : ['Ctrl+ArrowLeft', 'Ctrl+ArrowRight'])]);

    /** Does what has the keyboard need this key itself? */
    function belongsToTarget(key, id, target) {
      if (!target) return false;
      if (target.classList?.contains('xterm-helper-textarea')) {
        // Only the grid takes them, for moving between its cards.
        return PROGRAM_KEYS.has(key) && !(NAV.has(id) && key.startsWith('Ctrl+') && inGrid());
      }
      if (target.isContentEditable === true) return TEXT_KEY.test(key) || FOLD_KEY.test(key);
      const box = target.tagName === 'INPUT' && (target.type === 'checkbox' || target.type === 'radio');
      return ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) && TEXT_KEY.test(key) && (!box || NAV.has(id));
    }

    /**
     * The one answer: which action is this key event? null: none, or the key belongs to what
     * has the keyboard. It does not matter whether the key goes down or up.
     * anywhere: for who has looked at the target itself.
     */
    function actionOf(e, { anywhere = false } = {}) {
      if (held || !heard) return null;
      const key = chordOf(e);
      const id = key && byKey.get(key);
      return id && (anywhere || !belongsToTarget(key, id, e.target)) ? id : null;
    }

    return {
      actionOf,
      isNav: (id) => NAV.has(id),
      keyOf: (id) => keys.get(id) || '',
      defaultOf: (id) => defaultKey(ACTIONS.find((one) => one.id === id), mac),
      isChanged: (id) => Object.hasOwn(changed, id),
      /** For a tooltip or a menu: "Ctrl+Shift+P", or '' when it has no key. */
      label: (id) => keyLabel(keys.get(id), mac),
      /** " (Ctrl+Shift+P)" to put behind a text, or ''. */
      inBrackets: (id) => (keys.get(id) ? ` (${keyLabel(keys.get(id), mac)})` : ''),
      /** What main has: the changes of the user. */
      use(changes) {
        heard = true;
        changed = { ...changes };
        keys = resolveKeys(changed, mac);
        index();
        for (const listener of listeners) listener();
      },
      onChange(listener) { listeners.add(listener); return () => listeners.delete(listener); },
      /** Until use() is called no key is one of an action: the old key of one may be that of another by now. */
      wait() { heard = false; },
      /** While a new key is asked for, every key is only that. */
      hold(on) { held = on; },
      actions: ACTIONS,
      mac,
    };
  }

  const api = { ACTIONS, TEXT_KEY, createAppKeys, chordOf, typedChord, resolveKeys, defaultKey, isKey, keyLabel, keyFromLabel };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window === 'undefined' || !window.api) return;
  window.AppKeyRules = api;

  window.AppKeys = Object.assign(createAppKeys({
    mac: window.api.platform === 'darwin',
    inGrid: () => typeof gridViewActive !== 'undefined' && gridViewActive,
  }), { chordOf, typedChord, keyLabel });
  let told = false; // a change on the way is newer than the answer
  window.api.onAppKeysChanged?.((changes) => { told = true; window.AppKeys.use(changes); });
  if (window.api.getAppKeys) {
    window.AppKeys.wait();
    window.api.getAppKeys().catch(() => ({})).then((changes) => { if (!told) window.AppKeys.use(changes); });
  }
})();
