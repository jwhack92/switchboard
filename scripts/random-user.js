#!/usr/bin/env node
'use strict';

// A user who clicks and types at random, in the REAL app, and what must hold
// after every step.
//
//   npm run random-user [-- --seed N] [--steps N]      on Linux without a screen: xvfb-run -a npm run random-user
//
// The app runs in a temporary folder with invented sessions and a stand-in for
// claude, as in the smoke check (scripts/smoke). It has 40 sessions in four
// folders, a project, saved prompts, schedules, files, and two windows. The steps come from the seed (random-user/steps.js),
// so the same seed does the same again; what a user would wait for is waited
// for here too, but two runs never have quite the same timing. The first thing
// that does not hold (random-user/rules.js) ends the run: it is printed with
// the last steps, and all steps are in <out>/seed-N.jsonl, one a line. In
// <out>/seed-N are pictures of the windows and failure.json, with what the rules
// saw and who gave the keyboard to what. At the end it says how often each kind
// of step found what it wanted.
//
//   --seed N         1 when it is left out
//   --steps N        how many, 300 when it is left out
//   --runs N         the seeds N, N+1, ... one after the other
//   --copies N       so many of them at the same time (about one per processor)
//   --shortest       after a failure: look for the shortest list that still fails
//   --replay <file>  do the steps of such a file, and not those of a seed
//   --ignore <rule>  do not stop at this one; can be given several times
//   --tell           print every step as it is done
//   --pictures       a picture of the window after each step
//   --out <dir>      default: random-user in the temporary folder of the system
//
// Exits 1 when something did not hold, 2 when it could not start.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { KINDS, makeSteps, shortest } = require('./random-user/steps');
const { runSteps, cleanAll } = require('./random-user/session');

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
  const ignore = all('ignore');
  const [replay] = all('replay');
  fs.mkdirSync(out, { recursive: true });
  const read = (file) => fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
  const write = (file, steps) => fs.writeFileSync(file, steps.map((step) => JSON.stringify(step)).join('\n') + '\n');

  const jobs = replay ? [{ name: path.basename(replay, '.jsonl'), steps: read(replay) }]
    : Array.from({ length: runs }, (_, i) => ({ name: `seed-${seed + i}`, steps: makeSteps(seed + i, count) }));
  let clean = 0;
  let failed = 0;
  const reached = new Map(KINDS.map(([, kind]) => [kind, { done: 0, passed: 0 }]));
  const inKinds = () => [...reached].filter(([, n]) => n.done + n.passed).sort(([, a], [, b]) => a.done / (a.done + a.passed) - b.done / (b.done + b.passed))
    .map(([kind, n]) => `${kind} ${n.done} of ${n.done + n.passed}`).join(', ');

  async function job({ name, steps }) {
    const from = Date.now();
    const file = path.join(out, `${name}.jsonl`);
    if (!replay) write(file, steps);
    const shoot = path.join(out, name);
    fs.rmSync(shoot, { recursive: true, force: true });
    fs.mkdirSync(shoot);
    const told = [];
    const { done, failure, passedOver } = await runSteps(steps, { out, ignore, shoot, each: has('pictures'), logName: `${name}.log`, tell: (step, acted) => { reached.get(step.kind)[acted === true ? 'done' : 'passed']++; told.push([step, acted]); if (has('tell')) console.log(line([step, acted])); } });
    const seconds = Math.round((Date.now() - from) / 1000);
    if (!failure) {
      clean += done;
      if (!has('pictures')) fs.rmSync(shoot, { recursive: true, force: true });
      console.log(`PASS ${name}: ${done} steps in ${seconds} s, ${[...passedOver.values()].reduce((a, b) => a + b, 0)} of them passed over`);
      return;
    }
    failed++;
    clean += done - 1;
    fs.writeFileSync(path.join(shoot, 'failure.json'), JSON.stringify(failure, null, 1));
    console.log([`FAIL ${name}: ${failure.rule}, at step ${done} of ${steps.length}, after ${seconds} s`, `     ${failure.text.split('\n').slice(0, 4).join('\n     ')}`,
      ...told.slice(-8).map(line), `     ${shoot}`].join('\n'));
    if (!has('shortest')) return;
    let tries = 0;
    // Three times each: a fault that hangs on the timing does not come every time.
    const fails = async (lists) => {
      const answers = await Promise.all(lists.map(async (list) => {
        for (let i = 0; i < (list.length < 12 ? 3 : 1); i++) {
          const again = await runSteps(list, { out, ignore, logName: `${name}-shortest-${++tries}.log` });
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
  if (!replay) console.log(`Done, and not passed over: ${inKinds()}`);
  return failed ? 1 : 0;
}

for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => cleanAll().finally(() => process.exit(2)));

main().then((code) => process.exit(code), (err) => {
  console.log(`FAIL the random user could not start: ${err.message}`);
  process.exit(2);
});
