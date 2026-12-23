'use strict';
// The way to the sessions while another program is in front: a key that works
// everywhere, and an icon in the notification area; and a second key, which opens
// the small window for answers (answer-box.js). All are off until the user wants
// them (everywhereKey, trayIcon, answerKey in the global settings).
//
// Nothing polls. changed() comes from taskbar.js, which alone decides what is
// counted; the settings are applied when they are saved. The functions down to
// createFromAnywhere are pure. The page's part is public/from-anywhere.js.

const path = require('path');
const { askingIds, wordsOf } = require('./taskbar');
const { works } = require('./keep-awake');
const { plainLine } = require('./session-notify');
const { bringToFront } = require('./window-front');

/** A key held down calls again after up to 750 ms, and then many times a second. */
const HELD_MS = 800;
const MENU_MAX = 15;
const PICTURE_SIZE = 32;

/**
 * The session to go to, or null. The one that waits longest comes first; one that
 * was shown already comes again when all were, or when it asks something new.
 *   asking    [{ id, since }]
 *   shownFor  id -> the `since` it was shown for; it is brought up to date here
 */
function nextToShow(asking, shownFor) {
  const inOrder = [...asking].sort((a, b) => a.since - b.since);
  for (const id of [...shownFor.keys()]) if (!asking.some((one) => one.id === id)) shownFor.delete(id);
  if (!inOrder.length) return null;
  let next = inOrder.find(({ id, since }) => shownFor.get(id) !== since);
  if (!next) { shownFor.clear(); [next] = inOrder; }
  shownFor.set(next.id, next.since);
  return next.id;
}

/** mark: what taskbar.js says is to be counted. */
function trayWords(mark, name = 'Switchboard') {
  if (mark === 'error') return `${name}: a session has an error`;
  return `${name}: ${mark ? wordsOf(mark) : 'no session needs you'}`;
}

/** What the menu lists: those that ask before those that work, `max` in all. */
function trayList(snapshot, nowMs, sinceOf, max = MENU_MAX) {
  const asking = askingIds(snapshot, nowMs).sort((a, b) => sinceOf(a) - sinceOf(b));
  const working = Object.keys(snapshot).filter((id) => works(snapshot[id]) && !asking.includes(id));
  const listed = asking.slice(0, max);
  const rest = working.slice(0, max - listed.length);
  return { asking, working, listed: [...listed, ...rest], more: asking.length + working.length - listed.length - rest.length };
}

/** A name comes from a transcript: one plain line, in which "&" underlines nothing. */
const menuLabel = (name, folder) => [plainLine(name, 60), plainLine(folder, 30)].filter(Boolean).join(' · ').replace(/&/g, '&&');

/** act: { show(id), answer(), start(), quit() } */
function trayTemplate({ asking, working, listed, more }, labelOf, act) {
  const row = (id) => ({ id, label: labelOf(id), click: () => act.show(id) });
  const title = (label) => ({ label, enabled: false });
  return [
    ...(asking.length ? [title(wordsOf(asking.length)), ...listed.filter((id) => asking.includes(id)).map(row)] : []),
    ...(working.length ? [title(`${working.length} working`), ...listed.filter((id) => working.includes(id)).map(row)] : []),
    ...(more ? [title(`${more} more in the window`)] : []),
    ...(asking.length + working.length ? [] : [title('No session needs you or works')]),
    { type: 'separator' },
    { label: 'Answer in a small window', click: act.answer },
    { label: 'New session…', click: act.start },
    { type: 'separator' },
    { label: 'Quit', click: act.quit },
  ];
}

/**
 * settings()       the global settings with the defaults filled in
 * snapshot()       session-signals.js
 * findSession(id)  { id, session } under the id it has now; session is null when it has ended
 * makeImage(mark)  the picture of a count or of 'error', as on the taskbar button
 * ending()         a quit is under way, or the computer shuts down
 * answerBox        { toggle(), open() }: the small window for answers
 * name             what the icon calls the app: two copies have two icons that look the same
 */
function createFromAnywhere({
  electron: { app, ipcMain, globalShortcut, Menu, nativeImage, Tray }, registry, log, settings, snapshot, findSession, titleOf, makeImage, ending, newWindow, answerBox,
  platform = process.platform, now = Date.now, name = 'Switchboard',
}) {
  let order = [];            // ids of the windows, the one used last at the end
  // Each by the name of its setting. key: the one the user chose; held: whether the system gave it to us.
  const keys = {
    everywhereKey: { key: '', held: false, run: once(pressed) },
    answerKey: { key: '', held: false, run: once(() => answerBox.toggle()) },
  };
  let tray = null;
  let mark = null;
  let menuKey = '';          // what the menu of Linux says now
  let over = false;
  const shownFor = new Map();

  // --- The windows ---

  app.on('browser-window-focus', (_event, win) => {
    // A new window can be in front before it is registered. lastUsed() skips what is no window of the app.
    order = [...order.filter((id) => id !== win.id && registry.windowById(id)), win.id];
    keyAgain();
  });

  const lastUsed = () => order.map((id) => registry.windowById(id)).filter(Boolean).at(-1) || registry.allWindows()[0] || null;

  /** The window used last, in front. Null when there was none, and one is on its way. */
  function comeToFront() {
    const win = lastUsed();
    if (!win) { newWindow(); return null; }
    bringToFront(win);
    return win;
  }

  function comeAnd(step, ...more) {
    if (platform === 'darwin') app.focus({ steal: true }); // the app is hidden after goBack()
    const win = comeToFront();
    if (win) registry.sendTo(win.id, step, ...more);
  }

  function show(id) {
    if (over || ending()) return;
    const { id: liveId, session } = findSession(id);
    // One that ended while the menu was open: showing it would start it again.
    if (!session || session.exited) { comeAnd('from-anywhere', 'ended'); return; }
    if (platform === 'darwin') app.focus({ steal: true });
    if (!registry.focusSession(liveId)) comeAnd('show-session', liveId);
  }

  const sinceOf = (id) => findSession(id).session?.sig?.needsYouSinceMs ?? 0;

  function come() {
    if (over || ending()) return;
    const next = nextToShow(askingIds(snapshot(), now()).map((id) => ({ id, since: sinceOf(id) })), shownFor);
    if (next) show(next); else comeAnd('from-anywhere', 'switcher');
  }

  /** The icon: to the session that waits longest. Without one the app comes to the front, and nothing opens in it. */
  function clicked() {
    if (over || ending()) return;
    if (askingIds(snapshot(), now()).length) { come(); return; }
    if (platform === 'darwin') app.focus({ steal: true });
    comeToFront();
  }

  /**
   * The keyboard goes back to the program from before, and the window stays where
   * it is. On Windows blur() puts the next window below in front. That is
   * the program, unless the user went on to another window of ours, which then
   * lies between the two: Electron cannot reach past it. Minimizing would take the
   * window off the screen. A Mac gives the place back only for a whole app.
   */
  function goBack(win) {
    if (platform === 'darwin') app.hide(); else win.blur();
  }

  /** What a key does, once for each press. */
  function once(run) {
    let calledAt = -Infinity;
    return () => {
      const at = now();
      const repeats = at - calledAt < HELD_MS;
      calledAt = at;
      if (!repeats && !over && !ending()) run();
    };
  }

  function pressed() {
    const front = registry.allWindows().find((win) => win.isFocused() && !win.isMinimized());
    if (front) goBack(front); else come();
  }

  // --- The keys ---

  function take(accelerator, run) {
    try { return globalShortcut.register(accelerator, run) === true; } catch (err) {
      log.warn(`[everywhere] ${accelerator} is no key:`, err.message);
      return false;
    }
  }

  function letGo(one) {
    if (one.held) globalShortcut.unregister(one.key);
    one.held = false;
  }

  function takeFor(one) {
    one.held = take(one.key, one.run);
    log[one.held ? 'info' : 'warn'](one.held ? `[everywhere] the key is ${one.key}` : `[everywhere] another program has the key ${one.key}`);
  }

  /** Those that go are let go first: the two can have changed places. */
  function setKeys(wanted) {
    const changed = Object.entries(keys).filter(([name, one]) => !(wanted[name] === one.key && (one.held || !one.key)));
    for (const [, one] of changed) letGo(one);
    for (const [name, one] of changed) {
      one.key = wanted[name];
      if (one.key && !isOfOther(one, one.key)) attempt('the key', () => takeFor(one));
    }
  }

  /** The program that had a key may have ended since. Tried when a window comes to the front and when the settings ask. */
  function keyAgain() {
    for (const one of Object.values(keys)) {
      if (over || one.held || !one.key || isOfOther(one, one.key) || !take(one.key, one.run)) continue;
      one.held = true;
      log.info(`[everywhere] the key ${one.key} was free again`);
    }
  }

  /** The other key of ours has it: the system would not say so on every platform. */
  const isOfOther = (one, key) => Object.values(keys).some((other) => other !== one && other.held && other.key === key);
  const named = (name) => (Object.hasOwn(keys, name) ? keys[name] : keys.everywhereKey);

  ipcMain.handle('everywhere-key', (_event, name) => { keyAgain(); const { key, held } = named(name); return { key, held }; });
  // Taken for a moment: there is no other way to ask.
  ipcMain.handle('everywhere-key-free', (_event, wanted, name) => {
    if (typeof wanted !== 'string' || !wanted || over) return false;
    const one = named(name);
    // The one that is stored: the form has nothing to save then, so it is taken for good.
    if (wanted === one.key) { keyAgain(); return one.held; }
    // It is ours, and goes to this one when both are saved: the form has looked at the other field.
    if (isOfOther(one, wanted)) return true;
    if (!take(wanted, () => {})) return false;
    globalShortcut.unregister(wanted);
    return true;
  });

  // --- The icon ---

  function picture() {
    const image = (mark && makeImage(mark)) || nativeImage.createFromPath(path.join(__dirname, 'build', 'icon.png'));
    const small = image.resize({ width: PICTURE_SIZE, height: PICTURE_SIZE, quality: 'best' });
    // In the menu bar of a Mac a size is in points: 16 of them, sharp on every screen.
    return platform === 'darwin' ? nativeImage.createFromBuffer(small.toPNG(), { scaleFactor: 2 }) : small;
  }

  const labelOf = (id) => {
    const { session } = findSession(id);
    const folder = path.basename(String(session?.projectPath || '').replace(/\\/g, '/'));
    return menuLabel(session?.isPlainTerminal ? 'Terminal' : titleOf(id) || 'New session', folder);
  };

  function start() {
    if (!over && !ending()) comeAnd('from-anywhere', 'new-session');
  }

  const template = () => trayTemplate(trayList(snapshot(), now(), sinceOf), labelOf, { show, answer: () => answerBox.open(), start, quit: () => app.quit() });

  /** Linux shows a menu that was given to it before; elsewhere it is made at the click. */
  function giveMenu() {
    if (platform !== 'linux') return;
    const rows = template();
    const says = JSON.stringify(rows);
    if (says === menuKey) return;
    menuKey = says;
    tray.setContextMenu(Menu.buildFromTemplate(rows));
  }

  function setTray(wanted) {
    if (wanted === !!tray) return;
    if (!wanted) { tray.destroy(); tray = null; menuKey = ''; return; }
    tray = new Tray(picture());
    tray.setToolTip(trayWords(mark, name));
    tray.on('click', clicked);
    if (platform !== 'linux') tray.on('right-click', () => tray.popUpContextMenu(Menu.buildFromTemplate(template())));
    giveMenu();
  }

  function attempt(what, run) {
    try { run(); } catch (err) { log.warn(`[everywhere] ${what}:`, err.message); }
  }

  function apply() {
    const { everywhereKey, answerKey, trayIcon } = settings();
    const text = (key) => (typeof key === 'string' ? key : '');
    setKeys({ everywhereKey: text(everywhereKey), answerKey: text(answerKey) });
    attempt('the icon', () => setTray(trayIcon === true));
  }

  // Not before-quit: that one can still be called off. The first of two, when the quit waits for terminals.
  app.on('will-quit', () => {
    if (over) return;
    over = true;
    for (const one of Object.values(keys)) attempt('the key', () => letGo(one));
    attempt('the icon', () => setTray(false));
  });

  return {
    show,
    /** Once the app is ready, and only in the instance that stays. */
    start: apply,
    /** Some global settings were saved; patch has the ones that were. */
    settingsSaved(patch) {
      if (over || !['everywhereKey', 'answerKey', 'trayIcon'].some((name) => name in patch)) return;
      apply();
      // It was free when it was chosen. The form is closed by now, so the page says it in a note.
      const refused = Object.keys(keys).find((name) => name in patch && keys[name].key && !keys[name].held);
      const win = refused && lastUsed();
      if (win) registry.sendTo(win.id, 'from-anywhere', refused === 'answerKey' ? 'answer-key-taken' : 'key-taken');
    },
    /** taskbar.js counted: next is a number, 'error' or null. */
    changed(next) {
      const isNew = next !== mark;
      mark = next;
      if (!tray) return;
      attempt('the icon', () => {
        if (isNew) { tray.setImage(picture()); tray.setToolTip(trayWords(mark, name)); }
        giveMenu();
      });
    },
  };
}

module.exports = { createFromAnywhere, nextToShow, trayWords, trayList, trayTemplate, menuLabel, HELD_MS, MENU_MAX };
