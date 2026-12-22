// replace-in-editors.js: "replace in the files of a folder" and text that is typed
// and not saved. Such a file is changed where the text is, never on the disk behind
// it. Main asks every window (replace-in-files.js in the root): what it has, and then
// to put the edits in. The search for them runs in main's thread, not here.
//
// Uses, when it runs: ViewerPanel, unsavedIn (viewer-panel.js), filePanelState (file-panel.js).
(function (root) {
  /** Every unsaved text of this window: [{ filePath, text, put(edits) }]. Of a deleted file whose name another one has now (panel._aside): none. */
  function places() {
    const found = [];
    const applied = (text, edits) => {
      let at = 0;
      const parts = [];
      for (const { from, to, insert } of edits) { parts.push(text.slice(at, from), insert); at = to; }
      return parts.join('') + text.slice(at);
    };
    const ofDraft = (filePath, draft) => {
      if (draft.text !== draft.doc.base) found.push({ filePath, text: draft.text, put: (edits) => { draft.text = applied(draft.text, edits); } });
    };
    // A tab or a file behind a link: its editor is not on the page, but its undo history goes on.
    const ofSnapshot = (snapshot) => {
      const text = snapshot && unsavedIn(snapshot);
      if (typeof text === 'string') found.push({ filePath: snapshot.filePath, text, put: (edits) => { snapshot.state = snapshot.state.update({ changes: edits }).state; } });
    };
    for (const panel of ViewerPanel.all) {
      if (panel.isDirty()) {
        const view = panel.editorView;
        found.push({ filePath: panel.filePath, text: panel.getContent(), put: (edits) => view.dispatch({ changes: edits }) });
      }
      panel._back.forEach(ofSnapshot);
      for (const [filePath, draft] of panel._drafts) ofDraft(filePath, draft);
    }
    for (const state of filePanelState.values()) for (const tab of state.tabs.tabs) ofSnapshot(tab.snapshot);
    for (const [filePath, drafts] of ViewerPanel.reloaded) for (const draft of drafts) ofDraft(filePath, draft);
    return found;
  }

  /** True when the text was still the one the edits are for. */
  function edit({ filePath, text, edits }) {
    const place = places().find((one) => one.filePath === filePath && one.text === text);
    if (!place) return false;
    place.put(edits);
    return true;
  }

  root.ReplaceInEditors = { places, edit };
  root.api?.onReplaceInEditors?.((what, token, data) => {
    let answer = null;
    try { answer = what === 'texts' ? places().map(({ filePath, text }) => ({ filePath, text })) : edit(data); } catch (err) { console.error('[replace]', err); }
    root.api.answerReplaceInEditors(token, answer);
  });
})(window);
