'use strict';
// The app's taskbar buttons: one overlay from all sessions on every window, and
// one short flash when an alarm is new. The alarms come from the function the
// rows use too (public/session-state.js), so the button and the list say the same.
//
// The overlay is the number of sessions that need the user, else a triangle when
// one has an error. Elsewhere than on Windows the number goes on the dock or
// launcher. The pictures are public/taskbar-count/*.png, made by
// scripts/generate-taskbar-count.js.
//
// Windows may ignore all of it (small icons, a focus session), and it is called
// from a terminal's output callback: no failure here may reach the caller.

const path = require('path');
const { snapshotAlarms, callsUser, STATE_LABEL } = require('./public/session-state.js');

const FLASH_MS = 10000;
const SIZE = 16;
// Blue, green, red, alpha: the byte order of a bitmap on Windows.
const RED = [0x70, 0x50, 0xe0, 0xff];

/** The sessions that the count counts. One in error can ask too, and the status bar counts it. */
const askingIds = (snapshot, nowMs) => Object.entries(snapshot || {}).filter(([, entry]) => callsUser(entry, nowMs)).map(([id]) => id);

/** How many need the user, 'error', or null. */
function overlayMark(snapshot, nowMs) {
  const asking = askingIds(snapshot, nowMs).length;
  return asking || (snapshotAlarms(snapshot, nowMs).some(({ state }) => state === 'error') ? 'error' : null);
}

const pictureOf = (count) => path.join(__dirname, 'public', 'taskbar-count', `${count > 9 ? '9plus' : count}.png`);

/** What a screen reader says for the button. */
const wordsOf = (mark) => (mark === 'error' ? STATE_LABEL.error : mark === 1 ? '1 session needs you' : `${mark} sessions need you`);

/** The symbol of the rows for an error: a red triangle. */
function overlayBitmap() {
  const bitmap = Buffer.alloc(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const dx = Math.abs(x - 7.5);
      if (y >= 1 && y <= 14 && dx <= 0.5 + (y - 1) * 7 / 13) bitmap.set(RED, (y * SIZE + x) * 4);
    }
  }
  return bitmap;
}

/**
 * counts()          the setting; without it there is no overlay, only the flash
 * makeImage(mark)   the picture of a count, or of 'error'
 * onCount(mark)     told at every update, whatever the setting says: for the icon
 *                   in the notification area (from-anywhere.js)
 */
function createTaskbar({
  allWindows, ownerWindow, makeImage, counts, setBadge, onCount = () => {},
  now = Date.now,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  platform = process.platform,
}) {
  let mark = null;
  let image = null;
  let known = new Set();         // 'id:state' of the alarms at the last update
  let focusOrder = [];           // windows, the one focused last at the end
  const flashing = new Map();    // window -> the timer that ends its flash

  const attempt = (fn) => { try { return fn(); } catch { return undefined; } };

  function setOverlay(win) {
    if (platform !== 'win32') return;
    attempt(() => { if (!win.isDestroyed()) win.setOverlayIcon(image, mark ? wordsOf(mark) : ''); });
  }

  function stopFlash(win) {
    if (!flashing.has(win)) return;
    clearTimer(flashing.get(win));
    flashing.delete(win);
    attempt(() => { if (!win.isDestroyed()) win.flashFrame(false); });
  }

  function flash(win) {
    attempt(() => {
      if (win.isDestroyed() || (win.isFocused() && !win.isMinimized())) return;
      clearTimer(flashing.get(win));
      flashing.set(win, setTimer(() => stopFlash(win), FLASH_MS));
      win.flashFrame(true);
    });
  }

  /** Called with every change of the signals and with the scanner's tick. */
  function update(snapshot) {
    const alarms = snapshotAlarms(snapshot, now());
    const found = overlayMark(snapshot, now());
    attempt(() => onCount(found));
    const next = counts() ? found : null;
    if (next !== mark) {
      mark = next;
      if (platform === 'win32') image = (mark && attempt(() => makeImage(mark))) || null;
      else attempt(() => setBadge(Number(mark) || 0));
      for (const win of attempt(allWindows) || []) setOverlay(win);
    }
    // A session that got another id while its alarm is lit is no new alarm.
    const fresh = alarms.filter(({ id, state, priorIds }) => ![id, ...priorIds].some((held) => known.has(held + ':' + state)));
    known = new Set(alarms.map(({ id, state }) => id + ':' + state));
    const shownBy = fresh.map(({ id }) => attempt(() => ownerWindow(id)) || focusOrder.at(-1));
    for (const win of new Set(shownBy)) if (win) flash(win);
  }

  /** Every app window, once, when it is made. */
  function noteWindow(win) {
    if (mark) setOverlay(win);
    win.on('focus', () => {
      focusOrder = [...focusOrder.filter((other) => other !== win), win];
      stopFlash(win);
      // One set before the window had its taskbar button may be lost.
      if (mark) setOverlay(win);
    });
    win.on('closed', () => {
      focusOrder = focusOrder.filter((other) => other !== win);
      stopFlash(win);
    });
  }

  return { update, noteWindow };
}

module.exports = { FLASH_MS, overlayMark, askingIds, wordsOf, overlayBitmap, pictureOf, createTaskbar };
