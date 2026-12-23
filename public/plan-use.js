// plan-use.js: "Plan usage": the limits of the plan and whether they last, who
// used what was used here, and the sessions that stopped at a limit.
//
//   PlanUse.open()   the usage in the status bar, and the quick switcher
//
// One more view of the panel over the window (git-graph-panel.js). Main has the
// numbers (plan-use.js in the root) and sends word when there are new ones; nothing
// here runs on a clock, and nothing is read while the window is hidden.
//
// This page also shows the note about a limit that will be met early, and types
// the message into a session that is to go on, for main says when.
//
// Names, words and paths come from outside: only ever set as text.
//
// What used a limit, hour by hour, is drawn by limit-why.js.
//
// Reads when called: openPanelOver, historyPanel (git-graph-panel.js), goToSession,
// closeCoveringViews (quick-switcher.js), closeOpenMenus (open-menus.js),
// projectForSession, selectProject (projects-view.js), usageProblem, statsNextStep (stats-view.js),
// sessionMap, openSessions (app.js), showStatusNote (status-note.js), PromptTyping,
// ScheduleRunText, makeEl, shortProjectPath, cleanDisplayName (utils.js).

(function () {
  'use strict';

  const MINUTE = 60 * 1000;
  const HOUR = 60 * MINUTE;
  const ROWS_FIRST = 8;
  const NAMES = { five: 'Five hours', week: 'Week' };

  // --- Words ---

  const T = () => (typeof require === 'function' ? require('./schedule-run-text') : window.ScheduleRunText);
  /** "3:40 PM", with the day when it is another one. */
  function timeText(ms, nowMs) {
    return new Date(ms).toDateString() === new Date(nowMs).toDateString() ? T().clockTime(new Date(ms)) : T().runTime(ms, nowMs);
  }
  /** The service says 13:59:59.9 for 14:00. */
  const toMinute = (ms) => Math.round(ms / MINUTE) * MINUTE;
  /** Nobody knows it to the minute: to five of them. */
  const about = (ms) => Math.round(ms / (5 * MINUTE)) * 5 * MINUTE;

  function paceText(pace, nowMs) {
    if (!pace) return '';
    if (pace.kind === 'reached') return 'Used up.';
    if (pace.isWhole) {
      // Days away: the hour is all that can be said.
      return pace.kind === 'lasts' ? `At the pace since it began: about ${pace.percent}% used by then.`
        : `At the pace since it began: full around ${timeText(Math.round(pace.atMs / HOUR) * HOUR, nowMs)}.`;
    }
    const since = pace.spanMs >= 50 * MINUTE ? 'hour' : `${Math.round(pace.spanMs / (5 * MINUTE)) * 5} minutes`;
    return pace.kind === 'lasts' ? `At the pace of the last ${since}: lasts until then.`
      : `At the pace of the last ${since}: full at about ${timeText(about(pace.atMs), nowMs)}.`;
  }

  /** What the status bar says beside the numbers: { text, title } of the limit that ends the work first. */
  function aheadChip({ name, kind, atMs, resetsAtMs }, nowMs) {
    const short = name === NAMES.five ? '5h' : /^Week \((.+)\)$/.exec(name)?.[1] || name; // as beside its bar
    const again = timeText(toMinute(resetsAtMs), nowMs);
    if (kind === 'reached') return { text: `${short} again at ${again}`, title: `${name}: used up. It begins anew ${T().runTime(toMinute(resetsAtMs), nowMs)}.` };
    const full = timeText(about(atMs), nowMs);
    return { text: `${short} full at ${full}`, title: `${name}: at this pace it is used up at about ${full}. It begins anew ${T().runTime(toMinute(resetsAtMs), nowMs)}.` };
  }

  const percent = (share) => (share > 0 && share < 0.01 ? '<1%' : `${Math.round(share * 100)}%`);
  const tokens = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} million` : `${Math.round(n / 1000)},000`);

  /** { text, advice } of what stands out. name: of its session. */
  function hintText(hint, name) {
    const used = `${percent(hint.share)} of what was used here`;
    if (hint.kind === 'context') {
      return { text: `“${name}” has ${tokens(hint.tokens)} tokens of context and reads them again with every answer: ${used}.`,
        advice: 'Hand off, /compact or /clear makes the context small again.' };
    }
    if (hint.kind === 'cache') {
      return { text: `“${name}” wrote its ${tokens(hint.tokens)} tokens of context to the cache again ${hint.times} times, after pauses of more than ${hint.cachedMs >= HOUR ? 'an hour' : '5 minutes'}: ${used}.`,
        advice: 'Use /compact before a long pause, or go on in a new session after it.' };
    }
    return { text: `${hint.agents} agents did small tasks on ${hint.model}, the most expensive model in use: ${used}.`,
      advice: 'Ask for agents on Sonnet or Haiku for such tasks, or name the model in the file of the agent.' };
  }

  /** The tick for all that can have one, from three on: { checked, some, change(on) }, or null. change: those that are to be changed. */
  function allTick(stopped) {
    const those = stopped.filter((one) => one.untilMs !== null);
    if (those.length < 3) return null;
    const on = those.filter((one) => one.goOn).length;
    return { checked: on === those.length, some: on > 0 && on < those.length, change: (wanted) => those.filter((one) => !!one.goOn !== wanted) };
  }

  function goOnText(waiting, words, nowMs) {
    if (!waiting.length) return 'Tick the sessions that are to go on by themselves.';
    const first = Math.min(...waiting.map((one) => one.dueMs));
    return `${waiting.length === 1 ? '1 session gets' : `${waiting.length} sessions get`} “${words}” ${first <= nowMs ? 'now' : `from ${timeText(Math.ceil(first / MINUTE) * MINUTE, nowMs)}`}.`;
  }

  /** The lines of the limits: [[{ x, y, atMs, percent }]], x and y from 0 to 1. A new one where the limit began anew or readings are missing. */
  function linesOf(readings, key, fromMs, toMs) {
    const lines = [];
    let last = null;
    for (const one of readings) {
      const part = one[key];
      if (!part || one.atMs < fromMs) continue;
      if (!last || Math.abs(part.resetsAtMs - last.resetsAtMs) > 5 * MINUTE || one.atMs - last.atMs > 30 * MINUTE) lines.push([]);
      lines.at(-1).push({ x: (one.atMs - fromMs) / (toMs - fromMs), y: 1 - Math.min(100, part.percent) / 100, atMs: one.atMs, percent: Math.floor(part.percent) });
      last = { ...part, atMs: one.atMs };
    }
    return lines;
  }

  /** When who used it is asked for again. 500,000 answers in a week take seconds: at most a thirtieth of the time goes into that. */
  const againAfter = (tookMs) => Math.max(10000, Math.min(5 * MINUTE, tookMs * 30));

  if (typeof module !== 'undefined' && module.exports) module.exports = { againAfter, paceText, aheadChip, hintText, goOnText, allTick, linesOf, percent, timeText };
  if (typeof document === 'undefined') return;

  const el = makeEl;
  const SVG = 'http://www.w3.org/2000/svg';
  const svg = (tag, attributes) => {
    const node = document.createElementNS(SVG, tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    return node;
  };

  let panel = null; // of git-graph-panel.js
  let view = null;
  const isOpen = () => !!panel && historyPanel === panel;
  const nameOf = ({ sessionId, title }) => {
    const session = sessionMap.get(sessionId);
    return (session && SessionChains.nameOf(session)) || cleanDisplayName(title) || 'A session';
  };

  // --- The line of the last hours ---

  function chartOf(readings, nowMs) {
    const recent = readings.filter((one) => one.atMs <= nowMs);
    if (recent.length < 3 || recent.at(-1).atMs - recent[0].atMs < 15 * MINUTE) return null;
    const fromMs = Math.min(nowMs - HOUR, recent[0].atMs);
    const root = el('figure', 'pu-chart');
    const head = el('figcaption', 'pu-chart-head');
    const plot = el('div', 'pu-plot');
    const drawing = svg('svg', { viewBox: '0 0 1000 100', preserveAspectRatio: 'none', 'aria-hidden': 'true' });
    for (const y of [0, 50, 100]) drawing.append(svg('line', { x1: 0, x2: 1000, y1: y, y2: y, class: 'pu-grid' }));
    const keys = ['five', 'week'].filter((key) => recent.some((one) => one[key]));
    for (const key of keys) {
      const sample = el('span', `pu-key is-${key}`, NAMES[key]);
      head.append(sample);
      for (const line of linesOf(recent, key, fromMs, nowMs)) {
        const at = line.length > 1 ? line : [line[0], { ...line[0], x: line[0].x + 0.004 }];
        drawing.append(svg('polyline', { points: at.map(({ x, y }) => `${(x * 1000).toFixed(1)},${(y * 100).toFixed(1)}`).join(' '), class: `pu-line is-${key}` }));
      }
    }
    const say = el('span', 'pu-read');
    head.append(say);
    const cursor = el('span', 'pu-cursor');
    cursor.hidden = true;
    plot.append(drawing, cursor, el('span', 'pu-y is-top', '100%'), el('span', 'pu-y is-bottom', '0%'));
    const words = (one) => `${timeText(one.atMs, nowMs)}: ${keys.filter((key) => one[key]).map((key) => `${NAMES[key].toLowerCase()} ${Math.floor(one[key].percent)}%`).join(', ')}`;
    plot.tabIndex = 0;
    plot.setAttribute('role', 'slider');
    plot.setAttribute('aria-label', 'Use of the last hours');
    plot.setAttribute('aria-valuemin', '0');
    plot.setAttribute('aria-valuemax', String(recent.length - 1));
    let at = recent.length - 1;
    const point = (index, isShown = true) => {
      at = Math.max(0, Math.min(recent.length - 1, index));
      const one = recent[at];
      cursor.hidden = !isShown;
      cursor.style.left = `${((one.atMs - fromMs) / (nowMs - fromMs)) * 100}%`;
      say.textContent = isShown ? words(one) : '';
      plot.setAttribute('aria-valuenow', String(at));
      plot.setAttribute('aria-valuetext', words(one));
    };
    point(at, false);
    plot.addEventListener('pointermove', (e) => {
      const box = plot.getBoundingClientRect();
      const ms = fromMs + ((e.clientX - box.left) / box.width) * (nowMs - fromMs);
      point(recent.reduce((best, one, i) => (Math.abs(one.atMs - ms) < Math.abs(recent[best].atMs - ms) ? i : best), 0));
    });
    plot.addEventListener('pointerleave', () => point(recent.length - 1, document.activeElement === plot));
    plot.addEventListener('blur', () => point(at, false));
    plot.addEventListener('keydown', (e) => {
      const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: recent.length - 1 }[e.key];
      if (to === undefined || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      point(to);
    });
    const axis = el('div', 'pu-x');
    axis.append(el('span', '', timeText(fromMs, nowMs)), el('span', '', 'now'));
    root.append(head, plot, axis);
    return root;
  }

  // --- The panel ---

  /** start: { limit, pick: { fromMs, toMs } }: opened for that, not for today. */
  function createView(start = null) {
    const root = el('div', 'pu-view');
    const limits = el('section', 'pu-limits');
    const chart = el('div', 'pu-chart-place');
    const stopped = el('section', 'pu-stopped');
    const hints = el('section', 'pu-hints');
    const used = el('section', 'pu-used');
    root.append(limits, stopped, chart, hints, used);

    let state = null, answer = null;
    let range = 'today', by = 'sessions';
    let limit = null;    // the key of the one that was clicked; null: that of the week
    let pick = null;     // { fromMs, toMs } of the hour that was clicked
    let rose = null;     // how the limit went up in the range, or null while it is asked for
    let roseThen = null; // the same for the hour
    let whole = null;    // the answer for the range: what stands out is of that, not of one hour
    let only = null; // { by, id, name }: only the sessions of this project or model
    let showAll = false;
    let gone = false, stale = false, timer = 0;
    let asks = 0, loads = 0, tookMs = 0;

    async function load() {
      if (document.hidden) { stale = true; return; }
      stale = false;
      const mine = ++loads;
      const next = await window.api.planUse().catch(() => null);
      if (gone || mine !== loads) return;
      if (!next && state) return; // what was read before stays, with its time
      if (!next) { limits.replaceChildren(el('p', 'pu-quiet', 'The usage could not be read.')); return; }
      const before = limitKey();
      state = next;
      if (limitKey() !== before) loadUsed();
      drawLimits();
      drawStopped();
      drawHints();
    }

    /** The stored tokens. Not with every new number of the limits: a query over a week takes a moment. */
    async function loadUsed() {
      if (document.hidden) { stale = true; return; }
      const mine = ++asks;
      const began = performance.now();
      const key = limitKey();
      const failed = (err) => ({ error: err.message });
      // All are asked for at once and answered one after the other: the list first.
      const sessions = window.api.planUseSessions(pick || range, key).catch(failed);
      const then = pick ? window.api.planUseLimit(pick, key).catch(failed) : null;
      const hours = window.api.planUseLimit(range, key).catch(failed);
      const isOld = () => gone || mine !== asks;
      const next = await sessions;
      tookMs = performance.now() - began;
      if (isOld()) return;
      answer = { range, pick, ...next };
      if (!pick) whole = answer;
      drawUsed();
      drawHints();
      const [now, atPick] = await Promise.all([hours, then]);
      if (isOld()) return;
      rose = now;
      roseThen = atPick;
      drawUsed();
    }

    /** The limit it is about: the one that was clicked, else that of the week. */
    const limitKey = () => limit ?? (state?.limits.some((one) => one.key === 'five') && !state.limits.some((one) => one.key === 'week') ? 'five' : 'week');
    const limitName = () => window.LimitWhy.nameOf(limitKey(), state?.limits.find((one) => one.key === limitKey())?.name);

    /** Another span, limit or hour. What is on the page stays until the answer is there. */
    function look(next) {
      const isOther = (next.range ?? range) !== range || (next.limit ?? limitKey()) !== limitKey();
      ({ range = range, limit = limit, pick = null } = next);
      if (isOther) rose = null;
      roseThen = null;
      showAll = false;
      only = null;
      if (state) drawLimits();
      drawUsed();
      loadUsed();
    }

    const refresh = () => { load(); loadUsed(); };

    // While a button of the mouse is down nothing is replaced: the click would be lost with what it was on.
    let isPressed = false;
    const waiting = new Map(); // part of the page -> what is to be put there
    const press = () => { isPressed = true; };
    function release() {
      if (!isPressed) return;
      isPressed = false;
      setTimeout(() => { // after the click
        if (isPressed || gone) return;
        const all = [...waiting];
        waiting.clear();
        for (const [place, children] of all) put(place, ...children);
      }, 0);
    }

    /** Draws a part anew, and the keyboard stays on the thing with the same data-key. */
    function put(place, ...children) {
      waiting.delete(place);
      if (isPressed) { waiting.set(place, children); return; }
      const had = place.contains(document.activeElement) ? document.activeElement.dataset.key : null;
      place.replaceChildren(...children.filter(Boolean));
      if (had === null || had === undefined) return;
      (place.querySelector(`[data-key="${CSS.escape(had)}"]`) || root.closest('.gg-panel')).focus({ preventScroll: true });
    }

    function drawLimits() {
      const { nowMs } = state;
      const cards = state.limits.map((limit) => {
        const canAsk = window.LimitWhy.canSay(limit.key);
        const isChosen = canAsk && limit.key === limitKey();
        const card = el('div', `pu-limit${limit.percent >= 80 ? ' is-high' : limit.percent >= 60 ? ' is-mid' : ''}${canAsk ? ' can-ask' : ''}${isChosen ? ' is-chosen' : ''}`);
        const head = el('div', 'pu-limit-head');
        head.append(el('h3', '', limit.name), el('span', 'pu-percent', limit.percent === null ? '–' : `${limit.percent}%`));
        const track = el('div', 'pu-track');
        const fill = el('span', 'pu-fill');
        fill.style.width = `${Math.min(100, limit.percent ?? 0)}%`;
        track.append(fill);
        const isIdle = limit.resetsAtMs === null;
        const isOver = !isIdle && limit.resetsAtMs <= nowMs;
        card.append(head, track);
        if (!isIdle && !isOver) card.append(el('p', '', `${Math.max(0, 100 - limit.percent)}% left`));
        card.append(el('p', 'pu-reset', isIdle ? 'All of it is left. It begins with your next message.'
          : isOver ? 'Has begun anew. The new number comes within 5 minutes.'
            : `Begins anew ${T().runTime(toMinute(limit.resetsAtMs), nowMs)}.`));
        const words = isOver ? '' : paceText(limit.pace, nowMs);
        if (words) card.append(el('p', `pu-pace${limit.pace.kind === 'lasts' ? '' : ' is-short'}`, words));
        if (canAsk) {
          const ask = el('button', 'pu-link lw-ask', 'What used it');
          ask.dataset.key = `limit ${limit.key}`;
          ask.setAttribute('aria-label', `What used it: ${limit.name}`);
          ask.setAttribute('aria-pressed', String(isChosen));
          ask.addEventListener('click', () => {
            look({ limit: limit.key, range: limit.key === 'five' ? 'five' : 'week' });
            used.scrollIntoView({ block: 'nearest' });
          });
          card.append(ask);
        }
        return card;
      });
      const row = el('div', 'pu-cards');
      row.append(...cards);
      put(limits, cards.length ? row : state.problem ? null : el('p', 'pu-quiet', 'The limits of your plan are not known yet.'),
        state.problem ? problemOf(state.problem) : null,
        cards.length ? el('p', 'pu-quiet', `As of ${timeText(state.asOfMs, nowMs)}, for everything that uses your plan.`) : null);
      const old = chart.firstChild;
      if (old?.contains(document.activeElement)) return; // the user reads values from it
      chart.replaceChildren(...[chartOf(state.readings, nowMs)].filter(Boolean));
    }

    /** Why there is no newer reading. */
    function problemOf(reason) {
      const line = el('p', 'pu-problem', `${usageProblem({ _reason: reason })} Switchboard asks again by itself.`);
      if (reason === 'no_token') statsNextStep(line, 'signed-out');
      return line;
    }

    function drawStopped() {
      const { nowMs } = state;
      if (!state.stopped.length) { put(stopped); return; }
      const list = el('ul', 'pu-list');
      for (const one of state.stopped) {
        const item = el('li', 'pu-stop');
        const label = el('label', 'pu-tick');
        const box = el('input');
        box.type = 'checkbox';
        box.checked = one.goOn;
        box.disabled = one.untilMs === null;
        box.dataset.key = `tick ${one.sessionId}`;
        const name = nameOf(one);
        box.setAttribute('aria-label', `Go on when the limit is over: ${name}`);
        box.addEventListener('change', async () => {
          await saveWords();
          const done = await window.api.planUseGoOn(one.sessionId, box.checked).catch((err) => ({ ok: false, error: err.message }));
          if (!done.ok) { box.checked = !box.checked; tellIn(problem, `Not saved. ${done.error}`); }
        });
        label.append(box);
        const go = el('button', 'pu-name', name);
        go.dataset.key = `go ${one.sessionId}`;
        go.addEventListener('click', () => goTo(one, true));
        const when = one.untilMs === null ? 'It has not been said yet when it can go on'
          : one.untilMs <= nowMs ? 'The limit is over: it can go on' : `Can go on at ${timeText(toMinute(one.untilMs), nowMs)}`;
        const result = one.said && (one.said.ok ? `The message was sent at ${timeText(one.said.atMs, nowMs)}` : `Not sent at ${timeText(one.said.atMs, nowMs)}: ${one.said.why}`);
        item.append(label, go, el('span', `pu-when${one.said && !one.said.ok ? ' is-wrong' : ''}`, result || when));
        list.append(item);
      }
      const problem = el('p', 'pu-wrong');
      problem.setAttribute('role', 'alert');
      const all = allTick(state.stopped);
      if (all) {
        const item = el('li', 'pu-stop');
        const label = el('label', 'pu-tick pu-all');
        const box = el('input');
        box.type = 'checkbox';
        box.checked = all.checked;
        box.indeterminate = all.some;
        box.dataset.key = 'tick all';
        box.addEventListener('change', async () => {
          const on = box.checked; // before the message is saved: that can draw the list anew
          await saveWords();
          for (const one of all.change(on)) {
            const done = await window.api.planUseGoOn(one.sessionId, on).catch((err) => ({ ok: false, error: err.message }));
            if (!done.ok) { tellIn(problem, `Not saved for “${nameOf(one)}”. ${done.error}`); break; }
          }
        });
        label.append(box, 'All sessions');
        item.append(label);
        list.prepend(item);
      }
      const field = el('input', 'pu-words');
      field.type = 'text';
      field.maxLength = 500;
      field.spellcheck = false;
      field.value = state.words;
      field.dataset.key = 'words';
      // Drawn again under the hands of the user, a field does not tell of a change any more: so it is noted here.
      field.addEventListener('input', () => { field.dataset.typed = ''; });
      field.addEventListener('blur', saveWords);
      field.addEventListener('change', saveWords); // Enter
      const line = el('label', 'pu-words-line');
      line.append(el('span', '', 'Message'), field);
      async function saveWords() {
        if (!field.isConnected || !('typed' in field.dataset)) return;
        delete field.dataset.typed;
        if (field.value === state.words) return;
        state.words = field.value = await window.api.planUseWords(field.value).catch(() => state.words);
      }
      const status = el('p', 'pu-due', goOnText(state.stopped.filter((one) => one.goOn), state.words, nowMs));
      status.setAttribute('role', 'status');
      // Not under the hands of the user, who writes the message.
      if (document.activeElement?.dataset.key === 'words' && stopped.contains(document.activeElement)) {
        const now = document.activeElement;
        // What is not touched shows what another window has made of it.
        if ('typed' in now.dataset) {
          field.value = now.value;
          field.dataset.typed = '';
          delete now.dataset.typed; // it goes, which is no leaving of the field
        }
        const [from, to] = [now.selectionStart, now.selectionEnd];
        put(stopped, el('h3', '', 'Go on when the limit is over'), list, line, status, note(), problem);
        field.setSelectionRange(from, to);
        return;
      }
      put(stopped, el('h3', '', 'Go on when the limit is over'), list, line, status, note(), problem);
    }

    const note = () => {
      const place = el('div');
      const choose = el('button', 'pu-link', 'Continue now…');
      choose.dataset.key = 'continue now';
      choose.addEventListener('click', () => window.AfterLimit.choose());
      place.append(choose, noteText());
      return place;
    };
    const noteText = () => el('p', 'pu-quiet', 'Each gets the message once, a minute after its limit is over: one first, and the others when it works. Switchboard has to stay open until then, with the session in the same window. A session with text at its prompt, or with a question on its screen, gets none.');

    function drawHints() {
      if (!state || !whole || whole.error) { put(hints); return; }
      const rowOf = (id) => whole.sessions.find((one) => one.sessionId === id);
      const all = whole.hints.filter((hint) => !hint.sessionId || rowOf(hint.sessionId)?.isRunning);
      const shown = all.filter((hint) => !state.hintsOff.includes(hint.kind));
      const list = el('ul', 'pu-list');
      for (const hint of shown) {
        const item = el('li', 'pu-hint');
        const { text, advice } = hintText(hint, hint.sessionId ? nameOf(rowOf(hint.sessionId)) : '');
        const hide = el('button', 'pu-link', 'Do not show again');
        hide.dataset.key = `hide ${hint.kind} ${hint.sessionId || ''}`;
        hide.setAttribute('aria-label', `Do not show again: ${text}`);
        hide.title = 'Hides every hint of this sort';
        hide.addEventListener('click', () => window.api.planUseHideHint(hint.kind));
        const words = el('p', '', text);
        words.append(' ', el('span', 'pu-advice', advice));
        item.append(words, hide);
        list.append(item);
      }
      const back = state.hintsOff.length ? el('button', 'pu-link', 'Show hidden hints again') : null;
      if (back) {
        back.dataset.key = 'hints back';
        back.addEventListener('click', () => window.api.planUseHideHint(null));
      }
      put(hints, shown.length ? el('h3', '', 'What stands out') : null, shown.length ? list : null, back);
    }

    function drawUsed() {
      const head = el('div', 'pu-used-head');
      const choice = el('div', 'pu-range');
      choice.setAttribute('role', 'group');
      choice.setAttribute('aria-label', 'Span of time');
      for (const [key, label] of [['hour', 'Last hour'], ['today', 'Today'], ['five', 'Five hours'], ['week', 'Week']]) {
        const button = el('button', 'pu-choice', label);
        button.dataset.key = `range ${key}`;
        button.setAttribute('aria-pressed', String(range === key));
        button.addEventListener('click', () => {
          if (range === key && !pick) return;
          const own = limitKey();
          look({ range: key, limit: key === 'five' ? 'five' : key === 'week' && own === 'five' ? 'week' : limit });
        });
        choice.append(button);
      }
      const kinds = el('div', 'pu-range');
      kinds.setAttribute('role', 'group');
      kinds.setAttribute('aria-label', 'Used by');
      for (const [key, label] of [['sessions', 'Sessions'], ['projects', 'Projects'], ['models', 'Models']]) {
        const button = el('button', 'pu-choice', label);
        button.dataset.key = `by ${key}`;
        button.setAttribute('aria-pressed', String(by === key));
        button.addEventListener('click', () => { by = key; only = null; showAll = false; drawUsed(); });
        kinds.append(button);
      }
      head.append(el('h3', '', 'Who used it'), kinds, choice);
      if (!answer || answer.error) {
        // The Tokens tab says more, and has the way back.
        put(used, head, el('p', 'pu-quiet', answer ? 'The stored tokens could not be read. Stats, Tokens has more.' : 'Looking…'));
        return;
      }
      const time = (ms) => timeText(toMinute(ms), Date.now());
      const span = answer.pick ? `From ${time(answer.fromMs)} to ${time(answer.toMs)}.` : answer.range === 'today' ? 'Since midnight.' : answer.range === 'hour' ? 'The last hour.' : answer.exact ? `Since ${timeText(toMinute(answer.fromMs), answer.toMs)}, when this limit began.` : `The last ${answer.range === 'week' ? 'seven days' : 'five hours'}.`;
      const text = el('p', 'pu-quiet', `${span} Shares of the use on this computer, estimated from the price of its tokens.`);
      const family = window.LimitWhy.familyOf(limitKey());
      const hours = !rose ? window.LimitWhy.waitingRow() : rose.error || !rose.bins.length ? null
        : window.LimitWhy.hoursOf(rose, { picked: pick, time, onPick: (next) => look({ pick: next }) });
      const lines = el('div', 'lw-lines');
      const told = pick ? roseThen : rose;
      if (family) lines.append(el('p', '', 'Only what these models used counts for this limit.'));
      if (told && !told.error) lines.append(...window.LimitWhy.linesOf(told, limitName(), time).map((line) => el('p', '', line)));
      const back = pick ? el('button', 'pu-link', 'Show the whole time again') : null;
      if (back) {
        back.dataset.key = 'whole time';
        back.addEventListener('click', () => {
          look({ pick: null });
          used.querySelector('.lw-hour[tabindex="0"]')?.focus();
        });
      }
      const above = [head, hours, lines, back, text];
      if (!answer.sessions.length) { put(used, ...above, el('p', 'pu-quiet', 'Nothing was used here.')); return; }
      const list = el('ul', 'pu-list');
      const all = by !== 'sessions' ? answer[by].map((one) => groupRow(one))
        : answer.sessions.filter((one) => !only || (only.by === 'models' ? one.models.includes(only.id) : one.projectPath === only.id)).map((one) => sessionRow(one));
      const rows = showAll ? all : all.slice(0, ROWS_FIRST);
      const most = all[0]?.share || 1;
      for (const row of rows) {
        const item = el('li');
        const go = el('button', 'pu-row');
        go.dataset.key = `row ${row.id}`;
        const bar = el('span', 'pu-bar');
        const fill = el('span', 'pu-bar-fill');
        fill.style.width = `${(row.share / most) * 100}%`;
        bar.append(fill);
        go.append(el('span', 'pu-row-name', row.name), el('span', 'pu-row-share', [percent(row.share), window.LimitWhy.shareText(row.share, told?.here)].filter(Boolean).join(' · ')), bar, el('span', 'pu-row-where', row.where));
        go.addEventListener('click', row.run);
        item.append(go);
        list.append(item);
      }
      const left = all.length - rows.length;
      const more = left ? el('button', 'pu-link', `Show ${left} more`) : null;
      if (more) {
        more.dataset.key = 'more';
        more.addEventListener('click', () => {
          showAll = true;
          drawUsed();
          used.querySelectorAll('.pu-row')[ROWS_FIRST]?.focus();
        });
      }
      const guessed = answer.guessed.map(({ model, like }) => `The price of ${model} is not known here: it counts like ${like}.`).join(' ');
      const rest = by === 'sessions' && !left && answer.more ? el('p', 'pu-quiet', `${answer.more} more used less than each of these.`) : null;
      put(used, ...above, only ? onlyLine() : null, list, more, rest, guessed ? el('p', 'pu-quiet', guessed) : null);
    }

    const modelName = (id) => answer.models.find((one) => one.model === id)?.name || id;

    function sessionRow(one) {
      const agents = one.agents ? `${one.agents} ${one.agents === 1 ? 'agent' : 'agents'}${one.workflows ? ` (${one.workflows} ${one.workflows === 1 ? 'workflow' : 'workflows'})` : ''}, ${percent(one.agentShare)} of it` : '';
      const where = [shortProjectPath(one.projectPath), one.models.map(modelName).join(', '), agents, one.isRunning ? '' : 'not running'].filter(Boolean).join(' · ');
      return { id: one.sessionId, name: nameOf(one), share: one.share, where, run: () => goTo(one, one.isRunning) };
    }

    /** A project or a model. A click shows its sessions. */
    function groupRow(one) {
      const isModel = by === 'models';
      const id = isModel ? one.model : one.projectPath;
      const name = isModel ? one.name : shortProjectPath(id);
      const run = () => {
        only = { by, id, name };
        by = 'sessions';
        showAll = false;
        drawUsed();
        used.querySelector('[data-key="all sessions"]')?.focus();
      };
      return { id, name, share: one.share, where: `${one.sessions} ${one.sessions === 1 ? 'session' : 'sessions'}`, run };
    }

    /** Above the sessions of one project or model: which it is, the way back, and to the page of the project. */
    function onlyLine() {
      const line = el('p', 'pu-only', only.by === 'models' ? `Sessions that used ${only.name}, each with all it used. ` : `Sessions in ${only.name}. `);
      const back = el('button', 'pu-link', 'All sessions');
      back.dataset.key = 'all sessions';
      back.addEventListener('click', () => {
        only = null;
        drawUsed();
        used.querySelector('[data-key="by sessions"]')?.focus();
      });
      line.append(back);
      const project = only.by === 'projects' && projectForSession({ projectPath: only.id })?.project;
      if (project) {
        const go = el('button', 'pu-link', `Open project ${project.name}`);
        go.dataset.key = 'open project';
        go.addEventListener('click', () => {
          leave();
          if (activeTab !== 'projects') document.querySelector('.sidebar-tab[data-tab="projects"]').click();
          selectProject(project.id, { tab: 'overview' });
        });
        line.append(go);
      }
      return line;
    }

    function leave() {
      panel.close({ focus: false });
      closeCoveringViews({ focus: false });
    }

    function goTo({ sessionId, projectPath }, running) {
      leave();
      goToSession({ session: sessionMap.get(sessionId) || { sessionId, projectPath }, running });
    }

    const visible = () => { if (!document.hidden && stale) refresh(); };

    return {
      mount(body) {
        body.append(root);
        body.closest('.gg-panel').classList.add('pu-panel');
        document.addEventListener('visibilitychange', visible);
        root.addEventListener('pointerdown', press);
        for (const type of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(type, release);
        if (start) ({ limit, pick, range } = start);
        drawUsed();
        refresh();
      },
      focus() { if (!root.contains(document.activeElement)) root.closest('.gg-panel').focus(); },
      destroy() {
        gone = true;
        clearTimeout(timer);
        document.removeEventListener('visibilitychange', visible);
        for (const type of ['pointerup', 'pointercancel', 'blur']) window.removeEventListener(type, release);
      },
      changed: load,
      show: look,
      /** The sessions go on using tokens: a new answer now and then, not with each line. */
      tokensChanged() {
        if (timer) return;
        timer = setTimeout(() => { timer = 0; loadUsed(); }, againAfter(tookMs));
      },
    };
  }

  /** What used the limit when it rose fast (limit-why.js in the root). */
  function showRise({ key, fromMs, toMs }) {
    const isToday = new Date(fromMs).toDateString() === new Date().toDateString();
    const start = { limit: key, pick: { fromMs, toMs }, range: isToday ? 'today' : 'week' };
    if (isOpen()) view.show(start); else openView(start);
  }

  function open() {
    if (!isOpen()) openView(null);
  }

  function openView(start) {
    closeOpenMenus();
    closeCoveringViews({ focus: false });
    openPanelOver({ sessionId: null, title: 'Plan usage', view: () => (view = createView(start)) });
    panel = historyPanel;
  }

  // --- For main ---

  let isHalted = false; // main asked before it sent word; this is for a stop since then

  /** Types the message into the session and sends it, or says why not. After untilMs main has given up on it. */
  async function goOn(sessionId, text, untilMs) {
    const entry = openSessions.get(sessionId);
    if (!entry) return { ok: false, why: 'The session is no longer open in its window.' };
    const target = { id: sessionId, entry };
    // The terminal is held by its entry, and that can have another id by now.
    const stop = () => (isHalted ? 'Everything automatic is stopped.'
      : openSessions.has(sessionId) || ![...openSessions.values()].includes(entry) ? '' : 'There is another conversation in its terminal now.');
    const tooLate = () => (Date.now() > untilMs ? 'Its window came to it too late.' : '');
    const late = () => stop() || tooLate();
    const typed = await window.PromptTyping.typeSlashCommand(target, text, { inTurn: true, stop: late }); // one line, and only at an empty prompt
    if (!typed.typed) return { ok: false, why: typed.why };
    if (await window.PromptTyping.send(target, text, { before: '', stop: late })) return { ok: true };
    if (late()) return { ok: false, why: `It was typed, but not sent. ${late()}` };
    return { ok: false, why: 'It was typed, but the prompt does not show just this text. Look at it, then press Enter.' };
  }

  window.api.onDriverHalted?.((payload) => { isHalted = payload?.halted?.halted === true; });
  window.api.onPlanGoOn((request, sessionId, text, untilMs) => {
    goOn(sessionId, text, untilMs).catch((err) => ({ ok: false, why: err.message })).then((answer) => window.api.planWentOn(request, answer));
  });
  window.api.onPlanUseNotSent((title, why, more) => {
    showStatusNote({ key: 'plan-go-on', error: true, text: `“${cleanDisplayName(title) || 'A session'}”${more ? ` and ${more} more` : ''} did not get the message to go on. ${why}`, action: { label: 'Show', run: open } });
  });
  window.api.onPlanUseEarly(({ key, atMs, resetsAtMs }) => {
    const now = Date.now();
    showStatusNote({
      key: 'plan-early',
      text: `At this pace the limit of ${key === 'week' ? 'the week' : 'five hours'} is met about ${timeText(about(atMs), now)}. It begins anew ${T().runTime(toMinute(resetsAtMs), now)}.`,
      action: { label: 'Show', run: open },
    });
  });
  window.api.onPlanUseRise?.((rise) => {
    showStatusNote({
      key: 'plan-rise', text: window.LimitWhy.riseText(rise, rise.session && (rise.session.title || sessionMap.has(rise.session.sessionId)) ? nameOf(rise.session) : ''),
      action: { label: 'Show', run: () => showRise(rise) },
    });
  });
  window.api.onPlanUseChanged(() => { if (isOpen()) view.changed(); });
  window.api.onTokenStatsChanged?.(() => { if (isOpen()) view.tokensChanged(); });
  document.getElementById('status-bar-quota')?.addEventListener('click', open);

  window.PlanUse = { open, isOpen, aheadChip, nameOf };
})();
