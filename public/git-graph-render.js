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
    'var(--c-lane-1)', 'var(--c-lane-2)', 'var(--c-lane-3)', 'var(--c-lane-4)', 'var(--c-lane-5)', 'var(--c-lane-6)',
    'var(--c-lane-7)', 'var(--c-lane-8)', 'var(--c-lane-9)', 'var(--c-lane-10)', 'var(--c-lane-11)', 'var(--c-lane-12)',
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
    const times = rows.map(row => time(row.commitDate)); // each date is read once: there can be thousands
    for (const stash of [...(stashes || [])].sort((a, b) => time(a.date) - time(b.date))) {
      // A stash whose commit is not loaded yet waits for the page that has it.
      const base = stash.baseHash ? at(stash.baseHash) : -1;
      if (base < 0) continue;
      const when = time(stash.date);
      const older = times.findIndex(other => other < when);
      const place = older < 0 ? base : Math.min(older, base);
      times.splice(place, 0, when);
      rows.splice(place, 0, {
        kind: 'stash', hash: stash.hash, parents: [stash.baseHash], subject: stash.message, authorName: '',
        authorDate: stash.date, commitDate: stash.date, stashIndex: stash.index,
      });
    }
    // On another branch's list the open changes have no place. Where only the
    // page with HEAD is missing, gitGraphNotes says so.
    if (uncommitted && (!head || at(head) >= 0)) {
      rows.unshift({
        kind: 'uncommitted', hash: '', parents: head ? [head] : [], authorName: '', authorDate: '',
        subject: uncommittedText(uncommitted),
      });
    }
    return rows;
  }

  const uncommittedText = ({ count, more }) => `Uncommitted changes (${count}${more ? '+' : ''})`;

  /** What the list does not show, a line each. all: it is the list of all branches, where HEAD has a place. */
  function gitGraphNotes({ commits, head, uncommitted, refs, statusUnknown, refsUnknown, refsTruncated }, all) {
    const notes = [];
    if (all && uncommitted && head && !commits.some(commit => commit.hash === head)) {
      notes.push(`${uncommittedText(uncommitted)} have no row in this list: the commit they were made on is further down and not loaded.`);
    }
    if (statusUnknown) notes.push('Uncommitted changes are not shown: git could not list them.');
    if (refsUnknown) notes.push('The names of the branches and tags are missing: git could not list them.');
    if (refsTruncated) notes.push(`Only ${refs.length.toLocaleString()} of the names of branches and tags are shown: this repository has more.`);
    return notes;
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

  /**
   * The lines of the graph, and how wide it is. `layout` is
   * computeGitGraphLayout(rows). A line goes from row `first` to row `last`, so
   * a part of the list can be drawn with the lines that pass it.
   */
  function gitGraphLines(rows, layout) {
    const indexOf = new Map(rows.map((row, i) => [row.hash, i]));
    let lanes = 1;
    const lines = [];
    layout.forEach((place, i) => {
      lanes = Math.max(lanes, place.lane + 1);
      place.edges.forEach((edge, n) => {
        lanes = Math.max(lanes, edge.viaLane + 1);
        const target = indexOf.get(edge.parentHash);
        const loaded = target !== undefined;
        // A parent that is not loaded: the line runs on past the last row.
        const to = loaded ? [laneX(edge.toLane), rowY(target)] : [laneX(edge.viaLane), (rows.length + 1) * ROW];
        const end = loaded ? target : rows.length;
        lines.push({
          first: Math.min(i, end), last: Math.max(i, end),
          from: [laneX(place.lane), rowY(i)], to, via: laneX(edge.viaLane),
          // A second parent's line has the color of the lane it goes down.
          color: COLORS[(n && loaded ? layout[target] : place).colorIndex % COLORS.length],
        });
      });
    });
    return { width: lanes * LANE + 4, lines };
  }

  /** The graph beside the rows `from` up to `to`, as one <svg>. */
  function gitGraphSvg(rows, layout, { width, lines }, from, to) {
    const height = (to - from) * ROW;
    const svg = svgElement('svg', { width, height, viewBox: `0 ${from * ROW} ${width} ${height}`, 'aria-hidden': 'true' });
    for (const line of lines) {
      if (line.last < from || line.first >= to) continue;
      svg.appendChild(svgElement('path', { d: gitGraphEdge(...line.from, ...line.to, line.via), fill: 'none', stroke: line.color, 'stroke-width': 1.6 }));
    }
    for (let i = from; i < to; i += 1) { // over the lines
      const { kind, isHead } = rows[i];
      const [x, y] = [laneX(layout[i].lane), rowY(i)];
      const color = COLORS[layout[i].colorIndex % COLORS.length];
      const hollow = isHead || kind === 'uncommitted';
      svg.appendChild(kind === 'stash'
        ? svgElement('rect', { x: x - 3, y: y - 3, width: 6, height: 6, fill: color, transform: `rotate(45 ${x} ${y})` })
        : svgElement('circle', { cx: x, cy: y, r: RADIUS, fill: hollow ? 'var(--c-raised-19)' : color, stroke: color, 'stroke-width': 2 }));
    }
    return svg;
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

  const api = { gitGraphDate, gitGraphRows, gitGraphNotes, gitGraphEdge, gitGraphLines, gitGraphSvg, gitGraphEl, gitGraphFind, gitGraphDiffLines, GG_ROW_HEIGHT: ROW };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else Object.assign(root, api);
})(typeof window !== 'undefined' ? window : globalThis);
