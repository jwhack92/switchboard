// search-view.js: what the search box says about its result, and which of very many hits the
// sidebar lists, and where each of them matches. app.js owns the box and the filter.

const searchCount = (n) => n.toLocaleString('en-US');

/**
 * Which of the matching sessions in `projects` to list, because a sidebar with thousands of open
 * rows is slow at every redraw.
 *   ids         all of them, or past `limit` the running and pinned ones (they are on top of their
 *               folder too), then the newest
 *   shown       how many that are, or null: nothing is left out
 *   newestOnly  the listed ones are simply the newest
 */
function pickSearchHits(projects, matchIds, { limit, isRunning }) {
  const hits = [];
  for (const p of projects) {
    for (const s of p.sessions) if (matchIds.has(s.sessionId)) hits.push(s);
  }
  if (hits.length <= limit) return { ids: new Set(hits.map((s) => s.sessionId)), shown: null, newestOnly: true };
  const ranked = hits.map((s) => ({
    id: s.sessionId,
    first: s.starred || isRunning(s.sessionId) ? 1 : 0,
    time: Date.parse(s.modified) || 0,
  }));
  ranked.sort((a, b) => b.first - a.first || b.time - a.time);
  const listed = ranked.slice(0, limit);
  const oldest = listed.reduce((time, r) => Math.min(time, r.time), Infinity);
  return { ids: new Set(listed.map((r) => r.id)), shown: limit, newestOnly: ranked.slice(limit).every((r) => r.time <= oldest) };
}

/**
 * "829 sessions found, the 200 newest are shown." noun: 'session', 'plan' or 'file'.
 * shown, newestOnly: from pickSearchHits. filtered: Pinned, Running or Today is on. They choose out
 * of all that was found. coverage, done, files: from conversation-search.js, what was searched.
 */
function searchStatusText({ found, shown = null, newestOnly = true, noun, folders = 0, filtered = false, coverage, done, files }) {
  let text;
  if (!found) text = `No ${noun} matches.`;
  else {
    text = `${searchCount(found)} ${noun}${found === 1 ? '' : 's'} found`;
    if (filtered) text += '. Only those that fit the filter are shown.';
    else if (shown === null || shown >= found) text += '.';
    else if (newestOnly) text += `, the ${searchCount(shown)} newest are shown.`;
    else text += `, ${searchCount(shown)} are shown: running and pinned ones, then the newest.`;
  }
  if (folders) text += ` ${folders} folder${folders === 1 ? ' matches' : 's match'} by name.`;
  if (coverage === 'reading') {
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
  const any = [...words].sort((a, b) => b.length - a.length).map((w) => w.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')).join('|');
  return text.split(new RegExp(`(${any})`, 'giu')).map((piece, i) => ({ text: piece, hit: i % 2 === 1 })).filter((p) => p.text);
}

/** The line under a session the search found, or null. */
function buildSearchPassage(sessionId) {
  const passage = Object.hasOwn(searchPassages, sessionId) ? searchPassages[sessionId] : null;
  if (!passage) return null;
  const line = document.createElement('button');   // no div: Tab and Enter reach it
  line.type = 'button';
  line.className = 'session-passage';
  line.title = 'Open the message history here';
  line.dataset.of = sessionId;   // a row can have lines of earlier parts too (session-chains.js)
  for (const { text, hit } of searchMarks(passage.snippet, searchPassageWords)) {
    const piece = document.createElement(hit ? 'mark' : 'span');
    piece.textContent = text;
    line.appendChild(piece);
  }
  return line;
}

/** Set after every render: morphdom keeps the elements of the last one (rebindSidebarEvents). */
function bindSearchPassage(item, session) {
  for (const line of item.querySelectorAll('.session-passage')) {
    line.onclick = (e) => {
      e.stopPropagation();   // the row's own click opens the session
      const id = line.dataset.of;
      showJsonlViewer(id === session.sessionId ? session : sessionMap.get(id), searchPassages[id]);
    };
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { searchStatusText, emptyFilterText, pickSearchHits, setSearchPassages, searchMarks, buildSearchPassage, bindSearchPassage };
}
