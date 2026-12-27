// The keyboard in a menu that opens at a button or under the pointer: the menu
// of every "…" button and right-click (projects-view.js showContextMenu) and
// the one of the + button (dialogs.js showNewSessionPopover).
//
//   const keys = holdMenuKeys(menu, { items, close, menus });
//   keys.release();          when the menu is off the page
//   keys.enter(item);        opens its submenu, with the keyboard in it
//
//   items  selector of what can be chosen
//   close  closes the menu, all of it; it calls release()
//   menus  the menu and the submenus that are open now, for a menu that has some
//
// Up and Down go round, Home and End to the ends, Enter and Space choose, Right
// opens a submenu and Left closes it, Escape closes the menu on top, Tab all.
// In a grid (.ctx-dots) the arrows go as it looks, and Left closes from its first column.
// So does a shortcut, or another window, that goes on to something else.
// Letters go to the next item that begins with them, and to nobody behind the menu.
// An item with a submenu has _openSub and _closeSub, and _sub while it is open.
//
// Depends on globals: topLayer, isTopLayer, mayTakeKeyboard, noteLayer (dialog-keys.js); when a menu closes: ignoreHeldKey (quick-switcher.js),
// restoreFocusAfterAppDialog (dialogs.js); and activeSessionId (app.js).

function holdMenuKeys(menu, { items, close, menus = () => [menu] }) {
  const previous = document.activeElement;
  const sessionNow = () => (typeof activeSessionId === 'undefined' ? null : activeSessionId);
  const session = sessionNow();
  let last = menu;
  const LETTERS_MS = 800; // a longer pause begins a new word
  let typed = { text: '', at: 0 };

  const itemsOf = (one) => [...one.querySelectorAll(items)].filter((el) => !el.disabled && el.getAttribute('aria-disabled') !== 'true');

  function dress(one) {
    one.tabIndex = -1;
    one.setAttribute('role', 'menu');
    for (const el of one.querySelectorAll(items)) {
      el.tabIndex = -1;
      if (!el.getAttribute('role')) el.setAttribute('role', 'menuitem'); // one with a tick or a dot has its own
    }
  }

  function choose(el, shift) {
    // The next menu, or a question, may open with its focus on an answer.
    ignoreHeldKey();
    if (el._openSub) enter(el);
    else if (shift && el._press) el._press(true);
    else el.click();
  }

  function enter(el) {
    el._openSub();
    dress(el._sub);
    itemsOf(el._sub)[0]?.focus();
  }

  /** Closes the submenu that has the keyboard. False when it is the menu itself. */
  function leave() {
    const inside = menus().find((one) => one.contains(document.activeElement));
    const opener = menus().flatMap((one) => [...one.querySelectorAll(items)]).find((el) => el._sub && el._sub === inside);
    if (!opener) return false;
    opener.focus();
    opener._closeSub();
    return true;
  }

  /** Names of folders and sessions have accents, on a Mac apart from their letter, and not every keyboard has them. */
  const plain = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const nameOf = (el) => plain((el.querySelector('.ctx-label') || el).textContent.trim());
  const typedSoFar = (e) => (e.timeStamp - typed.at < LETTERS_MS ? typed.text : '');
  /** Space chooses, but not in the middle of a name that is typed: "mark as". */
  const isInWord = (e, all) => e.key === ' ' && typedSoFar(e) !== '' && all.some((el) => nameOf(el).startsWith(`${typedSoFar(e)} `));

  /** One letter again and again goes from one item with it to the next. */
  function toLetters(e, all, i) {
    const letter = plain(e.key);
    if (!letter) return; // a sign that only belongs to the letter before it
    const text = typedSoFar(e) + letter;
    typed = { text, at: e.timeStamp };
    const wanted = [...text].every((one) => one === text[0]) ? text[0] : text;
    const from = i + (wanted.length === 1 ? 1 : 0); // while a word is typed, the item it has led to stays
    [...all.slice(Math.max(from, 0)), ...all.slice(0, Math.max(from, 0))].find((el) => nameOf(el).startsWith(wanted))?.focus();
  }

  /** Where an arrow leads in a grid, or null: there the key does what it does in a list. */
  function inGrid(at, e) {
    const cells = [...(at?.closest?.('.ctx-dots')?.children || [])];
    if (!cells.length) return null;
    const columns = getComputedStyle(at.parentNode).gridTemplateColumns.split(' ').length;
    const i = cells.indexOf(at);
    if (e.key === 'ArrowRight') return cells[(i + 1) % cells.length];
    if (e.key === 'ArrowLeft') return i % columns ? cells[i - 1] : null;
    const isDown = e.key === 'ArrowDown';
    if (!isDown && e.key !== 'ArrowUp') return null;
    const next = cells[i + (isDown ? columns : -columns)];
    if (next) return next;
    // Out of it, to what stands above or below.
    const all = itemsOf(at.closest('[role="menu"]'));
    return all[(all.indexOf(cells[isDown ? cells.length - 1 : 0]) + (isDown ? 1 : -1) + all.length) % all.length];
  }

  // On the document and before anybody else: the page behind has shortcuts,
  // and the dialog or view under the menu an Escape of its own.
  function onKey(e) {
    if (over?.isConnected) return;
    if (!onTop()) { close(); return; } // something has opened over it, and the key is for that
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const at = document.activeElement;
    const now = menus().find((one) => one.contains(at)) || menu;
    const all = itemsOf(now);
    const i = all.indexOf(at);
    const go = (n) => all[(n + all.length) % all.length]?.focus();
    const isLetter = [...e.key].length === 1 && (e.key !== ' ' || isInWord(e, all));
    const cell = inGrid(at, e);
    if (isLetter) toLetters(e, all, i);
    else if (cell) cell.focus();
    else if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i < 0 ? -1 : i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(-1);
    else if (e.key === 'ArrowRight') { if (i >= 0 && at._openSub) enter(at); }
    else if (e.key === 'ArrowLeft') leave();
    // The Enter that opened the menu may still be down.
    else if (e.key === 'Enter' || e.key === ' ') { if (!e.repeat && i >= 0) choose(at, e.shiftKey); }
    else if (e.key === 'Escape') { if (!leave()) close(); }
    else if (e.key === 'Tab') close();
    else return; // also a dead key: the letter with its accent comes next
    if (!isLetter) typed = { text: '', at: 0 }; // the next one begins a new word
    e.preventDefault();
    e.stopPropagation();
  }

  // A repaint of the sidebar gives the keyboard to the terminal, which is no
  // reason to go. The terminal of another session is, and so is whatever has
  // opened over the menu: its keys would all end here.
  function onFocusIn(e) {
    if (over?.isConnected) return;
    if (menus().some((one) => one.contains(e.target))) { last = e.target; return; }
    const top = onTop();
    if (!top || (sessionNow() !== session && e.target.closest?.('#terminals'))) close();
    else if (mayTakeKeyboard(top)) take();
  }
  // A message that was there first lies over the menu and has the keyboard. The menu gets it afterwards.
  const over = isTopLayer(menu) ? null : topLayer();
  const onTop = () => menus().find(isTopLayer); // dialog-keys.js
  const take = () => (last.isConnected ? last : menu).focus({ preventScroll: true });

  dress(menu);
  noteLayer(menu, take, previous);
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('focusin', onFocusIn, true);
  // Opened with a key, its first item; opened with the mouse, the menu itself.
  const withKey = previous && previous !== document.body && previous.matches('button:focus-visible, [role="button"]:focus-visible');
  ((withKey && itemsOf(menu)[0]) || menu).focus({ preventScroll: true });

  let held = true;
  /** Called with the menu already gone: the focus went with it, unless the user has put it elsewhere. */
  function release({ focus = true } = {}) {
    if (!held) return;
    held = false;
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('focusin', onFocusIn, true);
    if (!focus || (document.activeElement && document.activeElement !== document.body)) return;
    ignoreHeldKey();
    // Back to the button, also beside a terminal: another item may be next. The header of a
    // terminal hides its button when another window takes the session.
    if (withKey && previous.isConnected && previous.getClientRects().length) previous.focus({ preventScroll: true });
    else restoreFocusAfterAppDialog(previous);
  }

  return { release, enter };
}

/**
 * e: the press on the button a menu had opened at, which has closed the menu. The click
 * that follows would open it again, and the button would take the keyboard.
 */
function onlyCloses(e) {
  e.preventDefault();
  const done = () => {
    window.removeEventListener('click', onClick, true);
    window.removeEventListener('pointerdown', done, true);
  };
  function onClick(click) {
    done();
    if (!click.detail) return; // of a key: the button was let go of somewhere else
    click.preventDefault();
    click.stopImmediatePropagation();
  }
  window.addEventListener('click', onClick, true);
  window.addEventListener('pointerdown', done, true);
}

if (typeof module !== 'undefined' && module.exports) module.exports = { holdMenuKeys, onlyCloses };
