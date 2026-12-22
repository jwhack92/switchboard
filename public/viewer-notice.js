// viewer-notice.js: the bar between a viewer's toolbar and its text.
//
// It says what happened to the file while there is unsaved text, and offers
// what can be done about it. A bar and not a box: the user is typing, and a box
// would take the keyboard. It is only shown when text could be lost, was not
// saved, or was not saved everywhere the user may expect. Which one is shown is decided in viewer-panel.js.

const VIEWER_NOTICES = {
  changed: { text: 'This file changed on disk. Your unsaved text is still here.', buttons: ['load', 'keep'] },
  refused: { text: 'Not saved: the file on disk is newer than the text you started from. Your text is still here.', buttons: ['load', 'save'] },
  restored: { text: 'Your unsaved text from before is back.', buttons: ['load'] },
  readOnly: { text: 'This file is not UTF-8 text. It is shown read only: saving it here would destroy the letters shown as \uFFFD.', buttons: [] },
  failed: { text: 'Not saved: ', buttons: [] },
  saved: { text: 'Saved. ', buttons: [] },
};

const VIEWER_NOTICE_BUTTONS = {
  load: ['Load the file', 'Show the file as it is on disk instead of your text. Undo brings your text back.'],
  keep: ['Keep my text', 'Your next save replaces the file on disk.'],
  save: ['Save my text', 'Replace the file on disk with your text.'],
};

/**
 * { el, kind, show(kind, detail), hide() }. `kind` is the notice on screen or
 * null; `detail` is added to its text. A button calls actions[its name].
 */
function createViewerNotice(actions) {
  const el = document.createElement('div');
  el.className = 'viewer-notice';
  el.setAttribute('role', 'status');
  el.style.display = 'none';

  return {
    el,
    kind: null,
    show(kind, detail = '') {
      this.kind = kind;
      const text = document.createElement('span');
      text.textContent = VIEWER_NOTICES[kind].text + detail;
      el.replaceChildren(text, ...VIEWER_NOTICES[kind].buttons.map((name) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'fp-toolbar-btn';
        [button.textContent, button.title] = VIEWER_NOTICE_BUTTONS[name];
        button.addEventListener('click', () => actions[name]());
        return button;
      }));
      el.style.display = '';
    },
    hide() {
      this.kind = null;
      el.replaceChildren();
      el.style.display = 'none';
    },
  };
}

window.createViewerNotice = createViewerNotice;
