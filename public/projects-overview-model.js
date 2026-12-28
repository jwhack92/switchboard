// The rules of the overview of all projects (projects-overview.js): which rows there are, in which order they
// stand, and what each says. No page, so node can test it.
(function () {
  'use strict';

  const isNode = typeof window === 'undefined';
  const { samePathKey: keyOf } = isNode ? require('./worktree-groups') : { samePathKey };
  const { usedMs, isTemporaryFolder, RECENT_CLOSED_MS } = isNode ? require('./sidebar-model') : window.SidebarModel;
  const { pageOf, pageKey, leafOf, tellingOf, aboutOf, standingParts } = isNode ? require('./folder-page-model') : window.FolderPageModel;
  const { phaseOf } = isNode ? require('./active-model') : window.ActiveModel;

  const LINES_MOST = 4;             // sessions of one row
  const OLD_MS = 30 * 60_000;       // a text from longer before the last use says what is not true any more (textInTime of active-model.js)

  // What a session is to its project, what the user has to do for first.
  const KINDS = ['waits', 'works', 'ready', 'open'];
  function kindOf(state, isRunning) {
    const phase = phaseOf(state);
    if (phase === 'error' || phase === 'attention') return 'waits';
    if (phase === 'works' || state.behind) return 'works';
    if (state.state === 'ready') return 'ready';
    return isRunning ? 'open' : '';
  }

  const begunMs = (session) => Date.parse(session.created) || usedMs(session);

  /** Where projects of one name are: the folders over each, as few as tell them apart. One made by hand has a name of its own, so its folder counts. */
  function placesOf(rows) {
    const parts = rows.map(({ path }) => String(path || '').split(/[\\/]/).filter(Boolean));
    const above = parts.map((one) => one.slice(0, -1));
    const withOwn = parts.map((one, i) => (rows[i].kind === 'made' ? one : above[i]));
    for (const all of [above, withOwn]) {
      const most = Math.max(...all.map((one) => one.length));
      for (let n = 1; n <= most; n++) {
        const places = all.map((one) => one.slice(-n).join('/'));
        if (new Set(places.map((place) => place.toLowerCase())).size === rows.length) return places;
      }
    }
    return withOwn.map((one) => one.at(-1) || ''); // of one folder
  }

  /**
   * One row for each folder with its worktrees, and one for each project that was made by hand.
   *   folders     [{ projectPath, sessions, missing }], the folders of the Sessions list
   *   made        [{ id, name, root, folders: [path], sessions, away }], away: 'Done', 'until Monday' or ''
   *   rowOf(id)   the row that the work of a session has (session-chains.js)
   *   stateOf(session), isRunning(id), isStarred(path)
   *   changesOf(path)   how many files are changed and not committed there, or null for not known. Nobody says it yet.
   * → { rows, older }. A row: { key, kind: 'folder' or 'made', id, path, name, parent, sessions, usedMs, newest,
   *   live: [{ session, state, kind }], works: how many of them, rank, isMissing, away, changes }
   */
  function rowsOf({ folders, made = [], nowMs, tempFolder = '', rowOf = (id) => id, stateOf, isRunning, isStarred = () => false, changesOf = () => null }) {
    const rows = new Map();
    const taken = new Set();      // sessions that a project made by hand has
    const parts = new Set();      // its folders
    const gone = new Map((folders || []).filter(({ projectPath }) => projectPath).map(({ projectPath, missing }) => [keyOf(projectPath), !!missing]));
    const begin = (key, more) => ({ key, id: null, isMissing: false, away: '', isStarred: false, isTemporary: false, byId: new Map(), ...more });
    for (const { id, name, root, folders: own = [], sessions, away = '' } of made) {
      const row = begin(`made:${id}`, { kind: 'made', id, path: root, name, away, isStarred: isStarred(root), isMissing: !!root && !!gone.get(keyOf(root)) });
      for (const path of [root, ...own]) if (path) parts.add(pageKey(path));
      for (const session of sessions) {
        taken.add(session.sessionId);
        if (rowOf(session.sessionId) === session.sessionId) row.byId.set(session.sessionId, session);
      }
      rows.set(row.key, row);
    }
    for (const { projectPath, sessions = [], missing } of folders || []) {
      if (!projectPath) continue;
      const own = sessions.filter(({ sessionId }) => !taken.has(sessionId));
      const key = pageKey(projectPath);
      // It is the project, or a part of it, and has nothing beside that.
      if (!own.length && (sessions.length || parts.has(key))) continue;
      const path = pageOf(projectPath);
      const row = rows.get(key) || begin(key, { kind: 'folder', path, name: leafOf(path), isTemporary: isTemporaryFolder(path, tempFolder), isMissing: gone.get(key) ?? true });
      row.isStarred ||= isStarred(projectPath) || isStarred(path);
      if (row.kind === 'folder' && !gone.has(key)) row.isMissing &&= !!missing; // only worktrees are listed: one that is there is enough
      for (const session of own) if (rowOf(session.sessionId) === session.sessionId) row.byId.set(session.sessionId, session);
      rows.set(key, row);
    }

    const all = [...rows.values()].map(({ byId, ...row }) => {
      const sessions = [...byId.values()].sort((a, b) => usedMs(b) - usedMs(a));
      const live = [];
      for (const session of sessions) {
        const state = stateOf(session);
        const kind = kindOf(state, isRunning(session.sessionId));
        if (kind) live.push({ session, state, kind });
      }
      // In the order they were begun: one that writes does not jump over another.
      live.sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || begunMs(b.session) - begunMs(a.session));
      const has = (kind) => live.some((one) => one.kind === kind);
      return {
        ...row, sessions, live, works: live.filter(({ kind }) => kind === 'works').length,
        usedMs: sessions.length ? usedMs(sessions[0]) : 0, newest: tellingOf(sessions)[0] || null,
        rank: has('waits') ? 0 : has('works') ? 1 : 2, changes: changesOf(row.path),
      };
    });

    const names = Map.groupBy(all, ({ name }) => name.toLowerCase());
    for (const same of names.values()) {
      const places = same.length > 1 ? placesOf(same) : [];
      same.forEach((row, i) => { row.parent = places[i] || ''; });
    }

    const isNear = (row) => row.live.length > 0 || (!row.away && (row.isStarred || (!row.isTemporary && nowMs - row.usedMs <= RECENT_CLOSED_MS)));
    // What runs keeps its place while it writes.
    const placeMs = (row) => (row.rank === 1 ? Math.max(...row.live.filter(({ kind }) => kind === 'works').map(({ session }) => begunMs(session))) : row.usedMs);
    const inOrder = (list) => list.sort((a, b) => a.rank - b.rank || placeMs(b) - placeMs(a) || (a.name < b.name ? -1 : 1));
    return { rows: inOrder(all.filter(isNear)), older: inOrder(all.filter((row) => !isNear(row))) };
  }

  /** The sessions that a row names, and how many more there are. One line more is as high as "and 1 more". */
  function shownLive(live) {
    const shown = live.length > LINES_MOST + 1 ? live.slice(0, LINES_MOST) : live;
    return { shown, more: live.length - shown.length };
  }

  const isInTime = (text, lastMs) => !!text && !(lastMs - text.atMs > OLD_MS);
  const FIRST = ['open', 'next', 'done'];
  function partOf(text) {
    const parts = new Map(standingParts(text).map((one) => [one.part, one]));
    const part = FIRST.map((name) => parts.get(name)).find(Boolean);
    return part ? { part: part.part, label: part.label, text: part.lines[0] } : null;
  }

  /**
   * The one line that says where a project stands, or null: { part, label, text } from its own text, else
   * { session, text } with what the session used last said or was about.
   *   text   { done, open, next, atMs } of the folder; card: { where, atMs } of row.newest; said: its last words
   */
  function lineOf(row, { text = null, card = null, said = '', title = '' } = {}) {
    const lastMs = row.newest ? usedMs(row.newest) : 0;
    const own = partOf(text);
    if (own && isInTime(text, lastMs)) return own;
    const { newest } = row;
    const words = !newest ? '' : aboutOf(newest, { title, where: isInTime(card, lastMs) ? card.where : '', said: said || card?.where });
    const isTold = !!said || !!card?.where;
    if (words && (isTold || !own)) return { session: newest, text: words };
    // Older, but it was written about the project.
    return own || (newest ? { session: newest, text: '' } : null);
  }

  /** Whether the text of a row could be newer than it is. */
  const isBehind = (row, text) => !!row.newest && !isInTime(text, usedMs(row.newest));

  const api = { LINES_MOST, rowsOf, shownLive, lineOf, isBehind };
  if (typeof window !== 'undefined') window.ProjectsOverviewModel = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
