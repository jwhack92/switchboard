// The program on disk is not the one that runs any more (app-build.js): one
// notice in one window, bottom right, with Restart and Later. It does
// not take the keyboard. Settings say the same beside the version, also after Later.
//
// Depends on globals: window.api, confirmDialog (dialogs.js).

/** Asks when sessions would end, then restarts. Also the button in Settings. */
async function restartProgram() {
  const { running } = await window.api.getProgramState();
  if (running) {
    const what = running === 1 ? 'The session that is running ends' : `The ${running} sessions that are running end`;
    if (!await confirmDialog(`${what}. Claude sessions can be resumed after the restart.`, { title: 'Restart Switchboard?', confirm: 'Restart', danger: true })) return;
  }
  await window.api.restartProgram();
}

(function () {
  // There from the start: a screen reader only reads out what is put into a region it knows.
  const region = document.createElement('div');
  region.id = 'program-notice';
  region.setAttribute('role', 'status');
  document.body.appendChild(region);

  // Where the keyboard was before a button here took it, with a click or the Tab key.
  let before = null;
  region.addEventListener('focusin', (e) => { if (!region.contains(e.relatedTarget)) before = e.relatedTarget; });

  function show() {
    if (region.firstChild) return;
    const text = document.createElement('span');
    text.textContent = 'Switchboard was updated on disk.';
    const button = (label, className, onClick) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = className;
      el.textContent = label;
      el.addEventListener('click', onClick);
      return el;
    };
    region.append(text, button('Restart', 'program-notice-restart', () => restartProgram()), button('Later', 'program-notice-later', () => {
      region.replaceChildren();
      if (before && before.isConnected) before.focus();
      window.api.dismissProgramNotice();
    }));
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
    restart.addEventListener('click', () => restartProgram());
    el.append(' It was updated on disk since it started. ', restart);
  };

  window.api.onProgramChanged(show);
  window.api.getProgramState().then((state) => { if (state.notice) show(); }).catch(() => {}); // the page was loaded again
})();
