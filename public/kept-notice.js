// The line in the status bar about sessions that go on without Switchboard, when
// something is wrong with that. Main says what and when (kept-notice.js in the root).
(function () {
  const key = 'kept-sessions';

  async function endOlder(count) {
    const question = `${count === 1 ? 'This session is' : `These ${count} sessions are`} stopped, with what ${count === 1 ? 'it works' : 'they work'} on. The conversations stay in the list and can be resumed.`;
    const sure = await confirmDialog(question, { title: 'End the sessions of the older version?', confirm: 'End them', danger: true });
    if (sure) await window.api.endOlderSessions(); // then main says that nothing is wrong any more
    else show(await window.api.getKeptNotice());
  }

  function show(notice) {
    if (!notice) { clearStatusNote(key); return; }
    const { text, older, isError, ms } = notice;
    showStatusNote({ key, text, error: isError, ms, action: older ? { label: 'End them\u2026', run: () => endOlder(older) } : null });
  }

  window.api.onKeptNotice(show);
  window.api.getKeptNotice().then((notice) => { if (notice) show(notice); });
}());
