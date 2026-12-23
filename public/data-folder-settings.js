// data-folder-settings.js: the two lines about the data folder in the global settings: where it is, and how
// large, its biggest parts, and what the app did last to make it smaller (data-folder.js in main).
//
//   DataFolderSettings.attach(form)   a new form is on the page. The folder is measured then
(function () {
  'use strict';

  const NAMES = {
    tokens: 'token numbers', oldTokens: 'token numbers from before a rebuild', lists: 'list of sessions', search: 'search',
    copies: 'copies of sessions', backups: 'backups', other: 'the rest',
  };
  const SHOWN = 3;

  /** sizeOf(bytes): sizeText of session-keep.js. */
  function folderText({ bytes, parts, tidied }, sizeOf) {
    const sizeText = (count) => sizeOf(count).replace(' ', '\u00a0'); // no line ends between number and unit
    const largest = Object.entries(parts).sort((a, b) => b[1] - a[1]).slice(0, SHOWN).filter(([, size]) => size >= bytes / 100);
    return `${sizeText(bytes)}${largest.length ? `: ${largest.map(([part, size]) => `${NAMES[part]} ${sizeText(size)}`).join(', ')}` : ''}.${tidiedText(tidied, sizeText)}`;
  }

  function tidiedText(tidied, sizeText) {
    const done = Object.entries(tidied).sort((a, b) => b[1].at - a[1].at);
    if (!done.length) return '';
    const on = new Date(done[0][1].at).toLocaleDateString(undefined, { day: 'numeric', month: 'long' });
    return ` Last made smaller on ${on}: ${done.map(([part, { before, after }]) => `${NAMES[part]} from ${sizeText(before)} to ${sizeText(after)}`).join(', ')}.`;
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { folderText };
  if (typeof document === 'undefined') return;

  function attach(root) {
    const [where, text] = ['#sv-data-folder', '#sv-data-parts'].map((id) => root.querySelector(id));
    // Each has one line: what does not fit is in its title.
    const put = (line, words) => { line.textContent = line.title = words; };
    window.api.getDataFolder().then((state) => { put(where, state.dir); put(text, folderText(state, window.SessionKeep.sizeText)); }, (err) => { text.textContent = `The folder could not be measured: ${err.message}`; });
  }
  window.DataFolderSettings = { attach };
})();
