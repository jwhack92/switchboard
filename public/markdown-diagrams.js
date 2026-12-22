// markdown-diagrams.js: ```mermaid blocks in Markdown become drawings, in the
// file preview (viewer-toolbar.js, viewer-panel.js) and in the message history
// (jsonl-viewer.js).
//
// A diagram is text from any project, so it is hostile until shown otherwise:
//   1. checkDiagramSource() refuses what could load, run or read something. It
//      comes first, because mermaid draws inside this page: what it puts there
//      while it works is live before anything can be cleaned.
//   2. mermaid parses it. checkDiagramStyles() looks for the same in what it has
//      read, because mermaid takes parts of the text out and joins the rest.
//      checkDiagramWork() counts and refuses what would keep the window from
//      answering: nothing can stop mermaid once it draws.
//   3. mermaid draws with settings that a diagram cannot change.
//   4. DOMPurify cleans the drawing, filterDiagramFragment() takes out every
//      link and address but #ids, and the nodes go into a shadow root, where the
//      drawing's style cannot reach the app.
// The Content-Security-Policy of index.html stands behind all of it, but lets
// file: through, which on Windows can name another computer.
//
// mermaid and DOMPurify are one large bundle (diagram-setup.js), loaded with the
// first diagram. Without it the blocks stay what they are: code.

(function (root) {
  const MAX_CHARS = 10000, MAX_LINES = 300, MAX_WORD = 300, MAX_EDGES = 150;
  // Measured: about 400 of these units take half a second.
  const MAX_WORK = 400, MAX_WORK_MINDMAP = 240, MAX_ACTORS = 100;
  const MAX_TICKS = 1000, MAX_EXCLUDE_DAYS = 40000;
  const MAX_WORK_TIMELINE = 2100;
  const MAX_SIDE = 30000; // px, of a drawing
  const MAX_KEPT = 60;    // drawings
  const MAX_KEPT_ELEMENTS = 30000; // in all of them: a large one has thousands
  const DAY_MS = 24 * 60 * 60 * 1000;
  const TICK_MS = {
    millisecond: 1, second: 1000, minute: 60 * 1000, hour: 60 * 60 * 1000,
    day: DAY_MS, week: 7 * DAY_MS, month: 30 * DAY_MS,
  };

  // The kinds that were tried with hostile input. Others draw their labels as
  // HTML, which the cleaning removes, or can be made endless by one number.
  const KINDS = new Set(['flowchart', 'flowchart-v2', 'sequence', 'class', 'classDiagram', 'state', 'stateDiagram',
    'er', 'gantt', 'pie', 'gitGraph', 'timeline', 'mindmap']);

  // For the drawing alone. mermaid starts the label of a round mindmap node in its middle.
  const VIEW_CSS = 'svg{display:block;margin:0 auto}.mindmap-node>circle~.label text{text-anchor:middle}';

  const FAILED = 'Unable to render Mermaid diagram.';
  const TOO_LARGE = 'This diagram is too large to be drawn here.';
  const NOT_LOADED = 'Diagrams are shown as text: public/diagram-bundle.js could not be loaded. "npm run bundle:diagrams" makes it.';

  /** The app is light (app-look.js). A drawing has its colors in it, so there is one for each look. */
  const isLight = () => typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: light)').matches;

  // In its light colors mermaid writes white on the pale violet of a timeline and
  // a mindmap, and on the bars of a gantt: 2.3 to 4 to 1.
  const DARK_TEXT = { cScaleLabel0: '#000000', cScaleLabel3: '#000000', taskTextColor: '#000000' };

  /** The settings, and every one of them locked: `secure` is what a diagram may not set. */
  function mermaidConfig(defaultKeys, light = isLight()) {
    return {
      startOnLoad: false,
      securityLevel: 'strict',
      suppressErrorRendering: true,
      htmlLabels: false,
      flowchart: { htmlLabels: false },
      theme: light ? 'default' : 'dark',
      ...(light && { themeVariables: DARK_TEXT }),
      maxTextSize: MAX_CHARS,
      maxEdges: MAX_EDGES,
      // The named ones have no default, so they are not among the keys.
      secure: [...new Set([...defaultKeys, 'secure', 'htmlLabels', 'themeCSS', 'themeVariables', 'altFontFamily',
        'dompurifyConfig', 'wrap', 'lazyLoadedDiagrams', 'loadExternalDiagramsAtStartup'])],
    };
  }

  const refuse = (reason = FAILED) => ({ ok: false, reason });

  /** Whether CSS made of this text could load something. A letter may be written as an escape there. */
  function couldLoad(text) {
    const plain = text.replace(/\\(?:([0-9a-f]{1,6})\s?|([^\n]))/gi, (_, hex, char) => (hex ? String.fromCodePoint(Math.min(parseInt(hex, 16), 0x10ffff)) : char));
    return [text, plain].some((css) => /@import|(?:url|image-set)\s*\(/i.test(css));
  }

  function checkDiagramSource(source) {
    if (source.length > MAX_CHARS || source.split(/\n|;|\\n|<br\s*\/?>/i).length > MAX_LINES
      || new RegExp(`\\S{${MAX_WORD + 1}}`).test(source)) return refuse(TOO_LARGE);
    // All of it, <<...>> too: that can stand in a style. mermaid takes a ; out of some lines.
    if (couldLoad(source) || couldLoad(source.replace(/;/g, ''))) return refuse();
    // mermaid takes %%{...}%% out wherever it stands, so it could split any word looked for here.
    if (/[^\s%]%%\{/.test(source)) return refuse();
    // <<interface>> and <br/> are part of the language.
    const text = source.replace(/<<[^<>=]*>>/g, '').replace(/<br\s*\/?>/gi, ' ');
    if (/<[/!?]?[a-z]|<!--/i.test(text)) return refuse();
    if (/&(?:#|lt;)|\b(?:img|icon)["']?\s*:/i.test(text)) return refuse();
    // The same words, spelled with escapes of YAML or CSS.
    if (/\\[xu][0-9a-f]/i.test(text)) return refuse();
    if (/\b(?:style|classDef|linkStyle|todayMarker)\b/i.test(text) && /\\[0-9a-f]/i.test(text)) return refuse();
    // YAML names for a value, which can stand for a key or multiply it.
    const yaml = text.search(/^---|@\{/m);
    if (yaml >= 0 && /(?:^|[\s,:{[])[&*]\w/m.test(text.slice(yaml))) return refuse();
    if (text.includes('$$')) return refuse(); // a formula: another program, with links and HTML of its own
    // It shows the text of an element of this page.
    if (/\bsequenceDiagram\b/i.test(text) && /^\s*details\b/im.test(text)) return refuse();
    return { ok: true };
  }

  /** The text in a value of mermaid's parser, however it is nested. */
  function textsIn(value, depth = 5) {
    if (typeof value === 'string') return [value];
    if (!value || typeof value !== 'object' || !depth) return [];
    return [...(value instanceof Map ? value.values() : Object.values(value))].flatMap((part) => textsIn(part, depth - 1));
  }

  /** Every place a style or a color can come from, as mermaid's parser has read it (db). */
  function checkDiagramStyles(db) {
    const { nodes, edges } = (db.getData && db.getData()) || {};
    const read = [nodes, edges, ...['getClasses', 'getTodayMarker', 'getMessages', 'getBoxes'].map((name) => db[name] && db[name]())];
    return read.some((part) => textsIn(part).some(couldLoad)) ? refuse() : { ok: true };
  }

  const wordsIn = (text) => (String(text ?? '').match(/[^\s<]+/g) || []).length;

  /** What drawing it would take, by what mermaid's parser has read (db). */
  function checkDiagramWork(kind, db, source) {
    if (kind === 'gantt') return checkGantt(db, source);
    if (kind === 'timeline') return checkTimeline(source);
    if (db.getActors && db.getActors().size > MAX_ACTORS) return refuse(TOO_LARGE);
    const { nodes = [], edges = [] } = (db.getData && db.getData()) || {};
    let work = 3 * edges.length;
    for (const node of nodes) {
      // However their keys were written.
      if (node.img || node.icon) return refuse();
      const rows = [node.members, node.methods, node.attributes].reduce((sum, list) => sum + (list ? list.length : 0), 0);
      work += 1 + 2 * rows + 2 * (String(node.label ?? '').split(/\n|<br/i).length - 1);
    }
    // To break a long label into lines, each word is measured. A few are part of the numbers above.
    for (const { label } of [...nodes, ...edges]) work += Math.max(0, wordsIn(label) - 10) / 6;
    return work > (kind === 'mindmap' ? MAX_WORK_MINDMAP : MAX_WORK) ? refuse(TOO_LARGE) : { ok: true };
  }

  /** For each word of a label mermaid measures its line again: twice the words take four times as long, 3200 took 48 s. */
  function checkTimeline(source) {
    let work = 0;
    for (const label of source.split(/:\s|\n/)) {
      const words = wordsIn(label);
      work += 3 + words + words * words / 50;
    }
    return work > MAX_WORK_TIMELINE ? refuse(TOO_LARGE) : { ok: true };
  }

  function checkGantt(db, source) {
    let from = Infinity, to = -Infinity, days = 0;
    for (const task of db.getTasks()) {
      from = Math.min(from, task.startTime);
      to = Math.max(to, task.endTime);
      days += Math.abs(task.endTime - task.startTime) / DAY_MS;
    }
    const [, every, unit] = /^(\d+)([a-z]+)$/.exec(db.getTickInterval() || '') || [];
    if (unit && (to - from) / (every * TICK_MS[unit]) > MAX_TICKS) return refuse(TOO_LARGE);
    // Days that are left out are looked at one by one.
    return /excludes\s/i.test(source) && days > MAX_EXCLUDE_DAYS ? refuse(TOO_LARGE) : { ok: true };
  }

  // --- The cleaning ---

  /** In CSS: anything with an address, and what could hide one. */
  const CSS_LOADS = /[\\<]|\/\/|@import|@font-face|expression\s*\(|(?:image-set|image|cross-fade|src)\s*\(|(?:https?|wss?|ftp|file|data|blob|about|javascript|vbscript|switchboard-preview)\s*:/i;
  const OTHER_URL = /url\s*\((?!\s*["']?#)/i;
  const isSafeCss = (text) => !CSS_LOADS.test(text) && !OTHER_URL.test(text);
  const GONE_ATTRS = /^(?:on.*|src|srcset|xml:base|base|target|ping|action|formaction)$/i;

  function filterDiagramFragment(fragment) {
    for (const el of fragment.querySelectorAll('*')) {
      if (el.localName === 'style' && !isSafeCss(el.textContent)) el.textContent = '';
      for (const { name, value } of [...el.attributes]) {
        const isLink = /^(?:.*:)?href$/i.test(name);
        if (GONE_ATTRS.test(name) || (isLink && !value.startsWith('#')) || OTHER_URL.test(value)
          || (name.toLowerCase() === 'style' && !isSafeCss(value))) el.removeAttribute(name);
      }
    }
    return fragment;
  }

  /** The nodes of a drawing, or null for one that lost what makes it readable. */
  function cleanDiagramSvg(svgText, DOMPurify) {
    if (/<foreignobject/i.test(svgText)) return null; // its labels are HTML
    const fragment = filterDiagramFragment(DOMPurify.sanitize(svgText, {
      USE_PROFILES: { svg: true, svgFilters: true },
      FORBID_TAGS: ['foreignObject', 'image', 'feImage', 'animate', 'animateMotion', 'animateTransform', 'set'],
      ADD_ATTR: ['dominant-baseline'], // or text sits too high
      RETURN_DOM_FRAGMENT: true,
    }));
    const svg = fragment.querySelector('svg');
    if (!svg || [...fragment.querySelectorAll('style')].some((style) => !style.textContent)) return null;
    return setSize(svg) ? fragment : null;
  }

  /** Its own size, not that of the window: a wide drawing scrolls and stays readable. */
  function setSize(svg) {
    const [, , width, height] = (svg.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number);
    if (!(width > 0 && height > 0)) return true;
    if (width > MAX_SIDE || height > MAX_SIDE) return false;
    svg.setAttribute('width', Math.ceil(width));
    svg.setAttribute('height', Math.ceil(height));
    svg.style.maxWidth = '';
    return true;
  }

  // --- The bundle ---

  const bundles = new WeakMap(); // document -> promise
  const madeFor = new WeakMap(); // mermaid -> whether its settings are those of the light look

  function configure(mermaid) {
    madeFor.set(mermaid, isLight());
    mermaid.initialize(mermaidConfig(Object.keys(mermaid.mermaidAPI.defaultConfig)));
  }

  function loadDiagramBundle(doc = document) {
    if (!bundles.has(doc)) {
      const loading = new Promise((resolve, reject) => {
        const script = doc.createElement('script');
        script.src = 'diagram-bundle.js';
        const fail = () => { script.remove(); bundles.delete(doc); reject(new Error('diagram-bundle.js could not be loaded')); };
        script.addEventListener('error', fail);
        script.addEventListener('load', () => {
          const made = doc.defaultView.SwitchboardDiagrams;
          if (!made) { fail(); return; }
          configure(made.mermaid);
          resolve(made);
        });
        doc.head.append(script);
      });
      bundles.set(doc, loading);
    }
    return bundles.get(doc);
  }

  // --- One drawing ---

  const kept = new Map(); // look and source -> { fragment } or { reason }
  const keyOf = (source) => (isLight() ? 'light ' : 'dark ') + source;
  let keptElements = 0, count = 0;
  const pause = () => new Promise((resolve) => setTimeout(resolve, 0));

  /** mermaid measures text, so it needs a place in the page. Nobody sees this one. */
  function makeStage(doc) {
    const stage = doc.createElement('div');
    stage.setAttribute('aria-hidden', 'true');
    stage.setAttribute('style', 'position:fixed;left:0;top:0;width:1000px;height:1000px;overflow:hidden;visibility:hidden;pointer-events:none;contain:strict;z-index:-1');
    doc.body.append(stage);
    return stage;
  }

  /** { fragment } or { reason }, never an error. Only one may run at a time: mermaid keeps what it reads in globals. */
  async function draw(source, { mermaid, DOMPurify }, doc) {
    let stage = null;
    try {
      if (madeFor.has(mermaid) && madeFor.get(mermaid) !== isLight()) configure(mermaid);
      const kind = mermaid.detectType(source);
      if (!KINDS.has(kind)) return { reason: 'This kind of diagram is not drawn here.' };
      // Leaving days out can take minutes, and happens while a gantt is read. So it is first read without that.
      const plain = kind === 'gantt' ? source.replace(/excludes(?=\s)/gi, 'includes') : source;
      const { db } = await mermaid.mermaidAPI.getDiagramFromText(plain);
      const styles = checkDiagramStyles(db);
      if (!styles.ok) return styles;
      const work = checkDiagramWork(kind, db, source);
      if (!work.ok) return work;
      await pause();
      stage = makeStage(doc);
      const { svg } = await mermaid.render(`sb-mermaid-${++count}`, source, stage);
      stage.remove();
      await pause();
      const fragment = cleanDiagramSvg(svg, DOMPurify);
      return fragment ? { fragment } : { reason: FAILED };
    } catch {
      return { reason: FAILED };
    } finally {
      if (stage) stage.remove();
    }
  }

  function keep(source, result) {
    if (result.fragment) result.fragment = result.fragment.cloneNode(true); // without what the cleaning left on it: four times as much
    result.size = result.fragment ? result.fragment.querySelectorAll('*').length : 0;
    keptElements += result.size;
    kept.set(source, result);
    // The newest one stays, however large it is.
    while (kept.size > 1 && (kept.size > MAX_KEPT || keptElements > MAX_KEPT_ELEMENTS)) {
      const [oldest, { size }] = kept.entries().next().value;
      kept.delete(oldest);
      keptElements -= size;
    }
  }

  // --- In the page ---

  function make(doc, tag, className, text) {
    const el = doc.createElement(tag);
    el.className = className;
    if (text) el.textContent = text;
    return el;
  }

  function putInBox(pre) {
    const box = make(pre.ownerDocument, 'div', 'md-diagram');
    pre.replaceWith(box);
    box.append(pre);
    return box;
  }

  /** Shows a result in the box of its source. */
  function show(box, { fragment, reason }) {
    const doc = box.ownerDocument;
    const hadSource = box.querySelector('.md-diagram-view')?.hidden === true;
    for (const part of ['.md-diagram-bar', '.md-diagram-view']) box.querySelector(part)?.remove(); // drawn again
    if (!fragment) {
      box.classList.add('md-diagram-error');
      box.prepend(make(doc, 'div', 'md-diagram-note', reason));
      return;
    }
    const view = make(doc, 'div', 'md-diagram-view');
    view.setAttribute('role', 'group');
    view.setAttribute('aria-label', 'Diagram');
    const style = doc.createElement('style');
    style.textContent = VIEW_CSS;
    view.attachShadow({ mode: 'open' }).append(style, fragment.cloneNode(true));
    const bar = make(doc, 'div', 'md-diagram-bar');
    const button = make(doc, 'button', 'md-diagram-source', 'Source');
    button.type = 'button';
    button.title = 'Show the text of this diagram';
    button.addEventListener('click', () => showDiagramSource(box, view.hidden === false));
    bar.append(button);
    box.prepend(bar, view);
    showDiagramSource(box, hadSource);
  }

  /** The text of a drawn diagram, or the drawing again. Also for a search that found something in the text. */
  function showDiagramSource(box, on) {
    const view = box.querySelector('.md-diagram-view');
    if (!view) return;
    view.hidden = on;
    box.querySelector('pre').hidden = !on;
    box.querySelector('button').setAttribute('aria-pressed', String(on));
  }

  let turn = Promise.resolve(); // the end of the queue of all previews

  /**
   * Runs draw() when it is its turn. isWanted() is asked then, and again when the
   * drawing is there; show() gets it. Rejects without the bundle.
   */
  function inTurn(source, doc, load, isWanted, showIt) {
    const mine = turn.then(async () => {
      if (!isWanted()) return;
      const key = keyOf(source);
      if (!kept.has(key)) {
        const made = await load(doc);
        await pause(); // the window answers between two drawings
        if (!isWanted()) return;
        keep(key, await draw(source, made, doc));
      }
      if (isWanted()) showIt(kept.get(key));
    });
    turn = mine.catch(() => {});
    return mine;
  }

  /**
   * Draws the mermaid blocks under an element that was just filled, each when it
   * comes into view. So a long file or history costs what is read of it, and a
   * preview that was closed or filled again costs nothing more.
   *
   * fixedHeight is for the message history: a box keeps the height it has before
   * the drawing is there, so that nothing the reader looks at moves.
   *
   * The promise is for those who wait for all of them to be drawn or refused.
   */
  async function renderDiagrams(rootEl, { load = loadDiagramBundle, fixedHeight = false, sight = fixedHeight ? inSight : aheadIn(rootEl) } = {}) {
    const doc = rootEl.ownerDocument;
    const waiting = [];
    for (const code of rootEl.querySelectorAll('pre > code.language-mermaid')) {
      const source = code.textContent.trimEnd();
      const checked = checkDiagramSource(source);
      const result = checked.ok ? kept.get(keyOf(source)) : checked;
      const box = putInBox(code.parentElement);
      if (fixedHeight && checked.ok) {
        // About the height of the drawing. It is a guess that stays.
        box.style.height = `${Math.min(440, Math.max(180, 130 + 30 * source.split('\n').length))}px`;
        box.classList.add('md-diagram-fixed');
      }
      if (result) show(box, result); else waiting.push({ box, source });
    }
    let failed = false;
    const notLoaded = (box) => {
      if (!failed) box.prepend(make(doc, 'div', 'md-diagram-note', NOT_LOADED)); // once is enough
      failed = true;
    };
    await Promise.all(waiting.map(({ box, source }) => drawWhenSeen(box, source, doc, load, sight, notLoaded)));
  }

  /** After a change of the look: every drawing in the page again, each when it is seen. Until then the old one stays. */
  function redrawDiagrams(doc, { load = loadDiagramBundle, sight = inSight } = {}) {
    return Promise.all([...doc.querySelectorAll('.md-diagram')].filter((box) => box.querySelector('.md-diagram-view'))
      .map((box) => drawWhenSeen(box, box.querySelector('code').textContent.trimEnd(), doc, load, sight, () => {})));
  }

  function drawWhenSeen(box, source, doc, load, sight, notLoaded) {
    return new Promise((done) => {
      let seen = false, queued = false, ended = false;
      const end = () => { ended = true; sight.unobserve(box); done(); };
      // The observer tells late that a box is gone or hidden, the box itself at once.
      const isWanted = () => seen && box.getClientRects().length > 0;
      const watch = () => sight.observe(box, (inView) => {
        seen = inView;
        if (!seen || queued) return;
        queued = true;
        inTurn(source, doc, load, isWanted, (result) => { show(box, result); end(); })
          .catch(() => { notLoaded(box); end(); })
          .finally(() => {
            queued = false;
            // It was away when its turn came, and may be back by now: a new watch tells where it is.
            if (!ended) { sight.unobserve(box); watch(); }
          });
      });
      watch();
    });
  }

  /** Tells boxes whether they can be seen. options: of the IntersectionObserver, which is made for the first box. */
  function makeSight(options) {
    const told = new WeakMap();
    let observer = null;
    return {
      observe(box, seen) {
        observer ||= new IntersectionObserver((entries) => {
          for (const entry of entries) told.get(entry.target)?.(entry.isIntersecting);
        }, options);
        told.set(box, seen);
        observer.observe(box);
      },
      unobserve(box) {
        told.delete(box);
        observer.unobserve(box);
      },
    };
  }

  /** One for all messages of the window. */
  const inSight = makeSight();
  /** For a preview, which scrolls itself. One view ahead: what is drawn in view moves the text below it. */
  const aheadIn = (rootEl) => makeSight({ root: rootEl, rootMargin: '100% 0px' });

  const api = {
    mermaidConfig, checkDiagramSource, checkDiagramStyles, checkDiagramWork, cleanDiagramSvg, filterDiagramFragment,
    loadDiagramBundle, renderDiagrams, redrawDiagrams, showDiagramSource,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) Object.assign(root, { renderDiagrams, redrawDiagrams, showDiagramSource });
})(typeof window !== 'undefined' ? window : globalThis);
