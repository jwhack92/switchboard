// history-jump.js: ways through a long message history (jsonl-viewer.js): keys
// to the user's own messages, a list of them, and a button to the newest.
//
// The page has the newest part first. A jump past it reads on until there is
// an earlier message of the user, and the list reads all while it is open.
//
// Depends on globals: jsonlViewer, jsonlViewerBody (app.js), historyPage
// (jsonl-viewer.js), historyFind (history-find.js), history-page.js,
// history-read.js, history-text.js, holdDialogKeys (dialog-keys.js).

const HISTORY_JUMP_TOP = 6; // px above a message that was jumped to

/**
 * A small box below a button of the header. fill(box) makes what is in it each
 * time it opens and answers what gets the keyboard; closed() runs after it.
 * With a button that is not on screen the keyboard goes back to "…" (history-more.js),
 * whose own click opens the menu: it only opens the boxes that its entries name.
 */
function createHistoryPanel(button, name, fill, closed = () => {}) {
  const box = document.createElement('div');
  box.className = 'history-panel';
  box.hidden = true;
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', name);
  document.getElementById('jsonl-viewer').append(box);
  const isMenu = button.id === 'history-more-btn';
  const mark = (isOpen) => { if (!isMenu) button.setAttribute('aria-expanded', String(isOpen)); };
  if (!isMenu) button.setAttribute('aria-haspopup', 'dialog');
  mark(false);

  const outside = (e) => { if (!box.contains(e.target) && !button.contains(e.target)) panel.close({ focus: false }); };
  let keys = null;
  const panel = {
    box,
    isOpen: () => !box.hidden,
    open() {
      historyFind.close({ focus: false }); // it has the same place
      box.style.top = `${document.getElementById('jsonl-viewer-header').offsetHeight + 3}px`; // two lines high where it is narrow
      box.hidden = false;
      mark(true);
      document.addEventListener('pointerdown', outside, true);
      document.addEventListener('focusin', outside);
      keys = holdDialogKeys(box, { box, modal: false }); // dialog-keys.js
      fill(box)?.focus();
    },
    close({ focus = true } = {}) {
      if (box.hidden) return;
      box.hidden = true;
      mark(false);
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside);
      keys.release({ focus: false });
      if (focus) (button.hidden ? document.getElementById('history-more-btn') : button).focus();
      closed();
      box.replaceChildren();
    },
  };
  box.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    panel.close();
  });
  if (!isMenu) {
    button.addEventListener('mousedown', (e) => e.preventDefault()); // the selection stays
    button.addEventListener('click', () => (panel.isOpen() ? panel.close() : panel.open()));
  }
  createHistoryPanel.all.push(panel);
  return panel;
}
createHistoryPanel.all = [];
/** Also ends a jump that still waits: it would come in between, and hold on to a history that was left. */
function closeHistoryPanels() {
  for (const panel of createHistoryPanel.all) panel.close({ focus: false });
  historyJump.forget();
}

const historyJump = (() => {
  if (typeof document === 'undefined') return null;
  const body = document.getElementById('jsonl-viewer-body');
  const newest = document.getElementById('history-newest-btn');
  const mineButton = document.getElementById('history-mine-btn');
  const mac = /mac/i.test(navigator.platform);
  mineButton.title = `Go to a message you wrote. ${mac ? 'Option' : 'Alt'}+Up and ${mac ? 'Option' : 'Alt'}+Down go to the one before and after`;

  let seeking = null;  // { page, select }: a jump that waits for earlier messages
  let from = null;     // where a selection with the keys began
  let landed = null;   // the message jumped to, until the user scrolls
  let shown = null;    // while the list is open: { page, list, note, items: Map of message -> button }

  const mine = () => [...body.querySelectorAll('.jsonl-mine')];
  const isAfter = (a, b) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

  /** The message to go on from: the one with the keyboard while it is in view, else the first in view. */
  function here() {
    const view = body.getBoundingClientRect();
    const held = document.activeElement?.closest?.('.jsonl-mine');
    if (held && body.contains(held)) {
      // What is above it can get its real height only later, and push it out of the view.
      if (held === landed) return { el: held, reached: true };
      const at = held.getBoundingClientRect();
      if (at.bottom > view.top && at.top < view.bottom) return { el: held, reached: true };
    }
    const el = historyFirstInView();
    return el && { el, reached: el.getBoundingClientRect().top >= view.top && el.getBoundingClientRect().top <= view.top + HISTORY_JUMP_TOP + 2 };
  }

  function show(el, select) {
    if (select) {
      const start = from && from.isConnected && historySelection() ? from : here()?.el || el;
      from = start;
      const [first, last] = isAfter(start, el) ? [start, el] : [el, start];
      getSelection().setBaseAndExtent(first, 0, last, last.childNodes.length);
    } else {
      from = null;
    }
    landed = el;
    historyGoTo({ entry: el, from: HISTORY_JUMP_TOP });
    el.focus({ preventScroll: true });
    // What came into view may have another height than was reckoned with.
    requestAnimationFrame(() => { if (document.activeElement === el) historyGoTo({ entry: el, from: HISTORY_JUMP_TOP }); });
  }

  function jump(by, select) {
    const at = here();
    if (!at) return;
    seeking = null;
    const list = mine();
    const target = by > 0
      ? list.find((el) => (el === at.el ? !at.reached && el.getBoundingClientRect().top > body.getBoundingClientRect().top : isAfter(at.el, el)))
      : list.findLast((el) => (el === at.el ? !at.reached : isAfter(el, at.el)));
    if (target) { show(target, select); return; }
    if (historyPage && (by < 0 ? historyPage.loading : historyPage.behind)) {
      historySay(by < 0 ? 'Loading earlier messages\u2026' : 'Loading later messages\u2026');
      seeking = { page: historyPage, select, by, at: at.el };
      historyPage.readOn();
      return;
    }
    historySay(by < 0 ? 'There is no earlier message of yours' : 'There is no later message of yours');
  }

  /** Whether earlier messages are wanted, or later ones (jsonl-viewer.js reads on while they are). */
  const needs = (page, later = false) => (seeking?.page === page && later === seeking.by > 0) || (shown?.page === page);

  /** A part of the history has been written above the rest. */
  function written(page) {
    if (page !== historyPage) return;
    if (seeking && seeking.page === page) {
      const { select, by, at } = seeking;
      const target = by < 0 ? mine().findLast((el) => isAfter(el, at)) : mine().find((el) => isAfter(at, el));
      const isOver = by < 0 ? !page.loading : !page.behind;
      if (target || isOver) seeking = null;
      if (target) show(target, select);
      else if (isOver) historySay(by < 0 ? 'There is no earlier message of yours' : 'There is no later message of yours');
    }
    if (shown && shown.page === page) list();
    placeNewest();
  }

  // --- The list ---

  const panel = createHistoryPanel(mineButton, 'Messages you wrote', (box) => {
    const note = document.createElement('div');
    note.className = 'history-panel-note';
    note.setAttribute('role', 'status');
    const el = document.createElement('div');
    el.className = 'history-mine-list';
    box.append(note, el);
    shown = { page: historyPage, list: el, note, items: new Map() };
    list();
    const at = historyFirstInView();
    const items = [...shown.items];
    const [, button] = items.findLast(([message]) => at && (message === at || isAfter(message, at))) || items.at(-1) || [];
    button?.scrollIntoView({ block: 'center' });
    if (historyPage) historyPage.readOn();
    if (!button) { box.tabIndex = -1; return box; }
    return button;
  }, () => { shown = null; });

  function list() {
    const { page, list: el, note, items } = shown;
    const all = mine(), known = all.findIndex((message) => items.has(message)); // new ones only ever come above or below
    const buttonsOf = (messages) => messages.map((message) => {
      const facts = historyFacts.get(message);
      const button = document.createElement('button');
      button.type = 'button';
      const time = document.createElement('span');
      time.className = 'history-mine-time';
      time.textContent = formatEntryTime(facts.ts);
      const text = document.createElement('span');
      text.className = 'history-mine-text';
      text.textContent = facts.typed.slice(0, 300).replace(/\s+/g, ' ');
      button.append(time, text);
      button.addEventListener('click', () => { panel.close({ focus: false }); show(message); });
      return [message, button];
    });
    const buttons = buttonsOf(known < 0 ? all : all.slice(0, known));
    const later = known < 0 ? [] : buttonsOf(all.slice(all.findLastIndex((message) => items.has(message)) + 1));
    for (const [message, button] of later) { items.set(message, button); el.append(button); }
    if (buttons.length) {
      const before = [...items];
      items.clear();
      for (const [message, button] of [...buttons, ...before]) items.set(message, button);
      const height = el.scrollHeight, top = el.scrollTop;
      el.prepend(...buttons.map(([, button]) => button));
      el.scrollTop = top + el.scrollHeight - height;
    }
    const count = `${historyNumber(items.size)} ${items.size === 1 ? 'message' : 'messages'}`;
    note.textContent = page?.failed ? `${count}. Earlier ones could not be loaded`
      : page?.loading ? 'Loading earlier messages\u2026' : items.size ? count : 'No message of yours is in this conversation';
  }
  panel.box.addEventListener('keydown', (e) => {
    const at = e.target.parentElement;
    if (!at?.classList.contains('history-mine-list')) return;
    const to = { ArrowUp: e.target.previousElementSibling, ArrowDown: e.target.nextElementSibling, Home: at.firstElementChild, End: at.lastElementChild }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    to?.focus();
  });

  for (const type of ['wheel', 'pointerdown']) body.addEventListener(type, () => { landed = null; }, { passive: true });
  body.addEventListener('keydown', (e) => { if (!e.altKey && ![1, 2].includes(e.location)) landed = null; }); // 1 and 2: Shift and the like, held for a jump

  // --- The newest ---

  const isCut = () => !!historyPage && (historyPage.behind || !!historyPage.later?.failed); // its end is not on the page

  function placeNewest() {
    newest.hidden = !isCut() && body.scrollHeight - body.scrollTop - body.clientHeight < 2 * body.clientHeight;
  }
  body.addEventListener('scroll', placeNewest, { passive: true });
  newest.addEventListener('click', async () => {
    if (isCut() && await showHistoryPlace(historyPage, null)) { body.focus({ preventScroll: true }); return; }
    const last = body.querySelector('.jsonl-page')?.lastElementChild;
    if (last) historyLayOut(last);
    body.scrollTop = body.scrollHeight;
    body.focus({ preventScroll: true });
    requestAnimationFrame(() => { body.scrollTop = body.scrollHeight; });
  });

  document.addEventListener('keydown', (e) => {
    const place = historyKeyPlace(e);
    if (!place || e.ctrlKey || e.metaKey || e.target.tagName === 'INPUT') return;
    if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || historyIsCovered()) return;
    e.preventDefault();
    jump(e.key === 'ArrowUp' ? -1 : 1, e.shiftKey);
  });
  // Ctrl+A with the keyboard in the messages means the messages.
  body.addEventListener('keydown', (e) => {
    if (e.key.toLowerCase() !== 'a' || !(mac ? e.metaKey : e.ctrlKey) || e.shiftKey || e.altKey) return;
    const page = body.querySelector('.jsonl-page');
    if (!page) return;
    e.preventDefault();
    getSelection().selectAllChildren(page);
  });

  const forget = () => { seeking = null; from = null; landed = null; };

  return { needs, written, forget };
})();
