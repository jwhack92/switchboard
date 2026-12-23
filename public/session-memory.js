// session-memory.js: the memory of all running sessions together, beside
// "Processes" in the status bar, and a hint when the computer has little memory
// or a disk little space left, with the session that uses the most of it.
//
// Main sends it every 30 s while this window can be seen (process-view.js in the
// root). Which session uses how much is said by the process view.
//
// Depends on globals: formatProcessMemory (process-view.js), FileBrowser (file-browser.js),
// sessionFilesName (session-files.js), recycleBin (session-delete.js)

(function () {
  const button = document.getElementById('process-view-btn');
  const total = document.createElement('span');
  total.id = 'session-memory';
  total.hidden = true;
  // There from the start: a screen reader only reads out what is put into a region it knows.
  const makeHint = (id) => {
    const el = document.createElement('span');
    el.id = id;
    el.className = 'status-low';
    el.setAttribute('role', 'status');
    return el;
  };
  const hint = makeHint('session-memory-low');
  const diskHint = makeHint('session-disk-low');
  button.after(total);
  document.getElementById('bar-can-wait').after(hint, diskHint); // they say that something is wrong, and stay when the buttons go

  // Written only when it says something else: each change of its text is read out. The numbers are in the title.
  // Without text it is empty, and the stylesheet hides it. who: left out in a narrow window, where the title has it still.
  function say(el, text, who, title) {
    if (!text && el.textContent) el.textContent = '';
    if (el.textContent !== text + who) {
      const more = document.createElement('span');
      more.className = 'status-low-who';
      more.textContent = who;
      el.replaceChildren(document.createTextNode(text), more);
    }
    el.title = title;
  }

  function showMemoryLow(low) {
    if (!low) { say(hint, '', '', ''); return; }
    const free = `This computer has ${formatProcessMemory(low.freeBytes)} of ${formatProcessMemory(low.totalBytes)} free.`;
    const name = low.most && sessionFilesName(low.most.sessionId);
    say(hint, 'Low memory', name ? `: “${name}” uses the most` : '',
      `${free}${name ? ` Of the sessions here “${name}” uses the most: ${formatProcessMemory(low.most.bytes)}.` : ''} "Processes" shows all of them, and can stop one.`);
  }

  function showDiskLow(disk) {
    if (!disk) { say(diskHint, '', '', ''); return; }
    const size = FileBrowser.formatBytes;
    const where = disk.drive ? `on ${disk.drive}` : 'on the disk';
    const { transcripts } = disk;
    const name = transcripts?.most && sessionFilesName(transcripts.most.sessionId);
    say(diskHint, `${disk.drive || 'Disk'} nearly full`, name ? `: “${name}” takes the most` : '',
      `${size(disk.freeBytes)} of ${size(disk.totalBytes)} are free ${where}.`
      + (name ? ` The conversations of all sessions take ${size(transcripts.bytes)}, “${name}” the most: ${size(transcripts.most.bytes)}. An archived session can be deleted in its menu. Its space is free once the ${recycleBin()} is emptied.` : ''));
  }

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
    showMemoryLow(memory?.low);
    showDiskLow(memory?.disk);
  }

  const tell = () => window.api.watchSessionMemory(document.hidden ? 'hidden' : 'visible').then((memory) => { if (memory) show(memory); }, () => {});
  window.api.onSessionMemory(show);
  document.addEventListener('visibilitychange', tell);
  tell();
})();
