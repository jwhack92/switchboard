'use strict';
// The folders with a star, which stand first in the Sessions list and in the
// Projects tab (a project by its root). Kept in main so that every window shows
// the same ones.

const STARS_KEY = 'starredProjects';

/** One folder, however it is written. */
function folderKey(folder, platform = process.platform) {
  const plain = platform === 'win32' ? folder.replace(/\\/g, '/').toLowerCase() : folder;
  return plain.length > 1 ? plain.replace(/\/+$/, '') : plain;
}

function createProjectStars({ getSetting, setSetting, broadcast, platform = process.platform }) {
  const key = (folder) => folderKey(folder, platform);

  function get() {
    const stored = getSetting(STARS_KEY);
    return Array.isArray(stored) ? stored.filter((folder) => typeof folder === 'string' && folder) : [];
  }

  function set(folder, on) {
    if (typeof folder !== 'string' || !folder) return get();
    const before = get();
    const others = before.filter((one) => key(one) !== key(folder));
    if ((others.length < before.length) === !!on) return before;
    const after = on ? [...others, folder] : others;
    setSetting(STARS_KEY, after);
    broadcast('project-stars', after);
    return after;
  }

  return { get, set };
}

module.exports = { STARS_KEY, createProjectStars, folderKey };
