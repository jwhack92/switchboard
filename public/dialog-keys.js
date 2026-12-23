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
// A layer that holds the keyboard itself (a menu, the quick switcher, a question) uses
// noteLayer, mayTakeKeyboard and isTopLayer: one rule for which of two has it.
//
// Depends on globals, when a dialog closes: ignoreHeldKey (quick-switcher.js),
// restoreFocusAfterAppDialog (dialogs.js).

/** What can lie over the page. The last one on the page is the one on top, for the keyboard here and
 *  for the eye in layers.css, which gives all of them one z-index. A new kind goes into both lists. */
const KEY_LAYERS = [
  '.modal-overlay', '.add-project-overlay', '.new-session-overlay', '.task-confirm-overlay', '.gg-overlay',
  '.process-view-overlay', '.quick-switch-overlay', '.quit-question', '.history-panel:not([hidden])',
  '.ctx-menu', '.new-session-popover', '.session-move-menu', '.jsonl-screenshot-fullscreen', '#sidebar-details-card:not([hidden])',
].join(', ');

/** One more, which leaves the page behind it in use: an Escape there is not for it (task-runner.js). */
const LIGHT_LAYER = '.task-popover';

/** These lie over all of them, also over one that opens later: the first is in the browser's own top layer. */
const ALWAYS_ON_TOP = ['.quit-question', '.app-dialog-overlay'];

/** So often in one turn a layer takes the keyboard back. Two that disagree would do it for ever, and the window would hang. */
const MOST_TAKES = 10;

const KEY_STOPS = 'a[href], button, input, select, textarea, summary, [tabindex], [contenteditable="true"]';

/** The one the user sees on top, or null. */
function topLayer() {
  for (const kind of [...ALWAYS_ON_TOP, `${KEY_LAYERS}, ${LIGHT_LAYER}`]) {
    const layers = document.querySelectorAll(kind);
    if (layers.length) return layers[layers.length - 1];
  }
  return null;
}

/** Does this one lie on top? Only that one is meant by an Escape. */
function isTopLayer(overlay) { return !!overlay && topLayer() === overlay; }

let takes = 0;

/** Asked by a layer before it takes the keyboard back from something behind it. */
function mayTakeKeyboard(overlay) {
  if (!isTopLayer(overlay)) return false;
  if (!takes) setTimeout(() => { takes = 0; }, 0);
  takes += 1;
  if (takes === MOST_TAKES + 1) console.error('[layers] two parts of the page want the keyboard, and one gave up:', overlay.className);
  return takes <= MOST_TAKES;
}

const heldLayers = new WeakMap(); // layer -> { take, previous }

/** Each layer says when it opens how it takes the keyboard, and what had it before. */
function noteLayer(overlay, take, previous) { heldLayers.set(overlay, { take, previous }); }

/** What had the keyboard before a layer, when that was in another layer that is gone or hidden by now: what had it before that one. */
function placeBefore(previous) {
  const seen = new Set(); // two that are hidden and used again can each have been opened from the other
  let at = previous;
  while (at) {
    let layer = at;
    while (layer && !heldLayers.has(layer)) layer = layer.parentElement;
    if (!layer || seen.has(layer) || (at.isConnected && !layer.hidden)) break;
    seen.add(layer);
    at = heldLayers.get(layer).previous;
  }
  return at;
}

/** After a layer has closed: one that is still open gets the keyboard, at `previous` if that is in it. False when there is none. */
function keyboardToTopLayer(previous) {
  const top = topLayer();
  const layer = top && heldLayers.get(top);
  if (!layer) return false;
  if (previous && top.contains(previous)) previous.focus({ preventScroll: true });
  if (!top.contains(document.activeElement)) layer.take();
  return true;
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

  function take() {
    if (last && last.isConnected) last.focus({ preventScroll: true });
    if (box.contains(document.activeElement) || takes > MOST_TAKES) return;
    if (start) start();
    else stops()[0]?.focus({ preventScroll: true });
    if (modal && !box.contains(document.activeElement)) box.focus({ preventScroll: true });
  }

  // Only the two ends are taken from the browser: in between it knows better.
  function onKey(e) {
    // Something behind has the keyboard all the same: it does not get the key.
    if (modal && e.target !== document.body && !box.contains(e.target) && isOnTop()) {
      e.preventDefault();
      e.stopPropagation();
      take();
      return;
    }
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
    if (mayTakeKeyboard(overlay)) take();
  }

  noteLayer(overlay, take, previous);
  document.addEventListener('keydown', onKey, true);
  if (modal) document.addEventListener('focusin', onFocusIn, true);

  let held = true;
  function release({ focus = true } = {}) {
    if (!held) return;
    held = false;
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('focusin', onFocusIn, true);
    // The key that closed it may still be down, and the terminal is next.
    ignoreHeldKey();
    if (focus) restoreFocusAfterAppDialog(previous);
    else if (modal) keyboardToTopLayer(); // one under it that is still open
  }

  return { release };
}

if (typeof module !== 'undefined' && module.exports) module.exports = { holdDialogKeys, topLayer, isTopLayer, mayTakeKeyboard, noteLayer, placeBefore, keyboardToTopLayer };
