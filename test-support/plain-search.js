'use strict';
// What a search has to answer, worked out the slow and simple way: every message is looked at.
// search-index.js must answer the same.

const { foldPlain: fold, bestMatch, snippetAt } = require('../search-text');

/** request: as for search() in search-index.js. messagesOf(path): [{ uuid, text }] in the order of the conversation. */
function plainSearch({ words: typed, paths, inTitle, passages = 0 }, messagesOf) {
  const words = typed.map(fold);
  const newestFirst = paths.map((path) => messagesOf(path).map((m) => ({ ...m, folded: fold(m.text) })).reverse());
  const newestWith = (place, some) => newestFirst[place].find((m) => some.every((w) => m.folded.includes(w)));
  const places = [...paths.keys()].filter((place) => words.every((w, i) => inTitle[i].includes(place) || newestWith(place, [w])));
  const longestFirst = [...words].sort((a, b) => b.length - a.length);
  const passageOf = (place) => {
    const message = [words, ...longestFirst.map((w) => [w])].map((some) => newestWith(place, some)).find(Boolean);
    if (!message) return null;
    const { find, at } = bestMatch(message.text, words);
    return { uuid: message.uuid, find, snippet: snippetAt(message.text, at) };
  };
  return { places, passages: places.slice(0, passages).map(passageOf) };
}

module.exports = { plainSearch };
