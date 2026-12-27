// session-chains.js: work that went on in a new session is one row in the
// Sessions list.
//
// Main says of a session which one it goes on from (session-links.js), as
// session.goesOn = { id, kind, gap }. From that the parts of a piece of work are
// put in order here. Its row is that of the newest part; what is asked about a
// session by its id stays with the part.
//
// An earlier part keeps a row of its own while something about it is not
// settled: it runs, asks, failed, was not read, is set aside, is on screen, was
// used again after the newest part, has a pin that the newest has not, or is the
// last one of a folder that would have no row.
//
// The plain functions are for main and for tests too. The page part is at the end.
// Depends on: sessionMap, openSessions, activeSessionId, activePtyIds, loadProjects (app.js),
// isListedAbove (sidebar.js), showContextMenu (projects-view.js), showJsonlViewer
// (jsonl-viewer.js), handoffNameStore (ctx-handoff.js), cleanDisplayName
// (utils.js), buildSearchPassage (search-view.js), formatTokens (token-stats-view.js)
(function () {
  'use strict';

  const timeOf = (iso) => Date.parse(iso) || 0;
  const byStart = (a, b) => timeOf(a.created) - timeOf(b.created) || (a.sessionId < b.sessionId ? -1 : 1);

  /**
   * The pieces of work that have more than one part: session id -> its parts, the first one first.
   * Two sessions can go on from the same one (Continue pressed twice): the first of them is the next
   * part, the other begins a piece of work of its own. A loop has no beginning, and so is none.
   */
  function chainsOf(sessions) {
    const byId = new Map();
    for (const session of sessions) byId.set(session.sessionId, session);
    const next = new Map(); // session id -> the session that goes on from it
    for (const session of byId.values()) {
      const from = session.goesOn?.id;
      if (!from || from === session.sessionId || !byId.has(from)) continue;
      const other = next.get(from);
      if (!other || byStart(session, other) < 0) next.set(from, session);
    }
    const chains = new Map();
    for (const first of next.keys()) {
      const before = byId.get(first).goesOn?.id;
      if (before && next.get(before) === byId.get(first)) continue; // not its beginning
      const parts = [];
      for (let part = byId.get(first); part; part = next.get(part.sessionId)) parts.push(part);
      for (const part of parts) chains.set(part.sessionId, parts);
    }
    return chains;
  }

  /**
   * The folders with one row for a piece of work: { projects, rowOf, behind }.
   *   rowOf    id of a part that has no row -> the id whose row stands for it
   *   behind   id of a row -> the parts it stands for besides itself, the first one first
   * projects: of the list as it is drawn (archived ones may be missing). A folder nothing is taken out of
   * is the same object. keepsRow(part, newest): whether an earlier part has a row of its own.
   */
  function foldParts(projects, chains, keepsRow) {
    const rowOf = new Map(), behind = new Map();
    const listed = new Set();
    for (const project of projects) for (const { sessionId } of project.sessions) if (chains.has(sessionId)) listed.add(sessionId);
    for (const parts of new Set([...listed].map((id) => chains.get(id)))) {
      const here = parts.filter((part) => listed.has(part.sessionId));
      const newest = here.at(-1);
      const current = here.findLast((part) => !part.archived);
      for (const part of here) {
        const row = part.archived ? newest : current; // what is not archived is not looked for behind what is
        if (part === row || keepsRow(part, row)) continue;
        rowOf.set(part.sessionId, row.sessionId);
        if (!behind.has(row.sessionId)) behind.set(row.sessionId, []);
        behind.get(row.sessionId).push(part);
      }
    }
    // A folder that all work went on from would say that it has no sessions.
    for (const { sessions } of projects) {
      if (!sessions.length || !sessions.every(({ sessionId }) => rowOf.has(sessionId))) continue;
      const last = sessions.reduce((a, b) => (timeOf(b.modified) > timeOf(a.modified) ? b : a)).sessionId;
      const row = rowOf.get(last);
      const others = behind.get(row).filter((part) => part.sessionId !== last);
      if (others.length) behind.set(row, others); else behind.delete(row);
      rowOf.delete(last);
    }
    return {
      rowOf, behind,
      projects: !rowOf.size ? projects : projects.map((project) => {
        const sessions = project.sessions.filter(({ sessionId }) => !rowOf.has(sessionId));
        return sessions.length === project.sessions.length ? project : { ...project, sessions };
      }),
    };
  }

  const NUMBERED = /^(.*\S) ([1-9]\d*)$/;

  /**
   * What a piece of work is called: the newest name the user gave one of its parts. "Fix the lamp 3" is
   * no such name when the app counted it up (continue-name.js); without any other it is "Fix the lamp".
   * parts: up to the one whose row it is. isOurs(id, name): the app gave this name.
   */
  function workName(parts, isOurs = () => false) {
    let counted = null;
    for (let i = parts.length - 1; i >= 0; i--) {
      const { sessionId, name } = parts[i];
      if (!name) continue;
      const stem = i > 0 ? NUMBERED.exec(name)?.[1] : null;
      if (!stem || !isOurs(sessionId, name)) return name;
      counted = stem;
    }
    if (counted) return counted;
    // The first message of a part that read a handoff says nothing about the work.
    return parts.findLast((part) => part.aiTitle)?.aiTitle || parts[0].summary;
  }

  const day = (ms) => new Date(ms).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
  const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  /** '12 Dec 2026, 09:10 – 11:20': from when to when a part was used. */
  function whenText({ created, modified }) {
    const from = timeOf(created), to = timeOf(modified);
    if (!from) return to ? `${day(to)}, ${clock(to)}` : '';
    const start = `${day(from)}, ${clock(from)}`;
    if (!to || to - from < 60000) return start;
    return `${start} – ${day(from) === day(to) ? '' : `${day(to)}, `}${clock(to)}`;
  }

  /** tokens: { id: weighted tokens } of the parts. '1.2M, 8.4M in all 3 parts'. */
  function tokensText(tokens, id, parts, format) {
    if (!tokens) return '';
    const own = tokens[id] || 0;
    const all = parts.reduce((sum, part) => sum + (tokens[part.sessionId] || 0), 0);
    if (!all) return '';
    return `${format(own)} weighted${parts.length > 1 ? `, ${format(all)} in all ${parts.length} parts` : ''}`;
  }

  const api = { chainsOf, foldParts, workName, whenText, tokensText };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window === 'undefined') return;

  // --- The page ---

  let on = true;
  let chains = new Map();
  let shown = { rowOf: new Map(), behind: new Map() };
  const names = new Map(); // id of a row -> { key, name }: asking whose a name is reads the storage

  api.isOn = () => on;
  /** Main's answer with the lists: the setting is one for all windows. */
  api.setOn = (value) => { on = value !== false; };
  api.toggle = () => {
    on = !on;
    window.api.setOneRow(on); // tells every window
  };

  function keepsRow(part, newest) {
    const id = part.sessionId;
    return id === activeSessionId || openSessions.has(id) || timeOf(part.modified) > timeOf(newest.modified)
      || (!!part.starred && !newest.starred)
      || isListedAbove({ ...part, starred: 0 });
  }

  let told = null;
  /** Main names running sessions too: in the menu of the icon, in the small window for answers, before a quit (work-names.js). */
  function tellNames() {
    const rows = [...shown.behind.keys()].filter((id) => activePtyIds.has(id) && sessionMap.has(id)).sort().map((id) => sessionMap.get(id));
    const all = Object.fromEntries(rows.map((session) => [session.sessionId, api.nameOf(session) || '']));
    const text = JSON.stringify([all, rows.map((session) => session.name)]); // main takes a name for the one the session had then
    if (text !== told) window.api.tellWorkNames(all);
    told = text;
  }

  /** The list as it is drawn. hits: the ids a search found, or null; back come the ids of their rows. */
  api.fold = (projects, all, hits) => {
    chains = chainsOf(all.flatMap((project) => project.sessions));
    const folded = on ? foldParts(projects, chains, keepsRow) : { projects, rowOf: new Map(), behind: new Map() };
    shown = folded;
    for (const id of names.keys()) if (!shown.behind.has(id)) names.delete(id); // deleted, or a part of a longer piece of work now
    tellNames();
    return { projects: folded.projects, rowOf: (id) => folded.rowOf.get(id) || id, hits: hits && new Set([...hits].map((id) => folded.rowOf.get(id) || id)) };
  };

  /** The id of the row that a session is found in: its own, or that of the work it is an earlier part of. */
  api.rowOf = (id) => shown.rowOf.get(id) || id;

  /** All parts of the work a session belongs to, the first one first; only itself when there are no others. */
  api.partsOf = (session) => chains.get(session.sessionId) || [session];

  /** The parts before a session that have a row of their own: archiving its row is not about them. */
  api.ownRows = (id) => {
    const parts = chains.get(id) || [];
    return parts.slice(0, Math.max(0, parts.findIndex((part) => part.sessionId === id)))
      .map((part) => part.sessionId).filter((part) => !shown.rowOf.has(part));
  };

  const isOurs = (id, name) => { try { return !!handoffNameStore()?.isOurs(id, name); } catch { return false; } };

  /** What the row of a session is called: its own title, or for the newest part that of the work. */
  api.titleOf = (session) => {
    const own = session.name || session.aiTitle || session.summary;
    if (!shown.behind.has(session.sessionId)) return own;
    const all = api.partsOf(session);
    const parts = all.slice(0, all.findIndex((part) => part.sessionId === session.sessionId) + 1);
    if (!parts.length) return own;
    const key = JSON.stringify(parts.map((part) => [part.name, part.aiTitle]));
    let held = names.get(session.sessionId);
    if (held?.key !== key) names.set(session.sessionId, held = { key, name: workName(parts, isOurs) });
    return held.name || own;
  };

  /** The same as one line without tags, for every place that names a session; '' or undefined when it has no name. */
  api.nameOf = (session) => cleanDisplayName(api.titleOf(session));

  /** ' (part 1 of 3)' for an earlier part, with a row of its own or not: the row of the work can have the same name. */
  api.partText = (session) => {
    const parts = on ? api.partsOf(session) : [];
    const at = parts.findIndex((part) => part.sessionId === session.sessionId) + 1;
    return at === parts.length || shown.behind.has(session.sessionId) ? '' : ` (part ${at} of ${parts.length})`;
  };

  const titleOfPart = (part) => cleanDisplayName(part.name || part.aiTitle || part.summary);

  /** One entry for each part, the newest first, for a menu. */
  api.menuItems = (session) => {
    const parts = api.partsOf(session);
    return parts.map((part, i) => ({
      label: `${i + 1}. ${titleOfPart(part)}`, hint: whenText({ created: part.created || part.modified }), title: 'Read the messages of this part',
      onClick: () => showJsonlViewer(sessionMap.get(part.sessionId) || part),
    })).reverse();
  };

  /** The small number in the row. Null for a session that is all of its work. */
  api.buildMark = (session) => {
    const parts = on ? api.partsOf(session) : [];
    if (parts.length < 2) return null;
    const at = parts.findIndex((part) => part.sessionId === session.sessionId) + 1;
    const mark = document.createElement('span');
    mark.className = 'session-parts';
    const last = at === parts.length || shown.behind.has(session.sessionId);
    mark.textContent = last ? String(parts.length) : `${at} of ${parts.length}`;
    mark.title = last ? `This work went on in ${parts.length} sessions. Click to see them`
      : 'An earlier part: the work went on in a new session. Click to see all parts';
    mark.setAttribute('role', 'img');
    mark.setAttribute('aria-label', last ? `${parts.length} parts` : `part ${at} of ${parts.length}`);
    return mark;
  };

  api.openMenu = (session, anchor) => showContextMenu(api.menuItems(session), { anchor });

  const PASSAGES = 3;
  /** The places a search found in the parts this row stands for, the newest first. */
  api.passages = (session) => {
    const parts = [...(shown.behind.get(session.sessionId) || []), session].reverse();
    const all = api.partsOf(session);
    return parts.flatMap((part) => {
      const line = buildSearchPassage(part.sessionId, part === session ? api.nameOf(session) : '');
      if (line && part !== session) {
        const which = document.createElement('span');
        which.className = 'session-passage-part';
        which.textContent = `Part ${all.indexOf(part) + 1}: `;
        line.prepend(which);
      }
      return line ? [line] : [];
    }).slice(0, PASSAGES);
  };

  /** The parts for the end of the details card: each a button that opens it for reading. */
  api.partsList = (session) => {
    const parts = api.partsOf(session);
    const box = document.createElement('div');
    box.className = 'details-parts';
    const head = document.createElement('div');
    head.className = 'details-parts-head';
    head.textContent = `${parts.length} parts, the newest first`;
    box.append(head, ...parts.map((part, i) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'details-part';
      button.dataset.part = part.sessionId;
      button.title = 'Read the messages of this part';
      if (part.sessionId === session.sessionId) button.setAttribute('aria-current', 'true');
      for (const [className, text] of [['details-part-n', String(i + 1)], ['details-part-name', titleOfPart(part)], ['details-part-when', whenText(part)]]) {
        const cell = document.createElement('span');
        cell.className = className;
        cell.textContent = text;
        button.append(cell);
      }
      return button;
    }).reverse());
    return box;
  };

  /** What main answers for the card: the tokens of every part. */
  api.askTokens = (session) => window.api?.sessionTokens?.(api.partsOf(session).map((part) => part.sessionId));
  api.tokensOf = (session, tokens) => tokensText(tokens, session.sessionId, api.partsOf(session), formatTokens);

  window.SessionChains = api;
})();
