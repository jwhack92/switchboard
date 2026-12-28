/**
 * viewer-panel.js — Unified viewer component for CodeMirror-based panels.
 *
 * A single component used by plan viewer, memory viewer, and file panel.
 * Manages toolbar, editor, preview area, and all interactions.
 * Watches files for external changes and reloads automatically.
 *
 * Toolbar buttons are shown/hidden automatically based on file type:
 *   - Find, Go to symbol: shown for text
 *   - Preview: shown for markdown files; it opens where the editor was, and the
 *     editor where the preview was (preview-place.js)
 *   - Headings: shown for markdown files
 *   - Wrap: always shown (defaults on for markdown, off for others)
 *   - Save: shown if onSave is provided
 *   - Close: shown if onClose is provided
 *   - Copy path/content: shown if opted in
 *
 * Unsaved text: `_doc.base` is the file's text as it was last loaded or saved
 * here. The user has typed something when the editor differs from it, and the
 * file has changed when the disk differs from it. A change on disk is shown at
 * once only when nothing was typed; else the user is asked.
 *
 * A file that is left with unsaved text keeps it. An owner that comes back to the
 * file as it was, such as a tab, takes a snapshot(). In every other case the text
 * waits in `_drafts` and comes back with the file. Both hold on to the `_doc`, so
 * a save that ends after its file was left still finds it. A file that is renamed
 * takes all of it along (relocate). If a deleted file had its new name, that one's
 * unsaved text waits in `_aside`.
 *
 * Depends on: viewer-toolbar.js, viewer-notice.js, text-base.js, viewer-follow.js, preview-place.js,
 * codemirror-bundle.js, which the caller of open() has asked for (editor-load.js),
 * markdown-sanitize.js, file-refs.js for the links of a
 * preview (looked up when a panel is made), find-in-view.js for finding in a
 * preview, and confirmDialog (dialogs.js) when typed text is thrown away.
 */

// Where each file was scrolled to, while the window lives.
const VIEWER_PLACES_KEPT = 200;
const viewerPlaces = new Map();

/** The text of a snapshot that is not saved, or null. */
function unsavedIn({ doc, state, options }) {
  if (!doc || !state || options.readOnly || options.notUtf8 || options.tail) return null;
  // The length first: a tab strip asks for each of its tabs.
  if (state.doc.length === doc.base.length && state.doc.toString() === doc.base) return null;
  return state.doc.toString();
}

/** A snapshot's file was renamed. */
function moveSnapshot(snapshot, newPath) {
  const filePath = newPath(snapshot.filePath);
  if (filePath === snapshot.filePath) return;
  snapshot.filePath = filePath;
  snapshot.title = filePath.split(/[\\/]/).pop();
  // The address of an HTML page has the old path in it.
  snapshot.options = { ...snapshot.options, previewUrl: undefined };
}
/** Letters. A longer file opens as text: drawing the preview of 5 MB holds the window for four seconds. The button still draws it. */
const MOST_PREVIEWED = 1024 * 1024;

class ViewerPanel {
  /** Every panel of this window; they live as long as it does. */
  static all = new Set();

  /** path -> drafts that came over a reload of the page (unsaved-reload.js), for whichever panel opens the file first. */
  static reloaded = new Map();

  /**
   * @param {HTMLElement} container - Parent element to render into
   * @param {Object} opts
   * @param {Function}  opts.onSave       - async (filePath, content, base) => { ok }
   *   or { ok: false, error }. `base` is the text the edit started from. In the
   *   result, `disk` is the file's text when the save was refused because that
   *   is newer, `content` is it when the save wrote something other than what it
   *   was given, and `note` is something the user has to know about the save.
   * @param {Function}  opts.onClose      - () => void
   * @param {boolean}   opts.copyPath     - Show copy-path button
   * @param {boolean}   opts.copyContent  - Show copy-content button
   * @param {string}    opts.language     - 'markdown' or 'auto' (default 'markdown')
   * @param {string}    opts.storageKey   - localStorage key for preview mode persistence
   * @param {Function}  opts.linkContext  - () => what main resolves a preview's links
   *                                        against, beside the file itself
   * @param {Function}  opts.openTarget   - (target) => open a followed reference;
   *                                        without it the panel uses openLinked()
   * @param {Function}  opts.openFolder   - (target) => show a folder a reference names
   * @param {Object}    opts.history      - { back, forward, folder, state } for an
   *                                        owner that keeps its own history; state()
   *                                        answers what toolbar.setNav() takes
   * @param {Function}  opts.fileMenu     - (anchor, viewItems, panel) => show the menu of the
   *                                        file; with it there is a "..." button
   * @param {Function}  opts.onDirtyChange - (isDirty) => void
   * @param {Function}  opts.onThrownAway - (filePath) => the user threw the typed text of a file away
   *                                        that is gone; the panel is empty now
   * @param {Function}  opts.showPath     - (toolbar, filePath) draws the path its
   *                                        own way; without it the path is text
   */
  constructor(container, opts = {}) {
    ViewerPanel.all.add(this);
    this.container = container;
    this.opts = opts;

    // State
    this.filePath = '';
    this.editorView = null;
    this.previewMode = opts.storageKey ? localStorage.getItem(opts.storageKey) === 'true' : false;
    this.wrapMode = false;
    this._watchedPath = null;
    this._stale = false;        // it changed while the window was hidden
    this._doc = null;           // { base, failed } of the text on screen, see above
    this._disk = '';            // the file's text the notice is about
    this._drafts = new Map();   // path -> { text, doc }: typed, not saved, not on screen
    this._aside = new Map();    // path -> drafts of deleted files another file has the name of now
    this._saving = null;        // the promise of the save that is running
    this._saves = 0;
    this._options = {};
    this._readOnly = false;     // only shown, or not UTF-8: reading it already lost letters
    this._back = [];            // snapshots behind the file a link led to
    this._shown = 0;            // drops an answer meant for an earlier file
    this._linkRequest = 0;
    this._findBar = null;       // of the preview and the JSON reader

    // Create toolbar — always include preview, wrap, save; visibility managed in open()
    this.toolbar = window.createViewerToolbar({
      copyPath: !!opts.copyPath,
      copyContent: !!opts.copyContent,
      preview: true,
      outline: true,
      // In the menu too (viewItems), and with keys: where there is a menu they have no button beside it.
      wrap: !opts.fileMenu,
      gotoLine: !opts.fileMenu,
      find: true,
      symbols: !opts.fileMenu,
      save: !!opts.onSave,
      close: !!opts.onClose,
      back: true,
      forward: !!opts.history,
      folder: !!opts.history,
      open: !opts.fileMenu && !!window.FileMenu, // else its menu has the ways out
      more: !!opts.fileMenu,
    });
    container.insertBefore(this.toolbar.el, container.firstChild);

    this.notice = window.createViewerNotice({
      load: () => this._answer(() => this._loadDisk(this._disk)),
      keep: () => this._answer(() => this._keepText()),
      save: () => this._answer(() => { this._keepText(); this._save(); }),
      discard: () => this._throwAway(),
    });
    container.appendChild(this.notice.el);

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
    this.previewEl.setAttribute('role', 'region');
    this.previewEl.setAttribute('aria-label', 'Preview');
    // A code block that was colored has new text nodes for the find bar.
    this.previewEl.addEventListener('code-colored', () => this._findBar?.refresh());
    // So has a text with a name that became a link; many come at once.
    this.previewEl.addEventListener('text-linked', () => {
      if (!this._findBar) return;
      clearTimeout(this._linkedTimer);
      this._linkedTimer = setTimeout(() => this._findBar?.refresh());
    });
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

    const openTarget = target => window.FileMenu?.openedOutside(target.filePath) || (this.opts.openTarget ? this.opts.openTarget(target) : this.openLinked(target));
    this.editorRefs = window.EditorRefs?.attach(this, { open: openTarget, openFolder: opts.openFolder, context: () => this._linkContext() });
    this.refs = window.FileRefs?.attach(this.previewEl, {
      getContext: () => this._linkContext(),
      openFolder: opts.openFolder,
      open: openTarget,
      notice: message => this.notice.say(message),
    });

    // Wire toolbar events
    this._wireEvents();

    // Listen for Cmd/Ctrl+S from CM editors
    container.addEventListener('cm-save', () => this._save());
    container.addEventListener('cm-change', () => this._dirtyChanged());
    // The editor binds Ctrl+F itself; this is for everywhere else in the viewer.
    container.addEventListener('keydown', (e) => {
      const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? e.metaKey : e.ctrlKey;
      if (e.defaultPrevented || !mod || e.shiftKey || e.altKey || this._mediaMode) return;
      if (e.key?.toLowerCase() === 'f') this.find();
      else if (e.key?.toLowerCase() === 'j') this.goToSymbol();
      else return;
      e.preventDefault();
    });

    // Listen for file changes from main process
    this._onFileChanged = (changedPath, change) => {
      // Main says it in the system's spelling, the CLI may have written C:/work.
      if (!this._watchedPath || samePathKey(changedPath) !== samePathKey(this._watchedPath)) return;
      if (change?.gone) this._fileGone();
      // Nobody sees it: once, when the window is looked at again.
      else if (document.hidden) this._stale = true;
      else this._reloadFromDisk();
    };
    document.addEventListener('visibilitychange', () => {
      if (document.hidden || !this._stale) return;
      this._stale = false;
      if (this._watchedPath) this._reloadFromDisk();
    });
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
    toolbar.outlineBtn?.addEventListener('click', () => this._openOutline(toolbar.outlineBtn));
    toolbar.openBtn?.addEventListener('click', () => window.FileMenu.showOpenMenu(this.filePath, toolbar.openBtn, this.lineInView()));
    toolbar.symbolBtn?.addEventListener('click', () => this.goToSymbol());
    // The field of the open list keeps the keyboard, so that the click can close it.
    toolbar.symbolBtn?.addEventListener('mousedown', (e) => e.preventDefault());
    toolbar.moreBtn?.addEventListener('click', () => opts.fileMenu(toolbar.moreBtn, this.viewItems(), this));

    if (toolbar.closeBtn && opts.onClose) {
      toolbar.closeBtn.addEventListener('click', () => opts.onClose());
    }

    if (toolbar.copyPathBtn) {
      toolbar.copyPathBtn.addEventListener('click', async () => {
        if (await copyText(this.filePath)) toolbar.flashCopyPath(); // copy-text.js says it when not
      });
    }

    if (toolbar.copyContentBtn) {
      toolbar.copyContentBtn.addEventListener('click', async () => {
        if (await copyText(this.getContent())) toolbar.flashCopyContent();
      });
    }
  }

  /** For an editor outside: the line the user looks at, or null in a preview. The end of a long file does not know its lines. */
  lineInView() {
    return this._options.tail || this.editorEl.style.display === 'none' ? null : window.FileMenu.lineInView(this.editorView);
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
   * @param {Object} [options.target]      { line, column, length, endLine, focus } to go to,
   *                                       { anchor } for a heading of the preview,
   *                                       or { text, endText } to select; with
   *                                       focus: false the keyboard stays where it is
   * @param {boolean} [options.missing]    there is no such file: `content` is not what it holds (openKept)
   * @param {boolean} [options.notUtf8]    show the text, but do not let it be edited
   * @param {Object} [options.tail]        { size }: the text is only the end of a file of
   *                                       that size, so it is not edited either
   * @param {boolean} [options.readOnly]   the same, for a file that is only looked at
   * @param {boolean} [options.asText]     it was read as its source; so is each later read
   * @param {boolean} [options.preview]    overrides the stored preview preference
   * @param {Object} [options.against]     { text, split, wrap }: the editor shows what differs from
   *                                       that text, side by side or in one column
   */
  open(title, filePath, content, options = {}) {
    const again = filePath === this.filePath;
    this._letGoOfLinks();
    this._show(title, filePath, content, options, { again });
  }

  /** The typed text of a file that is not there any more, or 'unread': that cannot be read. Ask holdsUnsaved() first. */
  openKept(title, filePath, notice = 'goneTyped') {
    // On screen it stays, with its undo.
    if (filePath !== this.filePath || this.viewingLink() || !this.isDirty()) this.open(title, filePath, '', { missing: true });
    this.notice.show(notice);
  }

  /** The file on screen was just read, so it is there: a notice that it is gone goes. */
  isThere() {
    if (this.notice.kind !== 'gone' && this.notice.kind !== 'goneTyped') return;
    this._unwatchFile(); // its folder may have been gone too, and then nothing was watched
    this._watchFile(this.filePath);
    this._reloadFromDisk();
  }

  /** The files behind the one a link led to are not gone back to. */
  _letGoOfLinks() {
    for (const snapshot of this._back) this.keepDraft(snapshot);
    this._back = [];
  }

  /**
   * `again`: the file is on screen already. `snapshot`: it is put back as that
   * was, so nothing that waits for the file is put in its place.
   */
  _show(title, filePath, content, options, { again = false, snapshot = null } = {}) {
    this._unwatchFile();
    this._closeText();
    this._clearMedia();
    this._readOnly = !!(options.readOnly || options.notUtf8 || options.tail);
    const { target: _target, missing, ...kept } = options;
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
      if (!options.unavailable) this._watchFile(filePath);
      return;
    }

    const isMd = this._isMarkdown(filePath);

    this.editorEl.style.display = '';
    this.mediaEl.style.display = 'none';
    this._restoreTextControls();

    // Save preview preference before resetting
    const wantPreview = isMd && (options.preview
      ?? (content.length <= MOST_PREVIEWED && !!this.opts.storageKey && localStorage.getItem(this.opts.storageKey) === 'true'));

    // Reset to edit mode before updating content
    this._leavePreview();

    // A new editor for every file. The text used to be swapped in the old one,
    // which is an edit like any other: undo brought the file before back under
    // this file's path, and a save wrote it there.
    const draft = snapshot || this._readOnly ? null : this._takeDraft(filePath, again && !missing);
    const text = window.TextBase.plainText(content);
    this._createEditor(draft ? draft.text : text, filePath);
    // Side by side both texts have a name of their own (createDiffEditor).
    if (this.editorView.contentDOM && !options.against?.split) this.editorView.contentDOM.ariaLabel = `Text of ${title}`;
    this._doc = snapshot?.doc || draft?.doc || { base: text, failed: '' };
    if (draft && missing) {
      this._fileGone();
      this._dirtyChanged();
    } else if (draft) {
      this._diskHolds(content);
      // Not when the file was on screen a moment ago: the user never left it.
      // Text of a deleted file is shown instead of this file's, so it is always said.
      if ((draft.aside || !again) && !this.notice.kind && this.isDirty()) this.notice.show('restored');
      this._sayFailed();
    }
    this._showSave(); // text that was kept, or a clean file after one that was not
    if (this._readOnly) this._standingNotice();
    this.editorEl.classList.toggle('only-tail', !!options.tail);
    if (options.tail && this.toolbar.gotoLineBtn) this.toolbar.gotoLineBtn.style.display = 'none';

    // Set wrap default based on file type
    this.wrapMode = isMd || !!options.against?.wrap;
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
    // Of the end of a log the end is wanted.
    if (options.tail && !snapshot && !viewerPlaces.has(filePath)) window.ViewerFollow.scrollToEnd(this.editorView);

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

  /** The list of functions, headings and so on over the text (symbol-picker.js); a second time closes it. */
  goToSymbol() {
    if (this._mediaMode || !this.filePath || !this.editorView) return;
    if (this._symbols?.isOpen) { this._symbols.close(); return; }
    this._symbols = window.SymbolPicker?.open(this);
  }

  /** The toolbar's buttons as rows of a menu: a narrow toolbar has no room for all of them. isRare: behind "More" there (file-menu.js). */
  viewItems() {
    if (this._mediaMode || !this.editorView) return [];
    const mod = window.api.platform === 'darwin' ? 'Cmd' : 'Ctrl';
    return [
      { label: 'Find', icon: window.ICONS.find(14), hint: `${mod}+F`, onClick: () => this.find() },
      ...(this._isMarkdown(this.filePath) ? [{ label: 'Headings', icon: window.ICONS.outline(14), onClick: () => this._openOutline(this.toolbar.moreBtn) }] : []),
      { label: 'Go to symbol', isRare: true, icon: window.ICONS.symbol(14), hint: `${mod}+J`, onClick: () => this.goToSymbol() },
      ...(this.previewMode ? [] : [
        ...(this.editorRefs ? [{ label: 'Open the file named here', isRare: true, icon: window.ICONS.file(14), hint: 'F12', onClick: () => this.editorRefs.openAtCursor() }] : []),
        ...(this._options.tail ? [] : [{ label: 'Go to line', isRare: true, icon: window.ICONS.gotoLine(14), hint: `${mod}+G`,
          onClick: () => window.cmOpenGotoLine?.(this.editorView) }]),
        { label: this.wrapMode ? 'Do not wrap lines' : 'Wrap lines', isRare: true, icon: window.ICONS.wrap(14), onClick: () => this._toggleWrap() },
      ]),
    ];
  }

  _closeFind() {
    this._symbols?.leave();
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

  /** What is always said about this file, or nothing. */
  _standingNotice() {
    const { notUtf8, tail } = this._options;
    if (tail) this.notice.show('tail', `${window.FileBrowser?.formatBytes(tail.size) || `${tail.size} B`}.`);
    else if (notUtf8) this.notice.show('readOnly');
    else this.notice.hide();
  }

  /** Go to the line, the heading or the text a reference names. */
  reveal(target) {
    if (target?.line && this._options.tail) {
      this.notice.say(`Line ${target.line} is not looked for in a file this long.`);
    } else if (target?.line) {
      if (this.previewMode) this._setPreview(false);
      this.goTo(target.line, target.column, target.endLine, target);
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
      this._select({ anchor: from, head }, target.focus);
    }
  }

  _createEditor(content, filePath) {
    const { against } = this._options;
    if (against) {
      this.editorView = window.createDiffEditor(
        this.editorEl, against.text, content, filePath, { split: against.split, wrap: this.wrapMode, readOnly: this._readOnly },
      );
      return;
    }
    // A file a link led to can be of any kind.
    if (this.opts.language === 'auto' || this._options.readOnly) {
      this.editorView = window.createEditableViewer(
        this.editorEl, content, filePath, { wrap: this.wrapMode, readOnly: this._readOnly },
      );
    } else {
      this.editorView = window.createPlanEditor(this.editorEl, content, { readOnly: this._readOnly });
    }
  }

  /** isChosen: with the button. A link to a line needs the text once, and that is no wish for all files. */
  _togglePreview({ isChosen = true } = {}) {
    this._closeFind();
    // A .json/.jsonc file gets the reader tree where a .md file gets rendered
    // markdown. Same button, same slot, same "second view of this text".
    if (this._isJson(this.filePath)) {
      this.previewMode = this._toggleJsonReader();
      return;
    }
    const arrive = window.PreviewPlace?.follow(this._sides());
    this.previewMode = toggleMarkdownPreview({
      editorEl: this.editorEl,
      previewEl: this.previewEl,
      toggleBtn: this.toolbar.previewBtn,
      editorView: this.editorView,
      isPreview: this.previewMode,
      storageKey: isChosen && this.opts.storageKey,
      draw: (_el, text) => this._drawPreview(text),
    });
    if (this.previewMode) this._afterMarkdown();
    arrive?.();
  }

  /** What preview-place.js asks for. */
  _sides() {
    return { view: this.editorView, previewEl: this.previewEl, text: this.getContent(), inPreview: this.previewMode };
  }

  _openOutline(anchor) {
    window.PreviewPlace?.openOutline({ ...this._sides(), goTo: (line) => this.goTo(line) }, anchor);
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

  /** A note draws its links too (note-view.js). */
  _drawPreview(text) { window.drawMarkdownPreview(this.previewEl, text); }

  _toggleJsonReader() {
    const { toolbar } = this;
    if (this.previewMode) {
      this.previewEl.style.display = 'none';
      this.editorEl.style.display = '';
      toolbar.previewBtn.classList.remove('active');
      toolbar.previewBtn.title = 'Show as a tree';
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
  goTo(line, column, endLine, { length = 0, focus } = {}) {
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
      if (column && length) selection.head = Math.min(selection.anchor + length, lineInfo.to);
    }
    this._select(selection, focus);
  }

  /**
   * Puts text behind that of the file, as a paragraph of its own and not saved, and shows it from
   * its beginning. Answers whether it could.
   */
  async addAtEnd(text) {
    // A tab that was open has the text it was read with. Added to that, it could not be saved
    // without taking away what is in the file since.
    const shown = this._shown;
    await this._reloadFromDisk();
    if (shown !== this._shown || !this.editorView || this._mediaMode || this._readOnly) return false;
    if (this.previewMode) this._setPreview(false);
    const { doc } = this.editorView.state;
    const had = doc.toString();
    const gap = !had.trim() || /\n[^\S\n]*\n$/.test(had) ? '' : had.endsWith('\n') ? '\n' : '\n\n';
    this.editorView.dispatch({ changes: { from: doc.length, insert: `${gap}${text}\n` } });
    const start = doc.length + gap.length;
    this._select({ anchor: start + text.length });
    // The user reads it before it is saved: a long one would have its beginning above the edge.
    const centered = window.CMEditorView?.scrollIntoView;
    if (centered) this.editorView.dispatch({ effects: centered(start, { y: 'center' }) });
    return true;
  }

  _select(selection, focus = true) {
    const centered = window.CMEditorView?.scrollIntoView;
    // Not under the hands of someone who types here: the next key would replace it.
    const typing = !focus && this.editorView.hasFocus;
    this.editorView.dispatch({ ...(typing ? {} : { selection }),
      ...(centered ? { effects: centered(selection.anchor, { y: 'center' }) } : { scrollIntoView: true }) });
    if (focus) this.editorView.focus();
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
    try { result = await readWithEditor(window.api.readFileForPanel(target.filePath, { view: true }), this.editorEl); }
    catch (err) { result = { ok: false, error: err.message }; }
    if (shown !== this._shown || request !== this._linkRequest) return;
    if (!result.ok && result.code !== 'PREVIEW_UNAVAILABLE') {
      this.notice.say(`${target.filePath} was not opened. ${result.error}`);
      return;
    }
    const previous = this.snapshot();
    if (previous) this._back.push(previous);
    this._closeText({ discard: true });   // the snapshot has it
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
      doc: this._doc,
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
    this._show(snapshot.title, snapshot.filePath, snapshot.doc?.base, { ...snapshot.options, preview: false }, { snapshot });
    if (this._mediaMode || !snapshot.state || !this.editorView) {
      this.reveal(target);
      return snapshot.options.unavailable ? Promise.resolve() : this._reloadFromDisk();
    }
    if (snapshot.options.against) {
      // That state belongs to two editors that are gone. The text is what counts.
      this.editorView.dispatch({ changes: { from: 0, to: this.editorView.state.doc.length, insert: snapshot.state.doc } });
    } else {
      this.editorView.setState(snapshot.state);
      this.editorView._wrapCompartment = snapshot.wrapCompartment;
    }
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
    this._sayFailed();
    // The file may have changed while another was on screen.
    const shown = this._shown;
    const read = this._reloadFromDisk({ announce: true });
    // Text to select is looked for in what is on disk now.
    if (target?.text) return read.then(() => { if (shown === this._shown) this.reveal(target); });
    this.reveal(target);
    return read;
  }

  /** False for a picture, a page or a placeholder. */
  showsText() {
    return !this._mediaMode && !!this.editorView;
  }

  /** True when the editor holds text that is not in the file. */
  isDirty() {
    if (this._mediaMode || this._readOnly || !this.editorView || !this._doc) return false;
    const { doc } = this.editorView.state;
    // The length first: this runs on every keystroke.
    return doc.length !== this._doc.base.length || doc.toString() !== this._doc.base;
  }

  /** The text of the file on screen as it was last read or saved, without what was typed since. */
  fileText() { return this._doc?.base; }

  /** True when text typed in this file is not saved: on screen, left for another file, or brought by a reload. */
  hasTyped(filePath) {
    if (filePath === this.filePath && this.isDirty()) return true;
    const draft = this._drafts.get(filePath);
    if (draft && draft.text !== draft.doc.base) return true;
    return this._aside.has(filePath) || ViewerPanel.reloaded.has(filePath)
      || this._back.some((snapshot) => snapshot.filePath === filePath && unsavedIn(snapshot) !== null);
  }

  /** The same, for a file that is about to be opened: what a window left that was closed since is this window's from now on. */
  holdsUnsaved(filePath) {
    if (this.hasTyped(filePath)) return true;
    window.takeKeptText?.(filePath); // unsaved-reload.js
    return ViewerPanel.reloaded.has(filePath);
  }

  _dirtyChanged() {
    this._showSave();
    if (this.notice.kind === 'gone' && this.isDirty()) this._fileGone(); // typed after it was deleted
    this.opts.onDirtyChange?.(this.isDirty());
    window.unsavedTextChanged?.(); // unsaved-reload.js
  }

  /** Save is there while there is something to save. Its key works always. */
  _showSave() {
    this.toolbar.saveBtn?.classList.toggle('nothing-to-save', !this.isDirty());
  }

  /** The unsaved text of a snapshot that is not put back waits for the file instead. */
  keepDraft(snapshot) {
    const text = unsavedIn(snapshot);
    if (text !== null) this._keep(snapshot.filePath, { text, doc: snapshot.doc });
  }

  _keep(filePath, draft) {
    // The same file can be edited in two tabs: neither text takes the other's place.
    if (this._drafts.get(filePath)?.doc !== draft.doc) this._setAside(filePath);
    this._drafts.set(filePath, draft);
  }

  /**
   * A file, or a folder above it, was renamed. Only paths change, also those of
   * the text that waits in _drafts and of the files behind a link: the editor,
   * its undo history and the notice stay as they are. The caller waits for
   * saveDone() first, as the answer of a running save is about the old path.
   *
   * @param {Function} newPath  (path) => the path that file has now
   * @param {string} [title]    of the file that was opened here; its name when not
   *                            given. The ones reached by links go by their name.
   */
  relocate(newPath, title) {
    for (const [before, draft] of [...this._drafts]) {
      const now = newPath(before);
      if (now === before) continue;
      this._drafts.delete(before);
      this._setAside(now);
      this._drafts.set(now, draft);
    }
    for (const [before, drafts] of [...this._aside]) {
      const now = newPath(before);
      if (now === before) continue;
      this._aside.delete(before);
      this._aside.set(now, [...(this._aside.get(now) || []), ...drafts]);
    }
    if (!this.filePath) return;
    for (const snapshot of this._back) moveSnapshot(snapshot, newPath);
    const [opened] = this._back;
    if (opened && title) opened.title = title;
    const filePath = newPath(this.filePath);
    this._setAside(filePath);
    if ((title && !opened) || filePath !== this.filePath) {
      this.title = (!opened && title) || filePath.split(/[\\/]/).pop();
      this.toolbar.setTitle(this.title);
    }
    if (filePath === this.filePath) return;

    const watched = !!this._watchedPath;
    this._unwatchFile();
    const kind = (p) => [this._isMarkdown(p), this._isJson(p)].join();
    const otherKind = kind(filePath) !== kind(this.filePath);
    this.filePath = filePath;
    this.showPath();
    this._options = { ...this._options, previewUrl: undefined };   // the old path is in it
    if (otherKind && !this._mediaMode) {
      this._leavePreview();
      this._restoreTextControls();
    }
    if (watched) this._watchFile(filePath);
  }

  /**
   * Files were renamed or trashed: `newPath(filePath)` answers where a file is
   * now, or null when it is gone. `title` is relocate's. A file that is gone gives
   * way to the one its link was in; its unsaved text goes with it, as main's
   * question before the trash said. False when nothing is left to show.
   */
  async followMoves(newPath, title) {
    await this.saveDone();
    this._back = this._back.filter(snapshot => newPath(snapshot.filePath) !== null);
    if (this.filePath && newPath(this.filePath) === null) {
      const behind = this._back.pop();
      this._closeText({ discard: true });
      if (behind) await this.restore(behind);
      else this.destroy();
    }
    this.showNav();
    this.relocate(filePath => newPath(filePath) ?? filePath, title);
    return !!this.filePath;
  }

  /**
   * The unsaved text at `filePath` is another file's than the one that has this
   * name now. It keeps its own base, so that a save of the file does not make it
   * look like an edit of what was saved: it would then replace that unasked.
   */
  _setAside(filePath) {
    const draft = this._drafts.get(filePath);
    if (!draft) return;
    this._drafts.delete(filePath);
    this._aside.set(filePath, [...(this._aside.get(filePath) || []), { ...draft, aside: true }]);
  }

  /** The unsaved text to open a file with: its own, else one set aside, but not in a file that is on screen already. */
  _takeDraft(filePath, again) {
    const own = this._drafts.get(filePath);
    this._drafts.delete(filePath);
    // It is no longer unsaved when a save ended after the file was left.
    if (own && own.text !== own.doc.base) return own;
    if (again) return undefined;
    window.takeKeptText?.(filePath); // unsaved-reload.js
    const reloaded = ViewerPanel.reloaded.get(filePath);
    if (reloaded?.length === 1) ViewerPanel.reloaded.delete(filePath);
    if (reloaded) return reloaded.pop();
    const drafts = this._aside.get(filePath);
    if (drafts?.length === 1) this._aside.delete(filePath);
    return drafts?.pop();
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
    for (const btn of [toolbar.previewBtn, toolbar.outlineBtn, toolbar.findBtn, toolbar.symbolBtn, toolbar.wrapBtn, toolbar.gotoLineBtn, toolbar.saveBtn]) {
      if (btn) btn.style.display = 'none';
    }

    if (options.unavailable) {
      const placeholder = document.createElement('div');
      placeholder.className = 'viewer-panel-unavailable';
      // A real file that simply cannot be shown. Deliberately not an error:
      // main.js distinguishes the two with err.code === 'PREVIEW_UNAVAILABLE'.
      placeholder.textContent = options.unavailable;
      // Under it what can be done all the same.
      if (window.FileMenu) placeholder.appendChild(window.FileMenu.outsideButtons(filePath));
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
    const isJson = this._isJson(this.filePath);
    // The preview button is the second view of the file, whatever that means
    // for its type: rendered markdown, or the JSON reader tree.
    if (toolbar.previewBtn) {
      toolbar.previewBtn.style.display = (isJson || this._isMarkdown(this.filePath)) ? '' : 'none';
      toolbar.previewBtn.title = isJson ? 'Show as a tree' : 'Preview';
    }
    if (toolbar.outlineBtn) toolbar.outlineBtn.style.display = this._isMarkdown(this.filePath) ? '' : 'none';
    if (toolbar.findBtn) toolbar.findBtn.style.display = '';
    if (toolbar.symbolBtn) toolbar.symbolBtn.style.display = '';
    if (toolbar.wrapBtn) toolbar.wrapBtn.style.display = '';
    if (toolbar.gotoLineBtn) toolbar.gotoLineBtn.style.display = '';
    if (toolbar.saveBtn) toolbar.saveBtn.style.display = opts.onSave && !this._readOnly ? '' : 'none';
    // The markdown preview restores its own class; the JSON reader borrows the
    // same element and renames it.
    this.previewEl.className = isJson ? 'json-reader' : 'markdown-preview';
  }

  /** Show the text again, without changing what the user chose (localStorage). */
  _leavePreview() {
    if (!this.previewMode) return;
    this._closeFind();
    this.previewEl.style.display = 'none';
    this.editorEl.style.display = '';
    if (this.toolbar.previewBtn) this.toolbar.previewBtn.classList.remove('active');
    this.previewMode = false;
  }

  _setPreview(show) {
    if (this.previewMode === show) return;
    this._togglePreview({ isChosen: false });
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

  /** One save at a time: the second one needs the base the first one sets. */
  _save() {
    const doc = this._doc;
    const run = () => (doc === this._doc ? this._saveNow() : undefined);
    const saving = this._saving = this._saving ? this._saving.then(run) : run();
    saving.then(() => { if (this._saving === saving) this._saving = null; });
    return saving;
  }

  /** Resolves when no save is running, at once if none is. */
  async saveDone() {
    while (this._saving) await this._saving;
  }

  /** Never rejects: a save that failed is said in the notice, and the text stays. */
  async _saveNow() {
    if (!this.opts.onSave || !this.filePath) return;
    // An image or a PDF has no editor, and getContent() answers '' without one.
    // The save button is hidden there, but the container also listens for
    // 'cm-save' (Cmd/Ctrl+S), and writing that over the file would be silent
    // data loss. Refuse rather than rely on the button being out of reach.
    if (this._mediaMode || this._readOnly || !this.editorView) return;
    const { filePath, _doc: doc, _shown: shown } = this;
    const content = this.getContent();
    this._saves++;
    let result;
    try { result = await this.opts.onSave(filePath, content, doc.base); } catch (err) {
      result = { ok: false, error: err.message };
    }
    const saved = !!result && result.ok !== false;
    const error = result?.error || 'The file could not be written.';
    if (saved) Object.assign(doc, { base: content, failed: '' });
    // Another file is open by now, or was in between. A newer file on disk is
    // noticed on the way back.
    if (shown !== this._shown) {
      if (!saved && typeof result?.disk !== 'string') doc.failed = error;
      if (doc !== this._doc) return;
      this._sayFailed();
      this._dirtyChanged();
      return;
    }
    if (typeof result?.disk === 'string') {
      this._diskHolds(result.disk, { refused: true });
      return;
    }
    if (!saved) {
      this.notice.show('failed', error);
      return;
    }
    this.notice.hide();
    this.toolbar.flashSave();
    this._dirtyChanged();
    if (typeof result.content === 'string') this._diskHolds(result.content);
    if (result.note && !this.notice.kind) this.notice.show('saved', result.note);
  }

  /** A save failed while its file was away. That the file has changed is worth more: it has to be answered. */
  _sayFailed() {
    const { failed } = this._doc;
    this._doc.failed = '';
    if (failed && this.isDirty() && (!this.notice.kind || this.notice.kind === 'restored')) this.notice.show('failed', failed);
  }

  getContent() {
    return this.editorView ? this.editorView.state.doc.toString() : '';
  }

  /** Take the file off the screen. Unsaved text is kept for when it is opened
   *  again, unless `discard` says that the user gave it up, or has a snapshot. */
  destroy({ discard = false } = {}) {
    this._unwatchFile();
    this._closeText({ discard });
    this._letGoOfLinks();
    this.filePath = '';
    this._readOnly = false;
    this.showNav();
    this.previewEl.innerHTML = '';
    this.previewEl.style.display = 'none';
    this.refs?.refresh();
    this._jsonState = null;
    this._clearMedia();
  }

  /** The end of the open text: its editor, its undo history, its notice. */
  _closeText({ discard = false } = {}) {
    this._remember();
    this._closeFind();
    if (!discard && this.isDirty()) this._keep(this.filePath, { text: this.getContent(), doc: this._doc });
    this._shown++;
    this._doc = null;
    this.notice.hide();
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
    this._stale = false;
    window.api.watchFile(filePath);
  }

  _unwatchFile() {
    if (this._watchedPath && window.api.unwatchFile) {
      window.api.unwatchFile(this._watchedPath);
      this._watchedPath = null;
    }
  }

  /** The text stays on screen. What another notice offered to load is gone as well. That a save failed is worth more. */
  _fileGone() {
    if (this.notice.kind !== 'failed') this.notice.show(this.isDirty() ? 'goneTyped' : 'gone');
  }

  /** Else the text of a file that is gone would come back for good. */
  async _throwAway() {
    const { filePath, _shown: shown } = this;
    const isGone = async () => {
      await this._reloadFromDisk(); // that it is back may not have been heard
      return shown === this._shown && this.notice.kind === 'goneTyped';
    };
    if (!await isGone()) return;
    const question = 'The file is not there any more, so this text is nowhere else.';
    if (!await confirmDialog(question, { title: `Throw away your text in “${filePath.split(/[\\/]/).pop()}”?`, confirm: 'Throw it away', danger: true })) return;
    if (!await isGone()) return;
    this.destroy({ discard: true });
    this._dirtyChanged();
    if (this.opts.onThrownAway) this.opts.onThrownAway(filePath);
    else this.notice.say('This file is not there any more.');
  }

  /** `announce`: say so when the file cannot be read. */
  async _reloadFromDisk({ announce = false } = {}) {
    const { filePath, _shown: shown } = this;
    if (!filePath || !window.api.readFileForPanel) return;
    const how = { view: !!this._options.readOnly, asText: !!this._options.asText };
    let saves;
    let result;
    do {
      // A save that runs while the file is read would make the answer older
      // than the base, and the text before the save would come back.
      await this._saving;
      saves = this._saves;
      result = await window.api.readFileForPanel(filePath, how);
    } while (saves !== this._saves && shown === this._shown);

    if (shown !== this._shown || filePath !== this.filePath) return;
    if (!result.ok) {
      if (announce && this.isDirty() && (result.code === 'ENOENT' || /^ENOENT\b/.test(result.error || ''))) this._fileGone();
      else if (announce || result.code === 'PREVIEW_UNAVAILABLE') this.notice.say(`This file could not be read again. What you see is what it held before. ${result.error}`);
      return;
    }
    if (this.notice.kind === 'gone' || this.notice.kind === 'goneTyped') this._standingNotice();
    if (this._mediaMode) {
      const { ok: _ok, content, filePath: _filePath, ...preview } = result;
      const { readOnly, base64, previewUrl } = this._options;
      if (base64 !== undefined && base64 === preview.base64) return;
      // Nothing is typed in a preview, so it is simply shown again. An HTML page
      // keeps its address: the one it was opened with may reach the whole
      // project, the one in this answer only the folder of the file.
      this._show(this.title, filePath, content, { ...preview, readOnly, previewUrl: previewUrl || preview.previewUrl }, { again: true });
      return;
    }
    // read-file-for-panel now answers with project-files.js's shapes, and an
    // image or PDF has no `content` at all. Without this guard a watcher event
    // on a binary would dispatch `undefined` into the editor.
    if (typeof result.content !== 'string') return;
    // It became UTF-8, or stopped being it. Typed text is not taken away for
    // that; main refuses to save it over such a file.
    // The same for text that became too long to show whole, or short again.
    const { notUtf8, tail } = this._options;
    const otherTail = !!result.tail !== !!tail;
    if ((!!result.notUtf8 !== !!notUtf8 || otherTail) && !this.isDirty()) {
      this._show(this.title, filePath, result.content,
        { ...this._options, notUtf8: result.notUtf8, tail: result.tail, preview: this.previewMode }, { again: true });
      return;
    }
    // The typed text cannot be compared with the end of the file alone.
    if (otherTail) {
      this.notice.say('This file has grown too long to be shown whole. Your unsaved text is still here.');
      return;
    }
    if (result.tail) this._tailGrew(result.tail);
    this._diskHolds(result.content);
  }

  _tailGrew(tail) {
    this._options = { ...this._options, tail };
    this._standingNotice();
  }

  /** The file holds `text` now. Show it if nothing was typed, else ask.
   *  `refused`: a save has just failed because of it. */
  _diskHolds(text, { refused = false } = {}) {
    const { plainText, diskChange } = window.TextBase;
    const disk = plainText(text);
    const change = diskChange({ base: this._doc.base, current: this.getContent(), disk });
    this._disk = text;
    if (change === 'load') this._loadDisk(text);
    else if (change === 'conflict') {
      // The watcher often reports the change just after the save it refused.
      this.notice.show(refused || this.notice.kind === 'refused' ? 'refused' : 'changed');
    } else {
      this._doc.base = disk;
      if (this.notice.kind === 'changed' || this.notice.kind === 'refused') this.notice.hide();
      this._dirtyChanged();
    }
  }

  /** A button of the notice, which goes with it: the keyboard goes back to the text, or it would be nowhere. */
  _answer(act) {
    const had = this.notice.el.contains(document.activeElement);
    act();
    if (had && !this.notice.el.contains(document.activeElement)) (this.previewMode ? this.previewEl : this.editorView)?.focus();
  }

  /** The user has seen that the file is newer and wants the typed text all the same. */
  _keepText() {
    this._doc.base = window.TextBase.plainText(this._disk);
    this.notice.hide();
    this._dirtyChanged();
  }

  /** Put the file's text in the editor. An edit like any other, so undo brings the old text back. */
  _loadDisk(text) {
    this._doc.base = window.TextBase.plainText(text);
    this._standingNotice();
    if (this.editorView) {
      window.ViewerFollow.followInEditor(this.editorView, this._doc.base);
    }
    this._dirtyChanged();

    if (this.previewMode) {
      if (this._isJson(this.filePath)) {
        // Rebuild the tree from the new text, keeping which nodes were open.
        const { scrollTop } = this.previewEl;
        this.previewMode = false;
        this._toggleJsonReader();
        this.previewMode = true;
        this.previewEl.scrollTop = scrollTop;
      } else {
        // Sanitised, not window.marked.parse(). This runs on a file-watcher
        // event, so it re-renders whatever was just written to disk without
        // anyone clicking anything.
        window.ViewerFollow.followInPreview(this.previewEl, () => {
          this._drawPreview(this._doc.base);
          this._afterMarkdown();
        });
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
