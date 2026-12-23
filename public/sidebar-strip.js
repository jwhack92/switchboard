// The closed sidebar: a strip with a sign for each open session, in the order of
// the list, and "+". A setting takes it away (sidebarStrip); then the closed
// sidebar has only the button that opens it.
//
// It is drawn with the list and only while it can be seen. The list goes on
// behind it, so a sign waits under the pointer as a row does (sidebar-motion.js).
//
// initials() and heldSigns() need no page, so node can test them. The rest looks up when it is called:
// sidebarContent, sessionMap, activeSessionId, openSessions (app.js), stateForId, countedStates
// (signals-client.js), isSessionRunning, openSessionMenu, listedFolderName (sidebar.js), goToSession
// (quick-switcher.js), openFromRow (read-first.js), focusSessionView (open-failure.js), cleanDisplayName (utils.js).
(function () {
  'use strict';

  /** Two letters that tell the signs apart: of the first two words, or of the only one. */
  function initials(name) {
    const words = String(name || '').match(/[\p{L}\p{N}]+/gu) || [];
    const letters = words.length > 1 ? [...words[0]][0] + [...words[1]][0] : [...(words[0] || '?')].slice(0, 2).join('');
    return letters.toLocaleUpperCase();
  }

  /** What the pointer is over stays in its place, also one that ended; new ones go to the end. nowOf(id): its id after a /clear. */
  function heldSigns(shown, next, nowOf) {
    const [there, open] = [new Set(shown), new Set(next)];
    const kept = new Set(shown.map((id) => (open.has(nowOf(id)) && !there.has(nowOf(id)) ? nowOf(id) : id)));
    return [...kept, ...next.filter((id) => !kept.has(id))];
  }

  const api = { initials, heldSigns };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window === 'undefined') return;

  // --- The page ---

  window.SidebarStrip = api;
  const sidebar = document.getElementById('sidebar');
  const make = (tag, className, parent) => {
    const el = document.createElement(tag);
    if (className) el.className = className;
    parent?.append(el);
    return el;
  };

  const strip = make('div', '', sidebar);
  strip.id = 'sidebar-strip';
  const listPlus = document.getElementById('new-tmp-btn');
  const plus = make('button', 'strip-new', strip);
  plus.type = 'button';
  plus.innerHTML = listPlus.innerHTML;
  // Not for the second click of a double click: that would start two.
  plus.onclick = (e) => { if (e.detail < 2) listPlus.click(); };
  const signs = make('div', 'strip-sessions', strip);
  signs.setAttribute('role', 'toolbar');
  signs.setAttribute('aria-orientation', 'vertical');
  signs.setAttribute('aria-label', 'Open sessions');

  let on = true;
  const isSeen = () => on && sidebar.classList.contains('collapsed');

  /** From the settings, or from a change of them. */
  function use(settings) {
    if (settings && 'sidebarStrip' in settings) on = settings.sidebarStrip !== false;
    sidebar.classList.toggle('has-strip', on);
    draw();
  }

  /** Every session that is open or calls: first as the list has them, then those a filter or a hidden project leaves out. */
  function openIds() {
    const listed = [...sidebarContent.querySelectorAll('.session-item[data-session-id]')].filter((row) => !row.closest('#older-fold')).map((row) => row.dataset.sessionId);
    return [...new Set([...listed, ...countedStates().map(({ id }) => id)])].filter((id) => stateForId(id).state);
  }

  function fill(sign, id) {
    const session = sessionMap.get(id);
    const st = stateForId(id);
    const state = SessionState.shownState(st);
    const name = (session && cleanDisplayName(session.name || session.aiTitle || session.summary)) || (session ? 'New session' : id.slice(0, 8));
    const lines = [name, SessionState.stateText(st), session?.projectPath ? listedFolderName(session.projectPath) : '',
      window._isOwnedElsewhere?.(id) ? 'Open in another window — click to bring it here' : ''].filter(Boolean);
    const isHere = id === activeSessionId;
    const key = [state, isHere, ...lines].join('\n');
    if (sign.dataset.drawn === key) return;
    sign.dataset.drawn = key;
    sign.dataset.state = state;
    sign.title = lines.join('\n');
    sign.setAttribute('aria-label', lines.join(', '));
    sign.classList.toggle('active', isHere);
    if (isHere) sign.setAttribute('aria-current', 'true'); else sign.removeAttribute('aria-current');
    stampHtml(sign.firstChild, SidebarModel.stateSymbol(state));
    sign.lastChild.textContent = initials(name);
  }

  function newSign(id) {
    const sign = make('button', 'strip-session');
    sign.type = 'button';
    sign.dataset.sessionId = id;
    sign.tabIndex = -1;
    make('span', 'strip-state', sign);
    make('span', 'strip-letters', sign);
    return sign;
  }

  let wasSeen = false;    // what is left from before it was closed last is no reason to hold

  function idsToDraw() {
    const next = openIds();
    if (!wasSeen || !SidebarMotion.isHeld()) return next;
    const renamed = SidebarMotion.renamedRows(sessionSignals);
    const ids = heldSigns([...signs.children].map((sign) => sign.dataset.sessionId), next, (id) => renamed.get('si-' + id)?.slice('si-'.length));
    if (ids.join() !== next.join()) SidebarMotion.owe();
    return ids;
  }

  function draw() {
    if (!isSeen()) { wasSeen = false; return; }
    const ids = idsToDraw();
    wasSeen = true;
    plus.title = listPlus.title;
    plus.setAttribute('aria-label', listPlus.title);
    const had = document.activeElement?.closest?.('.strip-session');
    const place = [...signs.children].indexOf(had);
    const live = new Map([...signs.children].map((sign) => [sign.dataset.sessionId, sign]));
    ids.forEach((id, i) => {
      const sign = live.get(id) || newSign(id);
      live.delete(id);
      fill(sign, id);
      if (signs.children[i] !== sign) signs.insertBefore(sign, signs.children[i] || null);
    });
    for (const gone of live.values()) gone.remove();
    // One that moved or went takes the keyboard with it.
    if (had && document.activeElement !== had) (had.isConnected ? had : signs.children[Math.min(place, signs.children.length - 1)] || plus).focus();
    oneStop();
    markEdges();
  }

  /** Marks an edge that signs are behind, in the color of an alarm if one of them is: 30 do not fit in a low window. */
  function markEdges() {
    const { top, bottom } = signs.getBoundingClientRect();
    const boxes = [...signs.children].map((sign) => ({ state: sign.dataset.state, box: sign.getBoundingClientRect() }));
    for (const [edge, isBehind] of [['above', (box) => box.top + box.height / 2 < top], ['below', (box) => box.bottom - box.height / 2 > bottom]]) {
      const states = boxes.filter(({ box }) => isBehind(box)).map(({ state }) => state);
      signs.dataset[edge] = states.length ? SessionState.rollupOf(states)?.state || 'more' : '';
    }
  }
  signs.addEventListener('scroll', markEdges, { passive: true });
  new ResizeObserver(markEdges).observe(signs);    // the window got lower, or the sidebar was closed

  /** Tab stops at one of them; the arrows go through the others. */
  function oneStop(at = document.activeElement?.closest?.('.strip-session') || signs.querySelector('[tabindex="0"]') || signs.querySelector('.active') || signs.firstChild) {
    for (const sign of signs.children) sign.tabIndex = sign === at ? 0 : -1;
  }

  const idAt = (e) => e.target.closest('.strip-session')?.dataset.sessionId;

  signs.addEventListener('click', (e) => {
    const id = idAt(e);
    if (!id) return;
    const session = sessionMap.get(id);
    const running = isSessionRunning(id) || !!sessionSignals.get(id)?.live;
    // An error of a session that this window does not know: its line in the list says more.
    if (!session && !running) { sidebar.classList.remove('collapsed'); return; }
    // As a click on its row does: the strip is the same list.
    if (session && window._isOwnedElsewhere?.(id)) { openFromRow(session); return; }
    goToSession({ session: session || { sessionId: id }, running });
  });
  signs.addEventListener('contextmenu', (e) => {
    const session = sessionMap.get(idAt(e));
    if (!session) return;
    e.preventDefault();
    openSessionMenu(session, { x: e.clientX, y: e.clientY });
  });
  signs.addEventListener('focusin', (e) => oneStop(e.target.closest('.strip-session')));
  signs.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const all = [...signs.children];
    const at = all.indexOf(e.target.closest('.strip-session'));
    let to = null;
    if (e.key === 'ArrowDown') to = Math.min(at + 1, all.length - 1);
    else if (e.key === 'ArrowUp') to = Math.max(at - 1, 0);
    else if (e.key === 'Home') to = 0;
    else if (e.key === 'End') to = all.length - 1;
    else if (e.key === 'Escape' && openSessions.get(activeSessionId)) focusSessionView(openSessions.get(activeSessionId));
    else if (e.key === 'Enter' && !e.repeat) ignoreHeldKey();    // it would go on into the terminal
    else return;
    if (e.key === 'Enter') return;
    e.preventDefault();
    e.stopPropagation();
    if (to !== null) all[to].focus();
  });

  // It is closed by its button, and opened from several places.
  new MutationObserver(draw).observe(sidebar, { attributes: true, attributeFilter: ['class'] });

  Object.assign(api, { use, draw });
  use({});
})();
