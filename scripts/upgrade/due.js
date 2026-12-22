#!/usr/bin/env node
'use strict';

// Scheduled tasks when the version changes: a run that one version made is not made again by
// the other, and what ran meanwhile is not told as missed (docs/upgrade.md).
//
//   xvfb-run -a node scripts/upgrade/due.js <folder of the older version> [--out <dir>]
//
// Each start is waited for until the catch-up, 20 seconds after it: over two minutes in all.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { waitFor, sleep } = require('../smoke/app');
const { cleanUp, programs } = require('../smoke/run-folder');
const { tables } = require('./look');
const { FOLDERS, SESSIONS, writeSession } = require('./old-data');
const { REPO, start, makeRun } = require('./start');

const args = process.argv.slice(2);
const oldDir = path.resolve(args[0] || '');
const out = path.resolve(args.includes('--out') ? args[args.indexOf('--out') + 1] : path.join(os.tmpdir(), 'upgrade-due-output'));
if (!args[0] || !fs.existsSync(path.join(oldDir, 'main.js'))) { console.error('usage: node scripts/upgrade/due.js <folder of the older version> [--out <dir>]'); process.exit(2); }

const DAY = 86400000, CATCH_UP_MS = 26000;
let failed = 0;
function say(what, wrong) { console.log(`${wrong.length ? 'FAIL' : 'PASS'} ${what}`); for (const line of wrong) console.log(`     ${line}`); if (wrong.length) failed++; }

function change(run, sql, ...values) {
  const done = spawnSync(require('electron'), ['-e', 'const db = new (require(process.argv[2]))(process.argv[1]); db.prepare(process.argv[3]).run(...JSON.parse(process.argv[4])); db.close();',
    path.join(run.data, 'switchboard.db'), path.join(REPO, 'node_modules', 'better-sqlite3'), sql, JSON.stringify(values)], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8' });
  if (done.status) throw new Error(done.stderr);
}
const ago = (days) => new Date(Date.now() - days * DAY).toISOString();
/** The sessions that were started: a schedule has said its prompt. */
const started = (run) => programs(run).map((p) => JSON.stringify(p)).filter((text) => text.includes('Count the '));

async function through(run, dir, name) {
  const before = started(run).length, at = await start(run, dir, { out });
  await sleep(CATCH_UP_MS);
  const said = await at.page.eval('document.body.innerText');
  await at.page.screenshot(path.join(out, `due-${name}.png`));
  const errors = at.app.takeErrors();
  await at.main.value("void setTimeout(() => process.mainModule.require('electron').app.quit(), 200)");
  at.main.ws.terminate();
  // The new version asks first: a session still runs.
  await waitFor('the app to quit', async () => { if (!at.app.exit) await at.page.eval("[...document.querySelectorAll('.app-dialog button, [role=\"alertdialog\"] button, [role=\"dialog\"] button')].find((b) => /quit/i.test(b.textContent))?.click()", 1000).catch(() => {}); return at.app.exit; }, 20000);
  const all = tables(run.data);
  return { runs: started(run).length - before, errors, said, schedules: all.schedules, told: (all.schedule_runs || []).map((r) => ({ ...r, name: all.schedules.find((s) => s.id === r.scheduleId)?.name })) };
}

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const run = makeRun(FOLDERS);
  try {
    for (const session of Object.values(SESSIONS)) writeSession(run, session);
    const at = await start(run, oldDir, { out });
    const far = new Date(Date.now() - 2 * 3600000), when = { every: 'day', atHour: far.getHours(), atMinute: far.getMinutes() };
    const make = (spec) => at.page.eval(`window.api.createSchedule(${JSON.stringify({ cwd: run.harbor, ...when, enabled: true, ...spec })}).then((r) => { if (r.error) throw new Error(r.error); })`);
    await make({ name: 'Makes up', prompt: 'Count the boats', catchUp: true });
    await make({ name: 'Does not', prompt: 'Count the ropes', catchUp: false });
    await make({ name: 'Off', prompt: 'Count the lamps', catchUp: true, enabled: false });
    await at.app.kill();
    change(run, 'UPDATE schedules SET created = ?, lastRunAt = ?', ago(100), ago(1.5));

    const a = await through(run, oldDir, 'old-1');
    say('the older version makes up for the one that was missed', [...a.errors, ...(a.runs === 1 ? [] : [`${a.runs} runs`])]);
    const b = await through(run, REPO, 'new-1');
    say('this one does not run it again, and tells of nothing that was before it', [...b.errors, ...(b.runs ? [`${b.runs} runs`] : []), ...b.told.map((r) => `told: ${JSON.stringify(r)}`)]);
    // Three days later: missed in this version.
    change(run, 'UPDATE schedules SET lastRunAt = ?', ago(3));
    const c = await through(run, REPO, 'new-2');
    say('this one makes up for one', [...c.errors, ...(c.runs === 1 ? [] : [`${c.runs} runs`])]);
    const d = await through(run, oldDir, 'old-2');
    say('the older one does not run it again', [...d.errors, ...(d.runs ? [`${d.runs} runs`] : [])]);
    const e = await through(run, REPO, 'new-3');
    say('and this one neither', [...e.errors, ...(e.runs ? [`${e.runs} runs`] : []), ...e.told.slice(c.told.length).map((r) => `told: ${JSON.stringify(r)}`)]);
    fs.writeFileSync(path.join(out, 'due.json'), JSON.stringify({ a, b, c, d, e }, null, 1));
  } catch (err) { say('the run', [err.stack]); } finally { await cleanUp(run); }
  process.exit(failed ? 1 : 0);
})();
