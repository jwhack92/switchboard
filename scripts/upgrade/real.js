#!/usr/bin/env node
'use strict';

// Data of a realistic size, made by the older version: opened by this one, by the older one
// again, and by this one again (docs/upgrade.md). run.js tries the odd cases on little data.
// What it expects is said of b5bfedf. From a later version use day.js: here settings that both know are told as changed.
//
//   xvfb-run -a node scripts/upgrade/real.js <folder of the older version> [--out <dir>]
//
// How to get that folder stands at the top of run.js. Prints PASS|FAIL <what>, with each
// difference on a line. Pictures of every tab and the log of each start are in --out.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { waitFor, sleep } = require('../smoke/app');
const { cleanUp } = require('../smoke/run-folder');
const { look, tables, differences } = require('./look');
const data = require('./real-data');
const { REPO, ELECTRON, LISTED, ASKED, start, quit, settled, makeRun, unexpected } = require('./start');

const args = process.argv.slice(2);
const oldDir = path.resolve(args[0] || '');
const out = path.resolve(args.includes('--out') ? args[args.indexOf('--out') + 1] : path.join(os.tmpdir(), 'upgrade-real-output'));
if (!args[0] || !fs.existsSync(path.join(oldDir, 'main.js'))) { console.error('usage: node scripts/upgrade/real.js <folder of the older version> [--out <dir>]'); process.exit(2); }

const USER_TABLES = ['session_meta', 'projects', 'project_folders', 'tracks', 'schedules', 'plan_links', 'legacy_schedule_imports', 'saved_prompts', 'bookmarks'];
let failed = 0;
function say(what, wrong = []) {
  console.log(`${wrong.length ? 'FAIL' : 'PASS'} ${what}`);
  for (const line of wrong.slice(0, 25)) console.log(`     ${line.slice(0, 400)}`);
  if (wrong.length > 25) console.log(`     and ${wrong.length - 25} more`);
  if (wrong.length) failed++;
}
const from = Date.now();
const note = (text) => console.log(`NOTE ${((Date.now() - from) / 1000).toFixed(1)} s: ${text}`);

const OPEN = `${ELECTRON}.BrowserWindow.getAllWindows().sort((a, b) => a.id - b.id).filter((w) => /index.html/.test(w.webContents.getURL()))`;
/** Opens the other four windows, and answers how long it took until each shows the list. */
async function fiveWindows(at) {
  const from = Date.now();
  for (let n = 2; n <= data.WINDOWS.length; n++) { await at.page.eval('window.api.newWindow() && 0'); await at.app.windows(n); }
  for (const page of at.app.pages) await page.waitFor('the list in each window', LISTED, 30000);
  return Date.now() - from;
}
/** Puts them where the user has them. They are saved half a second after the last move. */
async function place(at) {
  await at.main.eval(`${OPEN}.forEach((w, i) => w.setBounds(${JSON.stringify(data.WINDOWS)}[i]))`);
  await sleep(1500);
}

/** What the older version showed, with what this one is meant to show in another way (docs/upgrade.md). */
function meant(run, seen) {
  const want = structuredClone(seen), added = {};
  for (const [id, session] of Object.entries(want.sessions)) {
    const n = Number(id.slice(0, 8)), user = session.name || session.starred || session.projectId;
    session.listedUnder = run[data.folderOf(n)]; // folders with nearly the same name are two groups
    const row = seen.filed[id];
    if (row) { Object.assign(session, row); (added[row.trackId || row.projectId] ||= []).push(id); }
    if (n % 25 === 0 && !user && !row) delete want.sessions[id]; // a run of claude -p
  }
  // A project shows the sessions that were put into it.
  for (const p of Object.values(want.projects)) for (const part of [p, ...p.tracks]) part.sessions = (added[part.id] || []).sort();
  want.folders = [...new Set(Object.values(want.sessions).map((s) => s.listedUnder))].sort();
  for (const settings of Object.values(want.settings)) Object.assign(settings, { terminalTheme: 'switchboardNeutral', visibleSessionCount: 10 });
  Object.assign(want.form, { 'sv-terminal-theme': 'switchboardNeutral', 'sv-visible-count': '10' });
  delete want.filed;
  return want;
}
/** Which session was put into which project, from the table: the older version kept it and did not show it. */
const filed = (tablesHeld) => Object.fromEntries(Object.entries(tablesHeld.session_meta).filter(([, row]) => row.projectId).map(([id, { projectId, trackId }]) => [id, { projectId, trackId }]));

/** Rows by their key, so that a new order is no difference. */
function held(run) {
  const all = tables(run.data), rows = {};
  for (const t of USER_TABLES) if (all[t]) rows[t] = Object.fromEntries(all[t].map((row) => [row.sessionId || row.id || row.sourceFile || `${row.projectId} ${row.path}`, row]));
  return { ...rows, settings: Object.fromEntries(all.settings.map((s) => [s.key, s.value])) };
}

/** Each tab as text, and what the pages of plans, files, numbers and the search answer. */
async function tabs(at, name) {
  const { page } = at, seen = {};
  for (const tab of ['projects', 'plans', 'memory', 'stats', 'sessions']) {
    const from = Date.now();
    // In a newer version the plans are a kind of the Notes.
    await page.eval(`(document.querySelector('.sidebar-tab[data-tab="${tab}"]') || (document.querySelector('.sidebar-tab[data-tab="memory"]').click(), document.querySelector('#note-kinds [data-kind="plan"]'))).click()`);
    if (tab === 'memory') await page.eval(`document.querySelector('#note-kinds [data-kind="all"]')?.click()`);
    await sleep(1200);
    seen[tab] = { ms: Date.now() - from, text: await page.eval('document.body.innerText') };
    await page.screenshot(path.join(out, `${name}-${tab}.png`));
  }
  const asked = await page.eval(`(async () => {
    const api = window.api, plans = await api.getPlans(), memories = await api.getMemories();
    const hits = {}; for (const q of ['anchor', 'Named 5', 'Title by Claude 33']) { const r = await api.search('session', q, false); hits[q] = (Array.isArray(r) ? r.map((x) => x.id || x) : r.ids.map((x) => x.id || x)).sort(); }
    return { plans: plans.map((p) => p.filename || p.name).sort(), memories: JSON.stringify(memories).match(/CLAUDE\\.md/g)?.length || 0, hits, tokens: await api.getTokenStatsSummary({}) };
  })()`, 30000);
  return { seen, asked };
}

const logged = (name) => {
  const file = path.join(out, 'app.log');
  const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').replace(/\x1b\[[\d;]*m/g, '') : '';
  fs.renameSync(file, path.join(out, `${name}.log`));
  return [...new Set(text.split('\n').filter((l) => /\b(error|warn)\b|fail|refus|corrupt/i.test(l) && !/dbus|gpu|vaapi|DevTools|ERROR:/i.test(l)).map((l) => l.replace(/^[\d:. ]+/, '')))];
};

async function visit(run, dir, name, { during } = {}) {
  const begun = Date.now(), at = await start(run, dir, { out });
  const list = Date.now() - begun, first = await at.page.eval('cachedAllProjects.flatMap((p) => p.sessions).length');
  await at.page.screenshot(path.join(out, `${name}-first.png`));
  if (dir === REPO) await settled(run);
  const read = Date.now() - begun;
  await sleep(1500);
  const asked = await at.page.eval(ASKED);
  const seen = await look(at.page, at.main, run.folders, data.id(0));
  const more = await tabs(at, name);
  const windows = await fiveWindows(at);
  await place(at);
  if (during) await during(at);
  await sleep(500);
  const errors = at.app.takeErrors();
  await quit(at);
  note(`${name}: list after ${list} ms with ${first} sessions, read again after ${read} ms, four more windows after ${windows} ms`);
  const log = logged(name);
  fs.writeFileSync(path.join(out, `${name}.json`), JSON.stringify({ seen, more, asked, errors, log, held: held(run) }, null, 1));
  return { seen, more, asked, errors, log, held: held(run) };
}

(async () => {
  fs.rmSync(path.join(out, 'app.log'), { force: true });
  fs.mkdirSync(out, { recursive: true });
  let run;
  try {
    run = makeRun(data.FOLDERS);
    data.writeFiles(run);
    note('the files are written');
    let at = await start(run, oldDir, { out });
    await waitFor('all sessions', async () => (await at.page.eval('cachedAllProjects.flatMap((p) => p.sessions).length')) >= data.COUNT * 0.95, 90000) // one in 25 is a run of claude -p, which is not listed;
    note('the older version has read them');
    await data.use(at.page, run);
    await sleep(1500);
    await quit(at);
    logged('old-0');
    data.age(run);
    note('used');

    const old = await visit(run, oldDir, 'old-1');
    const now = await visit(run, REPO, 'new-1', { during: (at) => data.useNew(at.page, run) });
    const back = await visit(run, oldDir, 'old-2', { during: (at) => data.useOld(at.page, run) });
    const again = await visit(run, REPO, 'new-2');
    const { S } = data, places = (visited) => visited.held.settings.global.windowLayout;

    say('first start: on screen as before', differences(meant(run, { ...old.seen, filed: filed(old.held), windows: [{ ...places(old)[0], zoom: 110 }] }), now.seen));
    say('first start: in the database as before', unexpected(differences(old.held, now.held)));
    // Those of a folder that was removed from the list, and the runs of claude -p, are left out.
    const listed = new Set(Object.keys(now.seen.sessions)), hidden = new Set(data.HIDDEN.map((key) => run[key]));
    const found = (visited, before) => Object.entries(before.more.asked.hits).flatMap(([word, ids]) => ids.filter((id) => !visited.more.asked.hits[word].includes(id)
      && listed.has(id) && !hidden.has(run[data.folderOf(Number(id.slice(0, 8)))])).map((id) => `the search for "${word}" does not find ${id}`));
    const asked = (visited) => ({ ...visited.more.asked, hits: null, tokens: { ...visited.more.asked.tokens, scan: null } });
    say('first start: plans, files, search and tokens', [...differences(asked(old), asked(now)), ...found(now, old)]);
    say('first start: no error, nothing asked', [...now.errors, ...now.asked, ...now.log]);

    say('back: on screen as before', differences(old.seen, back.seen).filter((line) => !/> listedUnder|^folders:|^windows|> terminalTheme: .* is now "switchboardLight"/.test(line) && !line.startsWith(`sessions > ${S.named} > name: null is now "Named in the new one"`)));
    // What useOld changed, and no more.
    const work = new RegExp(`^(session_meta > (${S.both} > name|${S.colored} > starred|\\S+ > (scheduleId|scheduledAt))|projects > \\S+: .*"Work 58"|project_folders > \\S+ .*sortOrder|schedules > (\\S+: .*"Task 4"|\\S+ > atHour: 3 is now 4)|settings > global > terminalTheme: "switchboardLight")`);
    say('back: nothing of this version is destroyed', unexpected(differences(now.held, back.held)).filter((line) => !work.test(line)));
    say('back: plans, files, search and tokens', differences({ ...asked(old), hits: old.more.asked.hits }, { ...asked(back), hits: back.more.asked.hits }));
    say('back: no error', [...back.errors, ...back.log.filter((l) => !old.log.includes(l))]);

    // `now` was looked at before useNew.
    const of = (visited, id) => { const { name, starred, archived, projectId } = visited.seen.sessions[id] || {}; return { name, starred, archived, projectId: !!projectId }; };
    const facts = {
      both: of(again, S.both), colored: of(again, S.colored), aside: of(again, S.aside), named: of(again, S.named),
      labels: again.held.session_meta[S.both].labels, color: again.held.session_meta[S.colored].color, stillAside: Object.keys(again.held.settings.sessionsAside),
      projects: Object.values(again.held.projects).map((p) => p.name).filter((name) => /^Made|Work 58/.test(name)).sort(),
      schedules: Object.values(again.held.schedules).filter((x) => /^Made|Task 4/.test(x.name)).map((x) => [x.name, x.atHour, JSON.parse(x.sessionConfig).claude.model]),
      prompts: Object.values(again.held.saved_prompts).map((p) => p.name), begun: again.seen.sessions[data.id(3001)]?.listedUnder, font: again.held.settings.global.terminalFontSize,
    };
    const plain = { starred: false, archived: false };
    say('again: what was done in both', differences({
      both: { ...plain, name: 'Named in the older one', projectId: true }, colored: { ...plain, name: null, starred: true, projectId: false }, aside: { ...plain, name: null, archived: true, projectId: false },
      named: { ...plain, name: 'Named in the new one', projectId: false }, labels: '["boats","ä & b"]', color: 'blue', stillAside: [],
      projects: ['Made in the new one', 'Made in the older one'], schedules: [['Made in the new one', 4, 'opus']], prompts: ['Review'], begun: run[data.folderOf(3001)], font: 14,
    }, facts));
    const touched = new RegExp(`^(sessions > (${Object.values(S).join('|')}) >|sessions > ${data.id(7)} >|folders:|(projects|plans|schedules) > [^>]*(Work 58|Task 4)|settings > f\\d+ > (look|terminal\\w+|notifyFinished|restoreOnStartup)|form > )`);
    say('again: the rest as it was', differences(now.seen, again.seen).filter((line) => !touched.test(line)));
    say('again: plans, files and search', [...differences({ ...asked(now), tokens: null }, { ...asked(again), tokens: null }), ...found(again, now)]);
    say('again: no error, nothing asked', [...again.errors, ...again.asked, ...again.log]);
  } catch (err) { say('the run', [err.stack]); } finally { if (run) await cleanUp(run); }
  process.exit(failed ? 1 : 0);
})();
