'use strict';
// pull-make-ipc.js: the channels of "Make a pull request…" (pull-make.js) and of
// "Show the log" (pull-log.js).
//
// The page names a place: { session }, or { projectId, folderPath }, a folder attached
// to a project. Main looks it up. Every answer is { ok: true, ... } or
// { ok: false, error, output, stale }. stale: look again, something has moved.

const path = require('path');
const { withoutFolders } = require('./log-detail');

const isShare = (folder) => /^[\\/]{2}/.test(folder);

/**
 * cachedFolder(id), liveFolder(id): where a session wrote its transcript, and where it was started
 * isSession(id)
 * made: pulls-made.js. keptOf(id): the pull requests of a session, as the list has them
 * changed(): a session has one more
 * told(event, folder, { wide }): the other windows read the folder again (folder-told.js)
 */
function registerPullMakeIpc({ ipcMain, log, projects, cachedFolder, liveFolder, isSession, made, keptOf, changed, told = () => {},
  create = require('./pull-make').createPullMake, createLog = require('./pull-log').createPullLog }) {
  const pulls = create({ log, madeFor: made.ofBranch });
  const logs = createLog({ log });

  function folderOf(place) {
    if (typeof place?.session !== 'string') return projects.attachedFolder(place?.projectId, place?.folderPath).path;
    // A share only when the user has opened the session there: else it is a name in a transcript.
    const [cached, live] = [cachedFolder(place.session), liveFolder(place.session)];
    const usable = (folder) => typeof folder === 'string' && path.isAbsolute(folder);
    const folder = usable(cached) && (!isShare(cached) || cached === live) ? cached : usable(live) ? live : null;
    if (!folder) throw new Error('The folder of this session is not known.');
    return folder;
  }

  /** The sessions it is of now have it in their row, their menu and the header. */
  function keep(pull, { repo, branch }, place, sessions) {
    const ids = [...new Set([place.session, ...(Array.isArray(sessions) ? sessions.slice(0, 50) : [])])].filter((id) => typeof id === 'string' && isSession(id));
    if (made.add({ url: pull.url, repo, branch }, ids, keptOf)) changed();
  }

  // own: asks whether Git still answers for the checkout of this place (projects.js, holdCheckout).
  const actions = {
    facts: (folder) => pulls.facts(folder),
    async look(folder, _event, own, place, request) {
      const answer = await pulls.look(folder, { into: request?.into });
      await own.look(); // before anything is kept of it
      if (answer.existing) keep(answer.existing, answer, place, request?.sessions);
      return answer;
    },
    async make(folder, event, own, place, request) {
      const page = event.sender;
      const by = page.id; // it has none any more when it is gone
      // Its window is closed: nobody could press Stop, or hear how it ends.
      const end = () => pulls.stop(by);
      page.once('destroyed', end);
      const answer = await pulls.make(folder, request, { by, own }).finally(() => page.removeListener('destroyed', end));
      const pull = answer.pull || answer.existing;
      if (pull) keep(pull, answer, place, request?.sessions);
      if (answer.pushed) told(event, folder, { wide: true });
      return answer;
    },
  };

  const failure = (what, err) => {
    log.info(`[pull-make] ${what}: ${err.stale ? 'something has moved' : withoutFolders(err.message)}`); // that names repositories and branches
    return { ok: false, error: err.message, output: err.output || '', stale: !!err.stale };
  };

  ipcMain.handle('pull-make', async (event, action, place, request) => {
    try {
      if (action === 'stop') { pulls.stop(event.sender.id, request); return { ok: true }; }
      if (!Object.hasOwn(actions, action)) throw new Error('Unknown action');
      const folder = folderOf(place);
      const own = await (typeof place?.session === 'string' ? projects.holdCheckout(null, folder) : projects.holdCheckout(place.projectId, place.folderPath));
      const answer = await actions[action](folder, event, own, place, request);
      if (action === 'facts') await own.look();
      return { ok: true, ...answer };
    } catch (err) { return failure(action, err); }
  });
  ipcMain.handle('pull-log', async (_event, url) => {
    try { return { ok: true, ...await logs.read(url) }; } catch (err) { return failure('log', err); }
  });
  return { running: pulls.running };
}

module.exports = { registerPullMakeIpc };
