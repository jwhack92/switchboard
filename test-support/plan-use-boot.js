'use strict';
// Main's half of "Plan usage" (plan-use.js) with a clock, windows and sessions of
// its own, for the tests of it and of what comes after a limit.

const { createPlanUse } = require('../plan-use');

const T0 = Date.parse('2026-12-22T12:00:00Z');
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise((resolve) => setImmediate(resolve)); };

function boot({ saved = null, notice = true, auto = false, turns, rise = false, limit, noteLimits, recent } = {}) {
  const h = {
    auto, aside: new Set(), T: T0, map: new Map(), sent: [], limits: [], timers: [], ends: {}, usage: null, stop: '', saved, notice, queries: [], heard: new Map(), windows: [1, 2], focused: 2,
  };
  const win = (id) => ({ id, isFocused: () => h.focused === id });
  const entryOf = ({ busy, turnOverMs, turnUnsure }) => ({ live: true, busy, ...(turnOverMs && { turnOverMs }), ...(turnUnsure && { turnUnsure }) });
  const ownerOf = (id) => h.map.get(id)?.window ?? null;
  h.ownerOf = ownerOf;
  h.setTimer = (fn, ms) => { const timer = { fn, at: h.T + ms }; h.timers.push(timer); return timer; };
  h.clearTimer = (timer) => { h.timers = h.timers.filter((one) => one !== timer); };
  h.plan = createPlanUse({
    activeSessions: h.map, log: { info() {}, warn() {}, error() {} },
    registry: {
      broadcast: (...a) => h.sent.push(['all', ...a]), allWindows: () => h.windows.map(win), windowById: (id) => (h.windows.includes(id) ? win(id) : null),
      sendTo: (id, ...a) => { if (!h.windows.includes(id)) return false; h.sent.push([id, ...a]); return true; },
      ownerId: ownerOf, windowIdOf: (event) => event.window,
    },
    load: () => h.saved, save: (value) => { h.saved = structuredClone(value); },
    findSession: (id) => ({ id, session: h.map.get(id) || null }),
    noteLimit: (session, id, limit) => { session.sig.limit = limit; h.limits.push([id, limit?.untilMs ?? null]); if (h.map.get(id) === session) h.plan.signals(id, entryOf(session.sig)); },
    noteFailed: (_session, id, text) => { (h.failed ||= []).push([id, text]); },
    readLimit: async (id) => { h.onRead?.(id); return h.ends[id] ?? null; },
    lastUsage: () => h.usage, recent: async (q) => { h.queries.push(q); return recent ? recent(q) : { sessions: [], hints: [], guessed: [] }; },
    ...(limit && { limit }), ...(noteLimits && { noteLimits }), riseNoticeOn: () => rise,
    titleOf: (id) => `title of ${id}`, noticeOn: () => h.notice, halted: () => h.stop, programId: (session) => session.program ?? null,
    isAside: (id) => h.aside.has(id), autoOn: () => h.auto, lastDone: async (id) => `work of ${id}`,
    now: () => h.T, inTurn: ({ sig }) => sig.busy && !sig.turnOverMs,
    ...(turns && { turns }), setTimer: h.setTimer, clearTimer: h.clearTimer,
  });
  h.plan.registerIpc({ handle: (name, fn) => h.heard.set(name, fn), on: (name, fn) => h.heard.set(name, fn) });
  h.add = (id, window = 1) => { h.map.set(id, { window, projectPath: '/p', sig: { busy: false } }); h.plan.signals(id, { live: true, busy: false }); };
  h.busy = (id, busy) => { const { sig } = h.map.get(id); Object.assign(sig, { busy, turnOverMs: 0, turnUnsure: false }); if (busy) sig.limit = null; h.plan.signals(id, entryOf(sig)); };
  /** Its program says "busy" all along, for a workflow runs. how: 'runs', 'over', or 'unsure' after an Enter. */
  h.turn = (id, how) => {
    const { sig } = h.map.get(id);
    Object.assign(sig, { busy: true, turnOverMs: how === 'over' ? h.T : 0, turnUnsure: how === 'unsure' });
    if (how === 'runs') sig.limit = null;
    h.plan.signals(id, entryOf(sig));
  };
  /** To that moment, with everything that is due on the way. */
  h.goTo = async (at) => {
    for (;;) {
      await settle();
      const next = h.timers.filter((one) => one.at <= at).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      h.timers = h.timers.filter((one) => one !== next);
      h.T = Math.max(h.T, next.at);
      next.fn();
    }
    h.T = at;
  };
  h.read = (five, week = null) => {
    const bucket = (key, part) => ({ key, percent: part[0], resetsAtMs: part[1] });
    h.usage = { kind: 'ok', fetchedAtMs: h.T, buckets: [bucket('five_hour', five), ...(week ? [bucket('seven_day', week)] : [])] };
    h.plan.noteUsage(h.usage);
  };
  /** A turn that ends at a limit. */
  h.stopAt = async (id, untilMs, which = 'five') => {
    h.busy(id, true);
    h.T += 1000;
    h.ends[id] = { limit: { which, atMs: h.T, untilMs }, atMs: h.T };
    h.busy(id, false);
    await h.goTo(h.T + 500);
  };
  h.typed = () => h.sent.filter(([, channel]) => channel === 'plan-go-on').map(([to, , request, id, text]) => ({ to, request, id, text }));
  h.answer = (request, answer, window = 1) => { h.heard.get('plan-went-on')({ window }, request, answer); return settle(); };
  h.notSent = () => h.sent.filter(([, channel]) => channel === 'plan-use-not-sent').map((one) => one.slice(2));
  /** The same terminal under another id, as after /clear. */
  h.rekey = (from, to) => { const one = h.map.get(from); h.map.delete(from); h.map.set(to, one); h.plan.signals(from, null); h.plan.signals(to, { live: true, busy: false }); };
  h.row = (id) => h.plan.state().stopped.find((one) => one.sessionId === id);
  return h;
}

module.exports = { boot, T0 };
