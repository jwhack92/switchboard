// diff-follow.js: the file of an open diff was written while the diff was open.
//
// A diff compares its text with the file as it was when the diff came in, and Save
// and Accept replace the whole file. So a change of the file in between, by the
// session or anybody else, would be lost without a word. A bar above the diff
// says so and offers both ways, and Save and Accept ask while it is not settled.
//
//   createDiffFollow({ redraw })
//     el           the bar (viewer-notice.js)
//     show(tab)    the diff on screen, or null. Only its file is watched.
//     mayReplace(tab, disk)   before the file is replaced: true to go on
//
// On a tab: oldContent is what its left side shows, savedContent what Save wrote,
// and keptOver the text of the file the user has decided to replace.
//
// Depends on globals: TextBase, DiffDraft, createViewerNotice, confirmDialog (dialogs.js)

function createDiffFollow({ redraw }) {
  let shown = null;
  let watched = null;
  let disk = null;     // what the bar is about
  let looks = 0;

  const notice = createViewerNotice({
    compare: () => compare(shown, disk),
    keepDiff: () => { shown.keptOver = disk; notice.hide(); },
  });

  /** The text of the file when it is another than the diff knows and than the diff would write, else null. */
  async function newerText(tab) {
    if (!tab.filePath) return null;
    let result;
    try { result = await window.api.readFileForPanel(tab.filePath, { view: true, asText: true }); } catch { return null; }
    // Not there, or no longer text or too long to compare: main refuses a save that would lose something.
    if (!result.ok || typeof result.content !== 'string' || result.tail) return null;
    const { plainText } = window.TextBase;
    const now = plainText(result.content);
    const known = [tab.savedContent ?? tab.oldContent, tab.keptOver, DiffDraft.diffText(tab) ?? tab.draft ?? tab.newContent];
    return known.some((text) => text != null && plainText(text) === now) ? null : result.content;
  }

  async function look() {
    const tab = shown;
    const mine = ++looks;
    if (!tab || tab.resolved || document.hidden) return;
    const text = await newerText(tab);
    if (mine !== looks || tab !== shown || tab.resolved) return;
    disk = text;
    if (text === null) notice.hide();
    else if (notice.kind !== 'diffChanged') notice.show('diffChanged');
  }

  /** The left side becomes the file as it is now. What was typed on the right stays. */
  function compare(tab, text) {
    tab.oldContent = text;
    tab.savedContent = undefined;
    tab.keptOver = null;
    if (tab === shown) notice.hide();
    redraw(tab);
  }

  function show(tab) {
    if (tab === shown) return;
    shown = tab;
    notice.hide();
    if (watched) window.api.unwatchFile(watched);
    watched = tab?.filePath && !tab.resolved ? tab.filePath : null;
    if (!watched) return;
    window.api.watchFile(watched);
    look();
  }

  async function mayReplace(tab, text) {
    const question = 'This file was changed after this diff was made. The text of the diff replaces it, and those changes are lost.\n\nCompare first shows the diff against the file as it is now.';
    const answer = await confirmDialog(question, { title: 'File changed', confirm: 'Replace the file', other: 'Compare first', danger: true });
    if (answer === 'other') compare(tab, text);
    return answer === true;
  }

  // Main says it in the system's spelling, the CLI may have written C:/work.
  const spell = (filePath) => (window.api.platform === 'win32' ? filePath.replace(/\//g, '\\').toLowerCase() : filePath);
  window.api.onFileChanged?.((filePath, change) => { if (watched && !change?.gone && spell(filePath) === spell(watched)) look(); });
  document.addEventListener('visibilitychange', look);

  return { el: notice.el, show, newerText, mayReplace };
}
