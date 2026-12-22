// session-memory.js: the memory of all running sessions together, beside
// "Processes" in the status bar, and a hint when the computer has little left.
//
// Main sends it every 30 s while this window can be seen (process-view.js in the
// root). Which session uses how much is said by the process view.
//
// Depends on globals: formatProcessMemory (process-view.js)

(function () {
  const button = document.getElementById('process-view-btn');
  const total = document.createElement('span');
  total.id = 'session-memory';
  total.hidden = true;
  // There from the start: a screen reader only reads out what is put into a region it knows.
  const hint = document.createElement('span');
  hint.id = 'session-memory-low';
  hint.setAttribute('role', 'status');
  button.after(total, hint);

  function show(memory) {
    const known = !!memory && memory.bytes !== null;
    total.hidden = !known;
    if (known) {
      total.textContent = formatProcessMemory(memory.bytes);
      total.title = `Memory of ${memory.sessions === 1 ? 'the running session' : `all ${memory.sessions} running sessions together`}, in ${memory.processes === 1 ? '1 process' : `${memory.processes} processes`}. `
        + 'Memory that processes share is counted in each of them.';
      total.setAttribute('aria-label', `Memory of all sessions: ${total.textContent}`);
      total.setAttribute('role', 'img');
    }
    const low = memory && memory.low;
    // Written only when it comes or goes: each change of its text is read out.
    if (!low) hint.textContent = '';
    else if (!hint.textContent) hint.textContent = 'Little memory left';
    hint.title = low ? `This computer has ${formatProcessMemory(low.freeBytes)} of ${formatProcessMemory(low.totalBytes)} free. "Processes" shows which session uses how much.` : '';
  }

  const tell = () => window.api.watchSessionMemory(document.hidden ? 'hidden' : 'visible').then((memory) => { if (memory) show(memory); }, () => {});
  window.api.onSessionMemory(show);
  document.addEventListener('visibilitychange', tell);
  tell();
})();
