// The rules of the active sessions on top of the Sessions list (active-top.js): how large their
// cards are and what each has room for, in which order they and their projects stand, and what
// they say. No page, so node can test it.
(function () {
  'use strict';

  const { workflowProgress } = typeof window !== 'undefined' ? window.SessionState : require('./session-state');

  // What stands on top takes this much of the list. active-top.css has the parts of these.
  // GROUP: of a project its header of 27, the edges of its box, what is under its last card, and the gap to the next box.
  // CARD: of a session the gap over its card, and the edges of that. Low cards stand closer together.
  const FRAME_PX = { large: { GROUP: 41, CARD: 7 }, two: { GROUP: 38, CARD: 5 } };
  const CARD_PX = 12;        // over and under what a large card has
  const TITLE_PX = 20;       // one line of its name
  const SAYS_PX = 4;         // over what it says
  const LINE_PX = 18;        // one line of that, and "You: …"
  const ROW_PX = 18;         // one line of Now, and of Next
  const ROWS_PX = 3;         // over the first of the two
  const FLOW_PX = 56;        // a workflow: its name, and the bar with its numbers under it
  const FLOW_LINE_PX = 34;   // the same in one line
  const MORE_PX = 20;        // "and 3 more"
  const CONTEXT_PX = 21;
  const TWO_PX = 46;         // a card of two lines
  const BARE_PX = 28;        // the same without anything for the second one
  const WORDS_MOST = 20;     // more than that are lines however high the window is
  const ELSE_PX = 65;        // what the count line and the line of all others take, with their edges
  const PINNED_COUNTED = 4;  // more of them do not make the cards small: the list scrolls
  const FLOWS_MOST = 6;
  const SAYS_MOST = 3;
  const ROW_MOST = 3;        // lines of Now, and of Next
  const KEPT_MOST = 200;

  const sum = (numbers) => numbers.reduce((all, n) => all + n, 0);
  const cardPx = ({ title, lines, asks, now, next, nowLines = 1, nextLines = 1, context, flows, isLine, isMore }) => CARD_PX + title * TITLE_PX
    + (lines || asks ? SAYS_PX : 0) + (lines + (asks ? 1 : 0)) * LINE_PX + (now ? nowLines * ROW_PX : 0) + (next ? nextLines * ROW_PX : 0) + (now || next ? ROWS_PX : 0)
    + flows * (isLine ? FLOW_LINE_PX : FLOW_PX) + (isMore ? MORE_PX : 0) + (context ? CONTEXT_PX : 0);

  const twoPx = ({ isBare }) => (isBare ? BARE_PX : TWO_PX);

  const linesTo = (most) => (card) => card.lines > most && !!(card.lines -= 1);
  const without = (part) => (card) => { const had = card[part]; card[part] = false; return had; };
  const flowsTo = (most) => (card) => {
    if (card.flows <= most) return false;
    card.flows -= 1;
    return card.isMore = true;
  };
  // What is given up when there is no room for all of it, and in this order.
  const GIVES_UP = [
    without('asks'), linesTo(2),
    // In all cards at once: a workflow that looks another way in the next card reads as something else.
    (_, all) => { const long = all.filter((card) => card.flows > 0 && !card.isLine); for (const card of long) card.isLine = true; return long.length > 0; },
    flowsTo(3), without('next'), without('now'), flowsTo(1),
    // In all at once too. One that is nearly full says so beside its name then.
    (_, all) => { const had = all.filter((card) => card.context); for (const card of had) card.context = false; return had.length > 0; },
    linesTo(1),
  ];

  /** What is there however low the cards are: the headers of the projects, and the frames of their sessions. */
  const framePx = (size, groups, count) => groups * FRAME_PX[size].GROUP + count * FRAME_PX[size].CARD;

  /**
   * How large the cards are, and what each has room for. A card is as high as what is in it, and no higher.
   *   availablePx   the height of the list; pinned: how many lines stand under the cards, each of linePx
   *   cards         what each would like to have:
   *     group       of which project it is; without one it has a header of its own
   *     title       the lines of its name, 1 or 2: a name is never cut after the first
   *     lines       of where it stands, up to three; asks: whether "You: …" stands under that
   *     held        so many of them are counted in any case: a text that gets a second line changes no other card
   *     now, next   whether it has a line for each; context: whether it has one at its foot, for how full that is and its branch
   *     nowLines, nextLines   how many each needs to stand there whole
   *     isBare      it has nothing for the second line of a low card
   *     flows       how many workflows run
   * { size, groups, cards: [{ id, title, lines, asks, now, next, nowLines, nextLines, context, flows, isLine, isMore, isBare }] }
   *   groups   how many projects have a header
   *   size     'large', 'two' or 'line'. One card alone is never less than two lines: there is always room for it
   *   flows    so many workflows are shown, isLine: with the bar beside the name. isMore: one line stands for the rest
   */
  function planOf({ availablePx, pinned = 0, linePx = 28, cards }) {
    const room = availablePx - ELSE_PX - Math.min(pinned, PINNED_COUNTED) * linePx;
    const count = cards.length;
    const groups = new Set(cards.map(({ group }, i) => group ?? i)).size;
    const frame = framePx('large', groups, count);
    const all = cards.map(({ id, title = 1, lines = 0, held = 0, asks = false, now = false, next = false, context = false, flows = 0, isBare = false }) => ({
      id, title, lines: Math.min(Math.max(lines, held), SAYS_MOST), asks, now, next, nowLines: 1, nextLines: 1, context, flows: Math.min(flows, FLOWS_MOST), isLine: false, isMore: flows > FLOWS_MOST, isBare,
    }));
    if (count > WORDS_MOST) return { size: 'line', groups, cards: all };
    const over = () => frame + sum(all.map(cardPx)) > room;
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
      // in its place: that one is a little higher, so each card takes a few pixels more.
      const spare = room - frame - sum(all.map(cardPx));
      all.forEach((card, i) => {
        const own = Math.min(card.lines, cards[i].lines || 0);
        const part = card.lines > own && (i + 1) * (ROW_PX + ROWS_PX - LINE_PX) <= spare && ['now', 'next'].find((one) => cards[i][one] && !card[one]);
        card.lines = own;
        if (part) card[part] = true;
      });
      // What is left over goes to those that are cut off, one line at a time: nothing else is given up for it.
      for (const part of ['next', 'now']) {
        const key = `${part}Lines`;
        for (let most = 2; most <= ROW_MOST; most += 1) {
          all.forEach((card, i) => {
            if (!card[part] || !(cards[i][key] >= most) || card[key] !== most - 1) return;
            card[key] = most;
            if (over()) card[key] = most - 1;
          });
        }
      }
      return { size: 'large', groups, cards: all };
    }
    return { size: count === 1 || framePx('two', groups, count) + sum(all.map(twoPx)) <= room ? 'two' : 'line', groups, cards: all };
  }

  /** What the cards and their headers take of the height of the list. Nothing for those of one line, which are rows and heads as the others. */
  function pxOf({ size, groups, cards }) {
    if (size !== 'large' && size !== 'two') return 0;
    return framePx(size, groups, cards.length) + (size === 'large' ? sum(cards.map(cardPx)) : sum(cards.map(twoPx)));
  }

  // Of the usual font, for a page that cannot be measured.
  const CHAR_PX = 6.2;
  const linesGuessed = (text, widthPx) => (text ? Math.max(1, Math.ceil(text.length * CHAR_PX / Math.max(1, widthPx))) : 0);

  /** The lines for what a card says while no model wrote it: { lines, asks }. None for what is not there: a line without words is only a gap. */
  const linesFor = (needed, hasAsked) => ({ lines: Math.min(SAYS_MOST, needed), asks: hasAsked });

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

  // --- The order: one flat list of sessions, and the projects by the place of their first one ---

  /** [{ key, ids }], for ids in their order. keyOf(id): of which project it is, '' for one that this window does not know. */
  function groupsOf(ids, keyOf) {
    const groups = new Map();
    for (const id of ids) {
      const key = keyOf(id);
      if (!groups.has(key)) groups.set(key, { key, ids: [] });
      groups.get(key).ids.push(id);
    }
    return [...groups.values()];
  }

  /** The kept order with those of its ids in another one. What is not among them stays after the one it stands after. */
  function reordered(kept, next) {
    const here = new Set(next);
    const head = [];
    const parts = new Map();
    let part = head;
    for (const id of kept) {
      if (here.has(id)) parts.set(id, part = []);
      part.push(id);
    }
    return [...head, ...next.flatMap((id) => parts.get(id) || [])];
  }

  function movedIn(list, what, over, after) {
    const [from, to] = [list.indexOf(what), list.indexOf(over)];
    if (from < 0 || to < 0 || from === to) return list;
    const rest = list.filter((one) => one !== what);
    rest.splice(rest.indexOf(over) + (after ? 1 : 0), 0, what);
    return rest;
  }

  /** The groups of all whose project is known, shown here or not: so the projects have one order in all windows, and stay where they are when a card comes or goes. */
  const groupsIn = (kept, keyOf) => groupsOf(kept.filter(keyOf), keyOf);
  const written = (kept, groups) => reordered(kept, groups.flatMap(({ ids }) => ids));

  /**
   * The order after a move by hand. It is written by projects then: else a first session that goes down in its
   * project could take the project along.
   *   kept          the order as it was
   *   move(groups)  gives them another order. Nothing is written when it is the one they had
   */
  function afterMove({ kept, keyOf }, move) {
    const groups = groupsIn(kept, keyOf);
    const next = written(kept, move(groups));
    return next.join() === written(kept, groups).join() ? kept : next;
  }

  /** A session right before or after another one of its project. */
  const moveSession = (order, id, overId, after) => afterMove(order, (groups) => groups.map((group) => ({ ...group, ids: movedIn(group.ids, id, overId, after) })));

  /** A project with all its sessions right before or after another one. */
  const moveGroup = (order, key, overKey, after) => afterMove(order, (groups) => {
    const of = (one) => groups.find((group) => group.key === one);
    return movedIn(groups, of(key), of(overKey), after);
  });

  /**
   * The order of the cards. One keeps its place whatever it does, and a new one comes last.
   *   kept     the ids in the order as it was
   *   active   the ids that are active now; new ones are added in this order
   *   settled  false while the window starts: then nobody knows yet what runs, and none loses its place
   *   priorOf  the ids a session had before a /clear: it takes the place of the last of them
   *   drawn    the cards this window has, or null before it had any. The order is one for all windows, and not
   *            all have the same cards (unread is each window's own): each takes away only those it had itself,
   *            and one that another window took away goes back to where it stands here
   *   keyOf(id) of which project it is, also for one that has no card here: the first session of a project can go,
   *            and the project keeps its place
   *   runs(id) whether it runs: right after a /clear such a one is not in the list for a moment, and comes back
   * { kept, order }: what to keep, and those to draw, project by project
   */
  function orderOf({ kept, active, settled = true, priorOf = () => [], drawn = null, keyOf = () => 'one', runs = () => false }) {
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
      // Among those of its project, also where all of them are only in another window: else it takes the project along.
      const isOwn = (one) => next.includes(one) && keyOf(one) === keyOf(id);
      const over = drawn.slice(0, i).findLast(isOwn);
      const under = over ? null : next.find(isOwn);
      const last = over || drawn.slice(0, i).findLast((one) => next.includes(one));
      next.splice(under ? next.indexOf(under) : next.indexOf(last) + 1, 0, id);
    });
    if (settled) {
      const stays = (id) => now.has(id) || runs(id) || (drawn && !drawn.includes(id));
      if (!next.every(stays)) next = written(next, groupsIn(next, keyOf));
      next = next.filter(stays);
    }
    next = [...next, ...fresh].slice(-KEPT_MOST);
    return { kept: next, order: written(next, groupsIn(next, keyOf)).filter((id) => now.has(id)) };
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
   * The state in words, with its time: 'Working 8m', 'Finished 3m ago', 'Idle 2h'. '' where the pill says it.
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
    if (st.state === 'idle') return usedMs && nowMs - usedMs >= 60000 ? `Idle ${ago(usedMs, nowMs)}` : 'Idle';
    return st.state ? upper(st.state) : 'Ended';
  }

  /** The same in its parts: [word, time, rest]. Where there is no room the rest goes first, then the word gets dots: "Fin… 12m". */
  function stateParts(words) {
    const [, word, time = '', rest = ''] = /^(.*?)( \d+\w+)?( ago| at work)?$/.exec(words);
    return [word, time, rest];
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

  /**
   * Whether it rests and what comes next is for the user: a decision, an answer, something to do.
   *   promptMs   when the user last sent something: a text from before that was answered with it
   *   overMs     as in nowOf()
   */
  const isYours = (st, text, { promptMs = 0, overMs = 0 } = {}) => !!text?.isYours && !!text.next && ['ready', 'idle'].includes(st.state)
    && !st.behind && phaseOf(st) === 'over' && !(Math.max(promptMs, overMs) > text.atMs);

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

  /** All workflows of a session in a few words: ['2 workflows', '609/948'] or ['2 workflows', '609 done'], or [] without any. */
  const flowsText = (workflows) => (workflows?.count ? [count(workflows.count, 'workflow'), workflowProgress(workflows).parts[0]] : []);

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

  /** What a workflow used so far, '' when that is not known. */
  const flowTokens = (tokens) => (tokens > 0 ? `\u2193 ${numberText(tokens)} tokens` : '');

  /** What stands beside the name of a workflow. What is not known is ''. */
  function flowText(flow, nowMs) {
    const [done, running = ''] = workflowProgress(flow).parts;
    return { done, running, time: spanText(flow.startedMs, nowMs), tokens: flowTokens(flow.tokens) };
  }

  /** The agents that no workflow has started. */
  const agentsText = (st) => (st.agents > 0 ? count(st.agents, 'agent') : '');

  const api = {
    planOf, pxOf, linesGuessed, linesFor, huesOf, phaseOf, nowOf, isYours, textInTime, orderOf, groupsOf, moveSession, moveGroup, othersLabel, foundText, stateWords, stateParts, saysOf, askedOf, flowsText, flowText, flowTokens, spanText, agentsText, WORDS_MOST,
  };
  if (typeof window !== 'undefined') window.ActiveModel = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
