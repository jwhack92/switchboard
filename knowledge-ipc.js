'use strict';
// knowledge-ipc.js: the channels of the knowledge folders, the handoffs and the links between notes
// (knowledge-index.js, link-index.js).
//
// The page never decides what is read. It can ask for the folder picker, but the folder the user
// chooses there goes from the dialog into the setting without passing the page; main.js refuses the
// setting's key in the channels that write settings. And a path the page names is only looked up
// among the files the scan found.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { createLinkIndex, slices } = require('./link-index');
const { createKnowledgeIndex } = require('./knowledge-index');
const { wordsOf } = require('./search-text');

const KNOWLEDGE_FOLDERS = 'knowledgeFolders'; // the row in the settings: a list of paths
const MOST_LINKS = 5000;
const MOST_CHOICES = 20;
const MOST_BACKLINKS = 200;
const FIRST_HITS = 3;

const spelling = (dir) => (process.platform === 'win32' ? path.resolve(dir).toLowerCase() : path.resolve(dir));

/**
 * claudeDir                    ~/.claude
 * projectName(slug)            the name of the project behind a folder of ~/.claude/projects
 * entryIds, deleteRows, writeRows   the search index (db.js)
 * findRows(type, words, { titleOnly })  its ids that match, the best first
 * Answers the index, for main.js to hand it the memory files and to close it.
 */
function registerKnowledgeIpc({ ipcMain, dialog, registry, log, claudeDir, projectName, getSetting, setSetting, entryIds, deleteRows, writeRows, findRows }) {
  function folders() {
    const stored = getSetting(KNOWLEDGE_FOLDERS);
    return Array.isArray(stored) ? stored.filter((dir) => typeof dir === 'string' && path.isAbsolute(dir)) : [];
  }

  const links = createLinkIndex({ projectsDir: path.join(claudeDir, 'projects') });
  const knowledge = createKnowledgeIndex({
    links, folders, projectName, entryIds, deleteRows, writeRows, log,
    handoffsDir: path.join(claudeDir, 'handoffs'),
    plansDir: path.join(claudeDir, 'plans'),
    changed: (what) => registry.broadcast('notes-changed', what),
  });

  const foldersNow = () => ({
    ok: true,
    folders: knowledge.list().folders.map(({ files, ...folder }) => ({ ...folder, count: files.length })),
  });

  /** Why a folder cannot be one, or ''. */
  function refusal(dir) {
    if (folders().some((known) => spelling(known) === spelling(dir))) return 'This folder is already in the list.';
    const inClaude = path.relative(spelling(claudeDir), spelling(dir));
    if (!inClaude.startsWith('..') && !path.isAbsolute(inClaude)) return 'This folder belongs to Claude Code. Its notes are in the Memory tab already.';
    return '';
  }

  ipcMain.handle('get-notes', (_event, fresh) => {
    if (fresh === true) knowledge.refresh();
    return knowledge.list();
  });
  ipcMain.handle('read-note', (_event, file) => knowledge.read(file));

  // { ids, count, top, reading }: the paths of the notes that match, and what the first of each source are.
  ipcMain.handle('search-notes', async (_event, query, titleOnly) => {
    const words = typeof query === 'string' ? wordsOf(query) : [];
    const ids = new Set();
    const first = [];
    for (const type of words.length ? ['memory', 'kb', 'handoff'] : []) {
      await new Promise(setImmediate); // each question holds the main thread
      const own = new Set();
      // A long note is several rows: "path", "path\u001f1", ... What was removed a moment ago can still have rows.
      for (const id of findRows(type, words, { titleOnly: !!titleOnly })) own.add(id.split('\u001f')[0]);
      const found = [...own].map((file) => links.get(file)).filter((note) => note?.kind === type);
      for (const note of found) ids.add(note.path);
      found.slice(0, FIRST_HITS).forEach((note, i) => first.push([i, note]));
    }
    const top = first.sort((a, b) => a[0] - b[0]).slice(0, FIRST_HITS).map(([, note]) => note);
    return { ids: [...ids], count: ids.size, top, reading: knowledge.isReading() };
  });

  // known: false until the file was read once. While `reading`, a link without a target may still get one.
  ipcMain.handle('note-links', async (_event, file, keys) => {
    const pause = slices();
    const found = [];
    for (const key of (Array.isArray(keys) ? keys : []).slice(0, MOST_LINKS)) {
      if (typeof key !== 'string') continue;
      await pause();
      found.push([key, links.resolve(file, key).slice(0, MOST_CHOICES)]);
    }
    const backlinks = await links.backlinks(file);
    return { known: !!links.get(file), reading: knowledge.isReading(), links: found, backlinks: backlinks.slice(0, MOST_BACKLINKS), backlinkCount: backlinks.length };
  });

  // Every note and every link, for the graph (public/note-graph-view.js).
  ipcMain.handle('notes-graph', async () => ({ ...await links.graph(), reading: knowledge.isReading() }));

  ipcMain.handle('get-knowledge-folders', foldersNow);
  ipcMain.handle('add-knowledge-folder', async (event) => {
    try {
      const last = folders().at(-1);
      const parent = last && path.dirname(last);
      const { canceled, filePaths } = await dialog.showOpenDialog(registry.windowOf(event), {
        properties: ['openDirectory'],
        title: 'Select Knowledge Folder',
        defaultPath: parent && fs.existsSync(parent) ? parent : os.homedir(),
      });
      if (canceled || !filePaths.length) return foldersNow();
      const dir = path.resolve(filePaths[0]);
      const error = refusal(dir);
      if (error) return { ...foldersNow(), ok: false, error };
      setSetting(KNOWLEDGE_FOLDERS, [...folders(), dir]);
      knowledge.foldersChanged(); // not waited for: a large folder takes a while
      return foldersNow();
    } catch (err) {
      log.warn('[knowledge] a folder could not be added: ' + err.message);
      return { ...foldersNow(), ok: false, error: err.message };
    }
  });
  ipcMain.handle('remove-knowledge-folder', (_event, dir) => {
    setSetting(KNOWLEDGE_FOLDERS, folders().filter((known) => known !== dir));
    knowledge.foldersChanged(); // gone at once; only its search rows take a moment
    return foldersNow();
  });

  return knowledge;
}

module.exports = { registerKnowledgeIpc, KNOWLEDGE_FOLDERS };
