// The rules of the active sessions on top of the Sessions list (active-top.js): how large
// their cards are, in which order they stand, and what they say. No page, so node can test it.
(function () {
  'use strict';

  // What a card takes in the list, with the gap under it. active-top.css has the parts of these.
  const LARGE_PX = 127;
  const TWO_PX = 58;
  const LARGE_MOST = 3;
  const TWO_MOST = 8;
  const ELSE_PX = 120;       // so much stays for the pinned ones, the line of all others and what a search finds
  const PINNED_COUNTED = 4;  // more of them do not make the cards small: the list scrolls
  const KEPT_MOST = 200;

  /**
   * 'large', 'two' or 'line': as large as the number of cards and the height of the list allow.
   * One card is never less than two lines: there is always room for it.
   */
  function sizeOf({ count, availablePx, pinned = 0, linePx = 28 }) {
    const room = availablePx - ELSE_PX - Math.min(pinned, PINNED_COUNTED) * linePx;
    if (count <= LARGE_MOST && count * LARGE_PX <= room) return 'large';
    if (count === 1 || (count <= TWO_MOST && count * TWO_PX <= room)) return 'two';
    return 'line';
  }

  /** What the cards take of the height of the list, but those of one line, which are rows as the others. */
  const pxOf = (size, count) => (size === 'large' ? LARGE_PX : size === 'two' ? TWO_PX : 0) * count;

  /**
   * The order of the cards. One keeps its place whatever it does, and a new one comes last.
   *   kept     the ids in the order as it was
   *   active   the ids that are active now; new ones are added in this order
   *   settled  false while the window starts: then nobody knows yet what runs, and none loses its place
   *   priorOf  the ids a session had before a /clear: it takes the place of the last of them
   *   drawn    the cards this window has, or null before it had any. The order is one for all windows, and not
   *            all have the same cards (unread is each window's own): each takes away only those it had itself,
   *            and one that another window took away goes back to where it stands here
   *   runs(id) whether it runs: right after a /clear such a one is not in the list for a moment, and comes back
   * { kept, order }: what to keep, and those to draw
   */
  function orderOf({ kept, active, settled = true, priorOf = () => [], drawn = null, runs = () => false }) {
    const now = new Set(active);
    let next = [...kept];
    const fresh = [];
    for (const id of active) {
      if (next.includes(id)) continue;
      const prior = priorOf(id).findLast((old) => next.includes(old) && !now.has(old));
      if (prior) next[next.indexOf(prior)] = id;
      else if (!drawn?.includes(id)) fresh.push(id);
    }
    (drawn || []).forEach((id, i) => {
      if (!now.has(id) || next.includes(id)) return;
      const over = drawn.slice(0, i).findLast((one) => next.includes(one));
      next.splice(next.indexOf(over) + 1, 0, id);
    });
    if (settled) next = next.filter((id) => now.has(id) || runs(id) || (drawn && !drawn.includes(id)));
    next = [...next, ...fresh].slice(-KEPT_MOST);
    return { kept: next, order: next.filter((id) => now.has(id)) };
  }

  const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  /** The line that everything else stands behind. n sessions in m folders; found: 'search' or 'filter' while one is on. */
  function othersLabel({ sessions, folders, found = null, isAll = false }) {
    if (found) return sessions ? `${count(sessions, 'other session')} found` : 'No other session found';
    return `${isAll ? 'All sessions' : 'All other sessions'} · ${sessions || 'none'} in ${count(folders, 'folder')}`;
  }

  /** What a search says of itself, and how many of what it found have a card or a line on top: those are not listed again. */
  function foundText(text, onTop) {
    if (!onTop) return text;
    return `${text} ${onTop === 1 ? '1 is' : `${onTop} are`} on top.`;
  }

  const upper = (text) => text.charAt(0).toUpperCase() + text.slice(1);
  // Those the pill of the row says better: some can be clicked.
  const PILLS = ['error', 'limit', 'aside', 'unsent'];

  /**
   * The state in words, with its time: 'Working 8m', 'Finished 3m ago'. '' where the pill says it.
   *   pill      pillFor() of session-state.js
   *   sinceMs   when its turn began; usedMs: when it was last used
   *   ago(ms)   '3m'
   */
  function stateWords(st, { pill = null, sinceMs = null, usedMs = 0, nowMs, ago }) {
    if (pill && PILLS.includes(pill.kind)) return '';
    if (st.state === 'attention') return 'Needs you';
    if (st.waiting) return 'Workflow at work';
    if (st.behind) return 'Agents at work';
    if (st.state === 'running' || st.state === 'long') return sinceMs && nowMs - sinceMs >= 60000 ? `Working ${ago(sinceMs, nowMs)}` : 'Working';
    if (st.state === 'ready') return !usedMs ? 'Finished' : nowMs - usedMs < 60000 ? 'Just finished' : `Finished ${ago(usedMs, nowMs)} ago`;
    if (st.state === 'idle') return 'Idle';
    return st.state ? upper(st.state) : 'Ended';
  }

  /**
   * What it is about, in a line or two: no model is asked for it.
   *   now       session-now-read.js: { said, last, asks, notes, doing, did, typed }
   *   question  the words of the question on its screen, when it asks
   */
  function saysOf(st, { now = null, question = '' } = {}) {
    if (st.errorText) return st.errorText;
    const asked = now?.typed ? `You: ${now.typed}` : '';    // nothing was written since
    if (st.state === 'attention') return question || now?.doing || now?.notes || now?.last || asked;
    if (st.state === 'running' || st.state === 'long' || st.waiting) {
      return now?.notes || now?.last || now?.doing || now?.did || asked || now?.said || '';
    }
    // The question at the end is what it waits for: the card has no room for all that stands before it.
    return asked || now?.asks || now?.said || '';
  }

  /** All workflows of a session in one line: { short: '5 workflows', long: '14 agents running, 38 done' }, or null. */
  function flowsText(workflows) {
    if (!workflows?.count) return null;
    const runs = workflows.started - workflows.finished;
    return { short: count(workflows.count, 'workflow'), long: `${count(runs, 'agent')} running, ${workflows.finished} done` };
  }

  /** And each one: [{ id, name, text }]. Without a name it is called by its id. */
  const flowLines = (workflows) => (workflows?.list || []).map(({ id, name, started, finished }) => (
    { id, name: name || id, text: `${started - finished} running, ${finished} done` }));

  /** The agents that no workflow has started. */
  const agentsText = (st) => (st.agents > 0 ? count(st.agents, 'agent') : '');

  const api = { sizeOf, pxOf, orderOf, othersLabel, foundText, stateWords, saysOf, flowsText, flowLines, agentsText, LARGE_MOST, TWO_MOST };
  if (typeof window !== 'undefined') window.ActiveModel = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
