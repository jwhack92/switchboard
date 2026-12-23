'use strict';

/**
 * The one read behind the sidebar and the Projects tab. One change makes every window ask at about
 * the same time: they share one check of the projects folder and one build of the lists.
 * main.js loads this file after its reloader line: a change here needs an app restart.
 */

// The watcher reports changes as they come, and checks every folder itself after missed ones. This
// check is only for a change it lost without noticing.
const CHECK_EVERY_MS = 30000;
// The trees also hold what is on disk in a project folder, which no stamp covers.
const SHARE_MS = 2000;
// A disk that does not answer must not keep the list empty: the index holds what was there last.
const CHECK_WAIT_MS = 10000;

const empty = () => ({ projects: [], allProjects: [], tree: { projects: [] }, treeAll: { projects: [] } });

/**
 * indexed()       whether there is anything to list yet; populate() fills it and tells the windows
 * reconcile()     checks every folder of the projects folder against the index. A promise; who asks meanwhile shares it
 * checkedAt()     when that was done last, by whom ever
 * recheck()       the same in the background; tells the windows itself when it finds something
 * watching()      whether the watcher runs. If not, every read checks, at most once in SHARE_MS
 * stamp()         moves with everything the lists are built from
 * buildLists()    { projects, allProjects }: without and with the archived sessions
 * buildTrees(l)   one project tree for each list in l
 * isOver()        the app ends and its database is closed: who still asks gets the last answer
 */
function createProjectLists({ indexed, populate, reconcile, recheck, checkedAt, watching, stamp, buildLists, buildTrees, isOver = () => false, log, now = () => performance.now(), waitMs = CHECK_WAIT_MS }) {
  let last = null; // { at, stamp, answer }
  let late = false; // a check took longer than anybody waits

  /** Waits for the check. One that takes too long goes on, and tells the windows what it finds. */
  async function checkFirst() {
    let timer;
    const tooLong = new Promise((resolve) => { timer = setTimeout(resolve, waitMs, true); });
    try { late = (await Promise.race([reconcile().then(() => false), tooLong])); } finally { clearTimeout(timer); }
    if (late) recheck();
  }

  function trees(lists) {
    try { return buildTrees(lists); } catch (err) {
      log.error('[projects] the project tree could not be built', err);
      return lists.map(() => ({ projects: [] }));
    }
  }

  /** Never rejects: a read that fails answers what the last one did. A window changes only its own copy of the answer: every reply is a copy. */
  async function read() {
    if (isOver()) return last ? last.answer : empty();
    try {
      if (!indexed()) {
        populate();
        return empty();
      }
      const isWatched = watching();
      if (now() - checkedAt() >= (isWatched ? CHECK_EVERY_MS : SHARE_MS)) {
        // The first answer has to be right. Later the check is a safety net, and nobody waits for it.
        if (late || (isWatched && checkedAt() > -Infinity)) recheck();
        else await checkFirst();
        if (isOver()) return last ? last.answer : empty();
      }
      if (last && last.stamp === stamp() && now() - last.at < SHARE_MS) return last.answer;
      const { projects, allProjects } = buildLists();
      const [tree, treeAll] = trees([projects, allProjects]);
      // Stamped after the build, which may write a folder it had not seen. Nothing else runs in between.
      last = { at: now(), stamp: stamp(), answer: { projects, allProjects, tree, treeAll } };
      return last.answer;
    } catch (err) {
      log.error('[projects] the project lists could not be read', err);
      return last ? last.answer : empty();
    }
  }

  return { read };
}

module.exports = { createProjectLists };
