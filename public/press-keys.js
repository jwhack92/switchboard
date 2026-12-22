// Rows and signs that are pressed like a button and are none, because a button
// cannot hold what they hold: a session, a project, a phase of the plan.
//
//   pressable(el, { label, expanded })   Tab stops at it, a screen reader says
//                                        that it is a button, and Enter and
//                                        Space click it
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

if (typeof module !== 'undefined' && module.exports) module.exports = { pressable };
