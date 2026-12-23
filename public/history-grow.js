// history-grow.js: the conversation of an agent that still runs, growing at its
// end while the Agents page shows it (agents-page.js).
//
// What is on screen stays as it is: new entries go below in a slice of their own
// (history-page.js), and a result goes to its call, which is there already. The
// view follows when it stood at the end, and stays where it is otherwise.
//
// Depends on globals: jsonlViewerBody (app.js), historyPage, dressHistorySlice,
// mergeLocalCommandEntries, renderJsonlEntry, renderToolResult
// (jsonl-viewer.js), historyResults (history-page.js), createHistoryReader
// (history-read.js), historyAgentLookup (history-agents.js).

const HISTORY_AT_END_PX = 40;

/** Gives results to calls that are on the page. Answers the entries without them; one that held nothing else is gone. */
function historyJoinResults(entries, callOf) {
  const here = new Set(entries.flatMap((entry) => (Array.isArray(entry.message?.content) ? entry.message.content : []))
    .filter((block) => block?.type === 'tool_use').map((block) => block.id));
  return entries.flatMap((entry) => {
    const blocks = entry.message?.content;
    if (!Array.isArray(blocks)) return [entry];
    const rest = blocks.filter((block) => {
      const call = block?.type === 'tool_result' && !here.has(block.tool_use_id) ? callOf(block.tool_use_id) : null;
      if (!call) return true;
      let box = call.querySelector('.jsonl-tool-content');
      if (!box) {
        box = document.createElement('div');
        box.className = 'jsonl-tool-content';
        call.append(box);
      }
      historyTouched(call);
      renderToolResult(block.content || block.output || '', box, call.querySelector('.jsonl-tool-name')?.textContent);
      return false;
    });
    if (rest.length === blocks.length) return [entry];
    return rest.length ? [{ ...entry, message: { ...entry.message, content: rest } }] : [];
  });
}

const historyGrow = (() => {
  function append(page, entries, agents) {
    const body = jsonlViewerBody;
    const atEnd = body.scrollHeight - body.scrollTop - body.clientHeight <= HISTORY_AT_END_PX;
    const facts = historyAgentLookup(agents, entries);
    const calls = new Map([...page.el.querySelectorAll('[data-tool-use-id]')].map((el) => [el.dataset.toolUseId, el]));
    const merged = mergeLocalCommandEntries(historyJoinResults(entries, (id) => calls.get(id)));
    const results = historyResults(merged), reader = createHistoryReader();
    const some = [];
    for (let i = merged.length - 1; i >= 0; i--) {
      let el = null;
      try { el = reader.take(merged[i], renderJsonlEntry(merged[i], results, facts), results); } catch (err) { console.error('[history] an entry could not be shown', err); }
      if (el) some.unshift(...(Array.isArray(el) ? el : [el]));
    }
    if (some.length) {
      if (!page.count) page.el.querySelector('.plans-empty')?.remove();
      const slice = document.createElement('div');
      slice.className = 'jsonl-slice';
      slice.style.contentVisibility = 'visible';
      slice.append(...some);
      dressHistorySlice(slice);
      page.el.append(slice);
      page.count += some.length;
    }
    if (atEnd) body.scrollTop = body.scrollHeight;
  }

  /**
   * Reads what is new for the page on screen. read(from): { entries, end, more }, { again } or { error }.
   * agents(): for the links of the calls. startAgain(): the conversation is another one now.
   */
  async function more({ read, agents, startAgain }) {
    const page = historyPage;
    if (!page || page.end === undefined) return;
    if (page.growing) { page.wanted = true; return; }
    page.growing = true;
    try {
      do {
        page.wanted = false;
        const got = await read(page.end).catch((err) => ({ error: err.message }));
        if (historyPage !== page || got.error) return;
        if (got.again) { startAgain(); return; }
        page.end = got.end;
        if (got.entries.length) append(page, got.entries, agents());
        if (got.more) page.wanted = true;
      } while (page.wanted);
    } finally {
      page.growing = false;
    }
  }

  return { more };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = { historyJoinResults, historyGrow };
