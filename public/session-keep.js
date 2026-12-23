// session-keep.js: the page's part of keeping a copy of a session (session-keep.js
// in main, which makes the copies and knows when Claude Code deletes one): what the
// details of a session and Settings say of it, and the menu and the mark of a session
// of which only the copy is left.
//
// Reads when called: showJsonlViewer (jsonl-viewer.js), confirmDialog, alertDialog
// (dialogs.js), askSessionName (switcher-actions.js), toggleSessionStar, buildMark
// (sidebar.js), toggleArchiveSession, sessionMap (app.js), copyText (copy-text.js),
// historySay (history-read.js), SessionChains (session-chains.js), SessionLabels
// (session-labels.js), SidebarMenu (sidebar-menu.js), ICONS, PICONS.

(function () {
  'use strict';

  /** The lines of the card: [label, value]. info: main's answer, or null while it is not there. */
  function keepLines(info, { timeText = (ms) => new Date(ms).toLocaleString() } = {}) {
    if (!info) return [];
    const copied = info.copiedAt ? `made ${timeText(info.copiedAt)}` : '';
    if (info.why === 'missing') return [['Copy', `${copied}, but it is not in the data folder any more`]];
    if (info.onlyCopy) return [['Copy', `${copied}. Claude Code has deleted this session. Put it back to go on with it`]];
    const none = info.why === 'full' ? `${copied ? 'no newer one' : 'none'}: the space for copies is full`
      : info.why === 'off' ? 'none: Settings allow no space for copies'
      : info.why ? `not made: ${info.why}` : '';
    return [
      ['Clean-up', info.deletes ? `Claude Code deletes this ${info.deletes}` : ''],
      ['Copy', [copied, none].filter(Boolean).join(', ')],
    ];
  }

  const sizeText = (bytes) => (bytes < 1e6 ? `${Math.ceil(bytes / 1e3)} KB` : bytes < 1e9 ? `${Math.round(bytes / 1e6)} MB` : `${(bytes / 1e9).toFixed(1)} GB`);

  /** What Settings say, in sentences. */
  function overviewText({ days, from, file, paused, count, bytes, full, failed = 0, stuck = false }) {
    const age = `${days} ${days === 1 ? 'day' : 'days'}`;
    const text = [paused ? `Claude Code cannot read a settings file and deletes nothing until it is repaired: ${file}`
      : `Claude Code deletes a session ${age} after its last change (cleanupPeriodDays, ${
        { default: 'not set, so its default', user: 'from your settings', managed: 'from your organization', project: 'from a project' }[from]}). Switchboard does not change that`];
    text.push(count ? `${count} ${count === 1 ? 'copy uses' : 'copies use'} ${sizeText(bytes)}` : 'There is no copy yet');
    if (stuck) text.push('The limit is reached, and none of them may be deleted: each is of a pinned or open session, or the last one of its session');
    if (full) text.push(`${full} ${full === 1 ? 'session has' : 'sessions have'} no newest copy, because the space is full`);
    if (failed) text.push(`${failed} ${failed === 1 ? 'session has' : 'sessions have'} no newest copy for another reason, which Details in the menu of the session names`);
    return `${text.join('. ')}.`;
  }

  const api = { keepLines, overviewText, sizeText };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window === 'undefined') return;

  const nameOf = (session) => SessionChains.nameOf(session) || 'this session';

  async function ask(call, failed) {
    const answer = await call.catch((err) => ({ ok: false, error: err.message }));
    if (!answer.ok) await alertDialog(`${failed} ${answer.error}`);
    return answer.ok;
  }

  const toggle = (session) => ask(window.api.setKeepCopy(session.sessionId, !session.keepCopy), 'This was not changed.');

  async function putBack(session) {
    if (await ask(window.api.putSessionBack(session.sessionId), 'The session was not put back.')) {
      showQuickSwitchNote(`“${nameOf(session)}” is back. Claude Code can go on with it`);
    }
  }

  async function deleteCopy(session) {
    if (!await confirmDialog(`Delete the copy of “${nameOf(session)}”?\n\nClaude Code has deleted this session already. This is the last copy of it.`, { confirm: 'Delete', danger: true })) return;
    await ask(window.api.deleteSessionCopy(session.sessionId), 'The copy was not deleted.');
  }

  /** The menu of a session of which only the copy is left: nothing that needs its transcript with Claude Code. details: opens its details. */
  function items(session, details) {
    return [
      { label: 'Put back', icon: SidebarMenu.BACK_ICON, hint: 'for Claude Code', onClick: () => putBack(session) },
      { label: 'Rename…', icon: PICONS.pencil(14), onClick: () => askSessionName(sessionMap.get(session.sessionId) || session) },
      { label: session.starred ? 'Unpin' : 'Pin', icon: ICONS.pin(14), onClick: () => toggleSessionStar(session) },
      { sep: true },
      { label: 'Message history', icon: PICONS.messages(14), onClick: () => showJsonlViewer(session) },
      { label: 'Details', icon: SidebarMenu.DETAILS_ICON, onClick: details },
      { label: 'More', icon: PICONS.dots(14), submenu: [
        { label: 'Labels…', icon: SidebarMenu.LABEL_ICON, onClick: () => window.SessionLabels.open(session) },
        { sep: true },
        { label: 'Copy session ID', onClick: () => copyText(session.sessionId) },
      ] },
      { sep: true },
      { label: session.archived ? 'Unarchive' : 'Archive', icon: ICONS.archive(14), onClick: () => toggleArchiveSession(session) },
      { label: 'Delete copy…', danger: true, onClick: () => deleteCopy(session) },
    ];
  }

  /** The mark in its row. A click on it is one on the row, which opens the copy. */
  const mark = (session) => (session.onlyCopy
    ? buildMark('session-copy', 'Only the copy is left: Claude Code has deleted this session. Click to read it', ICONS.copy(12)) : null);

  /** Under the setting for the space of the copies. */
  async function showOverview(line) {
    const answer = await window.api.sessionKeepOverview().catch((err) => ({ ok: false, error: err.message }));
    line.textContent = answer.ok === false ? `The copies could not be looked at: ${answer.error}` : overviewText(answer);
  }

  window.SessionKeep = { ...api, toggle, items, mark, showOverview };
})();
