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

const crypto = require('crypto');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');

const { COPYFILE_EXCL, COPYFILE_FICLONE } = fs.constants;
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

/** A virus scanner can hold a new folder for a moment on Windows. */
async function rename(from, to) {
  for (let i = 0; ; i++) {
    try { await fsp.rename(from, to); return; } catch (err) {
      if (i === 5 || !['EPERM', 'EACCES', 'EBUSY'].includes(err.code)) throw err;
      await new Promise((done) => setTimeout(done, 100 * (i + 1)));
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
   * stamp: of the copy there is, or null. room: how many bytes may be used, that copy left out.
   * Answers { state }: 'same', 'full' (no room), 'gone' (no transcript to copy) or 'copied' with { stamp, bytes }.
   */
  async function copy({ id, folder, stamp, room }) {
    const source = sourceOf(folder, id);
    const transcript = await plainFile(source + '.jsonl');
    if (!transcript || !transcript.size) return { state: 'gone' }; // an empty one must not replace a copy
    const files = await plainDir(source) ? await filesUnder(source) : [];
    const all = [{ rel: '', size: transcript.size, mtimeMs: Math.floor(transcript.mtimeMs) }, ...files.sort((a, b) => (a.rel < b.rel ? -1 : 1))];
    const now = crypto.createHash('sha1').update(JSON.stringify(all.map((file) => [file.rel, file.size, file.mtimeMs]))).digest('hex');
    const place = placeOf(id);
    if (now === stamp && await plainFile(path.join(place, `${id}.jsonl`))) return { state: 'same' };
    if (sizeOf(all) > room) return { state: 'full' };

    const part = path.join(copiesDir, `.${id}.part`), old = path.join(copiesDir, `.${id}.old`);
    await fsp.rm(part, RETRY);
    await fsp.mkdir(part, { recursive: true });
    try {
      try { await fsp.copyFile(source + '.jsonl', path.join(part, `${id}.jsonl`), COPYFILE_FICLONE); } catch (err) {
        if (err.code === 'ENOENT') return { state: 'gone' };
        throw err;
      }
      for (const { rel } of files) {
        const to = path.join(part, id, rel);
        await fsp.mkdir(path.dirname(to), { recursive: true });
        await fsp.copyFile(path.join(source, rel), to, COPYFILE_FICLONE).catch((err) => { if (err.code !== 'ENOENT') throw err; });
      }
      const had = await plainDir(place);
      if (had) { await fsp.rm(old, RETRY); await rename(place, old); }
      try { await rename(part, place); } catch (err) {
        if (had) await rename(old, place);
        throw err;
      }
      await fsp.rm(old, RETRY).catch(() => {}); // tidy() takes it the next time
    } finally {
      await fsp.rm(part, RETRY).catch(() => {});
    }
    return { state: 'copied', stamp: now, bytes: sizeOf(all) };
  }

  /** Deletes a copy. Without `sure` only while the original is there. */
  async function drop({ id, folder, sure = false }) {
    if (!sure && !await plainFile(sourceOf(folder, id) + '.jsonl')) return { state: 'needed' };
    if (!isId(id)) throw new Error('This is no session.');
    await fsp.rm(placeOf(id), RETRY);
    return { state: 'dropped' };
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

  const does = { copy, drop, putBack };

  /**
   * One after the other. usedBytes: of all copies; limitBytes: how much they may use.
   * told({ id, state, ... }) after each, state 'failed' with { error }.
   */
  async function run(jobs, { usedBytes = 0, limitBytes = Infinity } = {}, told = () => {}) {
    await fsp.mkdir(copiesDir, { recursive: true });
    await tidy();
    let used = usedBytes;
    for (const job of jobs) {
      let answer;
      try {
        answer = await does[job.does]({ ...job, room: limitBytes - (used - (job.bytes || 0)) });
        if (answer.state === 'copied') used += answer.bytes - (job.bytes || 0);
        if (answer.state === 'dropped') used -= job.bytes || 0;
      } catch (err) {
        answer = { state: 'failed', error: err.message };
      }
      told({ id: job.id, ...answer });
    }
  }

  return { run };
}

module.exports = { createSessionCopies, isId, isFolder };
