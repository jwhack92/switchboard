// grid-cards.js: what a card of the grid says at one look, how large the cards
// are, and which of them can be seen.
//
//   GridCards.layoutOf(room)   the columns and the height of the cards
//   GridCards.paint(id)        the state of a session on its card, as its row has it
//   GridCards.isOut(id)        its card is out of view: nobody needs its output now
//
// A card says whose it is, whether it needs the user, and what it does. The one that
// asks is filled, and stands still: nothing here blinks, and no card changes its
// place by itself. When it is out of view, a button over the grid leads to it.
//
// Nothing here polls, and to ask nothing lays out the page: the browser tells when a
// card comes into view or goes.
//
// Reads when called: gridCards, focusGridCard, headingsFit (grid-view.js), stateForId,
// sessionNeedsYou, isSessionSetAside, needsYouSince (signals-client.js), SessionState,
// SidebarModel, stampHtml, takeViewTurn, terminalWriteBuffers, flushTerminalBuffer (terminal-manager.js)
(function () {
  'use strict';

  const GAP = 14;
  const MIN_WIDTH = 480;    // about 60 characters
  const MIN_HEIGHT = 320;   // a question for a permission, whole
  const HEIGHT = 450;       // where they scroll and only one has room
  const HEADING = 69;       // the heading of a project with its gaps
  // More than this makes a card no easier to read: about 100 characters in 34 lines.
  const ENOUGH = { width: 760, height: 600 };

  /**
   * sizes: how many cards each project has. → { cols, height, headings }.
   * All in view when that leaves them readable, in the columns that give them the best size. Else
   * they scroll, and so many rows as have room are whole ones.
   */
  function layoutOf({ width, height, sizes, headingsFit }) {
    const cards = Math.max(1, sizes.reduce((sum, n) => sum + n, 0));
    const most = Math.max(1, Math.min(cards, Math.floor((width + GAP) / (MIN_WIDTH + GAP))));
    const heightOf = (cols, room) => { const rows = Math.ceil(cards / cols); return Math.floor((room - (rows - 1) * GAP) / rows); };
    let best = null;
    for (let cols = most; height > 0 && cols >= 1; cols--) {
      const each = heightOf(cols, height);
      if (each < MIN_HEIGHT) continue;
      const wide = (width - (cols - 1) * GAP) / cols;
      const worth = Math.min(1, wide / ENOUGH.width) * Math.min(1, each / ENOUGH.height);
      if (!best || worth > best.worth + 0.001) best = { cols, height: each, worth };
    }
    if (best) {
      const { cols } = best;
      const under = heightOf(cols, height - sizes.length * HEADING);
      // Over a single project a heading says nothing.
      const headings = sizes.length > 1 && under >= MIN_HEIGHT && headingsFit(sizes, cols);
      return { cols, height: headings ? under : best.height, headings };
    }
    const rows = Math.floor((height + GAP) / (MIN_HEIGHT + GAP));
    return {
      cols: most,
      height: rows >= 2 ? Math.floor((height - (rows - 1) * GAP) / rows) : HEIGHT,
      headings: false,    // between rows that scroll they take room, and every card says its folder
    };
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { layoutOf };
  if (typeof document === 'undefined') return;

  const grid = document.getElementById('terminals');
  const button = document.getElementById('grid-needs-btn');
  const places = new WeakMap(); // card → { out, half, above }, as the browser told last

  const isAsking = (id) => sessionNeedsYou(id) && !isSessionSetAside(id);
  /** So little of it is in view that one may not see it ask. */
  const isMissed = (card) => places.get(card)?.half === false;
  const isOut = (id) => !!places.get(gridCards.get(id))?.out;

  function paint(id) {
    const card = gridCards.get(id);
    const dot = card?.querySelector('.grid-card-dot');
    if (!dot) return;
    const st = stateForId(id);
    const state = SessionState.shownState(st);
    const word = state ? SessionState.stateText(st) : 'Ended';
    if (card.dataset.state !== state || !dot.firstChild) {
      card.dataset.state = state;
      // The ring of one that works is a picture (style.css).
      stampHtml(dot, ['running', 'long'].includes(state) ? '<i></i>' : SidebarModel.stateSymbol(state || 'idle'));
    }
    if (dot.title !== word) {
      dot.title = word;
      dot.setAttribute('role', 'img');
      dot.setAttribute('aria-label', word);
    }
    const pill = card.querySelector('.grid-card-word');
    const text = state ? SessionState.pillFor(st)?.text || '' : 'ended';
    if (pill && pill.textContent !== text) pill.textContent = text;
  }

  /** The button over the grid: for those that ask and are out of view, the longest wait first. */
  function drawButton() {
    const missed = [...gridCards].filter(([id, card]) => isAsking(id) && isMissed(card))
      .sort(([a], [b]) => (needsYouSince(a) ?? Infinity) - (needsYouSince(b) ?? Infinity));
    button.hidden = !missed.length;
    if (!missed.length) return null;
    const [id, card] = missed[0];
    const text = `${SessionState.alarmText('attention', missed.length)} ${places.get(card).above ? '\u2191' : '\u2193'}`;
    if (button.textContent !== text) button.textContent = text;
    button.setAttribute('aria-label', `${SessionState.alarmText('attention', missed.length)}, out of view`);
    return id;
  }

  function paintAll() {
    for (const id of gridCards.keys()) paint(id);
    drawButton();
  }

  button.addEventListener('click', () => {
    const id = drawButton();
    if (!id) return;
    takeViewTurn();
    focusGridCard(id);
  });

  const watcher = new IntersectionObserver((records) => {
    for (const { target, isIntersecting, intersectionRatio, boundingClientRect, rootBounds } of records) {
      const was = places.get(target);
      places.set(target, { out: !isIntersecting, half: intersectionRatio >= 0.5, above: boundingClientRect.top < (rootBounds?.top ?? 0) });
      const id = target.dataset.sessionId;
      // What waited while nobody saw it. Half a synchronized update has a timer of its own.
      if (was?.out && isIntersecting && gridCards.get(id) === target && !(terminalWriteBuffers.get(id)?.syncDepth > 0)) flushTerminalBuffer(id);
    }
    drawButton();
  }, { root: grid, threshold: [0, 0.5] });

  // A jump can take a card from below the view to above it, and it was in view in no frame: the browser tells nothing then.
  grid.addEventListener('scrollend', () => {
    if (!gridCards.size) return;
    const { top } = grid.getBoundingClientRect();
    for (const card of gridCards.values()) if (isMissed(card)) places.get(card).above = card.getBoundingClientRect().top < top;
    drawButton();
  });

  new MutationObserver((records) => {
    for (const { addedNodes, removedNodes } of records) {
      for (const el of removedNodes) if (el.classList?.contains('grid-card')) { watcher.unobserve(el); places.delete(el); }
      for (const el of addedNodes) if (el.classList?.contains('grid-card') && el.isConnected) watcher.observe(el);
    }
    drawButton();
  }).observe(grid, { childList: true });

  window.GridCards = { layoutOf, paint, paintAll, isOut };
})();
