// git-graph-render.js: how the History view's list is put together and drawn.
//
// Ported from doctly/switchboard fedffd5 (public/git-graph-render.js), and
// changed on the way: upstream returns HTML strings with escaped values in
// them. Everything here is an element, and every name, subject and path goes
// in through textContent or title, so there is nothing to escape.
// The rows all have one height, so a row's place is its number.

(function (root) {
  // The first four are the colors of the Git tab.
  const COLORS = [
    '#74cf86', '#8992dc', '#e0aa63', '#df7180', '#5fb3d9', '#c77dd4',
    '#d9c15f', '#5fd9c0', '#d98f5f', '#8fd95f', '#b58fe8', '#e85f8f',
  ];
  const ROW = 28;   // .gg-row height in git-graph.css
  const LANE = 14;
  const RADIUS = 4;
  const SVG = 'http://www.w3.org/2000/svg';
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  /** "2 Nov 2026 20:37", or '' for no date. */
  function gitGraphDate(value) {
    const date = new Date(value || NaN);
    if (Number.isNaN(date.getTime())) return '';
    const two = (n) => String(n).padStart(2, '0');
    return `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()} ${two(date.getHours())}:${two(date.getMinutes())}`;
  }

  /**
   * The rows of the list: the commits in git's order, each stash above the
   * commit it was taken from, and the uncommitted changes on top.
   */
  function gitGraphRows({ commits, stashes, uncommitted, head }) {
    // git's order lists every child before its parents. Sorting by date again
    // could put a rebased commit above its own child.
    const rows = commits.map(commit => ({ ...commit, kind: 'commit', isHead: commit.hash === head }));
    const at = (hash) => rows.findIndex(row => row.hash === hash);
    const time = (value) => new Date(value || 0).getTime();
    for (const stash of [...(stashes || [])].sort((a, b) => time(a.date) - time(b.date))) {
      // A stash whose commit is not loaded yet waits for the page that has it.
      const base = stash.baseHash ? at(stash.baseHash) : -1;
      if (base < 0) continue;
      const older = rows.findIndex(row => time(row.commitDate) < time(stash.date));
      rows.splice(older < 0 ? base : Math.min(older, base), 0, {
        kind: 'stash', hash: stash.hash, parents: [stash.baseHash], subject: stash.message, authorName: '',
        authorDate: stash.date, commitDate: stash.date, stashIndex: stash.index,
      });
    }
    // On another branch's list the open changes have no place.
    if (uncommitted && (!head || at(head) >= 0)) {
      rows.unshift({
        kind: 'uncommitted', hash: '', parents: head ? [head] : [], authorName: '', authorDate: '',
        subject: `Uncommitted changes (${uncommitted.count}${uncommitted.more ? '+' : ''})`,
      });
    }
    return rows;
  }

  // --- The lanes ---

  const laneX = (lane) => LANE / 2 + 2 + lane * LANE;
  const rowY = (index) => ROW / 2 + index * ROW;

  /** The line from (x1, y1) to (x2, y2). It runs down its own lane `via`, and bends only next to its two ends. */
  function gitGraphEdge(x1, y1, x2, y2, via) {
    const bend = (xa, ya, xb, yb) => {
      const mid = (ya + yb) / 2;
      return xa === xb ? ` L${xb} ${yb}` : ` C${xa} ${mid}, ${xb} ${mid}, ${xb} ${yb}`;
    };
    if (y2 - y1 <= ROW) return `M${x1} ${y1}` + bend(x1, y1, x2, y2);
    return `M${x1} ${y1}` + bend(x1, y1, via, y1 + ROW) + ` L${via} ${y2 - ROW}` + bend(via, y2 - ROW, x2, y2);
  }

  function svgElement(name, attributes) {
    const el = document.createElementNS(SVG, name);
    for (const [key, value] of Object.entries(attributes)) el.setAttribute(key, String(value));
    return el;
  }

  /** The graph beside the rows, as one <svg>. `layout` is computeGitGraphLayout(rows). */
  function gitGraphSvg(rows, layout) {
    const indexOf = new Map(rows.map((row, i) => [row.hash, i]));
    let lanes = 1;
    for (const place of layout) {
      lanes = Math.max(lanes, place.lane + 1, ...place.edges.map(edge => edge.viaLane + 1));
    }
    const width = lanes * LANE + 4;
    const height = rows.length * ROW;
    const svg = svgElement('svg', { width, height, viewBox: `0 0 ${width} ${height}`, 'aria-hidden': 'true' });
    const nodes = [];
    layout.forEach((place, i) => {
      const [x, y] = [laneX(place.lane), rowY(i)];
      place.edges.forEach((edge, n) => {
        const target = indexOf.get(edge.parentHash);
        const via = laneX(edge.viaLane);
        // A parent that is not loaded: the line runs on past the last row.
        const [tx, ty] = target === undefined ? [via, height + ROW] : [laneX(edge.toLane), rowY(target)];
        // A second parent's line has the color of the lane it goes down.
        const color = n && target !== undefined ? layout[target].colorIndex : place.colorIndex;
        svg.appendChild(svgElement('path', { d: gitGraphEdge(x, y, tx, ty, via), fill: 'none', stroke: COLORS[color % COLORS.length], 'stroke-width': 1.6 }));
      });
      const { kind, isHead } = rows[i];
      const color = COLORS[place.colorIndex % COLORS.length];
      const hollow = isHead || kind === 'uncommitted';
      nodes.push(kind === 'stash'
        ? svgElement('rect', { x: x - 3, y: y - 3, width: 6, height: 6, fill: color, transform: `rotate(45 ${x} ${y})` })
        : svgElement('circle', { cx: x, cy: y, r: RADIUS, fill: hollow ? '#14141a' : color, stroke: color, 'stroke-width': 2 }));
    });
    for (const node of nodes) svg.appendChild(node); // over the lines
    return { svg, width };
  }

  // --- Text ---

  /** An element with a class, and text that is only ever text. */
  function gitGraphEl(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined && text !== null) el.textContent = String(text);
    return el;
  }

  /** Which rows a search finds: a part of the subject, the author, the hash or a ref's name. */
  function gitGraphFind(rows, refsByHash, query) {
    const wanted = query.trim().toLowerCase();
    if (!wanted) return [];
    const found = [];
    rows.forEach((row, index) => {
      const refs = (refsByHash.get(row.hash) || []).map(ref => ref.name);
      if ([row.subject, row.authorName, row.hash, ...refs].some(text => String(text || '').toLowerCase().includes(wanted))) found.push(index);
    });
    return found;
  }

  /** A diff's lines, each with what it is. What a line starts with counts only inside a hunk. */
  function gitGraphDiffLines(diff) {
    let inHunk = false;
    return diff.replace(/\n$/, '').split('\n').map((text) => {
      if (text.startsWith('diff --')) inHunk = false;
      if (/^@@+ /.test(text)) { inHunk = true; return { kind: 'hunk', text }; }
      if (!inHunk) return { kind: 'header', text };
      return { kind: { '+': 'add', '-': 'remove' }[text[0]] || '', text };
    });
  }

  const api = { gitGraphDate, gitGraphRows, gitGraphEdge, gitGraphSvg, gitGraphEl, gitGraphFind, gitGraphDiffLines, GG_ROW_HEIGHT: ROW };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else Object.assign(root, api);
})(typeof window !== 'undefined' ? window : globalThis);
