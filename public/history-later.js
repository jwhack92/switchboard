// history-later.js: a message history that does not reach its end yet.
//
// A long one is read from its end (history-page.js). Whoever wants its first message, a
// bookmark or a result of the search far up gets the part around it, and nothing of what is
// in between. What follows below is read as the reader comes near it, or when all is wanted.
//
// Depends on globals: jsonlViewerBody (app.js), dressHistorySlice, renderJsonlEntry, mergeLocalCommandEntries
// getEntryText (jsonl-viewer.js), historyResults, historyTakeLoose, historyTouched, HISTORY_* (history-page.js),
// createHistoryReader, historyDayLine, historyFacts (history-read.js), historyDay, historyRole (history-text.js),
// historyJoinResults, historyGiveResult (history-grow.js), historyAgentLookup (history-agents.js), tellIn (plain-words.js).

const HISTORY_LATER_ENTRIES = 10; // written between two looks at the clock

/** What a command of the user wrote comes in lines of its own, shown as one. Where such a one begins that has no output yet, at the end of the entries. */
function historyCommandBegun(entries) {
  let at = entries.length;
  for (; at > 0; at--) {
    const text = getEntryText(entries[at - 1]) || '';
    if (!/<local-command-caveat>|<bash-input>/.test(text) || /<\/bash-stdout>|<\/bash-stderr>/.test(text)) break;
  }
  return at;
}

/**
 * page: createHistoryPage with `behind`. read(from): { entries, end, more } or { error }.
 * end: the byte after what is shown. first: the entries that are. held: the beginning of a local command behind them.
 * loose, facts, replies: what is known of the page (historyResults, historyAgentLookup, createHistoryReader). follow(ms): its reader's.
 * agents(): for the links of the calls. all(): whether everything is wanted.
 */
function createHistoryLater({ page, read, end, first, held = [], loose, facts, replies, follow, agents, all, written = () => {}, now = () => performance.now() }) {
  const body = jsonlViewerBody;
  const pause = () => new Promise((resolve) => setTimeout(resolve, 0));
  const afterFrame = () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
  const isSaid = (entry) => !!historyRole(entry) && !!Date.parse(entry.timestamp);
  let reading = null;
  let said = first.findLast(isSaid);  // the step of an answer begins with the message in front of it
  let newest = null;                  // { el, ms }: the last thing shown that has a time

  const row = document.createElement('div');
  row.className = 'jsonl-earlier jsonl-later';
  row.role = 'status';
  row.textContent = 'Loading later messages\u2026';
  page.el.append(row);

  const near = () => page.el.isConnected && body.clientHeight > 0
    && body.scrollHeight - body.scrollTop - body.clientHeight < body.clientHeight;

  /** The beginning of a local command waits for its output. */
  function whole(entries, more) {
    const some = held.concat(entries);
    held = more ? some.splice(historyCommandBegun(some)) : [];
    return mergeLocalCommandEntries(some);
  }

  /** The last thing on the page that has a time, or null. */
  function lastShown() {
    for (const slice of [...page.el.querySelectorAll('.jsonl-slice')].reverse()) {
      for (const el of [...slice.children].reverse()) {
        const ms = Date.parse(historyFacts.get(el)?.ts);
        if (ms) return { el, ms };
      }
    }
    return null;
  }

  /** The line of a new day, right below the last message of the day before, as the page above has it. some: what is not on the page yet. */
  function newDay(el, ms, some) {
    // A result that stood by itself can have gone to its call.
    if (newest && !newest.el.isConnected && !some.includes(newest.el)) newest = lastShown();
    if (!newest) { if (page.begun) some.push(historyDayLine(ms)); else follow(ms); }
    else if (historyDay(newest.ms) !== historyDay(ms)) {
      const at = some.indexOf(newest.el);
      if (at !== -1) some.splice(at + 1, 0, historyDayLine(ms));
      else { historyTouched(newest.el); newest.el.after(historyDayLine(ms)); }
    }
    newest = { el, ms };
  }

  const callsNow = () => new Map([...page.el.querySelectorAll('[data-tool-use-id]')].map((el) => [el.dataset.toolUseId, el]));

  /** The element of an entry, or null. Results of calls that are above go there. */
  function show(entry, { calls, results, agentsOf }) {
    const [rest] = historyJoinResults([entry], (id) => (results.shownWithCall({ tool_use_id: id }) ? null : calls.get(id)), agentsOf);
    if (!rest) return null;
    const reader = createHistoryReader({ replies, isLater: true });
    const el = reader.take(rest, renderJsonlEntry(rest, results, agentsOf), results);
    if (said) reader.take(said, null, results);
    return el;
  }

  /** In short turns, as the page above it. */
  async function write(entries, more) {
    const calls = callsNow(), agentsOf = historyAgentLookup(agents(), entries, facts);
    const merged = whole(entries, more), results = historyResults(merged, loose);
    newest ||= lastShown();
    for (let from = 0; from < merged.length;) {
      if (page.stopped) return;
      const until = now() + HISTORY_TURN_MS, some = [];
      let count = 0;
      while (from < merged.length && count < HISTORY_SLICE_ENTRIES && now() < until) {
        const part = merged.slice(from, from + HISTORY_LATER_ENTRIES);
        from += part.length;
        for (const entry of part) {
          let el = null;
          try { el = show(entry, { calls, results, agentsOf }); } catch (err) { console.error('[history] an entry could not be shown', err); }
          if (isSaid(entry)) said = entry;
          if (!el) continue;
          const ms = Date.parse(entry.timestamp);
          if (ms) newDay(el, ms, some);
          some.push(el);
          count++;
        }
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
    // The page above can have come to a call meanwhile.
    if (loose.size) for (const [id, call] of callsNow()) if (loose.has(id)) {
      const result = loose.get(id);
      historyTakeLoose(loose, id);
      historyGiveResult(call, result, agentsOf);
    }
  }

  async function part() {
    let got;
    try { got = await read(end); } catch (err) { got = { error: err.message }; }
    if (page.stopped) return false;
    if (got.error) {
      if (held.length) await write([], false); // what waited for its other half
      if (page.stopped) return false;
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
    // It can have little to show, and somebody can have asked for all meanwhile.
    reading = part().finally(() => { reading = null; readOn(); });
    return reading;
  }

  const later = page.later = { readOn, begin, failed: null };
  return later;
}

if (typeof module !== 'undefined' && module.exports) module.exports = { createHistoryLater };
