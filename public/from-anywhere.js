// The two fields of the global settings for the keys that work everywhere, and what a window
// does when one of them, or the icon in the notification area, brought it to the front. Main
// does the rest (from-anywhere.js there).
//
// everywhereKeyOf is pure. The rest reads when called: isMac (terminal-manager.js),
// isDialogOpen (dialogs.js), openQuickSwitcher, showQuickSwitchNote (quick-switcher.js),
// closeOpenMenus (open-menus.js), SettingsSay (settings-say.js), StartBox, KeyboardKeys.

/** The keys by number: the letter on the keyboard says nothing of it in another alphabet. */
const EVERYWHERE_KEY_NAMES = {
  32: 'Space', 33: 'PageUp', 34: 'PageDown', 35: 'End', 36: 'Home', 37: 'Left', 38: 'Up', 39: 'Right', 40: 'Down', 45: 'Insert',
};
const EVERYWHERE_LEFT_ALONE = new Set([0, 9, 13, 16, 17, 18, 20, 27, 91, 92, 93, 144, 224, 225, 229]); // Tab, Enter, Escape, the modifiers, an input method

/**
 * What was pressed in the field. { key } as Electron names it, { why } when it
 * cannot be the key, or null when the field has nothing to do with it.
 *   uses   [{ key, what }] the keys of the app itself
 */
function everywhereKeyOf(e, platform, uses = []) {
  const mac = platform === 'darwin';
  const code = e.keyCode;
  const mods = [e.ctrlKey && 'Ctrl', e.altKey && (mac ? 'Option' : 'Alt'), e.shiftKey && 'Shift', e.metaKey && (mac ? 'Cmd' : 'Super')].filter(Boolean);
  // Windows reports Ctrl+Alt as AltGr where the two type a character, and then without the two.
  if (!mac && code && e.getModifierState?.('AltGraph') && e.key.length === 1) {
    return { why: `On your keyboard that types “${e.key}”, and no program would get it any more. Press another key.` };
  }
  if (EVERYWHERE_LEFT_ALONE.has(code) || e.isComposing) return null;
  const isF = code >= 112 && code <= 135;
  const name = isF ? `F${code - 111}` : (code >= 48 && code <= 57) || (code >= 65 && code <= 90) ? String.fromCharCode(code) : EVERYWHERE_KEY_NAMES[code];
  if (!name) return { why: 'That key cannot be used. Press a letter, a digit, an F key, an arrow or Space with two of the keys below.' };
  if (platform === 'win32' && e.metaKey) return { why: 'Windows keeps the keys with the Windows key for itself. Press another key.' };
  const alone = isF && code >= 124; // F13 and up: no program waits for them
  if (!alone && (mods.length < 2 || (mac && !e.ctrlKey && !e.metaKey))) {
    return { why: mac ? 'Press it with two of Ctrl, Option, Shift and Cmd, one of them Ctrl or Cmd: other programs need the rest.'
      : 'Press it with two of Ctrl, Alt and Shift: other programs need the keys with one.' };
  }
  const key = [...mods, name].join('+');
  const parts = (text) => text.toLowerCase().split('+').sort().join('+');
  const used = uses.find((one) => parts(one.key) === parts(key));
  return used ? { why: `Switchboard itself has ${key}: ${used.what}. Press another key.` } : { key };
}

/** Every key of the app: [{ key, what }] */
function everywhereKeyUses(platform) {
  return window.KeyboardKeys.keysFor(platform).flatMap(({ keys }) => keys.flatMap(({ key, what }) =>
    [...key.matchAll(/`([^`]+)`/g)].map((found) => ({ key: found[1], what: what.replace(/\*\*/g, '') }))));
}

const EVERYWHERE_TAKEN = (key) => `Another program or the system has ${key}, so it does not work here. Press another.`;

/** The two fields: the name of the setting, and what the other one is called. */
const EVERYWHERE_FIELDS = [
  { name: 'everywhereKey', other: 'the key for a small answer window' },
  { name: 'answerKey', other: 'the key that works everywhere' },
];

const anywhereSettings = {
  /** Main is asked when the settings open, and at each key that is pressed in the field. */
  wire(root) {
    for (const field of EVERYWHERE_FIELDS) this.wireKey(root, field);
  },

  wireKey(root, { name, other }) {
    const field = root.querySelector(`#sv-${name}`);
    if (!field) return;
    const say = (text, refused, more) => window.SettingsSay?.[refused ? 'wrong' : 'told'](field, text, more);
    field.addEventListener('focus', () => { field.placeholder = 'Press the key'; });
    field.addEventListener('blur', () => { field.placeholder = 'Off'; });
    const otherField = root.querySelector(`#sv-${EVERYWHERE_FIELDS.find((one) => one.name !== name).name}`);
    let asked = 0;
    window.api.everywhereKey(name).then(({ key, held }) => { if (key && !held && !asked) say(EVERYWHERE_TAKEN(key), true, { isQuiet: true }); }, () => {});
    field.addEventListener('keydown', async (e) => {
      const uses = [...everywhereKeyUses(window.api.platform), ...(otherField?.value ? [{ key: otherField.value, what: other }] : [])];
      const pressed = everywhereKeyOf(e, window.api.platform, uses);
      if (!pressed) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      const turn = ++asked;
      if (pressed.why) { say(pressed.why, true); return; }
      const free = await window.api.everywhereKeyFree(pressed.key, name).catch(() => false);
      if (turn !== asked) return; // another one was pressed since
      if (!free) { say(EVERYWHERE_TAKEN(pressed.key), true); return; }
      field.value = pressed.key;
      field.dispatchEvent(new Event('change', { bubbles: true })); // saves it (settings-save.js)
      say(`${pressed.key} works now, in every program.`, false);
    });
  },
};

if (typeof window !== 'undefined' && window.api?.onFromAnywhere) {
  window.api.onFromAnywhere((what) => {
    if (what === 'key-taken') { showQuickSwitchNote('Another program has the key that works everywhere'); return; }
    if (what === 'answer-key-taken') { showQuickSwitchNote('Another program has the key for the small answer window'); return; }
    if (what === 'ended') { showQuickSwitchNote('That session has ended'); return; }
    // A question on screen keeps the keyboard: it is asked before anything else.
    if (isDialogOpen() || document.querySelector('dialog[open]')) return;
    closeOpenMenus();
    if (what === 'switcher') openQuickSwitcher();
    if (what === 'new-session') window.StartBox.open();
  });
}

if (typeof module !== 'undefined' && module.exports) module.exports = { anywhereSettings, everywhereKeyOf };
