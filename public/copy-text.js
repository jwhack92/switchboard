// --- Copy, and say when it did not work --------------------------------------
//
// copyText(text) puts text on the clipboard through the main process. A copy
// that fails shows a short note; without it the next paste gives the old text
// and nothing says why. Resolves true or false and never rejects, so a menu
// row can call it and forget it.

let copyNoteTimer = 0;
let copyNoteKept = null;

async function copyText(text) {
  try {
    await window.api.writeClipboard(text);
    return true;
  } catch {
    showCopyNote('Not copied: the clipboard could not be written. Try again.');
    return false;
  }
}

/** Opens an address in the browser of the system. As copyText: a failure is said, with the address to type, and it never rejects. */
async function openWebPage(url) {
  try {
    await window.api.openExternal(url);
    return true;
  } catch {
    showCopyNote(`The browser did not open. The address is ${url}`);
    return false;
  }
}

/** How long a line stays that goes by itself: as long as it takes to notice and read it. */
function noteTime(text) {
  return Math.max(4000, 2000 + String(text).length * 70);
}

/**
 * A note, not a dialog: the terminal keeps the keyboard. isKept: it says what the user still has to do.
 * Once its time is over it waits until somebody is there, and goes a moment after that.
 */
function showCopyNote(message, { isKept = false } = {}) {
  document.querySelector('.copy-note')?.remove();
  copyNoteKept?.abort();
  const note = document.createElement('div');
  note.className = 'copy-note';
  note.setAttribute('role', 'alert');
  note.textContent = globalThis.plainWords?.(message).text ?? message;
  document.body.appendChild(note);
  clearTimeout(copyNoteTimer);
  const goAfter = (ms, then) => { copyNoteTimer = setTimeout(then, ms); };
  if (!isKept) { goAfter(noteTime(note.textContent), () => note.remove()); return; }
  const { signal } = copyNoteKept = new AbortController();
  goAfter(noteTime(note.textContent), () => {
    const isBack = () => { copyNoteKept.abort(); goAfter(4000, () => note.remove()); };
    for (const kind of ['pointermove', 'pointerdown', 'keydown', 'wheel']) window.addEventListener(kind, isBack, { capture: true, passive: true, signal });
  });
}
