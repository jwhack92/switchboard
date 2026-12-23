// search-rank.js: what a search means beyond its letters, and which of two hits comes first.
// For the search in main (conversation-search.js, search-small.js, search-index.js), for the names of
// files (find-in-files-match.js) and for the quick switcher. Pure.
//
// The rules: the title before the text, what the user wrote before what Claude wrote, words in one
// message before words far apart, the day or folder a session belongs to beside the text, and the newest first
// where all that is equal. Words that only join others ("that", "where", "the") are not looked for.

(function (root) {
  'use strict';

  // A letter that is a plain one with a mark: é, ñ, ü, ά. Not where the mark makes another letter (й, が, 각).
  const MARKED = /[\u00c0-\u024f\u1e00-\u1fff\u0386-\u03ce]/g;
  /** The same text without accents. Its length and places stay. */
  const unmarked = (text) => text.replace(MARKED, (c) => c.normalize('NFD')[0]);
  function plain(text) {
    const all = String(text ?? '');
    return /[^\x00-\x7f]/.test(all) ? unmarked(all.normalize('NFC').toLowerCase()) : all.toLowerCase();
  }

  const JOINING = new Set(('a an the this that these those there here it its i we you he she they me us them my our your his her their '
    + 'is are was were be been am do does did have has had can could will would should '
    + 'and or but of to in on at by for from with about into as when where which what who why how '
    + 'session sessions conversation chat').split(' '));

  /** The words that say something; all of them when none does. words: as wordsOf() in search-text.js gives them, "in quotes" is one. */
  function tellingWords(words) {
    const telling = words.map((w) => w.replace(/[?!,;.:]+$/, '') || w).filter((w) => !JOINING.has(w));
    return telling.length ? [...new Set(telling)] : words;
  }

  /** "fixed", "fixes" and "fixing" are one word in a title. Both sides go through this, so a wrong stem only finds itself. */
  function stem(word) {
    if (!/^[a-z]{4,}$/.test(word)) return word;
    const cut = word.replace(/(?:ings?|ed|es|(?<!s)s|e)$/, '');
    return cut.length >= 3 ? cut.replace(/([^aeiouls])\1$/, '$1') : word;
  }

  const LETTER = /[\p{L}\p{N}]/u;
  const PARTS = /[\p{L}\p{N}]+/gu;
  const partsOf = (text) => text.match(PARTS) || [];

  /** How well a word is in a text: 1 as a word, 0.8 at the beginning of one, 0.5 inside of one, 0 not. Both plain. */
  function fits(text, word, stems = null) {
    let best = 0;
    for (let at = text.indexOf(word); at !== -1; at = text.indexOf(word, at + 1)) {
      const begins = !at || !LETTER.test(text[at - 1]) || !LETTER.test(word[0]);
      const ends = !LETTER.test(text[at + word.length] || '') || !LETTER.test(word.at(-1));
      best = Math.max(best, begins ? (ends ? 1 : 0.8) : 0.5);
      if (best === 1) return 1;
    }
    if (best >= 0.8) return best;
    // A stem is the beginning of its word. So a text that has a word with this one for its stem has been found
    // above, and needs no look at all of its words: with each letter in the quick switcher that was most of the work.
    const root = stem(word);
    if (root === word) return best;
    return (stems ? stems.has(root) : partsOf(text).some((part) => stem(part) === root)) ? 0.9 : best;
  }

  const stemsOf = (text) => new Set(partsOf(text).map(stem));

  const WHOLE_TITLE = 100; // so many points or more: the title holds all words
  /**
   * What a title is worth: { points, met }. met: whether each word is in it. facts: for each word what
   * else of the session answers it ({ points }), or null: its folder, its day. stems: stemsOf(title), where it is kept.
   */
  function titlePoints(title, words, facts = [], stems = null) {
    const each = words.map((word) => fits(title, word, stems));
    const met = each.map((one, i) => one > 0 || !!facts[i]);
    const inTitle = each.filter(Boolean).length;
    const sum = each.reduce((a, b) => a + b, 0) / words.length;
    const beside = facts.reduce((a, fact) => a + (fact ? fact.points : 0), 0) / words.length;
    if (inTitle === words.length) return { points: WHOLE_TITLE + 10 * sum + (words.length > 1 && title.includes(words.join(' ')) ? 5 : 0), met };
    // The rest is said by its folder or its day: nearly as good.
    if (inTitle && met.every(Boolean)) return { points: 60 + 10 * sum, met };
    return { points: 25 * sum + beside, met };
  }

  // What a text is worth. All words in one message; own: the user wrote it; inARow: one after the other.
  const textPoints = ({ all, own, inARow }) => (all ? (own ? 30 : 10) + (inARow ? 8 : 0) : 3);

  // --- A typing error ---

  /** Whether two words differ by one letter that is wrong, missing, too many, or by two that changed places. */
  function isNear(a, b) {
    if (a === b || Math.abs(a.length - b.length) > 1) return false;
    let from = 0;
    while (from < a.length && a[from] === b[from]) from++;
    if (a.length !== b.length) return a.length < b.length ? a.slice(from) === b.slice(from + 1) : a.slice(from + 1) === b.slice(from);
    return a.slice(from + 1) === b.slice(from + 1)
      || (a[from] === b[from + 1] && a[from + 1] === b[from] && a.slice(from + 2) === b.slice(from + 2));
  }

  const canBeWrong = (word) => word.length >= 4 && word.length <= 30 && /^\p{L}+$/u.test(word);

  /** The word of `texts` (plain) that this one was meant to be, the one that is there most often, or null. */
  function nearestWord(word, texts) {
    if (!canBeWrong(word)) return null;
    const count = new Map();
    for (const text of texts) {
      for (const part of partsOf(text)) {
        // The first letter is hardly ever the wrong one. A word that is half typed counts by its beginning.
        if (part[0] !== word[0]) continue;
        for (const length of new Set([part.length, word.length - 1, word.length, word.length + 1])) {
          const begin = part.slice(0, length);
          if (begin.length === length && isNear(word, begin)) { count.set(part, (count.get(part) || 0) + (length === part.length ? 100 : 1)); break; }
        }
      }
    }
    let best = null;
    for (const [part, n] of count) if (!best || n > best.n) best = { part, n };
    return best && best.part;
  }

  // --- A day ---

  const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
  const MONTH = `(${MONTHS.map((m) => `${m}|${m.slice(0, 3)}`).join('|')}|sept)`;
  const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const DATES = new RegExp(`(?<![\\p{L}\\p{N}_/\\\\.-])(?:(\\d{4})-(\\d{2})(?:-(\\d{2}))?|(\\d{1,2})(?:st|nd|rd|th)?\\.? ${MONTH}(?: (\\d{4}))?|${MONTH} (\\d{1,2})(?:st|nd|rd|th)?(?:,? (\\d{4}))?|(yesterday|today)|(?:last )?(${WEEKDAYS.join('|')}))(?![\\p{L}\\p{N}_/\\\\-]|[.'\u2019][\\p{L}\\p{N}])(?:[?!,;.:]+(?=\\s|$))?`, 'giu');
  /** The day of the week that a word with one wrong letter was meant to be, or null. */
  const nearWeekday = (word) => WEEKDAYS.map((name) => name.toLowerCase()).find((name) => isNear(word, name)) ?? null;

  const withoutEnd = (text) => text.replace(/[?!,;.:]+$/, ''); // "on Tuesday?"

  /**
   * The days in a query: { query, days }. Each stands in the query as one word then; days: Map of that
   * word -> [from, to). A day without a year is the last one there was, and a day of the week the last one
   * before today, with its date as a third: whoever means today says so. What is in quotes is left alone.
   */
  function daysIn(query, nowMs) {
    const days = new Map();
    const now = new Date(nowMs);
    const add = (typed, year, month, day, isKnown = false) => {
      const text = withoutEnd(typed);
      const from = new Date(year, month, day ?? 1);
      if (!isKnown && (from.getMonth() !== month || (day && from.getDate() !== day))) return typed; // the 31st of June
      const to = day !== undefined ? new Date(year, month, day + 1) : new Date(year, month + 1, 1);
      days.set(plain(text), [from.getTime(), to.getTime()]);
      return `"${text}"`;
    };
    const changed = query.split(/("[^"]*")/).map((piece) => (piece[0] === '"' ? piece : piece.replace(DATES, (text, y, m, d, d1, m1, y1, m2, d2, y2, word, weekday) => {
      if (weekday) {
        const back = (now.getDay() - WEEKDAYS.findIndex((name) => name.toLowerCase() === weekday.toLowerCase()) + 7) % 7 || 7;
        const on = new Date(now.getFullYear(), now.getMonth(), now.getDate() - back);
        const said = add(text, on.getFullYear(), on.getMonth(), on.getDate(), true);
        const month = MONTHS[on.getMonth()];
        days.get(plain(withoutEnd(text))).push(`${WEEKDAYS[on.getDay()]}, ${on.getDate()} ${month[0].toUpperCase()}${month.slice(1)}`);
        return said;
      }
      if (word) return add(text, now.getFullYear(), now.getMonth(), now.getDate() - (word.toLowerCase() === 'today' ? 0 : 1), true);
      if (y) return add(text, +y, m - 1, d ? +d : undefined);
      const month = MONTHS.findIndex((name) => name.startsWith((m1 || m2).toLowerCase().slice(0, 3)));
      const day = +(d1 || d2);
      const year = +(y1 || y2) || (new Date(now.getFullYear(), month, day) > now ? now.getFullYear() - 1 : now.getFullYear());
      return add(text, year, month, day);
    }))).join('');
    return { query: changed, days };
  }

  // --- What a session is beside its text ---

  /** Its folder by name; for a worktree of Claude also the folder it belongs to. */
  function folderNames(projectPath) {
    const path = plain(projectPath).replace(/\\/g, '/').replace(/\/+$/, '');
    const parts = path.split('/').filter(Boolean);
    const inside = parts.lastIndexOf('worktrees');
    return { path, names: [parts.at(-1), ...(inside > 1 && parts[inside - 1].startsWith('.') ? [parts[inside - 2]] : [])].filter(Boolean) };
  }

  // Why a session answers a word that its text need not hold: { points, note }, or null.

  /** day: [from, to) of daysIn(), and how it is written, if not as it was typed. */
  function dayFact(word, [from, to, said = word], { created, modified }) {
    const begun = Date.parse(created || modified), last = Date.parse(modified);
    const isIn = (at) => at >= from && at < to;
    if (isIn(begun) || isIn(last)) return { points: 45, note: `${isIn(begun) ? 'Started' : 'Last used'} ${said}` };
    return begun < from && last >= to ? { points: 15, note: `In use ${said}` } : null;
  }

  /** place: folderNames() of its project, or null. The same for all sessions of a folder. */
  function folderFact(word, place) {
    if (word.length < 3 || !place) return null;
    if (/[\\/]/.test(word)) {
      const wanted = word.replace(/\\/g, '/').replace(/\/+$/, '');
      return wanted.length > 2 && `${place.path}/`.includes(wanted) && !/^\/[^/]*$/.test(wanted) ? { points: 3, note: `In folder ${place.path}` } : null;
    }
    const name = place.names.find((one) => fits(one, word) >= 0.8);
    return name ? { points: 3, note: `In folder ${name}` } : null;
  }

  const exported = { plain, unmarked, tellingWords, stem, stemsOf, fits, titlePoints, textPoints, WHOLE_TITLE, isNear, canBeWrong, nearestWord, nearWeekday, daysIn, folderNames, dayFact, folderFact };
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
  else root.SearchRank = exported;
})(typeof window !== 'undefined' ? window : globalThis);
