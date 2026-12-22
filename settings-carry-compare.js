'use strict';
// settings-carry-compare.js: what a file (settings-carry-file.js) has that is not the same
// here, and what is written for the parts of it that the user ticks. Reads no disk and
// writes nothing: the changes go to carryWrite() of settings-carry-db.js.
//
// An import adds and changes. It deletes nothing: a prompt, a group or a star that only this
// computer has stays.

const { randomUUID } = require('crypto');
const { ACTIONS, resolveKeys, keyLabel } = require('./public/app-keys');
const { promptProjectKey, storedPromptText } = require('./public/prompt-text');
const { describeTiming } = require('./public/schedule-time');
const { samePathKey } = require('./public/worktree-groups');
const { cleanGroups, GROUPS_KEY } = require('./folder-groups');
const { STARS_KEY, createProjectStars } = require('./project-stars');
const { FOLDER_COLORS_KEY, createFolderColors } = require('./pin-colors');
const { COLORS } = require('./public/pin-colors');
const { FOLDER, SETTINGS, LOOKS, valueIn, written, taskRisks, taskOptions } = require('./settings-carry-rules');
const { fullDirs, pathsOf } = require('./settings-carry-file');

const ORDER_KEY = 'sidebarProjectOrder';
/** What is here by its key, each to be taken once: a file can have thousands, and two can have one name. */
function byKey(rows, keyOf) {
  const left = Map.groupBy(rows, keyOf);
  return {
    take(key, isIt = () => true) {
      const at = left.get(key)?.findIndex(isIt) ?? -1;
      return at < 0 ? null : left.get(key).splice(at, 1)[0];
    },
  };
}
const isObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
const lower = (text) => text.trim().toLowerCase();
/** The same whatever order the names stand in. */
const inOrder = (value) => JSON.stringify(value, (_key, one) => (isObject(one) ? Object.fromEntries(Object.entries(one).sort(([a], [b]) => (a < b ? -1 : 1))) : one));

/** Every folder that the file names, with where: { path, uses: ['2 saved prompts', ...] }. */
function foldersOf({ parts, platform }) {
  const found = new Map();
  const add = (path, use) => {
    const key = samePathKey(path);
    if (!found.has(key)) found.set(key, { path, uses: new Map() });
    const { uses } = found.get(key);
    uses.set(use, (uses.get(use) || 0) + 1);
  };
  const dirs = (text, use) => { for (const { full } of fullDirs(text, platform)) if (full) add(full, use); };
  for (const { folder } of parts.prompts || []) if (folder) add(folder, 'saved prompt');
  for (const group of parts.groups || []) for (const folder of group.folders) add(folder, 'group');
  for (const folder of parts.stars?.starred || []) add(folder, 'star');
  for (const folder of parts.stars?.order || []) add(folder, 'order');
  for (const { folder } of parts.stars?.colors || []) add(folder, 'color');
  for (const { folder, settings } of parts.folders || []) { add(folder, 'settings'); dirs(settings.addDirs, 'additional folder'); }
  dirs(parts.settings?.addDirs, 'additional folder');
  for (const task of parts.schedules || []) {
    add(task.project || task.folder, 'scheduled task');
    for (const own of Object.values(task.options)) dirs(own.addDirs, 'additional folder');
  }
  const PLURAL = { 'saved prompt': 'saved prompts', 'scheduled task': 'scheduled tasks' };
  return [...found.values()].map(({ path, uses }) => ({ path, uses: [...uses].map(([use, n]) => (PLURAL[use] && n > 1 ? `${n} ${PLURAL[use]}` : use)) }));
}

/**
 * here: { rows, defaults, mac, platform, shells: [id] }. map: samePathKey(path in the file) -> folder here.
 * Answers { items, same: { part: n }, aside: [{ part, name, why }] }. An item:
 *   { id, part, name, state: 'new' | 'changed', here, there, note, risk, write(draft) }
 */
function compareFile(file, map, { rows, defaults, mac, platform, shells = null }) {
  const { parts } = file;
  const items = [];
  const aside = [];
  const same = {};
  const isSame = (part) => { same[part] = (same[part] || 0) + 1; };
  const put = (part, id, item) => items.push({ id: `${part}:${id}`, part, state: 'changed', here: '', there: '', note: '', risk: '', ...item });
  const place = (path) => map.get(samePathKey(path)) || null;
  const nameOf = (path) => pathsOf(file.platform).basename(path);
  const noFolder = (path) => `there is no folder here for ${path}`;
  const settingsRow = (key) => (isObject(rows.settings[key]) ? rows.settings[key] : {});

  /** The same folders in the same sequence, whatever stands between them or behind them. */
  const sameDirs = (a, b) => {
    const keys = (text) => fullDirs(text, platform).map(({ dir, full }) => samePathKey(full || dir)).join('\n');
    return keys(a) === keys(b);
  };
  /** The folders of a text with commas, as they are here: { dirs, missing }. */
  const dirsHere = (text) => {
    const missing = [];
    const dirs = fullDirs(text, file.platform).flatMap(({ dir, full }) => {
      // One beside its folder: with the slashes of here. Windows takes both.
      if (!full) return [file.platform === 'win32' && platform !== 'win32' ? dir.replace(/\\/g, '/') : dir];
      if (place(full)) return [place(full)];
      missing.push(full);
      return [];
    });
    return { dirs: dirs.join(', '), missing };
  };

  /** Why the key that works everywhere cannot be this one here, or null: the rules of its field (public/from-anywhere.js). */
  const whyNoKey = (key) => {
    if (!mac && /(?:^|\+)(?:Cmd|Option)\+/.test(key)) return `this computer has no ${/Cmd\+/.test(key) ? 'Cmd' : 'Option'} key`;
    if (platform === 'win32' && /(?:^|\+)(?:Super|Cmd)\+/.test(key)) return 'Windows keeps the keys with the Windows key for itself';
    const same = (text) => text.toLowerCase().split('+').sort().join('+');
    const now = resolveKeys(rows.settings.appKeys, mac);
    const has = ACTIONS.find(({ id }) => same(keyLabel(parts.keys?.[id] ?? now.get(id), mac)) === same(key));
    return has ? `“${has.name}” of Switchboard has the key ${key}` : null;
  };

  /** The settings in one row, those of the app or of a folder. */
  const compareRow = (part, rules, values, key, { of = '', idOf = (name) => name, broader }) => {
    const row = settingsRow(key);
    for (const [name, inFile] of Object.entries(values)) {
      const rule = rules[name];
      const label = of + rule.label;
      let value = inFile;
      let note = '';
      if (name === 'addDirs') {
        const { dirs, missing } = dirsHere(inFile);
        if (missing.length) note = `Without ${missing.join(', ')}: no folder here.`;
        if (missing.length && !dirs) { aside.push({ part, name: label, why: noFolder(missing.join(', ')) }); continue; }
        value = dirs;
      }
      if (name === 'shellProfile' && value !== 'auto' && shells && !shells.includes(value)) { aside.push({ part, name: label, why: `the shell ${value} is not on this computer` }); continue; }
      const noKey = name === 'everywhereKey' && value && whyNoKey(value);
      if (noKey) { aside.push({ part, name: label, why: noKey }); continue; }
      const own = valueIn(rules, name, row);
      const usable = own !== undefined && rule.ok(own);
      const counts = usable ? own : broader(name);
      if (key === 'global' || usable ? counts === value || (name === 'addDirs' && sameDirs(counts, value)) : false) { isSame(part); continue; }
      const isDefault = key === 'global' && valueIn(rules, name, defaults) === value;
      put(part, idOf(name), {
        name: label, state: key === 'global' || usable ? 'changed' : 'new',
        here: usable || key === 'global' ? rule.say(counts) : `Global: ${rule.say(counts)}`, there: rule.say(value), note, risk: rule.risk?.(value, counts) || '',
        // What is the default is no value of its own, as with "Reset" in the settings.
        write: (draft) => { for (const [one, to] of Object.entries(written(rules, name, value))) draft.field(key, one, isDefault ? null : { value: to }); },
      });
    }
  };
  const globalValue = (rules) => (name) => {
    const own = valueIn(rules, name, settingsRow('global'));
    return own !== undefined && rules[name].ok(own) ? own : valueIn(rules, name, defaults);
  };
  if (parts.settings) compareRow('settings', SETTINGS, parts.settings, 'global', { broader: globalValue(SETTINGS) });
  if (parts.looks) compareRow('looks', LOOKS, parts.looks, 'global', { broader: globalValue(LOOKS) });

  if (parts.keys) {
    const now = resolveKeys(rows.settings.appKeys, mac);
    for (const [id, key] of Object.entries(parts.keys)) {
      const { name } = ACTIONS.find((one) => one.id === id);
      if (now.get(id) === key) { isSame('keys'); continue; }
      const has = key && ACTIONS.find((one) => one.id !== id && now.get(one.id) === key);
      put('keys', id, {
        name, here: keyLabel(now.get(id), mac) || 'No key', there: keyLabel(key, mac) || 'No key',
        note: has ? `“${has.name}” has this key here, and loses it.` : '', write: (draft) => { draft.keys.set(id, key); },
      });
    }
  }

  if (parts.prompts) {
    const keyOf = (one) => JSON.stringify([promptProjectKey(one.projectPath), one.name]);
    const left = byKey(rows.prompts, keyOf);
    const wanted = parts.prompts.map((prompt, i) => ({ ...prompt, i, projectPath: prompt.folder ? place(prompt.folder) : null }));
    const usable = wanted.filter((prompt) => {
      if (prompt.folder && !prompt.projectPath) aside.push({ part: 'prompts', name: prompt.name, why: noFolder(prompt.folder) });
      return !prompt.folder || prompt.projectPath;
    });
    // Those that are the same first: two can have one name.
    const rest = usable.filter((prompt) => {
      const twin = left.take(keyOf(prompt), (row) => row.text === prompt.text);
      if (twin) isSame('prompts');
      return !twin;
    });
    for (const { i, name, text, folder, projectPath } of rest) {
      const old = left.take(keyOf({ name, projectPath }));
      put('prompts', i, {
        name: folder ? `${name} (${nameOf(projectPath)})` : name, state: old ? 'changed' : 'new', here: old ? old.text : '', there: text,
        write: (draft) => draft.prompt(old ? { ...old, text, modified: draft.at } : { id: randomUUID(), projectPath, name, text, created: draft.at, modified: draft.at }),
      });
    }
  }

  if (parts.groups) {
    const groups = cleanGroups(rows.settings[GROUPS_KEY]);
    const has = (group, folder) => group.folders.some((own) => samePathKey(own) === samePathKey(folder));
    parts.groups.forEach(({ name, folders }, i) => {
      const missing = folders.filter((folder) => !place(folder));
      const here = [...new Map(folders.map(place).filter(Boolean).map((folder) => [samePathKey(folder), folder])).values()];
      if (missing.length) aside.push({ part: 'groups', name: here.length ? `${name}: ${missing.map(nameOf).join(', ')}` : name, why: noFolder(missing.join(', ')) });
      if (!here.length) return;
      const old = groups.find((group) => lower(group.name) === lower(name));
      const added = here.filter((folder) => !old || !has(old, folder));
      if (!added.length) { isSame('groups'); return; }
      const names = (list) => list.map((folder) => pathsOf(platform).basename(folder)).join(', ');
      const moved = added.flatMap((folder) => groups.filter((group) => group !== old && has(group, folder)).map((group) => `${names([folder])} leaves “${group.name}”.`));
      put('groups', i, {
        name, state: old ? 'changed' : 'new', here: old ? names(old.folders) : '', there: names([...(old?.folders || []), ...added]), note: moved.join(' '),
        write: (draft) => { draft.groups.push({ name, folders: here }); },
      });
    });
  }

  if (parts.stars) {
    const { starred, order, colors = [] } = parts.stars;
    const read = createProjectStars({ getSetting: () => rows.settings[STARS_KEY], platform });
    const stars = new Set(read.get().map(samePathKey));
    for (const [i, folder] of starred.entries()) {
      const here = place(folder);
      if (!here) aside.push({ part: 'stars', name: `Star: ${nameOf(folder)}`, why: noFolder(folder) });
      else if (stars.has(samePathKey(here))) isSame('stars');
      else put('stars', i, { name: `Star: ${pathsOf(platform).basename(here)}`, state: 'new', there: here, write: (draft) => { draft.stars.push(here); } });
    }
    const colorName = (id) => COLORS.find((color) => color.id === id).name;
    const painted = new Map(createFolderColors({ getSetting: () => rows.settings[FOLDER_COLORS_KEY], platform }).get().map(({ folder, color }) => [samePathKey(folder), color]));
    for (const [i, { folder, color }] of colors.entries()) {
      const here = place(folder);
      const own = here && painted.get(samePathKey(here));
      if (!here) aside.push({ part: 'stars', name: `Color: ${nameOf(folder)}`, why: noFolder(folder) });
      else if (own === color) isSame('stars');
      else put('stars', `color-${i}`, { name: `Color: ${pathsOf(platform).basename(here)}`, state: own ? 'changed' : 'new', here: own ? colorName(own) : '', there: colorName(color), write: (draft) => { draft.colors.push([here, color]); } });
    }
    const wanted = [...new Map(order.map(place).filter(Boolean).map((folder) => [samePathKey(folder), folder])).values()];
    const now = orderOf(rows.settings);
    const names = (list) => list.slice(0, 12).map((folder) => pathsOf(platform).basename(folder)).join(', ') + (list.length > 12 ? ', …' : '');
    const next = arranged(now, wanted, []);
    if (wanted.length < order.length) aside.push({ part: 'stars', name: 'Order of the folders', why: `${order.length - wanted.length} of ${order.length} folders are not here` });
    if (wanted.length > 1 && next.join('\n') === now.join('\n')) isSame('stars');
    else if (wanted.length > 1) put('stars', 'order', { name: 'Order of the folders', here: names(now), there: names(next), write: (draft) => { draft.order = wanted; } });
  }

  for (const [i, { folder, settings }] of (parts.folders || []).entries()) {
    const here = place(folder);
    if (!here) { aside.push({ part: 'folders', name: nameOf(folder), why: noFolder(folder) }); continue; }
    // As the row is spelled that is there.
    const key = Object.keys(rows.settings).find((one) => one.startsWith('project:') && samePathKey(one.slice(8)) === samePathKey(here)) || `project:${here}`;
    compareRow('folders', FOLDER, settings, key, { of: `${pathsOf(platform).basename(here)}: `, idOf: (name) => `${i}:${name}`, broader: globalValue(SETTINGS) });
  }

  if (parts.schedules) {
    const keyOf = (row) => JSON.stringify([lower(row.name), row.projectId || null, row.trackId || null, row.projectId ? '' : samePathKey(row.cwd || '')]);
    const left = byKey(rows.schedules, keyOf);
    for (const [i, task] of parts.schedules.entries()) {
      const root = task.project && place(task.project);
      const project = root && rows.projects.find((one) => samePathKey(one.root) === samePathKey(root));
      const track = project && task.track ? rows.tracks.find((one) => one.projectId === project.id && lower(one.name) === lower(task.track)) : null;
      const folder = place(task.folder) || root;
      if (!project && !folder) { aside.push({ part: 'schedules', name: task.name, why: noFolder(task.folder) }); continue; }
      const notes = [];
      if (task.project && !project) notes.push('Its project is not here: it becomes a task of the folder.');
      if (project && task.track && !track) notes.push(`The track “${task.track}” is not here: it goes to General.`);
      const options = {};
      for (const [cli, own] of Object.entries(task.options)) {
        options[cli] = { ...own };
        if (!own.addDirs) continue;
        const { dirs, missing } = dirsHere(own.addDirs);
        options[cli].addDirs = dirs;
        if (missing.length) notes.push(`Without ${missing.join(', ')}: no folder here.`);
      }
      const where = { projectId: project ? project.id : null, trackId: track ? track.id : null, cwd: project ? null : folder };
      const next = { name: task.name, ...where, prompt: task.prompt, atHour: null, atMinute: null, weekday: null, cron: null, ...task.timing, cli: task.cli, catchUp: task.catchUp ? 1 : 0 };
      const configOf = (row) => { try { const config = JSON.parse(row.sessionConfig || '{}'); return isObject(config) ? config : {}; } catch { return {}; } };
      const old = left.take(keyOf(next));
      // The file has the text as a saved prompt is kept: other line ends are no change that switches a task off.
      const isText = !!old && storedPromptText(old.prompt).trim() === next.prompt;
      if (isText && Object.keys(next).every((name) => name === 'name' || name === 'cwd' || name === 'prompt' || (old[name] ?? null) === (next[name] ?? null)) && inOrder(configOf(old)) === inOrder(options)) { isSame('schedules'); continue; }
      const say = (row, config) => [`${describeTiming(row)}: ${row.prompt}`, ...taskOptions(config), ...(row.catchUp ? ['Runs later what it missed'] : [])].join('\n');
      if (old?.enabled) notes.push('It is on here, and is switched off.');
      put('schedules', i, {
        name: `${task.name} (${project ? project.name : pathsOf(platform).basename(folder)})`, state: old ? 'changed' : 'new', here: old ? say(old, configOf(old)) : '', there: say(next, options),
        note: notes.join(' '), risk: taskRisks(options).join(' '),
        // Off, whatever the file says: nothing runs here until somebody has looked at it.
        write: (draft) => draft.schedule({
          ...(old || { id: randomUUID(), sourceFile: null, lastRunAt: null, lastSessionId: null, armedAt: null, created: draft.at }),
          ...next, ...(old ? { cwd: old.cwd } : {}), enabled: 0, sessionConfig: JSON.stringify(options),
        }),
      });
    }
  }
  return { items, same, aside };
}

const orderOf = (settings) => (settings[ORDER_KEY]?.v === 1 && Array.isArray(settings[ORDER_KEY].order) ? settings[ORDER_KEY].order.filter((one) => typeof one === 'string' && one) : []);

/** The order with the wanted folders in their sequence, each other one in its place, and every group together. */
function arranged(order, wanted, groups) {
  const keys = new Set(wanted.map(samePathKey));
  // On Windows the order can have one folder in two spellings (project-order.js): the first one moves, the other stays.
  const known = new Map();
  for (const folder of order) if (!known.has(samePathKey(folder))) known.set(samePathKey(folder), folder);
  const next = wanted.map((folder) => known.get(samePathKey(folder)) || folder);
  const moves = (folder) => keys.has(samePathKey(folder)) && (known.get(samePathKey(folder)) ?? folder) === folder;
  const all = [...order, ...next.filter((folder) => !known.has(samePathKey(folder)))].map((folder) => (moves(folder) ? next.shift() : folder));
  const done = new Set();
  return all.flatMap((folder) => {
    if (done.has(folder)) return [];
    const group = groups.find((one) => one.folders.some((own) => samePathKey(own) === samePathKey(folder)));
    const together = group ? all.filter((one) => group.folders.some((own) => samePathKey(own) === samePathKey(one))) : [folder];
    for (const one of together) done.add(one);
    return together;
  });
}

/** The changes for carryWrite(), for these items. */
function changesFor(items, { rows, mac, platform, at = new Date().toISOString() }) {
  const changes = [];
  let place = Math.max(-1, ...rows.prompts.map((row) => row.sortOrder)) + 1;
  const draft = {
    at, keys: new Map(), groups: [], stars: [], colors: [], order: null,
    field: (key, name, to) => changes.push({ kind: 'field', key, name, to }),
    prompt: (row) => changes.push({ kind: 'prompt', id: row.id, to: { value: { sortOrder: row.sortOrder ?? place++, ...row } } }),
    schedule: (row) => changes.push({ kind: 'schedule', id: row.id, to: { value: row } }),
  };
  for (const item of items) item.write(draft);
  const row = (key, before, value) => { if (JSON.stringify(before) !== JSON.stringify(value)) changes.push({ kind: 'row', key, to: { value } }); };

  if (draft.keys.size) {
    const before = isObject(rows.settings.appKeys) ? rows.settings.appKeys : {};
    const [now, normal] = [resolveKeys(before, mac), resolveKeys({}, mac)];
    const taken = new Set([...draft.keys.values()].filter(Boolean));
    const next = Object.entries(before).filter(([id]) => !draft.keys.has(id));
    // Whoever had one of the keys here has none, and not whichever comes first in the list.
    for (const [id, key] of now) if (!draft.keys.has(id) && taken.has(key)) next.push([id, '']);
    for (const [id, key] of draft.keys) if (key !== normal.get(id)) next.push([id, key]);
    row('appKeys', before, Object.fromEntries(next));
  }
  let groups = cleanGroups(rows.settings[GROUPS_KEY]);
  for (const { name, folders } of draft.groups) {
    const keys = new Set(folders.map(samePathKey));
    let target = groups.find((group) => lower(group.name) === lower(name));
    if (!target) groups.push(target = { id: randomUUID().slice(0, 8), name, folders: [], folded: false });
    const had = new Set(target.folders.map(samePathKey));
    for (const group of groups) if (group !== target) group.folders = group.folders.filter((folder) => !keys.has(samePathKey(folder)));
    target.folders.push(...folders.filter((folder) => !had.has(samePathKey(folder))));
  }
  groups = groups.filter((group) => group.folders.length);
  if (draft.groups.length) row(GROUPS_KEY, rows.settings[GROUPS_KEY], { v: 1, groups });
  if (draft.groups.length || draft.order) {
    const now = orderOf(rows.settings);
    const known = new Set(now.map(samePathKey));
    // A folder of a group that has no place yet gets one, or the group would not stand together.
    const added = groups.flatMap((group) => group.folders).filter((folder) => !known.has(samePathKey(folder)));
    row(ORDER_KEY, rows.settings[ORDER_KEY], { v: 1, order: arranged([...now, ...added], draft.order || [], groups) });
  }
  if (draft.stars.length) {
    let list = rows.settings[STARS_KEY];
    const stars = createProjectStars({ getSetting: () => list, setSetting: (_key, value) => { list = value; }, broadcast() {}, platform });
    for (const folder of draft.stars) stars.set(folder, true);
    row(STARS_KEY, rows.settings[STARS_KEY], list);
  }
  if (draft.colors.length) {
    let list = rows.settings[FOLDER_COLORS_KEY];
    const colors = createFolderColors({ getSetting: () => list, setSetting: (_key, value) => { list = value; }, broadcast() {}, platform });
    for (const [folder, color] of draft.colors) colors.set(folder, color);
    row(FOLDER_COLORS_KEY, rows.settings[FOLDER_COLORS_KEY], list);
  }
  return changes;
}

module.exports = { foldersOf, compareFile, changesFor, arranged };
