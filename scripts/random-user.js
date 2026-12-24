#!/usr/bin/env node
'use strict';

// A user who clicks and types at random, in the REAL app, and what must hold
// after every step.
//
//   npm run random-user [-- --seed N] [--steps N]      on Linux without a screen: xvfb-run -a npm run random-user
//
// The app runs in a temporary folder with invented sessions and a stand-in for
// claude, as in the smoke check (scripts/smoke). It has 40 sessions in four
// folders and two windows, or as many as --windows says. What the later features do is in random-user/features.js, newest.js,
// day.js, kept.js, git-hands.js and desk-hands.js, what must hold of the picture in screen.js, of the terminals in terminals.js, what must
// hold on the disk and among the programs in random-user/watch.js, and of the repository in repo.js. The steps come from the seed (random-user/steps.js),
// so the same seed does the same again; what a user would wait for is waited
// for here too, but two runs never have quite the same timing. The first thing
// that does not hold (random-user/rules.js) ends the run: it is printed with
// the last steps, and all steps are in <out>/seed-N.jsonl, one a line.
//
//   --seed N         1 when it is left out
//   --steps N        how many, 300 when it is left out
//   --runs N         the seeds N, N+1, ... one after the other
//   --copies N       so many of them at the same time (about one per processor)
//   --shortest       after a failure: look for the shortest list that still fails
//   --replay <file>  do the steps of such a file, and not those of a seed
//   --windows N      1, 2 or 3 at the start, 2 when it is left out; with 1 there is never another
//   --cards          with the active sessions on top of the list, as everybody has them (random-user/card-hands.js), and more steps with them
//   --sessions N     so many sessions there are, 40 when it is left out
//   --running N      so many of them run from the start
//   --prints         those print all the time
//   --day            as on a day with much work: 14 sessions run from the start, in three windows of different size and scaling
//   --often <kind>   that kind of step (steps.js) eight times as often; can be given several times
//   --ignore <rule>  do not stop at this one; can be given several times
//   --tell           print every step as it is done
//   --pictures       a picture of the window after each step
//   --out <dir>      default: random-user in the temporary folder of the system
//
// Exits 1 when something did not hold, 2 when it could not start.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { KINDS, CARD_KINDS, haveSessions, makeSteps, shortest } = require('./random-user/steps');
const { runSteps } = require('./random-user/session');

const args = process.argv.slice(2);
const all = (name) => args.flatMap((arg, i) => (arg === `--${name}` ? [args[i + 1]] : []));
const has = (name) => args.includes(`--${name}`);
function number(name, otherwise) {
  const [text] = all(name);
  if (text === undefined) return otherwise;
  if (!/^\d+$/.test(text)) throw new Error(`--${name} needs a whole number`);
  return Number(text);
}

const inWords = ({ at, w, kind, hurry, ...more }) => `${String(at).padStart(5)}  window ${w + 1}  ${kind} ${Object.entries(more).map(([k, v]) => `${k}=${v}`).join(' ')}${hurry ? '  (and at once)' : ''}`;
const line = ([step, acted]) => `     ${inWords(step)}${acted === true ? '' : `  [${acted || 'passed over'}]`}`;

async function main() {
  if (!['linux', 'win32'].includes(process.platform)) throw new Error('only Windows and Linux are supported');
  const seed = number('seed', 1), count = number('steps', 300), runs = number('runs', 1), copies = number('copies', 1);
  const out = path.resolve(all('out')[0] || path.join(os.tmpdir(), 'random-user'));
  const windows = number('windows', has('day') ? 3 : 2);
  const sessions = number('sessions', 40), running = number('running', has('day') ? 14 : 0), cards = has('cards');
  if (sessions < 1 || sessions > 99 || running > sessions) throw new Error('--sessions is 1 to 99, and no more of them can run');
  haveSessions(sessions);
  const start = { beside: copies, begin: running, cards, prints: has('prints'), ...(has('day') && { desk: true }) };
  if (windows < 1 || windows > 3) throw new Error('--windows is 1, 2 or 3');
  const ignore = all('ignore'), often = all('often');
  for (const kind of often) if (![...KINDS, ...CARD_KINDS].some(([, name]) => name === kind)) throw new Error(`there is no step "${kind}"`);
  const [replay] = all('replay');
  fs.mkdirSync(out, { recursive: true });
  const read = (file) => fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
  const write = (file, steps) => fs.writeFileSync(file, steps.map((step) => JSON.stringify(step)).join('\n') + '\n');

  const jobs = replay ? [{ name: path.basename(replay, '.jsonl'), steps: read(replay) }]
    : Array.from({ length: runs }, (_, i) => ({ name: `seed-${seed + i}`, steps: makeSteps(seed + i, count, often, { cards }) }));
  let clean = 0;
  let failed = 0;

  async function job({ name, steps }) {
    const from = Date.now();
    const file = path.join(out, `${name}.jsonl`);
    if (!replay) write(file, steps);
    const shoot = path.join(out, name);
    fs.rmSync(shoot, { recursive: true, force: true });
    fs.mkdirSync(shoot);
    const told = [];
    const { done, failure, passedOver, restless } = await runSteps(steps, { ...start, out, ignore, windows, shoot, each: has('pictures'), logName: `${name}.log`, tell: (step, acted) => { told.push([step, acted]); if (has('tell')) console.log(line([step, acted])); } });
    const seconds = Math.round((Date.now() - from) / 1000);
    const notStill = [...restless].map(([rule, { times, step, text }]) => `     never still, ${times} times, last at step ${step}: ${rule}: ${text.slice(0, 300)}`);
    if (!failure) {
      clean += done;
      if (!has('pictures')) fs.rmSync(shoot, { recursive: true, force: true });
      console.log(`PASS ${name}: ${done} steps in ${seconds} s, ${[...passedOver.values()].reduce((a, b) => a + b, 0)} of them passed over`);
      if (notStill.length) console.log(notStill.join('\n'));
      if (has('tell')) console.log(`     passed over: ${[...passedOver].sort((a, b) => b[1] - a[1]).map(([kind, n]) => `${kind} ${n}`).join(', ')}`);
      return;
    }
    failed++;
    clean += done - 1;
    fs.writeFileSync(path.join(shoot, 'failure.json'), JSON.stringify(failure, null, 1));
    console.log([`FAIL ${name}: ${failure.rule}, at step ${done} of ${steps.length}, after ${seconds} s`, `     ${failure.text.split('\n').slice(0, 4).join('\n     ')}`,
      ...notStill, ...told.slice(-8).map(line), `     ${shoot}`].join('\n'));
    if (!has('shortest')) return;
    let tries = 0;
    // Three times each: a fault that hangs on the timing does not come every time.
    const fails = async (lists) => {
      const answers = await Promise.all(lists.map(async (list) => {
        for (let i = 0; i < (list.length < 12 ? 3 : 1); i++) {
          const again = await runSteps(list, { ...start, out, ignore, windows, logName: `${name}-shortest-${++tries}.log` });
          if (again.failure?.rule === failure.rule) return list.slice(0, again.done);
        }
        return null;
      }));
      return answers.find(Boolean) || null;
    };
    const least = await shortest(steps.slice(0, done), fails);
    for (const log of fs.readdirSync(out)) if (log.startsWith(`${name}-shortest-`)) fs.unlinkSync(path.join(out, log));
    write(path.join(shoot, 'shortest.jsonl'), least);
    console.log([`     The shortest list for "${failure.rule}", after ${tries} tries:`, ...least.map((step) => `     ${inWords(step)}`), `     --replay ${path.join(shoot, 'shortest.jsonl')}`].join('\n'));
  }

  console.log(replay ? `the steps of ${replay}` : `seed ${seed}${runs > 1 ? ` to ${seed + runs - 1}` : ''}, ${count} steps each`);
  await Promise.all(Array.from({ length: copies }, async () => { while (jobs.length) await job(jobs.shift()); }));
  console.log(`${clean} steps ran clean, ${failed} of ${replay ? 1 : runs} runs failed. ${out}`);
  return failed ? 1 : 0;
}

main().then((code) => process.exit(code), (err) => {
  console.log(`FAIL the random user could not start: ${err.message}`);
  process.exit(2);
});
