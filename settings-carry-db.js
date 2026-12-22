'use strict';
// settings-carry-db.js: what settings-carry.js reads from the database and writes to it.
//
// A change is one of these, and all of an import are one transaction:
//   { kind: 'field', key, name, to }   one name in a row of the settings that holds an object
//   { kind: 'row', key, to }           a whole row of the settings
//   { kind: 'prompt' | 'schedule', id, to }   a row of that table
// to: { value }, or null for "not there". What was there before is kept beside it, in the
// same transaction, so that Undo is there after a restart too. Undo leaves alone what was
// changed again since.

const UNDO_KEY = 'settingsCarryUndo';
const TABLES = { prompt: 'saved_prompts', schedule: 'schedules' };
// A run in between is no change of the task.
const RUNS = ['lastRunAt', 'lastSessionId'];
const isObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function settingsCarryStore(db, { writing }) {
  const read = (key) => {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
    if (!row) return null;
    try { return { value: JSON.parse(row.value) }; } catch { return null; }
  };
  const drop = (key) => db.prepare('DELETE FROM settings WHERE key = ?').run(key);
  const write = (key, to) => (to ? db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(key, JSON.stringify(to.value)) : drop(key));

  /** Everything that can go into a file, as it is stored. */
  function carryRows() {
    const settings = {};
    for (const { key } of db.prepare(`SELECT key FROM settings WHERE key IN ('global', 'appKeys', 'folderGroups', 'starredProjects', 'folderColors', 'sidebarProjectOrder') OR key LIKE 'project:%'`).all()) {
      settings[key] = read(key)?.value ?? null;
    }
    const all = (sql) => db.prepare(sql).all();
    return {
      settings,
      prompts: all('SELECT * FROM saved_prompts ORDER BY sortOrder, created, id'),
      schedules: all('SELECT * FROM schedules ORDER BY created'),
      projects: all('SELECT id, name, root, defaultCwd FROM projects'),
      tracks: all('SELECT id, projectId, name, cwd FROM tracks'),
      folders: all('SELECT DISTINCT projectPath FROM cache_meta WHERE projectPath IS NOT NULL').map((row) => row.projectPath),
    };
  }

  /** What a change is about, as it is now. */
  function now({ kind, key, name, id }) {
    if (kind === 'row') return read(key);
    if (kind === 'field') {
      const row = read(key)?.value;
      return isObject(row) && Object.hasOwn(row, name) ? { value: row[name] } : null;
    }
    const row = db.prepare(`SELECT * FROM ${TABLES[kind]} WHERE id = ?`).get(id);
    return row ? { value: row } : null;
  }

  function put({ kind, key, name, id }, to) {
    if (kind === 'row') return write(key, to);
    if (kind === 'field') {
      const row = read(key)?.value;
      const next = Object.fromEntries(Object.entries(isObject(row) ? row : {}).filter(([one]) => one !== name));
      if (to) next[name] = to.value;
      return write(key, key !== 'global' && !Object.keys(next).length ? null : { value: next });
    }
    if (!to) return db.prepare(`DELETE FROM ${TABLES[kind]} WHERE id = ?`).run(id);
    const columns = db.prepare(`PRAGMA table_info(${TABLES[kind]})`).all().map((column) => column.name).filter((column) => Object.hasOwn(to.value, column));
    return db.prepare(`INSERT OR REPLACE INTO ${TABLES[kind]} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`).run(...columns.map((column) => to.value[column]));
  }

  /** about: { at, count, file }, for whoever asks what Undo would take back. */
  const carryWrite = writing((changes, about) => {
    const done = changes.map((change) => {
      const was = now(change);
      put(change, change.to);
      return { ...change, was, to: now(change) };
    });
    write(UNDO_KEY, { value: { ...about, done } });
    return done;
  });

  const carryUndoInfo = () => {
    const kept = read(UNDO_KEY)?.value;
    return isObject(kept) && Array.isArray(kept.done) ? { at: kept.at, count: kept.count, file: kept.file } : null;
  };

  const forCompare = (kind, one) => (kind === 'schedule' && one ? { value: { ...one.value, ...Object.fromEntries(RUNS.map((name) => [name, null])) } } : one);

  /** A task as it was, with its last run. One that is on again did not miss what passed while the import had it off. */
  const taskBack = (was, current) => ({
    ...was, ...Object.fromEntries(RUNS.map((name) => [name, current[name]])),
    ...(was.enabled && was.catchUp && !current.enabled ? { armedAt: new Date().toISOString() } : {}),
  });

  /** { back: the changes that were taken back, left: how many were changed again since }, or null when there is nothing. */
  const carryUndo = writing(() => {
    const kept = read(UNDO_KEY)?.value;
    if (!isObject(kept) || !Array.isArray(kept.done)) return null;
    const back = [];
    let left = 0;
    for (const change of [...kept.done].reverse()) {
      const current = now(change);
      if (!same(forCompare(change.kind, current), forCompare(change.kind, change.to))) { left++; continue; }
      const was = change.kind === 'schedule' && change.was && current ? { value: taskBack(change.was.value, current.value) } : change.was;
      put(change, was);
      back.push({ ...change, to: change.was });
    }
    drop(UNDO_KEY);
    return { back, left };
  });

  return { carryRows, carryWrite, carryUndo, carryUndoInfo };
}

module.exports = { settingsCarryStore, UNDO_KEY };
