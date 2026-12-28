// The rules of the page of a folder (folder-page.js): which sessions are its, how they stand, what the line under a name
// says, and what a search finds among them. No page, so node can test it.
(function () {
  'use strict';

  const isNode = typeof window === 'undefined';
  const { samePathKey: keyOf, repositoryOf: homeOf, WORKTREE_PATH: IN_WORKTREE } = isNode ? require('./worktree-groups') : { samePathKey, repositoryOf, WORKTREE_PATH };
  const { usedMs, ageText } = isNode ? require('./sidebar-model') : window.SidebarModel;

  const FIRST_ROWS = 8;       // of those that do not run
  const MORE_ROWS = 25;       // with each "Show more"
  const LINE_MOST = 220;
  const PARTS = [['done', 'Done'], ['open', 'Open'], ['next', 'Next']];

  /** The folder a page is about: of a worktree the one it was made in. */
  const pageOf = (path) => homeOf(path);
  /** What a page is known by. */
  const pageKey = (path) => keyOf(homeOf(path || ''));

  const partsOf = (path) => path.split(/[\\/]/).filter(Boolean);
  /** The name of a folder alone: the page has its path under it. */
  const leafOf = (path) => partsOf(path).at(-1) || path;

  /** All sessions of the folder and of its worktrees, the one used last first. rowOf(id): the row its work has (session-chains.js). */
  function sessionsOf(projects, folder, { rowOf = (id) => id } = {}) {
    const key = pageKey(folder);
    const byId = new Map();
    for (const project of projects || []) {
      if (!project.projectPath || pageKey(project.projectPath) !== key) continue;
      for (const session of project.sessions || []) if (rowOf(session.sessionId) === session.sessionId) byId.set(session.sessionId, session);
    }
    return [...byId.values()].sort((a, b) => usedMs(b) - usedMs(a));
  }

  /** Those that run stand first, in the order they were begun: one that writes does not jump over another. */
  function arrange(sessions, isRunning) {
    const running = sessions.filter(isRunning);
    const begun = new Map(running.map((session) => [session, Date.parse(session.created) || usedMs(session)]));
    return { running: running.sort((a, b) => begun.get(b) - begun.get(a)), recent: sessions.filter((session) => !isRunning(session)) };
  }

  /** Those whose last words say how the folder stands: not terminals, and what a schedule started only when there is nothing else. */
  function tellingOf(sessions) {
    const words = sessions.filter((session) => session.type !== 'terminal');
    const own = words.filter((session) => !session.scheduleId && !session.scripted);
    return own.length ? own : words;
  }

  const oneLine = (text) => String(text || '').replace(/\s+/g, ' ').trim();
  const cut = (text) => (text.length > LINE_MOST ? `${text.slice(0, LINE_MOST - 1).toWellFormed().trimEnd()}\u2026` : text);
  // What a program puts at the beginning of a session says nothing of it, and neither does a command.
  const isNoSentence = (text) => /^[</$!]|^(?:Caveat:|This session is being continued|\[Request interrupted)/.test(text);

  /**
   * What a session was about, in one line, or ''. where: what a model wrote for its card; said: its last words;
   * then what it was begun with, unless its name says that already.
   */
  function aboutOf(session, { title = '', where = '', said = '' } = {}) {
    if (oneLine(where)) return cut(oneLine(where));
    if (oneLine(said)) return cut(oneLine(said));
    const name = oneLine(title).toLowerCase();
    for (const text of [session.summary, session.firstPrompt].map(oneLine)) {
      if (!text || isNoSentence(text)) continue;
      const small = text.toLowerCase();
      if (name && (small.startsWith(name.replace(/\u2026$/, '')) || name.startsWith(small))) continue;
      return cut(text);
    }
    return '';
  }

  /** The name of the worktree a session is in, or ''. */
  const treeOf = (session) => IN_WORKTREE.exec(session.projectPath || '')?.[2] || '';

  const fold = (text) => String(text || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
  /** Those a search finds: every typed word in the name, or the text of the conversation, for which main gave the ids. */
  function foundIn(sessions, query, { ids = new Set(), titleOf }) {
    const words = fold(query).split(/\s+/).filter(Boolean);
    if (!words.length) return sessions;
    return sessions.filter((session) => {
      if (ids.has(session.sessionId)) return true;
      const title = fold(titleOf(session));
      return words.every((word) => title.includes(word));
    });
  }

  /** 'just now', '5m ago', '3d ago', and '' for what was never used. */
  function agoText(ms, nowMs) {
    const age = ms ? ageText(ms, nowMs) : '';
    return !age ? '' : age === 'now' ? 'just now' : `${age} ago`;
  }

  /** The text of main as parts with a label, without empty ones: [{ part, label, lines }]. */
  const standingParts = (text) => PARTS.map(([part, label]) => ({ part, label, lines: (Array.isArray(text?.[part]) ? text[part] : []).map(oneLine).filter(Boolean) }))
    .filter(({ lines }) => lines.length);

  /** What stands beside "Where it stands". isWords: there is no text, and the last words of sessions stand there. */
  function standingNote({ isOn, text, isWriting, hasWords, nowMs }) {
    if (text) return `Written ${agoText(text.atMs, nowMs)}${isWriting ? ', being brought up to date' : ''}`;
    if (isWriting) return hasWords ? 'Being written. Until then, what was said last:' : 'Being written\u2026';
    return hasWords ? (isOn ? 'What was said last' : 'What was said last. Descriptions are turned off.') : '';
  }

  const countText = (n) => `${n} session${n === 1 ? '' : 's'}`;

  const api = { FIRST_ROWS, MORE_ROWS, pageOf, pageKey, leafOf, sessionsOf, arrange, tellingOf, aboutOf, treeOf, foundIn, agoText, standingParts, standingNote, countText };
  if (typeof window !== 'undefined') window.FolderPageModel = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
