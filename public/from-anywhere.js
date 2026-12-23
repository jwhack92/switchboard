// From other programs: the part of the global settings about the two keys that work
// everywhere and the icon in the notification area, and what a window does when
// one of them brought it to the front. Main does the rest (from-anywhere.js there).
//
// everywhereKeyOf is pure. The rest reads when called: isMac (terminal-manager.js),
// isDialogOpen (dialogs.js), openQuickSwitcher, showQuickSwitchNote (quick-switcher.js),
// closeOpenMenus (open-menus.js), escapeHtml (utils.js), StartBox, KeyboardKeys.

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

const EVERYWHERE_TAKEN = (key) => `Another program or the system has ${key}, so it does not work here. Press another key.`;

/** The two fields: the name of the setting, and what stands beside it. */
const EVERYWHERE_FIELDS = [
  { name: 'everywhereKey', label: 'Key that works everywhere', other: 'the key for a small answer window',
    text: 'While you are in another program, it brings up the next session that needs you, or the quick switcher when none does. Pressed in Switchboard, it takes you back to that program.' },
  { name: 'answerKey', label: 'Key for a small answer window', other: 'the key that works everywhere',
    text: 'In any program it opens a small window with what waits for you, the oldest first: answer a question or send the next message there, and go on with your work. Press it again, or Esc, to close it.' },
];

const anywhereSettings = {
  /** What is stored, or the app's default. valueOf(key) is fieldValue of the panel. */
  values(valueOf) {
    const key = (name) => { const value = valueOf(name, ''); return typeof value === 'string' ? value : ''; };
    return { everywhereKey: key('everywhereKey'), answerKey: key('answerKey'), trayIcon: valueOf('trayIcon', false) === true };
  },

  html({ trayIcon, ...keys }) {
    const example = { everywhereKey: isMac ? 'Ctrl+Option+J' : 'Ctrl+Alt+J', answerKey: isMac ? 'Ctrl+Option+K' : 'Ctrl+Alt+K' };
    return `${EVERYWHERE_FIELDS.map(({ name, label, text }) => `
        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label" id="sv-${name}-label">${label}</span>
            <div class="settings-description" id="sv-${name}-text">${text}</div>
            <div class="settings-description anywhere-says" id="sv-${name}-says" role="status">Click the field and press the key, for example ${example[name]}. If nothing happens, another program has that one.</div>
          </div>
          <div class="settings-field-control">
            <input type="text" class="settings-input anywhere-key" id="sv-${name}" readonly placeholder="Off" value="${escapeHtml(keys[name] || '')}" aria-labelledby="sv-${name}-label" aria-describedby="sv-${name}-text sv-${name}-says">
          </div>
        </div>
`).join('')}
        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label" id="sv-trayIcon-label">Icon in the notification area</span>
            <div class="settings-description" id="sv-trayIcon-text">An icon ${isMac ? 'in the menu bar' : 'beside the clock'} that says how many sessions need you. A click leads to the one that has waited longest, or to the window used last, and its menu lists the sessions that need you or work and opens the small answer window.${window.api.platform === 'win32' ? ' Windows may put it behind the arrow there: drag it out to keep it in view.' : ''} ${isMac ? 'After its last window is closed the app goes on running without a window, as before. Quit in the menu ends it.' : 'Closing the last window still quits.'}</div>
          </div>
          <div class="settings-field-control">
            <label class="settings-toggle"><input type="checkbox" id="sv-trayIcon" aria-labelledby="sv-trayIcon-label" aria-describedby="sv-trayIcon-text"${trayIcon ? ' checked' : ''}><span class="settings-toggle-slider"></span></label>
          </div>
        </div>`;
  },

  /** Main is asked when the settings open, and at each key that is pressed in the field. */
  wire(root) {
    for (const field of EVERYWHERE_FIELDS) this.wireKey(root, field);
  },

  wireKey(root, { name, other }) {
    const field = root.querySelector(`#sv-${name}`);
    const line = root.querySelector(`#sv-${name}-says`);
    if (!field || !line) return;
    const say = (text, refused) => {
      line.textContent = text;
      line.classList.toggle('notify-refused', refused);
    };
    const otherField = root.querySelector(`#sv-${EVERYWHERE_FIELDS.find((one) => one.name !== name).name}`);
    let asked = 0;
    window.api.everywhereKey(name).then(({ key, held }) => { if (key && !held && !asked) say(EVERYWHERE_TAKEN(key), true); }, () => {});
    field.addEventListener('keydown', async (e) => {
      const uses = [...everywhereKeyUses(window.api.platform), ...(otherField?.value ? [{ key: otherField.value, what: other }] : [])];
      const pressed = everywhereKeyOf(e, window.api.platform, uses);
      if (!pressed) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      const turn = ++asked;
      const answer = (...args) => { say(...args); window.SettingsSay?.show(line); };
      if (pressed.why) { answer(pressed.why, true); return; }
      const free = await window.api.everywhereKeyFree(pressed.key, name).catch(() => false);
      if (turn !== asked) return; // another one was pressed since
      if (!free) { answer(EVERYWHERE_TAKEN(pressed.key), true); return; }
      field.value = pressed.key;
      field.dispatchEvent(new Event('input', { bubbles: true })); // for the mark beside it
      answer(`${pressed.key} is free. It works once you save.`, false);
    });
  },

  read(root) {
    return { ...Object.fromEntries(EVERYWHERE_FIELDS.map(({ name }) => [name, root.querySelector(`#sv-${name}`)?.value ?? ''])), trayIcon: root.querySelector('#sv-trayIcon').checked };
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
