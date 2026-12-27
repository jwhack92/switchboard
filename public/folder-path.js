// folder-path.js: the path over the folder list as a field, to type or paste one.
//
// It opens with a click on the empty part of the path, with Ctrl+L, and from the
// menu of the folder. Enter goes there, Escape leaves it. A path that leads to
// nothing is said under the field, which stays.
(function (root) {
  /**
   * pathEl: the breadcrumb, whose place the field takes. noteEl: an empty element for what is wrong.
   * folder(): the folder on screen. go(path): opens it, and answers what is wrong or null. leave(): the
   * keyboard goes back to the list.
   */
  function createPathField({ pathEl, noteEl, folder, go, leave, platform, document = root.document }) {
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'folder-path-field';
    input.spellcheck = false;
    input.autocomplete = 'off';
    input.setAttribute('aria-label', 'Path of a folder or file');
    let isOpen = false;
    let turn = 0;

    function say(text) {
      noteEl.textContent = text;
      noteEl.style.display = text ? '' : 'none';
      input.setAttribute('aria-invalid', String(!!text));
    }

    function open() {
      if (!isOpen) {
        isOpen = true;
        pathEl.style.display = 'none';
        pathEl.parentElement.insertBefore(input, pathEl);
        input.value = folder();
      }
      input.focus();
      input.select?.();
    }

    function close() {
      if (!isOpen) return;
      isOpen = false;
      turn++;
      input.remove();
      pathEl.style.display = '';
      say('');
    }

    async function enter() {
      const path = root.FileBrowser.typedPath(input.value, folder(), platform);
      if (!path) { close(); leave(); return; }
      const mine = ++turn;
      const problem = await go(path);
      // Closed or typed again meanwhile. What was opened has closed it.
      if (mine === turn && problem) say(problem);
    }

    input.addEventListener('input', () => { turn++; say(''); });
    input.addEventListener('keydown', (e) => {
      // The keys of the list and of the panel are none here.
      e.stopPropagation();
      if (e.isComposing) return;
      if (e.key === 'Enter') { e.preventDefault(); enter(); }
      if (e.key === 'Escape') { e.preventDefault(); close(); leave(); }
    });
    // Another window in front is no answer; a click elsewhere is. A path that was refused stays with why.
    input.addEventListener('blur', () => { if (document.hasFocus?.() !== false && !noteEl.textContent) close(); });
    // The empty part of the path, not one of its folders.
    pathEl.addEventListener('click', (e) => { if (e.target === pathEl) open(); });
    say('');

    return { open, close };
  }

  const api = { createPathField };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FolderPath = api;
})(typeof window !== 'undefined' ? window : globalThis);
