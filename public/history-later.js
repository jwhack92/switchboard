// history-later.js: a message history that does not reach its end yet.
//
// A long one is read from its end (history-page.js). Whoever wants its first message, a
// bookmark or a result of the search far up gets the part around it, and nothing of what is
// in between. What follows below is read as the reader comes near it, or when all is wanted.
//
// Depends on globals: jsonlViewerBody (app.js), dressHistorySlice, renderJsonlEntry, mergeLocalCommandEntries
// (jsonl-viewer.js), historyResults, HISTORY_* (history-page.js), createHistoryReader, historyFacts
// (history-read.js), historyDay (history-text.js), historyJoinResults (history-grow.js),
// historyAgentLookup (history-agents.js), tellIn (plain-words.js).

const HISTORY_LATER_ENTRIES = 10; // written between two looks at the clock

/**
 * page: createHistoryPage with `behind`. read(from): { entries, end, more } or { error }.
 * end: the byte after what is shown. agents(): for the links of the calls. all(): whether everything is wanted.
 */
function createHistoryLater({ page, read, end, last, agents, all, written = () => {}, now = () => performance.now() }) {
  const body = jsonlViewerBody;
  const pause = () => new Promise((resolve) => setTimeout(resolve, 0));
  const afterFrame = () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
  let reading = null, before = last; // the newest entry so far
  let held = [];                     // the beginning of a local command whose output is on the next page

  const row = document.createElement('div');
  row.className = 'jsonl-earlier jsonl-later';
  row.role = 'status';
  row.textContent = 'Loading later messages\u2026';
  page.el.append(row);

  const near = () => page.el.isConnected && body.clientHeight > 0
    && body.scrollHeight - body.scrollTop - body.clientHeight < body.clientHeight;

  /** What a command of the user wrote comes in lines of its own: they are shown as one. */
  function whole(entries, more) {
    const some = held.concat(entries);
    held = [];
    const begun = more ? some.findLastIndex((e) => /<local-command-caveat>|<bash-input>/.test(getEntryText(e) || '')) : -1;
    if (begun !== -1 && !some.slice(begun).some((e) => /<\/bash-stdout>|<\/bash-stderr>/.test(getEntryText(e) || '')) && some.length - begun < 3) held = some.splice(begun);
    return mergeLocalCommandEntries(some);
  }

  /** In short turns, as the page above it. */
  async function write(entries, more) {
    const calls = new Map([...page.el.querySelectorAll('[data-tool-use-id]')].map((el) => [el.dataset.toolUseId, el]));
    const merged = whole(historyJoinResults(entries, (id) => calls.get(id)), more);
    const results = historyResults(merged), agentsOf = historyAgentLookup(agents(), merged);
    for (let from = 0; from < merged.length;) {
      if (page.stopped) return;
      const until = now() + HISTORY_TURN_MS, some = [];
      let count = 0;
      while (from < merged.length && count < HISTORY_SLICE_ENTRIES && now() < until) {
        const part = merged.slice(from, from + HISTORY_LATER_ENTRIES);
        from += part.length;
        const reader = createHistoryReader();
        const made = [];
        for (const entry of part.toReversed()) {
          let el = null;
          try { el = reader.take(entry, renderJsonlEntry(entry, results, agentsOf), results); } catch (err) { console.error('[history] an entry could not be shown', err); }
          if (el) { count++; made.unshift(...(Array.isArray(el) ? el : [el])); }
        }
        if (before) reader.take(before, null, results); // the step of an answer begins with the message in front of it
        const firstMs = Date.parse(part.find((e) => Date.parse(e.timestamp))?.timestamp), beforeMs = Date.parse(before?.timestamp);
        if (made.length && firstMs && beforeMs && historyDay(firstMs) !== historyDay(beforeMs)) made.unshift(historyDayLine(firstMs));
        before = part.findLast((e) => Date.parse(e.timestamp)) || before;
        some.push(...made);
      }
      if (some.length) {
        const slice = document.createElement('div');
        slice.className = 'jsonl-slice';
        slice.style.containIntrinsicHeight = `auto ${count * HISTORY_ENTRY_PX}px`;
        if (near()) slice.style.contentVisibility = 'visible';
        slice.append(...some);
        dressHistorySlice(slice);
        row.before(slice);
        page.count += count;
      }
      if (from < merged.length) await pause();
    }
  }

  async function part() {
    let got;
    try { got = await read(end); } catch (err) { got = { error: err.message }; }
    if (page.stopped) return false;
    if (got.error) {
      later.failed = got.error;
      tellIn(row, `Later messages could not be loaded. ${got.error}`);
      page.complete();
      written();
      return false;
    }
    await write(got.entries, got.more);
    if (page.stopped) return false;
    end = got.end;
    if (!got.more) { row.remove(); page.complete(); }
    written();
    return got.more;
  }

  const wanted = () => page.behind && !page.stopped && !later.failed && (all() || near());

  /** Reads on while it is wanted. Resolves when it has stopped. */
  function readOn() {
    if (reading || !wanted()) return reading;
    reading = (async () => {
      while (wanted() && await part()) await afterFrame();
    })().finally(() => { reading = null; });
    return reading;
  }

  /** The first part below, for a place that is to stand at the top of the view. */
  function begin() {
    if (reading || !page.behind) return reading;
    reading = part().finally(() => { reading = null; });
    return reading;
  }

  const later = page.later = { readOn, begin, failed: null };
  return later;
}

if (typeof module !== 'undefined' && module.exports) module.exports = { createHistoryLater };
