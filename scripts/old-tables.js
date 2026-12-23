#!/usr/bin/env node
'use strict';
// Makes test-support/old-tables.json: the database of an older version, small,
// for test/upgrade-path.test.js. That version writes it itself:
//
//   git worktree add --detach <dir> b5bfedf      and node_modules in <dir>
//   node scripts/old-tables.js <dir>
//
// schema      what its db.js makes, as sqlite_master has it
// rows        what its own functions wrote: { table: [row] }
// statements  every statement it prepares when it starts: a newer database must
//             still take each of them, or the older version does not start

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const OUT = path.join(__dirname, '..', 'test-support', 'old-tables.json');

function make(dir) {
  const Database = require(require.resolve('better-sqlite3', { paths: [dir] }));
  const statements = new Set();
  const { prepare } = Database.prototype;
  Database.prototype.prepare = function (sql) { statements.add(sql); return prepare.call(this, sql); };
  const db = require(path.join(dir, 'db.js'));
  Database.prototype.prepare = prepare;

  const at = '2026-12-01T08:00:00.000Z';
  const session = (sessionId, projectPath, more) => ({
    sessionId, folder: '-work-my-app', projectPath, summary: `Summary of ${sessionId}`, firstPrompt: 'Go', created: at, modified: at,
    messageCount: 2, fileMtime: at, textContent: `Text of ${sessionId}`, headHash: 'v1:0123', indexedBytes: 100, firstTimestamp: at, lastTimestamp: at, ...more,
  });
  // "my app" and "my-app" share a folder, and this version gives both the path of one of them.
  const sessions = [session('s1', '/work/my app'), session('s2', '/work/my app', { customTitle: 'Typed', aiTitle: 'Made up' })];
  db.upsertCachedSessions(sessions);
  db.setFolderMeta('-work-my-app', '/work/my app', 1000);
  db.upsertSearchEntries(sessions.map((s) => ({ id: s.sessionId, type: 'session', folder: s.folder, title: s.summary, body: s.textContent })));
  db.setName('s1', 'My name, "quoted" é');
  db.toggleStar('s1');
  db.setArchived('s2', 1);
  db.setSetting('global', {
    permissionMode: 'plan', terminalTheme: 'nord', uiScale: 1.25, visibleSessionCount: 7, hiddenProjects: ['/work/hidden'],
    windowLayout: [{ x: 0, y: 0, width: 1400, height: 900 }, { x: 1500, y: 0, width: 900, height: 900 }],
    windowBounds: { x: 1, y: 2, width: 800, height: 600 }, ofAnOlderVersion: [1, null, 'x'],
  });
  db.setSetting('project:/work/my app', { permissionMode: null, dangerouslySkipPermissions: true, addDirs: '/a, /b' });
  db.setSetting('searchTitlesOnly', true);
  db.setSetting('taskTrust', { '/work/my app\u0000build': 'abc' });
  const project = { status: 'active', sharedBranch: 1, branchName: null, created: at, modified: at };
  db.insertProject({ ...project, id: 'p1', name: 'App', slug: 'app', root: '/work/app' });
  db.insertProject({ ...project, id: 'p2', name: 'Later', slug: 'later', root: '/work/later' });
  db.updateProject('p2', { snoozedUntil: '2027-03-01T08:00:00.000Z', snoozedAt: at });
  db.upsertProjectFolder({ projectId: 'p1', path: '/work/my app', mode: 'in-place', sourcePath: null, branch: null, sortOrder: 0 });
  db.insertTrack({ id: 't1', projectId: 'p1', name: 'Docks', cwd: null, cli: null, status: 'active', sortOrder: 0, created: at });
  db.setSessionAssignment('s1', 'p1', 't1');
  const schedule = {
    projectId: null, trackId: null, cwd: '/work/my app', prompt: '- do it', every: 'day', atHour: 3, atMinute: 15, weekday: null, cron: null,
    cli: 'claude', enabled: 1, catchUp: 1, sourceFile: null, lastRunAt: null, lastSessionId: null, sessionConfig: '{}', created: at,
  };
  db.insertSchedule({ ...schedule, id: 'c1', name: 'Nightly' });
  db.importLegacySchedule({ ...schedule, id: 'c2', name: 'Imported', every: 'cron', cron: '0 6 * * 1', enabled: 0, sourceFile: '/work/my app/schedule-tide.md' });
  db.recordScheduleRun('c1', 's2', at);
  db.insertPlanLink({ projectId: 'p1', file: 'todos', itemText: 'Paint it', sessionId: 's1', kind: 'ticked', at });
  db.closeDb();

  const raw = new Database(path.join(process.env.SWITCHBOARD_DATA_DIR, 'switchboard.db'), { readonly: true });
  const all = raw.prepare("SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY rowid").all();
  // The tables an FTS table keeps its index in come back with it.
  const made = all.filter(({ name }) => !/^search_fts_/.test(name));
  const rows = {};
  for (const { type, name } of made) if (type === 'table') rows[name] = raw.prepare(`SELECT ${name === 'search_fts' ? 'rowid, ' : ''}* FROM ${name}`).all();
  raw.close();
  fs.writeFileSync(OUT, JSON.stringify({ schema: made.map(({ sql }) => sql), rows, statements: [...statements] }, null, 1) + '\n');
}

if (process.env.ELECTRON_RUN_AS_NODE) {
  make(process.argv[2]);
} else {
  const dir = path.resolve(process.argv[2] || '');
  if (!process.argv[2] || !fs.existsSync(path.join(dir, 'db.js'))) {
    console.error('usage: node scripts/old-tables.js <folder of the older version>');
    process.exit(1);
  }
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'switchboard-old-tables-'));
  try {
    const run = spawnSync(require(require.resolve('electron', { paths: [dir] })), [__filename, dir],
      { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', SWITCHBOARD_DATA_DIR: data }, stdio: 'inherit' });
    process.exitCode = run.status ?? 1;
  } finally {
    fs.rmSync(data, { recursive: true, force: true });
  }
}
