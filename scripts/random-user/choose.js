#!/usr/bin/env node
'use strict';

// Which seeds stay in the smoke check (seeds.js): runs many, and takes one after the other the
// one that did the most that those before it had not done.
//
//   node scripts/random-user/choose.js [--from 1] [--count 80] [--copies 3] [--take 20]
//   on Linux without a screen: xvfb-run -a -s "-screen 0 2600x1500x24" node ...
//
// Seeds in which something did not hold are left out, and named.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { makeSteps } = require('./steps');
const { runSteps } = require('./session');
const { STEPS } = require('./seeds');

/** used: Map of a seed to the Set of what it did. */
function choose(used, take) {
  const chosen = [], seen = new Set();
  const left = new Map(used);
  while (chosen.length < take && left.size) {
    const news = (seed) => [...left.get(seed)].filter((one) => !seen.has(one)).length;
    const best = [...left.keys()].reduce((a, b) => (news(b) > news(a) ? b : a));
    for (const one of left.get(best)) seen.add(one);
    chosen.push(best);
    left.delete(best);
  }
  return { chosen, seen };
}

async function main() {
  const option = (name, otherwise) => { const at = process.argv.indexOf(`--${name}`); return at > 0 ? Number(process.argv[at + 1]) : otherwise; };
  const copies = option('copies', 3);
  const seeds = Array.from({ length: option('count', 80) }, (_, i) => option('from', 1) + i);
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'random-choose-'));
  const used = new Map();
  await Promise.all(Array.from({ length: copies }, async () => {
    while (seeds.length) {
      const seed = seeds.shift();
      const run = await runSteps(makeSteps(seed, STEPS), { out, logName: `seed-${seed}.log`, windows: 3, begin: 14, desk: true, beside: copies });
      if (run.failure) console.log(`left out: seed ${seed}, ${run.failure.rule}: ${run.failure.text.split('\n')[0]}`);
      else used.set(seed, run.used);
    }
  }));
  const all = new Set([...used.values()].flatMap((one) => [...one]));
  const { chosen, seen } = choose(used, option('take', 20));
  console.log(`${chosen.length} seeds do ${seen.size} of the ${all.size} things that all ${used.size} did:\n[${chosen.sort((a, b) => a - b).join(', ')}]`);
}

module.exports = { choose };

if (require.main === module) main().then(() => process.exit(0), (err) => { console.error(err); process.exit(1); });
