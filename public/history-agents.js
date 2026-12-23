// history-agents.js: the conversation of an agent, opened from the message
// history (jsonl-viewer.js) and left again with Back.
//
// Main says which agents there are (session-agents.js). A transcript is only
// asked which of them a tool call started, and an answer that is not in main's
// list leads nowhere. An agent can have started agents too: they are in the
// same list, and Back goes one step at a time.
//
// Depends on globals: jsonlViewer, jsonlViewerBody, jsonlViewerTitle,
// jsonlViewerSessionId (app.js), historyFind (history-find.js), historySeek (history-seek.js),
// HistoryLeft (history-place.js), HistoryMarks (history-marks.js), writeHistory,
// historyPage, jsonlRefs (jsonl-viewer.js), historyPlace, historyGoTo, historyLayOut
// (history-page.js).

/**
 * (tool_use block) -> the agents it started, out of `list`.
 * facts is kept from page to page, last page first: tool call -> { agentId, runId } of its result.
 */
function historyAgentLookup(list, entries, facts = new Map()) {
  const here = new Map();
  for (const entry of entries) {
    const said = entry && entry.toolUseResult;
    const blocks = entry && entry.message && entry.message.content;
    if (!said || typeof said !== 'object' || !Array.isArray(blocks)) continue;
    if (typeof said.agentId !== 'string' && typeof said.runId !== 'string') continue;
    for (const block of blocks) {
      if (block && block.type === 'tool_result' && block.tool_use_id) here.set(block.tool_use_id, said);
    }
  }
  for (const [id, { agentId, runId }] of here) if (!facts.has(id)) facts.set(id, { agentId, runId });
  const byCall = Map.groupBy(list, (agent) => agent.toolUseId);
  return (block) => {
    if (!block.id) return [];
    const started = byCall.get(block.id) || [];
    const said = facts.get(block.id);
    if (started.length || !said) return started;
    return list.filter((agent) => (agent.run ? agent.run === said.runId : agent.agentId === said.agentId));
  };
}

function historyAgentName(agent) {
  // Every agent of a workflow has the same type; its phase says more.
  const parts = [agent.run && agent.phase ? agent.phase : agent.type, agent.description].filter(Boolean);
  return parts.join(' \u00b7 ') || `Agent ${agent.agentId}`;
}

const historyAgents = (() => {
  if (typeof document === 'undefined') return null;
  const back = document.createElement('button');
  back.id = 'history-back-btn';
  back.type = 'button';
  back.hidden = true;
  back.addEventListener('click', goBack);
  document.getElementById('jsonl-viewer-title').before(back); // app.js, which names it, loads later

  let sessionId = null, list = [];
  let agentKey = null; // of the agent whose conversation is shown
  let left = [];   // the pages above this one: { page, boxes, place, title, id }
  let opening = 0; // a conversation that arrives after the reader went elsewhere is dropped

  /** A session's own history is about to be written. */
  function start(id, agents) {
    giveUp();
    sessionId = id;
    agentKey = null;
    list = Array.isArray(agents) ? agents : [];
  }

  /** No page is written on, and none is kept for Back. */
  function giveUp() {
    opening++;
    for (const page of [historyPage, ...left.map((to) => to.page)]) if (page) page.stop();
    historyPage = null; // it holds the whole transcript
    left = [];
    scrolled.clear();
    showBack();
  }

  // Nothing leads back to a history once it is hidden, by whichever view.
  new MutationObserver(() => {
    if (jsonlViewer.style.display !== 'none') return;
    giveUp();
    historyFind.reset();
    // What still looked for a place in it holds on to the page.
    historySeek.reset();
    HistoryLeft.reset();
    HistoryMarks.forget();
    // Nor is it shown again: it is read anew. Here and in what listens to the scrollbar 200 MB would stay in memory.
    jsonlViewerBody.replaceChildren();
    jsonlViewerBody.onscroll = null;
    jsonlRefs?.clear();
  }).observe(document.getElementById('jsonl-viewer'), { attributes: true, attributeFilter: ['style'] });

  // The boxes with a scrollbar of their own that were scrolled. Kept here:
  // asking every box where it stands lays the whole history out, for seconds.
  const scrolled = new Set();
  document.getElementById('jsonl-viewer-body').addEventListener('scroll', (e) => {
    if (e.target !== e.currentTarget) scrolled.add(e.target);
  }, { capture: true, passive: true });

  function showBack() {
    const to = left[left.length - 1];
    back.hidden = !to;
    if (!to) return;
    back.textContent = '\u2190 Back';
    back.title = `Back to ${to.title}`;
  }

  /** The links for a tool call, or null. */
  function links(agents) {
    if (!agents.length) return null;
    const box = document.createElement('div');
    box.className = 'jsonl-agent-links';
    for (const agent of agents) {
      const link = document.createElement('button');
      link.type = 'button';
      link.className = 'jsonl-agent-link';
      link.textContent = agents.length === 1 && !agent.run ? 'Open conversation' : historyAgentName(agent);
      link.title = `Open the conversation of ${historyAgentName(agent)}`;
      link.addEventListener('click', () => open(agent));
      box.appendChild(link);
    }
    return box;
  }

  /** first: nothing leads back from it, as on the Agents page (agents-page.js). */
  async function open(agent, { first = false } = {}) {
    const mine = ++opening;
    const { sessionId: id, list: others } = agent.of || { sessionId, list }; // of: of an earlier part (jsonl-viewer.js)
    const read = (before) => window.api.readSessionAgent(id, agent.key, before);
    let result, end;
    try {
      end = await window.AgentsPage?.endOf(agent.key); // on that page it grows from here on (history-grow.js)
      result = await read(end);
    } catch (err) { result = { error: err.message }; }
    if (mine !== opening || !jsonlViewer.getClientRects().length) return;
    historyFind.reset();
    if (first) {
      giveUp();
      agentKey = agent.key;
      show(agent, result, read, end, others);
      return;
    }
    // The page is kept as it is, for Back: writing a long one again takes seconds.
    const page = historyPage, place = historyPlace();
    // They lose their place when they are taken out. Back adds them again.
    const boxes = [...scrolled].filter((el) => el.isConnected).map((el) => [el, el.scrollTop, el.scrollLeft]);
    scrolled.clear();
    left.push({ page, boxes, place, agentKey, title: jsonlViewerTitle.textContent, id: jsonlViewerSessionId.textContent });
    agentKey = agent.key;
    showBack();
    show(agent, result, read, end, others);
  }

  function show(agent, result, read, end, others) {
    jsonlViewerTitle.textContent = historyAgentName(agent);
    jsonlViewerSessionId.textContent = `agent ${agent.agentId}`;
    writeHistory(result, others, read);
    if (historyPage) historyPage.end = end;
    window.AgentsPage?.shown(agent.key);
  }

  function goBack() {
    const to = left.pop();
    if (!to) return;
    opening++;
    historyFind.reset();
    if (historyPage) historyPage.stop();
    historyPage = to.page;
    agentKey = to.agentKey;
    jsonlViewerBody.replaceChildren(to.page.el);
    jsonlViewerTitle.textContent = to.title;
    jsonlViewerSessionId.textContent = to.id;
    for (const [el, y, x] of to.boxes) { historyLayOut(el); el.scrollTop = y; el.scrollLeft = x; }
    historyGoTo(to.place);
    showBack();
    to.page.readOn(); // it may have come near its top just before
    window.AgentsPage?.shown(agentKey);
  }

  /** By the key of main's list. */
  async function openKey(key) {
    const agent = list.find((one) => one.key === key);
    if (agent) await open(agent);
  }

  /** New ones came: a call that is written from now on can lead to them. */
  function setList(agents) { list = agents; }

  return { start, links, open, openKey, setList, shown: () => ({ sessionId, agentKey }) };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { historyAgentLookup, historyAgentName };
}
