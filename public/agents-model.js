// agents-model.js: what the Agents page (agents-page.js) says of an agent, and
// in which order its rows stand. No page in here, so node can test it.
//
// An agent as main sends it (factsOf in agents-read.js):
//   { key, agentId, run, phase, toolUseId, name, type, model, startedMs, lastMs, tokens, did,
//     end: how its conversation ends, ended: { status, ms } as whoever started it was told, parent }
(function () {
  'use strict';

  /** A model that thinks, and most commands, are done sooner. */
  const SILENT_MS = 3 * 60 * 1000;
  /** The last lines of an agent can be written a moment after its end was told. */
  const TOLD_MS = 5000;
  /** Nothing says that one died while its session went on. As long as in the rows of the sessions (workflow-scanner.js). */
  const DIED_MS = 2 * 60 * 60 * 1000;
  const RUNS = new Set(['running', 'silent']);

  /**
   * { state: 'running' | 'silent' | 'done' | 'failed' | 'stopped', ms: how long it took, or takes, quietMs }.
   * aliveSince: see agents-page.js in the root. heardMs: when an agent it started wrote last.
   */
  function stateOf(agent, { aliveSince, now, runEnded = false, heardMs = 0 }) {
    const took = { ms: Math.max(0, agent.lastMs - agent.startedMs), quietMs: 0 };
    // What it wrote later, it wrote after it was given more to do.
    if (agent.ended && (agent.ended.ms === null || agent.lastMs <= agent.ended.ms + TOLD_MS)) return { state: agent.ended.status, ...took };
    if (agent.end === 'answered') return { state: 'done', ...took };
    if (agent.end === 'error') return { state: 'failed', ...took };
    if (agent.end === 'interrupted') return { state: 'stopped', ...took };
    const wroteMs = Math.max(agent.lastMs, agent.startedMs), quietMs = Math.max(0, now - Math.max(wroteMs, heardMs));
    // Nothing says that it died with its program.
    if (aliveSince === null || wroteMs < aliveSince || runEnded || quietMs >= DIED_MS) return { state: agent.end === 'said' ? 'done' : 'stopped', ...took };
    return { state: quietMs >= SILENT_MS ? 'silent' : 'running', ms: Math.max(0, now - agent.startedMs), quietMs };
  }

  /** '40s', '12m', '2h 5m'. */
  function lengthText(ms) {
    const minutes = Math.floor(ms / 60000);
    if (minutes < 1) return `${Math.floor(ms / 1000)}s`;
    return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  }

  const minutesText = (ms) => { const n = Math.floor(ms / 60000); return `${n} ${n === 1 ? 'minute' : 'minutes'}`; };

  function stateText({ state, ms, quietMs }) {
    if (state === 'running') return `Running ${lengthText(ms)}`;
    if (state === 'silent') return `Silent for ${minutesText(quietMs)}`;
    return `${{ done: 'Done in', failed: 'Failed after', stopped: 'Stopped after' }[state]} ${lengthText(ms)}`;
  }

  /** 'claude-opus-5-20260101' -> 'opus-5' */
  const modelText = (model) => model.replace(/^claude-/, '').replace(/-20\d{6}$/, '');

  function tokensText(tokens) {
    if (!tokens) return '';
    if (tokens < 1000) return `${tokens} tokens`;
    return tokens < 999500 ? `${Math.round(tokens / 1000)}k tokens` : `${(tokens / 1e6).toFixed(1)}M tokens`;
  }

  const nameOf = (agent) => agent.name || agent.type || `Agent ${agent.agentId}`;

  /** key -> when one of the agents it started, or theirs, wrote last: it may only wait for them. */
  function heardOf(agents) {
    const byKey = new Map(agents.map((agent) => [agent.key, agent])), heard = new Map();
    for (const { key, parent, lastMs } of agents) {
      const seen = new Set([key]); // the files can lead back to itself
      for (let at = byKey.get(parent); at && !seen.has(at.key); at = byKey.get(at.parent)) {
        seen.add(at.key);
        heard.set(at.key, Math.max(heard.get(at.key) || 0, lastMs));
      }
    }
    return heard;
  }

  /** The agents of a workflow, and those that they started. */
  function agentsOf(agents, run) {
    const byKey = new Map(agents.map((agent) => [agent.key, agent]));
    return agents.filter((agent) => {
      const seen = new Set(); // the files can lead back to itself
      for (let at = agent; at && !seen.has(at.key); at = byKey.get(at.parent)) {
        if (at.run) return at.run === run;
        seen.add(at.key);
      }
      return false;
    });
  }

  /**
   * How a workflow goes, for its page.
   *   about   workflowOf() of agents-read.js, or null while main was not asked yet
   *   card    what the list of sessions knows of it while it runs: { startedMs, tokens, planned }, or null
   * { state, text, tokens, isOver, counts: { done, all, running, failed, stopped } }; all is 0 while nobody knows it
   */
  function flowOf(agents, { run, runs = {}, aliveSince = null, now, about = null, card = null }) {
    const mine = agents.filter((agent) => agent.run === run);
    const { heading, states } = rowsOf(agents, { runs, aliveSince, now, run });
    const isIn = (...names) => mine.filter((agent) => names.includes(states.get(agent.key).state)).length;
    const counts = { done: heading.done, all: heading.count, running: isIn(...RUNS), failed: isIn('failed'), stopped: isIn('stopped') };
    const isOver = !!about?.status;
    // Between two phases no agent runs. And one that ended with its session has no record.
    const first = about?.startedMs || Math.min(...mine.map((agent) => agent.startedMs));
    const last = Math.max(...mine.map((agent) => agent.lastMs));
    const goesOn = !runs[run]?.ended && (card || (aliveSince !== null && last >= aliveSince && now - last < SILENT_MS));
    const state = about?.status || (counts.running || goesOn ? 'running' : runs[run]?.ended ? heading.state : 'stopped');
    if (state === 'running') counts.all = card?.planned || 0;
    const ms = state === 'running' ? now - (card?.startedMs || first) : about?.tookMs || last - first;
    return { state, text: stateText({ state, ms: Number.isFinite(ms) ? Math.max(0, ms) : 0 }), tokens: (isOver ? about.tokens : card?.tokens) || 0, isOver, counts };
  }

  /** '12 of 40 agents done · 1 failed', or '12 agents done · 3 running' while more can come. */
  function countsText({ done, all, running, failed, stopped }) {
    return [`${done}${all ? ` of ${all}` : ''} ${(all || done) === 1 ? 'agent' : 'agents'} done`, running && `${running} running`, failed && `${failed} failed`, stopped && `${stopped} stopped`].filter(Boolean).join(' \u00b7 ');
  }

  /**
   * The phases of a workflow: those its script names, in that order, then others that its agents have.
   * [{ id: of its heading in the list, name, detail, done, started, running, failed, isNoted }]; the name is '' for agents without one.
   * isNoted: false when agents of it say no phase: then a phase without any may have had them.
   */
  function phasesOf(agents, { run, named = [], ...facts }) {
    const { states } = rowsOf(agents, { ...facts, run });
    const byName = Map.groupBy(agents.filter((agent) => agent.run === run), (agent) => agent.phase);
    const began = (name) => Math.min(...byName.get(name).map((agent) => agent.startedMs));
    const details = new Map(named.map(({ title, detail }) => [title, detail]));
    const names = [...details.keys(), ...[...byName.keys()].filter((name) => name && !details.has(name)).sort((a, b) => began(a) - began(b))];
    // Without any phase there is nothing to tell apart.
    if (names.length && byName.has('')) names.push('');
    return names.map((name) => {
      const of = byName.get(name) || [], count = (...which) => of.filter((agent) => which.includes(states.get(agent.key).state)).length;
      return { id: `${run}/${name}`, name, detail: details.get(name) || '', done: count('done'), started: of.length, running: count(...RUNS), failed: count('failed'), isNoted: !byName.has('') };
    });
  }

  /**
   * The rows from top to bottom: what runs first, and the newest first.
   *   { kind: 'agent', id, depth, agent, state }
   *   { kind: 'run', id, depth: 0, name, done, count, runs, state }   a workflow, its phases and agents follow
   *   { kind: 'phase', id, depth: 1, name, done, count, runs }  when the workflow has any; runs is that of the workflow
   * states: key -> the state of each agent, also of those left out.
   * run: only this workflow, whatever its agents started included. Its own heading is then no row but
   * `heading`, and the rows stand one level less deep.
   * filter: 'all', 'running' or 'failed'. found: a Set of keys, or null. Whoever started an agent that
   * is left out by them is left out too, but the headings above a row stay.
   */
  function rowsOf(agents, { runs = {}, aliveSince = null, now, filter = 'all', found = null, run: only = null }) {
    if (only) agents = agentsOf(agents, only);
    const heard = heardOf(agents);
    const stated = agents.map((agent) => ({ agent, state: stateOf(agent, { aliveSince, now, heardMs: heard.get(agent.key), runEnded: !!runs[agent.run]?.ended }) }));
    const counts = { all: stated.length, running: 0, failed: 0 };
    for (const { state } of stated) if (RUNS.has(state.state)) counts.running++; else if (state.state === 'failed') counts.failed++;
    const isShown = ({ agent, state }) => (!found || found.has(agent.key))
      && (filter === 'all' || (filter === 'running' ? RUNS.has(state.state) : state.state === filter));
    const shown = stated.filter(isShown);

    const nodes = new Map(shown.map((one) => [one.agent.key, { ...one, children: [] }]));
    const top = [], byRun = new Map();
    /** Not when the files lead back to itself. */
    const hangsBelow = (node) => {
      const seen = new Set([node.agent.key]);
      for (let at = nodes.get(node.agent.parent); at; at = nodes.get(at.agent.parent)) {
        if (seen.has(at.agent.key)) return false;
        seen.add(at.agent.key);
      }
      return nodes.has(node.agent.parent);
    };
    for (const node of nodes.values()) {
      if (node.agent.run) {
        if (!byRun.has(node.agent.run)) byRun.set(node.agent.run, []);
        byRun.get(node.agent.run).push(node);
      } else (hangsBelow(node) ? nodes.get(node.agent.parent).children : top).push(node);
    }

    // One that has ended stands among the running ones while an agent it started runs.
    const weigh = (node) => {
      node.children.forEach(weigh);
      node.runs = RUNS.has(node.state.state) || node.children.some((child) => child.runs);
      node.startedMs = node.agent.startedMs;
    };
    const idOf = (one) => one.id || one.agent.key;
    const inOrder = (list) => list.sort((a, b) => b.runs - a.runs || b.startedMs - a.startedMs || (idOf(a) > idOf(b) ? 1 : -1));

    const rows = [];
    const put = (node, depth) => {
      rows.push({ kind: 'agent', id: node.agent.key, depth, agent: node.agent, state: node.state });
      for (const child of inOrder(node.children)) put(child, depth + 1);
    };
    const share = (of) => ({ done: of.filter(({ state }) => state.state === 'done').length, count: of.length });

    const headingOf = (run) => {
      const all = stated.filter(({ agent }) => agent.run === run), has = (...states) => all.some(({ state }) => states.includes(state.state));
      return { kind: 'run', id: run, depth: 0, name: runs[run]?.name || run, ...share(all), runs: has(...RUNS), state: has(...RUNS) ? 'running' : has('failed') ? 'failed' : has('stopped') ? 'stopped' : 'done' };
    };

    const blocks = top.map((node) => { weigh(node); return { id: node.agent.key, runs: node.runs, startedMs: node.startedMs, put: () => put(node, 0) }; });
    for (const [run, list] of byRun) {
      list.forEach(weigh);
      const all = stated.filter(({ agent }) => agent.run === run);
      const heading = headingOf(run);
      blocks.push({
        id: run, runs: heading.state === 'running', startedMs: Math.min(...all.map(({ agent }) => agent.startedMs)),
        put() {
          rows.push(heading);
          const phases = Map.groupBy(list, ({ agent }) => agent.phase);
          const began = (name) => Math.min(...all.filter(({ agent }) => agent.phase === name).map(({ agent }) => agent.startedMs));
          // In the order in which they began: that is how the workflow was written.
          for (const [name, of] of [...phases].sort(([a], [b]) => began(a) - began(b))) {
            if (name) rows.push({ kind: 'phase', id: `${run}/${name}`, depth: 1, name, ...share(all.filter(({ agent }) => agent.phase === name)), runs: heading.runs });
            for (const node of inOrder(of)) put(node, name ? 2 : 1);
          }
        },
      });
    }
    for (const block of inOrder(blocks)) block.put();
    return { ...(only ? { heading: headingOf(only), rows: rows.filter((row) => row.id !== only).map((row) => ({ ...row, depth: Math.max(0, row.depth - 1) })) } : { rows }), counts, shown: shown.length, states: new Map(stated.map(({ agent, state }) => [agent.key, state])) };
  }

  /** Beside the name of a workflow or a phase in the list. While it runs more can come, and planned is how many in all, if that is known. */
  const shareText = ({ done, count, runs, planned = 0 }) => (runs && !planned ? `${done} done` : `${done} of ${runs ? planned : count} done`);

  const api = { SILENT_MS, stateOf, stateText, lengthText, modelText, tokensText, nameOf, rowsOf, agentsOf, flowOf, countsText, phasesOf, shareText };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.AgentsModel = api;
})();
