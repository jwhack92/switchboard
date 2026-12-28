// unsaved-reload.js: text that was typed in a file and not saved outlives the page,
// its window and the app.
//
// Ctrl+R outside a terminal and View > Reload load the page again, and asked
// nothing: whatever was not saved in the file panel, a plan or a project's file
// was gone; so it was with a window that was closed, and when the computer went off.
// It is kept in typed-drafts.js a moment after it was typed, and comes back when
// its file is opened again, with the notice that says so (viewer-panel.js _takeDraft).
//
// A file with passwords or keys by its name, and one that is too long, is only in the
// memory of the app once its page goes (keepLoose), and goes with the app.
//
// Depends on: ViewerPanel, unsavedIn (viewer-panel.js), filePanelState
// (file-panel.js), showStatusNote (status-note.js), TypedDrafts (typed-drafts.js).
(function () {
  const NOTE_MS = 20000;
  const PLACE = 'file:';
  const KEEP_MS = 500;
  const MOST = 500000; // letters of a text and of what it was made from: the store has room for five million
  const SECRET_FILE = /^\.(env|netrc|npmrc|pgpass)|\.(env|pem|key|p12|pfx|ppk|kdbx|jks|keystore)$|^id_(rsa|dsa|ecdsa|ed25519)|credential|secret|password/i;
  const mayKeep = (filePath, texts) => !SECRET_FILE.test(filePath.split(/[\\/]/).pop()) && texts.reduce((sum, one) => sum + one.text.length + one.base.length, 0) <= MOST;

  /** Every unsaved text of this page: [{ filePath, text, base }]. */
  function collect() {
    const found = [];
    const add = (filePath, text, doc) => { if (text !== null && text !== doc.base) found.push({ filePath, text, base: doc.base }); };
    const addSnapshot = (snapshot) => { if (snapshot) add(snapshot.filePath, unsavedIn(snapshot), snapshot.doc); };
    for (const panel of ViewerPanel.all) {
      if (panel.isDirty()) add(panel.filePath, panel.getContent(), panel._doc);
      panel._back.forEach(addSnapshot);
      for (const [filePath, draft] of panel._drafts) add(filePath, draft.text, draft.doc);
      for (const [filePath, drafts] of panel._aside) for (const draft of drafts) add(filePath, draft.text, draft.doc);
    }
    for (const state of filePanelState.values()) for (const tab of state.tabs.tabs) addSnapshot(tab.snapshot);
    // What came over the last reload and was not looked at since.
    for (const [filePath, drafts] of ViewerPanel.reloaded) for (const draft of drafts) add(filePath, draft.text, draft.doc);
    return found;
  }

  window.unsavedTexts = collect;

  /** isLeaving: the page goes. Only then what may not be on the disk is handed over: it can be very long. */
  function keep({ isLeaving = false } = {}) {
    try {
      const files = new Map();
      for (const { filePath, text, base } of collect()) files.set(filePath, [...(files.get(filePath) || []), { text, base }]);
      const drafts = window.TypedDrafts;
      for (const place of drafts?.places(PLACE) || []) if (!files.has(place.slice(PLACE.length))) drafts.drop(place);
      for (const [filePath, texts] of files) {
        if (!drafts || (mayKeep(filePath, texts) && drafts.keep(PLACE + filePath, texts, { isFile: true }))) continue;
        if (isLeaving) drafts.keepLoose(PLACE + filePath, texts, { isLeaving }); else drafts.drop(PLACE + filePath);
      }
    } catch (err) {
      console.warn('[viewer] the unsaved text could not be kept', err);
    }
  }

  let isDue = false;
  window.unsavedTextChanged = () => {
    if (isDue) return;
    isDue = true;
    setTimeout(() => { isDue = false; keep(); }, KEEP_MS);
  };
  window.keepUnsavedTexts = () => keep();
  /** It is there after a quit. */
  window.isTextKept = (filePath) => !!window.TypedDrafts?.places(PLACE).includes(PLACE + filePath);

  /** A window that is gone left text of this file. It stays there until the file is opened (takeKeptText). */
  window.isTextLeft = (filePath) => !!window.TypedDrafts?.isLeft(PLACE + filePath);

  const add = (filePath, { text, base }) => ViewerPanel.reloaded.set(filePath, [...(ViewerPanel.reloaded.get(filePath) || []), { text, doc: { base, failed: '' } }]);
  /** What a window left that was closed since this page was loaded. */
  window.takeKeptText = (filePath) => {
    const drafts = window.TypedDrafts;
    if (!drafts || drafts.has(PLACE + filePath)) return; // its own is in one of its panels
    takeAt(PLACE + filePath);
  };
  function takeAt(place) {
    for (const one of window.TypedDrafts.take(place) || []) add(place.slice(PLACE.length), one);
    if (!window.TypedDrafts.places(PLACE).includes(place)) window.TypedDrafts.drop(place); // this page has it now, and hands it over when it goes
  }

  function takeBack() {
    for (const place of window.TypedDrafts?.adopt(PLACE) || []) takeAt(place);
    const names = [...ViewerPanel.reloaded.keys()].map((filePath) => filePath.split(/[\\/]/).pop()).sort();
    if (!names.length) return;
    const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
    showStatusNote({ key: 'unsaved', text: `Unsaved text in ${list} was kept. Open the file again to see it.`, ms: NOTE_MS });
  }

  addEventListener('pagehide', () => keep({ isLeaving: true }));
  takeBack();
})();
