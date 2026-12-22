// --- Files and pictures in a text field ------------------------------------------
//
// Files pasted or dropped into a field whose text goes to Claude become @path, below
// its folder where they are in it. A picture without a file becomes one, and its path
// stands in the text, as in a session that cannot take a picture itself
// (session-paste.js in the main process writes both).
//
// Reads when called: SessionPaste.readClipboard (session-paste.js),
// SavedPrompts.insertIntoField (saved-prompts.js), showQuickSwitchNote (quick-switcher.js).

(function () {
  'use strict';

  /**
   * folder(): the folder the text is for, or ''. problem(text): says why nothing was put in, '' before
   * another try. note(text): what is good to know. isGone(): nobody wants the path any more.
   * → { isBusy, done }: a text that is sent before done() lacks a path.
   */
  function attach(field, { folder, problem = (text) => { if (text) showQuickSwitchNote(text); }, note = (text) => showQuickSwitchNote(text), isGone = () => !field.isConnected }) {
    let under = 0;
    let last = Promise.resolve();

    function put(e, data) {
      const found = window.SessionPaste.readClipboard(data);
      if (found.kind === 'text') return;
      e.preventDefault();
      e.stopPropagation();
      if (found.kind === 'none') { problem(found.why); return; }
      problem('');
      under++;
      last = last.then(() => take(found)).catch((err) => problem(`Not pasted: ${err.message}`)).finally(() => { under--; });
    }

    async function take({ kind, paths, picture }) {
      const at = { projectPath: folder() || '', inText: true };
      const made = kind === 'files' ? await window.api.sessionPastePaths(at, paths)
        : await window.api.sessionPastePicture(at, await picture.arrayBuffer());
      if (made.error) { problem(made.error); return; }
      if (isGone()) return;
      const before = field.value.slice(0, field.selectionStart);
      window.SavedPrompts.insertIntoField(field, (/\S$/.test(before) ? ' ' : '') + made.text);
      if (made.note) note(made.note);
    }

    field.addEventListener('paste', (e) => put(e, e.clipboardData));
    field.addEventListener('dragover', (e) => {
      if (!e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'copy';
    });
    field.addEventListener('drop', (e) => { if (e.dataTransfer?.types.includes('Files')) put(e, e.dataTransfer); });

    return { isBusy: () => under > 0, done: () => last };
  }

  window.FieldFiles = { attach };
})();
