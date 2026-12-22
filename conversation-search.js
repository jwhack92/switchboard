'use strict';
const { fold, wordsOf, numberedAt } = require('./search-text');
const { idQuery, isWholeId, pullRequestQuery } = require('./public/session-lookup');
const { newestFirst } = require('./newest-first');
const { labelQuery, sessionsWithLabels } = require('./public/session-labels');

/**
 * The search over sessions, for the sidebar and for the page of a project.
 * main.js loads this file after its reloader line: a change here needs an app restart.
 */

// The sidebar lays out every row it gets while a search is on. More than this are counted, not drawn.
const SHOWN = 200;

/**
 * An asker is { window, page }: the search box of a window (page ''), its quick switcher (page 'switcher'),
 * or the page of a project in it (page: which project). One asker waits for its newest search only; the older one ends.
 *
 * index                              search-store.js: query() and state()
 * titles()                           [{ id, title }] of every session, as db.js keeps them
 * sessions()                         every session: [{ sessionId, folder, modified, listed }];
 *                                    listed: the sidebar can show it
 * searchStart(words, { titleOnly })  the session ids db.js finds: title and the start of the text
 * labels()                           Map of session id -> its labels, of those that have some
 */
function createConversationSearch({ index, sessions, titles, searchStart, labels = () => new Map() }) {
  const running = new Set();   // { window, page, stop }

  /** Nobody waits for the searches of this asker any more; without a page, for those of the whole window. */
  function leave(window, page) {
    for (const search of running) {
      if (search.window !== window || (page !== undefined && search.page !== page)) continue;
      running.delete(search);
      search.stop.abort();
    }
  }

  /** findAny() for an asker. Null: nobody waits for it any more. */
  async function findFor(asker, ...args) {
    const search = { ...asker, stop: new AbortController() };
    running.add(search);
    try {
      return await findAny(search.stop.signal, ...args);
    } finally {
      running.delete(search);
    }
  }

  /** What "label:x" in a search leaves of a list, and the other words. */
  function byLabel(query, list) {
    const { labels: wanted, rest } = labelQuery(query);
    if (!wanted.length) return { list: list(), rest, all: false };
    const found = sessionsWithLabels(wanted, labels());
    return { list: list().filter((s) => found.has(s.sessionId)), rest, all: !wordsOf(rest).length };
  }

  /** Whole conversations. What the start of each one gives is added while something is not read yet. */
  async function find(signal, list, words, passages = 0, numbered = false) {
    const has = (text, word) => (numbered ? numberedAt(text, word) !== -1 : text.includes(word));
    const titleOf = new Map(titles().map(({ id, title }) => [id, fold(title)]));
    const inTitle = words.map((w) => list.flatMap((s, place) => (has(titleOf.get(s.sessionId) || '', w) ? [place] : [])));
    const ask = () => index.query({ words, paths: list.map((s) => s.folder + '/' + s.sessionId), inTitle, passages, ...(numbered && { numbered }) }, signal);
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

  const titledNumber = (words) => titles().filter(({ title }) => words.some((w) => numberedAt(fold(title), w) !== -1)).map(({ id }) => id);

  /** What find() answers, for the sessions that name a pull request in any of these ways. */
  async function findNumbered(signal, list, words, passages) {
    const answers = [];
    for (const word of words) {
      const answer = await find(signal, list, [word], passages, true);
      if (!answer) return null;
      answers.push(answer);
    }
    const found = new Set(answers.flatMap((a) => a.ids));
    return {
      ...(answers.find((a) => a.coverage !== 'whole') || answers[0]),
      ids: list.map((s) => s.sessionId).filter((id) => found.has(id)),
      passages: Object.assign({}, ...answers.map((a) => a.passages)),
    };
  }

  /**
   * What the words of a query find in this list, and the session whose id was typed. words: those
   * to mark in the text. A whole id means one session; its beginning can be a word as well.
   */
  async function findAny(signal, list, query, passages) {
    const words = wordsOf(query);
    const id = idQuery(query);
    const byId = id ? list.filter((s) => s.sessionId.startsWith(id)).map((s) => s.sessionId) : [];
    if (byId.length && isWholeId(id)) return { ids: byId, passages: {}, coverage: 'whole', words: [] };
    const pr = pullRequestQuery(query);
    if (pr) {
      const answer = await findNumbered(signal, list, pr.any, passages);
      if (!answer) return null;
      if (answer.ids.length || !pr.orElse) return { ...answer, words: pr.any };
      const other = await findNumbered(signal, list, pr.orElse, passages);
      return other && { ...other, words: pr.orElse };
    }
    const answer = await find(signal, list, words, passages);
    if (!answer) return null;
    if (!byId.length) return { ...answer, words };
    const found = new Set([...byId, ...answer.ids]);
    return { ...answer, ids: list.map((s) => s.sessionId).filter((one) => found.has(one)), words };
  }

  return {
    leave,
    /**
     * The answer for the search box: { ids, shown, words, ... }, the newest session first.
     * asker: see above, with `only`: these sessions alone. cancelled: nobody waits for it any more.
     */
    async search(typed, titleOnly = false, { only = null, ...asker } = {}) {
      leave(asker.window, asker.page);
      if (!wordsOf(typed).length) return { ids: [], shown: SHOWN, words: [] };
      const wanted = only && new Set(only);
      const { list, rest: query, all } = byLabel(typed, () => newestFirst(sessions().filter((s) => s.listed && (!wanted || wanted.has(s.sessionId)))));
      const words = wordsOf(query);
      if (all) return { ids: list.map((s) => s.sessionId), shown: SHOWN, words, passages: {}, coverage: 'whole' };
      if (titleOnly) {
        const id = idQuery(query);
        const pr = pullRequestQuery(query);
        const found = new Set(pr ? titledNumber(pr.any) : searchStart(words, { titleOnly: true }));
        if (id) for (const s of list) if (s.sessionId.startsWith(id)) found.add(s.sessionId);
        return { ids: list.map((s) => s.sessionId).filter((id) => found.has(id)), shown: SHOWN, words };
      }
      const found = await findFor(asker, list, query, SHOWN);
      return found ? { ...found, shown: SHOWN } : { ids: [], cancelled: true, shown: SHOWN, words };
    },
    /** Which of these sessions match. */
    async within(typed, sessionIds, asker = {}) {
      leave(asker.window, asker.page);
      if (!wordsOf(typed).length) return [];
      const wanted = new Set(sessionIds);
      const { list, rest, all } = byLabel(typed, () => sessions().filter((s) => wanted.has(s.sessionId)));
      return all ? list.map((s) => s.sessionId) : (await findFor(asker, list, rest))?.ids || [];
    },
  };
}

module.exports = { createConversationSearch };
