#!/usr/bin/env node
'use strict';

// Kills the REAL app at any moment of what it writes, and looks what is there afterwards.
//
//   npm run kill-at-any-moment [-- --seed N] [--rounds N]     on Linux without a screen: xvfb-run -a npm run kill-at-any-moment
//
// In a temporary folder, with invented sessions and a stand-in for claude, as in the smoke
// check (scripts/smoke). First each deed (kill-at-any-moment/deeds.js) is done once, which says how
// long it takes. Then, many times, one is begun and everything is killed at a random moment of
// it, a third of the times only the main process, as in a crash. The app starts again, and must hold:
//
//   what was said to be done is there      what was not is there whole or not at all
//   the app starts, without an error       no half file, copy, lock or program is left
//
// The deeds, their order and the moments come from the seed; how far the app has come by then does not.
//
//   --seed N      1 when it is left out
//   --rounds N    how many kills, 24 when it is left out: about a minute
//   --copies N    so many at the same time, with the seeds N, N+1, ...
//   --only <deed> this one; can be given several times
//   --disk        instead of the kills: the same on a full disk and in a folder that is read-only (disk.js; root on Linux)
//   --tell        print every round
//   --out <dir>   for the log of the app. Default: kill-at-any-moment in the temporary folder of the system
//
// Exits 1 when something did not hold, 2 when it could not start.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { runRounds } = require('./kill-at-any-moment/rounds');
const { runDisk } = require('./kill-at-any-moment/disk');
const { endAll } = require('./kill-at-any-moment/session');
const { DEEDS } = require('./kill-at-any-moment/deeds');

const args = process.argv.slice(2);
const all = (name) => args.flatMap((arg, i) => (arg === `--${name}` ? [args[i + 1]] : []));
function number(name, otherwise) {
  const [text] = all(name);
  if (text === undefined) return otherwise;
  if (!/^\d+$/.test(text)) throw new Error(`--${name} needs a whole number`);
  return Number(text);
}

async function main() {
  if (!['linux', 'win32'].includes(process.platform)) throw new Error('only Windows and Linux are supported');
  const seed = number('seed', 1), rounds = number('rounds', 24), copies = number('copies', 1);
  const only = all('only');
  for (const name of only) if (!Object.hasOwn(DEEDS, name)) throw new Error(`there is no deed "${name}": ${Object.keys(DEEDS).join(', ')}`);
  const base = path.resolve(all('out')[0] || path.join(os.tmpdir(), 'kill-at-any-moment'));
  let failed = 0;
  await Promise.all(Array.from({ length: copies }, async (_, i) => {
    const out = path.join(base, `seed-${seed + i}`);
    fs.mkdirSync(out, { recursive: true });
    const tell = (line) => { if (args.includes('--tell')) console.log(`[${seed + i}] ${line}`); };
    const onDisk = args.includes('--disk');
    const { failures, kills, cut, locks, skipped } = await (onDisk ? runDisk({ seed: seed + i, out, only, tell }) : runRounds({ seed: seed + i, rounds, out, only, tell }));
    if (skipped) { console.log(`SKIP ${skipped}`); return; }
    failed += failures.length;
    for (const { rule, text, round, deed } of failures) console.log(`FAIL seed ${seed + i}, round ${round}, ${deed}: ${rule}\n     ${text.split('\n').slice(0, 12).join('\n     ')}`);
    console.log(`${failures.length ? 'FAIL' : 'PASS'} seed ${seed + i}: ${onDisk ? 'a full disk and a read-only folder' : `${kills} kills, ${cut} of them before the answer, ${locks} locks of git left by a git that was killed`}. ${out}`);
  }));
  return failed ? 1 : 0;
}

for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { endAll(); process.exit(2); });

main().then((code) => process.exit(code), (err) => {
  console.log(`FAIL it could not start: ${err.message}`);
  process.exit(2);
});
