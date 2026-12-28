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
const { tellingWords } = require('./public/search-rank');
const { forgetTool } = require('./ask-notes-ipc');

const KNOWLEDGE_FOLDERS = 'knowledgeFolders'; // the row in the settings: a list of paths
const MOST_LINKS = 5000;
const MOST_CHOICES = 20;
const MOST_BACKLINKS = 200;
const FIRST_HITS = 3;
const MOST_TYPED = 10000; // as the search of main.js: a log pasted by mistake

const spelling = (dir) => (process.platform === 'win32' ? path.resolve(dir).toLowerCase() : path.resolve(dir));

/**
 * claudeDir                    ~/.claude
 * projectName(slug)            the name of the project behind a folder of ~/.claude/projects
 * entryIds, deleteRows, writeRows   the search index (db.js)
 * findRows(type, words, { titleOnly })  its ids that match, the best first
 * searchFew(type, query, titleOnly)     the same for the memory files and the plans, which are few: also with a word
 *                                       that was typed wrong, and with the place where each matches (search-small.js)
 * reachable(paths), answers(path), reads  see knowledge-index.js
 * Answers the index, for main.js to hand it the memory files and to close it.
 */
function registerKnowledgeIpc({ ipcMain, dialog, registry, log, claudeDir, projectName, getSetting, setSetting, entryIds, deleteRows, writeRows, findRows, searchFew, reachable, answers = async () => true, reads }) {
  function folders() {
    const stored = getSetting(KNOWLEDGE_FOLDERS);
    return Array.isArray(stored) ? stored.filter((dir) => typeof dir === 'string' && path.isAbsolute(dir)) : [];
  }

  const plansDir = path.join(claudeDir, 'plans');
  const links = createLinkIndex({ projectsDir: path.join(claudeDir, 'projects') });
  const knowledge = createKnowledgeIndex({
    links, reachable, answers, reads, folders, projectName, entryIds, deleteRows, writeRows, log,
    handoffsDir: path.join(claudeDir, 'handoffs'),
    plansDir,
    changed: (what) => registry.broadcast('notes-changed', what),
  });

  /** The search knows a plan by the name of its file. */
  const byPath = ({ ids, lines = {}, ...rest }) => {
    const at = (name) => path.join(plansDir, name);
    return { ...rest, ids: ids.map(at), lines: Object.fromEntries(Object.entries(lines).map(([name, line]) => [at(name), line])) };
  };

  const foldersNow = () => ({
    ok: true,
    folders: knowledge.list().folders.map(({ files, ...folder }) => ({ ...folder, count: files.length })),
  });

  /** Why a folder cannot be one, or ''. */
  function refusal(dir) {
    if (folders().some((known) => spelling(known) === spelling(dir))) return 'This folder is already in the list.';
    const inClaude = path.relative(spelling(claudeDir), spelling(dir));
    if (!inClaude.startsWith('..') && !path.isAbsolute(inClaude)) return 'This folder belongs to Claude Code. Its notes are on the Notes page already.';
    return '';
  }

  ipcMain.handle('get-notes', (_event, fresh) => {
    if (fresh === true) knowledge.refresh();
    return knowledge.list();
  });
  ipcMain.handle('read-note', (_event, file) => knowledge.read(file));

  // { ids, count, top, reading, lines, words, instead }: the paths of the notes that match, the best of each source first,
  // and the first of each source as notes. lines: where a memory file or a plan matches. instead: the words that were searched for
  // because nothing at all has those that were typed.
  ipcMain.handle('search-notes', async (_event, query, titleOnly) => {
    const hasPlans = await knowledge.plansReady(); // one that a session has just written is found too
    const typed = typeof query === 'string' ? query.slice(0, MOST_TYPED) : '';
    const words = tellingWords(wordsOf(typed));
    const found = { memory: [], plan: [], kb: [], handoff: [] };
    const few = { memory: null, plan: null }; // what search-small.js said of each
    for (const type of words.length ? Object.keys(found) : []) {
      await new Promise(setImmediate); // each question holds the main thread
      let hits;
      if (type in few) {
        few[type] = searchFew(type, typed, !!titleOnly);
        if (type === 'plan') few.plan = byPath(few.plan);
        hits = few[type].ids;
      } else hits = findRows(type, words, { titleOnly: !!titleOnly });
      // A long note is several rows: "path", "path\u001f1", ... What was removed a moment ago can still have rows.
      found[type] = [...new Set(hits.map((id) => id.split('\u001f')[0]))].map((file) => links.get(file)).filter((note) => note?.kind === type);
    }
    // Another note has the words as they were typed: then those are what was meant. Else all are listed for the same ones.
    const isTyped = Object.keys(found).some((type) => found[type].length && !few[type]?.instead);
    const meant = isTyped ? null : [few.memory, few.plan].find((one) => one?.instead);
    const lines = {};
    for (const type of ['memory', 'plan']) {
      if (few[type]?.instead && String(few[type].instead) !== String(meant?.instead)) found[type] = [];
      else Object.assign(lines, few[type]?.lines);
    }
    const searched = meant?.words || [few.memory, few.plan].find((one) => one?.ids.length && !one.instead)?.words || words;
    const ids = Object.values(found).flat().map((note) => note.path);
    const top = Object.values(found).flatMap((notes) => notes.slice(0, FIRST_HITS).map((note, i) => [i, note]))
      .sort((a, b) => a[0] - b[0]).slice(0, FIRST_HITS).map(([, note]) => note);
    return { ids, count: ids.length, top, reading: knowledge.isReading() || !hasPlans, lines, words: searched, ...(meant ? { instead: meant.instead } : {}) };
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
    return { known: !!links.get(file), reading: knowledge.isListing(), links: found, backlinks: backlinks.slice(0, MOST_BACKLINKS), backlinkCount: backlinks.length };
  });

  // Every note and every link, for the graph (public/note-graph-view.js).
  ipcMain.handle('notes-graph', async () => ({ ...await links.graph({ without: knowledge.followedHandoffs() }), reading: knowledge.isListing() }));

  ipcMain.handle('get-knowledge-folders', foldersNow);
  ipcMain.handle('add-knowledge-folder', async (event) => {
    try {
      const last = folders().at(-1);
      const parent = last && path.dirname(last);
      const { canceled, filePaths } = await dialog.showOpenDialog(registry.windowOf(event), {
        properties: ['openDirectory'],
        title: 'Select Knowledge Folder',
        defaultPath: parent && await answers(parent) && fs.existsSync(parent) ? parent : os.homedir(),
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
  const removed = new Map(); // folder -> its place, in this run of the app: only one of these comes back without the picker
  ipcMain.handle('remove-knowledge-folder', (_event, dir) => {
    if (folders().includes(dir)) removed.set(dir, folders().indexOf(dir));
    setSetting(KNOWLEDGE_FOLDERS, folders().filter((known) => known !== dir));
    forgetTool({ getSetting, setSetting }, dir);
    knowledge.foldersChanged(); // gone at once; only its search rows take a moment
    return foldersNow();
  });
  ipcMain.handle('put-back-knowledge-folder', (_event, dir) => {
    const error = (typeof dir === 'string' && refusal(dir)) || (removed.has(dir) ? '' : 'This folder was not in the list.');
    if (error) return { ...foldersNow(), ok: false, error };
    setSetting(KNOWLEDGE_FOLDERS, folders().toSpliced(removed.get(dir), 0, dir));
    removed.delete(dir);
    knowledge.foldersChanged();
    return foldersNow();
  });

  return knowledge;
}

module.exports = { registerKnowledgeIpc, KNOWLEDGE_FOLDERS };
