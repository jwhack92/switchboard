'use strict';
// pulls-made.js: the pull requests that were made in the app (pull-make.js), and the
// sessions they are of. Claude Code writes the ones a session opens into the
// transcript, and the index keeps those (public/pull-requests.js). A transcript is not
// the app's to write in, so these are kept here and put between the others.

const { linkOf, linksOf } = require('./public/pull-requests');

const KEPT = 300;
const isText = (value) => typeof value === 'string';

/** load(), save(list): over a restart. */
function createPullsMade({ load, save, log }) {
  let list = null; // { url, repo, branch, sessions: { id: the newest one it had before, or '' } }, the oldest first

  function all() {
    if (!list) {
      let had = [];
      try { had = load(); } catch (err) { log.warn('[pulls-made] load:', err.message); }
      list = (Array.isArray(had) ? had : []).filter((one) => one && linkOf(one.url) && isText(one.repo) && isText(one.branch) && one.sessions && typeof one.sessions === 'object');
    }
    return list;
  }

  /** ids: the sessions it is of. keptOf(id): what the index has of one. */
  function add({ url, repo, branch }, ids, keptOf = () => null) {
    const one = all().find((other) => other.url === url) || { url, repo, branch, sessions: {} };
    const before = Object.keys(one.sessions).length;
    for (const id of ids) if (!Object.hasOwn(one.sessions, id)) one.sessions[id] = linksOf(keptOf(id))[0]?.url || '';
    if (all().includes(one) && Object.keys(one.sessions).length === before) return false;
    list = [...all().filter((other) => other !== one), one].slice(-KEPT);
    save(list);
    return true;
  }

  /** What the index kept of a session, as its text, with these in their places. */
  function within(id, kept) {
    const mine = all().filter((one) => Object.hasOwn(one.sessions, id));
    if (!mine.length) return kept || null;
    const urls = linksOf(kept).reverse().map(({ url }) => url);
    for (const { url, sessions } of mine) if (!urls.includes(url)) urls.splice(urls.indexOf(sessions[id]) + 1 || (sessions[id] ? urls.length : 0), 0, url);
    return JSON.stringify(urls);
  }

  /** The same for a list of links, the newest first. */
  const among = (id, links) => linksOf(within(id, JSON.stringify(links.map(({ url }) => url).reverse())));

  /** The newest one of a branch, or null. */
  const ofBranch = (repo, branch) => all().findLast((one) => one.repo.toLowerCase() === repo.toLowerCase() && one.branch === branch)?.url || null;

  /** All of them, with the branch each was made of. */
  const branches = () => all().map(({ url, branch }) => ({ url, branch }));

  return { add, within, among, ofBranch, branches };
}

module.exports = { createPullsMade };
