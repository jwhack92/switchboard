/**
 * viewer-panel.js — Unified viewer component for CodeMirror-based panels.
 *
 * A single component used by plan viewer, memory viewer, and file panel.
 * Manages toolbar, editor, preview area, and all interactions.
 * Watches files for external changes and reloads automatically.
 *
 * Toolbar buttons are shown/hidden automatically based on file type:
 *   - Preview: shown for markdown files
 *   - Wrap: always shown (defaults on for markdown, off for others)
 *   - Save: shown if onSave is provided
 *   - Close: shown if onClose is provided
 *   - Copy path/content: shown if opted in
 *
 * Unsaved text: the panel keeps `_base`, the file's text as it was last loaded
 * or saved here. The user has typed something when the editor differs from it,
 * and the file has changed when the disk differs from it. A change on disk is
 * shown at once only when nothing was typed; else the user is asked. Unsaved
 * text of a file that is left for another one waits in `_drafts` and comes back
 * with the file. A file that is renamed takes all of it along (relocate). If a
 * deleted file had its new name, that one's unsaved text waits in `_aside`.
 *
 * Depends on: viewer-toolbar.js, viewer-notice.js, text-base.js,
 *   codemirror-bundle.js, markdown-sanitize.js
 */

/** Letters. A longer file opens as text: drawing the preview of 5 MB holds the window for four seconds. The button still draws it. */
const MOST_PREVIEWED = 1024 * 1024;

class ViewerPanel {
  /** Every panel of this window; they live as long as it does. */
  static all = new Set();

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
    this._base = '';       // the file's text as last loaded or saved here (plainText)
    this._readOnly = false; // not UTF-8: reading it already lost letters, so it is never written
    this._disk = '';       // the file's text the notice is about
    this._drafts = new Map(); // path -> { text, base, failed }: typed, not saved, not on screen
    this._aside = new Map(); // path -> drafts of deleted files another file has the name of now
    this._opened = 0;      // counts open() and destroy(), to drop answers that come too late
    this._saving = null;   // the promise of the save that is running
    this._saves = 0;

    // Create toolbar — always include preview, wrap, save; visibility managed in open()
    this.toolbar = window.createViewerToolbar({
      copyPath: !!opts.copyPath,
      copyContent: !!opts.copyContent,
      preview: true,
      wrap: true,
      gotoLine: true,
      save: !!opts.onSave,
      close: !!opts.onClose,
    });
    container.insertBefore(this.toolbar.el, container.firstChild);

    this.notice = window.createViewerNotice({
      load: () => this._loadDisk(this._disk),
      keep: () => this._keepText(),
      save: () => { this._keepText(); this._save(); },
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
    this._previewUrl = undefined; // of the HTML page on screen
    // Expansion state for the JSON reader, kept per open file so collapsing a
    // big tree is not undone by a save.
    this._jsonState = null;

    // Wire toolbar events
    this._wireEvents();

    // Listen for Cmd/Ctrl+S from CM editors
    container.addEventListener('cm-save', () => this._save());

    // Listen for file changes from main process
    this._onFileChanged = (changedPath) => {
      if (changedPath === this._watchedPath) this._reloadFromDisk();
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
   * @param {boolean} [options.notUtf8]    show the text, but do not let it be edited
   * @param {boolean} [options.returning]  the user comes back to a tab that was
   *                                       not closed: no word about kept text
   * @param {Object} [options.target]      { line, column } to scroll to
   */
  open(title, filePath, content, options = {}) {
    const again = filePath === this.filePath;
    this._unwatchFile();
    this._closeText();
    this._clearMedia();

    this.filePath = filePath;
    this._base = window.TextBase.plainText(content);
    this._readOnly = !!options.notUtf8;
    this._title = title;
    this.toolbar.setTitle(title);
    this.toolbar.setPath(filePath);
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
    const wantPreview = isMd && content.length <= MOST_PREVIEWED && this.opts.storageKey && localStorage.getItem(this.opts.storageKey) === 'true';

    // Reset to edit mode before updating content
    this._leavePreview();

    // A new editor for every file. The text used to be swapped in the old one,
    // which is an edit like any other: undo brought the file before back under
    // this file's path, and a save wrote it there.
    const draft = this._readOnly ? null : this._takeDraft(filePath, again);
    this._createEditor(draft ? draft.text : content, filePath);
    if (draft) {
      this._base = draft.base;
      this._disk = content;
      this._diskHolds(content);
      // Not when the file was on screen a moment ago: the user never left it.
      // Text of a deleted file is shown instead of this file's, so it is always said.
      const known = !draft.aside && (again || options.returning);
      if (!known && !this.notice.kind && this.isDirty()) this.notice.show('restored');
      if (draft.failed) this._saveFailed(draft.failed);
    }
    if (this._readOnly) this.notice.show('readOnly');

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

    // A location to land on — a terminal link clicked as `main.js:523`, or a
    // JSON reader row jumped to. Applied after the preview decision, because
    // scrolling the editor is pointless while the preview is covering it.
    if (options.target && options.target.line) {
      if (this.previewMode) this._setPreview(false);
      this.goTo(options.target.line, options.target.column);
    }

    // Watch for external changes
    this._watchFile(filePath);
  }

  _createEditor(content, filePath) {
    if (this.opts.language === 'auto') {
      this.editorView = window.createEditableViewer(
        this.editorEl, content, filePath, { wrap: this.wrapMode, readOnly: this._readOnly },
      );
    } else {
      this.editorView = window.createPlanEditor(this.editorEl, content, { readOnly: this._readOnly });
    }
  }

  _togglePreview() {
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
      draw: (_el, text) => this._drawPreview(text),
    });
  }

  /** A note draws its links too (note-view.js). */
  _drawPreview(text) { drawMarkdownPreview(this.previewEl, text); }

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
        note.className = 'json-reader-error';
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
    return true;
  }

  /** Put the cursor on a 1-based line/column and scroll it into view. */
  goTo(line, column) {
    if (!this.editorView || !line) return;
    const doc = this.editorView.state.doc;
    const lineNumber = Math.max(1, Math.min(Number(line) || 1, doc.lines));
    const lineInfo = doc.line(lineNumber);
    // A column past the end of the line clamps to its end rather than
    // spilling onto the next one.
    const position = column
      ? Math.min(lineInfo.from + Math.max(0, Number(column) - 1), lineInfo.to)
      : lineInfo.from;
    this.editorView.dispatch({ selection: { anchor: position }, scrollIntoView: true });
    this.editorView.focus();
  }

  // ── Non-text previews ──────────────────────────────────────────────

  _openMedia(filePath, options) {
    const { toolbar } = this;
    this.editorEl.style.display = 'none';
    this.previewEl.style.display = 'none';
    this.mediaEl.style.display = 'block';
    this.mediaEl.innerHTML = '';
    this._mediaMode = true;
    this._previewUrl = options.previewUrl;

    // None of the text controls mean anything here.
    for (const btn of [toolbar.previewBtn, toolbar.wrapBtn, toolbar.gotoLineBtn, toolbar.saveBtn]) {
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
      // CSP img-src allows data: (index.html), so no object URL is needed.
      img.src = `data:${options.mimeType};base64,${options.base64}`;
      this.mediaEl.appendChild(img);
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
      frame.className = 'viewer-panel-frame';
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
      toolbar.previewBtn.title = isJson ? 'Toggle JSON reader' : 'Toggle markdown preview';
    }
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
    this.previewEl.style.display = 'none';
    this.editorEl.style.display = '';
    if (this.toolbar.previewBtn) this.toolbar.previewBtn.classList.remove('active');
    this.previewMode = false;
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

  /** True when the editor holds text that is not in the file. */
  isDirty() {
    return !!(this.filePath && this.editorView && !this._mediaMode)
      && window.TextBase.plainText(this.getContent()) !== this._base;
  }

  /** True when text typed in this file is not saved, on screen or left for another file. */
  holdsUnsaved(filePath) {
    return filePath === this.filePath ? this.isDirty() : this._drafts.has(filePath);
  }

  /** One save at a time: the second one needs the base the first one sets. */
  _save() {
    const opened = this._opened;
    const run = () => (opened === this._opened ? this._saveNow() : undefined);
    const saving = this._saving = this._saving ? this._saving.then(run) : run();
    saving.then(() => { if (this._saving === saving) this._saving = null; });
    return saving;
  }

  /** Resolves when no save is running, at once if none is. */
  async saveDone() {
    while (this._saving) await this._saving;
  }

  /**
   * A file, or a folder above it, was renamed. Only paths change, also those of
   * the text that waits in _drafts: the editor, its undo history and the notice
   * stay as they are. The caller waits for saveDone() first, as the answer of a
   * running save is about the old path.
   *
   * @param {Function} newPath  (path) => the path that file has now
   * @param {string} [title]    of the open file; its name when not given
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
    const filePath = newPath(this.filePath);
    this._setAside(filePath);
    if (title || filePath !== this.filePath) {
      this._title = title || filePath.split(/[\\/]/).pop();
      this.toolbar.setTitle(this._title);
    }
    if (filePath === this.filePath) return;

    const watched = !!this._watchedPath;
    this._unwatchFile();
    const kind = (p) => [this._isMarkdown(p), this._isJson(p)].join();
    const otherKind = kind(filePath) !== kind(this.filePath);
    this.filePath = filePath;
    this.toolbar.setPath(filePath);
    this._previewUrl = undefined;   // the old path is in it
    if (otherKind && !this._mediaMode) {
      this._leavePreview();
      this._restoreTextControls();
    }
    if (watched) this._watchFile(filePath);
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
    if (own) this._drafts.delete(filePath);
    if (own || again) return own;
    const drafts = this._aside.get(filePath);
    if (drafts?.length === 1) this._aside.delete(filePath);
    return drafts?.pop();
  }

  /** Never rejects: a save that failed is said in the notice, and the text stays. */
  async _saveNow() {
    if (!this.opts.onSave || !this.filePath) return;
    // An image or a PDF has no editor, and getContent() answers '' without one.
    // The save button is hidden there, but the container also listens for
    // 'cm-save' (Cmd/Ctrl+S), and writing that over the file would be silent
    // data loss. Refuse rather than rely on the button being out of reach.
    if (this._mediaMode || this._readOnly || !this.editorView) return;
    const { filePath, _opened: opened } = this;
    const content = this.getContent();
    this._saves++;
    let result;
    try { result = await this.opts.onSave(filePath, content, this._base); } catch (err) {
      result = { ok: false, error: err.message };
    }
    const saved = !!result && result.ok !== false;
    const error = result?.error || 'the file could not be written.';
    if (saved) this._savedAs(filePath, window.TextBase.plainText(content));
    // Another file is open by now. Text that was not saved waits in _drafts, and
    // so does the word that it was not. A newer file is noticed on the way back.
    if (opened !== this._opened) {
      if (saved || typeof result?.disk === 'string') return;
      const draft = this._drafts.get(filePath);
      if (draft) draft.failed = error;
      else if (this.filePath === filePath) this._saveFailed(error);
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
    if (typeof result.content === 'string') this._diskHolds(result.content);
    if (result.note && !this.notice.kind) this.notice.show('saved', result.note);
  }

  /** A save failed while its file was away. That the file has changed is worth more: it has to be answered. */
  _saveFailed(error) {
    if (this.isDirty() && (!this.notice.kind || this.notice.kind === 'restored')) this.notice.show('failed', error);
  }

  /** The file holds `text` now, whether it is still on screen or was left meanwhile. */
  _savedAs(filePath, text) {
    if (this.filePath === filePath) this._base = text;
    const draft = this._drafts.get(filePath);
    if (!draft) return;
    if (draft.text === text) this._drafts.delete(filePath);
    else draft.base = text;
  }

  /** The file's text as it was last loaded or saved here, without what was typed since. */
  fileText() {
    return this._base;
  }

  getContent() {
    return this.editorView ? this.editorView.state.doc.toString() : '';
  }

  /** Take the file off the screen. Unsaved text is kept for when it is opened
   *  again, unless `discard` says that the user gave it up. */
  destroy({ discard = false } = {}) {
    this._unwatchFile();
    this._closeText({ discard });
    this.filePath = '';
    this.previewEl.innerHTML = '';
    this.previewEl.style.display = 'none';
    this._jsonState = null;
    this._clearMedia();
  }

  /** The end of the open text: its editor, its undo history, its notice. */
  _closeText({ discard = false } = {}) {
    if (!discard && this.isDirty()) {
      this._drafts.set(this.filePath, { text: window.TextBase.plainText(this.getContent()), base: this._base });
    }
    this._opened++;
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
    window.api.watchFile(filePath);
  }

  _unwatchFile() {
    if (this._watchedPath && window.api.unwatchFile) {
      window.api.unwatchFile(this._watchedPath);
      this._watchedPath = null;
    }
  }

  async _reloadFromDisk() {
    const { filePath, _opened: opened } = this;
    if (!filePath || !window.api.readFileForPanel) return;
    let saves;
    let result;
    do {
      // A save that runs while the file is read would make the answer older
      // than the base, and the text before the save would come back.
      await this._saving;
      saves = this._saves;
      result = await window.api.readFileForPanel(filePath);
    } while (saves !== this._saves && opened === this._opened);

    if (opened !== this._opened || filePath !== this.filePath || !result.ok) return;
    if (this._mediaMode) {
      // Nothing is typed in a preview, so it is simply opened again. An HTML page
      // keeps its address: the one it was opened with may reach the whole
      // project, the one in this answer only the folder of the file.
      this.open(this._title, filePath, result.content, { ...result, previewUrl: this._previewUrl || result.previewUrl });
      return;
    }
    // read-file-for-panel now answers with project-files.js's shapes, and an
    // image or PDF has no `content` at all. Without this guard a watcher event
    // on a binary would dispatch `undefined` into the editor.
    if (typeof result.content !== 'string') return;
    // It became UTF-8, or stopped being it. Typed text is not taken away for
    // that; main refuses to save it over such a file.
    if (!!result.notUtf8 !== this._readOnly && !this.isDirty()) {
      this.open(this._title, filePath, result.content, { notUtf8: result.notUtf8 });
      return;
    }
    this._diskHolds(result.content);
  }

  /** The file holds `text` now. Show it if nothing was typed, else ask.
   *  `refused`: a save has just failed because of it. */
  _diskHolds(text, { refused = false } = {}) {
    const { plainText, diskChange } = window.TextBase;
    const disk = plainText(text);
    const change = diskChange({ base: this._base, current: plainText(this.getContent()), disk });
    if (change === 'load') this._loadDisk(text);
    else if (change === 'conflict') {
      this._disk = text;
      // The watcher often reports the change just after the save it refused.
      this.notice.show(refused || this.notice.kind === 'refused' ? 'refused' : 'changed');
    } else {
      this._base = disk;
      if (this.notice.kind === 'changed' || this.notice.kind === 'refused') this.notice.hide();
    }
  }

  /** The user has seen that the file is newer and wants the typed text all the same. */
  _keepText() {
    this._base = window.TextBase.plainText(this._disk);
    this.notice.hide();
  }

  /** Put the file's text in the editor. An edit like any other, so undo brings the old text back. */
  _loadDisk(text) {
    this._base = window.TextBase.plainText(text);
    if (!this._readOnly) this.notice.hide();
    if (this.editorView) {
      this.editorView.dispatch({
        changes: { from: 0, to: this.editorView.state.doc.length, insert: text },
      });
    }

    if (this.previewMode) {
      if (this._isJson(this.filePath)) {
        // Rebuild the tree from the new text, keeping which nodes were open.
        this.previewMode = false;
        this._toggleJsonReader();
        this.previewMode = true;
      } else {
        // Sanitised, not window.marked.parse(). This runs on a file-watcher
        // event, so it re-renders whatever was just written to disk without
        // anyone clicking anything.
        this._drawPreview(text);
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
