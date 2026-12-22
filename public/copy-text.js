// --- Copy, and say when it did not work --------------------------------------
//
// copyText(text) puts text on the clipboard through the main process. A copy
// that fails shows a short note; without it the next paste gives the old text
// and nothing says why. Resolves true or false and never rejects, so a menu
// row can call it and forget it.

let copyNoteTimer = 0;

async function copyText(text) {
  try {
    await window.api.writeClipboard(text);
    return true;
  } catch {
    showCopyNote('Not copied: the clipboard could not be written. Try again.');
    return false;
  }
}

/** A note, not a dialog: the terminal keeps the keyboard. */
function showCopyNote(message) {
  document.querySelector('.copy-note')?.remove();
  const note = document.createElement('div');
  note.className = 'copy-note';
  note.setAttribute('role', 'alert');
  note.textContent = message;
  document.body.appendChild(note);
  clearTimeout(copyNoteTimer);
  copyNoteTimer = setTimeout(() => note.remove(), 4000);
}
