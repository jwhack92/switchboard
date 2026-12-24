'use strict';
// A folder that was moved or renamed: what Switchboard keeps for its old path goes to
// the new one. All of it is in the database, so it is one transaction: all or nothing.
//
// Moves: the settings of the folder, its place in the list and in a group of folders, its star, its color, whether it is hidden, the
// schedules that run in it, the saved prompts for it, the new sessions of a start set in it, and it as the folder of a project,
// as one attached to a project and as where a track starts. The same for every folder
// below it.
//
// Stays: the sessions. Their transcripts say where they ran, so they are listed under the
// old path. The ones a project had only because they ran in its folder are filed in it.
// Stays too: which tasks were allowed to run. The commands may be others in the folder
// that was chosen, so each asks once more.

const fs = require('fs');
const path = require('path');

const { cleanGroups, GROUPS_KEY } = require('./folder-groups');
const { cleanSets, SETS_KEY } = require('./start-sets');
const { STARS_KEY } = require('./project-stars');
const { FOLDER_COLORS_KEY, cleanFolderColors } = require('./pin-colors');
const { samePathKey } = require('./public/worktree-groups');

const ORDER_KEY = 'sidebarProjectOrder';
const PERMISSION = ['permissionMode', 'dangerouslySkipPermissions'];
// One folder each, in the global settings.
const GLOBAL_FOLDERS = ['projectsRoot', 'projectBaseDir', 'lastProjectBrowseDir', 'lastFileFolder'];

/** A function that answers where a path is now, or null for one that is not `from` nor in it. */
function mover(from, to, platform = process.platform) {
  const key = (p) => (platform === 'win32' ? p.replace(/\//g, '\\').toLowerCase() : p);
  const sep = platform === 'win32' ? '\\' : '/';
  const base = from.replace(platform === 'win32' ? /[\\/]+$/ : /\/+$/, '');
  return (p) => {
    if (typeof p !== 'string' || !p) return null;
    if (key(p) === key(base) || key(p) === key(base) + sep) return to;
    return key(p).startsWith(key(base) + sep) ? to + p.slice(base.length) : null;
  };
}

const NOTHING_WRITTEN = Symbol('only counted');

/** For db.js. writing: makes a transaction of a function. */
function folderMovedStore(db, { writing, platform = process.platform }) {
  const all = (sql) => db.prepare(sql).all();
  const json = (text) => { try { return JSON.parse(text); } catch { return null; } };

  const run = writing((from, to, countOnly) => {
    const moved = mover(from, to, platform);
    const count = { settings: 0, schedules: 0, prompts: 0, projects: 0, sessions: 0 };
    const put = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
    const setting = (key) => json(db.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value ?? 'null');

    /** Every column of a table that holds one folder. Answers how many rows had one. */
    const move = (table, columns) => {
      const rows = new Set();
      for (const column of columns) {
        const update = db.prepare(`UPDATE ${table} SET ${column} = ? WHERE rowid = ?`);
        for (const { id, value } of all(`SELECT rowid AS id, ${column} AS value FROM ${table} WHERE ${column} IS NOT NULL`)) {
          const next = moved(value);
          if (next === null) continue;
          update.run(next, id);
          rows.add(id);
        }
      }
      return rows.size;
    };
    /** Folders in a text with commas between them. */
    const movedList = (dirs) => (typeof dirs === 'string'
      ? dirs.split(',').map((dir) => moved(dir.trim()) ?? dir).join(',')
      : Array.isArray(dirs) ? dirs.map((dir) => moved(dir) ?? dir) : dirs);

    // Before the roots move: afterwards nobody can tell whose these sessions were.
    const projects = all('SELECT id, root FROM projects ORDER BY rowid').map((p) => ({ ...p, has: mover(p.root, p.root, platform), moves: moved(p.root) !== null }));
    if (projects.some((p) => p.moves)) {
      const file = db.prepare('INSERT INTO session_meta (sessionId, projectId) VALUES (?, ?) ON CONFLICT(sessionId) DO UPDATE SET projectId = excluded.projectId');
      for (const { sessionId, projectPath } of all(`SELECT c.sessionId, c.projectPath FROM session_cache c LEFT JOIN session_meta m ON m.sessionId = c.sessionId
        WHERE m.projectId IS NULL AND c.projectPath IS NOT NULL`)) {
        const owner = projects.find((p) => p.has(projectPath) !== null);
        if (!owner?.moves) continue;
        file.run(sessionId, owner.id);
        count.sessions++;
      }
      // Those of which only the copy is left are in no index (session-keep.js).
      for (const { sessionId, row } of all(`SELECT k.sessionId, k.row FROM kept_sessions k LEFT JOIN session_cache c ON c.sessionId = k.sessionId
        LEFT JOIN session_meta m ON m.sessionId = k.sessionId WHERE c.sessionId IS NULL AND m.projectId IS NULL`)) {
        const owner = projects.find((p) => p.has(json(row)?.projectPath) !== null);
        if (!owner?.moves) continue;
        file.run(sessionId, owner.id);
        count.sessions++;
      }
    }
    count.projects = move('projects', ['root', 'defaultCwd']);
    move('tracks', ['cwd']);
    // One that the project has under the new path as well stays as it is there.
    for (const folder of all('SELECT rowid AS id, projectId, path FROM project_folders')) {
      const next = moved(folder.path);
      if (next === null) continue;
      if (!db.prepare('UPDATE OR IGNORE project_folders SET path = ? WHERE rowid = ?').run(next, folder.id).changes) {
        db.prepare('DELETE FROM project_folders WHERE rowid = ?').run(folder.id);
      }
    }
    move('project_folders', ['sourcePath']);
    count.prompts = move('saved_prompts', ['projectPath']);

    count.schedules = move('schedules', ['cwd']);
    for (const row of all('SELECT rowid AS id, sessionConfig, sourceFile, prompt FROM schedules')) {
      const file = moved(row.sourceFile);
      // The prompt of one that came from a file names the file (projects.js importLegacySchedules).
      if (file) db.prepare('UPDATE schedules SET sourceFile = ?, prompt = ? WHERE rowid = ?').run(file, row.prompt.split(row.sourceFile).join(file), row.id);
      const config = json(row.sessionConfig);
      for (const own of [config, ...Object.values(config || {})]) if (own && typeof own === 'object' && 'addDirs' in own) own.addDirs = movedList(own.addDirs);
      if (config && JSON.stringify(config) !== row.sessionConfig) db.prepare('UPDATE schedules SET sessionConfig = ? WHERE rowid = ?').run(JSON.stringify(config), row.id);
    }
    // Or the files would be taken for new ones in the new folder, and run a second time.
    for (const { sourceFile, importedAt } of all('SELECT sourceFile, importedAt FROM legacy_schedule_imports')) {
      const file = moved(sourceFile);
      if (file) db.prepare('INSERT OR IGNORE INTO legacy_schedule_imports (sourceFile, importedAt) VALUES (?, ?)').run(file, importedAt);
    }

    for (const { key, value } of all("SELECT key, value FROM settings WHERE key = 'global' OR key LIKE 'project:%'")) {
      const own = json(value);
      if (!own || typeof own !== 'object') continue;
      if ('addDirs' in own) own.addDirs = movedList(own.addDirs);
      const next = key === 'global' ? null : moved(key.slice('project:'.length));
      if (key === 'global') {
        for (const name of GLOBAL_FOLDERS) own[name] = moved(own[name]) ?? own[name];
        if (Array.isArray(own.hiddenProjects)) own.hiddenProjects = [...new Set(own.hiddenProjects.flatMap((p) => { const now = moved(p); return now === null ? [p] : [p, now]; }))];
      }
      if (next === null) { if (JSON.stringify(own) !== value) put.run(key, JSON.stringify(own)); continue; }
      // What was set in the new folder already is newer.
      const there = setting('project:' + next);
      // The two say one thing together: beside a mode of the new folder the skip of the old one would win.
      if (there && PERMISSION.some((name) => name in there)) for (const name of PERMISSION) delete own[name];
      put.run('project:' + next, JSON.stringify({ ...own, ...there }));
      db.prepare('DELETE FROM settings WHERE key = ?').run(key);
      count.settings++;
    }

    const order = setting(ORDER_KEY);
    if (Array.isArray(order?.order)) {
      // The old one stays in the list, right behind: its sessions are there.
      const now = new Set(order.order.map(moved).filter((p) => p !== null));
      const next = order.order.filter((p) => !now.has(p)).flatMap((p) => { const to_ = moved(p); return to_ === null ? [p] : [to_, p]; });
      if (now.size) put.run(ORDER_KEY, JSON.stringify({ ...order, order: next }));
    }
    // The star the same way. One that both had stays one.
    const stars = setting(STARS_KEY);
    if (Array.isArray(stars) && stars.some((p) => moved(p) !== null)) {
      const now = new Set(stars.map(moved).filter((p) => p !== null).map(samePathKey));
      put.run(STARS_KEY, JSON.stringify(stars.filter((p) => !now.has(samePathKey(p))).flatMap((p) => { const to_ = moved(p); return to_ === null ? [p] : [to_, p]; })));
    }
    // And the color. One that the new folder has already is newer.
    const colors = cleanFolderColors(setting(FOLDER_COLORS_KEY));
    const colored = new Set(colors.map(({ folder }) => samePathKey(folder)));
    const more = colors.flatMap(({ folder, color }) => { const to_ = moved(folder); return to_ === null || colored.has(samePathKey(to_)) ? [] : [{ folder: to_, color }]; });
    if (more.length) put.run(FOLDER_COLORS_KEY, JSON.stringify([...colors, ...more]));
    // Both in the group too: they stand side by side in the order. A group that had the new one gives it away.
    const groups = cleanGroups(setting(GROUPS_KEY));
    const joined = new Set(groups.flatMap((group) => group.folders.map(moved)).filter((p) => p !== null).map(samePathKey));
    if (joined.size) {
      for (const group of groups) {
        group.folders = group.folders.filter((p) => !joined.has(samePathKey(p))).flatMap((p) => { const to_ = moved(p); return to_ === null ? [p] : [to_, p]; });
      }
      put.run(GROUPS_KEY, JSON.stringify({ v: 1, groups: groups.filter((group) => group.folders.length) }));
    }
    // A session of a set stays where it ran, as in the lists. What starts new goes along.
    const sets = cleanSets(setting(SETS_KEY));
    let inSets = 0;
    for (const entry of sets.flatMap((set) => set.entries)) {
      const next = entry.kind === 'new' ? moved(entry.projectPath) : null;
      if (next !== null) { entry.projectPath = next; inSets++; }
    }
    if (inSets) put.run(SETS_KEY, JSON.stringify({ v: 1, sets }));
    if (countOnly) throw Object.assign(new Error('only counted'), { [NOTHING_WRITTEN]: count });
    return count;
  });

  return {
    /** Answers { settings, schedules, prompts, projects, sessions }: how many of each. countOnly: nothing is written. */
    moveFolderData(from, to, { countOnly = false } = {}) {
      try { return run(from, to, countOnly); } catch (err) {
        if (err[NOTHING_WRITTEN]) return err[NOTHING_WRITTEN];
        throw err;
      }
    },
  };
}

/** The two calls of the page. done(from, to): after a move, before the windows are told. */
function registerFolderMoved({ ipcMain, moveFolderData, listProjects, done, log = console, platform = process.platform, fsp = fs.promises }) {
  const paths = platform === 'win32' ? path.win32 : path.posix;
  const isThere = (p) => fsp.stat(p).then(() => true, (err) => err.code !== 'ENOENT' && err.code !== 'ENOTDIR');

  /** Why not, or null. */
  async function whyNot(from, to) {
    if (![from, to].every((p) => typeof p === 'string' && paths.isAbsolute(p))) return 'Choose a folder with its full path.';
    if (!await isThere(paths.parse(from).root)) return `The drive ${paths.parse(from).root} is not there. Connect it: then the folder may be back.`;
    if (await isThere(from)) return `The folder ${from} is there again.`;
    if (!await fsp.stat(to).then((stat) => stat.isDirectory(), () => false)) return 'There is no folder at this path.';
    if (paths.parse(to).root === to) return 'Choose the folder itself, not a whole drive.';
    const moves = mover(from, to, platform);
    const projects = listProjects();
    // Two projects with one folder: the second would have no sessions. Those below the folder move as well.
    for (const root of projects.map((p) => moves(p.root)).filter(Boolean)) {
      const same = mover(root, root, platform);
      const taken = projects.find((p) => moves(p.root) === null && same(p.root) === root);
      if (taken) return `${root} is the folder of the project ${taken.name} already.`;
    }
    return null;
  }

  const answer = (countOnly) => async (_event, from, chosen) => {
    try {
      const to = typeof chosen === 'string' && chosen ? paths.resolve(chosen) : chosen;
      const error = await whyNot(from, to);
      if (error) return { ok: false, error };
      const count = moveFolderData(from, to, { countOnly });
      if (!countOnly) {
        log.info(`[folder-moved] ${JSON.stringify(count)}`);
        // It is written: what fails from here on is no "Nothing was changed".
        try { await done(from, to); } catch (err) { log.error('[folder-moved] the windows were not told', err); }
      }
      return { ok: true, to, count };
    } catch (err) {
      log.error('[folder-moved]', err);
      return { ok: false, error: err.message };
    }
  };
  ipcMain.handle('count-folder-moved', answer(true));
  ipcMain.handle('folder-moved', answer(false));
}

module.exports = { mover, folderMovedStore, registerFolderMoved };
