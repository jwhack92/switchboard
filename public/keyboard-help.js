// The dialog "Keyboard shortcuts": the list of keyboard-keys.js by place, with a
// filter. Ctrl+Shift+H (Cmd on a Mac) opens and closes it, and so do Global
// Settings, the quick switcher and the page before the first session.
//
// Why this key: xterm.js sends nothing for Ctrl+Shift and a letter, so no
// program in a terminal can want it. F1 is a key of htop and mc, and Ctrl+Shift+/
// is Ctrl+_ (undo) on a German keyboard.
//
// Depends on globals: ignoreHeldKey (quick-switcher.js),
// restoreFocusAfterAppDialog (dialogs.js), KeyboardKeys (keyboard-keys.js)
(function () {
  let shown = null; // { close } while it is on screen

  const make = (tag, className, text, parent) => {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text) el.textContent = text;
    if (parent) parent.append(el);
    return el;
  };

  /** Text with `keys` as <kbd> and without the ** of the README. */
  function fillText(el, text) {
    text.split('`').forEach((part, i) => {
      if (i % 2) make('kbd', '', part, el);
      else if (part) el.append(part.replace(/\*\*/g, ''));
    });
    return el;
  }

  function open() {
    if (shown) return;
    const previous = document.activeElement;
    const groups = window.KeyboardKeys.keysFor(window.api.platform);
    // modal-overlay: one of the classes by which the app knows a dialog.
    const overlay = make('div', 'modal-overlay keys-overlay');
    const box = make('div', 'keys-box', '', overlay);
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', 'Keyboard shortcuts');
    const head = make('div', 'keys-head', '', box);
    make('h3', 'keys-title', 'Keyboard shortcuts', head);
    const closeBtn = make('button', 'keys-close', 'Close', head);
    closeBtn.type = 'button';
    const input = make('input', 'keys-filter', '', box);
    input.type = 'text';
    input.spellcheck = false;
    input.placeholder = 'Filter by key, action or place';
    input.setAttribute('aria-label', 'Filter the keyboard shortcuts');
    const list = make('div', 'keys-list', '', box);
    list.tabIndex = 0; // the arrow keys scroll it
    list.setAttribute('role', 'region');
    list.setAttribute('aria-label', 'Keys');
    const note = make('div', 'keys-note', '', box);
    note.setAttribute('role', 'status');

    function render() {
      const found = window.KeyboardKeys.findKeys(groups, input.value);
      list.replaceChildren(...found.map(({ place, keys }, i) => {
        const section = make('section', 'keys-group');
        const title = make('h4', 'keys-place', place, section);
        title.id = `keys-place-${i}`;
        const table = make('table', '', '', section);
        table.setAttribute('aria-labelledby', title.id);
        for (const { key, what, where } of keys) {
          const row = make('tr', '', '', table);
          fillText(make('th', 'keys-key', '', row), key).scope = 'row';
          const text = make('td', '', '', row);
          fillText(make('div', 'keys-what', '', text), what);
          if (where !== place) make('div', 'keys-where', where, text);
        }
        return section;
      }));
      list.scrollTop = 0;
      const count = found.reduce((sum, group) => sum + group.keys.length, 0);
      note.textContent = !count ? 'No key matches' : input.value.trim() ? `${count} found` : 'Esc closes this list';
    }

    function close() {
      if (!shown) return;
      shown = null;
      document.removeEventListener('focusin', onFocusIn, true);
      overlay.remove();
      restoreFocusAfterAppDialog(previous);
    }

    // A session that finishes opening behind the list takes the focus: the next
    // letters would go to its program. A dialog of its own may have it.
    let last = input;
    function onFocusIn(e) {
      if (box.contains(e.target)) last = e.target;
      else if (!e.target.closest?.('[class*="overlay"]')) last.focus();
    }

    const stops = [closeBtn, input, list];
    overlay.addEventListener('keydown', (e) => {
      // Nothing pressed here is a shortcut of the page underneath.
      e.stopPropagation();
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape' || isKey(e)) {
        e.preventDefault();
        // Held, it would go on into the session: Escape interrupts it.
        if (!e.repeat) { ignoreHeldKey(); close(); }
      } else if (e.key === 'Tab') {
        e.preventDefault();
        const at = stops.indexOf(document.activeElement);
        stops[(at + (e.shiftKey ? -1 : 1) + stops.length) % stops.length].focus();
      }
    });
    let pressed = false;
    overlay.addEventListener('mousedown', (e) => { pressed = e.target === overlay; if (pressed) e.preventDefault(); });
    overlay.addEventListener('click', (e) => { if (pressed && e.target === overlay) close(); });
    closeBtn.addEventListener('click', () => { ignoreHeldKey(); close(); });
    input.addEventListener('input', render);

    shown = { close };
    document.body.append(overlay);
    document.addEventListener('focusin', onFocusIn, true);
    render();
    input.focus();
  }

  const isKey = (e) => e.code === 'KeyH' && e.shiftKey && !e.altKey && (window.api.platform === 'darwin' ? e.metaKey : e.ctrlKey);

  window.KeyboardHelp = { open };
})();
