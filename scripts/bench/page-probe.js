'use strict';

// What the bench puts into a page of the running app, through the debugging
// port. The app's own code has nothing for it. The function is sent as text: it
// sees nothing of this file.

/** Its clock is performance.now(); toWall() makes it the time of day, which all processes share. */
function pageProbe() {
  const probe = window.__bench = { pauses: [] };
  const toWall = (ms) => performance.timeOrigin + ms;
  const keep = (list) => {
    for (const { startTime, duration } of list.getEntries()) probe.pauses.push({ at: toWall(startTime + duration), ms: duration });
  };
  // Chromium notes what held up a page for 50 ms or more, also before this was asked for.
  new PerformanceObserver(keep).observe({ type: 'longtask', buffered: true });

  probe.firstPaint = () => {
    const [entry] = performance.getEntriesByName('first-contentful-paint');
    return entry && toWall(entry.startTime);
  };

  /** Waits for test() to be true and for that frame to be drawn. The time of day then. */
  probe.seen = (test, ms) => new Promise((resolve, reject) => {
    const until = performance.now() + ms;
    const look = () => {
      let is = false;
      try { is = test(); } catch {}
      if (is) setTimeout(() => resolve(toWall(performance.now())));
      else if (performance.now() > until) reject(new Error(`no answer in ${ms / 1000} s`));
      else requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });

  /** How long after the next event of this kind test() became true. The event's own time is when it reached the window. */
  probe.after = (type, test, ms) => {
    probe.waiting = new Promise((resolve, reject) => {
      const giveUp = setTimeout(() => reject(new Error(`no ${type} arrived`)), ms);
      addEventListener(type, (event) => {
        clearTimeout(giveUp);
        const from = toWall(event.timeStamp);
        probe.seen(test, ms).then((at) => resolve(at - from), reject);
      }, { capture: true, once: true });
    });
    probe.waiting.catch(() => {}); // asked for later
  };

  /** The session is the one on screen and its terminal shows something. */
  probe.showsText = (id) => {
    const entry = window._openSessions.get(id);
    if (!entry || activeSessionId !== id || !entry.terminal.element?.offsetParent) return false;
    const buffer = entry.terminal.buffer.active;
    for (let i = 0; i < entry.terminal.rows; i++) if (buffer.getLine(buffer.viewportY + i)?.translateToString(true)) return true;
    return false;
  };
  probe.promptLine = (id) => {
    const buffer = window._openSessions.get(id).terminal.buffer.active;
    return buffer.getLine(buffer.baseY + buffer.cursorY).translateToString(true);
  };
  /** The sessions in the list, counted as it shows them: rows, and "+ 12 older" for those it has folded away. */
  probe.listed = () => {
    let count = document.querySelectorAll('.session-item:not(.sessions-older *)').length;
    for (const label of document.querySelectorAll('.sessions-more-label')) count += Number(/\d+/.exec(label.textContent)?.[0] || 0);
    return count;
  };
  probe.rowTitle = (id) => document.getElementById(`si-${id}`)?.querySelector('.session-summary')?.textContent;
}

module.exports = { pageProbeText: `(${pageProbe})()` };
