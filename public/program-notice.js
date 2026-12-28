// The program on disk is not the one that runs any more (app-build.js): one
// notice in one window, in the status bar, with Restart and Later. It does
// not take the keyboard. Settings say the same beside the version, also after Later.
//
// What a restart would end is asked about by main (quit-question.js).
//
// And what "npm start" did about a new version before the app opened
// (scripts/update-at-start.js), once, as a line in the status bar.
//
// Depends on globals: window.api; for that line showStatusNote (status-note.js),
// showRaw (plain-words.js), confirmDialog (dialogs.js), copyText (copy-text.js), Help.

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
  window.api.getProgramState().then((state) => {
    if (window.SettingsList) window.SettingsList.updatesAtStart = state.updatesAtStart === true; // whether there is a setting for it
    if (state.notice) show(); // the page was loaded again
  }).catch(() => {});

  // ---- a new version at the start ----

  /** What Git said, as the end of a sentence. */
  function reasonOf(said) {
    const file = /(?:unlink old|unable to create file|unlink file|cannot stat|open) '([^'\n]+)'/.exec(said)?.[1];
    if (/No space left|disk full|not enough space/i.test(said)) return 'the disk is full';
    const inTheWay = /would be overwritten[^\n]*\n\s+([^\n]+)/.exec(said)?.[1];
    if (inTheWay) return `${inTheWay} is a file of yours, and the new version has one of that name`;
    if (/index\.lock|cannot lock ref/.test(said)) return 'another Git command was at work';
    if (/took too long/.test(said)) return 'Git took too long';
    if (file) return `${file} could not be written, it may be open in another program`;
    return 'Git could not do it';
  }

  /** For `cd` in cmd, PowerShell and the shells of the others. */
  const quoted = (folder) => (/^[\w.:/\\-]+$/.test(folder) ? folder : /^(?:[A-Za-z]:|\\\\)/.test(folder) ? `"${folder}"` : `'${folder.replace(/'/g, "'\\''")}'`);

  /** Lines to be run by hand. The note is there again unless they were copied. */
  async function showLines(title, before, lines, note) {
    const text = lines.join('\n');
    const isCopied = await confirmDialog(`${before}\n\n${text}`, { title, confirm: 'Copy the lines', cancel: 'Close' }) && await copyText(text);
    if (!isCopied) tellUpdate(note);
  }

  function tellUpdate(note) {
    if (!note) return;
    const { kind, detail, folder } = note;
    const tell = (text, action, ms = 0) => showStatusNote({ key: 'update-at-start', text, action, ms, behind: true });
    const cd = `cd ${quoted(folder)}`;
    if (kind === 'updated') tell('A new version of Switchboard was installed.', { label: 'What is new', run: () => window.Help.open('news') }, 20_000);
    if (kind === 'packages') {
      tell('A new version is ready. It needs other packages.', { label: 'Show the commands', run: () => showLines('Install the new version',
        'Quit Switchboard. Then run these lines in a terminal outside of it:', [cd, `git merge --ff-only ${detail}`, 'npm install', 'npm start'], note) });
    }
    if (kind === 'changed') tell(`A new version was not installed: ${detail}.`);
    if (kind === 'failed') tell(`A new version was not installed: ${reasonOf(detail)}.`, { label: 'Details', run: () => showRaw(detail) });
    if (kind === 'half') {
      tell('A new version was installed only in part.', { label: 'What to do', run: () => showLines('Bring back the version from before',
        `Quit Switchboard. Then run these lines in a terminal outside of it. They also take back what you changed yourself in files of Switchboard and did not commit.\n\nGit said: ${detail}`,
        [cd, 'git restore --staged --worktree .', 'npm start'], note) });
    }
  }

  document.addEventListener('DOMContentLoaded', () => window.api.takeUpdateNote().then(tellUpdate, () => {}));
})();
