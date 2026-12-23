// The line in the status bar about sessions that go on without Switchboard, when
// something is wrong with that. Main says what and when (kept-notice.js in the root).
(function () {
  const key = 'kept-sessions';

  async function endOlder(count) {
    const title = `Stop ${count === 1 ? 'the session' : `${count} sessions`} of the older version?`;
    const sure = await confirmDialog(StopWords.cutOff(count), { title, confirm: 'Stop', danger: true });
    if (sure) await window.api.endOlderSessions(); // then main says that nothing is wrong any more
    else show(await window.api.getKeptNotice());
  }

  function show(notice) {
    if (!notice) { clearStatusNote(key); return; }
    const { text, older, isError, ms } = notice;
    showStatusNote({ key, text, error: isError, ms, action: older ? { label: 'Stop them\u2026', run: () => endOlder(older) } : null });
  }

  window.api.onKeptNotice(show);
  window.api.getKeptNotice().then((notice) => { if (notice) show(notice); });
}());
