'use strict';

// The recorder of late-comers.js: for everything in the page that can be pressed, at each
// frame, where it is and what a click at its place meets. Written down is what was at rest
// long enough to be aimed at, and then went from under the pointer without a click, a key, a
// scroll or a new size of the window: what it was, what a click there presses now, how far it
// went, and what changed in the page just before.

/** In the page, once. Leaves window.smokeSteady. */
function record() {
  if (window.smokeSteady) return;
  const PRESSED = 'button, a[href], input, select, textarea, summary, [role="button"], [role="option"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="tab"], [role="treeitem"], [role="switch"], .session-item, .project-header, .worktree-header, .proj-row, .tcard, tr[tabindex], [tabindex="0"]';
  const NOT_THESE = '.xterm, .cm-editor, [aria-hidden="true"], #sidebar-resize-handle';
  const AIMED_MS = 150;
  let known = new Map(); // element -> { box, since, points, name }
  let found = [];
  let causes = [];
  let input = performance.now();
  let isOn = true;

  const nameOf = (el) => {
    const words = (el.getAttribute('aria-label') || (el.matches('input, select, textarea') ? el.placeholder || el.title : el.textContent) || el.title || '').trim().replace(/\s+/g, ' ').slice(0, 44);
    return `${el.id ? `#${el.id}` : el.classList.length ? `.${el.classList[0]}` : el.localName} \u201c${words}\u201d`;
  };
  /** What the row says that a button is in: the Stop of another session is another button. */
  const placeOf = (el) => {
    const row = el.parentElement?.closest('li, tr, [role="row"], [role="listitem"], [data-session-id], [class*="-item"], [class*="-row"], [class*="card"]');
    return row ? row.id || row.dataset.sessionId || row.textContent.trim().replace(/\s+/g, ' ').slice(0, 24) : '';
  };
  const kindOf = (el) => (el.nodeType === 1 ? `${el.localName}${el.id ? `#${el.id}` : ''}${el.classList.length ? `.${[...el.classList].slice(0, 2).join('.')}` : ''}` : 'text');
  const ownerAt = ([x, y]) => {
    const hit = document.elementFromPoint(x, y);
    const own = hit?.closest(PRESSED) || (hit?.closest('label')?.control ?? null);
    return own && !own.closest(NOT_THESE) ? own : null;
  };
  for (const type of ['pointerdown', 'pointerup', 'click', 'keydown', 'wheel', 'scroll']) addEventListener(type, () => { input = performance.now(); }, true);
  addEventListener('resize', () => { input = performance.now(); });
  new MutationObserver((list) => {
    for (const { type, target, addedNodes, removedNodes, attributeName } of list) {
      if (causes.length > 40) break;
      const own = target.nodeType === 1 ? target : target.parentElement;
      if (!own || own.closest('.xterm')) continue;
      if (type === 'childList') {
        for (const node of addedNodes) causes.push(`+${kindOf(node)} in ${kindOf(own)}`);
        for (const node of removedNodes) causes.push(`-${kindOf(node)} in ${kindOf(own)}`);
      } else causes.push(type === 'attributes' ? `${attributeName} of ${kindOf(own)}` : `text of ${kindOf(own)}`);
    }
  }).observe(document, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'style', 'hidden', 'disabled'] });

  function frame() {
    requestAnimationFrame(frame);
    if (!isOn || !document.body) return;
    const now = performance.now();
    const next = new Map();
    let changed = false;
    for (const el of document.querySelectorAll(PRESSED)) {
      const { x, y, width, height } = el.getBoundingClientRect();
      if (width < 4 || height < 4 || x >= innerWidth || y >= innerHeight || x + width <= 0 || y + height <= 0) continue;
      const was = known.get(el);
      const isSame = was && Math.abs(was.box[0] - x) < 1 && Math.abs(was.box[1] - y) < 1 && Math.abs(was.box[2] - width) < 1 && Math.abs(was.box[3] - height) < 1;
      if (!isSame) changed = true;
      next.set(el, isSame ? was : { box: [x, y, width, height], since: now, points: null, name: null });
    }
    for (const el of known.keys()) if (!next.has(el)) { changed = true; break; }
    // What lies over them can change while they stay, and what is no button cannot be hit wrongly.
    if (changed || causes.length) {
      for (const [el, was] of known) {
        if (!was.points?.length || now - was.since < AIMED_MS) continue;
        const stands = next.get(el);
        for (const point of was.points) {
          const meets = ownerAt(point);
          if (meets === el) continue;
          if (meets && ((!stands && nameOf(meets) === was.name && placeOf(meets) === was.place) || (el.isConnected && meets.contains(el)))) continue; // drawn anew, or the row around a button
          const box = stands?.box;
          found.push({
            what: was.name, of: was.place, now: meets ? nameOf(meets) : null, nowOf: meets ? placeOf(meets) : null, inside: !!meets && el.contains(meets), gone: !stands, isOff: !!meets?.disabled,
            by: box ? [Math.round(box[0] - was.box[0]), Math.round(box[1] - was.box[1])] : null, size: box ? [Math.round(box[2] - was.box[2]), Math.round(box[3] - was.box[3])] : null,
            at: point.map(Math.round), after: Math.round(now - input), stood: Math.round(now - was.since), why: causes.slice(0, 6),
          });
          if (stands) stands.points = null;
          break;
        }
      }
      for (const el of next.keys()) { const one = next.get(el); one.points = null; }
    } else {
      for (const [el, one] of next) {
        if (one.points || now - one.since < 50) continue;
        const [x, y, width, height] = one.box;
        const isSeen = !el.closest(NOT_THESE) && el.checkVisibility({ visibilityProperty: true, opacityProperty: true });
        one.points = isSeen ? [0.5, 0.15, 0.85].map((part) => [x + width * part, y + Math.min(height / 2, 40)]).filter((point) => point[0] >= 0 && point[0] < innerWidth && point[1] >= 0 && point[1] < innerHeight && ownerAt(point) === el) : [];
        one.name = isSeen ? nameOf(el) : '';
        one.place = isSeen ? placeOf(el) : '';
      }
    }
    causes = [];
    known = next;
  }
  requestAnimationFrame(frame);

  window.smokeSteady = {
    /** From here on, as after a click: what opened it is over. */
    begin() { found = []; causes = []; input = performance.now(); },
    take: () => found.splice(0),
    count: () => [...known.values()].filter((one) => one.points?.length).length,
  };
}

module.exports = { record };
