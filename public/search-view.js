// search-view.js: what the search box says about its result, and which of very many hits the
// sidebar lists, and where each of them matches. app.js owns the box and the filter.

const searchRank = () => (typeof require === 'function' ? require('./search-rank') : SearchRank);
const searchCount = (n) => n.toLocaleString('en-US');

/** These things as a search ranks them. idOf(thing); ids: the best first. What is not in it comes last. */
function bestFirst(things, idOf, ids) {
  const place = new Map(ids.map((id, i) => [id, i]));
  const placeOf = (thing) => place.get(idOf(thing)) ?? ids.length;
  return [...things].sort((a, b) => placeOf(a) - placeOf(b));
}

/**
 * Which of the matching sessions in `projects` to list, because a sidebar with thousands of open
 * rows is slow at every redraw.
 *   matchIds  the ids found, the best first
 *   ids       all of them, or the first `limit`
 *   shown     how many that are, or null: nothing is left out
 */
function pickSearchHits(projects, matchIds, { limit }) {
  const there = new Set();
  for (const p of projects) {
    for (const s of p.sessions) if (matchIds.has(s.sessionId)) there.add(s.sessionId);
  }
  if (there.size <= limit) return { ids: there, shown: null };
  return { ids: new Set([...matchIds].filter((id) => there.has(id)).slice(0, limit)), shown: limit };
}

/** What a search did because nothing had the words as they were typed. instead: the words it took; some: not all are in each. */
function looseText({ instead, some }) {
  const parts = [];
  if (instead?.length) parts.push(`Nothing has the words as typed. Searched for ${instead.map((word) => `\u201c${word}\u201d`).join(' and ')}.`);
  if (some) parts.push('No session has all the words. These have the most of them.');
  return parts.join(' ');
}

/**
 * "829 sessions found, the 200 best are shown." noun: 'session', 'plan' or 'file'.
 * shown: from pickSearchHits. instead, some: see looseText(). filtered: Pinned, Running or Today is on. They choose out
 * of all that was found. coverage, done, files: from conversation-search.js, what was searched.
 */
function searchStatusText({ found, shown = null, noun, folders = 0, filtered = false, coverage, late, done, files, instead, some }) {
  let text;
  if (!found && late) text = 'Nothing found yet.';
  else if (!found) text = `No ${noun} matches.`;
  else {
    text = `${searchCount(found)} ${noun}${found === 1 ? '' : 's'} found`;
    if (filtered) text += '. Only those that fit the filter are shown.';
    else if (shown === null || shown >= found) text += '.';
    else text += `, the ${searchCount(shown)} best are shown.`;
  }
  if (found && (instead || some)) text = `${looseText({ instead, some })} ${text}`;
  if (folders) text += ` ${folders} folder${folders === 1 ? ' matches' : 's match'} by name.`;
  if (late) text += ' Still searching the conversations: the computer is busy.';
  else if (coverage === 'reading') {
    text += files ? ` Still reading: ${searchCount(done)} of ${searchCount(files)} conversations, more may be found.` : ' Still reading the conversations, more may be found.';
  } else if (coverage === 'start') {
    text += ' Only titles and the start of each conversation were searched.';
  }
  return text;
}

/** The line above a list that the filter buttons have emptied. */
function emptyFilterText({ pinned, running, today, scheduled }) {
  const not = [running === 'not' && 'running', pinned === 'not' && 'pinned', today === 'not' && 'from today', scheduled === 'not' && 'from a schedule'].filter(Boolean);
  return `No ${pinned === true ? 'pinned ' : running === true ? 'running ' : ''}sessions${scheduled === true ? ' from a schedule' : ''}${today === true ? ' today' : ''}${not.length ? ` that are not ${not.join(' and not ')}` : ''}.`;
}

// --- Where a session matches ---

let searchPassages = {};   // session id → { uuid, find, snippet }, of the search that is shown
let searchPassageWords = [];

function setSearchPassages(passages = {}, words = []) {
  searchPassages = passages;
  searchPassageWords = words;
}

/** A text in pieces: [{ text, hit }]. */
function searchMarks(text, words) {
  if (!words.length) return [{ text, hit: false }];
  const any = [...words].sort((a, b) => b.length - a.length).map((w) => searchRank().unmarked(w).replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')).join('|');
  // Without the accents of the text, which has the same places then.
  let at = 0;
  return searchRank().unmarked(text).split(new RegExp(`(${any})`, 'giu')).map((piece, i) => {
    const from = at;
    at += piece.length;
    return { text: text.slice(from, at), hit: i % 2 === 1 };
  }).filter((p) => p.text);
}

/** A text with the words marked, into `line`. */
function fillSearchLine(line, text, words) {
  for (const { text: part, hit } of searchMarks(text, words)) {
    const piece = document.createElement(hit ? 'mark' : 'span');
    piece.textContent = part;
    line.appendChild(piece);
  }
  return line;
}

/** A row of plans or agent files with the place where it matches below it. line: { snippet } or nothing. */
function withSearchLine(item, line, words) {
  if (!line) return item;
  const el = document.createElement('div');
  el.className = 'search-line';
  item.appendChild(fillSearchLine(el, line.snippet, words));
  return item;
}

/** Whether the place that was found is only the name again, which is the first message of most sessions. */
function isPassageInName(snippet, name) {
  const plain = (text) => String(text || '').replace(/^\s*\u2026|\u2026\s*$/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
  return !!plain(snippet) && plain(name).includes(plain(snippet));
}

/**
 * The line under a session the search found, or null. Without a place in the text it says what else was meant.
 * name: as its row shows it. A line that says the same once more is left out.
 */
function buildSearchPassage(sessionId, name = '') {
  const passage = Object.hasOwn(searchPassages, sessionId) ? searchPassages[sessionId] : null;
  if (!passage) return null;
  if (passage.note) {
    const why = document.createElement('div');
    why.className = 'session-passage is-note';
    why.dataset.of = sessionId;
    why.textContent = passage.note;
    return why;
  }
  if (isPassageInName(passage.snippet, name)) return null;
  const line = document.createElement('button');   // no div: Tab and Enter reach it
  line.type = 'button';
  line.className = 'session-passage';
  line.title = 'Open the message history here';
  line.dataset.of = sessionId;   // a row can have lines of earlier parts too (session-chains.js)
  return fillSearchLine(line, passage.snippet, searchPassageWords);
}

/** Set after every render: morphdom keeps the elements of the last one (rebindSidebarEvents). */
function bindSearchPassage(item, session) {
  for (const line of item.querySelectorAll('.session-passage:not(.is-note)')) {
    line.onclick = (e) => {
      e.stopPropagation();   // the row's own click opens the session
      const id = line.dataset.of;
      showJsonlViewer(id === session.sessionId ? session : sessionMap.get(id), searchPassages[id]);
    };
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { bestFirst, looseText, withSearchLine, searchStatusText, emptyFilterText, pickSearchHits, setSearchPassages, searchMarks, buildSearchPassage, bindSearchPassage };
}
