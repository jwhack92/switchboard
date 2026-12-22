// note-graph-draw.js: draws the notes graph on a canvas.
//
// Dots and lines of one look go into one path each: a call per dot would take
// too long with thousands of them. Labels are drawn only where they fit
// (placeLabels), the notes with the most links first.
//
// Depends on: note-graph-geometry.js

(function (root) {
  const MOST_LABELS = 160;
  const MOST_LETTERS = 32;
  const LINES_AT_ONCE = 400; // one path of ten thousand lines draws far slower than many short ones
  const FONT = '12px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';

  const shorten = (text) => {
    const letters = [...text.replace(/\s+/g, ' ').trim()];
    return letters.length > MOST_LETTERS ? letters.slice(0, MOST_LETTERS - 1).join('').trimEnd() + '\u2026' : letters.join('');
  };

  function createGraphPicture(canvas) {
    const { dotSize, placeLabels } = root.NoteGraphGeometry;
    const context = canvas.getContext('2d', { alpha: false });
    const texts = new Map(); // title → { text, width }

    function textOf(title) {
      let known = texts.get(title);
      if (!known) {
        const text = shorten(title);
        known = { text, width: context.measureText(text).width };
        texts.set(title, known);
      }
      return known;
    }

    /**
     * width, height   of the canvas in CSS pixels; scale: device pixels in one of them
     * view, colors    note-graph-geometry.js, note-graph-model.js
     * part, x, y      what is where; x is null before the first places are known
     * folders         of the graph
     * lit             the dot that is pointed at or has the keyboard, or -1
     * ringed          the dot that has the keyboard, or -1
     * center          the open note, or -1
     * matches         matching() of the filter, or null
     */
    function draw({ width, height, scale, view, colors, part, x, y, folders, lit, ringed, center, matches }) {
      const c = context;
      c.setTransform(scale, 0, 0, scale, 0, 0);
      c.globalAlpha = 1;
      c.fillStyle = colors.background;
      c.fillRect(0, 0, width, height);
      if (!x) return;
      const count = x.length;
      const sx = new Float32Array(count);
      const sy = new Float32Array(count);
      const size = new Float32Array(count);
      const isIn = new Uint8Array(count);
      for (let i = 0; i < count; i++) {
        sx[i] = x[i] * view.k + view.x;
        sy[i] = y[i] * view.k + view.y;
        size[i] = dotSize(part.radii[i], view.k);
        isIn[i] = sx[i] > -20 && sx[i] < width + 20 && sy[i] > -20 && sy[i] < height + 20 ? 1 : 0;
      }
      const isNear = (i) => lit < 0 || i === lit || part.near[lit].has(i);
      const isBright = (i) => isNear(i) && (!matches || matches[i] || i === lit);

      // --- Lines: the faint ones, the others, those of the dot that is pointed at ---
      const lines = [[], [], []];
      for (let l = 0; l < part.links.length; l += 2) {
        const a = part.links[l];
        const b = part.links[l + 1];
        if (Math.max(sx[a], sx[b]) < 0 || Math.min(sx[a], sx[b]) > width || Math.max(sy[a], sy[b]) < 0 || Math.min(sy[a], sy[b]) > height) continue;
        const isLit = a === lit || b === lit;
        lines[isLit ? 2 : lit >= 0 || (matches && !(matches[a] && matches[b])) ? 0 : 1].push(a, b);
      }
      const isDense = part.links.length > 2000;
      const stroke = (list, color, alpha, thick) => {
        c.strokeStyle = color;
        c.globalAlpha = alpha;
        c.lineWidth = thick;
        for (let from = 0; from < list.length; from += LINES_AT_ONCE * 2) {
          c.beginPath();
          for (let l = from; l < Math.min(list.length, from + LINES_AT_ONCE * 2); l += 2) {
            c.moveTo(sx[list[l]], sy[list[l]]);
            c.lineTo(sx[list[l + 1]], sy[list[l + 1]]);
          }
          c.stroke();
        }
      };
      // One pixel of the screen, however it is scaled. Ten thousand wider lines took 90 ms a frame at 200 percent, these 20.
      const thin = isDense ? 1 / scale : 1;
      const strong = isDense ? Math.min(2, scale) ** 0.5 : 1; // thinner lines look fainter
      stroke(lines[0], colors.line, isDense ? 0.18 * strong : 0.3, thin);
      stroke(lines[1], colors.line, isDense && view.k < 0.8 ? 0.35 * strong : 1, thin);
      stroke(lines[2], colors.accent, 1, 1.5);

      // --- Dots, by look ---
      const looks = new Map();
      for (let i = 0; i < count; i++) {
        if (!isIn[i]) continue;
        const note = part.notes[i];
        const color = note.kind === 'missing' ? 'missing' : folders[note.folder].color;
        const key = `${isBright(i) ? 1 : 0} ${color}`;
        if (!looks.has(key)) looks.set(key, { isBright: isBright(i), color, dots: [] });
        looks.get(key).dots.push(i);
      }
      const inOrder = [...looks.values()].sort((a, b) => a.isBright - b.isBright || (a.color < b.color ? -1 : 1));
      for (const { isBright: bright, color, dots } of inOrder) {
        const isMissing = color === 'missing';
        c.globalAlpha = bright ? 1 : 0.22;
        c.beginPath();
        for (const i of dots) {
          c.moveTo(sx[i] + size[i], sy[i]);
          c.arc(sx[i], sy[i], size[i], 0, Math.PI * 2);
        }
        // A note that does not exist is an empty, dashed ring: told apart without its color too.
        c.fillStyle = isMissing ? colors.background : color < 0 ? colors.other : colors.folders[color];
        c.fill();
        c.lineWidth = isMissing ? 1.4 : 1;
        c.strokeStyle = isMissing ? colors.missing : colors.background; // the latter parts dots from the lines
        if (isMissing && view.k > 0.8) c.setLineDash([2.5, 2]); // on a tiny ring the dashes are only specks
        if (isMissing || view.k > 0.4) c.stroke();
        c.setLineDash([]);
      }
      c.globalAlpha = 1;
      const ring = (i, color, thick, away) => {
        c.strokeStyle = color;
        c.lineWidth = thick;
        c.beginPath();
        c.arc(sx[i], sy[i], size[i] + away, 0, Math.PI * 2);
        c.stroke();
      };
      if (center >= 0) ring(center, colors.text, 2, 3);
      if (lit >= 0) ring(lit, colors.accent, 2, 3);
      if (ringed >= 0) { ring(ringed, colors.background, 5, 5); ring(ringed, colors.text, 2, 5); }

      // --- Labels ---
      const rank = (i) => (i === lit ? 2e6 : i === center ? 1e6 : 0) + part.near[i].size;
      const candidates = [];
      for (let i = 0; i < count; i++) if (isIn[i] && isBright(i)) candidates.push(i);
      candidates.sort((a, b) => rank(b) - rank(a) || a - b);
      // From far away only the hubs have a name: hundreds of names are no picture.
      const isOverview = count > 150 && lit < 0 && !matches;
      const most = isOverview ? Math.min(MOST_LABELS, Math.max(14, Math.round(MOST_LABELS * view.k))) : MOST_LABELS;
      c.font = FONT;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.lineJoin = 'round';
      const wanted = candidates.slice(0, most).map((i) => ({ i, x: sx[i], y: sy[i], r: size[i] + (i === lit || i === center ? 5 : 0), w: textOf(part.notes[i].title).width, isSure: i === center }));
      const dots = candidates.slice(0, 400).map((i) => ({ i, x: sx[i], y: sy[i], r: size[i] }));
      for (const { i, x: lx, y: ly } of placeLabels(wanted, dots, width, height)) {
        const { text } = textOf(part.notes[i].title);
        const px = Math.round(lx * scale) / scale;
        const py = Math.round(ly * scale) / scale;
        c.strokeStyle = colors.background;
        c.lineWidth = 4;
        c.strokeText(text, px, py);
        c.fillStyle = part.notes[i].kind === 'missing' ? colors.missing : i === lit || i === center || isOverview ? colors.text : colors.muted;
        c.fillText(text, px, py);
      }
    }

    return { draw };
  }

  root.NoteGraphDraw = { createGraphPicture };
})(window);
