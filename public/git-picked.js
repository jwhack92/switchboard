// git-picked.js: several files of the list in the Changes view (git-changes-view.js)
// at once, and the menu of a file.
//
//   createGitPicked({ list, listed, items })
//     .el             the line above the list: how many, and a button for each action
//     .paint()        after the list was drawn: the marks, and without files that are gone
//
// Ctrl+click (Cmd on a Mac) or Ctrl+Space adds a file or takes it out, Shift+click and
// Shift with the arrow keys select up to a file, Ctrl+A all, Escape none. A plain click
// shows the file as before, and ends the selection. A file in a folder that is closed is
// not on screen and not selected with others.
//
// A row is a button that is pressed for the file on screen, so that it is selected as
// well is said in its description.

/** items(changes): the rows of showContextMenu for these files. */
function createGitPicked({ list, listed, items, onDiscard }) {
  const picked = new Set(); // paths
  let anchor = null;        // where Shift begins

  const el = gitEl('div', 'gd-picked');
  const count = gitEl('span', 'gd-picked-count');
  count.setAttribute('role', 'status');
  const discard = gitButton('gd-btn', 'Discard…', 'Take back what was changed in the selected files');
  const clear = gitButton('gd-btn', 'Clear', 'Select no file (Escape)');
  discard.setAttribute('aria-label', 'Discard the changes of the selected files');
  clear.setAttribute('aria-label', 'Clear the selection');
  discard.onclick = () => onDiscard(changes());
  clear.onclick = () => { none(); rowsOf()[0]?.focus({ preventScroll: true }); };
  el.append(count, discard, clear);
  el.hidden = true;

  const rowsOf = () => [...list.querySelectorAll('.git-file-row')];
  const changes = () => listed().filter((change) => picked.has(change.path));

  function paint() {
    const there = new Set(listed().map((change) => change.path));
    for (const path of [...picked]) if (!there.has(path)) picked.delete(path);
    for (const row of rowsOf()) {
      const on = picked.has(row._path);
      row.classList.toggle('picked', on);
      if (on) row.setAttribute('aria-description', 'Selected'); else row.removeAttribute('aria-description');
    }
    const text = picked.size ? `${picked.size} selected` : '';
    if (count.textContent !== text) count.textContent = text;
    el.hidden = !picked.size;
  }

  function none() {
    picked.clear();
    anchor = null;
    paint();
  }

  function toggle(row) {
    if (picked.has(row._path)) picked.delete(row._path); else picked.add(row._path);
    anchor = row._path;
    paint();
  }

  function upTo(row, from) {
    const rows = rowsOf();
    if (!rows.some((one) => one._path === anchor)) anchor = null; // committed, or in a folder that was closed
    anchor ??= from?._path || row._path;
    const [a, b] = [rows.findIndex((one) => one._path === anchor), rows.indexOf(row)];
    picked.clear();
    for (const one of rows.slice(Math.min(a, b), Math.max(a, b) + 1)) picked.add(one._path);
    paint();
  }

  // Before the row itself: it would show the file.
  list.addEventListener('click', (e) => {
    const row = e.target.closest('.git-file-row');
    if (!row) return;
    const adds = e.ctrlKey || e.metaKey;
    if (!adds && !e.shiftKey) { if (picked.size) none(); return; }
    e.preventDefault();
    e.stopPropagation();
    if (e.shiftKey) upTo(row, list.querySelector('.git-file-row.selected')); else toggle(row);
    row.focus({ preventScroll: true });
  }, true);

  list.addEventListener('keydown', (e) => {
    const row = e.target.closest?.('.git-file-row');
    if (e.altKey) return;
    const command = e.ctrlKey || e.metaKey;
    const act = () => {
      if (e.key === 'Escape' && picked.size) return none();
      if (command && e.key === 'a') { for (const one of rowsOf()) picked.add(one._path); return paint(); }
      if (command && e.key === ' ' && row) return e.repeat || toggle(row);
      if (row && e.shiftKey && !command && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        const rows = rowsOf();
        const next = rows[rows.indexOf(row) + (e.key === 'ArrowDown' ? 1 : -1)];
        if (!next) return true;
        upTo(next, row);
        next.focus({ preventScroll: true });
        gitShowInList(list, next);
        return true;
      }
      return false;
    };
    if (act() === false) return;
    e.preventDefault();
    e.stopPropagation();
  }, true);

  function menu(change, position) {
    showContextMenu(items(picked.has(change.path) ? changes() : [change]), position);
  }

  list.addEventListener('contextmenu', (e) => {
    const row = e.target.closest('.git-file-row');
    const change = row && listed().find((one) => one.path === row._path);
    if (!change) return;
    e.preventDefault();
    e.stopPropagation();
    // With the key it comes without a place of its own.
    menu(change, e.button === 2 ? { x: e.clientX, y: e.clientY } : { anchor: row });
  });

  return {
    el,
    paint,
  };
}

if (typeof module !== 'undefined' && module.exports) module.exports = { createGitPicked };
