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
 * index                              search-store.js: query() and state()
 * titles()                           [{ id, title }] of every session, as db.js keeps them
 * sessions()                         every session: [{ sessionId, folder, modified, listed }];
 *                                    listed: the sidebar can show it
 * searchStart(words, { titleOnly })  the session ids db.js finds: title and the start of the text
 * labels()                           Map of session id -> its labels, of those that have some
 */
function createConversationSearch({ index, sessions, titles, searchStart, labels = () => new Map() }) {
  /** What "label:x" in a search leaves of a list, and the other words. */
  function byLabel(query, list) {
    const { labels: wanted, rest } = labelQuery(query);
    if (!wanted.length) return { list: list(), rest, all: false };
    const found = sessionsWithLabels(wanted, labels());
    return { list: list().filter((s) => found.has(s.sessionId)), rest, all: !wordsOf(rest).length };
  }

  /** Whole conversations. What the start of each one gives is added while something is not read yet. */
  async function find(list, words, passages = 0, numbered = false) {
    const has = (text, word) => (numbered ? numberedAt(text, word) !== -1 : text.includes(word));
    const titleOf = new Map(titles().map(({ id, title }) => [id, fold(title)]));
    const inTitle = words.map((w) => list.flatMap((s, place) => (has(titleOf.get(s.sessionId) || '', w) ? [place] : [])));
    const answer = await index.query({ words, paths: list.map((s) => s.folder + '/' + s.sessionId), inTitle, passages, ...(numbered && { numbered }) });
    const { ready, behind, failed, done, files } = index.state();
    const whole = !!answer && ready;
    const start = new Set(whole && !behind ? [] : searchStart(words));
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
  async function findNumbered(list, words, passages) {
    const answers = [];
    for (const word of words) answers.push(await find(list, [word], passages, true));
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
  async function findAny(list, query, passages) {
    const words = wordsOf(query);
    const id = idQuery(query);
    const byId = id ? list.filter((s) => s.sessionId.startsWith(id)).map((s) => s.sessionId) : [];
    if (byId.length && isWholeId(id)) return { ids: byId, passages: {}, coverage: 'whole', words: [] };
    const pr = pullRequestQuery(query);
    if (pr) {
      const answer = await findNumbered(list, pr.any, passages);
      if (answer.ids.length || !pr.orElse) return { ...answer, words: pr.any };
      return { ...(await findNumbered(list, pr.orElse, passages)), words: pr.orElse };
    }
    const answer = await find(list, words, passages);
    if (!byId.length) return { ...answer, words };
    const found = new Set([...byId, ...answer.ids]);
    return { ...answer, ids: list.map((s) => s.sessionId).filter((one) => found.has(one)), words };
  }

  return {
    /** The answer for the search box: { ids, shown, words, ... }, the newest session first. only: these sessions alone, or null. */
    async search(typed, titleOnly = false, only = null) {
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
      return { ...(await findAny(list, query, SHOWN)), shown: SHOWN };
    },
    /** Which of these sessions match. */
    async within(typed, sessionIds) {
      if (!wordsOf(typed).length) return [];
      const wanted = new Set(sessionIds);
      const { list, rest, all } = byLabel(typed, () => sessions().filter((s) => wanted.has(s.sessionId)));
      return all ? list.map((s) => s.sessionId) : (await findAny(list, rest)).ids;
    },
  };
}

module.exports = { createConversationSearch };
