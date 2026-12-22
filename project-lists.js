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

const empty = () => ({ projects: [], allProjects: [], tree: { projects: [] }, treeAll: { projects: [] } });

/**
 * indexed()       whether there is anything to list yet; populate() fills it and tells the windows
 * reconcile()     checks every folder of the projects folder against the index; a promise
 * checkedAt()     when another one did the same last
 * watching()      whether the watcher runs. If not, every read checks, at most once in SHARE_MS
 * stamp()         moves with everything the lists are built from
 * buildLists()    { projects, allProjects }: without and with the archived sessions
 * buildTrees(l)   one project tree for each list in l
 */
function createProjectLists({ indexed, populate, reconcile, watching, stamp, buildLists, buildTrees, log, checkedAt: checkedElsewhere = () => -Infinity, now = () => performance.now() }) {
  let checkedAt = -Infinity;
  let checking = null;
  let last = null; // { at, stamp, answer }

  function trees(lists) {
    try { return buildTrees(lists); } catch (err) {
      log.error('[projects] the project tree could not be built', err);
      return lists.map(() => ({ projects: [] }));
    }
  }

  /** One check for all who ask while it runs. */
  function check() {
    checking = checking || (async () => {
      try {
        await reconcile();
        checkedAt = now();
      } finally { checking = null; }
    })();
    return checking;
  }

  /** Never rejects: a read that fails answers what the last one did. A window changes only its own copy of the answer: every reply is a copy. */
  async function read() {
    try {
      if (!indexed()) {
        populate();
        return empty();
      }
      if (now() - Math.max(checkedAt, checkedElsewhere()) >= (watching() ? CHECK_EVERY_MS : SHARE_MS)) await check();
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
