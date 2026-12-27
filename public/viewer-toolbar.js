/**
 * viewer-toolbar.js — Shared toolbar factory for all CodeMirror viewer panels.
 *
 * Creates a consistent toolbar with title, path, and action buttons.
 * Used by plan viewer, memory viewer, and file panel.
 */

// ── Markdown sanitisation ───────────────────────────────────────────
//
// It used to live here, inlined in the toolbar factory, with viewer-panel.js
// and jsonl-viewer.js picking `renderMarkdownSafe` up as an ambient global
// that happened to be defined by whichever <script> ran first. It is now
// public/markdown-sanitize.js — one module, three callers, no second copy to
// drift. Read that file for why marked's output has to be sanitised at all
// and for exactly what the sanitiser does and does not guarantee.
//
// LOAD ORDER. markdown-sanitize.js must be a <script> BEFORE this one in
// public/index.html; it has no dependencies of its own, so it can go first.
// toggleMarkdownPreview() below calls renderMarkdownSafe() at click time
// rather than at load time, so a missing script shows up as a broken preview
// rather than a blank window — which is precisely why it needs saying here.

/**
 * Flash a button with a brief color change to indicate success.
 * For icon buttons: flashes green. For text buttons: replaces text temporarily.
 */
function flashButtonText(btn, text, duration = 1200) {
  // A screen reader says the new name of the button that has the keyboard. "✓" and a color it does not.
  const before = btn._flashedFrom ??= { name: btn.ariaLabel ?? null };
  clearTimeout(before.timer);
  btn.ariaLabel = text === '✓' ? 'Copied' : text;
  before.timer = setTimeout(() => {
    delete btn._flashedFrom;
    btn.ariaLabel = before.name;
  }, duration);
  if (btn.classList.contains('fp-icon-btn')) {
    // Icon button — flash color instead of replacing content
    btn.style.color = 'var(--c-running-75b)';
    btn.style.borderColor = 'rgb(var(--c-running-tint4) / 0.4)';
    setTimeout(() => { btn.style.color = ''; btn.style.borderColor = ''; }, duration);
  } else {
    const original = btn.innerHTML;
    btn.textContent = text;
    setTimeout(() => { btn.innerHTML = original; }, duration);
  }
}

/**
 * A file's Markdown as safe HTML. In a file a line break is where the writer
 * wrapped; the app's `breaks: true` is for messages.
 * prepare: changes the Markdown first (note-view.js).
 */
function renderFilePreview(text, prepare) {
  let isCut = false;
  const html = renderMarkdownDocument(text, { // front-matter.js, on top of markdown-sanitize.js
    parse: window.marked && (source => {
      const parsed = window.MarkdownBounded.parseBounded(window.marked, source, { breaks: false });
      isCut = parsed.isCut;
      return parsed.html;
    }),
    prepare,
  });
  return (isCut ? '<p class="preview-cut">Some of this file is shown as it is written: it would take too long to draw.</p>' : '') + html;
}

// ── Code blocks of rendered Markdown ────────────────────────────────

const codeWaiting = [];
const codeWatchers = new WeakMap(); // container → its IntersectionObserver
let codeBusy = false;

const fenceLanguage = code => /(?:^|\s)language-([\w#+.-]+)/.exec(code.className || '')?.[1] || '';

/** Color one `pre > code` of rendered Markdown. False when it stays plain. */
async function colorCodeBlock(code) {
  const language = fenceLanguage(code);
  if (!language || code.dataset.colored) return false;
  await needEditor();
  // Missing with an old bundle.
  const highlight = window.highlightCodeBlock;
  if (!highlight) return false;
  const text = code.textContent;
  let pieces;
  try { pieces = await highlight(text, language); } catch { return false; }
  // Drawn again while the language loaded.
  if (!pieces || code.isConnected === false || code.textContent !== text) return false;
  code.replaceChildren(...pieces.map(([part, className]) => {
    const span = document.createElement('span');
    if (className) span.className = className;
    span.textContent = part;
    return span;
  }));
  code.dataset.colored = 'true';
  // The text nodes are new: a find bar has to look again.
  code.dispatchEvent(new CustomEvent('code-colored', { bubbles: true }));
  return true;
}

// One block per idle slot, so a long document never holds up typing.
function colorNextBlock() {
  if (codeBusy || !codeWaiting.length) return;
  codeBusy = true;
  const idle = window.requestIdleCallback
    ? run => window.requestIdleCallback(run, { timeout: 500 }) : run => setTimeout(run, 1);
  idle(async () => {
    try { await colorCodeBlock(codeWaiting.shift()); }
    finally {
      codeBusy = false;
      colorNextBlock();
    }
  });
}

// The language's name and the button are drawn from data and an icon, so that
// neither is found by a search nor taken along when the text is selected.
function frameCodeBlock(code) {
  const pre = code.parentElement;
  const frame = document.createElement('div');
  frame.className = fenceLanguage(code) ? 'code-block' : 'code-block code-block-plain';
  const head = document.createElement('div');
  head.className = 'code-block-head';
  const language = document.createElement('span');
  language.className = 'code-block-lang';
  language.dataset.lang = fenceLanguage(code);
  head.appendChild(language);
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.className = 'code-block-copy';
  copy.title = 'Copy code';
  copy.innerHTML = window.ICONS.copy(12);
  copy.addEventListener('click', async () => {
    const text = code.textContent.replace(/\n$/, '');
    // Out of a message a command goes without its prompt; out of a file everything as it stands there.
    const isMessage = code.closest('#jsonl-viewer-body');
    if (!await copyText(isMessage ? historyCodeText(text, { lang: fenceLanguage(code) }) : text)) return;
    copy.classList.add('copied');
    setTimeout(() => copy.classList.remove('copied'), 1200);
  });
  head.appendChild(copy);
  pre.parentElement.insertBefore(frame, pre);
  frame.appendChild(head);
  frame.appendChild(pre);
}

// A cell with more text than this gets a minimum width.
const LONG_CELL = 24;

/**
 * What rendered Markdown under `container` gets on top: each code block its
 * language and a Copy button, colored when it comes into view, and long table
 * cells a mark. Call again when the content is replaced.
 */
function decorateRendered(container) {
  for (const cell of container.querySelectorAll('td')) {
    if (cell.textContent.length > LONG_CELL) cell.classList.add('long-cell');
  }
  codeWatchers.get(container)?.disconnect();
  codeWatchers.delete(container);
  const plain = [];
  for (const code of container.querySelectorAll('pre > code')) {
    if (code.closest?.('.md-diagram')) continue; // the text of a drawing (markdown-diagrams.js)
    if (!code.parentElement.parentElement.classList.contains('code-block')) frameCodeBlock(code);
    if (!code.dataset.colored && fenceLanguage(code)) plain.push(code.parentElement);
  }
  const Observer = window.IntersectionObserver;
  // A long message history comes here in many parts, most of them without code.
  if (!Observer || !plain.length) return;
  const watcher = new Observer(entries => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting) continue;
      watcher.unobserve(target);
      codeWaiting.push(target.querySelector('code'));
    }
    colorNextBlock();
  });
  codeWatchers.set(container, watcher);
  for (const pre of plain) watcher.observe(pre);
}

/**
 * Draw a Markdown file. Never window.marked.parse() straight into innerHTML — see
 * markdown-sanitize.js. The document being previewed is whatever file the
 * user clicked, including a README from a repository they merely cloned.
 */
function drawMarkdownPreview(previewEl, text) {
  previewEl.innerHTML = renderFilePreview(text);
  window.renderDiagrams?.(previewEl);
}

/**
 * Toggle markdown preview for a viewer. draw: what fills it.
 */
function toggleMarkdownPreview({ editorEl, previewEl, toggleBtn, editorView, isPreview, storageKey, draw = drawMarkdownPreview }) {
  if (!isPreview) {
    const content = editorView ? editorView.state.doc.toString() : '';
    draw(previewEl, content);
    editorEl.style.display = 'none';
    previewEl.style.display = 'block';
    toggleBtn.classList.add('active');
    toggleBtn.title = 'Back to editor';
    if (storageKey) localStorage.setItem(storageKey, 'true');
    return true;
  } else {
    previewEl.style.display = 'none';
    editorEl.style.display = '';
    toggleBtn.classList.remove('active');
    toggleBtn.title = 'Preview';
    if (storageKey) localStorage.setItem(storageKey, 'false');
    return false;
  }
}

/**
 * Create a viewer toolbar.
 *
 * @param {Object} opts
 * @param {boolean} opts.copyPath     - Show copy-path button
 * @param {boolean} opts.copyContent  - Show copy-content button
 * @param {boolean} opts.preview      - Show preview toggle
 * @param {boolean} opts.outline      - Make a button for the headings of a Markdown file
 * @param {boolean} opts.wrap         - Show wrap toggle
 * @param {boolean} opts.save         - Show save button
 * @param {boolean} opts.close        - Show close button
 * @param {boolean} opts.diffToggle   - Show diff mode toggle
 * @param {boolean} opts.back         - Make a back button, hidden until wanted
 * @param {boolean} opts.forward      - Make a forward button, hidden until wanted
 * @param {boolean} opts.folder       - Make a button for the file's folder
 * @param {boolean} opts.up           - Make a button for the folder above, hidden until wanted
 * @param {boolean} opts.home         - Make a button for the session's folder, hidden until wanted
 * @param {boolean} opts.find         - Show a find button
 * @param {boolean} opts.symbols      - Show a button for "go to symbol"
 * @param {boolean} opts.open         - Show "Open…", the ways out of the app
 * @param {boolean} opts.more         - Show a "..." button for a menu
 *
 * @returns {Object} toolbar API:
 *   .el           - The toolbar DOM element
 *   .titleEl      - Title span
 *   .pathEl       - Path span
 *   .previewBtn   - Preview button (or null)
 *   .outlineBtn   - Headings button (or null)
 *   .wrapBtn      - Wrap button (or null)
 *   .saveBtn      - Save button (or null)
 *   .closeBtn     - Close button (or null)
 *   .copyPathBtn  - Copy path button (or null)
 *   .copyContentBtn - Copy content button (or null)
 *   .diffToggleBtn - Diff toggle button (or null)
 *   .backBtn      - Back button (or null)
 *   .forwardBtn   - Forward button (or null)
 *   .folderBtn    - Folder button (or null)
 *   .upBtn        - Up button (or null)
 *   .homeBtn      - Button of the session's folder (or null)
 *   .findBtn      - Find button (or null)
 *   .symbolBtn    - Go to symbol button (or null)
 *   .openBtn      - "Open…" button (or null)
 *   .moreBtn      - Menu button (or null)
 *   .setNav({ back, forward, folder, up, home })
 *   .setTitle(text)
 *   .setPath(text)
 *   .setWrapMode(active)
 *   .flashSave()
 *   .on(event, handler)  - Attach event handlers
 */
function createViewerToolbar(opts = {}) {
  const el = document.createElement('div');
  el.className = 'viewer-toolbar';

  const infoEl = document.createElement('div');
  infoEl.className = 'viewer-toolbar-info';

  // In the order drawn: history and folder, path, save and view, then the menu and close.
  const group = (parent, className) => {
    const element = document.createElement('div');
    element.className = `viewer-toolbar-group ${className}`;
    parent.appendChild(element);
    return element;
  };
  const historyEl = opts.back || opts.forward || opts.folder || opts.up ? group(infoEl, 'viewer-toolbar-history') : null;

  const navButton = (wanted, className, title, icon, key = null, n = 0) => {
    if (!wanted) return null;
    const button = document.createElement('button');
    button.className = `fp-toolbar-btn fp-icon-btn ${className}`;
    if (key) KeyTitles.put(button, title, key, n);
    else button.title = title;
    button.innerHTML = icon(14);
    button.style.display = 'none';
    historyEl.appendChild(button);
    return button;
  };
  const backBtn = navButton(opts.back, 'viewer-back-btn', 'Back', window.ICONS.back, 'back');
  const forwardBtn = navButton(opts.forward, 'viewer-forward-btn', 'Forward', window.ICONS.forward, 'back', 1);
  const folderBtn = navButton(opts.folder, 'viewer-folder-btn', 'Open this folder', window.ICONS.folder);
  const upBtn = navButton(opts.up, 'viewer-up-btn', 'Up to the folder above', window.ICONS.up, 'file-up');
  const homeBtn = navButton(opts.home, 'viewer-home-btn', 'The folder of the session', window.ICONS.home);

  const titleEl = document.createElement('span');
  titleEl.className = 'viewer-toolbar-title';
  infoEl.appendChild(titleEl);

  const pathEl = document.createElement('span');
  pathEl.className = 'viewer-toolbar-path';
  infoEl.appendChild(pathEl);

  let copyPathBtn = null;
  if (opts.copyPath) {
    copyPathBtn = document.createElement('button');
    copyPathBtn.className = 'viewer-toolbar-copy-path';
    copyPathBtn.title = 'Copy file path';
    copyPathBtn.innerHTML = window.ICONS.copyPath(14);
    infoEl.appendChild(copyPathBtn);
  }

  el.appendChild(infoEl);

  const controlsEl = document.createElement('div');
  controlsEl.className = 'viewer-toolbar-controls';
  const viewEl = group(controlsEl, 'viewer-toolbar-view');
  const endEl = group(controlsEl, 'viewer-toolbar-end');

  let diffToggleBtn = null;
  if (opts.diffToggle) {
    diffToggleBtn = document.createElement('button');
    diffToggleBtn.className = 'fp-toolbar-btn';
    diffToggleBtn.style.display = 'none';
    viewEl.appendChild(diffToggleBtn);
  }

  let previewBtn = null;
  if (opts.preview) {
    previewBtn = document.createElement('button');
    previewBtn.className = 'fp-toolbar-btn fp-icon-btn';
    previewBtn.innerHTML = window.ICONS.preview(14);
    previewBtn.title = 'Preview';
    viewEl.appendChild(previewBtn);
  }

  let copyContentBtn = null;
  if (opts.copyContent) {
    copyContentBtn = document.createElement('button');
    copyContentBtn.className = 'fp-toolbar-btn fp-icon-btn';
    copyContentBtn.innerHTML = window.ICONS.copy(14);
    copyContentBtn.title = 'Copy the text';
    viewEl.appendChild(copyContentBtn);
  }

  const iconButton = (wanted, className, title, icon, key = null) => {
    if (!wanted) return null;
    const button = document.createElement('button');
    button.className = `fp-toolbar-btn fp-icon-btn ${className}`;
    if (key) KeyTitles.put(button, title, key);
    else button.title = title;
    button.innerHTML = icon(14);
    viewEl.appendChild(button);
    return button;
  };
  const outlineBtn = iconButton(opts.outline, 'viewer-outline-btn', 'Headings', window.ICONS.outline);
  outlineBtn?.setAttribute('aria-haspopup', 'menu');
  const findBtn = iconButton(opts.find, 'viewer-find-btn', 'Find', window.ICONS.find, 'find');
  const symbolBtn = iconButton(opts.symbols, 'viewer-symbol-btn', 'Go to symbol', window.ICONS.symbol, 'go-to-symbol');

  let wrapBtn = null;
  if (opts.wrap) {
    wrapBtn = document.createElement('button');
    wrapBtn.className = 'fp-toolbar-btn fp-icon-btn viewer-wrap-btn';
    wrapBtn.title = 'Toggle line wrapping';
    wrapBtn.innerHTML = window.ICONS.wrap(14);
    viewEl.appendChild(wrapBtn);
  }

  let gotoLineBtn = null;
  if (opts.gotoLine) {
    gotoLineBtn = document.createElement('button');
    gotoLineBtn.className = 'fp-toolbar-btn fp-icon-btn viewer-goto-btn';
    KeyTitles.put(gotoLineBtn, 'Go to line', 'go-to-line');
    gotoLineBtn.innerHTML = window.ICONS.gotoLine(14);
    viewEl.appendChild(gotoLineBtn);
  }

  let saveBtn = null;
  if (opts.save) {
    saveBtn = document.createElement('button');
    saveBtn.className = 'fp-toolbar-btn fp-save-btn fp-icon-btn';
    KeyTitles.put(saveBtn, 'Save changes', 'save');
    saveBtn.innerHTML = window.ICONS.save(14);
    saveBtn.classList.add('nothing-to-save');
    // First: it comes and goes, and moves none of the others.
    viewEl.insertBefore(saveBtn, viewEl.firstChild);
  }

  let openBtn = null;
  if (opts.open) {
    openBtn = document.createElement('button');
    openBtn.className = 'fp-toolbar-btn viewer-open-btn';
    openBtn.title = 'Open the file outside Switchboard';
    openBtn.setAttribute('aria-haspopup', 'menu');
    openBtn.textContent = 'Open\u2026';
    endEl.appendChild(openBtn);
  }

  let moreBtn = null;
  if (opts.more) {
    moreBtn = document.createElement('button');
    moreBtn.className = 'fp-toolbar-btn fp-icon-btn viewer-more-btn';
    moreBtn.title = 'More actions';
    moreBtn.setAttribute('aria-haspopup', 'menu');
    moreBtn.innerHTML = window.ICONS.more(14);
    endEl.appendChild(moreBtn);
  }

  let closeBtn = null;
  if (opts.close) {
    closeBtn = document.createElement('button');
    closeBtn.className = 'fp-toolbar-btn fp-close-btn fp-icon-btn';
    closeBtn.innerHTML = window.ICONS.close(14);
    closeBtn.title = 'Close panel';
    endEl.appendChild(closeBtn);
  }

  el.appendChild(controlsEl);

  // API
  const toolbar = {
    el,
    titleEl,
    pathEl,
    previewBtn,
    outlineBtn,
    wrapBtn,
    saveBtn,
    closeBtn,
    copyPathBtn,
    copyContentBtn,
    diffToggleBtn,
    gotoLineBtn,
    backBtn,
    forwardBtn,
    folderBtn,
    upBtn,
    homeBtn,
    findBtn,
    symbolBtn,
    openBtn,
    moreBtn,

    /** For an owner with a history: what can be done now. */
    setNav({ back, forward, folder, up, home }) {
      for (const [button, on] of [[backBtn, back], [forwardBtn, forward], [upBtn, up]]) {
        if (!button) continue;
        button.style.display = '';
        button.disabled = !on;
      }
      if (folderBtn) folderBtn.style.display = folder ? '' : 'none';
      if (homeBtn) homeBtn.style.display = home ? '' : 'none';
    },

    setTitle(text) { titleEl.textContent = titleEl.title = text; },
    /** A plain path; it takes the place of a breadcrumb. */
    setPath(text) {
      pathEl.textContent = pathEl.title = text;
      pathEl.classList.remove('crumbs', 'crumbs-tight');
      el.classList.remove('has-crumbs');
    },

    setWrapMode(active) {
      if (!wrapBtn) return;
      wrapBtn.classList.toggle('active', active);
      wrapBtn.ariaPressed = String(!!active);
    },

    flashSave() {
      if (!saveBtn) return;
      flashButtonText(saveBtn, 'Saved');
    },

    flashCopyPath() {
      if (!copyPathBtn) return;
      flashButtonText(copyPathBtn, '✓', 800);
    },

    flashCopyContent() {
      if (!copyContentBtn) return;
      flashButtonText(copyContentBtn, 'Copied');
    },
  };

  return toolbar;
}

// Prevent Chromium's default Cmd/Ctrl+S behavior (Save Page)
if (typeof document !== 'undefined') {
  document.addEventListener('keydown', (e) => {
    const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? e.metaKey : e.ctrlKey;
    if (e.key?.toLowerCase() === 's' && mod && !e.shiftKey && !e.altKey) {
      e.preventDefault();
    }
  });
}

// Expose globally. Guarded, and mirrored onto module.exports, so this file
// can be required under Node — where `window` and `document` do not exist and
// it would otherwise throw at load. (The markdown sanitiser that used to be
// tested through this export now has its own module, markdown-sanitize.js.)
if (typeof window !== 'undefined') {
  window.createViewerToolbar = createViewerToolbar;
  window.flashButtonText = flashButtonText;
  window.toggleMarkdownPreview = toggleMarkdownPreview;
  window.renderFilePreview = renderFilePreview;
  window.drawMarkdownPreview = drawMarkdownPreview;
  window.decorateRendered = decorateRendered;
  window.colorCodeBlock = colorCodeBlock;
}
if (typeof module !== 'undefined' && module.exports) {
  Object.assign(module.exports, { createViewerToolbar, flashButtonText, toggleMarkdownPreview,
    renderFilePreview, drawMarkdownPreview, decorateRendered, colorCodeBlock });
}
