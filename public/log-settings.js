// log-settings.js: the log in the global settings: how large it is, where it is, and "Write
// more detail until the app closes" (log-detail.js in main). The switch works at once and is
// no part of what "Save Settings" writes: it is off again at the next start.
//
//   LogSettings.attach(form)   a new form is on the page. The size is read then, and after a change
(function () {
  'use strict';

  /** "0.3 MB"; what is less than that is said too. */
  const megabytes = (bytes) => (bytes < 1024 * 1024 / 10 ? 'less than 0.1 MB' : `${(bytes / 1024 / 1024).toFixed(1)} MB`);
  const sizeText = ({ bytes, most }) => `Now ${megabytes(bytes)}. It never gets larger than ${Math.round(most / 1024 / 1024)} MB: the oldest part goes first.`;

  if (typeof module !== 'undefined' && module.exports) module.exports = { sizeText };
  if (typeof document === 'undefined') return;

  let form = null; // { size, toggle } of the one on the page
  const show = (state) => {
    if (!form) return;
    form.toggle.checked = state.on;
    form.size.textContent = sizeText(state);
  };
  const failed = (err) => { if (form) form.size.textContent = `The log could not be asked about: ${err.message}`; };
  /** At the control that was used. */
  const notDone = (control, err) => window.SettingsSay.wrong(control, `Not done: ${err.message}`);

  function attach(root) {
    form = { size: root.querySelector('#sv-log-size'), toggle: root.querySelector('#sv-log-detail') };
    const { toggle } = form;
    toggle.addEventListener('change', () => {
      window.api.setLogDetail(toggle.checked).then(show, (err) => {
        toggle.checked = !toggle.checked; // it is as it was
        notDone(toggle, err);
      });
    });
    const button = root.querySelector('#sv-log-show');
    button.addEventListener('click', () => { window.SettingsSay.wrong(button, ''); window.api.showLog().catch((err) => notDone(button, err)); });
    window.api.getLogState().then(show, failed);
  }
  // Another window turned it.
  window.api.onLogDetail?.((on) => { if (form) form.toggle.checked = on; });

  window.LogSettings = { attach };
})();
