'use strict';
// frame-keys.js: the keys that also have to work while the keyboard is in a preview (a web page
// or a PDF in the file panel). That is a page of its own in a frame, and what is pressed there
// never gets to the page of the window. Main sees every key before both.
//
//   attach(contents)   contents: the webContents of a window
//
// Only these: full screen, which the menu of the window had for frames too, and the way out to
// the next part of the window (public/window-parts.js). Everything else stays with the preview.

/** actionOf(event): the action that has this key now (app-keys-ipc.js). */
function createFrameKeys({ actionOf, toggleFullScreen }) {
  const STEPS = { 'next-part': 1, 'part-before': -1 };

  function onKey(event, input, contents) {
    if (input.type !== 'keyDown') return;
    const frame = contents.focusedFrame;
    if (!frame || frame === contents.mainFrame) return; // the page hears it itself
    const action = actionOf({
      key: input.key, code: input.code, ctrlKey: input.control, altKey: input.alt, metaKey: input.meta, shiftKey: input.shift,
    });
    if (action !== 'full-screen' && !Object.hasOwn(STEPS, action || '')) return;
    event.preventDefault();
    if (input.isAutoRepeat) return;
    if (action === 'full-screen') toggleFullScreen(contents);
    else contents.send('window-part', STEPS[action]);
  }

  return { attach: (contents) => contents.on('before-input-event', (event, input) => onKey(event, input, contents)) };
}

module.exports = { createFrameKeys };
