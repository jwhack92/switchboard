// A dialog keeps the keyboard while a session comes to the screen behind it, as
// a click on its notification makes it. The session's terminal takes the focus
// then, and the Enter meant for the dialog would answer the question that the
// session waits with.
//
// Depends on: QUICK_SWITCH_DIALOGS (quick-switcher.js)

(function () {
  let last = null; // what had the keyboard in a dialog

  document.addEventListener('focusin', (e) => {
    if (e.target.closest(QUICK_SWITCH_DIALOGS)) { last = e.target; return; }
    if (!e.target.closest('#terminals')) return;
    const dialog = [...document.querySelectorAll(QUICK_SWITCH_DIALOGS)].at(-1);
    if (!dialog) return;
    const back = last && dialog.contains(last) ? last : dialog.querySelector('input, select, textarea, button');
    if (back) back.focus({ preventScroll: true });
  }, true);
})();
