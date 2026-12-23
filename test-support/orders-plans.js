'use strict';
// test-support/orders-plans.js: plans for test-support/orders-world.js, their run, and the shortest plan that
// still shows a fault. A plan is { seed, windows, steps }; a step is one thing that a user or a program does, or
//   { let: ['m1', 2] }   so many messages of one way arrive
//   { ms: 300 }          the clock goes on
//   { first: 7 }         so many messages arrive, of all ways in turn
//
//   planOf(seed, kinds)        kinds: name -> { often, make(random) }, of one model
//   run(plan, does, fault)     null, or what `fault(world)` found once all has come to rest. does: name -> (world, how)
//   smallest(plan, find)       the plan without the steps that its fault does not need
//   check(model, { count, orders })   the tests of one model: `count` plans in a random order, always the same ones, and
//                              `orders`, what each was about -> its steps, or { windows, steps }, and `everywhere`:
//                              the same steps with something more at every place. More of the random ones:
//                              ORDERS_ROUNDS=20000 node --test test/orders-move.test.js. It answers name -> test

const { createRandom } = require('../scripts/random-user/steps');
const { createWorld } = require('./orders-world');
const { piecesIn } = require('./orders-claude');

const REST_MS = 45000; // longer than the idle check of who runs (POLL_IDLE_MS in app.js)

function planOf(seed, kinds, { count = 14, windows = 2 } = {}) {
  const random = createRandom(seed);
  const pick = (n) => Math.floor(random() * n);
  // Most plans have only some of the kinds, or none is ever done twice in a row.
  const names = Object.keys(kinds).filter((name) => kinds[name].always || pick(3));
  const bag = names.flatMap((name) => Array(kinds[name].often).fill(name));
  const ways = [...Array.from({ length: windows }, (_, i) => [`p${i + 1}`, `m${i + 1}`]).flat(), 'm3', 'p3', 'i1', 'o1', 'o1', 'f1', 'i2', 'o2', 'f2'];
  const wire = () => (!pick(8) ? { first: 1 + pick(40) } : pick(4) ? { let: [ways[pick(ways.length)], 1 + pick(pick(3) ? 3 : 12)] } : { ms: [1, 20, 60, 300, 1000, 3000, 9000][pick(7)] });
  const steps = [];
  for (let i = 4 + pick(count); i > 0; i--) {
    const name = bag[pick(bag.length)];
    steps.push({ [name]: kinds[name].make(pick, windows) });
    for (let n = pick(5); n > 0; n--) steps.push(wire());
    if (!pick(4)) steps.push({ rest: 1000 });
  }
  return { seed, windows, steps };
}

/** end(world): what still has to happen before all has come to rest. */
async function run(plan, does, fault, { tell, end = (world) => world.rest(REST_MS), begin = () => {}, ...more } = {}) {
  const world = createWorld({ windows: plan.windows, tell, ...more });
  try {
    begin(world);
    await world.rest(1000);
    for (const [i, id] of world.sessions.entries()) await world.run(1 + (i % plan.windows), (page) => page.openSession(page.sessionMap.get(id)));
    await world.rest(4000);
    for (const step of plan.steps) {
      const [[name, how]] = Object.entries(step);
      tell?.('---', step);
      if (name === 'let') await world.let(...how);
      else if (name === 'ms') await world.pass(how);
      else if (name === 'rest') await world.rest(how);
      else if (name === 'first') { if (!await world.first(how)) tell?.('---', 'no more'); }
      else await does[name](world, how);
    }
    tell?.('---', 'the end');
    await end(world);
    if (world.errors.length) return { kind: 'error', said: String(world.errors[0]?.stack || world.errors[0]).split('\n').slice(0, 5).join('\n') };
    return fault(world);
  } finally { world.end(); }
}

/** Fewer steps, then fewer messages in a step, as long as a fault of the same kind is there. */
async function smallest(plan, find) {
  const first = await find(plan);
  if (!first) return plan;
  let best = plan;
  const holds = async (next) => { try { return (await find(next))?.kind === first.kind; } catch { return false; } };
  const attempt = async (steps) => { if (!await holds({ ...best, steps })) return false; best = { ...best, steps }; return true; };
  for (let isChanged = true; isChanged;) {
    isChanged = false;
    for (let size = Math.ceil(best.steps.length / 2); size >= 1; size = size === 1 ? 0 : Math.ceil(size / 2)) {
      for (let at = 0; at < best.steps.length;) if (await attempt([...best.steps.slice(0, at), ...best.steps.slice(at + size)])) isChanged = true; else at += size;
    }
    for (let i = 0; i < best.steps.length; i++) {
      const { let: some } = best.steps[i];
      while (some && best.steps[i].let[1] > 1 && await attempt(best.steps.with(i, { let: [some[0], best.steps[i].let[1] - 1] }))) isChanged = true;
    }
  }
  return best;
}

/** Without node:test, which nothing in this folder loads. Each test throws what is wrong. */
function check({ planOf: planFor, faultOf }, { count, orders, everywhere = {} }) {
  const rounds = Number(process.env.ORDERS_ROUNDS) || count;
  const holds = async (plan) => {
    const fault = await faultOf(plan);
    if (fault) throw new Error(`${JSON.stringify(fault)}\nwith ${JSON.stringify(plan)}`);
  };
  return {
    async 'in every order'() {
      for (let seed = 1; seed <= rounds; seed++) {
        const plan = planFor(seed, { windows: 2 + (seed % 2) });
        if (await faultOf(plan)) await holds({ seed, ...await smallest(plan, faultOf) });
      }
    },
    /** what -> { steps, then: [more steps] }: each of `then` after 0, 1, 2, ... messages, until there are no more. */
    ...Object.fromEntries(Object.entries(everywhere).map(([about, { steps, then }]) => [about, async () => {
      for (const more of then) {
        let isOver = false;
        for (let first = 0; !isOver; first++) {
          const plan = { windows: 2, steps: [...steps, { first }, ...more] };
          const fault = await faultOf(plan, { tell: (_way, what) => { isOver ||= what === 'no more'; } });
          if (fault) throw new Error(`${JSON.stringify(fault)}\nwith ${JSON.stringify(plan)}`);
        }
      }
    }])),
    ...Object.fromEntries(Object.entries(orders).map(([about, how]) => [about, () => holds(Array.isArray(how) ? { windows: 2, steps: how } : how)])),
  };
}

// --- What has to hold for the sessions, whatever was done ---

const ENDED = /── .*\bended?\b|── session exited/;
const short = (id) => String(id).replace(/^[0-]+4000-8000-0*/, '#');

/** null, or { kind, … }: the windows and main say the same, and each session that runs is in one window, whole, or can be reached. */
function sessionFault(world) {
  const { activeSessions, registry, meta } = world.main;
  const pages = world.windows.filter(({ win }) => !win.isGone).map((seat) => ({ no: seat.id, page: seat.page, ...{ scope: seat.page.scope } }));
  const live = [...activeSessions].filter(([, session]) => !session.exited).map(([id]) => id);
  for (const program of world.programs) {
    const id = live.find((one) => activeSessions.get(one).pty === program.pty);
    if (program.isOver === !!id) return { kind: program.isOver ? 'main has one that ended' : 'main lost one that runs', program: program.no };
  }
  const running = world.programs.filter((program) => !program.isOver);
  const twice = running.find((one, i) => running.some((other, j) => j > i && other.ids.at(-1) === one.ids.at(-1)));
  // The app hears of a /resume when it has happened: until then the same conversation can be opened with a click.
  if (twice && !world.programs.some((one) => one.hasResumed)) return { kind: 'two programs in one conversation', id: short(twice.ids.at(-1)) };
  for (const id of live) {
    const owner = registry.ownerId(id);
    const { pty } = activeSessions.get(id);
    if (meta(id).archived) return { kind: 'runs in the archive', id: short(id) };
    if (owner !== null && !pages.some(({ no }) => no === owner)) return { kind: 'its window is gone', id: short(id) };
    for (const { no, scope } of pages) {
      const entry = scope.openSessions.get(id);
      const isOpen = !!entry && !entry.closed;
      if (no === owner && !isOpen) return { kind: 'its window does not show it', id: short(id), window: no };
      if (no !== owner && isOpen) return { kind: 'shown by a window that does not have it', id: short(id), window: no, owner };
      if (owner === null && !scope.sessionMap.has(id)) return { kind: 'in no window, and without a row', id: short(id), window: no };
      if (scope.ownerOf(id) !== owner) return { kind: 'another owner', id: short(id), window: no, says: scope.ownerOf(id), owner };
      if (no !== owner) continue;
      const program = world.programs.find((one) => one.pty === pty);
      const text = piecesIn(entry.terminal.text);
      if (text.join() !== Array.from({ length: program.printed }, (_, i) => i + 1).join()) return { kind: 'its text', id: short(id), window: no, is: text.join(), of: program.printed };
    }
  }
  for (const { no, scope } of pages) {
    if (world.untold.some(({ windowId }) => windowId === no)) return { kind: 'an end that its window does not tell of', window: no };
    for (const [id, entry] of scope.openSessions) {
      // What stands above the line that says so is all that one program printed.
      if (!entry.closed || entry.openFailure || !ENDED.test(entry.terminal.text)) continue;
      const text = piecesIn(entry.terminal.text);
      if (!world.programs.some((one) => one.isOver && one.ids.includes(id) && one.printed === text.length && text.every((n, i) => n === i + 1))) return { kind: 'the text of one that ended', id: short(id), window: no, is: text.join() };
    }
    const says = [...scope.activePtyIds].map(short).sort().join();
    if (says !== live.map(short).sort().join()) return { kind: 'who runs', window: no, says, is: live.map(short).join() };
    for (const [id, entry] of scope.openSessions) if (!entry.closed && !live.includes(id)) return { kind: 'shown as open, and does not run', id: short(id), window: no };
    for (const [id, owner] of scope.sessionOwners) if (owner !== null && !live.includes(id)) return { kind: 'open in a window, and does not run', id: short(id), window: no };
    for (const { sessions } of scope.cachedAllProjects) {
      for (const row of sessions) {
        const { name, archived } = meta(row.sessionId);
        if ((row.name || null) !== name) return { kind: 'another name', id: short(row.sessionId), window: no, says: row.name, is: name };
        if (!!row.archived !== !!archived) return { kind: 'archived or not', id: short(row.sessionId), window: no, says: row.archived, is: archived };
      }
    }
    for (const [id, entry] of scope.openSessions) {
      if ((entry.session.name || null) !== (world.main.outside.getMeta(id)?.name || null)) return { kind: 'another name at the terminal', id: short(id), window: no, says: entry.session.name, is: world.main.outside.getMeta(id)?.name };
    }
  }
  return null;
}

// --- What users and programs do in every model ---

/** The id by which a window knows the session of a program: the newest one that it has. */
function idIn(world, seat, no) {
  const program = world.programs.findLast((one) => one.no === no || one.after === no) || world.programs[no - 1];
  const { scope } = seat.page;
  return program.ids.findLast((id) => scope?.sessionMap.has(id)) || program.ids.at(-1);
}

const at = (world, window, does) => world.run(window, (scope, page, seat) => does(scope, page, (no) => idIn(world, seat, no)));
const STEPS = {
  move: (world, [from, no, to]) => at(world, from, (page, _page, id) => page.activePtyIds.has(id(no)) && page.moveSessionTo(id(no), to || null)),
  open: (world, [window, no]) => at(world, window, (page, _page, id) => { const row = page.sessionMap.get(id(no)); return row && page.openSession(row); }),
  stop: (world, [window, no]) => at(world, window, (page, _page, id) => page.stopSessionPlain(id(no))),
  rename: (world, [window, no, name]) => at(world, window, (page, _page, id) => { const row = page.sessionMap.get(id(no)); return row && page.saveSessionName(row, name); }),
  archive: (world, [window, no]) => at(world, window, (page, _page, id) => { const row = page.sessionMap.get(id(no)); return row && page.toggleArchiveSession(row); }),
  undo: (world, window) => at(world, window, async (_page, page) => {
    const note = page.notes.findLast(({ action }) => action && (!action.still || action.still()));
    if (!note) return;
    page.notes = page.notes.filter((one) => one !== note);
    await note.action.run();
  }),
  reload: (world, window) => world.reload(window),
  crash: (world, window) => world.reload(window, { isCrash: true }),
  close: (world, window) => world.close(window),
  prints: async (world, no) => world.programs[no - 1].print(),
  ends: async (world, [no, code]) => world.programs[no - 1].end(code),
  clear: async (world, no) => world.programs[no - 1].clear(),
  fork: async (world, no) => world.programs[no - 1].fork(),
  /** To a conversation that nobody has open. */
  resume: async (world, no) => { const free = [...world.transcripts].find((id) => !world.main.activeSessions.has(id) && !world.programs.some((one) => !one.isOver && one.ids.at(-1) === id)); if (free) world.programs[no - 1].resume(free); },
};

module.exports = { planOf, run, check, smallest, sessionFault, idIn, at, STEPS, short };
