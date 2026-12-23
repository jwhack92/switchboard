// The program on disk is not the one that runs any more (app-build.js): one
// notice in one window, in the status bar, with Restart and Later. It does
// not take the keyboard. Settings say the same beside the version, also after Later.
//
// What a restart would end is asked about by main (quit-question.js).
//
// Depends on globals: window.api.

(function () {
  // There from the start: a screen reader only reads out what is put into a region it knows.
  const region = document.createElement('div');
  region.id = 'program-notice';
  region.className = 'bar-notice';
  region.setAttribute('role', 'status');
  document.getElementById('bar-notices').appendChild(region); // bar-notices.css

  // Where the keyboard was before a button here took it, with a click or the Tab key.
  let before = null;
  region.addEventListener('focusin', (e) => { if (!region.contains(e.relatedTarget)) before = e.relatedTarget; });

  function show() {
    if (region.firstChild) return;
    const text = document.createElement('span');
    text.className = 'bar-notice-text';
    text.textContent = text.title = 'Switchboard was updated on disk.';
    const button = (label, className, onClick) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = className;
      el.textContent = label;
      el.addEventListener('click', onClick);
      return el;
    };
    region.append(text, button('Restart', 'bar-notice-main', () => window.api.restartProgram()), button('Later', '', () => {
      region.replaceChildren();
      if (before && before.isConnected) before.focus();
      window.api.dismissProgramNotice();
    }));
    globalThis.logShown?.('notice of an update');
  }

  /** The line under the version in Settings. */
  window.showProgramPlace = async (el) => {
    const { where, changed } = await window.api.getProgramState();
    el.textContent = where;
    if (!changed) return;
    const restart = document.createElement('button');
    restart.type = 'button';
    restart.className = 'program-place-restart';
    restart.textContent = 'Restart';
    restart.addEventListener('click', () => window.api.restartProgram());
    el.append(' It was updated on disk since it started. ', restart);
  };

  window.api.onProgramChanged(show);
  window.api.getProgramState().then((state) => { if (state.notice) show(); }).catch(() => {}); // the page was loaded again
})();
