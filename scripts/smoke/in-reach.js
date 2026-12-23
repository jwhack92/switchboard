'use strict';

// Whether everything that can be pressed is in reach in a small window: scrolled to, as the
// Tab key does, it is whole in the window and nothing lies over it. For the tour (tour.js),
// whose windows are small. What a dialog or a menu covers is not looked at while it is open, nor what is
// inert behind the graph of the notes.

/** Laptops with a taskbar, and the smallest window the app allows is 800 wide. */
const SIZES = [{ width: 1024, height: 700 }, { width: 800, height: 600 }];

/** In the page. Answers [{ el, why }] of what is not in reach, and leaves every list where it was. */
function outOfReach(layersNow) {
  const layer = layersNow.at(-1);
  const named = (el) => `<${el.tagName.toLowerCase()}${el.id ? ` #${el.id}` : ''}${el.classList.length ? ` .${[...el.classList].slice(0, 2).join('.')}` : ''}> ${(el.getAttribute('aria-label') || el.textContent || el.title || el.placeholder || '').trim().replace(/\s+/g, ' ').slice(0, 40)}`;
  const all = [...(layer || document.body).querySelectorAll('button, a[href], input, select, textarea, summary, [role="button"], [role="option"], [role="menuitem"], [role="treeitem"], [tabindex="0"]')]
    .filter((el) => !el.matches(':disabled, [inert] *, .xterm *, .cm-editor *, [aria-hidden="true"] *') && el.checkVisibility({ visibilityProperty: true, opacityProperty: true }));
  const FLOATS = '.task-popover, .symbol-picker, .edge-chips'; // opened over the page, and closed again
  const found = [];
  const seen = new Set();
  for (const el of all) {
    // Of a list with a hundred rows the first and the last are enough.
    const kind = `${el.tagName}.${el.className}.${el.parentElement.className}`;
    const last = all.findLast((other) => `${other.tagName}.${other.className}.${other.parentElement.className}` === kind);
    if (seen.has(kind) && el !== last) continue;
    seen.add(kind);
    const were = [];
    for (let up = el.parentElement; up; up = up.parentElement) were.push([up, up.scrollLeft, up.scrollTop]);
    el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    const box = el.getBoundingClientRect();
    if (box.width >= 8 && box.height >= 8) { // less is a field that a label stands for
      const [midX, midY] = [box.x + box.width / 2, box.y + box.height / 2];
      const meets = ([x, y]) => {
        if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return 'outside of the window';
        const over = document.elementFromPoint(x, y);
        if (!over) return 'outside of the window';
        if (el.contains(over) || over.closest('label')?.control === el || over.closest(FLOATS)) return '';
        return over.checkVisibility({ opacityProperty: true }) ? `under ${named(over)}` : ''; // it shows under the pointer
      };
      // A large one (an editor, a page) may be longer than the window: its start counts.
      // A field or a title keeps room at its ends for a button of its own: its text counts.
      const style = getComputedStyle(el);
      const inner = (side) => 4 + (el.matches('button') ? 0 : parseFloat(style[side]) || 0);
      const [left, right] = [box.x + inner('paddingLeft'), box.right - inner('paddingRight')];
      // Of a large one, a page or an editor, the middle of what is in the window.
      const points = el.matches('div') || box.height > innerHeight / 2 ? [[midX, (Math.max(box.y, 0) + Math.min(box.bottom, innerHeight)) / 2]]
        : [[midX, midY], [left, midY], [right, midY], [midX, box.y + 4], [midX, box.bottom - 4]];
      const why = points.map(meets).find(Boolean);
      if (why) found.push({ el: named(el), why });
    }
    for (const [up, left, top] of were) { if (up.scrollLeft !== left) up.scrollLeft = left; if (up.scrollTop !== top) up.scrollTop = top; }
  }
  return found;
}

/** layers: an expression for what lies over the page, the topmost last. */
function createReach({ page, layers }) {
  const faults = new Map();
  let looks = 0;
  return {
    async look(name) {
      looks++;
      for (const { el, why } of await page.eval(`(${outOfReach})(${layers})`)) if (!faults.has(el)) faults.set(el, `${name}: ${el} is ${why}`);
    },
    count: () => looks,
    faults: () => [...faults.values()],
  };
}

const setSize = (page, size) => page.send('Emulation.setDeviceMetricsOverride', { ...size, deviceScaleFactor: 1, mobile: false });

module.exports = { SIZES, createReach, setSize };
