/**
 * viewer-panel.js — Unified viewer component for CodeMirror-based panels.
 *
 * A single component used by plan viewer, memory viewer, and file panel.
 * Manages toolbar, editor, preview area, and all interactions.
 * Watches files for external changes and reloads automatically.
 *
 * Toolbar buttons are shown/hidden automatically based on file type:
 *   - Find: shown for text
 *   - Preview: shown for markdown files
 *   - Wrap: always shown (defaults on for markdown, off for others)
 *   - Save: shown if onSave is provided
 *   - Close: shown if onClose is provided
 *   - Copy path/content: shown if opted in
 *
 * Depends on: viewer-toolbar.js, codemirror-bundle.js, markdown-sanitize.js,
 * file-refs.js for the links of a preview (looked up when a panel is made) and
 * find-in-view.js for finding in a preview.
 */

// Where each file was scrolled to, while the window lives.
const VIEWER_PLACES_KEPT = 200;
const viewerPlaces = new Map();
// What a save wrote that ended after its file had left the screen, until the disk
// is looked at again: the snapshot of that file still says otherwise, and our own
// save is not someone else's change.
const VIEWER_WRITES_KEPT = 8;
const viewerWrites = new Map();
// How many viewers of this window show each path. Main counts windows only.
const viewerWatches = new Map();

class ViewerPanel {
  /**
   * @param {HTMLElement} container - Parent element to render into
   * @param {Object} opts
   * @param {Function}  opts.onSave       - async (filePath, content) => result
   * @param {Function}  opts.onClose      - () => void
   * @param {boolean}   opts.copyPath     - Show copy-path button
   * @param {boolean}   opts.copyContent  - Show copy-content button
   * @param {string}    opts.language     - 'markdown' or 'auto' (default 'markdown')
   * @param {string}    opts.storageKey   - localStorage key for preview mode persistence
   * @param {Function}  opts.linkContext  - () => what main resolves a preview's links
   *                                        against, beside the file itself
   * @param {Function}  opts.openTarget   - (target) => open a followed reference;
   *                                        without it the panel uses openLinked()
   * @param {Object}    opts.history      - { back, forward, folder, state } for an
   *                                        owner that keeps its own history; state()
   *                                        answers what toolbar.setNav() takes
   * @param {Function}  opts.onDirtyChange - (isDirty) => void
   * @param {Function}  opts.showPath     - (toolbar, filePath) draws the path its
   *                                        own way; without it the path is text
   */
  constructor(container, opts = {}) {
    this.container = container;
    this.opts = opts;

    // State
    this.filePath = '';
    this.editorView = null;
    this.previewMode = opts.storageKey ? localStorage.getItem(opts.storageKey) === 'true' : false;
    this.wrapMode = false;
    this._watchedPath = null;
    this._saving = false;
    this._savedText = '';       // the editor's text as last loaded or saved
    this._conflict = null;      // disk text that differs while there are edits
    this._options = {};
    this._readOnly = false;
    this._back = [];            // snapshots behind the file a link led to
    this._shown = 0;            // drops an answer meant for an earlier file
    this._linkRequest = 0;
    this._findBar = null;       // of the preview and the JSON reader

    // Create toolbar — always include preview, wrap, save; visibility managed in open()
    this.toolbar = window.createViewerToolbar({
      copyPath: !!opts.copyPath,
      copyContent: !!opts.copyContent,
      preview: true,
      wrap: true,
      gotoLine: true,
      find: true,
      save: !!opts.onSave,
      close: !!opts.onClose,
      back: true,
      forward: !!opts.history,
      folder: !!opts.history,
    });
    container.insertBefore(this.toolbar.el, container.firstChild);

    this.noticeEl = document.createElement('div');
    this.noticeEl.className = 'viewer-notice';
    this.noticeEl.setAttribute('role', 'status');
    this.noticeEl.style.display = 'none';
    container.appendChild(this.noticeEl);

    // Hide preview initially (shown in open() if markdown)
    if (this.toolbar.previewBtn) this.toolbar.previewBtn.style.display = 'none';

    // Create editor area
    this.editorEl = document.createElement('div');
    this.editorEl.className = 'viewer-panel-editor';
    container.appendChild(this.editorEl);

    // Create preview area. Used for the rendered markdown AND for the JSON
    // reader tree — both are "the other way to look at this text", and they
    // are mutually exclusive because a file is one or the other.
    this.previewEl = document.createElement('div');
    this.previewEl.className = 'markdown-preview';
    this.previewEl.style.display = 'none';
    // A click in it takes the keyboard, so that Ctrl+F reaches the viewer.
    this.previewEl.tabIndex = -1;
    // A code block that was colored has new text nodes for the find bar.
    this.previewEl.addEventListener('code-colored', () => this._findBar?.refresh());
    container.appendChild(this.previewEl);

    // Anything that is not text at all: an image, a PDF, a sandboxed HTML
    // render, or the placeholder for a real file that cannot be previewed.
    // main.js's read-file-for-panel now answers with these shapes
    // (project-files.js readPreviewFile), so without this branch an image
    // opens as an empty editor.
    this.mediaEl = document.createElement('div');
    this.mediaEl.className = 'viewer-panel-media';
    this.mediaEl.style.display = 'none';
    container.appendChild(this.mediaEl);

    // Object URLs handed to an <iframe>; revoked when the tab changes.
    this._objectUrls = [];
    // True while a non-text preview is on screen. Read by _save().
    this._mediaMode = false;
    // Expansion state for the JSON reader, kept per open file so collapsing a
    // big tree is not undone by a save.
    this._jsonState = null;

    this.refs = window.FileRefs?.attach(this.previewEl, {
      getContext: () => this._linkContext(),
      open: target => (this.opts.openTarget ? this.opts.openTarget(target) : this.openLinked(target)),
      notice: message => this.showNotice(message),
    });

    // Wire toolbar events
    this._wireEvents();

    // Listen for Cmd/Ctrl+S from CM editors
    container.addEventListener('cm-save', () => this._save());
    container.addEventListener('cm-change', () => this._dirtyChanged());
    // The editor binds Ctrl+F itself; this is for everywhere else in the viewer.
    container.addEventListener('keydown', (e) => {
      const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? e.metaKey : e.ctrlKey;
      if (e.defaultPrevented || !mod || e.shiftKey || e.altKey || e.key?.toLowerCase() !== 'f' || this._mediaMode) return;
      e.preventDefault();
      this.find();
    });

    // Listen for file changes from main process
    this._onFileChanged = (changedPath) => {
      if (changedPath === this._watchedPath && !this._saving) {
        this._reloadFromDisk();
      }
    };
    if (window.api.onFileChanged) {
      window.api.onFileChanged(this._onFileChanged);
    }
  }

  _wireEvents() {
    const { toolbar, opts } = this;

    if (toolbar.previewBtn) {
      toolbar.previewBtn.addEventListener('click', () => this._togglePreview());
    }

    if (toolbar.wrapBtn) {
      toolbar.wrapBtn.addEventListener('click', () => this._toggleWrap());
    }

    if (toolbar.gotoLineBtn) {
      toolbar.gotoLineBtn.addEventListener('click', () => {
        if (this.editorView && window.cmOpenGotoLine) {
          window.cmOpenGotoLine(this.editorView);
        }
      });
    }

    if (toolbar.saveBtn && opts.onSave) {
      toolbar.saveBtn.addEventListener('click', () => this._save());
    }

    if (toolbar.backBtn) {
      toolbar.backBtn.addEventListener('click', () => (opts.history ? opts.history.back() : this.back()));
    }
    toolbar.forwardBtn?.addEventListener('click', () => opts.history.forward());
    toolbar.folderBtn?.addEventListener('click', () => opts.history.folder());
    toolbar.findBtn?.addEventListener('click', () => this.find());

    if (toolbar.closeBtn && opts.onClose) {
      toolbar.closeBtn.addEventListener('click', () => opts.onClose());
    }

    if (toolbar.copyPathBtn) {
      toolbar.copyPathBtn.addEventListener('click', () => {
        navigator.clipboard.writeText(this.filePath);
        toolbar.flashCopyPath();
      });
    }

    if (toolbar.copyContentBtn) {
      toolbar.copyContentBtn.addEventListener('click', () => {
        const content = this.getContent();
        navigator.clipboard.writeText(content);
        toolbar.flashCopyContent();
      });
    }
  }

  /**
   * Open a file in the viewer.
   *
   * @param {Object} [options]
   * @param {string} [options.previewType] 'text' | 'image' | 'pdf' | 'html' | 'pptx'
   * @param {string} [options.mimeType]    for image/pdf/pptx
   * @param {string} [options.base64]      for image/pdf/pptx
   * @param {string} [options.previewUrl]  switchboard-preview:// URL, html/pptx
   * @param {string} [options.unavailable] message for a real file that cannot
   *                                       be previewed (PREVIEW_UNAVAILABLE)
   * @param {Object} [options.target]      { line, column, endLine } to go to,
   *                                       { anchor } for a heading of the preview,
   *                                       or { text, endText } to select
   * @param {boolean} [options.readOnly]
   * @param {boolean} [options.preview]    overrides the stored preview preference
   */
  open(title, filePath, content, options = {}) {
    this._back = [];
    this._show(title, filePath, content, options);
  }

  _show(title, filePath, content, options) {
    this._remember();
    this._closeFind();
    this._shown++;
    this._conflict = null;
    this._unwatchFile();
    this._clearMedia();
    this.showNotice('');
    // An editor made for a view is read-only, in that file's language: it and
    // the next file's editor are not shared.
    if (options.readOnly || this._readOnly) this._dropEditor();
    this._readOnly = !!options.readOnly;
    const { target: _target, ...kept } = options;
    this._options = kept;
    this.title = title;
    this.showNav();

    this.filePath = filePath;
    this.toolbar.setTitle(title);
    this.showPath();
    this._jsonState = null;

    // Not text: an image, a PDF, a sandboxed HTML render, or a file that is
    // real but cannot be shown. None of them have an editor, so every
    // text-only control is hidden and we stop here.
    if (options.unavailable || (options.previewType && options.previewType !== 'text')) {
      this._openMedia(filePath, options);
      return;
    }

    const isMd = this._isMarkdown(filePath);
    const isJson = this._isJson(filePath);

    this.editorEl.style.display = '';
    this.mediaEl.style.display = 'none';

    // The preview button is the second view of the file, whatever that means
    // for its type: rendered markdown, or the JSON reader tree.
    if (this.toolbar.previewBtn) {
      this.toolbar.previewBtn.style.display = (isMd || isJson) ? '' : 'none';
      this.toolbar.previewBtn.title = isJson
        ? 'Toggle JSON reader' : 'Toggle markdown preview';
    }
    this._restoreTextControls();

    // Save preview preference before resetting
    const wantPreview = isMd && (options.preview
      ?? (!!this.opts.storageKey && localStorage.getItem(this.opts.storageKey) === 'true'));

    // Reset to edit mode before updating content (without touching localStorage)
    if (this.previewMode) {
      this.previewEl.style.display = 'none';
      this.editorEl.style.display = '';
      if (this.toolbar.previewBtn) this.toolbar.previewBtn.classList.remove('active');
      this.previewMode = false;
    }

    // Create or update editor
    if (!this.editorView) {
      this._createEditor(content, filePath);
    } else {
      this.editorView.dispatch({
        changes: { from: 0, to: this.editorView.state.doc.length, insert: content },
      });
    }
    this._savedText = this.getContent();

    // Set wrap default based on file type
    this.wrapMode = isMd;
    this.toolbar.setWrapMode(this.wrapMode);
    if (this.editorView && this.editorView._wrapCompartment) {
      this.editorView.dispatch({
        effects: this.editorView._wrapCompartment.reconfigure(
          this.wrapMode ? window.CMEditorView.lineWrapping : []
        ),
      });
    }

    // Re-apply preview preference
    if (wantPreview) {
      this._setPreview(true);
    }

    // Where this file was last time, unless the caller names a place.
    this._scrollTo(options.target ? undefined : viewerPlaces.get(filePath));

    // A location to land on — a terminal link clicked as `main.js:523`, or a
    // JSON reader row jumped to. Applied after the preview decision, because
    // scrolling the editor is pointless while the preview is covering it.
    this.reveal(options.target);

    // Watch for external changes
    this._watchFile(filePath);
  }

  /** The path under the toolbar's buttons, again when what it is drawn from changes. */
  showPath() {
    if (!this.filePath) return;
    if (this.opts.showPath) this.opts.showPath(this.toolbar, this.filePath);
    else this.toolbar.setPath(this.filePath);
  }

  /** Open the find bar of whichever view is on screen. */
  find() {
    if (this._mediaMode || !this.filePath) return;
    if (this.previewMode) {
      this._findBar ||= window.FindInView?.create(this.previewEl);
      this._findBar?.open();
    } else if (this.editorView) {
      window.cmOpenSearch?.(this.editorView);
    }
  }

  _closeFind() {
    this._findBar?.close({ focus: false });
    this.editorEl._cmSearchBar?.close({ focus: false });
  }

  /** Back, forward and folder: the owner's history, else the links followed here. */
  showNav() {
    const { toolbar, opts } = this;
    if (opts.history) toolbar.setNav(opts.history.state());
    else if (toolbar.backBtn) toolbar.backBtn.style.display = this._back.length ? '' : 'none';
  }

  _remember() {
    if (!this.filePath || this._mediaMode || !this.editorView) return;
    // A hidden viewer reads every position as 0.
    if (this.container.clientHeight === 0) return;
    const { scrollDOM } = this.editorView;
    viewerPlaces.delete(this.filePath);
    viewerPlaces.set(this.filePath, {
      editor: scrollDOM?.scrollTop || 0,
      preview: this.previewEl.scrollTop || 0,
    });
    if (viewerPlaces.size > VIEWER_PLACES_KEPT) viewerPlaces.delete(viewerPlaces.keys().next().value);
  }

  _scrollTo(place) {
    this.previewEl.scrollTop = place?.preview || 0;
    if (this.editorView?.scrollDOM) this.editorView.scrollDOM.scrollTop = place?.editor || 0;
  }

  /** Go to the line, the heading or the text a reference names. */
  reveal(target) {
    if (target?.line) {
      if (this.previewMode) this._setPreview(false);
      this.goTo(target.line, target.column, target.endLine);
    } else if (target?.anchor && this._isMarkdown(this.filePath)) {
      this._setPreview(true);
      window.FileRefs?.scrollToAnchor(this.previewEl, target.anchor);
    } else if (target?.text && !this._mediaMode && this.editorView) {
      const content = this.getContent();
      const wanted = target.text.replace(/\r\n?/g, '\n');
      const from = content.indexOf(wanted);
      if (from < 0) return;
      let head = from + wanted.length;
      const endText = (target.endText || '').replace(/\r\n?/g, '\n');
      const end = endText ? content.indexOf(endText, from) : -1;
      if (end >= 0) head = Math.max(head, end + endText.length);
      if (this.previewMode) this._setPreview(false);
      this._select({ anchor: from, head });
    }
  }

  _createEditor(content, filePath) {
    if (this.opts.language === 'auto' || this._readOnly) {
      this.editorView = window.createEditableViewer(
        this.editorEl, content, filePath, { wrap: this.wrapMode, readOnly: this._readOnly },
      );
    } else {
      this.editorView = window.createPlanEditor(this.editorEl);
      if (content) {
        this.editorView.dispatch({
          changes: { from: 0, to: this.editorView.state.doc.length, insert: content },
        });
      }
    }
  }

  _togglePreview() {
    this._closeFind();
    // A .json/.jsonc file gets the reader tree where a .md file gets rendered
    // markdown. Same button, same slot, same "second view of this text".
    if (this._isJson(this.filePath)) {
      this.previewMode = this._toggleJsonReader();
      return;
    }
    this.previewMode = toggleMarkdownPreview({
      editorEl: this.editorEl,
      previewEl: this.previewEl,
      toggleBtn: this.toolbar.previewBtn,
      editorView: this.editorView,
      isPreview: this.previewMode,
      storageKey: this.opts.storageKey,
    });
    if (this.previewMode) this._afterMarkdown();
  }

  /** Both places that set the preview's HTML end here. */
  _afterMarkdown() {
    window.FileRefs?.markHeadings(this.previewEl);
    window.FileRefs?.localImages(this.previewEl, this._linkContext());
    window.decorateRendered?.(this.previewEl);
    this.refs?.refresh();
    this._findBar?.refresh();
  }

  _linkContext() {
    return { ...this.opts.linkContext?.(), fromFile: this.filePath };
  }

  _toggleJsonReader() {
    const { toolbar } = this;
    if (this.previewMode) {
      this.previewEl.style.display = 'none';
      this.editorEl.style.display = '';
      toolbar.previewBtn.classList.remove('active');
      toolbar.previewBtn.title = 'Toggle JSON reader';
      return false;
    }

    this.previewEl.innerHTML = '';
    this.previewEl.className = 'json-reader';
    // .jsonc allows comments and trailing commas; .json stays strict.
    const comments = /\.jsonc$/i.test(this.filePath || '');
    const parsed = window.JsonReader.parseJsonForReader(this.getContent(), { comments });

    if (!parsed.ok) {
      const error = document.createElement('div');
      error.className = 'json-reader-error';
      error.textContent = `Line ${parsed.line}, column ${parsed.column}: ${parsed.message}`;
      // The offending spot is more useful than the message, so make it
      // clickable back into the editor.
      const jump = document.createElement('button');
      jump.className = 'json-reader-jump';
      jump.textContent = 'Go to error';
      jump.addEventListener('click', () => {
        this._setPreview(false);
        this.goTo(parsed.line, parsed.column);
      });
      error.appendChild(jump);
      this.previewEl.appendChild(error);
    } else {
      if (parsed.degraded) {
        // Not an error: the tree is correct, it is just missing duplicate keys
        // and exact number text. Saying so beats quietly showing less.
        const note = document.createElement('div');
        note.className = 'json-reader-note';
        note.textContent = parsed.degraded;
        this.previewEl.appendChild(note);
      }
      this._jsonState = this._jsonState || {};
      window.JsonReader.renderTree(this.previewEl, parsed.root, this._jsonState);
    }

    this.editorEl.style.display = 'none';
    this.previewEl.style.display = 'block';
    toolbar.previewBtn.classList.add('active');
    toolbar.previewBtn.title = 'Back to editor';
    this._findBar?.refresh();
    return true;
  }

  /** Put the cursor on a 1-based line/column, or select the lines through
   *  `endLine`, in the middle of the view. */
  goTo(line, column, endLine) {
    if (!this.editorView || !line) return;
    const doc = this.editorView.state.doc;
    const clamp = number => Math.max(1, Math.min(Number(number) || 1, doc.lines));
    const lineInfo = doc.line(clamp(line));
    let selection;
    if (endLine > line) {
      selection = { anchor: lineInfo.from, head: doc.line(clamp(endLine)).to };
    } else {
      // A column past the end of the line clamps to its end rather than
      // spilling onto the next one.
      selection = { anchor: column
        ? Math.min(lineInfo.from + Math.max(0, Number(column) - 1), lineInfo.to)
        : lineInfo.from };
    }
    this._select(selection);
  }

  _select(selection) {
    const centered = window.CMEditorView?.scrollIntoView;
    this.editorView.dispatch({ selection,
      ...(centered ? { effects: centered(selection.anchor, { y: 'center' }) } : { scrollIntoView: true }) });
    this.editorView.focus();
  }

  // ── Following a link and coming back ───────────────────────────────

  /**
   * Show the file a reference names, read-only, with a Back button to what is on
   * screen now.
   */
  async openLinked(target) {
    const shown = this._shown;
    const request = ++this._linkRequest;
    let result;
    try { result = await window.api.readFileForPanel(target.filePath, { view: true }); }
    catch (err) { result = { ok: false, error: err.message }; }
    if (shown !== this._shown || request !== this._linkRequest) return;
    if (!result.ok && result.code !== 'PREVIEW_UNAVAILABLE') {
      this.showNotice(`Could not open ${target.filePath}: ${result.error}`);
      return;
    }
    const previous = this.snapshot();
    if (previous) this._back.push(previous);
    const { ok, content, filePath = target.filePath, error, code: _code, ...preview } = result;
    this._show(filePath.split(/[\\/]/).pop(), filePath, content || '', {
      ...preview,
      ...(ok ? {} : { unavailable: error }),
      readOnly: true,
      // A link followed from a preview is read as one.
      preview: this.previewMode || undefined,
      target,
    });
  }

  back() {
    const snapshot = this._back.pop();
    if (snapshot) this.restore(snapshot);
  }

  /** Back to the file the first link was followed from. */
  backToStart() {
    const [first] = this._back;
    if (!first) return;
    this._back = [];
    this.restore(first);
  }

  viewingLink() {
    return this._back.length > 0;
  }

  /** Everything needed to put the file on screen back, edits and undo included. */
  snapshot() {
    if (!this.filePath) return null;
    // First: its marks are part of the editor's state.
    this._closeFind();
    const view = this._mediaMode ? null : this.editorView;
    const scroll = el => ({ top: el?.scrollTop || 0, left: el?.scrollLeft || 0 });
    return {
      title: this.title,
      filePath: this.filePath,
      options: this._options,
      savedText: this._savedText,
      state: view?.state || null,
      wrapCompartment: view?._wrapCompartment,
      previewMode: this.previewMode,
      wrapMode: this.wrapMode,
      jsonState: this._jsonState,
      editorScroll: scroll(view?.scrollDOM),
      previewScroll: scroll(this.previewEl),
    };
  }

  /**
   * Put a snapshot back, then look at the disk. `target` wins over the place
   * that was scrolled to. The promise is for that look at the disk.
   */
  restore(snapshot, { target } = {}) {
    this._show(snapshot.title, snapshot.filePath, snapshot.savedText, { ...snapshot.options, preview: false });
    if (this._mediaMode || !snapshot.state || !this.editorView) {
      this.reveal(target);
      return Promise.resolve();
    }
    this.editorView.setState(snapshot.state);
    this.editorView._wrapCompartment = snapshot.wrapCompartment;
    this._savedText = snapshot.savedText;
    this.wrapMode = snapshot.wrapMode;
    this.toolbar.setWrapMode(this.wrapMode);
    this._jsonState = snapshot.jsonState;
    if (snapshot.previewMode) {
      this._setPreview(true);
      Object.assign(this.previewEl, { scrollTop: snapshot.previewScroll.top, scrollLeft: snapshot.previewScroll.left });
    } else {
      const view = this.editorView;
      const place = () => Object.assign(view.scrollDOM || {},
        { scrollTop: snapshot.editorScroll.top, scrollLeft: snapshot.editorScroll.left });
      if (!target) {
        place();
        // Once more when the editor has measured its lines.
        window.requestAnimationFrame?.(place);
      }
    }
    this._dirtyChanged();
    // The file may have changed while another was on screen.
    const shown = this._shown;
    const read = this._reloadFromDisk({ announce: true });
    // Text to select is looked for in what is on disk now.
    if (target?.text) return read.then(() => { if (shown === this._shown) this.reveal(target); });
    this.reveal(target);
    return read;
  }

  isDirty() {
    if (this._mediaMode || this._readOnly || !this.editorView) return false;
    // The length first: this runs on every keystroke.
    return this.editorView.state.doc.length !== this._savedText.length || this.getContent() !== this._savedText;
  }

  _dirtyChanged() {
    this.opts.onDirtyChange?.(this.isDirty());
  }

  /** One line under the toolbar, with buttons for `actions`; '' takes it away. */
  showNotice(text, actions = []) {
    this.noticeEl.textContent = text || '';
    // Together, so that a narrow panel wraps them as one.
    const group = document.createElement('div');
    group.className = 'viewer-notice-actions';
    if (text && actions.length) this.noticeEl.appendChild(group);
    for (const { label, run } of text ? actions : []) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'viewer-notice-action';
      button.textContent = label;
      button.addEventListener('click', run);
      group.appendChild(button);
    }
    this.noticeEl.style.display = text ? '' : 'none';
  }

  /** Change the file's name and path, keeping the text and the edits. */
  async relocate(title, filePath) {
    if (!this.filePath) return;
    this._unwatchFile();
    this.title = title;
    this.filePath = filePath;
    this.toolbar.setTitle(title);
    this.showPath();
    this._watchFile(filePath);
    // Main saves only what it has read, so it reads the new path.
    await this._reloadFromDisk();
  }

  /**
   * Files were renamed or trashed: `newPath(filePath)` answers where a file is
   * now, or null when it is gone. `ownTitle` names the file that was opened here;
   * those reached by links go by their file name. A file that is gone gives way
   * to the one its link was in. False when nothing is left to show.
   */
  async followMoves(newPath, ownTitle) {
    if (!this.filePath) return false;
    const [own] = this._back;
    const titleOf = (filePath, isOwn) => (isOwn && ownTitle) || filePath.split(/[\\/]/).pop();
    this._back = this._back.filter(snapshot => {
      const filePath = newPath(snapshot.filePath);
      if (filePath && filePath !== snapshot.filePath) Object.assign(snapshot, { filePath, title: titleOf(filePath, snapshot === own) });
      return !!filePath;
    });
    const filePath = newPath(this.filePath);
    if (filePath && filePath !== this.filePath) await this.relocate(titleOf(filePath, !own), filePath);
    this.showNav();
    if (filePath) return true;
    const behind = this._back.pop();
    if (behind) await this.restore(behind);
    else this.destroy();
    return !!behind;
  }

  // ── Non-text previews ──────────────────────────────────────────────

  _openMedia(filePath, options) {
    const { toolbar } = this;
    this.editorEl.style.display = 'none';
    this.previewEl.style.display = 'none';
    this.mediaEl.style.display = 'flex';
    this.mediaEl.innerHTML = '';
    this._mediaMode = true;

    // None of the text controls mean anything here.
    for (const btn of [toolbar.previewBtn, toolbar.findBtn, toolbar.wrapBtn, toolbar.gotoLineBtn, toolbar.saveBtn]) {
      if (btn) btn.style.display = 'none';
    }

    if (options.unavailable) {
      const placeholder = document.createElement('div');
      placeholder.className = 'viewer-panel-unavailable';
      // A real file that simply cannot be shown. Deliberately not an error:
      // main.js distinguishes the two with err.code === 'PREVIEW_UNAVAILABLE'.
      placeholder.textContent = options.unavailable;
      this.mediaEl.appendChild(placeholder);
      return;
    }

    if (options.previewType === 'image') {
      const img = document.createElement('img');
      img.className = 'viewer-panel-image';
      img.alt = filePath;
      img.title = 'Click to switch between fitted and full size';
      const stage = document.createElement('div');
      stage.className = 'viewer-image-stage';
      const size = document.createElement('div');
      size.className = 'viewer-image-size';
      // An SVG with no size of its own reports 0.
      img.addEventListener('load', () => {
        size.textContent = img.naturalWidth ? `${img.naturalWidth} x ${img.naturalHeight} px` : '';
      });
      img.tabIndex = 0;
      img.setAttribute('role', 'button');
      img.setAttribute('aria-pressed', 'false');
      img.addEventListener('click', () => {
        const full = !stage.classList.contains('full');
        stage.classList.toggle('full', full);
        img.setAttribute('aria-pressed', String(full));
      });
      img.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        img.click();
      });
      // CSP img-src allows data: (index.html), so no object URL is needed.
      img.src = `data:${options.mimeType};base64,${options.base64}`;
      stage.appendChild(img);
      this.mediaEl.appendChild(stage);
      this.mediaEl.appendChild(size);
      return;
    }

    if (options.previewType === 'pdf') {
      // An <iframe> needs a URL the CSP's frame-src permits: that list has
      // blob: but not data:, so the bytes become an object URL.
      const frame = document.createElement('iframe');
      frame.className = 'viewer-panel-frame';
      frame.src = this._objectUrlFor(options.base64, options.mimeType || 'application/pdf');
      this.mediaEl.appendChild(frame);
      return;
    }

    if (options.previewUrl) {
      // html / pptx. ALWAYS previewUrl, never fileUrl: the preview scheme is
      // what keeps the document off a file:// origin, where it could read the
      // user's disk. Using fileUrl here would defeat the whole token design.
      const frame = document.createElement('iframe');
      frame.className = 'viewer-panel-frame viewer-frame-html';
      frame.setAttribute('sandbox', '');
      frame.src = options.previewUrl;
      this.mediaEl.appendChild(frame);
      return;
    }

    const unknown = document.createElement('div');
    unknown.className = 'viewer-panel-unavailable';
    unknown.textContent = 'Nothing to preview.';
    this.mediaEl.appendChild(unknown);
  }

  _objectUrlFor(base64, mimeType) {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const url = URL.createObjectURL(new Blob([bytes], { type: mimeType }));
    this._objectUrls.push(url);
    return url;
  }

  _clearMedia() {
    // Revoke before dropping the DOM, or the blob stays resident for the life
    // of the window — a few PDFs is tens of megabytes.
    for (const url of this._objectUrls) {
      try { URL.revokeObjectURL(url); } catch {}
    }
    this._objectUrls = [];
    this.mediaEl.innerHTML = '';
    this.mediaEl.style.display = 'none';
    this._mediaMode = false;
  }

  /** Undo what _openMedia hid, for the next file that is ordinary text. */
  _restoreTextControls() {
    const { toolbar, opts } = this;
    if (toolbar.findBtn) toolbar.findBtn.style.display = '';
    if (toolbar.wrapBtn) toolbar.wrapBtn.style.display = '';
    if (toolbar.gotoLineBtn) toolbar.gotoLineBtn.style.display = '';
    if (toolbar.saveBtn) toolbar.saveBtn.style.display = opts.onSave && !this._readOnly ? '' : 'none';
    // The markdown preview restores its own class; the JSON reader borrows the
    // same element and renames it.
    this.previewEl.className = this._isJson(this.filePath) ? 'json-reader' : 'markdown-preview';
  }

  _setPreview(show) {
    if (this.previewMode === show) return;
    this._togglePreview();
  }

  _toggleWrap() {
    if (!this.editorView || !this.editorView._wrapCompartment) return;
    this.wrapMode = !this.wrapMode;
    this.editorView.dispatch({
      effects: this.editorView._wrapCompartment.reconfigure(
        this.wrapMode ? window.CMEditorView.lineWrapping : []
      ),
    });
    this.toolbar.setWrapMode(this.wrapMode);
  }

  async _save() {
    if (!this.opts.onSave || !this.filePath || this._readOnly) return;
    // In media mode the editor still holds the PREVIOUS file's text while
    // this.filePath already points at the image or PDF. The save button is
    // hidden there, but the container also listens for 'cm-save' (Cmd/Ctrl+S),
    // and writing the old document over the new path would be silent data
    // loss. Refuse rather than rely on the button being out of reach.
    if (this._mediaMode) return;
    if (this._conflict !== null) {
      this.showNotice('Not saved: the file changed on disk. Choose which version to keep first.', this._conflictActions());
      return;
    }
    this._saving = true;
    const filePath = this.filePath;
    const content = this.getContent();
    const shown = this._shown;
    try {
      let result;
      try { result = await this.opts.onSave(filePath, content); }
      catch (err) { result = { ok: false, error: err.message }; }
      if (result && result.ok !== false) {
        this.toolbar.flashSave();
        // onSave may have opened the file again, with what is on disk now.
        if (shown === this._shown) {
          this._savedText = content;
          this.showNotice('');
          this._dirtyChanged();
        } else {
          viewerWrites.delete(filePath);
          viewerWrites.set(filePath, content);
          if (viewerWrites.size > VIEWER_WRITES_KEPT) viewerWrites.delete(viewerWrites.keys().next().value);
        }
      } else if (shown === this._shown) {
        this.showNotice(`Not saved: ${result?.error || 'the file could not be written'}`);
      }
    } finally {
      setTimeout(() => { this._saving = false; }, 500);
    }
  }

  getContent() {
    return this.editorView ? this.editorView.state.doc.toString() : '';
  }

  destroy() {
    this._remember();
    this._closeFind();
    this._shown++;
    this._conflict = null;
    this._unwatchFile();
    this._dropEditor();
    this.filePath = '';
    this._back = [];
    this._readOnly = false;
    this.showNotice('');
    this.showNav();
    this.previewEl.innerHTML = '';
    this.previewEl.style.display = 'none';
    this.refs?.refresh();
    this._jsonState = null;
    this._clearMedia();
  }

  _dropEditor() {
    if (this.editorView) {
      this.editorView.destroy();
      this.editorView = null;
    }
    // Clear stale search/goto-line bar references so they get recreated with the new editor
    delete this.editorEl._cmSearchBar;
    delete this.editorEl._cmGotoLine;
    this.editorEl.innerHTML = '';
  }

  // ── File Watching ──────────────────────────────────────────────────

  _watchFile(filePath) {
    if (!filePath || !window.api.watchFile) return;
    this._watchedPath = filePath;
    viewerWatches.set(filePath, (viewerWatches.get(filePath) || 0) + 1);
    window.api.watchFile(filePath);
  }

  _unwatchFile() {
    const filePath = this._watchedPath;
    if (!filePath) return;
    this._watchedPath = null;
    const others = (viewerWatches.get(filePath) || 1) - 1;
    if (others) {
      viewerWatches.set(filePath, others);
      return;
    }
    viewerWatches.delete(filePath);
    window.api.unwatchFile?.(filePath);
  }

  async _reloadFromDisk({ announce = false } = {}) {
    if (!this.filePath || !window.api.readFileForPanel) return;
    const shown = this._shown;
    const result = await window.api.readFileForPanel(this.filePath, this._readOnly ? { view: true } : undefined);
    if (shown !== this._shown) return;
    if (!result.ok) {
      if (announce) this.showNotice(`Could not read this file again: ${result.error}`);
      return;
    }

    // read-file-for-panel now answers with project-files.js's shapes, and an
    // image or PDF has no `content` at all. Without this guard a watcher event
    // on a binary would dispatch `undefined` into the editor.
    if (typeof result.content !== 'string' || this._mediaMode || !this.editorView) return;

    // As the editor holds it, so that line endings alone are not a change.
    const disk = result.content.replace(/\r\n?/g, '\n');
    const ours = disk === viewerWrites.get(this.filePath);
    // A viewer that only shows the file leaves it for the one with the edits.
    if (!this._readOnly || !ours) viewerWrites.delete(this.filePath);
    if (disk === this._savedText) {
      this._endConflict();
    } else if (disk === this.getContent() || (this.isDirty() && ours)) {
      this._savedText = disk;
      this._endConflict();
      this._dirtyChanged();
    } else if (this.isDirty()) {
      this._conflict = disk;
      this.showNotice('This file changed on disk. Your unsaved edits are still here.', this._conflictActions());
    } else {
      this._applyDisk(disk);
    }
  }

  _endConflict() {
    if (this._conflict === null) return;
    this._conflict = null;
    this.showNotice('');
  }

  _conflictActions() {
    return [
      { label: 'Load the new version', run: () => {
        const disk = this._conflict;
        this._endConflict();
        if (disk !== null) this._applyDisk(disk);
      } },
      { label: 'Keep mine', run: () => {
        // Seen and passed over: the edits are now edits against this text.
        if (this._conflict !== null) this._savedText = this._conflict;
        this._endConflict();
        this._dirtyChanged();
      } },
    ];
  }

  /** Put the disk's text in the editor, as a change that undo can take back. */
  _applyDisk(text) {
    this.editorView.dispatch({
      changes: { from: 0, to: this.editorView.state.doc.length, insert: text },
    });
    this._savedText = this.getContent();
    this._dirtyChanged();

    if (this.previewMode) {
      if (this._isJson(this.filePath)) {
        // Rebuild the tree from the new text, keeping which nodes were open.
        this.previewMode = false;
        this._toggleJsonReader();
        this.previewMode = true;
      } else {
        // Sanitised, not window.marked.parse(). This runs on a file-watcher
        // event, so it re-renders whatever was just written to disk without
        // anyone clicking anything. renderFilePreview: viewer-toolbar.js.
        this.previewEl.innerHTML = window.renderFilePreview(text);
        this._afterMarkdown();
      }
    }
  }

  _isMarkdown(filePath) {
    if (!filePath) return this.opts.language === 'markdown';
    const ext = filePath.split('.').pop()?.toLowerCase();
    return ext === 'md' || ext === 'mdx';
  }

  _isJson(filePath) {
    if (!filePath || !window.JsonReader) return false;
    const ext = filePath.split('.').pop()?.toLowerCase();
    return ext === 'json' || ext === 'jsonc';
  }
}

window.ViewerPanel = ViewerPanel;
