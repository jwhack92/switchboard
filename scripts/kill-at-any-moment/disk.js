'use strict';

// The same deeds on a disk that is full, and in a folder that has become read-only: each
// is done or says why not, and what was there before is whole. Nothing is killed but at the
// end. The disk is a small one in memory, which only root on Linux may make.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { createRandom } = require('../random-user/steps');
const { makeRun, start, look, kill, cleanUp, waitFor, sleep } = require('./session');
const { DEEDS, tidyRepository, same } = require('./deeds');
const { leftovers } = require('./left');
const { setUp, prepare, wantedAfter, difference, within, inRoot } = require('./rounds');

const SIZE_MB = 160;
const IN_THE_FOLDER = ['an edit in the viewer', 'replace in files', 'stage', 'commit', 'discard', 'merge into', 'worktree'];

const canMount = () => process.platform === 'linux' && process.getuid() === 0;
const mount = (...args) => execFileSync('mount', args, { stdio: 'pipe' });
const unmount = (dir) => { try { execFileSync('umount', ['-l', dir], { stdio: 'pipe' }); } catch {} };

/** Takes all the room there is. Answers what gives it back. */
function fillUp(dir) {
  const file = path.join(dir, 'filler');
  const fd = fs.openSync(file, 'w');
  for (const size of [1024 * 1024, 4096, 1]) {
    const bytes = Buffer.alloc(size);
    try { while (fs.writeSync(fd, bytes) === size); } catch (err) { if (err.code !== 'ENOSPC') throw err; }
  }
  fs.closeSync(fd);
  return () => fs.rmSync(file, { force: true });
}

function readOnly(dir) {
  mount('--bind', dir, dir);
  mount('-o', 'remount,ro,bind', dir);
  return () => unmount(dir);
}

/** Answers { failures } as runRounds does. */
async function runDisk({ seed, out, only = [], tell = () => {} }) {
  if (!canMount()) return { failures: [], skipped: 'a small disk can only be made by root on Linux' };
  const random = createRandom(seed);
  const below = (n) => Math.floor(random() * n);
  const failures = [];
  const disk = fs.mkdtempSync(path.join(os.tmpdir(), 'switchboard-small-disk-'));
  mount('-t', 'tmpfs', '-o', `size=${SIZE_MB}m`, 'tmpfs', disk);
  const { TMPDIR } = process.env;
  let run = null;
  let name = '';
  const fail = (rule, text) => { failures.push({ rule, text: inRoot(run, text), round: 0, deed: name }); tell(`FAIL ${name}: ${rule}: ${inRoot(run, text)}`); };
  try {
    process.env.TMPDIR = disk;
    try { run = makeRun(); } finally { if (TMPDIR === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = TMPDIR; }
    run.unmount = () => { unmount(run.harbor); unmount(run.data); unmount(disk); fs.rmdirSync(disk); };
    const ctx = { run, below, one: (list) => list[below(list.length)], count: { no: seed * 1000 } };
    ctx.project = await setUp(run, out);
    const faults = async () => { const all = await run.ask('getMainFaults'); for (const { id } of all) await run.ask('clearMainFault', id); return all.map((one) => `${one.kind} ${one.firstLine}`); };

    /** One deed while `stop` is in the way. */
    async function attempt(what, deedName, stop) {
      name = `${deedName}, ${what}`;
      const { deed, before } = await prepare(ctx, deedName);
      await faults();
      const over = stop();
      let answer;
      try { answer = await within(deedName, deed.act()).then((said) => said || {}, (err) => ({ error: err.message })); } finally { over(); }
      const said = [answer.error, ...await faults()].filter(Boolean);
      let state = await look(run);
      // A list can find out by itself what its answer could not write down.
      const isDone = () => same(state, wantedAfter(deed, before, state));
      for (let i = 0; i < 20 && !isDone() && !said.length; i++) { await sleep(250); state = await look(run); }
      const after = wantedAfter(deed, before, state);
      const done = isDone();
      if (!done && !said.length) fail('not done, and nothing said', difference(state, after).join('\n'));
      if (!done && !same(state, before) && !deed.between?.(state, before, after)) fail('half', `${difference(state, before).join('\n')}\nit said: ${said.join(' | ')}`);
      const left = await waitFor('nothing to be left', () => !leftovers(run).length, 1500).then(() => [], () => leftovers(run));
      if (left.length) { fail('left behind', left.join('\n')); for (const file of left) fs.rmSync(file, { recursive: true, force: true }); }
      tell(`${name}: ${done ? 'done' : 'not done'}${said.length ? `, and it says: ${inRoot(run, said.join(' | ')).slice(0, 220)}` : ''}`);
      tidyRepository(run);
    }

    const chosen = (names) => names.filter((one) => !only.length || only.includes(one));
    for (const one of chosen(Object.keys(DEEDS))) await attempt('the disk full', one, () => fillUp(disk));
    for (const one of chosen(IN_THE_FOLDER)) await attempt('the folder read-only', one, () => readOnly(run.harbor));
    for (const one of chosen(Object.keys(DEEDS))) await attempt('the data folder read-only', one, () => readOnly(run.data));
    run.app.takeErrors();

    // Ended, and started again on a full disk: it starts as ever, or waits, says why, and goes on by itself.
    name = 'a start on a full disk';
    const before = await look(run);
    await kill(run);
    const free = fillUp(disk); // after it: an app that ends gives some room back
    const log = path.join(out, 'app.log');
    const from = fs.statSync(log).size;
    const said = () => fs.readFileSync(log, 'utf8').slice(from);
    const how = await Promise.race([
      start(run, out).then(() => 'it starts', () => new Promise(() => {})),
      waitFor('it to start or to say why not', () => /waiting for the database: full/.test(said()), 20000).then(() => 'it waits and says why', (err) => err.message),
    ]);
    if (how === 'it starts') { const wrong = difference(await look(run), before); if (wrong.length) fail('not there', wrong.join('\n')); }
    free();
    if (how === 'it waits and says why') await waitFor('it to go on by itself', () => /starting anew/.test(said()), 15000).catch((err) => fail('does not go on', err.message));
    else if (how !== 'it starts') fail('does not start', `${how}\n${said().slice(-500)}`);
    await kill(run);
    await start(run, out);
    const wrong = difference(await look(run), before);
    if (wrong.length) fail('not there', wrong.join('\n'));
    tell(`${name}: ${how}`);
  } catch (err) {
    fail('the run broke', err.stack);
  } finally {
    if (run) { unmount(run.harbor); unmount(run.data); await cleanUp(run); }
    unmount(disk);
    fs.rmdirSync(disk);
  }
  return { failures };
}

module.exports = { runDisk };
