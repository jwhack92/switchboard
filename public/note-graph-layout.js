// note-graph-layout.js: where the dots of the notes graph go.
//
// A force layout: dots push each other away (Barnes-Hut, over a quadtree), links
// pull like springs, a weak pull to the middle keeps loose parts near, and dots
// that overlap are moved apart (over a grid). It cools down with every step and
// is settled after a fixed number of them.
//
// Nothing here depends on chance or on the clock: every dot starts at a place
// that follows from its number alone, so the same notes give the same picture.
// Runs in a worker (note-graph-worker.js). Pure: no DOM.

(function (root) {
  const STEPS = 300;
  const COLDEST = 0.001;              // of the heat it starts with, 1
  const COOLING = 1 - COLDEST ** (1 / STEPS);
  const FRICTION = 0.6;               // what is left of a speed after a step
  const THETA2 = 0.81;                // a square seen smaller than this counts as one dot
  const DEEPEST = 24;                 // of the quadtree; dots in one place would divide it forever
  const GOLDEN = Math.PI * (3 - Math.sqrt(5));

  /**
   * count    how many dots
   * links    [from, to, from, to, ...], each pair of dots once
   * radii    the size of each dot
   * spacing  how far apart linked dots like to be, between their edges
   * center   the dot that is held in the middle, or -1
   *
   * → { x, y, step(), isSettled(), steps() }
   */
  function createGraphLayout({ count, links, radii, spacing = 40, center = -1 }) {
    const x = new Float64Array(count);
    const y = new Float64Array(count);
    const vx = new Float64Array(count);
    const vy = new Float64Array(count);
    const push = spacing * 2.2;
    const pull = 0.06;
    const pullLoose = 0.12;           // of a dot without links, which nothing else keeps near
    const gap = Math.max(3, spacing / 8);
    let heat = 1;
    let steps = 0;

    // A sunflower: evenly spread, and no two dots in one place.
    for (let i = 0; i < count; i++) {
      const far = spacing * 0.8 * Math.sqrt(i + 0.5);
      x[i] = far * Math.cos(i * GOLDEN);
      y[i] = far * Math.sin(i * GOLDEN);
    }

    const springs = links.length / 2;
    const degree = new Float64Array(count);
    for (const at of links) degree[at]++;

    function springStep() {
      for (let l = 0; l < springs; l++) {
        const a = links[l * 2];
        const b = links[l * 2 + 1];
        const dx = x[b] + vx[b] - x[a] - vx[a] || 1e-6;
        const dy = y[b] + vy[b] - y[a] - vy[a] || 1e-6;
        const length = Math.sqrt(dx * dx + dy * dy);
        // A dot with many links must not be torn about by each of them.
        const by = (length - spacing - radii[a] - radii[b]) / length * heat / Math.min(degree[a], degree[b]);
        const share = degree[a] / (degree[a] + degree[b]);
        vx[b] -= dx * by * share;
        vy[b] -= dy * by * share;
        vx[a] += dx * by * (1 - share);
        vy[a] += dy * by * (1 - share);
      }
    }

    // --- The quadtree. children: 0 nothing, n > 0 cell n, n < 0 dot -n-1 ---

    let room = count * 2 + 64;
    let children = new Int32Array(room * 4);
    let mass = new Float64Array(room);
    let massX = new Float64Array(room);
    let massY = new Float64Array(room);
    const next = new Int32Array(count); // more dots in the same deepest square, as in children
    let cells = 0;
    let rootSize = 1;

    function newCell() {
      if (cells === room) {
        room *= 2;
        const grown = (old, size) => { const all = new old.constructor(size); all.set(old); return all; };
        children = grown(children, room * 4);
        mass = grown(mass, room);
        massX = grown(massX, room);
        massY = grown(massY, room);
      }
      children.fill(0, cells * 4, cells * 4 + 4);
      return cells++;
    }

    function buildTree() {
      let left = Infinity; let right = -Infinity; let top = Infinity; let bottom = -Infinity;
      for (let i = 0; i < count; i++) {
        if (x[i] < left) left = x[i];
        if (x[i] > right) right = x[i];
        if (y[i] < top) top = y[i];
        if (y[i] > bottom) bottom = y[i];
      }
      rootSize = Math.max(right - left, bottom - top, 1) * 1.0001;
      cells = 0;
      newCell();
      for (let i = 0; i < count; i++) {
        let cell = 0;
        let half = rootSize / 2;
        let midX = left + half;
        let midY = top + half;
        next[i] = 0;
        for (let depth = 0; ; depth++) {
          const slot = cell * 4 + (x[i] >= midX ? 1 : 0) + (y[i] >= midY ? 2 : 0);
          const there = children[slot];
          if (there === 0) { children[slot] = -i - 1; break; }
          if (there < 0 && depth >= DEEPEST) { next[i] = there; children[slot] = -i - 1; break; }
          half /= 2;
          midX += x[i] >= midX ? half : -half;
          midY += y[i] >= midY ? half : -half;
          if (there > 0) { cell = there; continue; }
          const other = -there - 1;
          cell = newCell();
          children[slot] = cell;
          children[cell * 4 + (x[other] >= midX ? 1 : 0) + (y[other] >= midY ? 2 : 0)] = there;
        }
      }
      // A cell is made after the one it is in, so backwards every cell is summed before it is needed.
      for (let cell = cells - 1; cell >= 0; cell--) {
        let m = 0; let mx = 0; let my = 0;
        for (let slot = cell * 4; slot < cell * 4 + 4; slot++) {
          const there = children[slot];
          if (there > 0) { m += mass[there]; mx += massX[there] * mass[there]; my += massY[there] * mass[there]; }
          for (let dot = there; dot < 0; dot = next[-dot - 1]) { m++; mx += x[-dot - 1]; my += y[-dot - 1]; }
        }
        mass[cell] = m;
        massX[cell] = m ? mx / m : 0;
        massY[cell] = m ? my / m : 0;
      }
    }

    const stack = new Int32Array(DEEPEST * 4 + 8);
    const stackSize = new Float64Array(DEEPEST * 4 + 8);

    function pushStep() {
      buildTree();
      const strength = push * heat;
      for (let i = 0; i < count; i++) {
        const px = x[i];
        const py = y[i];
        let ax = 0;
        let ay = 0;
        let top = 1;
        stack[0] = 0;
        stackSize[0] = rootSize;
        while (top > 0) {
          const cell = stack[--top];
          const size = stackSize[top];
          const dx = px - massX[cell];
          const dy = py - massY[cell];
          const far = dx * dx + dy * dy;
          if (size * size < THETA2 * far) {
            const by = mass[cell] / far;
            ax += dx * by;
            ay += dy * by;
            continue;
          }
          for (let slot = cell * 4; slot < cell * 4 + 4; slot++) {
            const there = children[slot];
            if (there > 0) { stack[top] = there; stackSize[top++] = size / 2; continue; }
            for (let dot = there; dot < 0; dot = next[-dot - 1]) {
              const j = -dot - 1;
              if (j === i) continue;
              let ox = px - x[j];
              const oy = py - y[j];
              if (ox === 0 && oy === 0) ox = i < j ? -1 : 1; // which way does not matter, only that they part
              const by = 1 / Math.max(1, ox * ox + oy * oy);
              ax += ox * by;
              ay += oy * by;
            }
          }
        }
        vx[i] += ax * strength;
        vy[i] += ay * strength;
      }
    }

    // --- Dots that overlap, found over a grid whose squares are as wide as two of the largest ---

    let largest = 1;
    for (const r of radii) if (r > largest) largest = r;
    const square = largest * 2 + gap;
    let buckets = 16;
    while (buckets < count * 2) buckets *= 2;
    const first = new Int32Array(buckets);
    const nextIn = new Int32Array(count);
    const bucketOf = (gx, gy) => (Math.imul(gx, 73856093) ^ Math.imul(gy, 19349663)) & (buckets - 1);

    function apart(i, j) {
      let dx = x[i] - x[j];
      const dy = y[i] - y[j];
      const wanted = radii[i] + radii[j] + gap;
      let far2 = dx * dx + dy * dy;
      if (far2 >= wanted * wanted) return;
      if (far2 === 0) { dx = i < j ? -0.01 : 0.01; far2 = 0.0001; }
      const far = Math.sqrt(far2);
      const by = (wanted - far) / far * 0.5;
      const share = radii[j] ** 2 / (radii[i] ** 2 + radii[j] ** 2); // the smaller one gives way
      x[i] += dx * by * share;
      y[i] += dy * by * share;
      x[j] -= dx * by * (1 - share);
      y[j] -= dy * by * (1 - share);
    }

    function apartStep() {
      first.fill(-1);
      for (let i = 0; i < count; i++) {
        const gx = Math.floor(x[i] / square);
        const gy = Math.floor(y[i] / square);
        for (let ny = gy - 1; ny <= gy + 1; ny++) {
          for (let nx = gx - 1; nx <= gx + 1; nx++) {
            // Dots of another square can share the bucket; apart() measures, so they cost time only.
            for (let j = first[bucketOf(nx, ny)]; j >= 0; j = nextIn[j]) apart(i, j);
          }
        }
        const bucket = bucketOf(gx, gy);
        nextIn[i] = first[bucket];
        first[bucket] = i;
      }
    }

    const isSettled = () => count === 0 || heat <= COLDEST;

    /** One step. Does nothing once it is settled. */
    function step() {
      if (isSettled()) return;
      steps++;
      heat *= 1 - COOLING;
      if (steps >= STEPS) heat = COLDEST;
      springStep();
      pushStep();
      for (let i = 0; i < count; i++) {
        const by = (degree[i] ? pull : pullLoose) * heat;
        vx[i] = (vx[i] - x[i] * by) * FRICTION;
        vy[i] = (vy[i] - y[i] * by) * FRICTION;
        x[i] += vx[i];
        y[i] += vy[i];
      }
      apartStep();
      if (center >= 0) x[center] = y[center] = vx[center] = vy[center] = 0;
    }

    return { x, y, step, isSettled, steps: () => steps };
  }

  const api = { createGraphLayout };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.NoteGraphLayout = api;
})(typeof self !== 'undefined' ? self : globalThis);
