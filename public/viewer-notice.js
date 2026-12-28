// viewer-notice.js: the bar between a viewer's toolbar and its text.
//
// It says what happened to the file while there is unsaved text, and offers
// what can be done about it. A bar and not a box: the user is typing, and a box
// would take the keyboard. A notice is only shown when text could be lost, was not
// saved, or was not saved everywhere the user may expect. Which one is shown is decided in viewer-panel.js.

const VIEWER_NOTICES = {
  changed: { text: 'This file changed on disk. Your unsaved text is still here.', buttons: ['load', 'keep'] },
  refused: { text: 'Not saved: the file on disk is newer than the text you started from. Your text is still here.', buttons: ['load', 'save'] },
  restored: { text: 'Your unsaved text from before is back.', buttons: ['load'] },
  gone: { text: 'This file was deleted or moved. This is what it held.', buttons: [] },
  goneTyped: { text: 'This file was deleted or moved. Your unsaved text is still here.', buttons: ['discard'] },
  unread: { text: 'This file is not in the list of notes any more, so it was not read. Your unsaved text is still here.', buttons: [] },
  tail: { text: 'Only the end of this file is shown, read only. All of it has ', buttons: [] },
  readOnly: { text: 'This file is not UTF-8 text. It is shown read only: saving it here would destroy the letters shown as \uFFFD.', buttons: [] },
  failed: { text: 'Not saved. Your text is still here. ', buttons: [] },
  saved: { text: 'Saved. ', buttons: [] },
  diffChanged: { text: 'This file changed on disk after this diff was made. The left side shows it as it was.', buttons: ['compare', 'keepDiff'] },
};

const VIEWER_NOTICE_BUTTONS = {
  load: ['Load the file', 'Show the file as it is on disk instead of your text. Undo brings your text back.'],
  keep: ['Keep my text', 'Your next save replaces the file on disk.'],
  save: ['Save my text', 'Replace the file on disk with your text.'],
  discard: ['Throw my text away\u2026', 'Asks first. The text is nowhere else.'],
  compare: ['Compare with the file now', 'The left side becomes the file as it is on disk. The text on the right stays.'],
  keepDiff: ['Keep this diff', 'Save and Accept then replace the file on disk without asking.'],
};

/**
 * { el, kind, show(kind, detail), say(text), hide() }. `kind` is the notice on
 * screen or null; `detail` is added to its text. A button calls actions[its name].
 * say() is for a line that is not about the text, such as a link that could not be
 * opened: it stands above a notice and does not take its buttons away.
 */
function createViewerNotice(actions) {
  const el = document.createElement('div');
  el.className = 'viewer-notice';
  el.setAttribute('role', 'status');
  el.style.display = 'none';

  const line = (text) => {
    const span = document.createElement('span');
    if (typeof tellIn === 'function') tellIn(span, text); // plain-words.js
    else span.textContent = text;
    return span;
  };
  let detail = '';
  let said = '';

  function draw(kind) {
    const parts = said ? [line(said)] : [];
    if (kind) parts.push(line(VIEWER_NOTICES[kind].text + detail));
    if (kind && VIEWER_NOTICES[kind].buttons.length) {
      // Together, so that a narrow panel wraps them as one.
      const group = document.createElement('div');
      group.className = 'viewer-notice-actions';
      for (const name of VIEWER_NOTICES[kind].buttons) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'viewer-notice-action';
        [button.textContent, button.title] = VIEWER_NOTICE_BUTTONS[name];
        button.addEventListener('click', () => actions[name]());
        group.appendChild(button);
      }
      parts.push(group);
    }
    el.replaceChildren(...parts);
    el.style.display = parts.length ? '' : 'none';
  }

  return {
    el,
    kind: null,
    show(kind, more = '') {
      if (kind !== this.kind) globalThis.logShown?.('notice in a file');
      this.kind = kind;
      detail = more;
      said = '';
      draw(kind);
    },
    say(text) {
      said = text;
      draw(this.kind);
    },
    hide() {
      this.kind = null;
      said = '';
      draw(null);
    },
  };
}

window.createViewerNotice = createViewerNotice;
