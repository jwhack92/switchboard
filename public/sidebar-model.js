// The Sessions sidebar's rules that need no page: what a row's age says, which
// sessions share a folded group, how a folder is named, and the symbol of each
// state. Plain functions, so node can test them.
(function () {
  const SessionState = typeof window !== 'undefined' ? window.SessionState : require('./session-state.js');
  const MIN = 60000;
  const HOUR = 60 * MIN;
  const DAY = 24 * HOUR;
  const RECENT_CLOSED_MS = 7 * DAY;    // a folder with nothing open is still near at hand this long

  /** Short enough for a one-line row: 'now', '5m', '3h', '2d', '6w'. */
  function ageText(modifiedMs, nowMs) {
    const ms = nowMs - modifiedMs;
    if (!Number.isFinite(ms)) return '';
    if (ms < MIN) return 'now';
    if (ms < HOUR) return Math.floor(ms / MIN) + 'm';
    if (ms < DAY) return Math.floor(ms / HOUR) + 'h';
    if (ms < 7 * DAY) return Math.floor(ms / DAY) + 'd';
    return Math.floor(ms / (7 * DAY)) + 'w';
  }

  /**
   * The sessions as list items, in their order. Folding puts those of one plan
   * (slug) under one item at the place of the first of them. Only old sessions
   * are folded: a folded group starts closed and could hide an alarm.
   */
  function groupBySlug(sessions, { fold }) {
    const items = [];
    const groups = new Map();
    for (const session of sessions) {
      const group = fold && session.slug ? groups.get(session.slug) : null;
      if (group) { group.sessions.push(session); continue; }
      const item = { kind: 'row', session };
      items.push(item);
      if (fold && session.slug) groups.set(session.slug, { item, slug: session.slug, sessions: [session] });
    }
    for (const { item, slug, sessions: held } of groups.values()) {
      if (held.length === 1) continue;
      delete item.session;
      Object.assign(item, { kind: 'slug', slug, sessions: held });
    }
    return items;
  }

  /** 'tools/release-bot' in two parts, so that a narrow header can drop the first. */
  function splitFolderLabel(label) {
    const cut = label.lastIndexOf('/') + 1;
    return { parent: label.slice(0, cut), leaf: label.slice(cut) };
  }

  /**
   * What lies wholly outside the visible part of the list, one chip per kind of
   * alarm and edge. Errors come first.
   */
  function edgeChips(items, viewTop, viewBottom) {
    const chips = (where, isOut) => ['error', 'attention'].flatMap((kind) => {
      const n = items.reduce((sum, item) => (item.kind === kind && isOut(item) ? sum + item.count : sum), 0);
      return n ? [{ kind, n, text: `${SessionState.alarmText(kind, n)} ${where}` }] : [];
    });
    return {
      above: chips('above', (item) => item.bottom <= viewTop),
      below: chips('below', (item) => item.top >= viewBottom),
    };
  }

  /** The index of the first item of a kind below fromTop, from the top again after the last; -1 for none. */
  function nextAlarm(items, kind, fromTop) {
    const below = items.findIndex((item) => item.kind === kind && item.top > fromTop);
    return below >= 0 ? below : items.findIndex((item) => item.kind === kind);
  }

  const rowlessAlarms = (alarmIds, rowIds) => alarmIds.filter((id) => !rowIds.has(id));

  /** The row height at which all rows fit, within what is still easy to read and hit. foldsPx: the lines of folded sessions. */
  function fitRowHeight({ availablePx, rows, headers, foldsPx = 0, countLinePx = 22, headerPx = 25, maxPx = 32, minPx = 26 }) {
    if (!rows) return maxPx;
    const fit = Math.floor((availablePx - countLinePx - headers * headerPx - foldsPx) / rows);
    return Math.min(maxPx, Math.max(minPx, fit));
  }

  // Each state has a shape of its own, so that color is never all that tells
  // them apart. currentColor: the stylesheet gives the color.
  const svg = (body) => `<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">${body}</svg>`;
  const TRIANGLE = svg('<path d="M6 1 11.5 11H.5z" fill="currentColor"/>');
  const DIAMOND = svg('<path d="M6 .5 11.5 6 6 11.5.5 6z" fill="currentColor"/>');
  const HOURGLASS = svg('<path d="M3 1.2h6M3 10.8h6M3.6 1.2c0 3 4.8 6.6 4.8 9.6M8.4 1.2c0 3-4.8 6.6-4.8 9.6" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>');
  const STATE_SYMBOLS = {
    error: TRIANGLE,
    attention: DIAMOND,
    long: HOURGLASS,
    // Open at one side; the finished ring is closed.
    running: svg('<circle cx="6" cy="6" r="4" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="19 6.1" stroke-linecap="round"/>'),
    ready: svg('<circle cx="6" cy="6" r="4" fill="none" stroke="currentColor" stroke-width="2"/>'),
    idle: svg('<circle cx="6" cy="6" r="2.5" fill="currentColor"/>'),
  };
  const PILL_SYMBOLS = {
    error: TRIANGLE,
    attention: DIAMOND,
    long: HOURGLASS,
    workflow: svg('<path d="M2.5 6h2.5l2.5-3.5h2M5 6l2.5 3.5h2" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>'),
  };

  const api = {
    RECENT_CLOSED_MS, ageText, groupBySlug, splitFolderLabel, edgeChips, nextAlarm, rowlessAlarms, fitRowHeight,
    stateSymbol: (state) => STATE_SYMBOLS[state] || '',
    pillSymbol: (kind) => PILL_SYMBOLS[kind] || '',
  };

  if (typeof window !== 'undefined') window.SidebarModel = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
