// The rules of the active sessions on top of the Sessions list (active-top.js): how large their
// cards are and what each has room for, in which order they stand, and what they say. No page,
// so node can test it.
(function () {
  'use strict';

  // What a card takes in the list, with the gap under it. active-top.css has the parts of these.
  const FIXED_PX = 91;       // of a large one its name, place and context, and all edges
  const LINE_PX = 18;        // one more line of what it says
  const ASK_PX = 20;         // "You: …"
  const FLOW_PX = 40;        // a workflow with its bar
  const AGENT_PX = 17;       // one agent under it
  const MORE_PX = 20;        // "and 3 more"
  const TWO_PX = 58;
  const TWO_MOST = 8;
  const WORDS_MOST = 20;     // more than that are lines however high the window is
  const ELSE_PX = 65;        // what the count line and the line of all others take, with their edges
  const PINNED_COUNTED = 4;  // more of them do not make the cards small: the list scrolls
  const FLOWS_MOST = 6;
  const AGENTS_MOST = 3;
  const LINES = { least: 2, some: 4, most: 12 };
  const KEPT_MOST = 200;

  const sum = (numbers) => numbers.reduce((all, n) => all + n, 0);
  const cardPx = ({ lines, asks, flows, agents, isMore }) => FIXED_PX + lines * LINE_PX + (asks ? ASK_PX : 0) + flows * FLOW_PX
    + sum(agents) * AGENT_PX + (isMore ? MORE_PX : 0);

  /**
   * How large the cards are, and what each has room for. It goes by nothing that changes while a session works, or
   * the cards would move: not by its text, its state or how many agents are at work now.
   *   availablePx   the height of the list; pinned: how many lines stand under the cards, each of linePx
   *   cards         [{ id, flows, isPlain }], flows: for each workflow how many agents are shown at most (0 to 3);
   *                 isPlain: a terminal without Claude, which says nothing
   * { size, cards: [{ id, lines, asks, flows, agents, isMore }] }
   *   size     'large', 'two' or 'line'. One card alone is never less than two lines: there is always room for it
   *   lines    of what it says; asks: whether it has a line for what the user typed
   *   flows    so many workflows have a bar, and agents: the lines under each. isMore: one line stands for the rest
   */
  function planOf({ availablePx, pinned = 0, linePx = 28, cards }) {
    let room = availablePx - ELSE_PX - Math.min(pinned, PINNED_COUNTED) * linePx;
    const count = cards.length;
    const all = cards.map(({ id, flows = [] }) => {
      const shown = Math.min(flows.length, FLOWS_MOST);
      return { id, lines: LINES.least, asks: false, flows: shown, agents: Array(shown).fill(0), isMore: flows.length > shown };
    });
    const answer = (size) => ({ size, cards: all });
    const small = () => answer(count === 1 || (count <= TWO_MOST && count * TWO_PX <= room) ? 'two' : 'line');
    if (count > WORDS_MOST) return answer('line');

    // Too many workflows: the card with the most of them gives one up at a time, and keeps one.
    const needed = () => sum(all.map(cardPx));
    while (needed() > room) {
      const largest = all.reduce((a, b) => (b.flows > a.flows ? b : a), all[0]);
      if (!largest || largest.flows < 2) return small();
      largest.flows -= 1;
      largest.agents.pop();
      largest.isMore = true;
    }

    room -= needed();
    const take = (px) => { if (px > room) return false; room -= px; return true; };
    const texts = all.filter((_, i) => !cards[i].isPlain);
    /** One line at a time, to the card with the fewest. */
    const addLines = (most) => {
      while (texts.length) {
        const least = texts.reduce((a, b) => (b.lines < a.lines ? b : a));
        if (least.lines >= most || !take(LINE_PX)) return;
        least.lines += 1;
      }
    };
    addLines(LINES.some);
    for (const card of texts) card.asks = take(ASK_PX);
    for (let n = 1; n <= AGENTS_MOST; n++) {
      all.forEach((card, i) => card.agents.forEach((_, at) => {
        if (cards[i].flows[at] >= n && card.agents[at] === n - 1 && take(AGENT_PX)) card.agents[at] = n;
      }));
    }
    addLines(LINES.most);
    return answer('large');
  }

  /** What the cards take of the height of the list, but those of one line, which are rows as the others. */
  const pxOf = ({ size, cards }) => (size === 'large' ? sum(cards.map(cardPx)) : size === 'two' ? TWO_PX * cards.length : 0);

  /**
   * How many agents a workflow has room for. seen: the most that were at work at once so far. One that has only
   * begun gets all three: the others follow a moment later, and the card would not grow for them.
   */
  function agentsWanted({ started, finished, startedMs, running }, seen, nowMs) {
    const isYoung = started <= AGENTS_MOST && nowMs - startedMs < YOUNG_MS;
    const now = running ? running.length : started - finished;
    return isYoung ? AGENTS_MOST : Math.max(0, Math.min(AGENTS_MOST, Math.max(seen, now)));
  }
  const YOUNG_MS = 60000;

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

  // Segoe UI at 13 px has 5.7 in plain English; the rest is what the ends of the lines leave. Measured with 190 to 500 px.
  const CHAR_PX = 6.2;
  const fits = (text, lines, widthPx) => text.length * CHAR_PX <= lines * widthPx;

  /** As many whole sentences from the end of a text as there is room for. */
  function lastOf(text, lines, widthPx) {
    let from = text.length;
    for (const at of [...text.matchAll(/[.!?:]["')\u201d]?\s+/g)].map((one) => one.index + one[0].length).reverse()) {
      if (!fits(text.slice(at), lines, widthPx)) break;
      from = at;
    }
    return text.slice(from);
  }

  /**
   * What it is about: no model is asked for it.
   *   now       session-now-read.js: { said, full, end, last, asks, notes, doing, did, typed, asked }
   *   question  the words of the question on its screen, when it asks
   *   lines, widthPx   the room for it. With more than four lines it is all that Claude wrote last. When that
   *                    does not fit: its end, where the question or the next step stands, else its beginning
   */
  function saysOf(st, { now = null, question = '', lines = LINES.least, widthPx = 0 } = {}) {
    if (st.errorText) return st.errorText;
    const asked = now?.typed ? `You: ${now.typed}` : '';    // nothing was written since
    if (st.state === 'attention') return question || now?.doing || now?.notes || now?.last || asked;
    const all = lines > LINES.some && now?.full || '';
    const full = all && fits(all, lines, widthPx) ? all : '';
    const end = all && !full ? lastOf(now.end || all, lines, widthPx) : '';
    if (st.state === 'running' || st.state === 'long' || st.waiting) {
      return now?.notes || (now?.last && (full || (end.length > now.last.length && end))) || now?.last || now?.doing || now?.did || asked || now?.said || '';
    }
    // The question at the end is what it waits for: a small card has no room for all that stands before it.
    return asked || full || (now?.asks && (end.length > now.asks.length ? end : now.asks)) || all || now?.said || '';
  }

  /** "You: …", what the user typed last, or '' where the card says that already. */
  function askedOf(now, says) {
    // typed is never the older one, but it can be a command, which asked leaves out.
    const typed = now?.typed || now?.asked;
    const text = typed ? `You: ${typed}` : '';
    return text === says ? '' : text;
  }

  /** All workflows of a session in a few words, '2 workflows · 609/625', or ''. */
  const flowsText = (workflows) => (workflows?.count ? `${count(workflows.count, 'workflow')} · ${workflows.finished}/${workflows.started}` : '');

  const MIN = 60000;
  /** '45s', '12m', '3h36m'. '' for no time at all. */
  function spanText(sinceMs, nowMs) {
    if (!Number.isFinite(sinceMs)) return '';
    const ms = Math.max(0, nowMs - sinceMs);
    if (ms < MIN) return `${Math.floor(ms / 1000)}s`;
    const minutes = Math.floor(ms / MIN);
    return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h${minutes % 60}m`;
  }

  const UNITS = [[1e9, 'b'], [1e6, 'm'], [1e3, 'k']];
  /** 950, '310k', '4.1m', '55.2m', '1.2b': three digits at most. */
  function numberText(n) {
    for (const [unit, sign] of UNITS) {
      // 999,950 is a million, and not "1000k".
      if (n < unit * 0.9995) continue;
      const part = n / unit;
      return `${part < 99.95 ? part.toFixed(1).replace(/\.0$/, '') : Math.round(part)}${sign}`;
    }
    return String(Math.round(n));
  }

  /** What stands beside the name of a workflow. What is not known is ''. */
  const flowText = ({ started, finished, startedMs, tokens }, nowMs) => (
    { done: `${finished}/${started}`, time: spanText(startedMs, nowMs), tokens: tokens > 0 ? `\u2193 ${numberText(tokens)} tokens` : '' });

  /** The agents that no workflow has started. */
  const agentsText = (st) => (st.agents > 0 ? count(st.agents, 'agent') : '');

  const api = {
    planOf, pxOf, agentsWanted, orderOf, othersLabel, foundText, stateWords, saysOf, askedOf, flowsText, flowText, spanText, agentsText, WORDS_MOST,
  };
  if (typeof window !== 'undefined') window.ActiveModel = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
