'use strict';
const { fold, foldPlain, wordsOf, numberedAt } = require('./search-text');
const { tellingWords, canBeWrong, titlePoints, textPoints, nearestWord, nearWeekday, daysIn, stem, stemsOf, folderNames, dayFact, folderFact } = require('./public/search-rank');
const { idQuery, isWholeId, pullRequestQuery } = require('./public/session-lookup');
const { newestFirst } = require('./newest-first');
const { labelQuery, sessionsWithLabels } = require('./public/session-labels');

/**
 * The search over sessions, for the sidebar and for the page of a project.
 * main.js loads this file after its reloader line: a change here needs an app restart.
 */

// The sidebar lays out every row it gets while a search is on. More than this are counted, not drawn.
const SHOWN = 200;
const NO_TITLE = { plain: '', stems: new Set() };

/**
 * An asker is { window, page }: the search box of a window (page ''), its quick switcher (page 'switcher'),
 * or the page of a project in it (page: which project). One asker waits for its newest search only; the older one ends.
 *
 * index                              search-store.js: query() and state()
 * titles()                           [{ id, title }] of every session, as db.js keeps them
 * sessions()                         every session: [{ sessionId, folder, projectPath, created, modified, listed }];
 *                                    listed: the sidebar can show it
 * searchStart(words, signal)         a promise of the ids of the sessions with all words in the title or the start of the text
 * labels()                           Map of session id -> its labels, of those that have some
 */
function createConversationSearch({ index, sessions, titles, searchStart, labels = () => new Map(), now = Date.now }) {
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

  /** The days of a query, and those of the words in `next` that stand for one with a typing error. */
  const withDays = (days, words, next) => new Map([...days, ...next.filter((word) => !words.includes(word)).flatMap((word) => [...daysIn(word, now()).days])]);

  const plainWords = (query) => tellingWords([...new Set(wordsOf(query).map(foldPlain))]);

  /** The titles alone. What a folder or a day says counts beside them. */
  function findTitles(list, typed) {
    const { query, days } = daysIn(typed, now());
    const words = plainWords(query);
    const byWorth = (wanted) => {
      const { points, inTitle } = standing(list, wanted, withDays(days, words, wanted));
      const all = inTitle.map((places) => new Set(places));
      return list.map((_, place) => place).filter((place) => all.every((places) => places.has(place)))
        .sort((a, b) => points[b] - points[a] || a - b).map((place) => list[place].sessionId);
    };
    const ids = byWorth(words);
    if (ids.length) return { ids, words };
    const texts = [...plainTitles().values()].map((one) => one.plain);
    const next = words.map((word) => (days.has(word) || texts.some((text) => text.includes(word)) ? word : nearWeekday(word) ?? nearestWord(word, texts) ?? word));
    const instead = next.filter((word) => !words.includes(word));
    const others = instead.length ? byWorth(next) : [];
    return others.length ? { ids: others, words: next, instead } : { ids, words };
  }

  /** What "label:x" in a search leaves of a list, and the other words. */
  function byLabel(query, list) {
    const { labels: wanted, rest } = labelQuery(query);
    if (!wanted.length) return { list: list(), rest, all: false };
    const found = sessionsWithLabels(wanted, labels());
    return { list: list().filter((s) => found.has(s.sessionId)), rest, all: !wordsOf(rest).length };
  }

  /**
   * What each session of a list is worth before its text is looked at (search-rank.js): { points, inTitle, notes }.
   * inTitle: for each word the places that need no text for it. notes: place → why, where the title does not show it.
   */
  function standing(list, words, days = new Map()) {
    const titleOf = plainTitles();
    const inTitle = words.map(() => []), points = [], notes = new Map();
    const folderFacts = new Map(); // project path → for each word
    const stems = words.map(stem);
    list.forEach((session, place) => {
      const { projectPath } = session;
      if (!folderFacts.has(projectPath)) folderFacts.set(projectPath, words.map((word) => folderFact(word, folderOf(projectPath))));
      const facts = days.size ? folderFacts.get(projectPath).map((fact, i) => ((days.has(words[i]) && dayFact(words[i], days.get(words[i]), session)) || fact)) : folderFacts.get(projectPath);
      const { plain: title, stems: inThere } = titleOf.get(session.sessionId) || NO_TITLE;
      if (!facts.some(Boolean) && !words.some((word, i) => title.includes(word) || inThere.has(stems[i]))) { points.push(0); return; } // nearly all
      const { points: worth, met } = titlePoints(title, words, facts, inThere);
      points.push(worth);
      met.forEach((is, i) => { if (is) inTitle[i].push(place); });
      const said = facts.filter((fact, i) => fact && !title.includes(words[i])).map((fact) => fact.note);
      if (said.length) notes.set(place, [...new Set(said)].join(' \u00b7 '));
    });
    return { points, inTitle, notes };
  }

  // What the words are compared with, kept: for some thousand sessions it would take longer than the search.
  let keptTitles = new Map();     // session id → { title, plain, stems }
  const keptFolders = new Map();  // project path → folderNames() of it
  let keptRows = [];
  function plainTitles() {
    const rows = titles();
    if (rows.length === keptRows.length && rows.every((row, i) => row === keptRows[i])) return keptTitles;
    keptRows = rows;
    const next = new Map();
    for (const { id, title } of rows) {
      const was = keptTitles.get(id);
      const plain = was?.title === title ? null : foldPlain(title);
      next.set(id, plain === null ? was : { title, plain, stems: stemsOf(plain) });
    }
    return (keptTitles = next);
  }
  function folderOf(projectPath) {
    if (!projectPath) return null;
    if (!keptFolders.has(projectPath)) keptFolders.set(projectPath, folderNames(projectPath));
    return keptFolders.get(projectPath);
  }

  /** What words with a typing error were meant to be, or null: nothing is near. */
  async function corrected(signal, list, words, days) {
    const texts = [...[...plainTitles().values()].map((one) => one.plain), ...new Set(list.map((s) => folderOf(s.projectPath)?.names.join(' ') || ''))];
    const isThere = words.map((word) => days.has(word) || texts.some((text) => text.includes(word)));
    if (isThere.every(Boolean)) return null;
    if (!words.some((word, i) => !isThere[i] && canBeWrong(word))) return null;
    const answer = await index.query({ near: words }, signal);
    const next = words.map((word, i) => (isThere[i] || answer?.instead?.[i] === word ? word : nearWeekday(word) ?? answer?.instead?.[i] ?? nearestWord(word, texts) ?? word));
    return next.some((word, i) => word !== words[i]) ? next : null;
  }

  /**
   * Whole conversations. What the start of each one gives is added while something is not read yet.
   * scores: session id → its worth; the ids come in that order. more: `some` for search() in search-index.js.
   */
  async function find(signal, list, words, { passages = 0, numbered = false, days, ...more } = {}) {
    let before = null;
    const ranked = numbered ? null : standing(list, words, days);
    const titleOf = numbered && new Map(titles().map(({ id, title }) => [id, fold(title)]));
    const inTitle = ranked?.inTitle || words.map((w) => list.flatMap((s, place) => (numberedAt(titleOf.get(s.sessionId) || '', w) !== -1 ? [place] : [])));
    const ask = () => index.query({ words, paths: list.map((s) => s.folder + '/' + s.sessionId), inTitle, passages, ...(numbered ? { numbered } : { points: ranked.points }), ...more }, signal);
    // A search sees the index as it was when it began: what was read meanwhile is not in its answer.
    before = index.state();
    let answer = await ask();
    if (answer && !before.ready && index.state().ready) {
      before = index.state();
      answer = await ask();
    }
    if (signal.aborted) return null;
    const { ready, behind, failed, late, done, files } = index.state();
    const whole = !!answer && ready;
    const start = new Set((whole && !behind && !before.behind) || more.some ? [] : await searchStart(words, signal));
    if (signal.aborted) return null;
    const worth = new Map(answer ? answer.places.map((place, i) => [place, answer.points?.[i] ?? 0]) : []);
    const passageAt = new Map(answer ? answer.passages.map((p, i) => [answer.places[i], p]) : []);

    const found = [], passagesOf = {};
    const titled = answer ? [] : inTitle.map((places) => new Set(places)); // without a worker the title is all there is
    list.forEach(({ sessionId }, place) => {
      const isTitled = !answer && !numbered && titled.every((places) => places.has(place));
      if (!worth.has(place) && !start.has(sessionId) && !isTitled) return;
      found.push({ sessionId, place, worth: worth.get(place) ?? (ranked ? ranked.points[place] + textPoints({}) : 0) });
      const note = ranked?.notes.get(place);
      const passage = passageAt.get(place) || (note && { note });
      if (passage) passagesOf[sessionId] = passage;
    });
    if (ranked) found.sort((a, b) => b.worth - a.worth || a.place - b.place);
    const ids = found.map((one) => one.sessionId);
    if (whole) return { ids, passages: passagesOf, coverage: 'whole' };
    return { ids, passages: passagesOf, coverage: (answer || late) && !failed ? 'reading' : 'start', ...(late ? { late: true } : {}), done, files };
  }

  /**
   * All words; when no session has them, the words without their typing error; then most of the words.
   * instead: what was looked for in the place of the typed words. some: no session has all of them.
   */
  async function findBest(signal, list, words, options, isLoose) {
    const answer = await find(signal, list, words, options);
    // While conversations are still being read, one of those can have the words: it asks again when all are there.
    if (!answer || answer.ids.length || !isLoose || answer.coverage === 'reading') return answer && { ...answer, words };
    const next = await corrected(signal, list, words, options.days);
    if (signal.aborted) return null;
    if (next) {
      options = { ...options, days: withDays(options.days, words, next) };
      const other = await find(signal, list, next, options);
      if (!other) return null;
      if (other.ids.length) return { ...other, words: next, instead: next.filter((word) => !words.includes(word)) };
    }
    if (words.length < 2) return { ...answer, words };
    const most = await find(signal, list, next || words, { ...options, some: true });
    return most && (most.ids.length ? { ...most, words: next || words, some: true } : { ...answer, words });
  }

  const titledNumber = (words) => titles().filter(({ title }) => words.some((w) => numberedAt(fold(title), w) !== -1)).map(({ id }) => id);

  /** What find() answers, for the sessions that name a pull request in any of these ways. */
  async function findNumbered(signal, list, words, passages) {
    const answers = [];
    for (const word of words) {
      const answer = await find(signal, list, [word], { passages, numbered: true });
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
  async function findAny(signal, list, typed, passages, isLoose = false) {
    const { query, days } = daysIn(typed, now());
    const words = plainWords(query);
    const id = idQuery(typed);
    const byId = id ? list.filter((s) => s.sessionId.startsWith(id)).map((s) => s.sessionId) : [];
    if (byId.length && isWholeId(id)) return { ids: byId, passages: {}, coverage: 'whole', words: [] };
    const pr = pullRequestQuery(typed);
    if (pr) {
      const answer = await findNumbered(signal, list, pr.any, passages);
      if (!answer) return null;
      if (answer.ids.length || !pr.orElse) return { ...answer, words: pr.any };
      const other = await findNumbered(signal, list, pr.orElse, passages);
      return other && { ...other, words: pr.orElse };
    }
    const answer = await findBest(signal, list, words, { passages, days }, isLoose && !byId.length);
    if (!answer || !byId.length) return answer;
    return { ...answer, ids: [...new Set([...byId, ...answer.ids])] };
  }

  return {
    leave,
    /**
     * The answer for the search box: { ids, shown, words, ... }, the best first (search-rank.js), and
     * of those that are as good the newest. asker: see above, with `only`: these sessions alone. cancelled: nobody waits for it any more.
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
        const byId = id ? list.map((s) => s.sessionId).filter((one) => one.startsWith(id)) : [];
        if (pr) {
          const found = new Set(titledNumber(pr.any));
          return { ids: list.map((s) => s.sessionId).filter((one) => found.has(one)), shown: SHOWN, words };
        }
        const found = findTitles(list, query);
        return { ...found, ids: [...new Set([...byId, ...found.ids])], shown: SHOWN };
      }
      const found = await findFor(asker, list, query, SHOWN, true);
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
