// The rules of the active sessions on top of the Sessions list (active-top.js): how large their
// cards are and what each has room for, in which order they stand, and what they say. No page,
// so node can test it.
(function () {
  'use strict';

  // What a card takes in the list, with the gap under it. active-top.css has the parts of these.
  const CARD_PX = 52;        // of a large one its band, its edges and the gap
  const TITLE_PX = 20;       // one line of its name
  const SAYS_PX = 4;         // over what it says
  const LINE_PX = 18;        // one line of that, and "You: …"
  const ROW_PX = 19;         // Now, and Next
  const FLOW_PX = 56;        // a workflow: its name, and the bar with its numbers under it
  const FLOW_LINE_PX = 34;   // the same in one line
  const AGENT_PX = 17;       // one agent under it
  const MORE_PX = 20;        // "and 3 more"
  const CONTEXT_PX = 21;
  const TWO_PX = 62;
  const TWO_MOST = 8;
  const WORDS_MOST = 20;     // more than that are lines however high the window is
  const ELSE_PX = 65;        // what the count line and the line of all others take, with their edges
  const PINNED_COUNTED = 4;  // more of them do not make the cards small: the list scrolls
  const FLOWS_MOST = 6;
  const AGENTS_MOST = 3;
  const SAYS_MOST = 3;
  const KEPT_MOST = 200;

  const sum = (numbers) => numbers.reduce((all, n) => all + n, 0);
  const cardPx = ({ title, lines, asks, now, next, context, flows, isLine, agents, isMore }) => CARD_PX + title * TITLE_PX
    + (lines || asks ? SAYS_PX : 0) + (lines + (asks ? 1 : 0)) * LINE_PX + (now ? ROW_PX : 0) + (next ? ROW_PX : 0)
    + flows * (isLine ? FLOW_LINE_PX : FLOW_PX) + sum(agents) * AGENT_PX + (isMore ? MORE_PX : 0) + (context ? CONTEXT_PX : 0);

  /** One agent fewer under the workflow that has the most of them, the last one first, when it has more than that. */
  const agentsTo = (most) => (card) => {
    const at = card.agents.lastIndexOf(Math.max(...card.agents));
    if (!(card.agents[at] > most)) return false;
    card.agents[at] -= 1;
    return true;
  };
  const linesTo = (most) => (card) => card.lines > most && !!(card.lines -= 1);
  const without = (part) => (card) => { const had = card[part]; card[part] = false; return had; };
  const flowsTo = (most) => (card) => {
    if (card.flows <= most) return false;
    card.flows -= 1;
    card.agents.pop();
    return card.isMore = true;
  };
  // What is given up when there is no room for all of it, and in this order.
  const GIVES_UP = [
    without('asks'), agentsTo(2), agentsTo(1), linesTo(2),
    // In all cards at once: a workflow that looks another way in the next card reads as something else.
    (_, all) => { const long = all.filter((card) => card.flows > 0 && !card.isLine); for (const card of long) card.isLine = true; return long.length > 0; },
    agentsTo(0), flowsTo(3), without('next'), without('now'), flowsTo(1),
    // In all at once too. One that is nearly full says so in its band then.
    (_, all) => { const had = all.filter((card) => card.context); for (const card of had) card.context = false; return had.length > 0; },
    linesTo(1),
  ];

  /**
   * How large the cards are, and what each has room for. A card is as high as what is in it, and no higher.
   *   availablePx   the height of the list; pinned: how many lines stand under the cards, each of linePx
   *   cards         what each would like to have:
   *     title       the lines of its name, 1 or 2: a name is never cut after the first
   *     lines       of where it stands, up to three; asks: whether "You: …" stands under that
   *     held        so many of them are counted in any case: a text that gets a second line changes no other card
   *     now, next   whether it has a line for each; context: whether it knows how full that is
   *     flows       for each workflow how many agents are at work
   * { size, cards: [{ id, title, lines, asks, now, next, context, flows, isLine, agents, isMore }] }
   *   size     'large', 'two' or 'line'. One card alone is never less than two lines: there is always room for it
   *   flows    so many workflows are shown, isLine: with the bar beside the name, and agents: the lines under each.
   *            isMore: one line stands for the rest
   */
  function planOf({ availablePx, pinned = 0, linePx = 28, cards }) {
    const room = availablePx - ELSE_PX - Math.min(pinned, PINNED_COUNTED) * linePx;
    const count = cards.length;
    const all = cards.map(({ id, title = 1, lines = 0, held = 0, asks = false, now = false, next = false, context = false, flows = [] }) => {
      const shown = Math.min(flows.length, FLOWS_MOST);
      return { id, title, lines: Math.min(Math.max(lines, held), SAYS_MOST), asks, now, next, context, flows: shown, isLine: false,
        agents: flows.slice(0, shown).map((n) => Math.min(n, AGENTS_MOST)), isMore: flows.length > shown };
    });
    if (count > WORDS_MOST) return { size: 'line', cards: all };
    const over = () => sum(all.map(cardPx)) > room;
    for (const giveUp of GIVES_UP) {
      // The highest card first, and one line at a time: the others keep theirs as long as they can.
      for (let isDone = false; !isDone && over();) isDone = ![...all].sort((a, b) => cardPx(b) - cardPx(a)).some((card) => giveUp(card, all));
    }
    if (!over()) {
      // The bars of all give more room than was needed: what a model wrote comes back into it.
      for (const part of ['now', 'next']) {
        all.forEach((card, i) => {
          if (!cards[i][part] || card[part]) return;
          card[part] = true;
          if (over()) card[part] = false;
        });
      }
      // A card without such a text has neither: its lines come back.
      all.forEach((card, i) => {
        if (cards[i].now || cards[i].next) return;
        const most = Math.min(Math.max(cards[i].lines || 0, cards[i].held || 0), SAYS_MOST);
        while (card.lines < most) { card.lines += 1; if (over()) { card.lines -= 1; break; } }
        if (cards[i].asks && !card.asks) { card.asks = true; if (over()) card.asks = false; }
      });
      // A second line that was only held goes. What it frees is for its own card, which has a line for now or next
      // in its place: that one is a little higher, so each card takes a pixel more.
      const spare = room - sum(all.map(cardPx));
      all.forEach((card, i) => {
        const own = Math.min(card.lines, cards[i].lines || 0);
        const part = card.lines > own && i < spare && ['now', 'next'].find((one) => cards[i][one] && !card[one]);
        card.lines = own;
        if (part) card[part] = true;
      });
      return { size: 'large', cards: all };
    }
    return { size: count === 1 || (count <= TWO_MOST && count * TWO_PX <= room) ? 'two' : 'line', cards: all };
  }

  /** What the cards take of the height of the list, but those of one line, which are rows as the others. */
  const pxOf = ({ size, cards }) => (size === 'large' ? sum(cards.map(cardPx)) : size === 'two' ? TWO_PX * cards.length : 0);

  // Of the usual font, for a page that cannot be measured.
  const CHAR_PX = 6.2;
  const linesGuessed = (text, widthPx) => (text ? Math.max(1, Math.ceil(text.length * CHAR_PX / Math.max(1, widthPx))) : 0);

  /** The lines for what a card says while no model wrote it: { lines, asks }. None for what is not there: a line without words is only a gap. */
  const linesFor = (needed, hasAsked) => ({ lines: Math.min(SAYS_MOST, needed), asks: hasAsked });

  const AGENTS_COME_MS = 60000;
  /**
   * Whether a workflow gets more lines for its agents than it has. A card does not grow with every agent that
   * starts: only for the first one, and in the minute in which the workflow itself comes, for they start one by one.
   *   now   how many are at work; had: how many were when its lines were given, undefined for a new one
   */
  const agentsCame = (now, had, startedMs, nowMs) => Math.min(now, AGENTS_MOST) > (had ?? -1)
    && (!had || (Number.isFinite(startedMs) && nowMs - startedMs < AGENTS_COME_MS));

  const HUES = 8;
  /**
   * The colors of projects, 1 to 8: { [key]: hue }, the one whose card came last at the end. One without gets the
   * first that no other has. When all are taken it is that of the project whose last card is longest ago, which has
   * none from then on: so two have the same only with more than eight on screen, and never while one is free.
   *   keys   the projects that have a card, in the order of the cards
   *   came   those of them that had none before. Only they go to the end: two windows that show different
   *          cards would write their orders in turns
   */
  function huesOf(kept, keys, came = []) {
    const hues = { ...kept };
    const here = (hue, but) => keys.some((one) => one !== but && hues[one] === hue);
    for (const key of came) {
      const hue = hues[key];
      delete hues[key];
      if (hue && !here(hue)) hues[key] = hue;
    }
    for (const key of keys) {
      if (hues[key]) continue;
      const all = Array.from({ length: HUES }, (_, i) => i + 1);
      const free = all.find((hue) => !Object.values(hues).includes(hue));
      const oldest = free ? null : Object.keys(hues).find((one) => !keys.includes(one) && !here(hues[one]));
      const count = (hue) => Object.values(hues).filter((one) => one === hue).length;
      const hue = free || hues[oldest] || all.reduce((best, one) => (count(one) < count(best) ? one : best));
      if (oldest && came.includes(key)) delete hues[oldest];
      hues[key] = hue;
    }
    return hues;
  }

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
   * What is said of a session changes as a whole with this, and so its card may get another height with it:
   * 'error', 'attention', 'works' (also when only its agents do), or 'over'.
   */
  function phaseOf(st) {
    if (st.state === 'error' || st.errorText) return 'error';
    if (st.state === 'attention') return 'attention';
    return st.state === 'running' || st.state === 'long' || st.waiting ? 'works' : 'over';
  }

  /**
   * What it does now, by the text of a model. '' while it does nothing, whatever the text says: the next text can
   * be minutes away, and with a usage limit hours.
   *   overMs   when the session was last seen to rest: a text from before that is about work that is done
   */
  const nowOf = (st, text, overMs = 0) => (phaseOf(st) === 'works' && !(overMs > text?.atMs) && text?.now || '');

  const HOUR = 3600000;
  /**
   * The text a model wrote about the session, or null. One that is old while its session went on says what is not
   * true any more: then its own last words are better.
   *   text     { where, now, next, atMs }; usedMs: when the session was last used
   */
  const textInTime = (text, usedMs) => (text?.where && !(usedMs - text.atMs > HOUR / 2) ? text : null);

  /**
   * What it is about.
   *   text      what a model wrote of it, if any
   *   now       session-now-read.js: { said, last, asks, notes, doing, did, typed, asked }
   *   question  the words of the question on its screen, when it asks
   */
  function saysOf(st, { text = null, now = null, question = '' } = {}) {
    if (st.errorText) return st.errorText;
    const asked = now?.typed ? `You: ${now.typed}` : '';    // nothing was written since
    if (st.state === 'attention') return question || text?.where || now?.doing || now?.notes || now?.last || asked;
    if (text?.where) return text.where;
    if (st.state === 'running' || st.state === 'long' || st.waiting) return now?.notes || now?.last || now?.doing || now?.did || asked || now?.said || '';
    // The question at the end is what it waits for: there is no room for all that stands before it.
    return asked || now?.asks || now?.said || '';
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
    planOf, pxOf, linesGuessed, linesFor, agentsCame, huesOf, phaseOf, nowOf, textInTime, orderOf, othersLabel, foundText, stateWords, saysOf, askedOf, flowsText, flowText, spanText, agentsText, WORDS_MOST,
  };
  if (typeof window !== 'undefined') window.ActiveModel = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
