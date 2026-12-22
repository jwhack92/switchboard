// search-view.js: what the search box says about its result, and which of very many hits the
// sidebar lists. app.js owns the box and the filter.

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
 * of all that was found.
 */
function searchStatusText({ found, shown = null, newestOnly = true, noun, folders = 0, filtered = false }) {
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
  return text;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { searchStatusText, pickSearchHits };
}
