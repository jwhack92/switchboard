// note-graph-list.js: the notes of the graph and their links as a list, for the
// keyboard and for screen readers. The same notes as in the picture; what the
// picture dims, for the filter, is left out here.
//
// Depends on: note-list.js (plural)

(function (root) {
  const ROWS_AT_ONCE = 200; // thousands of rows at once would hold the window
  const LINKS_AT_ONCE = 200;

  const make = (tag, className, text) => {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (tag === 'button') el.type = 'button';
    if (text !== undefined) el.textContent = text;
    return el;
  };

  /** open(note): the user chose it. */
  function createNoteGraphList(open) {
    const el = make('div', 'note-graph-list');
    const words = make('div', 'note-graph-list-words');
    const rows = make('ul');
    const more = make('button', 'note-graph-btn note-graph-more');
    el.append(words, rows, more);
    let part = null;
    let left = [];

    function name(note) {
      if (note.kind === 'missing') return make('span', 'note-graph-missing', `${note.title} (does not exist)`);
      const button = make('button', 'note-graph-open', note.title);
      button.title = note.path;
      button.addEventListener('click', () => open(note));
      return button;
    }

    /** The links of a note that are in the range: [words before it, the other note]. */
    function linksOf(place, note, graph) {
      const inRange = (list) => list.filter((other) => part.at.has(other)).map((other) => graph.notes[other]);
      return [...inRange(note.to).map((other) => ['Links to', other]), ...inRange(note.from).map((other) => ['Linked from', other])];
    }

    function row(place, graph) {
      const note = graph.notes[place];
      const item = make('li');
      const line = make('div', 'note-graph-row');
      line.append(name(note), make('span', 'note-graph-where', note.where));
      item.append(line);
      const links = linksOf(place, note, graph);
      if (!links.length) { line.append(make('span', 'note-graph-none', 'no links')); return item; }
      const toggle = make('button', 'note-graph-toggle', window.NoteList.plural(links.length, 'link', 'links'));
      toggle.setAttribute('aria-expanded', 'false');
      toggle.setAttribute('aria-label', `${toggle.textContent} of ${note.title}`);
      line.append(toggle);
      let list = null;
      toggle.addEventListener('click', () => {
        if (!list) {
          list = make('ul', 'note-graph-sub');
          list.hidden = true;
          for (const [before, other] of links.slice(0, LINKS_AT_ONCE)) {
            const entry = make('li');
            entry.append(make('span', 'note-graph-way', before), name(other));
            list.append(entry);
          }
          if (links.length > LINKS_AT_ONCE) list.append(make('li', '', `and ${links.length - LINKS_AT_ONCE} more`));
          item.append(list);
        }
        list.hidden = !list.hidden;
        toggle.setAttribute('aria-expanded', String(!list.hidden));
      });
      return item;
    }

    let shownGraph = null;
    function addRows() {
      rows.append(...left.splice(0, ROWS_AT_ONCE).map((place) => row(place, shownGraph)));
      more.hidden = !left.length;
      more.textContent = `Show ${Math.min(left.length, ROWS_AT_ONCE)} more of ${left.length}`;
    }
    more.addEventListener('click', () => {
      const at = rows.children.length;
      addRows();
      rows.children[at]?.querySelector('button')?.focus();
    });

    return {
      el,
      /** matches: matching() for the notes of the part, or null. */
      show(graph, nextPart, matches) {
        part = nextPart;
        shownGraph = graph;
        const places = [...part.at.keys()].filter((_place, i) => !matches || matches[i]);
        const { notes } = graph;
        places.sort((a, b) => (notes[a].kind === 'missing') - (notes[b].kind === 'missing')
          || notes[a].title.localeCompare(notes[b].title, 'en') || a - b);
        left = places;
        words.textContent = places.length ? '' : 'No note matches the filter.';
        rows.replaceChildren();
        addRows();
        el.scrollTop = 0;
      },
      clear() { part = null; left = []; words.textContent = ''; rows.replaceChildren(); more.hidden = true; },
    };
  }

  root.NoteGraphList = { createNoteGraphList };
})(window);
