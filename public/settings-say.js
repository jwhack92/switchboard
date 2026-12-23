// What the settings answer, a refusal or that something was done, where the eyes are:
// at the setting it is about, in the place of its help, so that the page keeps its length.
//
//   SettingsSay.show(el)              scrolls no more than it takes to have el in view, with its row when both fit
//   SettingsSay.wrong(control, text)  says at a setting what is wrong with it; '' takes it away, as typing does
//   SettingsSay.told(control, text)   the same for what is not wrong: that a key is free, that sound plays
//
// The first function is pure. Read when called: nothing of another file.
(function () {
  'use strict';

  /** How far to scroll so that `said` is in the view, and `row` too when it fits. All have top and bottom. */
  function scrollBy(said, row, view) {
    const fits = row.bottom - row.top <= view.bottom - view.top;
    const { top, bottom } = fits ? { top: Math.min(row.top, said.top), bottom: Math.max(row.bottom, said.bottom) } : said;
    if (bottom > view.bottom) return Math.min(bottom - view.bottom, top - view.top);
    return top < view.top ? top - view.top : 0;
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { scrollBy };
  if (typeof document === 'undefined') return;

  const MARGIN = 8;

  function show(el) {
    const body = document.getElementById('settings-viewer-body');
    if (!body.contains(el) || !el.getClientRects().length) return;
    const page = body.getBoundingClientRect();
    const row = el.closest('.ks-row, .settings-field') || el;
    body.scrollTop += scrollBy(el.getBoundingClientRect(), row.getBoundingClientRect(), { top: page.top + MARGIN, bottom: page.bottom - MARGIN });
  }

  let ids = 0;

  function say(control, text, isWrong, isQuiet) {
    const row = control.closest('.settings-field');
    let line = row.querySelector('.settings-answer:not(#sv-carry-says)');
    if (!line) {
      if (!text) return;
      line = document.createElement('div');
      line.className = 'settings-answer';
      line.id = `settings-answer-${++ids}`;
      line.setAttribute('role', 'alert'); // there before its text, or it is not read
      row.querySelector('.settings-label-line').after(line);
      control.addEventListener('input', () => say(control, ''));
    }
    line.setAttribute('role', isWrong ? 'alert' : 'status');
    line.classList.toggle('settings-wrong', !!text && isWrong === true);
    line.textContent = text;
    const about = (control.getAttribute('aria-describedby') || '').split(' ').filter((id) => id && id !== line.id);
    if (text) about.push(line.id);
    if (about.length) control.setAttribute('aria-describedby', about.join(' ')); else control.removeAttribute('aria-describedby');
    if (control.matches('input:not([type="checkbox"])')) {
      if (text && isWrong) control.setAttribute('aria-invalid', 'true'); else control.removeAttribute('aria-invalid');
    }
    if (text && !isQuiet) show(line);
  }
  /** isQuiet: nobody pressed anything, so the page is not scrolled there. */
  const wrong = (control, text, { isQuiet = false } = {}) => say(control, text, true, isQuiet);
  const told = (control, text, { isQuiet = false } = {}) => say(control, text, false, isQuiet);

  window.SettingsSay = { show, wrong, told };
})();
