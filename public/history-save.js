// history-save.js: "Export" in the message history: the conversation, or the
// messages that are selected, as one Markdown file. Main reads the transcript,
// asks where the file goes and writes it (history-export.js).
//
// Depends on globals: jsonlViewerTitle (app.js), createHistoryPanel
// (history-jump.js), history-read.js, historyAgents (history-agents.js), historyPage (jsonl-viewer.js),
// alertDialog (dialogs.js).

if (typeof document !== 'undefined') {
  const historySaveButton = document.getElementById('history-save-btn');
  historySaveButton.title = 'Save the conversation as a Markdown file';

  const historySavePanel = createHistoryPanel(historySaveButton, 'Export the conversation', (box) => {
    const range = historySelection();
    const selected = range ? historyMessagesIn(range) : [], messages = selected.length;
    const only = selected.flatMap((el) => historyFacts.get(el).ids).filter(Boolean);

    const choice = (type, text, checked, name) => {
      const label = document.createElement('label');
      const input = document.createElement('input');
      Object.assign(input, { type, checked, name });
      label.append(input, ` ${text}`);
      return { label, input };
    };
    const { sessionId, agentKey } = historyAgents.shown();
    const parts = (!agentKey && historyPage?.parts) || []; // earlier sessions shown above this one
    const all = choice('radio', parts.length ? `The whole conversation, with ${parts.length === 1 ? 'the earlier part' : `the ${parts.length} earlier parts`} shown` : 'The whole conversation', !only.length, 'history-save');
    const some = choice('radio', only.length ? `The selected part (${messages} ${messages === 1 ? 'message' : 'messages'})` : 'The selected part (nothing is selected)', !!only.length, 'history-save');
    some.input.disabled = !only.length;
    const tools = choice('checkbox', 'With tool calls, their results and thinking', localStorage.getItem('historySaveTools') !== 'false', 'history-tools');
    const save = document.createElement('button');
    save.type = 'button';
    save.className = 'history-save-go';
    save.textContent = 'Save as\u2026';
    box.append(all.label, some.label, tools.label, save);

    save.addEventListener('click', async () => {
      localStorage.setItem('historySaveTools', String(tools.input.checked));
      const wanted = { agentKey, parts, title: jsonlViewerTitle.textContent, tools: tools.input.checked, only: some.input.checked ? only : null };
      historySavePanel.close();
      let answer;
      try { answer = await window.api.exportHistory(sessionId, wanted); } catch (err) { answer = { error: err.message }; }
      if (answer.error) await alertDialog(`The conversation was not saved. ${answer.error}`, { title: 'Export' });
      else if (!answer.canceled) historySay(`Saved as ${answer.name}`);
    });
    return only.length ? some.input : all.input;
  });
}
