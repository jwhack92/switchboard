// Rows and signs that are pressed like a button and are none, because a button
// cannot hold what they hold: a session, a project, a phase of the plan.
//
//   pressable(el, { label, expanded })   Tab stops at it, a screen reader says
//                                        that it is a button, and Enter and
//                                        Space click it
//   rememberFocus(root)                  for a part of the page that is drawn
//                                        anew: answers a function that gives
//                                        the keyboard back to the same place
//
// Depends on globals: ignoreHeldKey (quick-switcher.js), at a key.

function pressable(el, { label, expanded } = {}) {
  el.tabIndex = 0;
  el.setAttribute('role', 'button');
  el.setAttribute('data-press', '');
  if (label !== undefined) el.setAttribute('aria-label', label);
  if (expanded !== undefined) el.setAttribute('aria-expanded', String(expanded));
  return el;
}

// One listener for all: morphdom keeps the attributes of a row it draws again,
// not its listeners.
document.addEventListener('keydown', (e) => {
  if ((e.key !== 'Enter' && e.key !== ' ') || e.ctrlKey || e.altKey || e.metaKey || e.defaultPrevented) return;
  if (!e.target.matches?.('[data-press]')) return;
  e.preventDefault();
  if (e.repeat) return;
  // It may open a session, and the key would go on into its terminal.
  ignoreHeldKey();
  e.target.click();
});

const FOCUS_STOPS = 'button, input, select, textarea, a[href], [tabindex]';

function rememberFocus(root) {
  const at = document.activeElement;
  if (!at || at === root || !root || !root.contains(at)) return () => {};
  const kind = (el) => el.id || `${el.tagName} ${String(el.className).split(' ')[0]}`;
  const name = (el) => el.getAttribute('aria-label') || el.textContent.trim() || el.title;
  const stops = () => [...root.querySelectorAll(FOCUS_STOPS)].filter((el) => !el.disabled && el.tabIndex >= 0 && el.getClientRects().length > 0);
  const like = () => stops().filter((el) => kind(el) === was.kind);
  const was = { kind: kind(at), name: name(at) };
  const place = like().indexOf(at);
  const placeOfAll = stops().indexOf(at);
  return () => {
    // Somebody has the keyboard: the field that was just opened, a dialog.
    if (document.activeElement && document.activeElement !== document.body && document.activeElement.isConnected) return;
    const now = like();
    // The same thing at the same place, or anywhere, or what has moved up.
    const same = now.filter((el) => name(el) === was.name);
    const next = same.includes(now[place]) ? now[place] : same[0] || now[place] || now[now.length - 1]
      // Nothing of its kind is left: a button that goes when it is pressed.
      || stops()[placeOfAll] || stops().pop();
    if (next) next.focus({ preventScroll: true });
  };
}

if (typeof module !== 'undefined' && module.exports) module.exports = { pressable, rememberFocus };
