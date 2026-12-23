// note-graph-model.js: the notes graph as data: which notes, which links, whose
// neighbors, which words match, which color.
//
// buildNoteGraph() turns main's answer (notes-graph, link-index.js) into one
// graph; partOf() takes the notes of a range out of it, numbered anew, in the
// form the layout and the picture use. Pure: no DOM.

(function (root) {
  const MOST_COLORS = 6; // more than that cannot be told apart; the other folders share one
  const fold = (text) => text.normalize('NFC').toLowerCase();

  /**
   * → { notes, folders }
   *   notes    { id, path, title, where, kind, folder, to, from }, in the order of their ids, so that
   *            the order in which main found them changes nothing. `to` and `from` are places in `notes`.
   *            One that does not exist has kind 'missing', no path, and folder -1.
   *   folders  { name, count, color }, the largest first; color 0 to MOST_COLORS - 1, or -1 for the rest
   */
  function buildNoteGraph({ folders: names, notes: found, missing, links }) {
    const counts = names.map((name, i) => ({ name, i, count: 0 }));
    for (const note of found) counts[note.folder].count++;
    counts.sort((a, b) => b.count - a.count || (a.name < b.name ? -1 : a.name > b.name ? 1 : a.i - b.i));
    const folderAt = [];
    const folders = counts.filter((f) => f.count).map(({ name, count, i }, at) => {
      folderAt[i] = at;
      return { name, count, color: at < MOST_COLORS ? at : -1 };
    });
    const all = [
      ...found.map((note) => ({ ...note, id: note.path, folder: folderAt[note.folder] })),
      ...missing.map((name) => ({ id: '\uffff' + fold(name), kind: 'missing', path: null, title: name, where: '', folder: -1 })),
    ].map((note, was) => ({ note, was }));
    all.sort((a, b) => (a.note.id < b.note.id ? -1 : a.note.id > b.note.id ? 1 : a.was - b.was));
    const now = [];
    const notes = all.map(({ note, was }, at) => {
      now[was] = at;
      return { ...note, words: fold(`${note.title} ${note.where}`), to: [], from: [] };
    });
    for (let l = 0; l < links.length; l += 2) {
      notes[now[links[l]]].to.push(now[links[l + 1]]);
      notes[now[links[l + 1]]].from.push(now[links[l]]);
    }
    for (const note of notes) { note.to.sort((a, b) => a - b); note.from.sort((a, b) => a - b); }
    return { notes, folders };
  }

  /** The places of a note and of all that are at most `steps` links away, whichever way the links go. */
  function neighborsOf(graph, center, steps) {
    const found = new Set([center]);
    let edge = [center];
    for (let step = 0; step < steps && edge.length; step++) {
      const next = [];
      for (const at of edge) {
        for (const list of [graph.notes[at].to, graph.notes[at].from]) {
          for (const other of list) if (!found.has(other)) { found.add(other); next.push(other); }
        }
      }
      edge = next;
    }
    return [...found].sort((a, b) => a - b);
  }

  /** The larger, the more links it has. */
  const radiusOf = (degree) => 4 + Math.min(10, Math.sqrt(degree) * 1.5);

  /**
   * The notes at `places` and the links between them.
   *   notes   of the graph, in the same order; `at` finds one by its place there
   *   links   Int32Array [a, b, ...] of places in `notes`, a pair that links both ways once
   *   near    for each note the notes it has a line to
   *   radii   Float32Array
   */
  function partOf(graph, places) {
    const at = new Map(places.map((place, i) => [place, i]));
    const links = [];
    const near = places.map(() => new Set());
    places.forEach((place, i) => {
      for (const target of graph.notes[place].to) {
        const j = at.get(target);
        if (j === undefined || near[i].has(j)) continue;
        near[i].add(j);
        near[j].add(i);
        links.push(i, j);
      }
    });
    return {
      notes: places.map((place) => graph.notes[place]), at, near,
      links: Int32Array.from(links),
      radii: Float32Array.from(near, (set) => radiusOf(set.size)),
    };
  }

  /** For each note whether every word of `query` is in its title or its folder; null for no query. */
  function matching(notes, query) {
    const words = fold(query).split(/\s+/).filter(Boolean);
    if (!words.length) return null;
    return notes.map((note) => words.every((word) => note.words.includes(word)));
  }

  // ── Colors, from the terminal's theme ───────────────────────────────

  function rgb(hex) {
    const digits = /^#([0-9a-f]{6})$/i.exec(hex);
    return digits ? [0, 2, 4].map((i) => parseInt(digits[1].slice(i, i + 2), 16)) : [128, 128, 128];
  }
  const mix = (a, b, share) => '#' + rgb(a).map((v, i) => Math.round(v + (rgb(b)[i] - v) * share).toString(16).padStart(2, '0')).join('');
  function luminance(hex) {
    const [r, g, b] = rgb(hex).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  function contrast(a, b) {
    const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (high + 0.05) / (low + 0.05);
  }

  /** `color`, moved away from the background as far as it takes to be read on it. */
  function readable(color, background, least) {
    const end = luminance(background) < 0.18 ? '#ffffff' : '#000000';
    let found = color;
    for (let share = 0.1; contrast(found, background) < least && share <= 1; share += 0.1) found = mix(color, end, share);
    return found;
  }

  function graphColors(theme) {
    const { background, foreground } = theme;
    const text = readable(foreground, background, 7);
    return {
      background, text,
      isDark: luminance(background) < 0.18,
      raised: mix(background, text, 0.08),
      border: mix(background, text, 0.2),
      line: mix(background, text, 0.32),
      muted: readable(mix(background, text, 0.6), background, 4.5),
      accent: readable(theme.blue, background, 4.5),
      missing: readable(theme.red, background, 4.5),
      other: readable(mix(background, text, 0.5), background, 3),
      folders: [theme.blue, theme.yellow, theme.magenta, theme.green, theme.cyan, theme.brightWhite]
        .map((color) => readable(color, background, 3)),
    };
  }

  const api = { buildNoteGraph, neighborsOf, partOf, matching, graphColors, contrast, MOST_COLORS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.NoteGraphModel = api;
})(typeof window !== 'undefined' ? window : globalThis);
