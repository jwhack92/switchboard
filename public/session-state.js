// What state a session is in, from main's signals. Every window's surfaces read
// this, and main requires it too, so the taskbar and the rows cannot disagree.
(function () {
  const { snoozeWakeDescription } = typeof window !== 'undefined' ? window : require('./snooze.js');
  const LONG_TURN_MS = 30 * 60 * 1000;
  // How long the hook may lag the title before a marker read overrules it.
  const TURN_LAG_MS = 2000;

  const STATE_ORDER = ['error', 'attention', 'long', 'running', 'ready', 'idle', 'aside'];
  const STATE_LABEL = {
    error: 'Error', attention: 'Needs you', long: 'Long turn', running: 'Working',
    ready: 'Finished, not read yet', idle: 'Idle', aside: 'Set aside',
  };

  /** The user set it aside (session-aside.js) and it has not come back. Then it calls for nobody, whatever it does. */
  const isSetAside = (signals, nowMs = Date.now()) => !!signals?.aside
    && (signals.aside.untilMs === null || signals.aside.untilMs > nowMs);

  /**
   * The one rule whether a session waits for the user: every count, list,
   * shortcut, notification and the voice go by it. needsYou alone says that a
   * question is open.
   */
  const callsUser = (signals, nowMs) => !!signals?.needsYou && !isSetAside(signals, nowMs);

  /** 'until 3:00 PM', or 'set aside' with no time. */
  function asideText(aside, nowMs = Date.now()) {
    if (aside.untilMs === null) return 'set aside';
    return `until ${snoozeWakeDescription(new Date(aside.untilMs).toISOString(), new Date(nowMs))}`;
  }

  /**
   * 'limit until 3:00 PM' of a session that stopped at a limit of the plan, or 'limit over'. goOn: it goes on by itself (plan-use.js).
   * In the next twelve hours a time says enough without its day: in the evening "tomorrow" took the room of the name.
   */
  function limitText({ untilMs, goOn = false }, nowMs = Date.now()) {
    if (untilMs === null) return goOn ? 'goes on soon' : 'limit reached';
    if (untilMs <= nowMs) return goOn ? 'goes on soon' : 'limit over';
    const until = new Date(Math.round(untilMs / 60000) * 60000);
    return `${goOn ? 'goes on' : 'limit until'} ${snoozeWakeDescription(until.toISOString(), until - nowMs < 12 * 3600000 ? until : new Date(nowMs))}`;
  }

  const isAlarm = (state) => state === 'error' || state === 'attention';

  /**
   * Whether a turn is running and since when. A busy title is needed, and it stays busy
   * while a workflow is pending. That the turn is over all the same says the hook's turn
   * marker when there is one, or the transcript (turn-end.js): then `by` is 'transcript', and
   * what keeps the program busy goes on, also when it is not seen here.
   */
  function turnOf(signals) {
    const turn = turnByMarker(signals);
    return turn.running && signals.turnOverMs ? { running: false, sinceMs: null, by: 'transcript' } : turn;
  }

  /** Whether a turn runs, or may run. "Busy" alone can be a workflow that goes on after it, for hours. In doubt it is a turn. */
  const mayBeInTurn = (signals) => !!signals?.busy && !signals.turnOverMs;

  function turnByMarker(signals) {
    const busy = !!signals?.busy;
    const since = signals?.busySinceMs ?? null;
    const t = signals?.turn || null;
    if (!t) return { running: busy, sinceMs: busy ? since : null, by: 'title' };
    // An idle title ends a turn too: no Stop hook runs when the user interrupts.
    if (!busy) return { running: false, sinceMs: null, by: 'marker' };
    // A turn cannot outlive its process: one begun before this PTY has ended.
    if (t.promptAtMs !== null && t.promptAtMs > t.stopAtMs && t.promptAtMs >= (signals.spawnedAtMs ?? -Infinity)) {
      return { running: true, sinceMs: t.promptAtMs, by: 'marker' };
    }
    // The title went busy after the last stop and the marker has not been read
    // late enough since to say otherwise.
    if (since !== null && since > t.stopAtMs && (t.readAtMs ?? -Infinity) < since + TURN_LAG_MS) {
      return { running: true, sinceMs: since, by: 'marker' };
    }
    return { running: false, sinceMs: null, by: 'marker' };
  }

  function errorWord(signals) {
    const exit = signals?.exit;
    if (exit) return exit.signal ? 'exited sig ' + exit.signal : 'exited ' + exit.code;
    if (signals?.stop) return 'did not stop';
    if (signals?.faultId) return 'fault';
    if (signals?.failed) return 'turn failed'; // its program runs: the service ended the turn
    return '';
  }

  /** The state in words: "Working", "Error: exited 1". */
  function stateText(st) {
    if (st.state === 'aside') return `Set aside ${st.aside.untilMs === null ? 'until it does something new' : st.asideText}`;
    return (st.waiting ? 'Working' : STATE_LABEL[st.state] || 'Not running') + (st.word ? ': ' + st.word : '') + (st.errorText ? `. ${st.errorText}` : '') + (st.limitText ? ` · stopped, ${st.limitText}` : '') + (st.unsent ? ' · text at its prompt was not sent' : '');
  }

  function sessionStateOf({ signals, alive, responseReady, nowMs }) {
    // The renderer can see a resumed session running before main's next
    // snapshot drops the kept exit.
    const sig = signals && alive ? { ...signals, exit: null } : signals || {};
    const turn = turnOf(sig);
    // Its own turn is over and agents it started go on: that is work, and nothing to read yet.
    const agents = alive && sig.work ? sig.work.agents : 0;
    const workflows = sig.workflows || null;
    const isUnseen = turn.by === 'transcript' && !(workflows?.count > 0) && !agents;
    const running = !!alive && (turn.running || isUnseen);
    const elapsed = running && turn.sinceMs !== null ? nowMs - turn.sinceMs : 0;
    const aside = isSetAside(sig, nowMs) ? sig.aside : null;
    // The error it had when it was set aside is part of what was set aside.
    const found = errorWord(sig);
    const word = aside && found === aside.error ? '' : found;

    let state = '';
    if (word) state = 'error';
    else if (aside) state = 'aside';
    else if (callsUser(sig, nowMs)) state = 'attention';
    else if (elapsed >= LONG_TURN_MS) state = 'long';
    else if (running || agents) state = 'running';
    else if (responseReady) state = 'ready';
    else if (alive) state = 'idle';

    const waiting = !!alive && (state === 'ready' || state === 'idle')
      && turn.by !== 'title' && !turn.running && !!workflows && workflows.count > 0;

    return {
      state,
      alarm: isAlarm(state),
      word,
      longMinutes: state === 'long' ? Math.floor(elapsed / 60000) : null,
      workflows,
      waiting,
      aside,
      asideText: aside ? asideText(aside, nowMs) : '',
      agents,
      // Only while it rests: also under the menu Claude Code shows then.
      limitText: alive && sig.limit && ['attention', 'ready', 'idle'].includes(state) ? limitText(sig.limit, nowMs) : '',
      ...(word === 'turn failed' && { errorText: sig.failed }),
      ...(alive && sig.limit?.goOn && { goesOn: true }),
      ...(alive && sig.unsent && (state === 'ready' || state === 'idle') && { unsent: true }),    // not beside what is more urgent
      behind: state === 'running' && !running,    // only the agents work
      work: sig.work || null,
    };
  }

  /** What the lists show: a session whose workflow goes on works, as one whose agents do. */
  const shownState = (st) => (st.waiting ? 'running' : st.state);

  /**
   * How far a workflow is, or all of a session together. A script starts its agents as it goes: how many there will
   * be is known only when its session has said so (planned), and what has started so far is no measure for the end.
   *   all    how many there will be, or 0
   *   parts  ['571/948'], else ['571 done', '10 running'], or one of the two
   *   words  the same in full, for who cannot see it
   *   short  as short as a pill
   */
  function workflowProgress({ started = 0, finished = 0, planned = 0, count = 0, list = [] }) {
    const all = planned || (count > 0 && list.length === count && list.every((one) => one.planned) ? list.reduce((sum, one) => sum + one.planned, 0) : 0);
    if (all) return { all, parts: [`${finished}/${all}`], words: `${finished} of ${all} agents done`, short: `${finished} of ${all} agents` };
    const parts = [[finished, 'done'], [started - finished, 'running']].filter(([n]) => n > 0);
    if (!parts.length) return { all: 0, parts: ['starting'], words: 'starting', short: 'starting' };
    const [n, word] = parts[0], short = `${n} ${n === 1 ? 'agent' : 'agents'} ${word}`;
    return { all: 0, parts: parts.map((part) => part.join(' ')), short, words: [short, ...parts.slice(1).map((part) => part.join(' '))].join(', ') };
  }

  function pillFor(st) {
    if (st.state === 'error') return { kind: 'error', text: st.word };
    if (st.limitText) return { kind: 'limit', text: st.limitText, ...(st.goesOn && { goesOn: true }) };
    if (st.state === 'attention') return { kind: 'attention', text: 'needs you' };
    if (st.state === 'aside') return { kind: 'aside', text: st.asideText };
    if (st.unsent) return { kind: 'unsent', text: 'not sent' };
    if (st.state === 'long') return { kind: 'long', text: `working ${st.longMinutes}m` };
    const wf = st.workflows;
    if (wf && wf.count > 0) return { kind: 'workflow', text: workflowProgress(wf).short };
    if (st.agents > 0) return { kind: 'agents', text: st.agents === 1 ? '1 agent' : `${st.agents} agents` };
    return null;
  }

  function groupStateOf(states) {
    return STATE_ORDER.find((s) => states.includes(s)) || '';
  }

  /** The worst alarm among the states and how many are in it, or null. */
  function rollupOf(states) {
    const worst = groupStateOf(states);
    if (!isAlarm(worst)) return null;
    return { state: worst, count: states.filter((s) => s === worst).length };
  }

  /** "2 errors", "1 needs you". */
  function alarmText(state, n) {
    if (state === 'attention') return n === 1 ? '1 needs you' : `${n} need you`;
    return n === 1 ? '1 error' : `${n} errors`;
  }

  /**
   * For the count beside the gear and the title of the Sessions tab: which need the user, which work, which wait with a next step for the user (their state is given as
   * 'yours', active-top.js), which are done. The others are said
   * where there is none of these, and in `all`, which names every state that has any.
   */
  function countLine(sts) {
    const n = { attention: 0, error: 0, running: 0, yours: 0, ready: 0, idle: 0, aside: 0 };
    for (const st of sts) {
      const state = st.state === 'long' ? 'running' : st.state === 'yours' ? 'yours' : shownState(st);
      if (Object.hasOwn(n, state)) n[state] += 1;
    }
    const all = [
      ['attention', n.attention, alarmText('attention', n.attention)],
      ['error', n.error, alarmText('error', n.error)],
      ['running', n.running, `${n.running} working`],
      ['yours', n.yours, `${n.yours} waiting for you`],
      ['ready', n.ready, `${n.ready} finished`],
      ['idle', n.idle, `${n.idle} idle`],
      ['aside', n.aside, `${n.aside} set aside`],
    ].filter(([, count]) => count > 0)
      .map(([key, count, text]) => ({ key, n: count, text }));
    const asked = all.filter(({ key }) => key !== 'idle' && key !== 'aside');
    const parts = asked.length ? asked : all;
    const say = (some) => some.map((p) => p.text).join(' · ') || 'Nothing running';
    return { parts, text: say(parts), all: say(all) };
  }

  /** The alarms of a snapshot of main's signals, by the same rule as a row. */
  function snapshotAlarms(snapshot, nowMs) {
    const alarms = [];
    for (const [id, entry] of Object.entries(snapshot || {})) {
      const { state, alarm } = sessionStateOf({ signals: entry, alive: entry.live, responseReady: false, nowMs });
      if (alarm) alarms.push({ id, state, priorIds: entry.priorIds || [] });
    }
    return alarms;
  }

  const api = {
    LONG_TURN_MS, TURN_LAG_MS, STATE_ORDER, STATE_LABEL,
    turnOf, mayBeInTurn, sessionStateOf, isSetAside, callsUser, asideText, limitText, errorWord, stateText, shownState, isAlarm, workflowProgress, pillFor, groupStateOf, rollupOf, alarmText, countLine, snapshotAlarms,
  };

  if (typeof window !== 'undefined') window.SessionState = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
