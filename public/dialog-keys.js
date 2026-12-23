// The keyboard while a dialog of the page is open.
//
// The backdrop keeps the pointer out of the page behind, but nothing kept the
// keyboard out: Tab went on into the sidebar under the backdrop, a terminal
// that took the focus got the letters meant for the dialog, and a dialog that
// closed left the keyboard nowhere.
//
//   const keys = holdDialogKeys(overlay);   once the overlay is on the page
//   keys.release();                         when it is off the page again
//   keys.release({ focus: false });         the same, when the user goes on to
//                                           a session and not back
//
// It also tells a screen reader that this is a dialog, and its name, unless
// the dialog says that itself. Escape and Enter stay with each dialog. The
// app's own question (dialogs.js openAppDialog) has stricter rules and does
// this by itself.
//
//   leave(target)  asked when something behind the dialog takes the keyboard.
//                  True: the dialog is done, and lets it go
//   start()        gives the dialog the keyboard when the place it was at is
//                  gone; without it the first thing Tab stops at gets it
//   modal: false   a box that closes when the keyboard leaves it (the small
//                  ones of the message history): only Tab stays inside
//
// Depends on globals, when a dialog closes: ignoreHeldKey (quick-switcher.js),
// restoreFocusAfterAppDialog (dialogs.js).

/** What can lie over the page. The last one on the page is the one on top. */
const KEY_LAYERS = [
  '.modal-overlay', '.add-project-overlay', '.new-session-overlay', '.task-confirm-overlay', '.gg-overlay',
  '.process-view-overlay', '.quick-switch-overlay', '.quit-question', '.history-panel:not([hidden])',
  '.ctx-menu', '.new-session-popover', '.session-move-menu',
].join(', ');

/** These lie over all of them, also over one that opens later (style.css), and hold the keyboard
 *  themselves (quit-question.js, dialogs.js). */
const ALWAYS_ON_TOP = ['.quit-question', '.app-dialog-overlay'];

const KEY_STOPS = 'a[href], button, input, select, textarea, summary, [tabindex], [contenteditable="true"]';

/** Does this one lie on top? Only that one is meant by an Escape, and only it may
 *  take the keyboard back: two that both do pass it to each other for ever. */
function isTopLayer(overlay) {
  for (const kind of [...ALWAYS_ON_TOP, KEY_LAYERS]) {
    const layers = document.querySelectorAll(kind);
    if (layers.length) return layers[layers.length - 1] === overlay;
  }
  return false;
}

let dialogNameId = 0;

function holdDialogKeys(overlay, { box = overlay.firstElementChild, modal = true, leave, start } = {}) {
  const previous = document.activeElement;
  let last = null; // where the keyboard was in the dialog

  if (!box.getAttribute('role')) box.setAttribute('role', 'dialog');
  if (modal) {
    box.setAttribute('aria-modal', 'true');
    // A click on its text leaves the keyboard in the box: on the page nothing would hear its Escape.
    if (box.getAttribute('tabindex') === null) box.tabIndex = -1;
  }
  const title = box.querySelector('h3');
  if (title && !box.getAttribute('aria-label') && !box.getAttribute('aria-labelledby')) {
    if (!title.id) title.id = 'dialog-name-' + ++dialogNameId;
    box.setAttribute('aria-labelledby', title.id);
  }

  // What was wrong is written into a line that is empty until then.
  for (const line of box.querySelectorAll('.add-project-error, .session-config-error, .sd-error, .sp-error')) line.setAttribute('role', 'alert');

  const isOnTop = () => isTopLayer(overlay);

  /** What Tab stops at, in order. A radio group is one stop, which the browser finds: it is left as it is. */
  function stops() {
    return [...box.querySelectorAll(KEY_STOPS)]
      .filter((el) => !el.disabled && el.tabIndex >= 0 && el.getClientRects().length > 0);
  }

  // Only the two ends are taken from the browser: in between it knows better.
  function onTab(e) {
    if (e.key !== 'Tab' || e.defaultPrevented || !isOnTop()) return;
    const all = stops();
    const at = document.activeElement;
    const from = e.shiftKey ? all[0] : all[all.length - 1];
    if (all.length && at !== from && at !== box && box.contains(at)) return;
    e.preventDefault();
    const to = e.shiftKey ? all[all.length - 1] : all[0];
    if (to) to.focus();
  }

  // Code behind the dialog moves the focus too: a session that has finished
  // opening takes it for its terminal.
  function onFocusIn(e) {
    if (box.contains(e.target)) { last = e.target; return; }
    if (!isOnTop() || leave?.(e.target)) return;
    if (last && last.isConnected) last.focus({ preventScroll: true });
    if (box.contains(document.activeElement)) return;
    if (start) start();
    else stops()[0]?.focus({ preventScroll: true });
  }

  document.addEventListener('keydown', onTab, true);
  if (modal) document.addEventListener('focusin', onFocusIn, true);

  let held = true;
  function release({ focus = true } = {}) {
    if (!held) return;
    held = false;
    document.removeEventListener('keydown', onTab, true);
    document.removeEventListener('focusin', onFocusIn, true);
    // The key that closed it may still be down, and the terminal is next.
    ignoreHeldKey();
    if (focus) restoreFocusAfterAppDialog(previous);
  }

  return { release };
}

if (typeof module !== 'undefined' && module.exports) module.exports = { holdDialogKeys, isTopLayer };
