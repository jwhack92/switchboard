// note-graph-view.js: the graph of the notes, over the main area.
//
// The Graph button of the Memory tab opens it, Escape and its Close button end
// it. Main answers once with every note and link (notes-graph); the range, the
// filter and the neighbors are worked out here (note-graph-model.js). A worker
// lays the dots out and sends their places, which are drawn when they come
// (note-graph-draw.js). While nothing changes nothing runs, and with the graph
// closed there is no worker at all.
//
// Everything in the main area that is behind the graph is inert meanwhile, so
// Tab and code that focuses a terminal cannot put the keyboard there. Whoever
// shows something else in the main area closes the graph: openNote() and
// hideAllViewers() say so, and for all others a viewer that appears is seen.
//
// Depends on: note-list.js, note-graph-model.js, note-graph-geometry.js,
//   note-graph-draw.js, note-graph-list.js, restoreFocusAfterAppDialog (dialogs.js)
// Depends on globals, when called: getTerminalTheme (terminal-themes.js),
//   noteOnScreen, openNote (note-view.js), viewHistory (view-history.js)

const GRAPH_WORKER = 'note-graph-worker.js';
const GRAPH_DRAG = 4;           // pixels the pointer may move in a click
const GRAPH_ZOOM_KEY = 1.25;
// What note-graph.css takes from the theme of the terminal.
const GRAPH_COLORS = ['--graph-background', '--graph-text', '--graph-muted', '--graph-raised', '--graph-border', '--graph-accent', '--graph-missing'];

let noteGraph = null;           // { close, refresh, place } while it is open
let noteGraphSteps = 1;         // as the user last chose it in this window

/** place: as place() gave it when the graph was left, to open it as it was. */
function openNoteGraph(place = null) {
  if (noteGraph) return;
  const { buildNoteGraph, neighborsOf, partOf, matching, graphColors } = window.NoteGraphModel;
  const geometry = window.NoteGraphGeometry;
  const { plural } = window.NoteList;
  const main = document.getElementById('main');

  const make = (tag, className, parent, text) => {
    const made = document.createElement(tag);
    if (className) made.className = className;
    if (tag === 'button') made.type = 'button';
    if (text !== undefined) made.textContent = text;
    if (parent) parent.append(made);
    return made;
  };

  // ── What it consists of ───────────────────────────────────────────

  const el = make('section', 'note-graph');
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', 'Graph of the notes');
  const bar = make('div', 'note-graph-bar', el);
  const ranges = make('div', 'note-graph-ranges', bar);
  ranges.setAttribute('role', 'group');
  ranges.setAttribute('aria-label', 'Range');
  const nearBtn = make('button', 'note-graph-btn', ranges, 'This note');
  const allBtn = make('button', 'note-graph-btn', ranges, 'Everything');
  allBtn.title = 'Every note and every link';
  const stepsEl = make('select', 'note-graph-steps', bar);
  stepsEl.setAttribute('aria-label', 'How many links away from the note');
  for (const steps of [1, 2, 3]) {
    const option = make('option', '', stepsEl, plural(steps, 'step', 'steps'));
    option.value = steps;
  }
  stepsEl.value = String(noteGraphSteps);
  const filterEl = make('input', 'note-graph-filter', bar);
  filterEl.type = 'text';
  filterEl.placeholder = 'Filter';
  filterEl.setAttribute('aria-label', 'Filter by title or folder');
  filterEl.spellcheck = false;
  if (place) filterEl.value = place.filter;
  const listBtn = make('button', 'note-graph-btn', bar, 'List');
  listBtn.title = 'The same notes and links as a list';
  listBtn.setAttribute('aria-pressed', 'false');
  const fitBtn = make('button', 'note-graph-btn', bar, 'Fit');
  fitBtn.title = 'Fit the picture to the window (0)';
  const closeBtn = make('button', 'note-graph-btn note-graph-close', bar, 'Close');
  closeBtn.title = 'Close (Esc)';

  const stage = make('div', 'note-graph-stage', el);
  const canvas = make('canvas', 'note-graph-canvas', stage);
  canvas.tabIndex = 0;
  canvas.setAttribute('role', 'application');
  canvas.setAttribute('aria-label', 'Picture of the notes. The arrow keys go from dot to dot, Enter opens the note, plus and minus zoom, 0 fits the picture. The List button shows the same as a list.');
  const wordsEl = make('div', 'note-graph-words', stage);
  wordsEl.setAttribute('role', 'status');
  const tip = make('div', 'note-graph-tip', stage);
  tip.setAttribute('role', 'status');
  tip.hidden = true;
  const list = window.NoteGraphList.createNoteGraphList(openFromGraph);
  list.el.hidden = true;
  el.append(list.el);
  const foot = make('div', 'note-graph-foot', el);
  const legend = make('ul', 'note-graph-legend', foot);
  legend.setAttribute('aria-label', 'Colors');
  const countEl = make('div', 'note-graph-count', foot);
  countEl.setAttribute('role', 'status');

  const colors = graphColors(getTerminalTheme());
  for (const name of GRAPH_COLORS) el.style.setProperty(name, colors[name.slice('--graph-'.length)]);
  el.style.colorScheme = colors.isDark ? 'dark' : 'light';
  const picture = window.NoteGraphDraw.createGraphPicture(canvas);
  const stillness = window.matchMedia('(prefers-reduced-motion: reduce)');

  // ── What is shown ─────────────────────────────────────────────────

  let closed = false;
  let graph = null;       // of everything; null until main has answered
  let isCut = false;
  let reading = false;
  let answered = '';      // main's last answer, to tell whether another one is new
  let asked = 0;
  // The note on screen. The one from before, which a session covers, is not what "This note" means.
  const openNow = place ? null : noteOnScreen()?.note;
  const openPath = place ? place.path : openNow?.panelPath || openNow?.path || null;
  let isNear = place ? place.isNear : !!openPath;
  let current = null;     // { graph, part, center } of the range that was chosen
  let shown = null;       // the same with x, y: what is on the canvas. It follows when the layout answers.
  let run = 0;
  let view = place?.view || { x: 0, y: 0, k: 1 };
  let isFitted = !place?.view; // until the user moves the picture
  let box = { width: 0, height: 0, scale: 1 };
  let hovered = -1;       // places in shown.part
  let focused = -1;
  let byKeys = false;     // whether the keyboard was used last, and `focused` is to be seen
  let matches = null;     // for shown.part
  let frame = 0;
  let isListed = false;

  const ringed = () => (byKeys && document.activeElement === canvas ? focused : -1);
  const lit = () => (hovered >= 0 ? hovered : ringed());
  const dots = () => ({ x: shown?.x || [], y: shown?.y || [], radii: shown?.part.radii || [] });

  function drawNow() {
    frame = 0;
    if (closed || isListed || document.hidden || !box.width) return;
    picture.draw({
      ...box, view, colors, matches, lit: lit(), ringed: ringed(), center: shown ? shown.center : -1,
      part: shown?.part, x: shown?.x || null, y: shown?.y, folders: shown?.graph.folders,
    });
    placeTip();
  }
  const redraw = () => { if (!frame && !document.hidden) frame = requestAnimationFrame(drawNow); };

  const fit = () => { view = geometry.fitView(dots(), box.width, box.height); };

  function placeTip() {
    const at = lit();
    tip.hidden = at < 0;
    if (at < 0) return;
    const note = shown.part.notes[at];
    if (tip.dataset.id !== note.id) {
      tip.dataset.id = note.id;
      const count = shown.part.near[at].size;
      const by = note.from.map((other) => shown.graph.notes[other].title);
      tip.replaceChildren();
      make('div', 'note-graph-tip-title', tip, note.title);
      make('div', '', tip, note.kind === 'missing'
        ? `Does not exist. Linked from ${by.slice(0, 3).join(', ')}${by.length > 3 ? ` and ${by.length - 3} more` : ''}.`
        : `${note.where} \u00b7 ${plural(count, 'link', 'links')}`);
    }
    const x = shown.x[at] * view.k + view.x;
    const y = shown.y[at] * view.k + view.y;
    const away = geometry.dotSize(shown.part.radii[at], view.k) + 12;
    const { offsetWidth: w, offsetHeight: h } = tip;
    tip.style.left = `${Math.max(6, Math.min(x - w / 2, box.width - w - 6))}px`;
    tip.style.top = `${y - away - h >= 6 ? y - away - h : Math.min(y + away, box.height - h - 6)}px`;
  }

  // ── The layout ────────────────────────────────────────────────────

  let worker = null;

  function startWorker() {
    try {
      worker = new Worker(GRAPH_WORKER);
    } catch (err) { noPicture(err); return; }
    worker.onerror = (err) => { err.preventDefault(); noPicture(err); };
    worker.onmessage = ({ data }) => {
      if (closed || data.run !== run) return;
      if (shown?.run !== run) {
        const before = shown;
        const id = before ? before.part.notes[focused]?.id : place?.dot; // the dot that had the keyboard
        const nextFocus = id ? current.part.notes.findIndex((note) => note.id === id) : -1;
        shown = { ...current, run };
        hovered = -1;
        focused = nextFocus >= 0 ? nextFocus : shown.center;
        matches = matching(shown.part.notes, filterEl.value);
      }
      shown.x = data.x;
      shown.y = data.y;
      if (isFitted) fit();
      if (data.settled) el.dataset.state = 'settled';
      sayWords();
      redraw();
    };
    if (document.hidden) worker.postMessage({ paused: true });
  }

  function noPicture(err) {
    if (closed) return; // a worker that is ended while it loads says that it could not
    console.error('[notes] the graph could not be laid out:', err.message);
    worker?.terminate();
    worker = null;
    showList(true);
    listBtn.disabled = true;
    countEl.textContent = 'The picture could not be made. The list has the same notes and links.';
  }

  /** Takes the notes of the range and has them laid out. isQuiet: the old picture stays until the new one is finished. */
  function showRange({ isQuiet = false, isAsLeft = false } = {}) {
    if (!graph) return;
    const center = openPath ? graph.notes.findIndex((note) => note.path === openPath) : -1;
    const places = !isNear ? graph.notes.map((_note, i) => i) : center < 0 ? [] : neighborsOf(graph, center, noteGraphSteps);
    const part = partOf(graph, places);
    current = { graph, part, center: part.at.get(center) ?? -1 };
    if (!isQuiet && !isAsLeft) isFitted = true;
    run++;
    el.dataset.state = 'moving';
    // Without motion the new picture takes a moment, and the old one is of something else.
    if (!isQuiet && stillness.matches) {
      shown = null;
      hovered = focused = -1;
    }
    // A few notes get room for their names.
    const spacing = places.length <= 40 ? 90 : places.length <= 200 ? 60 : 36;
    worker?.postMessage({
      run, quiet: isQuiet || stillness.matches,
      layout: { count: places.length, links: part.links, radii: part.radii, spacing, center: isNear ? current.center : -1 },
    });
    showLegend();
    showCount();
    if (isListed) showListRows();
    sayWords();
    redraw();
  }

  // ── Words, legend, list ───────────────────────────────────────────

  function sayWords(failed = '') {
    let text = failed;
    if (!text && !graph) text = 'The notes are being read.';
    else if (!text && !graph.notes.length) {
      text = reading ? 'The notes are being read.'
        : 'There are no notes yet. Memory files, handoffs and the .md files of the knowledge folders chosen in Settings appear here.';
    } else if (!text && isNear && !current.part.notes.length) text = 'The open note has no links to or from other notes. Everything shows all the others.';
    else if (!text && isNear && current.part.notes.length === 1) text = 'This note has no links to or from other notes.';
    else if (!text && !shown) text = 'The picture is being made.';
    if (wordsEl.textContent !== text) wordsEl.textContent = text;
    wordsEl.hidden = !text;
    wordsEl.classList.toggle('is-low', !!shown?.part.notes.length); // not over the one dot there is
  }

  function showCount() {
    const { part } = current;
    const missing = part.notes.filter((note) => note.kind === 'missing').length;
    const found = matching(part.notes, filterEl.value);
    const parts = [`${plural(part.notes.length - missing, 'note', 'notes')}, ${plural(part.links.length / 2, 'link', 'links')}`];
    if (missing) parts.push(`${plural(missing, 'linked note does', 'linked notes do')} not exist`);
    if (found) parts.push(`${plural(found.filter(Boolean).length, 'matches', 'match')} the filter`);
    if (isCut) parts.push('some links are left out, there are too many');
    if (reading) parts.push('more notes are being read');
    countEl.textContent = parts.join('. ') + '.';
  }

  function showLegend() {
    const { folders } = graph;
    const counts = new Map();
    let missing = 0;
    for (const note of current.part.notes) if (note.kind === 'missing') missing++; else counts.set(note.folder, (counts.get(note.folder) || 0) + 1);
    const entry = (name, count, color, className = '') => {
      const item = make('li', '', legend);
      const dot = make('span', `note-graph-swatch ${className}`, item);
      if (color) dot.style.background = color;
      make('span', 'note-graph-name', item, name).title = name;
      make('span', 'note-graph-number', item, String(count));
    };
    legend.replaceChildren();
    const others = [];
    for (const at of [...counts.keys()].sort((a, b) => a - b)) {
      if (folders[at].color < 0) others.push(at);
      else entry(folders[at].name, counts.get(at), colors.folders[folders[at].color]);
    }
    if (others.length) entry(others.length === 1 ? folders[others[0]].name : plural(others.length, 'other folder', 'other folders'), others.reduce((sum, at) => sum + counts.get(at), 0), colors.other);
    if (missing) entry('Does not exist', missing, '', 'is-missing');
  }

  const showListRows = () => { if (current) list.show(current.graph, current.part, matching(current.part.notes, filterEl.value)); };

  function showList(on) {
    isListed = on;
    listBtn.setAttribute('aria-pressed', String(on));
    list.el.hidden = !on;
    stage.hidden = on;
    fitBtn.disabled = on;
    if (on) showListRows(); else { list.clear(); redraw(); }
  }

  function showButtons() {
    nearBtn.disabled = !openPath;
    nearBtn.title = openPath ? 'The open note and the notes around it' : 'No note is open';
    nearBtn.setAttribute('aria-pressed', String(isNear));
    allBtn.setAttribute('aria-pressed', String(!isNear));
    stepsEl.hidden = !isNear;
  }

  // ── Main's answer ─────────────────────────────────────────────────

  async function load() {
    const own = ++asked;
    let answer;
    try { answer = await window.api.getNotesGraph(); } catch (err) {
      if (closed || own !== asked || graph) return; // what is on screen is better than nothing
      console.error('[notes] the graph could not be read:', err.message);
      sayWords('The notes could not be read. Close the graph and open it again.');
      return;
    }
    if (closed || own !== asked) return;
    const { reading: isReading, ...rest } = answer;
    const text = JSON.stringify(rest);
    const isFirst = !graph;
    const isSame = text === answered;
    reading = isReading;
    if (isSame) { showCount(); sayWords(); return; }
    answered = text;
    isCut = answer.isCut;
    graph = buildNoteGraph(answer);
    // A plan that nothing links to is in no picture: an empty one is not what the button is pressed for.
    if (isFirst && !place && isNear && !graph.notes.some((note) => note.path === openPath)) { isNear = false; showButtons(); }
    showRange({ isQuiet: !isFirst, isAsLeft: isFirst });
  }

  // ── Mouse and keyboard ────────────────────────────────────────────

  function openFromGraph(note) {
    if (note.kind === 'missing') return;
    openNote({ kind: note.kind, path: note.path, title: note.title }, { focus: true });
  }

  const pointOf = (e) => { const at = canvas.getBoundingClientRect(); return [e.clientX - at.left, e.clientY - at.top]; };
  let press = null; // { x, y, isDrag } while a button is down

  function hover(at) {
    if (at === hovered) return;
    hovered = at;
    canvas.style.cursor = at >= 0 && shown.part.notes[at].path ? 'pointer' : '';
    redraw();
  }
  function moved(next) {
    view = next;
    isFitted = false;
    redraw();
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const [x, y] = pointOf(e);
    press = { x, y, isDrag: false };
    canvas.setPointerCapture(e.pointerId);
    byKeys = false;
    redraw();
  });
  canvas.addEventListener('pointermove', (e) => {
    const [x, y] = pointOf(e);
    if (press) {
      if (!press.isDrag && Math.hypot(x - press.x, y - press.y) < GRAPH_DRAG) return;
      if (!press.isDrag) { hover(-1); canvas.classList.add('is-dragged'); }
      moved(geometry.panBy(view, x - press.x, y - press.y));
      press = { x, y, isDrag: true };
      return;
    }
    hover(geometry.dotAt(dots(), view, x, y));
  });
  const release = () => { press = null; canvas.classList.remove('is-dragged'); };
  canvas.addEventListener('pointerup', (e) => {
    const was = press;
    release();
    if (!was || was.isDrag || e.button !== 0) return;
    const at = geometry.dotAt(dots(), view, ...pointOf(e));
    if (at < 0) return;
    focused = at;
    openFromGraph(shown.part.notes[at]);
  });
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('pointerleave', () => { if (!press) hover(-1); });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const pixels = e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1);
    // A pinch on a touchpad comes as a wheel with Ctrl and small steps.
    const factor = Math.exp(-Math.max(-400, Math.min(400, pixels)) * (e.ctrlKey ? 0.01 : 0.002));
    moved(geometry.zoomAt(view, ...pointOf(e), factor));
    if (!press) hover(geometry.dotAt(dots(), view, ...pointOf(e))); // another dot, or none, is there now
  }, { passive: false });

  /** The keyboard goes to a dot, and the picture moves when the dot is outside. */
  function focusDot(at) {
    focused = at;
    byKeys = true;
    hovered = -1;
    const next = geometry.showPoint(view, shown.x[at], shown.y[at], box.width, box.height);
    if (next.x !== view.x || next.y !== view.y) moved(next);
    redraw();
  }
  /** Of the notes that match the filter, or of all, the one with the most links. */
  function mainDot() {
    let found = -1;
    shown.part.near.forEach((near, i) => {
      if ((!matches || matches[i]) && (found < 0 || near.size > shown.part.near[found].size)) found = i;
    });
    return found;
  }

  canvas.addEventListener('keydown', (e) => {
    if (!shown?.x || e.altKey || e.ctrlKey || e.metaKey) return;
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
      const { key } = e;
      const next = focused >= 0 ? geometry.nextDot(shown, focused, key) : mainDot();
      if (next >= 0) focusDot(next); else if (focused >= 0) focusDot(focused);
    } else if (e.key === 'Home') focusDot(shown.center >= 0 ? shown.center : mainDot());
    else if (e.key === 'Enter' && !e.repeat) {
      if (focused < 0 || !byKeys) return;
      openFromGraph(shown.part.notes[focused]);
    } else if (e.key === '+' || e.key === '=' || e.key === '-') {
      const [x, y] = ringed() >= 0 ? [shown.x[focused] * view.k + view.x, shown.y[focused] * view.k + view.y] : [box.width / 2, box.height / 2];
      moved(geometry.zoomAt(view, x, y, e.key === '-' ? 1 / GRAPH_ZOOM_KEY : GRAPH_ZOOM_KEY));
    } else if (e.key === '0') fitBtn.click();
    else return;
    e.preventDefault();
  });
  canvas.addEventListener('focus', () => {
    if (!canvas.matches(':focus-visible')) return;
    byKeys = true;
    if (focused < 0 && shown?.x) focused = mainDot();
    redraw();
  });
  canvas.addEventListener('blur', redraw);

  nearBtn.addEventListener('click', () => { isNear = true; showButtons(); showRange(); });
  allBtn.addEventListener('click', () => { isNear = false; showButtons(); showRange(); });
  stepsEl.addEventListener('change', () => { noteGraphSteps = Number(stepsEl.value); showRange(); });
  fitBtn.addEventListener('click', () => { isFitted = true; fit(); redraw(); });
  listBtn.addEventListener('click', () => showList(!isListed));
  closeBtn.addEventListener('click', () => closeNoteGraph());
  filterEl.addEventListener('input', () => {
    if (shown) matches = matching(shown.part.notes, filterEl.value);
    if (current) showCount();
    if (isListed) showListRows();
    redraw();
  });
  filterEl.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || isListed || !shown?.x) return;
    const at = mainDot();
    if (at < 0) return;
    e.preventDefault();
    canvas.focus();
    focusDot(at);
  });

  function onKey(e) {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    // A dialog that opened over the graph has this key to itself.
    if (document.activeElement?.closest('[class*="overlay"], .note-choice')) return;
    e.preventDefault();
    if (document.activeElement === filterEl && filterEl.value) {
      filterEl.value = '';
      filterEl.dispatchEvent(new Event('input'));
    } else closeNoteGraph();
  }

  // ── Its place in the window ───────────────────────────────────────

  // In device pixels, which CSS pixels are not at 125 or 150 percent: a canvas that is off by a
  // part of a pixel is stretched, and its text is blurred. It also tells of a move to another screen.
  const sizes = new ResizeObserver(([entry]) => {
    const { width, height } = stage.getBoundingClientRect();
    if (!width || !height) return; // the list has the room
    const [exact] = entry.devicePixelContentBoxSize;
    canvas.width = exact.inlineSize;
    canvas.height = exact.blockSize;
    const old = box;
    box = { width, height, scale: exact.inlineSize / width };
    if (isFitted) fit();
    else if (old.width) view = { ...view, x: view.x + (width - old.width) / 2, y: view.y + (height - old.height) / 2 };
    cancelAnimationFrame(frame);
    drawNow(); // a canvas that got a new size is black until then
  });

  const behind = [...main.children].filter((other) => !other.inert);
  const shownBefore = new Map(behind.map((other) => [other, other.style.display]));
  const others = new MutationObserver(() => {
    for (const other of behind) {
      const was = shownBefore.get(other);
      shownBefore.set(other, other.style.display);
      // The placeholder comes by itself when a session ends. Everything else the user asked for.
      if (was === 'none' && other.style.display !== 'none' && other.id !== 'placeholder') {
        closeNoteGraph({ focus: false });
        // It wanted the keyboard while it was still behind the graph, and did not get it.
        if (document.activeElement === document.body) restoreFocusAfterAppDialog(null);
        return;
      }
    }
  });

  function onVisible() {
    worker?.postMessage({ paused: document.hidden });
    if (document.hidden) { cancelAnimationFrame(frame); frame = 0; } else redraw();
  }

  noteGraph = {
    refresh: load,
    place: () => ({
      path: openPath, isNear, isListed, filter: filterEl.value, view: isFitted ? null : view, dot: shown?.part.notes[focused]?.id || null,
    }),
    close({ focus = true } = {}) {
      closed = true;
      noteGraph = null;
      cancelAnimationFrame(frame);
      worker?.terminate();
      sizes.disconnect();
      others.disconnect();
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('visibilitychange', onVisible);
      for (const other of behind) other.inert = false;
      el.remove();
      const button = document.getElementById('note-graph-btn');
      button.setAttribute('aria-expanded', 'false');
      if (focus) button.focus();
      viewHistory.changed();
    },
  };
  for (const other of behind) {
    other.inert = true;
    others.observe(other, { attributes: true, attributeFilter: ['style'] });
  }
  document.addEventListener('keydown', onKey);
  document.addEventListener('visibilitychange', onVisible);
  document.getElementById('note-graph-btn').setAttribute('aria-expanded', 'true');
  main.append(el);
  sizes.observe(canvas, { box: 'device-pixel-content-box' });
  showButtons();
  sayWords();
  startWorker();
  if (place?.isListed) { showList(true); listBtn.focus(); } else canvas.focus();
  load();
  viewHistory.changed();
}

/** focus: false when something else gets the keyboard; else it goes back to the Graph button. */
function closeNoteGraph(options) {
  noteGraph?.close(options);
}

/** The Memory tab was opened (true) or left: the button is part of it, and so is the graph. */
function showNoteGraphButton(on) {
  document.getElementById('note-graph-tools').style.display = on ? '' : 'none';
  if (!on) closeNoteGraph({ focus: false });
}

document.getElementById('note-graph-btn').addEventListener('click', () => { if (noteGraph) closeNoteGraph(); else openNoteGraph(); });
window.api.onNotesChanged((_what) => noteGraph?.refresh());
