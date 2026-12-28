// The keyboard in the Sessions list. The list is one stop of Tab; in it Up and
// Down go through everything that can be opened: headers, folds and rows. Tab goes
// on from a row to its buttons, which are there while the keyboard is on it.
//
// One listener for all rows. The list is drawn anew at every change, and rows
// move: the keyboard stays with the row it was on, or goes to what took its place.
//
// Loaded before sidebar.js. Depends on, at a key: ignoreHeldKey (quick-switcher.js),
// focusSessionView (open-failure.js), openSessions, activeSessionId (app.js)
(function () {
  'use strict';

  const HEADS = '.others-head:not(.is-found), .top-head, .folder-group-header, .project-header, .worktree-header, .older-fold-head, .slug-group-header, .slug-group-more, .sessions-more-toggle';
  const STOPS = `${HEADS}, .session-item`;
  // What says whether a head is open: a class on itself, or on the group around it.
  const isOpen = (head) => {
    if (head.matches('.sessions-more-toggle')) return head.querySelector('.sessions-more-label') ? head.classList.contains('expanded') : null;
    if (head.matches('.slug-group-more, .top-head')) return null;
    return !(head.matches('.slug-group-header') ? head.parentElement : head).classList.contains('collapsed') && !head.parentElement.matches('.closed:not(.in-place)');
  };
  /** Which of n places a key leads to from place `at` (-1: none), or null for another key. */
  function placeFor(e, at, n) {
    if (!n) return null;
    if (e.key === 'Home') return 0;
    if (e.key === 'End') return n - 1;
    if (e.key === 'ArrowDown') return Math.min(at + 1, n - 1);
    if (e.key === 'ArrowUp') return Math.max(at - 1, 0);
    return null;
  }

  const api = { placeFor };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window === 'undefined') return;
  window.SidebarKeys = api;

  const list = document.getElementById('sidebar-content');
  list.setAttribute('role', 'tree');
  list.setAttribute('aria-label', 'Sessions');

  let currentKey = null;    // the stop that Tab goes to
  const keyOf = (stop) => stop.id || stop.parentElement.id + ' ' + stop.classList[0];
  const seen = (el) => el.getClientRects().length > 0;
  const shownStops = () => [...list.querySelectorAll(STOPS)].filter(seen);
  const set = (el, name, value) => { if (el.getAttribute(name) !== value) el.setAttribute(name, value); };

  /** The buttons that always show, a clock or Archive of a head and the workflows of a card: Tab stops at them only while the keyboard is on their head or card. */
  const reach = (stop, yes) => {
    // The name in the header of a project on top is left out: Enter on the header does what it does.
    const buttons = !stop.matches('.session-item') ? 'button:not(.card-project)' : stop.classList.contains('card') ? '.card-goes' : '';
    if (buttons) for (const button of stop.querySelectorAll(buttons)) button.tabIndex = yes ? 0 : -1;
  };

  /** Gives a list that is about to be drawn what the one on screen has, so that a row that is the same stays untouched. */
  api.dress = (root) => {
    const lit = list.querySelector('.has-keyboard');
    const litKey = lit && keyOf(lit);
    const hasGroups = !!root.querySelector('.folder-group');
    const hasOthers = !!root.querySelector('.others-head:not(.is-found)');    // what a search found has no head over it
    for (const stop of SidebarMotion.outline(root, STOPS)) {
      const key = keyOf(stop);
      stop.setAttribute('role', 'treeitem');
      stop.querySelector('.arrow')?.setAttribute('aria-hidden', 'true');    // aria-expanded says it
      if (stop.matches('.session-item.active')) stop.setAttribute('aria-current', 'true');
      if (key === litKey) stop.classList.add('has-keyboard');
      stop.setAttribute('tabindex', key === currentKey ? '0' : '-1');
      const inner = stop.closest('.worktree-group, .older-folder');
      const level = stop.matches('.others-head, .top-head, .folder-group-header, .project-header, .older-fold-head') || stop.closest('.pinned-lines') ? 1 : inner && !stop.matches('.worktree-header, .sessions-more-toggle:not(.here-more)') ? 3 : 2;
      const inPlan = stop.closest('.slug-group-sessions') ? 1 : 0;    // under the head of the sessions of one plan
      const inOthers = hasOthers && stop.closest('#others-list') ? 1 : 0;    // under the line of all others (active-top.js)
      stop.setAttribute('aria-level', String(level + inPlan + inOthers + (hasGroups && stop.closest('.folder-group-folders') ? 1 : 0)));
      reach(stop, key === litKey);
      if (stop.matches('.session-item')) continue;
      const live = stop.id ? document.getElementById(stop.id) : null;
      if (live?.hasAttribute('aria-expanded')) stop.setAttribute('aria-expanded', live.getAttribute('aria-expanded'));
    }
  };

  // Which row is the session on screen is a class that many places set, and a color: said here for all of them.
  // Only the rows that changed are looked at: twenty sessions at work change classes several times a second.
  new MutationObserver((changes) => {
    for (const { target } of changes) {
      if (!target.classList.contains('session-item')) continue;
      if (target.classList.contains('active')) set(target, 'aria-current', 'true');
      else target.removeAttribute('aria-current');
    }
  }).observe(list, { subtree: true, attributes: true, attributeFilter: ['class'] });

  /** After a render or a click: which heads are open, and one stop for Tab that can be seen. */
  api.sync = () => {
    for (const head of SidebarMotion.outline(list, HEADS)) {
      const open = isOpen(head);
      if (open !== null) set(head, 'aria-expanded', String(open));
    }
    let current = SidebarMotion.outline(list, STOPS).find((el) => el.tabIndex === 0);
    if (current && seen(current)) return;
    current?.setAttribute('tabindex', '-1');
    current = list.querySelector('.session-item.active');
    if (!current || !seen(current)) current = [...list.querySelectorAll(STOPS)].find(seen);
    currentKey = current ? keyOf(current) : null;
    current?.setAttribute('tabindex', '0');
  };

  function moveTo(stop) {
    if (!stop) return;
    for (const old of list.querySelectorAll('[tabindex="0"]')) if (old !== stop && old.matches(STOPS)) old.setAttribute('tabindex', '-1');
    currentKey = keyOf(stop);
    stop.setAttribute('tabindex', '0');
    stop.focus();
  }

  let left = null;    // the session that was on screen when the keyboard was here last

  /** F6 (window-parts.js): back to the row it was on, or to that of another session that has come on screen since. False without a row to see. */
  api.enter = () => {
    if (!seen(list)) return false;
    const active = list.querySelector('.session-item.active');
    const stop = (left !== activeSessionId && active && seen(active) && active) || shownStops().find((el) => el.tabIndex === 0) || shownStops()[0];
    moveTo(stop);
    return !!stop;
  };

  /**
   * Before a render. Answers a function for after it, which gives the keyboard back
   * and answers whether the list has it. A click leaves the focus on a header too;
   * that is not the keyboard, and the terminal gets it back.
   */
  api.remember = () => {
    const at = document.activeElement;
    if (!at || !list.contains(at) || at.tagName === 'INPUT' || !at.matches(':focus-visible')) return () => false;
    const stop = at.closest(STOPS);
    const key = stop && keyOf(stop);
    const place = stop ? shownStops().indexOf(stop) : 0;
    const part = at === stop ? null : at.classList[0];
    return () => {
      if (document.activeElement === at && seen(at)) return true;
      const stops = shownStops();
      const same = stop && stops.find((el) => keyOf(el) === key);
      // Under a group that is folded: its header is as near as it gets.
      const fold = !same && stop && [...list.querySelectorAll(STOPS)].find((el) => keyOf(el) === key)?.closest('.folder-group')?.firstElementChild;
      const next = same || (fold && seen(fold) && fold) || stops[Math.min(Math.max(place, 0), stops.length - 1)];
      if (!next) return false;
      moveTo(next);
      // The row first: its buttons can be reached only while the keyboard is on it.
      if (same && part) next.getElementsByClassName(part)[0]?.focus();
      return true;
    };
  };

  /** The head over a stop, or null. */
  function headOver(stop) {
    const AROUND = '.card-group, .slug-group, .older-folder, .worktree-group, .project-group, .folder-group, #older-fold, #others-fold';
    const box = stop.parentElement.closest(AROUND);
    if (box && box.firstElementChild !== stop) return box.firstElementChild;
    return box?.parentElement.closest(AROUND)?.firstElementChild || null;
  }

  // A class and not :focus-within: on the way from a row to its button nothing has the
  // focus for a moment, the button would be hidden then, and the keyboard fall out of the list.
  list.addEventListener('focusout', (e) => {
    const stop = e.target.closest(STOPS);
    if (!stop || stop.contains(e.relatedTarget)) return;
    stop.classList.remove('has-keyboard');
    reach(stop, false);
  });
  list.addEventListener('focusin', (e) => {
    left = activeSessionId;
    const stop = e.target.closest(STOPS);
    if (stop && e.target.tagName !== 'INPUT' && e.target.matches(':focus-visible')) {
      stop.classList.add('has-keyboard');
      reach(stop, true);
    }
    if (!stop || keyOf(stop) === currentKey) return;
    for (const old of list.querySelectorAll('[tabindex="0"]')) if (old.matches(STOPS)) old.setAttribute('tabindex', '-1');
    currentKey = keyOf(stop);
    stop.setAttribute('tabindex', '0');
  });

  list.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.target.tagName === 'INPUT') return;
    const stop = e.target.closest(STOPS);
    if (!stop) return;
    const done = () => { e.preventDefault(); e.stopPropagation(); };
    if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
      done();
      const box = stop.getBoundingClientRect();
      stop.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: box.left + 24, clientY: box.bottom }));
      return;
    }
    if (e.shiftKey) return;
    const stops = shownStops();
    const to = placeFor(e, stops.indexOf(stop), stops.length);
    if (to !== null) { done(); moveTo(stops[to]); return; }
    if (e.key === 'Escape') {
      // From a button to its row, from there to the session on screen.
      if (e.target !== stop) { done(); stop.focus(); return; }
      const entry = openSessions.get(activeSessionId);
      if (entry) { done(); focusSessionView(entry); }
      return;
    }
    if (e.target !== stop) return;    // the buttons have their own keys
    if (e.key === 'Enter' || e.key === ' ') {
      done();
      if (e.repeat) return;
      ignoreHeldKey();    // it may open a session, and the key would go on into its terminal
      (stop.querySelector('.card-project') || stop).click();    // the header of a project on top leads to its page
      return;
    }
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    done();
    const open = stop.matches('.session-item') ? null : isOpen(stop);
    if (open === null) {
      if (e.key === 'ArrowLeft') moveTo(headOver(stop));
      else if (stop.matches('.top-head')) moveTo(stops[stops.indexOf(stop) + 1]);
    } else if (open === (e.key === 'ArrowLeft')) stop.click();
    else if (open) moveTo(stops[stops.indexOf(stop) + 1]);
    else moveTo(headOver(stop));
  });
  // A click opens and closes heads without a render.
  list.addEventListener('click', (e) => { if (!e.target.closest('.session-item')) api.sync(); });
})();
