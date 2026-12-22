'use strict';
// git-pictures.js: a picture as it was and as it is, for the Changes view and
// the History view. A diff only says that the two differ.
//
// What the file viewer shows as a picture is one here, up to the same size
// (project-files.js). A file on disk is read by the viewer's own function, and
// one in the repository through git, by the `read` of whoever asks (git.js or
// git-graph-service.js): no filter, no fetch.
//
// Each side is { mimeType, bytes, base64 }, { error } with the reason why it is
// not shown, or null when the file is not there on that side.

const { pictureMimeType, readPreviewFile, resolveProjectEntry, MAX_MEDIA_PREVIEW_BYTES } = require('./project-files');

const TOO_LARGE = { error: 'Too large to be shown here.' };
const IN_LFS = { error: 'Kept in Git LFS, which is not read here.' };
const LFS_POINTER = Buffer.from('version https://git-lfs.github.com/spec/v1');

/** The file `name` in a commit. rev is a hash or HEAD. */
async function storedPicture(read, root, rev, name) {
  const { stdout } = await read(['ls-tree', '-z', '-l', '--full-tree', rev, '--', name], root);
  const [, mode, hash, size] = /^(\d+) blob ([0-9a-f]+) +(\d+)\t/.exec(stdout) || [];
  if (!hash) return null;
  if (mode === '120000') return { error: 'A link to another file.' };
  if (Number(size) > MAX_MEDIA_PREVIEW_BYTES) return TOO_LARGE;
  const { stdout: base64 } = await read(['cat-file', 'blob', hash], root, { maxBytes: MAX_MEDIA_PREVIEW_BYTES, encoding: 'base64' });
  if (Buffer.from(base64.slice(0, 64), 'base64').subarray(0, LFS_POINTER.length).equals(LFS_POINTER)) return IN_LFS;
  return { mimeType: pictureMimeType(name), bytes: Number(size), base64 };
}

/** The file `name` on disk, when git has it or lists it as new: not one that is ignored. */
async function diskPicture(read, root, name) {
  const { stdout } = await read(['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', name], root);
  if (!stdout) return null;
  try {
    const { resolved } = resolveProjectEntry(root, name); // refuses a link that leads out of the repository
    const { mimeType, base64 } = readPreviewFile(resolved, root);
    if (!mimeType) return { error: 'A link to another file.' };
    return { mimeType, bytes: Buffer.byteLength(base64, 'base64'), base64 };
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    return err.code === 'PREVIEW_UNAVAILABLE' ? TOO_LARGE : { error: err.message };
  }
}

/** One side that cannot be read says so, and the other is shown all the same. */
async function sideOf(asked) {
  try { return await asked; } catch (err) {
    return { error: /unable to read|promisor|lazy fetching/i.test(err.message) ? 'Not on this computer (a partial clone).' : err.message };
  }
}

/**
 * { before, after } of a picture. The names are those in the repository (git.js safeRelative).
 *   from   the commit before, null when there is none
 *   to     the commit after, null for the file on disk
 */
async function picturesOf(read, root, { from, to, name, oldName = name }) {
  if (!pictureMimeType(name)) throw new Error('This is not a picture');
  const [before, after] = await Promise.all([
    from && pictureMimeType(oldName) ? sideOf(storedPicture(read, root, from, oldName)) : null,
    sideOf(to ? storedPicture(read, root, to, name) : diskPicture(read, root, name)),
  ]);
  return { before, after };
}

module.exports = { picturesOf };
