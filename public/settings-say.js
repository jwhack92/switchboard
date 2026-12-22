// What the settings answer, a refusal or that something was done, where the eyes are:
// at the setting it is about, and not below the row with Save, which stays at the bottom.
//
//   SettingsSay.show(el)              scrolls no more than it takes to have el in view, with its row when both fit
//   SettingsSay.wrong(control, text)  says under a setting what is wrong with it; '' takes it away, as typing does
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
    const foot = body.querySelector('.settings-foot');
    // In a low window it stands at the end of the form and covers nothing.
    const bottom = foot && !foot.contains(el) && getComputedStyle(foot).position === 'sticky' ? Math.min(page.bottom, foot.getBoundingClientRect().top) : page.bottom;
    const row = el.closest('.ks-row, .settings-field') || el;
    body.scrollTop += scrollBy(el.getBoundingClientRect(), row.getBoundingClientRect(), { top: page.top + MARGIN, bottom: bottom - MARGIN });
  }

  let ids = 0;

  function wrong(control, text) {
    const row = control.closest('.settings-field');
    let line = row.querySelector('.settings-wrong');
    if (!line) {
      if (!text) return;
      line = document.createElement('div');
      line.className = 'settings-wrong';
      line.id = `settings-wrong-${++ids}`;
      line.setAttribute('role', 'alert'); // there before its text, or it is not read
      row.querySelector('.settings-field-info').append(line);
      const clear = () => wrong(control, '');
      for (const type of ['input', 'change']) control.addEventListener(type, clear);
    }
    line.textContent = text;
    const about = (control.getAttribute('aria-describedby') || '').split(' ').filter((id) => id && id !== line.id);
    if (text) about.push(line.id);
    if (about.length) control.setAttribute('aria-describedby', about.join(' ')); else control.removeAttribute('aria-describedby');
    if (control.matches('input:not([type="checkbox"])')) {
      if (text) control.setAttribute('aria-invalid', 'true'); else control.removeAttribute('aria-invalid');
    }
    if (text) show(line);
  }

  window.SettingsSay = { show, wrong };
})();
