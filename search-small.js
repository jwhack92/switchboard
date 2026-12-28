'use strict';
const { foldPlain, wordsOf, bestMatch, inARow, snippetAt } = require('./search-text');
const { tellingWords, titlePoints, textPoints, nearestWord, WHOLE_TITLE } = require('./public/search-rank');

/**
 * The search over plans and memory files: a few hundred texts, whole in switchboard.db. The full-text index
 * says which hold the words; only those are read and put in order (public/search-rank.js). When there
 * are none all texts are read, for a word may be typed without its accent or with an error.
 * main.js loads this file after its reloader line: a change here needs an app restart.
 *
 * byType(type, words, { titleOnly })  the ids that hold all words
 * texts(type, ids)                    [{ id, title, body }] of these, or of all
 * Answers { ids, shown, words, lines, instead }. lines: id → { snippet } of the text, where the title does not say it all.
 */
function searchSmall({ byType, texts }, type, query, titleOnly = false) {
  const typed = tellingWords(wordsOf(query));
  if (!typed.length) return { ids: [], shown: 0, words: [] };
  const words = [...new Set(typed.map(foldPlain))];
  const ids = byType(type, typed, { titleOnly });
  let found = ranked(ids.length ? texts(type, ids) : [], words, titleOnly);
  if (found.length) return answer(found, words);

  const all = texts(type).map((row) => ({ ...row, plainTitle: foldPlain(row.title), plainBody: titleOnly ? '' : foldPlain(row.body) }));
  found = ranked(all, words, titleOnly);
  if (found.length) return answer(found, words);
  const there = all.flatMap((row) => [row.plainTitle, row.plainBody]);
  const next = words.map((word) => (there.some((text) => text.includes(word)) ? word : nearestWord(word, there) ?? word));
  const instead = next.filter((word) => !words.includes(word));
  found = instead.length ? ranked(all, next, titleOnly) : [];
  return found.length ? { ...answer(found, next), instead } : { ids: [], shown: 0, words };
}

/** Those that hold every word, the best first. They keep their order where they are as good. */
function ranked(rows, words, titleOnly) {
  const row = words.length > 1 ? inARow(words) : null;
  return rows.flatMap(({ id, title, body, plainTitle = foldPlain(title), plainBody = titleOnly ? '' : foldPlain(body) }) => {
    const { points, met } = titlePoints(plainTitle, words);
    if (!words.every((word, i) => met[i] || plainBody.includes(word))) return [];
    if (points >= WHOLE_TITLE) return [{ id, points }];
    const all = words.every((word) => plainBody.includes(word));
    return [{ id, body, points: points + textPoints({ all, own: true, inARow: all && !!row?.test(plainBody) }) }];
  }).sort((a, b) => b.points - a.points);
}

const LINES = 200; // more are listed without the place they match at
function answer(found, words) {
  const lines = {};
  for (const { id, body } of found.slice(0, LINES)) {
    const match = body && bestMatch(body, words);
    if (match) lines[id] = { snippet: snippetAt(body, match.at) };
  }
  return { ids: found.map((one) => one.id), shown: found.length, words, lines };
}

module.exports = { searchSmall };
