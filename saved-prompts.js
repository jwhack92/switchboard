// Saved prompts in the main process: the list in the database, its Markdown
// file, and the values only main can read (branch, clipboard). One channel,
// 'saved-prompts', with the action as its first word. Every change is told to
// all windows.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const git = require('./git');
const { LIMITS, storedPromptText, promptProjectOf, promptProjectKey } = require('./public/prompt-text');
const { writeText } = require('./settings-carry');
const { toMarkdown, fromMarkdown } = require('./saved-prompts-file');

const MAX_FILE_BYTES = 20 * 1024 * 1024;
const FILTERS = [{ name: 'Markdown', extensions: ['md', 'markdown', 'txt'] }];

/** An error whose text the user may read as it is. */
class Refusal extends Error {}

function createSavedPrompts({ db, now = () => new Date().toISOString(), newId = () => crypto.randomUUID() }) {
  const deleted = new Map(); // id -> { row, before }, for Undo until the app ends

  const list = () => db.listSavedPrompts();
  const find = (id) => list().find((p) => p.id === id);
  const numbered = (rows) => rows.map((row, i) => ({ ...row, sortOrder: i }));

  /** Writes the rows in this order; only what differs from before. */
  function putInOrder(rows) {
    const old = new Map(list().map((row) => [row.id, JSON.stringify(row)]));
    db.putSavedPrompts(numbered(rows).filter((row) => old.get(row.id) !== JSON.stringify(row)));
  }

  function valid({ name, text, projectPath }) {
    const clean = {
      name: storedPromptText(name).replace(/\s+/g, ' ').trim(),
      text: storedPromptText(text),
      projectPath: projectPath ? promptProjectOf(storedPromptText(projectPath).replace(/\n/g, ' ')) : null,
    };
    if (!clean.name) throw new Refusal('Give it a name.');
    if (clean.name.length > LIMITS.name) throw new Refusal(`The name can have ${LIMITS.name} characters.`);
    if (!clean.text.trim()) throw new Refusal('The text is empty.');
    if (clean.text.length > LIMITS.text) throw new Refusal(`The text can have ${LIMITS.text} characters. This one has ${clean.text.length}.`);
    return clean;
  }

  const fresh = (fields) => { const at = now(); return { id: newId(), projectPath: null, sortOrder: 0, created: at, modified: at, ...fields }; };

  /** was: `modified` of the prompt the edit started from. */
  function save(spec) {
    const clean = valid(spec || {});
    const rows = list();
    if (!spec.id) {
      const row = fresh(clean);
      putInOrder([...rows, row]);
      return { id: row.id };
    }
    const old = rows.find((p) => p.id === spec.id);
    if (!old) throw new Refusal('This prompt was deleted in the meantime. Copy your text before you close.');
    if (spec.was !== undefined && old.modified !== spec.was) {
      throw new Refusal('This prompt was changed in another window in the meantime. Copy your text, close, and open it again.');
    }
    db.putSavedPrompts([{ ...old, ...clean, modified: now() }]);
    return { id: old.id };
  }

  function duplicate(id) {
    const rows = list();
    const at = rows.findIndex((p) => p.id === id);
    if (at < 0) throw new Refusal('This prompt was deleted in the meantime.');
    const suffix = ' (copy)';
    const { name, text, projectPath } = rows[at];
    const row = fresh({ name: name.slice(0, LIMITS.name - suffix.length) + suffix, text, projectPath });
    putInOrder([...rows.slice(0, at + 1), row, ...rows.slice(at + 1)]);
    return { id: row.id };
  }

  /** One place up (-1) or down (1) among the prompts of the same project. */
  function move(id, by) {
    const rows = list();
    const at = rows.findIndex((p) => p.id === id);
    if (at < 0) throw new Refusal('This prompt was deleted in the meantime.');
    const step = by < 0 ? -1 : 1;
    const key = promptProjectKey(rows[at].projectPath);
    let to = at + step;
    while (rows[to] && promptProjectKey(rows[to].projectPath) !== key) to += step;
    if (!rows[to]) return { id, moved: false };
    [rows[at], rows[to]] = [rows[to], rows[at]];
    putInOrder(rows);
    return { id, moved: true };
  }

  function remove(id) {
    const rows = list();
    const at = rows.findIndex((p) => p.id === id);
    if (at < 0) return { gone: true };
    deleted.set(id, { row: rows[at], before: rows[at + 1]?.id });
    db.deleteSavedPrompt(id);
    return { id, name: rows[at].name };
  }

  /** Back in its place, or at the end when the one behind it is gone too. */
  function restore(id) {
    const was = deleted.get(id);
    if (!was) throw new Refusal('It cannot be brought back any more.');
    if (!find(id)) {
      const rows = list();
      const at = rows.findIndex((p) => p.id === was.before);
      rows.splice(at < 0 ? rows.length : at, 0, was.row);
      putInOrder(rows);
    }
    deleted.delete(id);
    return { id };
  }

  /** Adds what the file has and the list has not. Changes and deletes nothing. */
  function importText(markdown) {
    const { prompts, unread } = fromMarkdown(markdown);
    if (!prompts.length) throw new Refusal('There are no prompts in this file. Each one starts with a line "## Name", with its text below.');
    const rows = list();
    const same = (p) => JSON.stringify([promptProjectKey(p.projectPath), p.name, p.text]);
    const have = new Set(rows.map(same));
    const added = [];
    for (const prompt of prompts) {
      const row = fresh(valid(prompt));
      if (have.has(same(row))) continue;
      have.add(same(row));
      added.push(row);
    }
    if (added.length) putInOrder([...rows, ...added]);
    return { added: added.length, skipped: prompts.length - added.length, unread };
  }

  return { list, save, duplicate, move, remove, restore, importText, exportText: () => toMarkdown(list()) };
}

function registerSavedPromptsIpc({ ipcMain, db, dialog, registry, readClipboard, log, prompts = createSavedPrompts({ db }), branchOf = git.currentBranch }) {
  const changing = (action) => (...args) => {
    const result = action(...args);
    registry.broadcast('saved-prompts-changed');
    return result;
  };

  async function importFile(event) {
    const { canceled, filePaths } = await dialog.showOpenDialog(registry.windowOf(event), {
      title: 'Import saved prompts', properties: ['openFile'], filters: FILTERS,
    });
    if (canceled || !filePaths.length) return { canceled: true };
    const { size } = await fs.promises.stat(filePaths[0]);
    if (size > MAX_FILE_BYTES) throw new Refusal('This file is too large to be a list of prompts.');
    return changing(prompts.importText)(await fs.promises.readFile(filePaths[0], 'utf8'));
  }

  async function exportFile(event) {
    const { canceled, filePath } = await dialog.showSaveDialog(registry.windowOf(event), {
      title: 'Export saved prompts', defaultPath: 'saved-prompts.md', filters: FILTERS,
    });
    if (canceled || !filePath) return { canceled: true };
    await writeText(filePath, prompts.exportText());
    return { file: path.basename(filePath), count: prompts.list().length };
  }

  /** The values of {branch} and {clipboard}, each only when it is wanted. One that cannot be had is ''. */
  async function values(folder, wanted) {
    const out = {};
    if (wanted.includes('branch')) {
      // Without a folder git would answer for the one the app runs in.
      const branch = path.isAbsolute(folder) ? await Promise.resolve().then(() => branchOf(folder)).catch(() => '') : '';
      out.branch = branch === 'HEAD' ? '' : branch;
    }
    if (wanted.includes('clipboard')) out.clipboard = await readClipboard();
    return out;
  }

  const actions = {
    list: () => prompts.list(),
    save: changing(prompts.save),
    duplicate: changing(prompts.duplicate),
    move: changing(prompts.move),
    remove: changing(prompts.remove),
    restore: changing(prompts.restore),
  };

  ipcMain.handle('saved-prompts', async (event, action, ...args) => {
    try {
      if (action === 'import') return await importFile(event);
      if (action === 'export') return await exportFile(event);
      if (action === 'values') return await values(String(args[0] || ''), Array.isArray(args[1]) ? args[1] : []);
      if (!Object.hasOwn(actions, action)) throw new Error(`unknown action ${action}`);
      return actions[action](...args);
    } catch (err) {
      if (!(err instanceof Refusal)) log.error(`[saved-prompts] ${action} failed:`, err);
      return { error: err.message };
    }
  });
}

module.exports = { createSavedPrompts, registerSavedPromptsIpc };
