// The Sessions sidebar's rules that need no page: what a row's age says, which
// sessions share a folded group, how a folder is named, and the symbol of each
// state. Plain functions, so node can test them.
(function () {
  const SessionState = typeof window !== 'undefined' ? window.SessionState : require('./session-state.js');
  const samePath = (path) => (typeof window !== 'undefined' ? samePathKey : require('./worktree-groups').samePathKey)(path).replace(/\\/g, '/');
  const MIN = 60000;
  const HOUR = 60 * MIN;
  const DAY = 24 * HOUR;
  const RECENT_CLOSED_MS = 30 * DAY;    // a folder with nothing open is still near at hand this long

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

  const times = new WeakMap();
  /** When it was last used, 0 for unknown. Kept, for a render asks this of every session, and there can be thousands. */
  function usedMs(session) {
    const known = times.get(session);
    if (known && known.modified === session.modified) return known.ms;
    const ms = new Date(session.modified).getTime() || 0;
    times.set(session, { modified: session.modified, ms });
    return ms;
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

  /**
   * What a filter of the View menu leaves. filter: true for those it names, 'not' for all but
   * those (it is turned round), false when it is off.
   */
  const passes = (filter, isOne) => !filter || (filter === 'not' ? !isOne : !!isOne);

  /** What stands in its project's group: a live session, one that needs you or broke, a pinned one, one not read yet, one set aside until later. */
  const isAboveFold = ({ alive, alarm, starred, unread = false, aside = false }) => alive || alarm || starred || unread || aside;

  /**
   * The paths in the stored order. One that it does not hold yet comes first, or
   * last if it is one of lastPaths (Scratch): where project-order.js will put it.
   */
  function arrangeGroups(order, paths, { lastPaths = [] } = {}) {
    const at = new Map(order.map((path, i) => [path, i]));
    const place = (path) => at.get(path) ?? (lastPaths.includes(path) ? order.length : -1);
    return [...paths].sort((a, b) => place(a) - place(b));
  }

  /** The project that one dropped on another is to stand before, for moveFolder() in project-order.js; null: at the end. */
  function dropBefore(order, dragged, overPath, after) {
    if (!after || !order.includes(overPath)) return overPath;
    return order.slice(order.indexOf(overPath) + 1).find((path) => path !== dragged) ?? null;
  }

  /**
   * Where each project or worktree goes, the order kept: open ones first, below
   * them a header for each closed one still near at hand, with a star, or with a
   * task that runs or failed: the header is what shows it, and its click opens it in place. The rest are only in the Older
   * fold. lastUsedMs: of its newest session, 0 for none. stays: opened in place, it stays there when a
   * session of it starts.
   */
  function classifyGroups(groups, nowMs) {
    const places = { open: [], recent: [], rest: [] };
    for (const { path, hasAboveFold, hasTaskBadge, starred, lastUsedMs, isTemporary = false, stays = false } of groups) {
      const isNear = nowMs - lastUsedMs <= RECENT_CLOSED_MS && !isTemporary;
      const place = stays ? 'recent' : hasAboveFold ? 'open' : hasTaskBadge || starred || isNear ? 'recent' : 'rest';
      places[place].push(path);
    }
    return places;
  }

  /**
   * A folder for one task, that nobody comes back to: in the temporary folder of the system (tempFolder, '' for unknown),
   * in the scratchpad of a session, or called tmp or temp.
   */
  function isTemporaryFolder(path, tempFolder = '') {
    const key = samePath(path);
    const temp = samePath(tempFolder).replace(/\/+$/, '');
    return (!!temp && key.startsWith(`${temp}/`)) || /\/scratchpad(?:\/|$)/i.test(key) || /(?:^|[/_.-])te?mp\/?$/i.test(key);
  }

  /**
   * Everything else, by folder: the folder used last first, and in each the
   * newest session first. preview: the ones shown until all are asked for - the
   * recent ones, or in a folder with none of those simply its newest.
   * Folders with no session come last: they stand nowhere else, and are not counted.
   * closed: only its line is drawn, so nothing is put in order. usedAt, isKept: list-stays.js
   */
  function olderFold(folders, { visibleSessionCount, sessionMaxAgeDays, nowMs, closed = false, usedAt = usedMs, isKept = () => false }) {
    const oldest = nowMs - sessionMaxAgeDays * DAY;
    const listed = closed ? folders.map((folder) => ({ ...folder, total: folder.sessions.length })) : folders.map((folder) => {
      const { sessions } = folder;
      const newestFirst = [...sessions].sort((a, b) => usedAt(b) - usedAt(a));
      const newest = newestFirst.slice(0, visibleSessionCount);
      const recent = newest.filter((session) => usedMs(session) >= oldest);
      return { ...folder, lastUsedMs: newest.length ? usedAt(newest[0]) : 0, sessions: newestFirst, preview: [...(recent.length ? recent : newest), ...newestFirst.filter(isKept)], total: sessions.length };
    });
    return {
      sessionCount: listed.reduce((sum, folder) => sum + folder.total, 0),
      folderCount: listed.filter((folder) => folder.total).length,
      folders: closed ? listed : listed.sort((a, b) => b.lastUsedMs - a.lastUsedMs),
    };
  }

  /**
   * The older sessions that stand under the name of a project opened in place, its worktrees' among
   * them: the newest ones, or all. rows: Map path -> its sessions, the newest first; more: how many are left out;
   * fewer: all of them stand there, and the newest alone would be fewer.
   */
  function openHere(folders, { visibleSessionCount, all = false, usedAt = usedMs, isKept = () => false }) {
    const newestFirst = folders.flatMap(({ path, sessions }) => sessions.map((session) => ({ path, session })))
      .sort((a, b) => usedAt(b.session) - usedAt(a.session));
    const shown = all ? newestFirst : newestFirst.filter(({ session }, i) => i < visibleSessionCount || isKept(session));
    const rows = new Map([...Map.groupBy(shown, ({ path }) => path)].map(([path, own]) => [path, own.map(({ session }) => session)]));
    return { rows, more: newestFirst.length - shown.length, fewer: shown.length > visibleSessionCount };
  }

  function foldLabel({ sessionCount, folderCount, folders }) {
    const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
    if (!sessionCount) return `${count(folders.length, 'folder')} with no sessions`;
    return `Older · ${count(sessionCount, 'session')} in ${count(folderCount, 'folder')}`;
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

  /** The row height at which all rows fit, within what is still easy to read and hit. foldsPx: the line of the Older fold. */
  function fitRowHeight({ availablePx, rows, headers, foldsPx = 0, countLinePx = 22, headerPx = 25, maxPx = 32, minPx = 26 }) {
    if (!rows) return maxPx;
    const fit = Math.floor((availablePx - countLinePx - headers * headerPx - foldsPx) / rows);
    return Math.min(maxPx, Math.max(minPx, fit));
  }

  // Each kind has a shape of its own, so that color is never all that tells
  // them apart. currentColor: the stylesheet gives the color.
  const svg = (body) => `<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">${body}</svg>`;
  const TRIANGLE = svg('<path d="M6 1 11.5 11H.5z" fill="currentColor"/>');
  const DIAMOND = svg('<path d="M6 .5 11.5 6 6 11.5.5 6z" fill="currentColor"/>');
  const RING = svg('<circle cx="6" cy="6" r="4" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="19 6.1" stroke-linecap="round"/>');
  const HOURGLASS = svg('<path d="M3 1.2h6M3 10.8h6M3.6 1.2c0 3 4.8 6.6 4.8 9.6M8.4 1.2c0 3-4.8 6.6-4.8 9.6" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>');
  const CLOCK = svg('<circle cx="6" cy="6" r="5" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M6 3.2V6l1.9 1.4" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>');
  const STATE_SYMBOLS = {
    error: TRIANGLE,
    attention: DIAMOND,
    long: RING,    // it works too: for how long, its row says
    running: RING,
    ready: svg('<path d="M1.6 6.6 4.6 9.6 10.4 2.8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>'),
    idle: svg('<circle cx="6" cy="6" r="2.5" fill="currentColor"/>'),
    aside: CLOCK,
  };
  const PILL_SYMBOLS = {
    error: TRIANGLE,
    attention: DIAMOND,
    limit: HOURGLASS,
  };

  const api = {
    RECENT_CLOSED_MS, ageText, usedMs, groupBySlug, passes, isAboveFold, arrangeGroups, dropBefore, classifyGroups, isTemporaryFolder, olderFold, openHere, foldLabel, splitFolderLabel, edgeChips, nextAlarm, rowlessAlarms, fitRowHeight,
    stateSymbol: (state) => STATE_SYMBOLS[state] || '',
    pillSymbol: (kind) => PILL_SYMBOLS[kind] || '',
  };

  if (typeof window !== 'undefined') window.SidebarModel = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
