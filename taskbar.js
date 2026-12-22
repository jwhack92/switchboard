'use strict';
// The app's taskbar buttons: one overlay from all sessions on every window, and
// one short flash when an alarm is new. The alarms come from the function the
// rows use too (public/session-state.js).
//
// Windows may ignore all of it (small icons, a focus session), and it is called
// from a terminal's output callback: no failure here may reach the caller.

const { snapshotAlarms, groupStateOf, STATE_LABEL } = require('./public/session-state.js');

const FLASH_MS = 10000;
const SIZE = 16;
// Blue, green, red, alpha: the byte order of a bitmap on Windows.
const COLORS = { error: [0x70, 0x50, 0xe0, 0xff], attention: [0x50, 0xa0, 0xf0, 0xff] };

const worstOf = (alarms) => groupStateOf(alarms.map((a) => a.state)) || null;
const overlayKind = (snapshot, nowMs) => worstOf(snapshotAlarms(snapshot, nowMs));

/** The symbols of the rows: a red triangle for an error, an amber diamond for "needs you". */
function overlayBitmap(kind) {
  const bitmap = Buffer.alloc(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const dx = Math.abs(x - 7.5);
      const inside = kind === 'error'
        ? y >= 1 && y <= 14 && dx <= 0.5 + (y - 1) * 7 / 13
        : dx + Math.abs(y - 7.5) <= 8;
      if (inside) bitmap.set(COLORS[kind], (y * SIZE + x) * 4);
    }
  }
  return bitmap;
}

function createTaskbar({
  allWindows, ownerWindow, makeImage,
  now = Date.now,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  platform = process.platform,
}) {
  let kind = null;
  let image = null;
  let known = new Set();         // 'id:state' of the alarms at the last update
  let focusOrder = [];           // windows, the one focused last at the end
  const flashing = new Map();    // window -> the timer that ends its flash

  const attempt = (fn) => { try { return fn(); } catch { return undefined; } };

  function setOverlay(win) {
    if (platform !== 'win32') return;
    attempt(() => { if (!win.isDestroyed()) win.setOverlayIcon(image, kind ? STATE_LABEL[kind] : ''); });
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
    const next = worstOf(alarms);
    if (next !== kind) {
      kind = next;
      image = (kind && attempt(() => makeImage(kind))) || null;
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
    if (kind) setOverlay(win);
    win.on('focus', () => {
      focusOrder = [...focusOrder.filter((other) => other !== win), win];
      stopFlash(win);
      // One set before the window had its taskbar button may be lost.
      if (kind) setOverlay(win);
    });
    win.on('closed', () => {
      focusOrder = focusOrder.filter((other) => other !== win);
      stopFlash(win);
    });
  }

  return { update, noteWindow };
}

module.exports = { FLASH_MS, overlayKind, overlayBitmap, createTaskbar };
