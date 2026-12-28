'use strict';
// known-folders.js: the folders that the page Changes may show and change without a project (changed-folders.js).
//
// The Git functions of a project take the id of the project and one of its folders, and
// refuse every other folder. For such a folder the id is "folder:" and its path. It is
// good only once main itself found the folder: from the sessions, never from a path that
// a page names. Nothing is written for it, and there is no project.

const { fileKey } = require('./file-identity');

const MARK = 'folder:';
const KEPT = 2000;

const folders = new Map(); // where it really is (file-identity.js) → the path, as git spells it

const isFolderId = (id) => typeof id === 'string' && id.startsWith(MARK);
const idOf = (folder) => MARK + folder;

/** From now on this folder can be asked for. Answers the path it goes by: another spelling of it is the same folder. */
function add(folder) {
  const key = fileKey(folder);
  if (!folders.has(key)) {
    if (folders.size >= KEPT) folders.delete(folders.keys().next().value);
    folders.set(key, folder);
  }
  return folders.get(key);
}

/** The path behind an id, exactly as it was given out, or null. */
function pathOf(id) {
  if (!isFolderId(id)) return null;
  const folder = id.slice(MARK.length);
  for (const known of folders.values()) if (known === folder) return known;
  return null;
}

module.exports = { isFolderId, idOf, add, pathOf, clear: () => folders.clear() };
