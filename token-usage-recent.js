'use strict';
// token-usage-recent.js: which sessions used the tokens between two moments, and what
// stands out among them. One more query of token-usage-queries.js, on the thread
// that runs those: it reads the stored responses, no transcript.
//
// A response weighs what it costs: its tokens as price equivalents of its model
// (token-prices.js) times the price of that model. A cache read is cheap that way,
// and Haiku counts less than Opus. What agents used is their session's.
//
// What stands out is told only when the numbers leave no doubt; the limits for
// that are the constants below.

const MAX_SPAN_MS = 8 * 24 * 60 * 60 * 1000;
const MAX_SESSIONS = 50;

const SHARE_MIN = 0.1;               // of all that was used: less is not worth a sentence
// A context that is read again with every answer.
const LARGE_CONTEXT = 250000;
const LARGE_ANSWERS = 10;
const READING_SHARE = 0.4;           // of what the session itself used
// A cache that ran out.
const CACHED_MIN = 50000;
const REWRITES_MIN = 3;
const REWRITE_SHARE = 0.2;
const CACHE_SHORT_MS = 5 * 60 * 1000;
const CACHE_LONG_MS = 60 * 60 * 1000;
const CACHE_SLACK_MS = 30 * 1000;    // the time of a line is that of its end
// Agents with a small task on a dear model.
const SMALL_ANSWERS = 5;
const SMALL_OUTPUT = 2000;
const SMALL_AGENTS = 10;
const SMALL_SHARE = 0.05;
const EDGE_MS = 10 * 60 * 1000;      // so near an end of the span, an agent can have done more outside it
const DEAR_TIMES = 4;                // the cheapest model of the table

const SQL = `
  SELECT session_id, kind, slug, model, wf_id, agent_id, ts_ms, input, output, cache_write, cache_write_5m, cache_write_1h, cache_read, finalized
  FROM responses
  WHERE ts_ms >= ? AND ts_ms <= ?
  ORDER BY ts_ms, message_id`;

const FAMILY = /fable|mythos|opus|sonnet|haiku/;

/** The price of a model per token of its input. One the table does not have counts like the first of its family there. */
function createPrices(prices) {
  const table = prices.loadPriceTable();
  const models = Object.entries(table?.models || {}).filter(([, row]) => row.baseUsd > 0);
  const like = (id) => {
    const family = FAMILY.exec(id)?.[0] || 'sonnet';
    return models.find(([name]) => name.includes(family)) || models[0];
  };
  const known = new Map();
  return {
    cheapest: models.length ? Math.min(...models.map(([, row]) => row.baseUsd)) : 0,
    of(model) {
      let one = known.get(model);
      if (!one) {
        const id = prices.normalizeModel(model);
        const w = prices.weightsFor(model, table);
        const other = w.priced ? null : like(id);
        one = other
          ? { id, w: prices.weightsFor(other[0], table), usd: other[1].baseUsd, like: other[0] }
          : { id, w, usd: w.baseUsd || 1, like: null };
        known.set(model, one);
      }
      return one;
    },
    guessed: () => [...known.values()].filter((one) => one.like).map(({ id, like: as }) => ({ model: id, like: as })),
  };
}

/** One session while its responses are gone through, the oldest first. */
function noteMain(session, row, price, cost) {
  const context = row.input + row.cache_write + row.cache_read;
  const before = session.last;
  if (context >= LARGE_CONTEXT) {
    session.largeAnswers++;
    session.largeReading += row.cache_read * price.w.read * price.usd;
  }
  // Written again: nearly all of the same context, by the same model, after the cache had ended.
  if (before && before.model === price.id && before.context >= CACHED_MIN && context >= before.context * 0.9
    && row.cache_write >= before.context * 0.8 && row.ts_ms - before.atMs > before.cachedMs + CACHE_SLACK_MS) {
    session.rewrites.push({ tokens: row.cache_write, cachedMs: before.cachedMs });
    session.rewriteCost += (row.cache_write_5m * price.w.write5m + row.cache_write_1h * price.w.write1h) * price.usd;
  }
  const cachedMs = row.cache_write > 0 ? (row.cache_write_1h > 0 ? CACHE_LONG_MS : CACHE_SHORT_MS) : before?.cachedMs ?? CACHE_LONG_MS;
  session.last = { model: price.id, atMs: row.ts_ms, context, cachedMs };
  session.main += cost;
}

function hintsOf({ sessions, agents, total, prices, labelOf }) {
  const hints = [];
  for (const session of sessions) {
    const share = session.cost / total;
    if (share < SHARE_MIN) continue;
    if (session.last?.context >= LARGE_CONTEXT && session.largeAnswers >= LARGE_ANSWERS && session.largeReading >= READING_SHARE * session.cost) {
      hints.push({ kind: 'context', sessionId: session.id, tokens: session.last.context, answers: session.largeAnswers, share: session.largeReading / total });
    }
    if (session.rewrites.length >= REWRITES_MIN && session.rewriteCost >= REWRITE_SHARE * session.cost) {
      hints.push({
        kind: 'cache', sessionId: session.id, times: session.rewrites.length, share: session.rewriteCost / total,
        tokens: Math.round(session.rewrites.reduce((sum, one) => sum + one.tokens, 0) / session.rewrites.length),
        cachedMs: Math.max(...session.rewrites.map((one) => one.cachedMs)),
      });
    }
  }
  // No spread into Math.max: a week can have more agents than a call takes arguments.
  let dearest = 0;
  for (const { usd } of [...agents.values(), ...sessions]) dearest = Math.max(dearest, usd);
  if (prices.cheapest > 0 && dearest >= DEAR_TIMES * prices.cheapest) {
    const dear = [...agents.values()].filter((agent) => agent.sure && agent.usd === dearest);
    const small = dear.filter((agent) => agent.done && agent.answers <= SMALL_ANSWERS && agent.output <= SMALL_OUTPUT);
    const cost = small.reduce((sum, agent) => sum + agent.cost, 0);
    if (small.length >= SMALL_AGENTS && small.length * 2 >= dear.length && cost >= SMALL_SHARE * total) {
      hints.push({ kind: 'agents', agents: small.length, model: labelOf(small[0].model), share: cost / total });
    }
  }
  return hints.sort((a, b) => b.share - a.share);
}

/** rows: the responses from fromMs to toMs, the oldest first. prices: token-prices.js. family: only models with this in their id. */
function recentUse(rows, prices, labelOf, { fromMs, toMs, family = '' }) {
  const priced = createPrices(prices);
  const sessions = new Map();
  const agents = new Map();
  const models = new Map(); // id -> cost
  let total = 0;
  for (const row of rows) {
    if (family && !prices.normalizeModel(row.model).includes(family)) continue;
    const price = priced.of(row.model);
    const cost = prices.weightedTokens(row, price.w) * price.usd;
    let session = sessions.get(row.session_id);
    if (!session) {
      sessions.set(row.session_id, session = {
        id: row.session_id, slug: row.slug, cost: 0, main: 0, usd: 0, models: new Map(), agents: new Set(), workflows: new Set(), last: null,
        largeAnswers: 0, largeReading: 0, rewrites: [], rewriteCost: 0,
      });
    }
    session.cost += cost;
    total += cost;
    models.set(price.id, (models.get(price.id) || 0) + cost);
    session.models.set(price.id, (session.models.get(price.id) || 0) + cost);
    if (row.kind === 'main') {
      session.slug = row.slug;
      if (!price.like) session.usd = Math.max(session.usd, price.usd);
      noteMain(session, row, price, cost);
      continue;
    }
    const key = `${row.session_id}/${row.wf_id || ''}/${row.agent_id || ''}`;
    session.agents.add(key);
    if (row.kind === 'workflow') session.workflows.add(row.wf_id);
    let agent = agents.get(key);
    if (!agent) agents.set(key, agent = { model: price.id, usd: price.usd, sure: true, done: true, answers: 0, output: 0, cost: 0 });
    // Of two models, or of one without a price: nothing is said of it.
    if (agent.model !== price.id || price.like) agent.sure = false;
    agent.answers++;
    agent.output += row.output;
    agent.cost += cost;
    agent.done = row.finalized === 1;
    if (row.ts_ms < fromMs + EDGE_MS || row.ts_ms > toMs - EDGE_MS) agent.sure = false;
  }
  const list = [...sessions.values()].sort((a, b) => b.cost - a.cost || (a.id < b.id ? -1 : 1));
  const byCost = (costs) => [...costs].filter(([, cost]) => cost > 0).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  const shares = (costs) => byCost(costs).slice(0, MAX_SESSIONS).map(([id, cost]) => ({ id, share: cost / total }));
  const count = (test) => list.filter((session) => session.cost > 0 && test(session)).length; // of all, not only the listed ones
  // A session counts to one project, as in the list of sessions.
  const projects = new Map();
  for (const { slug, cost } of list) projects.set(slug, (projects.get(slug) || 0) + cost);
  return {
    projects: shares(projects).map(({ id, share }) => ({ slug: id, share, sessions: count((one) => one.slug === id) })),
    models: shares(models).map(({ id, share }) => ({ model: id, name: labelOf(id), share, sessions: count((one) => one.models.get(id) > 0) })),
    sessions: list.slice(0, MAX_SESSIONS).map((session) => ({
      sessionId: session.id, slug: session.slug, share: total ? session.cost / total : 0,
      agents: session.agents.size, workflows: session.workflows.size, agentShare: session.cost ? 1 - session.main / session.cost : 0,
      models: byCost(session.models).map(([id]) => id),
    })),
    more: Math.max(0, list.length - MAX_SESSIONS),
    guessed: priced.guessed(),
    hints: total ? hintsOf({ sessions: list, agents, total, prices: priced, labelOf }) : [],
  };
}

module.exports = { SQL, MAX_SPAN_MS, recentUse, createPrices };
