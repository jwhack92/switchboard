'use strict';
// knowledge-index.js: the knowledge folders and the handoffs on the Notes page, and their rows in the
// search index. The memory files themselves are memory-index.js; what links to what is link-index.js.
//
// Three things run in the background, and none waits for another:
//   - the pass over the plans and handoffs, which are on this computer;
//   - the pass over the knowledge folders, which can be large, or on a share that takes seconds;
//   - the writer, which brings the search rows up to date. Hundreds of new notes take it minutes.
// A pass lists the files and reads those whose times or size changed: that is all the page and the
// links need. So what is new is on the page at once, also while the writer has a lot to do.
//
// All of these files are read only. They are never handed to the lists that say what may be saved
// (save-containment.js), and read() is the one place that says which of them the page may see: a file
// the last pass found, that is still where it was found.
// main.js loads this file after its reloader line: a change here needs an app restart.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { decodeText } = require('./text-file');
const { readLinks, noteName, noteTitle, skillOf } = require('./public/note-markup');
const { own, slices } = require('./link-index');
const { createFolderWatch } = require('./folder-watch');
const { createPlanList } = require('./plan-list');
const { walkFolder, createHandoffScan, isNote, isPassedOver, MAX_BYTES } = require('./knowledge-scan');

const READERS = 2;            // as in memory-index.js
const ROWS_AT_ONCE = 5;
// A row of 2 MB takes 200 ms to write, one of 64 KB takes 7. Longer notes are several rows, which
// overlap so that words at a cut are still found.
const PART = 64 * 1024;
const OVERLAP = 200;
const QUIET_MS = 1000;        // the watch: so long after the last change
const LONGEST_MS = 15000;
const NAMES_AFTER_MS = 300;   // the titles take longer than this: the page gets the names of the files first
const WRITES_LATER = 10;      // so many notes to write, or so many bytes, and the page is told of them before the search has them
const BYTES_LATER = 2e5;      // writing them and the rests take about a second
const READ_AGAIN_MS = 5000;   // a note that the writer reads again; a share that went away holds a read for half a minute
const MOST_HELD = 8e6;        // characters of texts that wait for the writer; the others are read again
const PLANS_WAIT_MS = 500;    // a search waits so long for the rows of plans that changed
const MOST_KEPT_KEYS = 5000;  // of one note, as link-index.js takes them
const RETRY_MS = 60000;       // is a missing folder back, can one be watched now
const LONGEST_REST = 1000;    // after a write
const HEAD = 8000;            // of a file: with a NUL in it, it is no text, as git sees it
const MOST_WATCHED = 2000;    // folders, where each needs a watch of its own

const digest = (text) => crypto.createHash('sha1').update(text).digest('base64');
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
 * changed({ memory, plans })     something the page shows is different now; memory, plans: these lists too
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
  const wanted = { kb: [], handoff: [] }; // what the last pass found: { kind, file, where, group }
  let plansSeen = '';            // the last answer about the plans, as text
  let held = 0;                  // characters in `texts` that wait for the writer
  let reading = true;            // the search has not all of them
  let untold = null;             // what the page is told once the writer is done, as changed() takes it
  let isMissing = false;         // some note or plan could not be written to the search; it is tried again after RETRY_MS
  const memoryRead = new Map();  // path of a memory file → digest of what memoryRows() got last
  let memoryChanged = false;
  let closed = false;
  let removals = 0;              // counts foldersChanged(), to end a pass that began before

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

  /** Whether the search lacks something that is listed. */
  const isReading = () => reading || isMissing;

  /** For the Notes page. Everything is text, times are ISO. */
  function list() {
    return {
      reading: isReading(),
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

  const planList = createPlanList({
    dir: plansDir, log,
    entryIds: () => entryIds('plan'),
    deleteRows: (ids) => inTurn(() => deleteRows('plan', ids), { isFirst: true }),
    writeRow: (row) => inTurn(() => writeRows([row]), { isFirst: true }),
  });

  /** The plans as they are now. The links know them from then, and the search a moment later. */
  async function lookAtPlans() {
    const plans = await planList.list();
    if (closed) return plans;
    links.keep('plan', plans.map((plan) => plan.path));
    for (const { path: file, title } of plans) if (links.get(file)?.title !== title) links.set('plan', file, { title, where: 'Plans' });
    return plans;
  }

  /** Whether the page has to ask for the plans again. */
  async function plansChanged() {
    let seen;
    try { seen = JSON.stringify(await lookAtPlans()); } catch (err) { seen = err.code || err.message; } // plan-list.js has logged it
    planList.write();
    const isNew = seen !== plansSeen;
    plansSeen = seen;
    return isNew;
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

  const jobs = []; // for the database
  let isWriting = false;

  /**
   * Everything that is written goes through here, one after the other, each with the rest that belongs to it.
   * isFirst: before what waits already. Those are few, and somebody may be waiting for them.
   */
  function inTurn(write, { isFirst = false } = {}) {
    return new Promise((resolve, reject) => {
      jobs[isFirst ? 'unshift' : 'push']({ write, resolve, reject });
      if (!isWriting) work();
    });
  }

  async function work() {
    isWriting = true;
    while (jobs.length) {
      await breathe();
      const { write, resolve, reject } = jobs.shift();
      const from = performance.now();
      try {
        if (!closed) write();
        resolve();
      } catch (err) { reject(err); }
      await rest(from);
    }
    isWriting = false;
  }

  function release(known) {
    if (!known?.content) return;
    held -= known.content.length;
    known.content = '';
  }

  function forget(file) {
    release(texts.get(file));
    texts.delete(file);
  }

  function know(file, known) {
    forget(file);
    texts.set(file, known);
  }

  /** Reads one file and puts it into the links; its search rows are for the writer. False: nothing is different now. */
  async function take({ kind, file, where, group }, isOver) {
    const known = { kind, mtimeMs: file.mtimeMs, ctimeMs: file.ctimeMs, size: file.size, title: '', parts: 1, error: '', written: false, refused: false, content: '' };
    let content;
    try { content = (await readText(file.path)).content; } catch (err) {
      if (isOver()) return false;
      const error = err.code || err.message;
      if (texts.get(file.path)?.error === error) return false;
      links.set(kind, file.path, { title: file.rel.split('/').pop(), where, group });
      know(file.path, { ...known, parts: 0, error, written: true });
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
    known.name = own(noteName(content) || '');
    known.keys = JSON.stringify([...new Set(step.value.map((link) => link.key))].slice(0, MOST_KEPT_KEYS));
    known.parts = Math.max(1, Math.ceil(content.length / PART));
    know(file.path, known);
    if (held + content.length <= MOST_HELD) {
      known.content = content;
      held += content.length;
    }
    links.set(kind, file.path, { text: content, found: step.value, title: titleOf(file), where, group });
    return true;
  }

  // --- The writer ---

  const waits = ({ kind, file }) => {
    const known = texts.get(file.path);
    return !!known && known.kind === kind && !known.written && !known.refused;
  };
  const mostlyWaits = () => {
    let count = 0;
    let bytes = 0;
    for (const one of [...wanted.handoff, ...wanted.kb]) if (waits(one) && (++count >= WRITES_LATER || (bytes += one.file.size) >= BYTES_LATER)) return true;
    return false;
  };

  /** The text of a note once more. On a share that does not answer, all notes of that folder are left for later: each would hold up the writer. */
  async function readForWriter({ file, group }) {
    let timer;
    const late = new Promise((resolve) => { timer = setTimeout(resolve, READ_AGAIN_MS, null); });
    const text = await Promise.race([answers(file.path).then((isThere) => (isThere ? readText(file.path) : null)), late]).finally(() => clearTimeout(timer));
    if (text) return text.content;
    for (const one of wanted.kb) if (one.group === group && waits(one)) texts.get(one.file.path).refused = true;
    throw new Error(NO_ANSWER.error);
  }

  /** Writes the search rows of one note. A pass can find another text of it meanwhile: then this one ends. */
  async function writeNote({ kind, file, group }) {
    const known = texts.get(file.path);
    const isOver = () => closed || texts.get(file.path) !== known;
    try {
      const content = known.content || (known.size ? await readForWriter({ file, group }) : '');
      if (isOver()) return;
      release(known);
      known.parts = Math.max(1, Math.ceil(content.length / PART));
      for (let i = 0; i < known.parts; i++) {
        await inTurn(() => {
          if (isOver()) return;
          writeRows([{
            id: partId(file.path, i), type: kind, folder: null, title: i ? '' : `${titleOf(file)} ${file.rel}`,
            body: content.slice(i && i * PART - OVERLAP, (i + 1) * PART),
          }]);
          // After its search rows: a stop in between only means that it is read again.
          if (i === known.parts - 1) keepRead(kind, file, known);
        });
        if (isOver()) return;
      }
    } catch (err) {
      if (!isOver()) log.error('[knowledge] index failed:', err.message);
      known.refused = true; // until the next pass, or tryLater()
      return;
    }
    known.written = true;
    known.keys = '';
  }

  /** For the next start of the app (recall). */
  function keepRead(kind, file, { mtimeMs, ctimeMs, size, title, name, parts, keys }) {
    try { reads.put({ path: file.path, kind, mtimeMs, ctimeMs, size, title, name, parts, keys }); } catch (err) { log.warn('[knowledge] the next start reads this note again: ' + err.message); }
  }

  /** The newest first: it is the one that is looked for. */
  function nextToWrite() {
    let next = null;
    for (const one of [...wanted.handoff, ...wanted.kb]) if (waits(one) && !(next?.file.mtimeMs >= one.file.mtimeMs)) next = one;
    return next;
  }

  let again = null;
  /** Something could not be written, or not be read for it: nothing else would bring it into the search until something changes. */
  function tryLater() {
    isMissing = true;
    if (again || closed) return;
    again = setTimeout(() => {
      again = null;
      for (const known of texts.values()) known.refused = false;
      startWriter();
    }, RETRY_MS);
    again.unref?.();
  }

  async function writeAll() {
    const hasPlans = await planList.write();
    for (let next = nextToWrite(); next && !closed; next = nextToWrite()) await writeNote(next);
    if (closed) return;
    const isAll = () => passes.every((one) => one.isRead); // asked each time: a folder can be chosen while rows are deleted
    try {
      for (const one of passes) if (one.isRead) await dropRows(one.kind);
      if (isAll() && !closed) reads.keep((kind, file) => texts.get(file)?.kind === kind);
    } catch (err) { log.error('[knowledge] index failed:', err.message); }
    if (closed || nextToWrite()) return; // one came at the end: a pass that brings something calls this again
    if (!hasPlans || [...texts.values()].some((known) => known.refused)) tryLater();
    else if (isMissing) {
      isMissing = false;
      untold ||= { memory: false };
    }
    if (reading && isAll()) {
      reading = false;
      untold ||= { memory: false };
    }
    const what = untold;
    untold = null;
    if (what) await tell(what);
  }

  let writer = Promise.resolve();
  let writerWaits = null;
  let writerRuns = false;
  function startWriter() {
    if (!writerWaits) {
      writerWaits = writer = writer.then(async () => {
        writerWaits = null;
        writerRuns = true;
        try { await writeAll(); } catch (err) { log.error('[knowledge] a pass failed:', err); } finally { writerRuns = false; }
      });
    }
    return writer;
  }

  // --- What the page is told ---

  let telling = Promise.resolve();
  /** Counts the links that lead nowhere, once all notes are known, and tells the page. Never rejects. */
  function tell(what) {
    telling = telling.then(async () => {
      if (passes.every((one) => one.isRead)) {
        const count = [...await links.deadLinks()];
        if (!closed) dead = count;
      }
      if (!closed) changed(what);
    }).catch((err) => log.error('[knowledge] a pass failed:', err));
    return telling;
  }

  /**
   * The first pass of a run: a note that an earlier run read, that is the same file since, and whose
   * search rows are all there, is not read again. What it links to is known from then.
   */
  async function recall(kind, isOver) {
    const known = new Map(reads.all().filter((r) => r.kind === kind).map((r) => [r.path, r]));
    if (!known.size) return;
    const rows = new Set(entryIds(kind));
    const pause = slices();
    for (const { file, where, group } of wanted[kind]) {
      await pause();
      if (isOver()) return;
      const r = known.get(file.path);
      if (!r || texts.has(file.path) || !isSameFile(r, file)) continue;
      if (!Array.from({ length: r.parts }, (_, i) => partId(file.path, i)).every((id) => rows.has(id))) continue;
      const found = JSON.parse(r.keys).map((key) => ({ key }));
      texts.set(file.path, { kind, mtimeMs: r.mtimeMs, ctimeMs: r.ctimeMs, size: r.size, title: r.title, parts: r.parts, error: '', written: true });
      links.set(kind, file.path, { found, name: r.name, title: titleOf(file), where, group });
    }
  }

  /** Only when all files of the kind were read: before that a row can belong to one that is still to come. */
  async function dropRows(kind) {
    const keep = new Set();
    for (const [file, known] of texts) if (known.kind === kind) for (let i = 0; i < known.parts; i++) keep.add(partId(file, i));
    const extra = entryIds(kind).filter((id) => !keep.has(id));
    for (let i = 0; i < extra.length && !closed; i += ROWS_AT_ONCE) await inTurn(() => deleteRows(kind, extra.slice(i, i + ROWS_AT_ONCE)));
  }

  /** The plans and handoffs. */
  async function listLocal() {
    const plans = await plansChanged();
    const lastOnes = await scanHandoffs();
    if (closed) return null;
    const isNew = !same(lastOnes, handoffs);
    if (isNew) handoffs = lastOnes;
    wanted.handoff = handoffs.files.map((file) => ({ kind: 'handoff', file, where: ['Handoffs', file.slug && projectName(file.slug)].filter(Boolean).join(', ') }));
    return { isNew, plans };
  }

  /** The knowledge folders. */
  async function listFolders(isOver) {
    let isNew = false;
    const chosen = folders();
    const roots = new Set(chosen);
    const there = new Set(await reachable(chosen));
    for (const dir of chosen) {
      // Each look at a share that does not answer holds a read for half a minute.
      const found = there.has(dir) ? await walkFolder(dir, { without: (sub) => roots.has(sub) }) : { ...NO_ANSWER, real: dir };
      if (isOver()) return null;
      if (same(found, shown.get(dir))) continue;
      shown.set(dir, found);
      isNew = true;
    }
    if (isOver()) return null;
    wanted.kb = [];
    for (const [dir, { files }] of shown) {
      for (const file of files) {
        const sub = file.rel.split('/').slice(0, -1);
        wanted.kb.push({ kind: 'kb', file, where: [folderName(dir), ...sub].join('/'), group: dir });
      }
    }
    return { isNew, plans: false };
  }

  // isRead: all files of the kind were read once. isRecalled: what an earlier run read was looked at.
  const passes = [{ kind: 'handoff', list: listLocal }, { kind: 'kb', list: listFolders }]
    .map((one) => ({ ...one, isRead: false, isRecalled: false, last: Promise.resolve(), waiting: null }));
  const [localPass, folderPass] = passes;

  async function pass(one) {
    const { kind } = one;
    const began = removals;
    const isOver = () => closed || (kind === 'kb' && began !== removals);
    if (isOver()) return;
    const listed = await one.list(isOver);
    if (!listed || isOver()) return;
    const what = { memory: false, ...(listed.plans ? { plans: true } : {}) };

    const paths = new Set(wanted[kind].map(({ file }) => file.path));
    for (const [file, known] of [...texts]) {
      if (known.kind !== kind) continue;
      known.refused = false;
      if (!paths.has(file)) forget(file);
    }
    links.keep(kind, paths);
    setReadable();
    watchAll();

    if (!one.isRecalled) {
      try { await recall(kind, isOver); } catch (err) { log.warn('[knowledge] all notes are read again: ' + err.message); }
      if (isOver()) return;
      one.isRecalled = true;
    }

    const left = wanted[kind].filter(({ file }) => {
      const known = texts.get(file.path);
      // One that failed is tried again: it may have been locked by another program, and looks the same after.
      return !known || known.error || known.kind !== kind || !isSameFile(known, file);
    }).sort((a, b) => b.file.mtimeMs - a.file.mtimeMs);
    const from = performance.now();
    let isRead = false;
    let isTold = false;
    const reader = async () => {
      while (left.length && !isOver()) {
        const next = left.shift();
        await breathe();
        if (await take(next, isOver)) isRead = true;
        if (listed.isNew && !isTold && performance.now() - from > NAMES_AFTER_MS) {
          isTold = true;
          tell(what);
        }
      }
    };
    await Promise.all(Array.from({ length: READERS }, reader));
    if (isOver()) return;
    const isFirst = !one.isRead;
    one.isRead = true;
    if (listed.isNew || listed.plans || isRead) {
      const isMuch = mostlyWaits();
      if (isMuch) reading = true;
      // Else the search has them in a moment, and the page is told once, then.
      if (isFirst || isMuch || writerRuns) tell(what);
      untold = { ...untold, ...what };
    }
    startWriter();
  }

  /** Runs a job of a pass after those that wait. Never rejects. */
  const run = (one, job) => {
    one.last = one.last.then(job).catch((err) => log.error('[knowledge] a pass failed:', err));
    return one.last;
  };

  function startPass(one) {
    if (!one.waiting) one.waiting = run(one, () => { one.waiting = null; return pass(one); });
    return one.waiting;
  }

  /** Brings all of it up to date. Calls that come while a pass runs share the next one. Never rejects. */
  async function refresh() {
    await Promise.all(passes.map(startPass));
    await Promise.all([writer, planList.write()]);
    await telling;
  }

  // --- The memory files, as memory-index.js reads them ---

  let isStarted = false;

  /** Rows for the search index; their text is what the links are taken from. */
  function memoryRows(rows) {
    for (const { id, title, body } of rows) {
      // When the database refuses them the same come at each look, and what is told makes the page look again.
      const now = digest(`${title}\n${body}`);
      if (memoryRead.get(id) === now) continue;
      memoryRead.set(id, now);
      memoryChanged = true;
      const skill = skillOf(id);
      const name = [skill, path.basename(id)].filter(Boolean).join(' ');
      links.set('memory', id, { text: body, title: skill || name, where: title.endsWith(' ' + name) ? title.slice(0, -name.length - 1) : title });
    }
  }

  function keepMemory(files) {
    const before = links.paths('memory').length;
    links.keep('memory', files);
    const kept = new Set(files);
    for (const file of memoryRead.keys()) if (!kept.has(file)) memoryRead.delete(file);
    if (links.paths('memory').length !== before) memoryChanged = true;
  }

  /** A pass over the memory files has ended. The first one starts the first pass here: never both at once. */
  async function memoryPassed() {
    if (!isStarted) {
      isStarted = true;
      refresh();
    }
    if (!memoryChanged || closed) return;
    memoryChanged = false;
    await tell({ memory: true });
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
      if (await fs.promises.opendir(dir).then((opened) => opened.close().then(() => true), () => false)) { startPass(folderPass); return; }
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
    wanted.add(plansDir);
    for (const dir of [...watchers.keys()]) if (!wanted.has(dir)) unwatch(dir);
    let isAway = [...shown.values()].some((found) => found.state !== 'ok');
    for (const dir of wanted) {
      if (watchers.has(dir)) continue;
      const isHandoffs = dir.startsWith(handoffsDir);
      try {
        const watcher = watchFolder(dir, { recursive: isRecursive && dir !== plansDir }, (event, filename) => {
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
        // No handoff was ever written, or it has just gone. The first plan is told of only when the folder is watched.
        if (err.code !== 'ENOENT' || dir === plansDir) isAway = true;
      }
    }
    clearTimeout(retry);
    if (isAway) {
      retry = setTimeout(() => run(folderPass, lookAgain), RETRY_MS);
      retry.unref?.();
    }
  }

  return {
    list, refresh, followedHandoffs, memoryRows, keepMemory, memoryPassed,

    /** The plans, newest first. Rejects when they cannot be listed. */
    async plans() {
      const plans = await lookAtPlans();
      planList.write();
      return plans;
    },
    /** Before a search: false when it has not all plans yet. The page is told when it has. */
    async plansReady() {
      await lookAtPlans().catch(() => {});
      let timer;
      const written = planList.write();
      const isReady = await Promise.race([written, new Promise((resolve) => { timer = setTimeout(resolve, PLANS_WAIT_MS, false); })]);
      clearTimeout(timer);
      // Told only when they are there. Told of a failure too, the page would search again, which tries them again, and so on.
      if (!isReady) written.then((isAll) => (isAll ? tell({ memory: false }) : tryLater()));
      else if (isMissing) startWriter(); // perhaps that was all that was missing
      return isReady;
    },

    /** The setting changed. A folder that is no longer in it is gone when this returns, but for its search rows. */
    foldersChanged() {
      removals++;
      const chosen = new Set(folders());
      for (const dir of [...shown.keys()]) if (!chosen.has(dir)) shown.delete(dir);
      const files = [...shown.values()].flatMap((found) => found.files.map((f) => f.path));
      const kept = new Set(files);
      for (const [file, { kind }] of [...texts]) if (kind === 'kb' && !kept.has(file)) forget(file);
      wanted.kb = wanted.kb.filter(({ file }) => kept.has(file.path));
      folderPass.isRead = false;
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

    /** The search has not all of them yet. */
    isReading,
    /** Not all of them are known yet: a link that leads nowhere may still lead somewhere. */
    isListing: () => !passes.every((one) => one.isRead),
    /** For the tests: once nothing is running. */
    async settled() {
      const running = () => [localPass.last, folderPass.last, writer, planList.write(), telling];
      let seen;
      do { seen = running(); await Promise.all(seen); } while (running().some((one, i) => i !== 3 && one !== seen[i]));
    },

    /** Nothing is written after this: the database closes right behind it. */
    close() {
      closed = true;
      for (const timer of [quiet, longest, retry, again]) clearTimeout(timer);
      for (const dir of [...watchers.keys()]) unwatch(dir);
    },
  };
}

module.exports = { createKnowledgeIndex };
