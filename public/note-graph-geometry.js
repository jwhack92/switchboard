// note-graph-geometry.js: the math between the notes graph and the canvas: zoom,
// what is under the pointer, which dot an arrow key goes to, where labels fit.
//
// A view is { x, y, k }: a dot at (dx, dy) of the layout is drawn at
// (dx * k + x, dy * k + y), in CSS pixels of the canvas. Pure: no DOM.

(function (root) {
  const SMALLEST = 0.02;
  const LARGEST = 6;
  const SMALLEST_DOT = 2.2; // pixels; in a picture of thousands a dot must still show

  const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

  /** Zooms by `factor`; what is under the point (px, py) stays there. */
  function zoomAt(view, px, py, factor) {
    const k = clamp(view.k * factor, SMALLEST, LARGEST);
    return { x: px - (px - view.x) * (k / view.k), y: py - (py - view.y) * (k / view.k), k };
  }

  const panBy = (view, dx, dy) => ({ ...view, x: view.x + dx, y: view.y + dy });

  /** How large a dot is on screen. Less than its share when zoomed in: the room is for the labels. */
  const dotSize = (radius, k) => Math.max(SMALLEST_DOT, radius * (k > 1 ? Math.sqrt(k) : k));

  /** The view that shows every dot, with `margin` pixels around for what is drawn beside them. */
  function fitView({ x, y, radii }, width, height, margin = 44, most = 2) {
    if (!x.length) return { x: width / 2, y: height / 2, k: 1 };
    let left = Infinity; let right = -Infinity; let top = Infinity; let bottom = -Infinity;
    for (let i = 0; i < x.length; i++) {
      left = Math.min(left, x[i] - radii[i]);
      right = Math.max(right, x[i] + radii[i]);
      top = Math.min(top, y[i] - radii[i]);
      bottom = Math.max(bottom, y[i] + radii[i]);
    }
    const room = (size) => Math.max(size - 2 * margin, size / 4, 1);
    const k = clamp(Math.min(room(width) / (right - left), room(height) / (bottom - top)), SMALLEST, most);
    return { x: width / 2 - (left + right) / 2 * k, y: height / 2 - (top + bottom) / 2 * k, k };
  }

  /** The dot at (px, py), or the nearest within `slop` pixels of it: small ones are hard to hit. -1: none. */
  function dotAt({ x, y, radii }, view, px, py, slop = 6) {
    let found = -1;
    let least = slop;
    for (let i = 0; i < x.length; i++) {
      const far = Math.hypot(x[i] * view.k + view.x - px, y[i] * view.k + view.y - py) - dotSize(radii[i], view.k);
      if (far < least || (far === least && found < 0)) { least = far; found = i; }
    }
    return found;
  }

  /** The dot an arrow key goes to from `from`: near, and more in that direction than beside it. -1: none. */
  function nextDot({ x, y }, from, key) {
    const [ux, uy] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[key];
    let found = -1;
    let least = Infinity;
    for (let i = 0; i < x.length; i++) {
      const dx = x[i] - x[from];
      const dy = y[i] - y[from];
      const along = dx * ux + dy * uy;
      const beside = Math.abs(dx * uy) + Math.abs(dy * ux);
      if (i === from || along <= 0 || beside > along) continue;
      const cost = along + beside * 1.5;
      if (cost < least) { least = cost; found = i; }
    }
    return found;
  }

  /** The view moved so far that the point of the layout is at least `margin` pixels inside. */
  function showPoint(view, dx, dy, width, height, margin = 60) {
    const inside = (at, size) => clamp(at, Math.min(margin, size / 2), Math.max(size - margin, size / 2)) - at;
    return panBy(view, inside(dx * view.k + view.x, width), inside(dy * view.k + view.y, height));
  }

  /**
   * Where labels fit: below, above, right or left of their dot, inside the canvas and over no other
   * label and none of the dots in `dots`. The first ones in `wanted` are the most important.
   *   wanted   [{ i, x, y, r, w, isSure }], w being the width of the text; isSure: it may cover dots
   *   dots     [{ i, x, y, r }]
   * → [{ i, x, y }], the middle of each text
   */
  function placeLabels(wanted, dots, width, height, lineHeight = 14) {
    const SQUARE = 80;
    const grid = new Map();
    const squares = function* (box) {
      for (let gx = Math.floor(box.l / SQUARE); gx <= Math.floor(box.r / SQUARE); gx++) {
        for (let gy = Math.floor(box.t / SQUARE); gy <= Math.floor(box.b / SQUARE); gy++) yield gx * 10007 + gy;
      }
    };
    const put = (box) => { for (const at of squares(box)) { if (!grid.has(at)) grid.set(at, []); grid.get(at).push(box); } };
    const isFree = (box) => {
      if (box.l < 2 || box.t < 2 || box.r > width - 2 || box.b > height - 2) return false;
      for (const at of squares(box)) {
        for (const o of grid.get(at) || []) if (o.i !== box.i && box.l < o.r && box.r > o.l && box.t < o.b && box.b > o.t) return false;
      }
      return true;
    };
    const placed = [];
    const place = ({ i, x, y, r, w }) => {
      const side = r + 5 + w / 2;
      const over = r + 3 + lineHeight / 2;
      for (const [cx, cy] of [[x, y + over], [x, y - over], [x + side, y], [x - side, y]]) {
        const box = { i, l: cx - w / 2 - 2, r: cx + w / 2 + 2, t: cy - lineHeight / 2, b: cy + lineHeight / 2 };
        if (!isFree(box)) continue;
        put({ ...box, i: -1 });
        placed.push({ i, x: cx, y: cy });
        return;
      }
    };
    for (const label of wanted) if (label.isSure) place(label);
    for (const d of dots) put({ i: d.i, l: d.x - d.r, r: d.x + d.r, t: d.y - d.r, b: d.y + d.r });
    for (const label of wanted) if (!label.isSure) place(label);
    return placed;
  }

  const api = { zoomAt, panBy, dotSize, fitView, dotAt, nextDot, showPoint, placeLabels };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.NoteGraphGeometry = api;
})(typeof window !== 'undefined' ? window : globalThis);
