'use strict';
const { fold, wordsOf } = require('./search-text');

/**
 * The search over sessions, for the sidebar and for the page of a project.
 * main.js loads this file after its reloader line: a change here needs an app restart.
 */

// The sidebar lays out every row it gets while a search is on. More than this are counted, not drawn.
const SHOWN = 200;

const timeOf = (s) => new Date(s.modified || 0).getTime() || 0;

/**
 * An asker is { window, page }: the search box of a window (page ''), or the page of a project in it
 * (page: which project). One asker waits for its newest search only; the older one ends.
 *
 * index                              search-store.js: query() and state()
 * titles()                           [{ id, title }] of every session, as db.js keeps them
 * sessions()                         every session: [{ sessionId, folder, modified, listed }];
 *                                    listed: the sidebar can show it
 * searchStart(words, { titleOnly })  the session ids db.js finds: title and the start of the text
 */
function createConversationSearch({ index, sessions, titles, searchStart }) {
  const running = new Set();   // { window, page, stop }

  /** Nobody waits for the searches of this asker any more; without a page, for those of the whole window. */
  function leave(window, page) {
    for (const search of running) {
      if (search.window !== window || (page !== undefined && search.page !== page)) continue;
      running.delete(search);
      search.stop.abort();
    }
  }

  /** find() for an asker. Null: nobody waits for it any more. */
  async function findFor(asker, ...args) {
    const search = { ...asker, stop: new AbortController() };
    running.add(search);
    try {
      return await find(search.stop.signal, ...args);
    } finally {
      running.delete(search);
    }
  }

  /** Whole conversations. What the start of each one gives is added while something is not read yet. */
  async function find(signal, list, words, passages = 0) {
    const titleOf = new Map(titles().map(({ id, title }) => [id, fold(title)]));
    const inTitle = words.map((w) => list.flatMap((s, place) => (titleOf.get(s.sessionId)?.includes(w) ? [place] : [])));
    const ask = () => index.query({ words, paths: list.map((s) => s.folder + '/' + s.sessionId), inTitle, passages }, signal);
    // A search sees the index as it was when it began: what was read meanwhile is not in its answer.
    let before = index.state();
    let answer = await ask();
    if (answer && !before.ready && index.state().ready) {
      before = index.state();
      answer = await ask();
    }
    if (signal.aborted) return null;
    const { ready, behind, failed, done, files } = index.state();
    const whole = !!answer && ready;
    const start = new Set(whole && !behind && !before.behind ? [] : searchStart(words));
    const found = new Set(answer ? answer.places : []);
    const passageAt = new Map(answer ? answer.passages.map((p, i) => [answer.places[i], p]) : []);

    const ids = [], passagesOf = {};
    list.forEach(({ sessionId }, place) => {
      if (!found.has(place) && !start.has(sessionId)) return;
      ids.push(sessionId);
      if (passageAt.get(place)) passagesOf[sessionId] = passageAt.get(place);
    });
    if (whole) return { ids, passages: passagesOf, coverage: 'whole' };
    return { ids, passages: passagesOf, coverage: answer && !failed ? 'reading' : 'start', done, files };
  }

  return {
    leave,
    /** The answer for the search box: { ids, shown, words, ... }, the newest session first. cancelled: see `asker` above. */
    async search(query, titleOnly = false, asker = {}) {
      leave(asker.window, asker.page);
      const words = wordsOf(query);
      if (!words.length) return { ids: [], shown: SHOWN, words };
      const list = sessions().filter((s) => s.listed).sort((a, b) => timeOf(b) - timeOf(a));
      if (titleOnly) {
        const found = new Set(searchStart(words, { titleOnly: true }));
        return { ids: list.map((s) => s.sessionId).filter((id) => found.has(id)), shown: SHOWN, words };
      }
      const found = await findFor(asker, list, words, SHOWN);
      return { ...(found || { ids: [], cancelled: true }), shown: SHOWN, words };
    },
    /** Which of these sessions match. */
    async within(query, sessionIds, asker = {}) {
      leave(asker.window, asker.page);
      const words = wordsOf(query);
      if (!words.length) return [];
      const wanted = new Set(sessionIds);
      return (await findFor(asker, sessions().filter((s) => wanted.has(s.sessionId)), words))?.ids || [];
    },
  };
}

module.exports = { createConversationSearch };
