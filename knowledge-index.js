'use strict';
// knowledge-index.js: the knowledge folders and the handoffs on the Notes page, and their rows in the
// search index. The memory files themselves are memory-index.js; what links to what is link-index.js.
//
// It works as memory-index.js does: passes run in the background one after another, a pass reads only
// files whose times or size changed, and nothing here holds the main thread for long.
//
// All of these files are read only. They are never handed to the lists that say what may be saved
// (save-containment.js), and read() is the one place that says which of them the page may see: a file
// the last pass found, that is still where it was found.
// main.js loads this file after its reloader line: a change here needs an app restart.

const fs = require('fs');
const path = require('path');
const { decodeText } = require('./text-file');
const { readLinks, noteName, noteTitle, skillOf } = require('./public/note-markup');
const { own, slices } = require('./link-index');
const { createFolderWatch } = require('./folder-watch');
const { walkFolder, createHandoffScan, isNote, isPassedOver, MAX_BYTES } = require('./knowledge-scan');

const READERS = 2;            // as in memory-index.js
const ROWS_AT_ONCE = 5;
// A row of 2 MB takes 200 ms to write, one of 64 KB takes 7. Longer notes are several rows, which
// overlap so that words at a cut are still found.
const PART = 64 * 1024;
const OVERLAP = 200;
const QUIET_MS = 2000;        // the watch, as for memory files (projects-watcher.js)
const LONGEST_MS = 15000;
const NAMES_FIRST = 50;       // files to read, from which on the page gets their names before their titles
const MOST_KEPT_KEYS = 5000;  // of one note, as link-index.js takes them
const RETRY_MS = 60000;       // is a missing folder back, can one be watched now
const LONGEST_REST = 1000;    // after a write
const HEAD = 8000;            // of a file: with a NUL in it, it is no text, as git sees it
const MOST_WATCHED = 2000;    // folders, where each needs a watch of its own

const NO_ANSWER = { state: 'failed', error: 'its drive or share does not answer', files: [], folders: [], leftOut: null };

const breathe = () => new Promise(setImmediate);
/**
 * After a write that began at `from`: the app has three times as long for itself. Hundreds of notes that
 * are read for the first time are 20 seconds of writes, and what is typed goes through this process too.
 */
const rest = (from) => {
  const took = performance.now() - from;
  return took < 5 ? breathe() : new Promise((resolve) => setTimeout(resolve, Math.min(3 * took, LONGEST_REST)));
};
const partId = (file, i) => (i ? `${file}\u001f${i}` : file);
/** A copy or a sync can give a note new text and the time and size of the old one. ctimeMs is then another one all the same. */
const isSameFile = (a, b) => a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs && a.size === b.size;
const folderName = (dir) => path.basename(dir) || dir;

/**
 * links                          createLinkIndex()
 * folders()                      the knowledge folders, as the user chose them
 * projectName(slug)              the name of the project behind a folder of ~/.claude/projects
 * entryIds(type)                 the ids in the search index; deleteRows(type, ids), writeRows(rows)
 * reads                          what earlier runs of the app read: { all(), put(read), keep(isKept) } (note-reads-db.js)
 * reachable(paths)               those whose drive or share answers; answers(path): the same for one the user asked for
 * changed({ memory })            something the page shows is different now; memory: the memory files too
 */
function createKnowledgeIndex({
  links, handoffsDir, plansDir, folders, projectName, entryIds, deleteRows, writeRows, changed, log,
  reads = { all: () => [], put() {}, keep() {} },
  reachable = async (paths) => paths, answers = async () => true, watch = fs.watch, platform = process.platform,
}) {
  const scanHandoffs = createHandoffScan({ dir: handoffsDir });
  const shown = new Map();       // knowledge folder → what walkFolder() found
  let handoffs = { state: 'loading', error: '', files: [], older: 0, large: 0 };
  let dead = [];                 // [path, number of links that lead nowhere]
  const texts = new Map();       // path → { kind, mtimeMs, size, title, parts, error, written } of what was read
  const readable = new Map();    // path → { kind, real } of every file the page may read
  let reading = true;
  let memoryChanged = false;
  let isRecalled = false;        // what an earlier run read was looked at
  let closed = false;
  let removals = 0;              // counts foldersChanged(), to end a pass that began before
  let last = Promise.resolve();
  let waiting = null;
  let turn = Promise.resolve();  // of the one that writes

  // --- What is known ---

  const isListed = (file) => links.get(file)?.kind !== 'memory'; // else it is among the memory files, where it can be edited
  const titleOf = (file) => texts.get(file.path)?.title || file.rel.split('/').pop();
  const listFile = (file, more) => {
    const { error } = texts.get(file.path) || {};
    return { path: file.path, rel: file.rel, title: titleOf(file), ...more, ...(error ? { error } : {}) };
  };

  function setReadable() {
    readable.clear();
    for (const { real, files } of shown.values()) for (const f of files) readable.set(f.path, { kind: 'kb', real: path.join(real, f.rel) });
    for (const f of handoffs.files) readable.set(f.path, { kind: 'handoff', real: path.join(handoffs.real, f.rel) });
  }

  /** For the Notes page. Everything is text, times are ISO. */
  function list() {
    return {
      reading,
      dead,
      folders: folders().map((dir) => {
        const { state, error, leftOut, files } = shown.get(dir) || { state: 'loading', error: '', leftOut: null, files: [] };
        return {
          path: dir, name: folderName(dir), state, error, leftOut,
          files: files.filter((f) => isListed(f.path)).map((f) => listFile(f, { modified: new Date(f.mtimeMs).toISOString() })),
        };
      }),
      handoffs: {
        state: handoffs.state, error: handoffs.error, older: handoffs.older, large: handoffs.large,
        files: handoffs.files.map((f) => listFile(f, { project: f.slug && projectName(f.slug), modified: new Date(f.when).toISOString() })),
      },
    };
  }

  // --- A pass ---

  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  async function listPlans() {
    let names = [];
    try { names = (await fs.promises.readdir(plansDir)).filter(isNote); } catch {}
    const files = names.map((name) => path.join(plansDir, name));
    const known = new Set(links.paths('plan'));
    if (files.length === known.size && files.every((file) => known.has(file))) return false;
    links.keep('plan', files);
    for (const file of files) if (!known.has(file)) links.set('plan', file, { title: path.basename(file), where: 'Plans' });
    return true;
  }

  /** The page asked for the plans, which are read then: from now on a link to one, and what a search found, has its title. */
  function plansRead(plans) {
    for (const { path: file, title } of plans) if (links.get(file)?.title !== title) links.set('plan', file, { title, where: 'Plans' });
  }

  /** The handoffs that a later one followed. They are listed and searched, and would only crowd the graph. */
  const followedHandoffs = () => new Set(handoffs.files.filter((f) => f.followed).map((f) => f.path));

  const refuse = (code) => Object.assign(new Error(code), { code });
  const spelling = (p) => (platform === 'win32' ? p.toLowerCase() : p);

  /** All of an open file, however it grows meanwhile. */
  async function readAll(handle) {
    const pieces = [];
    let size = 0;
    for (;;) {
      const { bytesRead, buffer } = await handle.read(Buffer.allocUnsafe(PART), 0, PART);
      if (!bytesRead) return Buffer.concat(pieces, size);
      if (!size && buffer.subarray(0, Math.min(bytesRead, HEAD)).includes(0)) throw refuse('not a text file');
      size += bytesRead;
      if (size > MAX_BYTES) throw refuse('over 2 MB');
      pieces.push(buffer.subarray(0, bytesRead));
    }
  }

  /** The text of a file the last pass found, if it still is that file. */
  async function readText(file) {
    // Without O_NONBLOCK, a pipe that took its place would never be open, and hold a thread for good.
    const handle = await fs.promises.open(file, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK || 0));
    try {
      const stat = await handle.stat();
      // Somebody may have put a link in its place, or in the place of a folder above it.
      const real = readable.get(file)?.real;
      if (!stat.isFile() || !real || spelling(await fs.promises.realpath(file)) !== spelling(real)) throw refuse('ENOENT');
      if (stat.size > MAX_BYTES) throw refuse('over 2 MB');
      return { ...decodeText(await readAll(handle)), modified: stat.mtime.toISOString() };
    } finally {
      await handle.close();
    }
  }

  /** Files are read side by side, and written one after the other, each with the rest that belongs to it. */
  function inTurn(write) {
    const mine = turn.then(async () => {
      await breathe();
      const from = performance.now();
      try { write(); } finally { await rest(from); }
    });
    turn = mine.catch(() => {});
    return mine;
  }

  /** Reads one file and puts it into the links and the search index. False: nothing is different now. */
  async function take({ kind, file, where, group }, isOver) {
    const known = { kind, mtimeMs: file.mtimeMs, ctimeMs: file.ctimeMs, size: file.size, title: '', parts: 1, error: '', written: false };
    let content;
    try { content = (await readText(file.path)).content; } catch (err) {
      if (isOver()) return false;
      const error = err.code || err.message;
      if (texts.get(file.path)?.error === error) return false;
      links.set(kind, file.path, { title: file.rel.split('/').pop(), where, group });
      texts.set(file.path, { ...known, parts: 0, error, written: true });
      return true;
    }
    const reader = readLinks(content);
    let step = reader.next();
    while (!step.done && !isOver()) {
      await breathe();
      step = reader.next();
    }
    if (isOver()) return false;
    known.title = own(noteTitle(content) || noteName(content));
    known.parts = Math.max(1, Math.ceil(content.length / PART));
    texts.set(file.path, known);
    links.set(kind, file.path, { text: content, found: step.value, title: titleOf(file), where, group });
    for (let i = 0; i < known.parts; i++) {
      try {
        await inTurn(() => !isOver() && writeRows([{
          id: partId(file.path, i), type: kind, folder: null, title: i ? '' : `${titleOf(file)} ${file.rel}`,
          body: content.slice(i && i * PART - OVERLAP, (i + 1) * PART),
        }]));
      } catch (err) {
        log.error('[knowledge] index failed:', err.message);
        return true; // not `written`, so the next pass reads it again
      }
      if (isOver()) return false;
    }
    known.written = true;
    // After its search rows: a stop in between only means that it is read again.
    try {
      const keys = [...new Set(step.value.map((link) => link.key))].slice(0, MOST_KEPT_KEYS);
      reads.put({ path: file.path, kind, mtimeMs: known.mtimeMs, ctimeMs: known.ctimeMs, size: known.size, title: known.title, name: noteName(content), parts: known.parts, keys: JSON.stringify(keys) });
    } catch (err) { log.warn('[knowledge] the next start reads this note again: ' + err.message); }
    return true;
  }

  /**
   * The first pass of a run: a note that an earlier run read, that is the same file since, and whose
   * search rows are all there, is not read again. What it links to is known from then.
   */
  async function recall(wanted, isOver) {
    const known = new Map(reads.all().map((r) => [`${r.kind}\0${r.path}`, r]));
    if (!known.size) return;
    const rows = { kb: new Set(entryIds('kb')), handoff: new Set(entryIds('handoff')) };
    const pause = slices();
    for (const { kind, file, where, group } of wanted) {
      await pause();
      if (isOver()) return;
      const r = known.get(`${kind}\0${file.path}`);
      if (!r || texts.has(file.path) || !isSameFile(r, file)) continue;
      if (!Array.from({ length: r.parts }, (_, i) => partId(file.path, i)).every((id) => rows[kind].has(id))) continue;
      const found = JSON.parse(r.keys).map((key) => ({ key }));
      texts.set(file.path, { kind, mtimeMs: r.mtimeMs, ctimeMs: r.ctimeMs, size: r.size, title: r.title, parts: r.parts, error: '', written: true });
      links.set(kind, file.path, { found, name: r.name, title: titleOf(file), where, group });
    }
  }

  async function dropRows(isOver) {
    for (const type of ['kb', 'handoff']) {
      const wanted = new Set();
      for (const [file, { kind, parts }] of texts) if (kind === type) for (let i = 0; i < parts; i++) wanted.add(partId(file, i));
      const extra = entryIds(type).filter((id) => !wanted.has(id));
      for (let i = 0; i < extra.length; i += ROWS_AT_ONCE) {
        await breathe();
        if (isOver()) return;
        deleteRows(type, extra.slice(i, i + ROWS_AT_ONCE));
      }
    }
  }

  async function pass() {
    const began = removals;
    const isOver = () => closed || began !== removals;
    if (isOver()) return;
    let isNew = false;

    const chosen = folders();
    const roots = new Set(chosen);
    const there = new Set(await reachable(chosen));
    for (const dir of chosen) {
      // Each look at a share that does not answer holds a read for half a minute.
      const found = there.has(dir) ? await walkFolder(dir, { without: (sub) => roots.has(sub) }) : { ...NO_ANSWER, real: dir };
      if (isOver()) return;
      if (same(found, shown.get(dir))) continue;
      shown.set(dir, found);
      isNew = true;
    }
    const lastOnes = await scanHandoffs();
    if (isOver()) return;
    if (!same(lastOnes, handoffs)) { handoffs = lastOnes; isNew = true; }
    if (await listPlans()) isNew = true;
    if (isOver()) return;

    const wanted = [];
    for (const [dir, { files }] of shown) {
      for (const file of files) {
        const sub = file.rel.split('/').slice(0, -1);
        wanted.push({ kind: 'kb', file, where: [folderName(dir), ...sub].join('/'), group: dir });
      }
    }
    for (const file of handoffs.files) wanted.push({ kind: 'handoff', file, where: ['Handoffs', file.slug && projectName(file.slug)].filter(Boolean).join(', ') });
    const paths = new Set(wanted.map(({ file }) => file.path));
    for (const file of texts.keys()) if (!paths.has(file)) texts.delete(file);
    for (const kind of ['kb', 'handoff']) links.keep(kind, wanted.filter((w) => w.kind === kind).map((w) => w.file.path));
    setReadable();
    watchAll();

    if (!isRecalled) {
      try { await recall(wanted, isOver); } catch (err) { log.warn('[knowledge] all notes are read again: ' + err.message); }
      if (isOver()) return;
      isRecalled = true;
    }

    const left = wanted.filter(({ file, kind }) => {
      const known = texts.get(file.path);
      // One that failed is tried again: it may have been locked by another program, and looks the same after.
      return !known || !known.written || known.error || known.kind !== kind || !isSameFile(known, file);
    });
    let isRead = false;
    // The names first: reading hundreds of files takes a while. For a few it would only draw the list twice.
    if (isNew && (reading || left.length >= NAMES_FIRST)) changed({ memory: false });
    const reader = async () => {
      while (left.length && !isOver()) {
        const next = left.shift();
        await breathe();
        if (await take(next, isOver)) isRead = true;
      }
    };
    await Promise.all(Array.from({ length: READERS }, reader));
    if (isOver()) return;
    try {
      await dropRows(isOver);
      if (!isOver()) reads.keep((kind, file) => texts.get(file)?.kind === kind);
    } catch (err) { log.error('[knowledge] index failed:', err.message); }
    if (isOver()) return;
    if (!isNew && !isRead && !reading) return;
    const count = [...await links.deadLinks()];
    if (isOver()) return;
    dead = count;
    reading = false;
    changed({ memory: false });
  }

  const run = (job) => {
    last = last.then(job).catch((err) => log.error('[knowledge] a pass failed:', err));
    return last;
  };

  /** Brings all of it up to date. Calls that come while a pass runs share the next one. Never rejects. */
  function refresh() {
    if (!waiting) waiting = run(() => { waiting = null; return pass(); });
    return waiting;
  }

  // --- The memory files, as memory-index.js reads them ---

  let isStarted = false;

  /** Rows for the search index; their text is what the links are taken from. */
  function memoryRows(rows) {
    for (const { id, title, body } of rows) {
      const skill = skillOf(id);
      const name = [skill, path.basename(id)].filter(Boolean).join(' ');
      links.set('memory', id, { text: body, title: skill || name, where: title.endsWith(' ' + name) ? title.slice(0, -name.length - 1) : title });
    }
    if (rows.length) memoryChanged = true;
  }

  function keepMemory(files) {
    const before = links.paths('memory').length;
    links.keep('memory', files);
    if (links.paths('memory').length !== before) memoryChanged = true;
  }

  /** A pass over the memory files has ended. The first one starts the first pass here: never both at once. */
  function memoryPassed() {
    if (!isStarted) {
      isStarted = true;
      refresh();
    }
    return run(async () => {
      if (!memoryChanged || closed) return;
      memoryChanged = false;
      const count = [...await links.deadLinks()];
      if (closed) return;
      dead = count;
      changed({ memory: true });
    });
  }

  // --- The watch ---

  const watchFolder = createFolderWatch({ watch, platform });
  const watchers = new Map(); // folder → its watcher
  let quiet = null;
  let longest = null;
  let retry = null;

  function poke() {
    if (closed) return;
    const fire = () => {
      clearTimeout(quiet);
      clearTimeout(longest);
      longest = null;
      refresh();
    };
    clearTimeout(quiet);
    quiet = setTimeout(fire, QUIET_MS);
    if (longest === null) longest = setTimeout(fire, LONGEST_MS);
  }

  /** Something with a dot in its name was made, renamed or deleted. It matters when it is, or was, a folder. */
  async function pokeForFolder(file) {
    const wasFolder = [...shown.values()].some((found) => found.folders.includes(file));
    if (wasFolder || await fs.promises.stat(file).then((stat) => stat.isDirectory(), () => false)) poke();
  }

  function unwatch(dir) {
    const watcher = watchers.get(dir);
    watchers.delete(dir);
    try { watcher?.close(); } catch { /* it had ended by itself */ }
  }

  /**
   * Whether a folder is back or can be watched now. Only then are the notes looked at: a folder on a
   * disk that is not plugged in would have all the others listed every minute, all day.
   */
  async function lookAgain() {
    const away = [...shown].filter(([, found]) => found.state !== 'ok').map(([dir]) => dir);
    for (const dir of await reachable(away)) {
      if (await fs.promises.opendir(dir).then((opened) => opened.close().then(() => true), () => false)) { refresh(); return; }
    }
    if (closed) return;
    const before = watchers.size;
    watchAll();
    if (watchers.size > before) refresh();
  }

  function watchAll() {
    const isRecursive = platform === 'win32' || platform === 'darwin';
    const wanted = new Set();
    for (const [dir, found] of shown) {
      if (found.state === 'ok') for (const sub of isRecursive ? [dir] : found.folders) if (wanted.size < MOST_WATCHED) wanted.add(sub);
    }
    if (handoffs.state === 'ok') {
      wanted.add(handoffsDir);
      if (!isRecursive) wanted.add(path.join(handoffsDir, 'latest'));
    }
    for (const dir of [...watchers.keys()]) if (!wanted.has(dir)) unwatch(dir);
    let isMissing = [...shown.values()].some((found) => found.state !== 'ok');
    for (const dir of wanted) {
      if (watchers.has(dir)) continue;
      const isHandoffs = dir.startsWith(handoffsDir);
      try {
        const watcher = watchFolder(dir, { recursive: isRecursive }, (event, filename) => {
          // Anything else, such as the files of git, is no reason to look at everything again.
          const parts = filename ? String(filename).split(/[\\/]/) : [];
          const name = parts[parts.length - 1] || '';
          if (parts.slice(0, -1).some(isPassedOver)) return;
          if (!name || isNote(name) || !name.includes('.') || (isHandoffs && name.endsWith('.json'))) poke();
          else if (event === 'rename' && !/^[._]/.test(name)) pokeForFolder(path.join(dir, String(filename)));
        });
        // Also when the folder is gone. The pass finds that, and lookAgain() when it is back.
        watcher.on('error', () => { unwatch(dir); poke(); });
        watchers.set(dir, watcher);
      } catch (err) {
        if (err.code === 'ENOENT') continue; // no handoff was ever written, or it has just gone
        isMissing = true;
      }
    }
    clearTimeout(retry);
    if (isMissing) {
      retry = setTimeout(() => run(lookAgain), RETRY_MS);
      retry.unref?.();
    }
  }

  return {
    list, refresh, plansRead, followedHandoffs, memoryRows, keepMemory, memoryPassed,

    /** The setting changed. A folder that is no longer in it is gone when this returns, but for its search rows. */
    foldersChanged() {
      removals++;
      const chosen = new Set(folders());
      for (const dir of [...shown.keys()]) if (!chosen.has(dir)) shown.delete(dir);
      const files = [...shown.values()].flatMap((found) => found.files.map((f) => f.path));
      const kept = new Set(files);
      for (const [file, { kind }] of [...texts]) if (kind === 'kb' && !kept.has(file)) texts.delete(file);
      links.keep('kb', files);
      setReadable();
      reading = true;
      changed({ memory: false });
      return refresh();
    },

    /** The text of a file of these sources: { ok: true, content, ... } or { ok: false, error }. */
    async read(file) {
      const known = typeof file === 'string' ? readable.get(file) : null;
      if (!known) return { ok: false, error: 'Switchboard did not find this file in a knowledge folder or among the handoffs.' };
      if (!await answers(file)) return { ok: false, error: `This file could not be read: ${NO_ANSWER.error}.` };
      try {
        const text = await readText(file);
        const { title, where } = links.get(file) || { title: path.basename(file), where: '' };
        return { ok: true, path: file, kind: known.kind, title, where, ...text };
      } catch (err) {
        return { ok: false, error: err.code === 'ENOENT' ? 'This file is no longer there.' : `This file could not be read: ${err.code || err.message}.` };
      }
    },

    isReading: () => reading,
    /** For the tests: once nothing is running. */
    async settled() { let seen; do { seen = last; await seen; } while (seen !== last); },

    /** Nothing is written after this: the database closes right behind it. */
    close() {
      closed = true;
      for (const timer of [quiet, longest, retry]) clearTimeout(timer);
      for (const dir of [...watchers.keys()]) unwatch(dir);
    },
  };
}

module.exports = { createKnowledgeIndex };
