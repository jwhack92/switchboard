'use strict';

// Many times: one thing is done, all is killed at a moment of it, the app is started again and asked what it has.

const fs = require('fs');
const path = require('path');
const { createRandom } = require('../random-user/steps');
const { makeRun, start, look, kill, cleanUp, waitFor, sleep } = require('./session');
const { DEEDS, tidyRepository, same } = require('./deeds');
const { leftovers, gitLocks, processesOf } = require('./left');

const DEED_MS = 20000;   // one that takes longer hangs
const TIDY_MS = 26000;   // so long the app may take after its start to clear up
const EXPECTED_FAULTS = /^last-run/; // that the last run did not end as it should, which is so

const within = (what, promise, ms = DEED_MS) => {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${what} takes longer than ${ms / 1000} s`)), ms); })]).finally(() => clearTimeout(timer));
};

/** The parts in which two looks differ, in few words. */
function difference(state, wanted) {
  const words = (value) => { const text = JSON.stringify(value) ?? 'nothing'; return text.length > 160 ? `${text.slice(0, 160)}… (${text.length})` : text; };
  const walk = (a, b, at) => {
    if (same(a, b)) return [];
    if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a)) return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((key) => walk(a[key], b[key], `${at}.${key}`));
    return [`${at.slice(1)} is ${words(a)}, not ${words(b)}`];
  };
  return walk(state, wanted, '');
}

/** What came first to be there, and the durations: each deed once, and nothing is killed. */
async function rehearse(ctx, names) {
  const took = {};
  for (const name of names) {
    const { deed, before } = await prepare(ctx, name);
    const from = performance.now();
    const answer = await within(name, deed.act());
    took[name] = performance.now() - from;
    if (answer?.error) throw new Error(`${name} did not work without any kill: ${answer.error}`);
    const wrong = difference(await look(ctx.run), wantedAfter(deed, before, await look(ctx.run)));
    if (wrong.length) throw new Error(`${name} is not as this script thinks, without any kill: ${wrong.join('\n')}`);
  }
  return took;
}

async function prepare(ctx, name) {
  const { run } = ctx;
  const deed = await within(`getting ready for ${name}`, DEEDS[name]({ ...ctx, no: ++ctx.count.no, ask: run.ask, state: await look(run) }));
  return { deed, before: await look(run) };
}

/** status null: what git says of the files is not foretold, only the files are. */
function wantedAfter(deed, before, now) {
  const after = structuredClone(before);
  deed.after(after);
  if (after.git.status === null) after.git.status = now.git.status;
  return after;
}

async function setUp(run, out) {
  await start(run, out);
  const made = await run.ask('createProject', { name: 'Harbor', folders: [{ path: run.harbor, mode: 'in-place' }] });
  if (made.error) throw new Error(made.error);
  // With it each session has a lock file for Claude Code.
  await run.ask('mergeSetting', 'global', { mcpEmulation: true }, []);
  await run.ask('syncProjectOrder', [run.harbor, run.quay, run.pier]);
  await run.ask('setSetting', 'startSets', { v: 1, sets: [{ id: 'set-1', name: 'Morning', windows: [{}], entries: [] }] });
  return made.project.id;
}

const inRoot = (run, text) => text.replaceAll(run.root, '');

/**
 * options: { seed, rounds, out, only, tell(line), keep }. Answers { failures: [{ rule, text, round, deed }], kills, cut }.
 * cut: how many deeds were cut off before their answer.
 */
async function runRounds({ seed, rounds, out, only = [], tell = () => {} }) {
  const random = createRandom(seed);
  const names = only.length ? only : Object.keys(DEEDS);
  const failures = [];
  const count = { kills: 0, cut: 0, no: seed * 1000, locks: 0 };
  const run = makeRun();
  const below = (n) => Math.floor(random() * n);
  const ctx = { run, below, one: (list) => list[below(list.length)], count };
  try {
    ctx.project = await setUp(run, out);
    const took = await rehearse(ctx, names);
    tell(`took: ${names.map((name) => `${name} ${Math.round(took[name])} ms`).join(', ')}`);
    let order = [];
    for (let round = 1; round <= rounds; round++) {
      if (!order.length) order = names.map((name) => [random(), name]).sort(([a], [b]) => a - b).map(([, name]) => name);
      const name = order.shift();
      const alone = below(3) === 0;
      const part = random(), aimed = below(2) === 0;
      const fail = (rule, text) => { failures.push({ rule, text: inRoot(run, text), round, deed: name }); tell(`FAIL ${rule}: ${inRoot(run, text)}`); };
      const { deed, before } = await prepare(ctx, name);

      let answer = null;
      const done = deed.act().then((said) => { answer = said || {}; }, () => {}); // the page goes with the app
      const from = performance.now();
      if (aimed && deed.begun) {
        while (!answer && !deed.begun()) await new Promise(setImmediate);
        for (const until = performance.now() + part * part * 40; !answer && performance.now() < until;) await new Promise(setImmediate);
      } else await sleep(part * 1.15 * Math.max(4, took[name]));
      const wait = performance.now() - from;
      const said = answer;
      await kill(run, { alone });
      await done;
      count.kills++;
      if (!said) count.cut++;
      if (said?.error) fail('refused', said.error);

      if (alone) {
        const quiet = await waitFor('its programs to end', () => !processesOf(run).length, 15000).catch(() => false);
        if (!quiet) fail('a program is left', processesOf(run).map((one) => `${one.pid} ${one.command}`).join('\n'));
      }
      const locks = gitLocks(run);
      count.locks += locks.length;
      await start(run, out).catch(async (err) => { fail('does not start', err.message); throw err; });
      const left = await waitFor('nothing to be left', () => !leftovers(run).length, TIDY_MS).then(() => [], () => leftovers(run));
      const state = await look(run);
      const after = wantedAfter(deed, before, state);
      const isAfter = same(state, after), isBefore = same(state, before);
      const isBetween = !said && !!deed.between?.(state, before, after);
      if (said && !said.error && !isAfter) fail('not there', difference(state, after).join('\n'));
      if (!said && !isAfter && !isBefore && !isBetween) {
        const [a, b] = [difference(state, after), difference(state, before)];
        fail('half', (a.length < b.length ? a : b).join('\n'));
      }
      for (const error of run.app.takeErrors()) fail('an error', error);
      for (const fault of await run.ask('getMainFaults')) if (!EXPECTED_FAULTS.test(fault.kind)) fail('a fault', `${fault.kind} ${fault.firstLine}`);
      const wrong = deed.verify?.(await run.ask('nextMessages', 'list', deed.id));
      if (wrong) fail('sent and not said', wrong);
      if (left.length) { fail('left behind', left.join('\n')); for (const file of left) if (!file.endsWith(')')) fs.rmSync(file, { recursive: true, force: true }); }
      tell(`${String(round).padStart(4)}  ${name}, ${alone ? 'main alone' : 'all'} killed${aimed && deed.begun ? ' as it wrote,' : ''} after ${wait.toFixed(1)} ms: ${said ? 'it was done' : isBefore ? 'as before' : isAfter ? 'as after' : isBetween ? 'a part, each whole' : 'half'}${locks.length ? `, ${locks.length} lock of git` : ''}`);
      if (locks.length || state.git.merging || state.git.status.length) tidyRepository(run);
    }
  } catch (err) {
    failures.push({ rule: 'the run broke', text: inRoot(run, err.stack), round: count.kills, deed: '' });
  } finally {
    await cleanUp(run);
  }
  return { failures, ...count };
}

module.exports = { runRounds, difference, wantedAfter, setUp, prepare, within, inRoot };
