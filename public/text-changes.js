// text-changes.js: what differs between two versions of a text, line by line.
//
// A viewer that puts a file's new text in the place of all of the old one loses
// the cursor, the reading place and what the change was. With the lines that
// differ, all three stay. No DOM.
(function (root) {
  // Above this many different lines the search is not worth its time: the text
  // between the first and the last difference is then one change.
  const MAX_DIFFERENT = 1500;
  // How much of the new text's start is looked for in the old one.
  const START_CHARS = 400;

  /**
   * The parts that differ in two lists, as [aFrom, aTo, bFrom, bTo], in order.
   * Myers' greedy search from the front, on what is left between the equal ends.
   */
  function differingParts(a, b, maxDifferent = MAX_DIFFERENT) {
    let start = 0;
    let endA = a.length;
    let endB = b.length;
    while (start < endA && start < endB && a[start] === b[start]) start++;
    while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
    if (start === endA && start === endB) return [];
    const whole = [[start, endA, start, endB]];
    const n = endA - start;
    const m = endB - start;
    if (!n || !m) return whole;

    const max = Math.min(n + m, maxDifferent);
    const reach = new Int32Array(2 * max + 3);
    const at = max + 1;
    const steps = [];
    let found = -1;
    for (let d = 0; d <= max && found < 0; d++) {
      steps.push(reach.slice(at - d - 1, at + d + 2));
      for (let k = -d; k <= d; k += 2) {
        const down = k === -d || (k !== d && reach[at + k - 1] < reach[at + k + 1]);
        let x = down ? reach[at + k + 1] : reach[at + k - 1] + 1;
        let y = x - k;
        while (x < n && y < m && a[start + x] === b[start + y]) { x++; y++; }
        reach[at + k] = x;
        if (x >= n && y >= m) { found = d; break; }
      }
    }
    if (found < 0) return whole;

    // Back along the way that got there; neighbours become one part.
    const parts = [];
    let x = n;
    let y = m;
    for (let d = found; d > 0; d--) {
      const before = steps[d];
      const get = k => before[k + d + 1];
      const k = x - y;
      const down = k === -d || (k !== d && get(k - 1) < get(k + 1));
      const fromK = down ? k + 1 : k - 1;
      const fromX = get(fromK);
      const fromY = fromX - fromK;
      const toX = down ? fromX : fromX + 1;
      const toY = down ? fromY + 1 : fromY;
      const last = parts[0];
      if (last && last[0] === start + toX && last[2] === start + toY) { last[0] = start + fromX; last[2] = start + fromY; }
      else parts.unshift([start + fromX, start + toX, start + fromY, start + toY]);
      x = fromX;
      y = fromY;
    }
    return parts;
  }

  // With their line ends, so that the lengths add up.
  const linesOf = text => text.match(/[^\n]*\n|[^\n]+$/g) || [];

  /** The end of a log that has grown: the old end without its start, and more after it. */
  function movedOn(before, after) {
    const from = after.length > START_CHARS ? before.indexOf(after.slice(0, START_CHARS)) : -1;
    if (from <= 0 || !after.startsWith(before.slice(from))) return null;
    const kept = before.length - from;
    return [{ from: 0, to: from, insert: '' }, { from: before.length, to: before.length, insert: after.slice(kept) }]
      .filter(change => change.from < change.to || change.insert);
  }

  /** The edits that make `after` of `before`: [{ from, to, insert }], places in `before`, in order. */
  function changesBetween(before, after) {
    if (before === after) return [];
    if (after.startsWith(before)) return [{ from: before.length, to: before.length, insert: after.slice(before.length) }];
    const moved = movedOn(before, after);
    if (moved) return moved;
    const a = linesOf(before);
    const b = linesOf(after);
    const changes = [];
    let line = 0;
    let place = 0;
    const placeOf = to => { while (line < to) place += a[line++].length; return place; };
    for (const [aFrom, aTo, bFrom, bTo] of differingParts(a, b)) {
      changes.push({ from: placeOf(aFrom), to: placeOf(aTo), insert: b.slice(bFrom, bTo).join('') });
    }
    return changes;
  }

  /** Where the edits are afterwards: [{ from, to }], from === to where something only went away. */
  function placesAfter(changes) {
    let shift = 0;
    return changes.map(({ from, to, insert }) => {
      const place = { from: from + shift, to: from + shift + insert.length };
      shift += insert.length - (to - from);
      return place;
    });
  }

  const api = { differingParts, changesBetween, placesAfter };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TextChanges = api;
})(typeof window !== 'undefined' ? window : globalThis);
