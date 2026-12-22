'use strict';
// settings-carry-file.js: the file that settings-carry.js writes and reads. JSON, made to be
// read by a person as well:
//
//   { "app": "Switchboard", "kind": "settings", "version": 1, "platform": "win32", ...,
//     "settings": {}, "looks": {}, "keys": {}, "prompts": [], "groups": [],
//     "stars": { "starred": [], "order": [], "colors": [] }, "folders": [], "schedules": [] }
//
// A part that was not chosen is not in it. What is read is untrusted: only names that are
// known are taken, one by one. Something wrong with the file itself refuses all of it; a
// single value that cannot be used is left out and named.

const path = require('path');
const { ACTIONS, isKey } = require('./public/app-keys');
const { LIMITS, storedPromptText } = require('./public/prompt-text');
const { hideSecrets } = require('./hide-secrets');
const { cleanGroups, NAME_MAX } = require('./folder-groups');
const { cleanFolderColors, FOLDER_COLORS_KEY } = require('./pin-colors');
const { cleanColor } = require('./public/pin-colors');
const { VERSION, PARTS, UNSEEN, FOLDER, SETTINGS, LOOKS, isLine, listOf, valueIn, whyKept } = require('./settings-carry-rules');

const APP = 'Switchboard';
const KIND = 'settings';
const MAX_BYTES = 10 * 1024 * 1024;
const MOST = 5000;      // entries of one list
const DEEPEST = 20;
const NAMES_OF_OBJECTS = new Set(['__proto__', 'constructor', 'prototype']);

/** An error whose text the user may read as it is. */
class Refusal extends Error {}

const isObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
const NAME_OF = Object.fromEntries(PARTS.map((part) => [part.id, part.name]));

/** The rules of paths where the file was made. */
const pathsOf = (platform) => (platform === 'win32' ? path.win32 : path.posix);
/** A full path of a folder, in one spelling, or null. */
function folderPath(value, platform) {
  if (!isLine(value, 2000) || !value) return null;
  const paths = pathsOf(platform);
  // "\work" is on whatever drive is the current one.
  if (platform === 'win32' ? !/^(?:[a-z]:[\\/]|\\\\[^\\/?.])/i.test(value) : !value.startsWith('/')) return null;
  const whole = paths.normalize(value);
  return whole.length > paths.parse(whole).root.length ? whole.replace(platform === 'win32' ? /[\\/]+$/ : /\/+$/, '') : null;
}

// --- Writing ---

/**
 * rows: carryRows() of settings-carry-db.js. parts: the ids that go in.
 * Answers { file, counts: { part: n }, leftOut: [{ part, name, why }] }. A name is shown, so it is without what looks like a secret.
 */
function buildFile(rows, { defaults, parts, platform, appVersion, now = new Date() }) {
  const file = { app: APP, kind: KIND, version: VERSION, made: now.toISOString(), madeBy: appVersion, platform };
  const counts = {};
  const leftOut = [];
  const row = (key) => (isObject(rows.settings[key]) ? rows.settings[key] : {});
  let part;
  /** Whether one of the texts has to stay here; it is noted then. */
  const stays = (name, texts, options) => {
    const why = texts.map((text) => whyKept(text, options)).find(Boolean);
    if (why) leftOut.push({ part, name: hideSecrets(name), why });
    return !!why;
  };
  const byRules = (rules, valueOf, of = '') => Object.fromEntries(Object.keys(rules).flatMap((name) => {
    const value = valueOf(name);
    if (value === undefined) return [];
    if (!rules[name].ok(value)) {
      leftOut.push({ part, name: hideSecrets(of + rules[name].label), why: 'its value is damaged' });
      return [];
    }
    if (typeof value === 'string' && stays(of + rules[name].label, [value], { command: name === 'preLaunchCmd' })) return [];
    return [[name, value]];
  }));
  // A default counts as well: on the other computer it may have been changed.
  const ofAll = (rules) => byRules(rules, (name) => {
    const own = valueIn(rules, name, row('global'));
    return own !== undefined && rules[name].ok(own) ? own : valueIn(rules, name, defaults);
  });
  const folders = (list) => (Array.isArray(list) ? list : []).filter((folder) => folderPath(folder, platform) && !stays(folder, [folder]));

  const make = {
    settings: () => ofAll(SETTINGS),
    looks: () => ofAll(LOOKS),
    keys: () => Object.fromEntries(ACTIONS.filter(({ id }) => Object.hasOwn(row('appKeys'), id) && (row('appKeys')[id] === '' || isKey(row('appKeys')[id]))).map(({ id }) => [id, row('appKeys')[id]])),
    prompts: () => rows.prompts.filter((one) => !stays(one.name, [one.name, one.text, one.projectPath || '']))
      .map(({ name, text, projectPath }) => ({ name, ...(projectPath ? { folder: projectPath } : {}), text })),
    groups: () => cleanGroups(rows.settings.folderGroups).filter((group) => !stays(group.name, [group.name]))
      .map((group) => ({ name: group.name, folders: folders(group.folders) })).filter((group) => group.folders.length),
    stars: () => ({ starred: folders(rows.settings.starredProjects), order: folders(rows.settings.sidebarProjectOrder?.order),
      colors: cleanFolderColors(rows.settings[FOLDER_COLORS_KEY]).filter(({ folder }) => folders([folder]).length) }),
    folders: () => Object.keys(rows.settings).filter((key) => key.startsWith('project:')).sort().flatMap((key) => {
      const folder = key.slice('project:'.length);
      if (!folders([folder]).length) return [];
      const settings = byRules(FOLDER, (name) => valueIn(FOLDER, name, row(key)), `${folder}: `);
      return Object.keys(settings).length ? [{ folder, settings }] : [];
    }),
    schedules: () => rows.schedules.flatMap((task) => {
      if (task.sourceFile) {
        leftOut.push({ part, name: hideSecrets(task.name), why: 'it comes from a file in its folder, which goes along with the folder' });
        return [];
      }
      let options = {};
      try { options = JSON.parse(task.sessionConfig || '{}'); } catch { /* as one without */ }
      const texts = Object.values(isObject(options) ? options : {}).flatMap((own) => (isObject(own) ? Object.values(own) : [])).filter((value) => typeof value === 'string');
      const commands = Object.values(isObject(options) ? options : {}).map((own) => own?.preLaunchCmd).filter((value) => typeof value === 'string');
      const project = rows.projects.find((one) => one.id === task.projectId);
      const track = project && rows.tracks.find((one) => one.id === task.trackId && one.projectId === project.id);
      const folder = project ? track?.cwd || project.defaultCwd || project.root : task.cwd;
      if (!folderPath(folder, platform)) return [];
      if (stays(task.name, [task.name, task.prompt, folder, project?.root || '', track?.name || '', ...texts]) || stays(task.name, commands, { command: true })) return [];
      const time = Object.fromEntries(['every', 'atHour', 'atMinute', 'weekday', 'cron'].filter((name) => task[name] !== null && task[name] !== undefined).map((name) => [name, task[name]]));
      return [{
        name: task.name, folder, ...(project ? { project: project.root, ...(track ? { track: track.name } : {}) } : {}),
        ...time, ...(task.cli ? { cli: task.cli } : {}), catchUp: !!task.catchUp, prompt: task.prompt, options,
      }];
    }),
  };
  for (const { id } of PARTS) {
    if (!parts.includes(id)) continue;
    part = id;
    const made = make[id]();
    file[id] = made;
    counts[id] = id === 'stars' ? new Set([...made.starred, ...made.order, ...made.colors.map(({ folder }) => folder)]).size : Object.keys(made).length;
  }
  return { file, counts, leftOut };
}

// --- Reading ---

/** Refuses names that mean something to every object, and a file made to be deep. No recursion: it could be very deep. */
function checkNames(whole) {
  const left = [[whole, 1]];
  while (left.length) {
    const [value, depth] = left.pop();
    if (!value || typeof value !== 'object') continue;
    if (depth > DEEPEST) throw new Refusal('This is no settings file of Switchboard: it is nested too deep. Nothing was changed.');
    for (const name of Object.keys(value)) {
      if (NAMES_OF_OBJECTS.has(name)) throw new Refusal(`The file has the name "${name}" in it, which no settings file has. It may have been made to do harm. Nothing was changed.`);
      left.push([value[name], depth + 1]);
    }
  }
}

/**
 * The text of a file as { platform, made, madeBy, parts, unusable: [{ part, name, why }] }, or throws a Refusal.
 * tasks: { normalizeScheduleTiming, normalizeScheduleConfig } of projects.js.
 */
function readFile(text, { tasks, mac = process.platform === 'darwin' }) {
  let whole;
  try { whole = JSON.parse(String(text).replace(/^\ufeff/, '')); } catch {
    throw new Refusal('This file is broken or no settings file: it cannot be read as JSON. Nothing was changed.');
  }
  if (!isObject(whole) || whole.app !== APP || whole.kind !== KIND) throw new Refusal('This is no settings file of Switchboard. Choose one that was made with “Export…”.');
  if (!Number.isInteger(whole.version) || whole.version < 1) throw new Refusal('This file is broken: it does not say which version it is. Nothing was changed.');
  if (whole.version > VERSION) throw new Refusal(`This file is from a newer Switchboard${isLine(whole.madeBy, 40) && whole.madeBy ? ` (${whole.madeBy})` : ''}. Update Switchboard here first. Nothing was changed.`);
  checkNames(whole);

  const wrong = (id) => new Refusal(`This file is broken: “${NAME_OF[id]}” in it is not what it has to be. Nothing was changed.`);
  const platform = typeof whole.platform === 'string' ? whole.platform : '';
  if (!['win32', 'darwin', 'linux'].includes(platform)) throw new Refusal('This file is broken: it does not say which system it is from. Nothing was changed.');
  const unusable = [];
  const shown = (name) => (typeof name === 'string' && name.trim() ? name.replace(new RegExp(UNSEEN.source, 'gu'), ' ').trim().slice(0, 80) : 'One without a name');
  const cannot = (part, name, why) => { unusable.push({ part, name: shown(name), why }); return []; };
  const list = (id, value) => {
    if (!Array.isArray(value)) throw wrong(id);
    if (value.length > MOST) throw new Refusal(`This file has ${value.length} entries in “${NAME_OF[id]}”. ${MOST} is the most. Nothing was changed.`);
    return value;
  };
  const object = (id, value) => {
    if (!isObject(value)) throw wrong(id);
    if (Object.keys(value).length > MOST) throw new Refusal(`This file has more than ${MOST} names in “${NAME_OF[id]}”. Nothing was changed.`);
    return value;
  };
  const each = (id) => list(id, whole[id]).map((one) => object(id, one));
  const byRules = (part, rules, values, of = '') => Object.fromEntries(Object.entries(values).flatMap(([name, value]) => {
    if (!Object.hasOwn(rules, name)) return cannot(part, of + name, 'this Switchboard does not know it');
    return rules[name].ok(value) ? [[name, value]] : cannot(part, of + rules[name].label, 'its value cannot be used');
  }));
  let named = 0; // in all lists together: each of a thousand groups can have thousands
  const folders = (part, values) => list(part, values).flatMap((folder) => {
    if (++named > MOST * 2) throw new Refusal(`This file names more than ${MOST * 2} folders in its lists. Nothing was changed.`);
    const own = folderPath(folder, platform);
    return own ? [own] : cannot(part, folder, 'it is not the full path of a folder');
  });

  const read = {
    settings: () => byRules('settings', SETTINGS, object('settings', whole.settings)),
    looks: () => byRules('looks', LOOKS, object('looks', whole.looks)),
    keys: () => {
      const taken = new Set();
      return Object.fromEntries(Object.entries(object('keys', whole.keys)).flatMap(([id, key]) => {
        const action = ACTIONS.find((one) => one.id === id);
        if (!action) return cannot('keys', id, 'this Switchboard has no such action');
        if (key !== '' && !isKey(key)) return cannot('keys', action.name, 'it is not a key that can be set');
        if (!mac && /(?:^|\+)Meta\+/.test(key)) return cannot('keys', action.name, 'this computer has no Cmd key');
        if (key && taken.has(key)) return cannot('keys', action.name, 'its key is in the file twice');
        taken.add(key);
        return [[id, key]];
      }));
    },
    prompts: () => each('prompts').flatMap(({ name, folder, text }) => {
      const clean = { name: storedPromptText(typeof name === 'string' ? name : '').replace(/\s+/g, ' ').trim(), text: typeof text === 'string' ? storedPromptText(text) : '', folder: null };
      if (!clean.name || clean.name.length > LIMITS.name) return cannot('prompts', name, 'its name is missing or too long');
      if (!clean.text.trim() || clean.text.length > LIMITS.text) return cannot('prompts', name, 'its text is missing or too long');
      if (folder !== undefined && folder !== null && !(clean.folder = folderPath(folder, platform))) return cannot('prompts', name, 'its folder is not a full path');
      return [clean];
    }),
    groups: () => each('groups').flatMap((group) => {
      const own = folders('groups', group.folders);
      const [clean] = cleanGroups({ v: 1, groups: [{ id: 'x', name: group.name, folders: own }] });
      return clean && isLine(group.name, NAME_MAX * 4) ? [{ name: clean.name, folders: clean.folders }] : cannot('groups', group.name, 'it has no name or no folder');
    }),
    stars: () => {
      // A file from before the colors has none.
      const { starred, order, colors = [] } = object('stars', whole.stars);
      return {
        starred: folders('stars', starred), order: folders('stars', order),
        colors: list('stars', colors).map((one) => object('stars', one)).flatMap(({ folder, color }) => {
          const [own] = folders('stars', [folder]);
          if (!own) return [];
          return cleanColor(color) ? [{ folder: own, color }] : cannot('stars', folder, 'this Switchboard does not know its color');
        }),
      };
    },
    folders: () => each('folders').flatMap(({ folder, settings }) => {
      const own = folderPath(folder, platform);
      if (!own) return cannot('folders', folder, 'it is not the full path of a folder');
      return [{ folder: own, settings: byRules('folders', FOLDER, object('folders', settings), `${pathsOf(platform).basename(own)}: `) }];
    }),
    schedules: () => each('schedules').flatMap((task) => {
      const name = isLine(task.name, 500) ? task.name.trim() : '';
      const prompt = typeof task.prompt === 'string' ? storedPromptText(task.prompt).trim() : '';
      if (!name) return cannot('schedules', task.name, 'its name is missing or too long');
      if (!prompt || prompt.length > LIMITS.text) return cannot('schedules', name, 'what it is to do is missing or too long');
      const folder = folderPath(task.folder, platform);
      const project = task.project === undefined ? null : folderPath(task.project, platform);
      if (!folder || (task.project !== undefined && !project)) return cannot('schedules', name, 'its folder is not a full path');
      const { timing, error } = tasks.normalizeScheduleTiming({ every: task.every, atHour: task.atHour, atMinute: task.atMinute, weekday: task.weekday, cron: task.cron });
      if (error) return cannot('schedules', name, 'its time cannot be used');
      const { config, error: bad } = tasks.normalizeScheduleConfig(task.options === undefined ? {} : task.options);
      if (bad || (task.cli !== undefined && (typeof task.cli !== 'string' || !Object.hasOwn({ claude: 1 }, task.cli)))) return cannot('schedules', name, 'its options cannot be used');
      if (Object.values(config).flatMap(Object.values).some((value) => typeof value === 'string' && UNSEEN.test(value.replace(/[\n\t]/g, '')))) return cannot('schedules', name, 'its options have characters that cannot be seen');
      return [{ name, prompt, folder, project, track: project && isLine(task.track, 500) ? task.track : null, timing, cli: task.cli || null, catchUp: task.catchUp === true, options: config }];
    }),
  };
  const parts = {};
  for (const { id } of PARTS) if (Object.hasOwn(whole, id)) parts[id] = read[id]();
  if (!Object.keys(parts).length) throw new Refusal('This file has no settings in it. Nothing was changed.');
  const made = new Date(typeof whole.made === 'string' ? whole.made : NaN);
  return { platform, made: Number.isNaN(made.getTime()) ? null : made.toISOString(), madeBy: isLine(whole.madeBy, 40) ? whole.madeBy : '', parts, unusable };
}

/** Folders of the options and the settings that name several; "../lib" is beside whatever folder it is used in. */
const fullDirs = (dirs, platform) => listOf(dirs).map((dir) => ({ dir, full: folderPath(dir, platform) }));

module.exports = { buildFile, readFile, folderPath, pathsOf, fullDirs, Refusal, MAX_BYTES };
