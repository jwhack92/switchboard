'use strict';
// Temporary, see .github/workflows/flakes.yml: node scripts/flakes.js <rounds> <file>...
// Runs the files again and again beside busy loops, all at once and one by one in turn,
// and says each failure as a notice, which can be read without a login.
const { spawn, spawnSync } = require('child_process');
const os = require('os');

const [rounds, ...files] = process.argv.slice(2);
const busy = Array.from({ length: files.length ? 2 : 0 }, () => spawn(process.execPath, ['-e', 'for(;;);'], { stdio: 'ignore' }));
const failed = new Map();
const took = [];
const slow = new Map();
const until = Date.now() + 25 * 60_000;
let done = 0;
for (let i = 0; i < Number(rounds) && Date.now() < until; i++) {
  const from = Date.now();
  const r = spawnSync(process.execPath, ['--test', `--test-concurrency=${!files.length ? 6 : i % 2 ? 1 : 12}`, '--test-timeout=120000', '--test-reporter=tap', ...files], { encoding: 'utf8', maxBuffer: 1 << 28 });
  took.push(Math.round((Date.now() - from) / 1000));
  done++;
  console.log(r.stdout);
  if (!/^# fail \d+/m.test(r.stdout)) failed.set('(the run ended without a summary)', [...(failed.get('(the run ended without a summary)') || []), r.stdout.slice(-300)]);
  const lines = r.stdout.split('\n');
  lines.forEach((line, at) => {
    const ms = Number(/^\s*duration_ms: ([\d.]+)/.exec(lines[at + 2] || '')?.[1]);
    const which = /^\s*(?:not )?ok \d+ - (.*)/.exec(line)?.[1];
    if (which && ms > 1000) slow.set(which, [...(slow.get(which) || []), Math.round(ms)]);
    const name = /^\s*not ok \d+ - (.*)/.exec(line)?.[1];
    if (!name) return;
    const why = lines.slice(at + 1, at + 40).join('\n').replace(/\n\s*\.\.\.[^]*/, '');
    if (/subtestsFailed/.test(why)) return;
    failed.set(name, [...(failed.get(name) || []), why]);
  });
}
busy.forEach((child) => child.kill());
const say = (text) => console.log(`::notice title=Flakes::${text.slice(0, 3500).replace(/%/g, '%25').replace(/\r/g, '').replace(/\n/g, '%0A')}`);
say(`${done} rounds, ${took.join(' ')} s, ${failed.size} tests failed: ${[...failed].map(([name, list]) => `${list.length}x ${name}`).join('; ')}`);
say(`slowest: ${[...slow].sort((a, b) => Math.max(...b[1]) - Math.max(...a[1])).slice(0, 30).map(([name, list]) => `${list.join('/')} ${name.slice(0, 90)}`).join('\n')}`);
for (const [name, list] of [...failed].slice(0, 8)) say(`${name}\n${list[0]}`);
process.exitCode = failed.size ? 1 : 0;
