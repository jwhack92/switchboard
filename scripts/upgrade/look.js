'use strict';

// What a user sees of his own things, asked in the same words of every version,
// and what the database holds. Two looks compare with `differences`.

const { spawnSync } = require('child_process');
const path = require('path');

const REPO = path.join(__dirname, '..', '..');

/** Runs in the page. Names that only one version has are asked for with care. */
const SEEN = `(async () => {
  const api = window.api;
  const tree = cachedProjectTreeAll.projects.map((p) => ({
    id: p.id, name: p.name, status: p.status, root: p.root, sharedBranch: p.sharedBranch, branchName: p.branchName, defaultCwd: p.defaultCwd, snoozedUntil: p.snoozedUntil,
    folders: p.folders, sessions: p.sessions.map((s) => s.sessionId).sort(),
    tracks: p.tracks.map((t) => ({ id: t.id, name: t.name, cwd: t.cwd, cli: t.cli, status: t.status, sessions: t.sessions.map((s) => s.sessionId).sort() })),
  }));
  const byId = (list) => Object.fromEntries(list.map((x) => [x.id, x]));
  const plans = {};
  for (const p of tree) {
    const { plan, todos, hasPlan, hasTracker, hasTodos } = await api.getProjectPlan(p.id);
    const texts = (x) => JSON.stringify(x, (key, value) => (['line', 'key', 'raw', 'index'].includes(key) ? undefined : value));
    plans[p.name] = { hasPlan, hasTracker, hasTodos, todos: [...texts(todos).matchAll(/"(?:text|title)":"([^"]*)"/g)].map((m) => m[1]) };
  }
  const sessions = {};
  for (const folder of cachedAllProjects) for (const s of folder.sessions) {
    sessions[s.sessionId] = { listedUnder: folder.projectPath, name: s.name || null, starred: !!s.starred, archived: !!s.archived, projectId: s.projectId || null, trackId: s.trackId || null, says: s.summary };
  }
  const settings = {};
  for (const [name, dir] of Object.entries(FOLDERS)) settings[name] = await api.getEffectiveSettings(dir);
  return {
    sessions, projects: byId(tree), plans, settings,
    folders: cachedAllProjects.map((f) => f.projectPath).sort(),
    schedules: byId((await api.listSchedules()).schedules || await api.listSchedules()),
    limits: await api.readCtxLimits(FOLDERS.harbor),
    noHandoff: await api.readHandoffOff(PLAIN),
    pages: Object.fromEntries(Object.keys(localStorage).sort().map((key) => [key, localStorage.getItem(key)])),
  };
})()`;

/** What the forms show: { id of the control: value }. scope: 'global', or 'project' with its folder. */
const FORM = (scope, dir) => `(async () => {
  await openSettingsViewer(${JSON.stringify(scope)}, ${JSON.stringify(dir)});
  await new Promise((done) => setTimeout(done, 300)); // the limits of a folder come later
  const all = [...document.querySelectorAll('#settings-viewer-body :is(input, select)')];
  const values = Object.fromEntries(all.map((el) => [el.id || 'use global ' + el.dataset.field, el.type === 'checkbox' ? el.checked : el.value]));
  closeSettingsViewer();
  return values;
})()`;

async function look(page, main, folders, plain) {
  const names = `const FOLDERS = ${JSON.stringify(folders)}, PLAIN = ${JSON.stringify(plain)};`;
  const seen = await page.eval(SEEN.replace('const api', `${names} const api`), 30000);
  // The page of a folder had a switch beside each setting, whether it is the global one, and a field that
  // is empty for the limit that is built in. Now what counts is in the field, and `settings` has it too.
  const projectForm = Object.fromEntries(Object.entries(await page.eval(FORM('project', folders.harbor), 30000)).filter(([key]) => !key.startsWith('use global ')));
  for (const [key, name] of [['sv-ctx-limit', 'limit'], ['sv-ctx-rearm', 'rearm']]) if (seen.limits.defaults) projectForm[key] ||= String(seen.limits.defaults[name] / 1000);
  return {
    ...seen,
    form: await page.eval(FORM('global'), 30000),
    projectForm,
    windows: await main.eval(`process.mainModule.require('electron').BrowserWindow.getAllWindows().filter((w) => /index.html/.test(w.webContents.getURL())).map((w) => ({ ...w.getBounds(), zoom: Math.round(w.webContents.getZoomFactor() * 100) })).sort((a, b) => a.x - b.x)`),
  };
}

/** The tables of the database, of a copy: a look must not write into the folder. { table: [row] } */
function tables(data) {
  const run = spawnSync(require('electron'), ['-e', `
    const fs = require('fs'), os = require('os'), path = require('path');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'switchboard-look-'));
    try {
      for (const f of ['switchboard.db', 'switchboard.db-wal']) if (fs.existsSync(path.join(process.argv[1], f))) fs.copyFileSync(path.join(process.argv[1], f), path.join(dir, f));
      const db = new (require(process.argv[2]))(path.join(dir, 'switchboard.db'));
      const out = { check: db.pragma('integrity_check', { simple: true }) };
      for (const name of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'search_%'").pluck().all()) out[name] = db.prepare('SELECT * FROM ' + name).all();
      db.close();
      process.stdout.write(JSON.stringify(out));
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }`, data, path.join(REPO, 'node_modules', 'better-sqlite3')],
  { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8', maxBuffer: 1 << 28 });
  if (run.status) throw new Error(`the database cannot be read: ${run.stderr}`);
  const out = JSON.parse(run.stdout);
  for (const row of out.settings) row.value = JSON.parse(row.value);
  return out;
}

/** Each place where `after` lacks or changed something `before` has. What is only in `after` is no difference. */
function differences(before, after, at = '') {
  if (before && typeof before === 'object' && after && typeof after === 'object' && !(Array.isArray(before) && before.length !== after.length)) {
    return Object.keys(before).flatMap((key) => differences(before[key], after[key], at ? `${at} > ${key}` : key));
  }
  return JSON.stringify(before) === JSON.stringify(after) ? [] : [`${at}: ${JSON.stringify(before)} is now ${JSON.stringify(after)}`];
}

module.exports = { look, tables, differences };
