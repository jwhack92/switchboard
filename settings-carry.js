'use strict';
// settings-carry.js: settings, keys, saved prompts, groups and the rest go to another
// computer in one file, and come from one ("Another computer" in the settings;
// public/settings-carry.js is its page). One channel, 'settings-carry', with the action as
// its first word:
//
//   'contents'                      what an export would have in it: { parts, never }
//   'export', parts                 asks where, and writes the file
//   'open'                          asks which file, reads it, and compares it with what is here
//   'compare', token, folders       the same file again, with folders: { path in the file: folder here or '' }
//   'import', token, folders, ids, seen   writes the ticked parts. seen: `state` of the comparison on screen
//   'close', token                  the file is not needed any more
//   'undo-info', 'undo'             what the last import was, and back to before it
//
// The file is read once: what is shown is what is written, whatever becomes of the file meanwhile.
//
//   settings-carry-rules.js    what may go, what a value may be, what takes away a protection
//   settings-carry-file.js     the file, written and read
//   settings-carry-folders.js  where its folders are here
//   settings-carry-compare.js  what is different, and the changes for what is ticked
//   settings-carry-db.js       the transaction, and Undo

const fs = require('fs');
const path = require('path');
const { createHash, randomUUID } = require('crypto');
const unfinished = require('./unfinished');
const { samePathKey } = require('./public/worktree-groups');
const { cleanGroups, GROUPS_KEY } = require('./folder-groups');
const { STARS_KEY } = require('./project-stars');
const { FOLDER_COLORS_KEY, cleanFolderColors } = require('./pin-colors');
const { PARTS, NEVER } = require('./settings-carry-rules');
const { buildFile, readFile, Refusal, MAX_BYTES } = require('./settings-carry-file');
const { foldersOf, compareFile, changesFor } = require('./settings-carry-compare');
const { guessFolders, isFolder } = require('./settings-carry-folders');
const { tryWhileHeld } = require('./write-whole');

const FILTERS = [{ name: 'Settings of Switchboard', extensions: ['json'] }];
const megabytes = (bytes) => Math.max(1, Math.round(bytes / 1024 / 1024));

/** The text of a file the user chose. Never more than MAX_BYTES of it are read, also when it grows meanwhile. */
async function readText(file, fsp = fs.promises) {
  const handle = await fsp.open(file, 'r');
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new Refusal('This is not a file.');
    if (stat.size > MAX_BYTES) throw new Refusal(`This file has ${megabytes(stat.size)} MB. A settings file has at most ${megabytes(MAX_BYTES)} MB. Nothing was read.`);
    const buffer = Buffer.alloc(stat.size);
    let at = 0;
    for (let n = 1; n && at < buffer.length; at += n) ({ bytesRead: n } = await handle.read(buffer, at, buffer.length - at, at));
    return buffer.toString('utf8', 0, at);
  } finally { await handle.close(); }
}

/** Whole or not at all: a file that was there stays until the new one is. */
async function writeText(file, text, fsp = fs.promises) {
  const made = `${file}.${process.pid}.tmp`;
  const end = unfinished.begin([path.resolve(made)]);
  try {
    await fsp.writeFile(made, text);
    await tryWhileHeld(() => fsp.rename(made, file));
  } catch (err) {
    await fsp.unlink(made).catch(() => {});
    throw err;
  } finally { end(); }
}

/**
 * store: { carryRows, carryWrite, carryUndo, carryUndoInfo }; tasks: projects.js; shells(): the shells of this computer
 * fsp: that of folder-access.js, which does not wait for a drive that is silent
 * scratch: its folder here; globalSettingsSaved(now, all) and listsChanged() of main.js
 */
function registerSettingsCarry({ ipcMain, dialog, registry, log, defaults, appVersion, scratch, store, tasks, shells, globalSettingsSaved, listsChanged, fsp = fs.promises, platform = process.platform }) {
  const mac = platform === 'darwin';
  const open = new Map(); // token -> { file, name, sender, folders, map }
  const watched = new Set(); // the pages whose end is waited for

  const build = (parts, rows = store.carryRows()) => buildFile(rows, { defaults, parts, platform, appVersion });

  function contents() {
    const { file, counts, leftOut } = build(PARTS.map((part) => part.id));
    // Those of the app have a path only when the user typed one: more folders, or a command by its path.
    const { addDirs, preLaunchCmd } = file.settings;
    const paths = !!addDirs || /(?:^|[\s"'=])(?:[a-z]:)?[\\/~]/i.test(preLaunchCmd || '');
    return { parts: PARTS.map((part) => ({ ...part, paths: part.id === 'settings' ? paths : !!part.paths, count: counts[part.id], leftOut: leftOut.filter((one) => one.part === part.id) })), never: NEVER };
  }

  async function exportFile(event, parts) {
    const chosen = PARTS.filter(({ id }) => Array.isArray(parts) && parts.includes(id)).map(({ id }) => id);
    if (!chosen.length) throw new Refusal('Choose at least one part.');
    const { canceled, filePath } = await dialog.showSaveDialog(registry.windowOf(event), { title: 'Export settings', defaultPath: 'switchboard-settings.json', filters: FILTERS });
    if (canceled || !filePath) return { canceled: true };
    const text = JSON.stringify(build(chosen).file, null, 2) + '\n';
    if (Buffer.byteLength(text) > MAX_BYTES) throw new Refusal(`The file would be larger than ${megabytes(MAX_BYTES)} MB, and could not be read again. Leave out the saved prompts: they have an export of their own.`);
    await writeText(filePath, text);
    return { file: filePath, name: path.basename(filePath) };
  }

  /** The folders that Switchboard has here. */
  function knownFolders(rows) {
    const { settings } = rows;
    const all = [
      ...(Array.isArray(settings.sidebarProjectOrder?.order) ? settings.sidebarProjectOrder.order : []), ...rows.folders,
      ...rows.projects.flatMap((project) => [project.root, project.defaultCwd]), ...rows.schedules.map((task) => task.cwd),
      ...Object.keys(settings).filter((key) => key.startsWith('project:')).map((key) => key.slice(8)), scratch,
    ];
    return all.filter((folder) => typeof folder === 'string' && path.isAbsolute(folder));
  }

  function compared(one, rows, shellIds) {
    const { items, same, aside } = compareFile(one.file, one.map, { rows, defaults, mac, platform, shells: shellIds });
    const shown = items.map(({ write, ...item }) => item);
    return {
      items, answer: {
        items: shown, same, aside: [...one.file.unusable, ...aside],
        // Of what is on screen: what changes here meanwhile changes it.
        state: createHash('sha256').update(JSON.stringify([shown, same])).digest('hex'),
      },
    };
  }
  const shellIds = async () => (await shells().catch(() => [])).map((shell) => shell.id);

  const about = (one, answer) => ({
    token: one.token, name: one.name, made: one.file.made, madeBy: one.file.madeBy, platform: one.file.platform, parts: PARTS.filter(({ id }) => one.file.parts[id]),
    folders: one.folders.map((folder) => ({ ...folder, here: one.map.get(samePathKey(folder.path)) || '' })), ...answer,
  });

  async function openFile(event) {
    const { canceled, filePaths } = await dialog.showOpenDialog(registry.windowOf(event), { title: 'Import settings', properties: ['openFile'], filters: FILTERS });
    if (canceled || !filePaths.length) return { canceled: true };
    const file = readFile(await readText(filePaths[0], fsp), { tasks, mac });
    const folders = foldersOf(file);
    const guesses = await guessFolders(folders.map((folder) => folder.path), { from: file.platform, known: knownFolders(store.carryRows()), platform, fsp });
    const one = {
      token: randomUUID(), sender: event.sender.id, name: path.basename(filePaths[0]), file,
      folders: folders.map((folder) => ({ ...folder, how: guesses.get(samePathKey(folder.path))?.how || null })),
      map: new Map([...guesses].map(([key, { here }]) => [key, here])),
    };
    // One file at a time in a window: that of a page that was loaded again is gone too.
    for (const [token, other] of open) if (other.sender === one.sender) open.delete(token);
    open.set(one.token, one);
    if (!watched.has(one.sender)) {
      watched.add(one.sender);
      event.sender.once('destroyed', () => {
        watched.delete(one.sender);
        for (const [token, other] of open) if (other.sender === one.sender) open.delete(token);
      });
    }
    return about(one, compared(one, store.carryRows(), await shellIds()).answer);
  }

  function opened(event, token) {
    const one = open.get(token);
    if (!one || one.sender !== event.sender.id) throw new Refusal('This file is not open any more. Choose it again.');
    return one;
  }

  /** The folders as the user has them now. Answers what is wrong: { path in the file: why }. */
  async function placeFolders(one, folders) {
    const wrong = {};
    const next = new Map();
    await Promise.all(one.folders.map(async ({ path: from }) => {
      const typed = folders && Object.hasOwn(folders, from) && typeof folders[from] === 'string' ? folders[from].trim() : '';
      if (!typed) return;
      // The user chose this one, so it may be on a server.
      const known = one.map.get(samePathKey(from));
      if (!path.isAbsolute(typed)) wrong[from] = 'Type the full path of a folder.';
      else if (typed !== known) {
        const isThere = await isFolder(typed, fsp);
        if (isThere) next.set(samePathKey(from), path.resolve(typed));
        else wrong[from] = isThere === null ? 'This folder has not answered yet. Try it again in a moment.' : 'There is no folder at this path.';
      } else next.set(samePathKey(from), typed === known ? known : path.resolve(typed));
    }));
    one.map = next;
    return wrong;
  }

  async function compare(event, token, folders) {
    const one = opened(event, token);
    const wrong = await placeFolders(one, folders);
    return { ...about(one, compared(one, store.carryRows(), await shellIds()).answer), wrong };
  }

  async function importFile(event, token, folders, ids, seen) {
    const one = opened(event, token);
    const wrong = await placeFolders(one, folders);
    const shellsHere = await shellIds();
    // From here on nothing waits: what is compared is what is written over.
    const rows = store.carryRows();
    const { items, answer } = compared(one, rows, shellsHere);
    if (Object.keys(wrong).length || answer.state !== seen) return { ...about(one, answer), wrong, changed: true };
    const chosen = items.filter((item) => Array.isArray(ids) && ids.includes(item.id));
    if (!chosen.length) throw new Refusal('Nothing is ticked.');
    const done = store.carryWrite(changesFor(chosen, { rows, mac, platform }), { at: new Date().toISOString(), count: chosen.length, file: one.name });
    open.delete(token);
    log.info(`[settings-carry] imported ${chosen.length} of ${items.length}`);
    tell(done);
    return { imported: chosen.length, tasks: chosen.filter((item) => item.part === 'schedules').length };
  }

  /** Every window hears of what was written, as if each had been changed by hand. It is written: a failure here is no failure of the import. */
  function tell(changes) {
    const attempt = (run) => { try { run(); } catch (err) { log.error('[settings-carry] the windows were not told', err); } };
    let settings;
    attempt(() => { ({ settings } = store.carryRows()); });
    if (!settings) return;
    const wrote = (key) => changes.some((change) => change.key === key);
    const now = Object.fromEntries(changes.filter((change) => change.key === 'global').map(({ name, to }) => [name, to ? to.value : defaults[name]]));
    if (Object.keys(now).length) attempt(() => globalSettingsSaved(now, settings.global || {}));
    for (const key of new Set(changes.map((change) => change.key).filter((key) => key?.startsWith('project:')))) {
      const mine = changes.filter((change) => change.key === key && change.kind === 'field');
      attempt(() => registry.broadcast('folder-settings-changed', key, Object.fromEntries(mine.filter(({ to }) => to).map(({ name, to }) => [name, to.value])), mine.filter(({ to }) => !to).map(({ name }) => name)));
    }
    if (wrote('appKeys')) attempt(() => registry.broadcast('app-keys-changed', settings.appKeys || {}));
    if (wrote('sidebarProjectOrder')) attempt(() => registry.broadcast('project-order', settings.sidebarProjectOrder?.order || []));
    if (wrote(STARS_KEY)) attempt(() => registry.broadcast('project-stars', settings[STARS_KEY] || []));
    if (wrote(FOLDER_COLORS_KEY)) attempt(() => registry.broadcast('folder-colors', cleanFolderColors(settings[FOLDER_COLORS_KEY])));
    if (wrote(GROUPS_KEY)) attempt(() => registry.broadcast('folder-groups', cleanGroups(settings[GROUPS_KEY])));
    if (changes.some((change) => change.kind === 'prompt')) attempt(() => registry.broadcast('saved-prompts-changed'));
    if (changes.some((change) => change.kind === 'schedule')) attempt(listsChanged);
  }

  function undo() {
    const result = store.carryUndo();
    if (!result) throw new Refusal('There is no import to undo any more.');
    log.info(`[settings-carry] took back ${result.back.length}, left ${result.left}`);
    tell(result.back);
    return { back: result.back.length, left: result.left };
  }

  const actions = {
    contents, export: exportFile, open: openFile, compare, import: importFile, undo,
    'undo-info': () => store.carryUndoInfo(),
    close: (event, token) => { if (open.get(token)?.sender === event.sender.id) open.delete(token); },
  };
  ipcMain.handle('settings-carry', async (event, action, ...args) => {
    try {
      if (!Object.hasOwn(actions, action)) throw new Error(`unknown action ${action}`);
      return await actions[action](event, ...args);
    } catch (err) {
      // Not the text of the file: it may have anything in it.
      if (!(err instanceof Refusal)) log.error(`[settings-carry] ${action} failed:`, err);
      return { error: err instanceof Refusal ? err.message : `It did not work: ${err.message}` };
    }
  });
}

module.exports = { registerSettingsCarry, readText, writeText };
