'use strict';
// find-in-files-match.js: what "find in the files of a folder" compares.
// The pattern for a line, the order of file names, and git grep's output.
// No disk and no process here: workers/find-in-files.js has those.

const { plain, tellingWords, canBeWrong, nearestWord } = require('./public/search-rank');

/** Of a line only this much is shown, from a little before the first match on. */
const LINE_CHARS = 300;
const BEFORE_MATCH = 60;
const MARKS_PER_LINE = 20;
/** A line longer than this is known by its number only. */
const LINE_BYTES = 1024 * 1024;

const SPECIAL = /[\\^$.*+?()[\]{}|/]/g;

/** Upper and lower case count once a capital was typed. In an expression, not that of \S or \B. */
function caseCounts(words, regex) {
  const typed = regex ? words.replace(/\\u\{?[0-9a-f]+\}?|\\x[0-9a-f]{2}|\\[pP]\{[^}]*\}|\\./gi, '') : words;
  return typed !== typed.toLowerCase();
}

// A letter or digit of any script, as a class that works with and without the flag u.
const WORD = '[\\w\\u00AA\\u00B5\\u00BA\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u1FFF\\u2C00-\\u2DFF\\u3040-\\uD7FF\\uF900-\\uFDFF]';

/**
 * The pattern for a line, with the flag g. Throws for an expression that is none.
 * matchCase: upper and lower case count, whatever was typed. whole: only whole words.
 * letters: an expression takes a letter of two places (an emoji) as one, where it can be read so.
 */
function linePattern(words, regex, { matchCase = false, whole = false, letters = false } = {}) {
  const flags = matchCase || caseCounts(words, regex) ? 'g' : 'gi';
  const around = (source) => (whole ? `(?<!${WORD})(?:${source})(?!${WORD})` : source);
  if (regex) {
    if (letters) try { return (new RegExp(words, flags + 'u'), new RegExp(around(words), flags + 'u')); } catch {} // "\-" is only one without the u
    // By itself first: "a)(b" is none, also where brackets around it would make it one.
    try { return whole ? (new RegExp(words, flags), new RegExp(around(words), flags)) : new RegExp(words, flags); } catch (err) {
      // Without the expression in it, which is in the field.
      throw new SyntaxError(err.message.replace(/: \/[\s\S]*\/\w*: /, ': '));
    }
  }
  // u: 'İ' and other letters whose lower case is longer than they are.
  return new RegExp(around(words.replace(SPECIAL, '\\$&')), flags + 'u');
}

/**
 * The expression for git: "$" also before the CR of a line that ends in CRLF,
 * which git takes for a part of the line.
 */
function gitExpression(source) {
  let inClass = false;
  return source.replace(/\\[\s\S]|[[\]$]/g, (part) => {
    if (part === '[') inClass = true;
    else if (part === ']') inClass = false;
    else if (part === '$' && !inClass) return '(?=\\r?$)';
    return part;
  });
}

/**
 * A line with a match as it is shown: { column, length, text, marks }. column
 * counts from 1 in the whole line; marks are [from, to] in `text`. Without a
 * match, which git can see differently, there is no column.
 */
function shownLine(line, pattern) {
  const found = [];
  pattern.lastIndex = 0;
  for (let match; found.length < MARKS_PER_LINE && (match = pattern.exec(line));) {
    if (match[0]) found.push([match.index, match.index + match[0].length]);
    else pattern.lastIndex += 1;
  }
  const indent = line.length - line.trimStart().length;
  const first = found[0];
  let from = first ? Math.min(indent, first[0]) : indent;
  // Moved only when the match would not be seen.
  if (first && first[1] - from > LINE_CHARS / 2) from = Math.max(from, first[0] - BEFORE_MATCH);
  const to = Math.min(line.length, from + LINE_CHARS);
  const start = from > indent ? '…' : '';
  const shift = start.length - from;
  return {
    ...(first ? { column: first[0] + 1, length: first[1] - first[0] } : {}),
    text: start + line.slice(from, to) + (to < line.length ? '…' : ''),
    marks: found.filter(([a]) => a < to).map(([a, b]) => [a + shift, Math.min(b, to) + shift]),
  };
}

/**
 * Reads the output of `git grep -z -n` as it comes. onLine(path, number, bytes)
 * gets a line without its end; bytes is null for one that is too long.
 * onLine answers false when it wants no more.
 */
function grepReader(onLine) {
  let rest = Buffer.alloc(0);
  let tooLong = null; // { path, number } of a line whose end is still to come
  let over = false;
  return (chunk) => {
    if (over) return false;
    let data = rest.length ? Buffer.concat([rest, chunk]) : chunk;
    if (tooLong) {
      const end = data.indexOf(10);
      if (end < 0) { rest = Buffer.alloc(0); return true; }
      const { path, number } = tooLong;
      tooLong = null;
      data = data.subarray(end + 1);
      if (onLine(path, number, null) === false) { over = true; return false; }
    }
    let at = 0;
    for (;;) {
      const nameEnd = data.indexOf(0, at);
      if (nameEnd < 0) break;
      // Git before 2.19 wrote ":" after the number, also with -z.
      let numberEnd = nameEnd + 1;
      while (data[numberEnd] >= 48 && data[numberEnd] <= 57) numberEnd += 1;
      if (numberEnd >= data.length) break;
      const end = data.indexOf(10, numberEnd + 1);
      if (end < 0 && data.length - numberEnd <= LINE_BYTES) break;
      const path = data.toString('utf8', at, nameEnd);
      const number = Number(data.toString('latin1', nameEnd + 1, numberEnd));
      if (end < 0) {
        tooLong = { path, number };
        at = data.length;
        break;
      }
      const bytes = end - numberEnd > LINE_BYTES ? null : data.subarray(numberEnd + 1, end);
      at = end + 1;
      if (onLine(path, number, bytes) === false) { over = true; return false; }
    }
    rest = Buffer.from(data.subarray(at));
    return true;
  };
}

// ── File names ──────────────────────────────────────────────────────────────

const BOUNDARY = /[/\\._\- ]/;

/** Where the letters of `word` are in `text`, close together, or null. Both in lower case. */
function lettersIn(text, word, from = 0) {
  let at = from - 1;
  for (const letter of word) {
    at = text.indexOf(letter, at + 1);
    if (at < 0) return null;
  }
  // Back from the last letter: "ab" in "a-ab" is the end of it.
  const places = [];
  for (let i = word.length - 1; i >= 0; i -= 1) {
    at = text.lastIndexOf(word[i], at);
    places.unshift(at);
    at -= 1;
  }
  return places;
}

/** Letters that follow each other, or begin a part of the name, are worth more than scattered ones. */
function closeness(text, places) {
  let points = 0;
  places.forEach((place, i) => {
    if (i && places[i - 1] === place - 1) points += 4;
    else if (!place || BOUNDARY.test(text[place - 1])) points += 3;
    else points -= Math.min(3, i ? place - places[i - 1] - 1 : 0);
  });
  return points / places.length;
}

const span = (at, length) => Array.from({ length }, (_, i) => at + i);

/** { points, places } of one word in a path, or null. `name` is where the file's name begins. */
function wordIn(path, name, word) {
  let at = path.indexOf(word, name);
  if (at >= 0) {
    const whole = at === name && (path.length === at + word.length || path[at + word.length] === '.');
    const begins = at === name || BOUNDARY.test(path[at - 1]);
    return { points: 100 + (whole ? 30 : at === name ? 20 : begins ? 10 : 0), places: span(at, word.length) };
  }
  at = path.lastIndexOf(word);
  if (at >= 0) return { points: 70 + (!at || BOUNDARY.test(path[at - 1]) ? 10 : 0), places: span(at, word.length) };
  let places = lettersIn(path, word, name);
  if (places) return { points: 45 + 5 * closeness(path, places), places };
  places = lettersIn(path, word);
  return places && { points: 15 + 5 * closeness(path, places), places };
}

/** The end of the word before its beginning: "panelfile" for file-panel.js. */
function turnedIn(path, name, word) {
  let best = null;
  for (let cut = 1; cut < word.length; cut += 1) {
    const found = wordIn(path, name, word.slice(cut) + word.slice(0, cut));
    if (found && (!best || found.points > best.points)) best = found;
  }
  return best && { ...best, points: best.points - 200 };
}

/** The places as [from, to], in order. */
function marksOf(places) {
  const marks = [];
  for (const place of [...new Set(places)].sort((a, b) => a - b)) {
    if (marks.length && marks.at(-1)[1] === place) marks.at(-1)[1] += 1;
    else marks.push([place, place + 1]);
  }
  return marks;
}

/**
 * The paths that have the typed letters, the best first: [{ path, marks }].
 * Words may come in any order, without their accents, and with the number of a line behind the name. Only
 * when no path has them so, the two halves of a word may change places; and when that finds
 * nothing either, words that only join others are left out and one letter may be wrong.
 * bonus(path): points on top; limit: no more than these; turned: false leaves out these second looks, the slowest ones.
 */
function rankNames(paths, typed, { bonus = () => 0, limit = Infinity, turned = true } = {}) {
  const small = plain(typed).replace(/\\/g, '/');
  let words = small.split(/\s+/).filter(Boolean).map((word) => word.slice(0, 100));
  if (!words.length) return [];
  const plainPaths = paths.map(plain);
  const pass = (find) => {
    const found = [];
    paths.forEach((path, i) => {
      const text = plainPaths[i];
      const name = text.lastIndexOf('/') + 1;
      let points = 0;
      const places = [];
      for (const word of words) {
        const at = find(text, name, word);
        if (!at) { points = null; break; }
        points += at.points;
        places.push(...at.places);
      }
      // A lower case of another length has its letters elsewhere.
      if (points !== null) found.push({ path, points: points - path.length / 20 + bonus(path), places: text.length === path.length ? places : [] });
    });
    return found;
  };
  let found = pass(wordIn);
  if (turned && !found.length && words.some((word) => word.length > 2 && word.length <= 40)) {
    found = pass((path, name, word) => wordIn(path, name, word) || (word.length > 2 && word.length <= 40 ? turnedIn(path, name, word) : null));
  }
  if (turned && !found.length) {
    const others = tellingWords(words.map((word) => word.replace(LINE_NUMBER, '')));
    if (others.join(' ') !== words.join(' ')) { words = others; found = pass(wordIn); }
    if (!found.length && words.some(canBeWrong)) {
      words = words.map((word) => (plainPaths.some((path) => path.includes(word)) ? word : nearestWord(word, plainPaths) || word.replace(/(?<=.{3})s$/, '')));
      found = pass(wordIn);
    }
  }
  return found.sort((a, b) => b.points - a.points || a.path.length - b.path.length || (a.path < b.path ? -1 : 1))
    .slice(0, limit).map(({ path, places }) => ({ path, marks: marksOf(places) }));
}
const LINE_NUMBER = /(?<=[^:]):\d+(?::\d+)?:?$/;

/** The paths an expression matches; those where it is in the file's name first. */
function matchNames(paths, pattern) {
  const found = [];
  for (const path of paths) {
    pattern.lastIndex = 0;
    let match = pattern.exec(path);
    const name = path.lastIndexOf('/') + 1;
    // One further back can be in the name.
    for (let next = match; next && next[0] && next.index < name;) { next = pattern.exec(path); if (next?.[0]) match = next; }
    if (match) found.push({ path, inName: match.index >= name, marks: match[0] ? [[match.index, match.index + match[0].length]] : [] });
  }
  return found.sort((a, b) => b.inName - a.inName || a.path.length - b.path.length || (a.path < b.path ? -1 : 1))
    .map(({ path, marks }) => ({ path, marks }));
}

module.exports = { caseCounts, linePattern, gitExpression, shownLine, grepReader, rankNames, matchNames, LINE_CHARS, LINE_BYTES };
