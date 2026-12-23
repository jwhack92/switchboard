'use strict';
// session-copies.js: the files behind "Keep a copy": copies a transcript with its
// folder into the app's data folder, and puts it back. For a worker
// (workers/session-copies.js); session-keep.js says which and when.
//
//   <projects>/<folder>/<id>.jsonl      <->  <copies>/<id>/<id>.jsonl
//   <projects>/<folder>/<id>/...        <->  <copies>/<id>/<id>/...
//
// A copy is made beside the old one and takes its place when it is whole. What is
// put back never replaces a file. Links are not followed and not copied.
//
// What a copy has is not given up for less: a file of the folder that Claude Code has
// cleaned away stays in the next copy, and a transcript that lacks what the copy has
// (another conversation under the same id, or one that was cut off) does not replace it.
//
// All copies together have a limit. A copy that does not fit makes room: the ones of the
// sessions used longest ago go, of those that main says may go (makeRoom).
//
// <copies>/<id>/about.json says what the list needs of the session, for a database that
// does not know the copy.

const crypto = require('crypto');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { HELD, PATIENT_RETRY_MS } = require('./write-whole');

const { COPYFILE_EXCL, COPYFILE_FICLONE } = fs.constants;
const HEAD = 64 * 1024, TAIL = 4096;
const ABOUT = 'about.json';
const RETRY = { recursive: true, force: true, maxRetries: 5, retryDelay: 100 };

const isId = (id) => typeof id === 'string' && /^[\w-]{1,100}$/.test(id);
const isFolder = (name) => typeof name === 'string' && name !== '' && name !== '.' && name !== '..' && !/[\\/:\0]/.test(name);

const sizeOf = (files) => files.reduce((sum, file) => sum + file.size, 0);

/** The plain files under a folder, as { rel, size, mtimeMs }. None when it is not there. */
async function filesUnder(dir, rel = '') {
  let entries;
  try { entries = await fsp.readdir(path.join(dir, rel), { withFileTypes: true }); } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return [];
    throw err;
  }
  const files = [];
  for (const entry of entries) {
    const name = path.join(rel, entry.name);
    if (entry.isDirectory()) files.push(...await filesUnder(dir, name));
    else if (entry.isFile()) {
      const stat = await fsp.lstat(path.join(dir, name)).catch(() => null); // gone in between
      if (stat) files.push({ rel: name, size: stat.size, mtimeMs: Math.floor(stat.mtimeMs) });
    }
  }
  return files;
}

const plainFile = async (file) => { const stat = await fsp.lstat(file).catch(() => null); return stat?.isFile() ? stat : null; };
const plainDir = async (dir) => !!(await fsp.lstat(dir).catch(() => null))?.isDirectory();

/** Bytes of an open file; fewer where it ends. */
async function bytesAt(handle, at, length) {
  const { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, at);
  return buffer.subarray(0, bytesRead);
}

const messageIds = (head) => [...head.toString('latin1').matchAll(/"uuid":"([\w-]+)"/g)].map(([, id]) => id);

/** Whether a transcript has what its copy has. Claude Code only adds to one, but for a last message it takes back. */
async function holds(transcript, copied) {
  if (!await plainFile(copied)) return true;
  const own = await fsp.open(transcript, 'r');
  try {
    const old = await fsp.open(copied, 'r');
    try {
      const size = (await own.stat()).size, had = (await old.stat()).size;
      if (size < had) { // cut off, when all of it is in the copy
        const from = Math.max(0, size - TAIL);
        if ((await bytesAt(own, from, size - from)).equals(await bytesAt(old, from, size - from))) return false;
      }
      const head = await bytesAt(own, 0, HEAD), before = await bytesAt(old, 0, HEAD);
      const ids = new Set(messageIds(head)), idsBefore = messageIds(before);
      if (idsBefore.length) return idsBefore.some((id) => ids.has(id));
      const most = Math.min(before.length, TAIL);
      return head.subarray(0, most).equals(before.subarray(0, most));
    } finally { await old.close(); }
  } finally { await own.close(); }
}

/** On the disk, and not only on its way there: the old copy goes once the new one has its place. */
async function flush(file) {
  let handle;
  try { handle = await fsp.open(file, 'r+'); } catch (err) {
    if (err.code === 'EACCES' || err.code === 'EPERM') return; // it is read-only, as its original
    throw err;
  }
  try { await handle.sync(); } finally { await handle.close(); }
}

/** A virus scanner can hold a new folder for a moment on Windows. */
async function rename(from, to) {
  for (let i = 0; ; i++) {
    try { await fsp.rename(from, to); return; } catch (err) {
      if (i === PATIENT_RETRY_MS.length || !HELD.has(err.code)) throw err;
      await new Promise((done) => setTimeout(done, PATIENT_RETRY_MS[i]));
    }
  }
}

function createSessionCopies({ projectsDir, copiesDir }) {
  const sourceOf = (folder, id) => {
    if (!isId(id) || !isFolder(folder)) throw new Error('This is no session.');
    return path.join(projectsDir, folder, id);
  };
  const placeOf = (id) => path.join(copiesDir, id);

  /** What a run that was cut off left behind. */
  async function tidy() {
    const names = await fsp.readdir(copiesDir).catch(() => []);
    for (const name of names) {
      const [, id, kind] = /^\.([\w-]+)\.(part|old)$/.exec(name) || [];
      if (!id) continue;
      try {
        if (kind === 'old' && !names.includes(id)) await rename(path.join(copiesDir, name), placeOf(id));
        else await fsp.rm(path.join(copiesDir, name), RETRY);
      } catch {} // one that is held must not stop the others; the next run tries again
    }
  }

  /**
   * known: { id: bytes } of the database. Told are the copies it does not know, as 'found', those that
   * are not there, as 'missing', those of another size, as 'size', and what nobody can name, as 'stray'.
   */
  async function compare(known, told) {
    const names = await fsp.readdir(copiesDir);
    for (const [id, was] of Object.entries(known)) {
      if (!isId(id)) continue;
      if (!await plainFile(path.join(placeOf(id), `${id}.jsonl`))) { told({ id, state: 'missing' }); continue; }
      const bytes = await bytesOf(placeOf(id)).catch(() => was);
      if (bytes !== was) told({ id, state: 'size', bytes });
    }
    for (const id of names) {
      if (!isId(id) || Object.hasOwn(known, id)) continue;
      const bytes = await bytesOf(placeOf(id)).catch(() => 0);
      try {
        const file = path.join(placeOf(id), ABOUT);
        const about = JSON.parse(await fsp.readFile(file, 'utf8'));
        if (isFolder(about?.folder) && await plainFile(path.join(placeOf(id), `${id}.jsonl`))) {
          told({ id, state: 'found', about, bytes, copiedAt: Math.floor((await fsp.stat(file)).mtimeMs) });
          continue;
        }
      } catch {} // without it nobody can say what it is a copy of
      if (bytes) told({ id, state: 'stray', bytes });
    }
  }

  /** Of the files of the session: what is said about it does not count. */
  const bytesOf = async (dir) => sizeOf((await filesUnder(dir)).filter(({ rel }) => rel !== ABOUT));

  /**
   * stamp: of the copy there is, or null. room: how many bytes may be used, that copy left out.
   * bytes: of that copy; one that has not as many is not whole. about: what the list needs of the session.
   * Answers { state }: 'same', 'full' (no room, with how much is short), 'gone' (no transcript to copy), 'other' (the transcript
   * lacks what the copy has, which stays) or 'copied' with { stamp, bytes }.
   */
  async function copy({ id, folder, stamp, room, bytes: known, about }) {
    const source = sourceOf(folder, id);
    const transcript = await plainFile(source + '.jsonl');
    if (!transcript || !transcript.size) return { state: 'gone' }; // an empty one must not replace a copy
    const files = await plainDir(source) ? await filesUnder(source) : [];
    const all = [{ rel: '', size: transcript.size, mtimeMs: Math.floor(transcript.mtimeMs) }, ...files.sort((a, b) => (a.rel < b.rel ? -1 : 1))];
    const now = crypto.createHash('sha1').update(JSON.stringify(all.map((file) => [file.rel, file.size, file.mtimeMs]))).digest('hex');
    const place = placeOf(id);
    const copied = path.join(place, `${id}.jsonl`);
    if (now === stamp && await plainFile(copied) && (known === undefined || await bytesOf(place) === known)) return { state: 'same' };
    if (!await holds(source + '.jsonl', copied)) return { state: 'other' };
    const rels = new Set(files.map(({ rel }) => rel));
    const cleaned = (await filesUnder(path.join(place, id))).filter(({ rel }) => !rels.has(rel));
    const short = sizeOf(all) + sizeOf(cleaned) - room;
    if (short > 0) return { state: 'full', short };

    const part = path.join(copiesDir, `.${id}.part`), old = path.join(copiesDir, `.${id}.old`);
    await fsp.rm(part, RETRY);
    await fsp.mkdir(part, { recursive: true });
    try {
      try { await fsp.copyFile(source + '.jsonl', path.join(part, `${id}.jsonl`), COPYFILE_FICLONE); } catch (err) {
        if (err.code === 'ENOENT') return { state: 'gone' };
        throw err;
      }
      await flush(path.join(part, `${id}.jsonl`));
      const from = async (dir, rel) => {
        const to = path.join(part, id, rel);
        await fsp.mkdir(path.dirname(to), { recursive: true });
        try { await fsp.copyFile(path.join(dir, rel), to, COPYFILE_FICLONE); return true; } catch (err) {
          if (err.code === 'ENOENT') return false; // cleaned away since it was listed
          throw err;
        }
      };
      for (const { rel } of files) if (!await from(source, rel)) await from(path.join(place, id), rel);
      for (const { rel } of cleaned) await from(path.join(place, id), rel);
      const bytes = await bytesOf(part); // a transcript can have grown since it was looked at
      if (about) await fsp.writeFile(path.join(part, ABOUT), JSON.stringify(about));
      const had = await plainDir(place);
      if (had) { await fsp.rm(old, RETRY); await rename(place, old); }
      try { await rename(part, place); } catch (err) {
        if (had) await rename(old, place);
        throw err;
      }
      await fsp.rm(old, RETRY).catch(() => {}); // tidy() takes it the next time
      return { state: 'copied', stamp: now, bytes };
    } finally {
      await fsp.rm(part, RETRY).catch(() => {});
    }
  }

  /** Deletes a copy. Without `sure` only while the original is there and has all of it. left: some of its files are still there, out of the way. */
  async function drop({ id, folder, sure = false }) {
    if (!sure) {
      const transcript = sourceOf(folder, id) + '.jsonl';
      if (!(await plainFile(transcript))?.size || !await holds(transcript, path.join(placeOf(id), `${id}.jsonl`))) return { state: 'needed' };
    }
    if (!isId(id)) throw new Error('This is no session.');
    // Away in one step: what is left of a copy after a cut must not pass for one.
    const part = path.join(copiesDir, `.${id}.part`);
    await fsp.rm(part, RETRY);
    if (await plainDir(placeOf(id))) await rename(placeOf(id), part);
    const left = await fsp.rm(part, RETRY).then(() => false, () => true); // tidy() takes it the next time
    return { state: 'dropped', left };
  }

  /** A file at its place, whole or not at all, and never over another one. Its time is now: by its old one Claude Code would delete it again at once. */
  async function place(from, to) {
    const part = path.join(path.dirname(to), `.${path.basename(to)}.switchboard-part`); // always the same: what a cut leaves goes with the next try
    await fsp.rm(part, RETRY);
    try {
      await fsp.copyFile(from, part, COPYFILE_EXCL | COPYFILE_FICLONE);
      const now = new Date();
      await fsp.utimes(part, now, now);
      try { await fsp.link(part, to); } catch (err) {
        if (err.code === 'EEXIST') throw err;
        // A disk without hard links. Not a second copy: a cut would leave half a transcript under its name.
        if (await fsp.lstat(to).catch(() => null)) throw Object.assign(new Error('There is a file already.'), { code: 'EEXIST' });
        await fsp.rename(part, to);
      }
    } finally {
      await fsp.rm(part, RETRY).catch(() => {});
    }
  }

  /** Answers { state: 'back' }, or 'there' when Claude Code has a transcript of this id again. The copy stays. */
  async function putBack({ id, folder }) {
    const target = sourceOf(folder, id), from = path.join(placeOf(id), id);
    if (!await plainFile(from + '.jsonl')) throw new Error('The copy is not there any more.');
    if (await fsp.lstat(target + '.jsonl').catch(() => null)) return { state: 'there' };
    const made = [];
    try {
      await fsp.mkdir(path.dirname(target), { recursive: true });
      for (const { rel } of await filesUnder(from)) {
        const to = path.join(target, rel);
        await fsp.mkdir(path.dirname(to), { recursive: true });
        try { await place(path.join(from, rel), to); made.push(to); } catch (err) { if (err.code !== 'EEXIST') throw err; }
      }
      // Last: with it the session is there, for Claude Code and for the app.
      await place(from + '.jsonl', target + '.jsonl');
    } catch (err) {
      for (const file of made) await fsp.rm(file, { force: true }).catch(() => {});
      if (err.code === 'EEXIST') return { state: 'there' };
      throw err;
    }
    return { state: 'back' };
  }

  const does = { drop, putBack };

  /**
   * One after the other. usedBytes: of all copies; limitBytes: how much they may use.
   * told({ id, state, ... }) after each, state 'failed' with { error }. known: the copies
   * the database has, to be told what it does not know (compare).
   * spare: the copies that may go when there is no room, as { id, folder, bytes, usedMs }, the first to go
   * first. Told as 'evicted' with { bytes }, or as 'held' with { error } when one could not be deleted.
   */
  async function run(jobs, { usedBytes = 0, limitBytes = Infinity, known = null, spare = [] } = {}, told = () => {}) {
    await fsp.mkdir(copiesDir, { recursive: true });
    await tidy();
    if (known) await compare(known, told);
    let used = usedBytes;
    const going = new Map(spare.map((one) => [one.id, one]));
    const evicted = new Set();
    let held = 0; // bytes of those that will go later: no newer one goes in their place

    /** Deletes the first of `list` until `short` bytes are free. Answers whether they are. */
    async function makeRoom(short, list) {
      let open = short - held;
      for (const one of list) {
        if (open <= 0) break;
        going.delete(one.id);
        try {
          const { state, left } = await drop({ id: one.id, folder: one.folder });
          if (state !== 'dropped') continue; // the last one of its session: the next one goes instead
          evicted.add(one.id);
          used -= one.bytes;
          short -= one.bytes;
          told({ id: one.id, state: 'evicted', bytes: one.bytes, left });
        } catch (err) {
          held += one.bytes;
          told({ id: one.id, state: 'held', error: err.message });
        }
        open -= one.bytes;
      }
      return short <= 0;
    }
    const keepLimit = () => makeRoom(used - limitBytes, [...going.values()]);

    async function copyWithRoom(job) {
      if (evicted.has(job.id)) return { state: 'full' }; // it would come and go
      const roomNow = () => limitBytes - (used - (job.bytes || 0));
      const answer = await copy({ ...job, room: roomNow() });
      if (answer.state !== 'full') return answer;
      const older = [...going.values()].filter((one) => one.id !== job.id && (job.pinned || one.usedMs < job.usedMs));
      // Nothing goes for a copy that has no room even then.
      if (sizeOf(older.map(({ bytes }) => ({ size: bytes }))) < answer.short || !await makeRoom(answer.short, older)) return { state: 'full' };
      return copy({ ...job, room: roomNow() });
    }

    let kept = false; // whether what was there is below the limit, as far as that goes
    for (const job of jobs) {
      if (job.does === 'copy' && !kept) { await keepLimit(); kept = true; }
      let answer;
      try {
        answer = job.does === 'copy' ? await copyWithRoom(job) : await does[job.does](job);
        if (answer.state === 'copied') {
          used += answer.bytes - (job.bytes || 0);
          if (going.has(job.id)) going.get(job.id).bytes = answer.bytes;
        }
        if (answer.state === 'dropped') used -= job.bytes || 0;
      } catch (err) {
        answer = { state: 'failed', error: err.message };
      }
      told({ id: job.id, ...answer });
    }
    await keepLimit(); // also when nothing was copied, and for a transcript that grew while it was
  }

  return { run };
}

module.exports = { createSessionCopies, isId, isFolder };
