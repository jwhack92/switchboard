// file-menu.js: what can be done with a file of the viewer outside the viewer.
// "Open outside Switchboard…" in the Changes view has the ways out of the app,
// the "..." button and the menu of a tab these and more (file-panel.js,
// jsonl-viewer.js), and a file with no preview has them as buttons.
//
// Whether a file may be opened in its usual program is main's to say
// (open-outside.js). Main also finds the editors and starts one, and keeps which
// one it was (open-in-editor.js): that one is a row of its own.
//
// Uses, when it runs: showContextMenu (projects-view.js), copyText
// (copy-text.js), alertDialog (dialogs.js), FileBrowser (file-browser.js).
(function (root) {
  // Main looks at the file first. A dead drive must not keep the menu away.
  const ANSWER_MS = 400;

  const OPEN = 'Open in its usual program';
  const SHOW = 'Show in folder';

  /** What `asked` answers, or `other` when it fails or takes too long. */
  function inTime(asked, other) {
    const late = new Promise(resolve => { setTimeout(resolve, ANSWER_MS, other); });
    return Promise.race([asked.catch(() => other), late]);
  }
  // Null: not known yet. The row is there then, and main looks again at the click.
  const canOpen = filePath => inTime(root.api.canOpenInDefaultProgram(filePath), null);
  const NO_EDITORS = { editors: [], chosen: null };
  let lastEditors = null; // what main said last, for when it is slow
  const findEditors = () => inTime(root.api.listEditors().then(found => (lastEditors = found)), lastEditors);

  async function run(call, filePath) {
    // The other program takes the focus: a marker for the focus watch.
    try { window.TermDiag && window.TermDiag.focusMark('open-outside'); } catch {}
    let answer;
    try { answer = await call(filePath); } catch (err) { answer = { ok: false, error: err.message }; }
    if (!answer?.ok) await alertDialog(answer?.error || 'The other program gave no answer. Try it again.', { title: 'Not opened' });
  }
  const open = filePath => run(root.api.openInDefaultProgram, filePath);
  const show = filePath => run(root.api.showFileInFolder, filePath);

  // What the viewer has no preview of and main opens (project-files.js, open-outside.js).
  const FOR_ITS_PROGRAM = /\.(?:xlsx|docx|pptx|heic|tiff?)$/i;
  /**
   * A click on the name of a workbook opens it in its program at once: the viewer could
   * only say that it cannot show it. Answers false for a file that is the viewer's.
   */
  function openedOutside(filePath) {
    if (!FOR_ITS_PROGRAM.test(filePath)) return false;
    return open(filePath).then(() => true);
  }

  /** Opens a file the viewer does not show in its usual program. Answers why not, when main does not allow it, or null. */
  async function openOrWhy(filePath) {
    if (!await root.api.canOpenInDefaultProgram(filePath).catch(() => false)) return 'It has no preview, and Switchboard starts no program for this kind of file.';
    await open(filePath);
    return null;
  }

  /** The editors as rows: the one used last by its name, the others behind one row. */
  function editorItems({ editors, chosen }, filePath, line, first) {
    const row = ({ id, name }, label) => ({ label, onClick: () => run(file => root.api.openInEditor({ filePath: file, line, editor: id }), filePath) });
    const used = editors.find(({ id }) => id === chosen) || (editors.length === 1 ? editors[0] : null);
    const others = editors.filter(one => one !== used);
    return [
      used ? row(used, `${first} ${used.name}`) : null,
      others.length ? { label: used ? `${first} another editor` : `${first} an editor`, submenu: others.map(one => row(one, one.name)) } : null,
    ];
  }

  /**
   * The ways to open a file outside the app. `line` is the one in view,
   * or null. The labels go on from the word that led here.
   */
  async function showOpenMenu(filePath, anchor, line = null) {
    const [opens, known] = await Promise.all([canOpen(filePath), findEditors()]);
    const found = known || NO_EDITORS;
    if (anchor.isConnected === false) return null;
    return showContextMenu([
      { label: 'In its usual program', icon: root.ICONS.outside(14), disabled: opens === false, hint: opens === false ? 'could start something' : '', onClick: () => open(filePath) },
      { label: SHOW, icon: root.ICONS.folder(14), onClick: () => show(filePath) },
      ...(found.editors.length ? editorItems(found, filePath, line, 'In') : [{ label: 'In an editor', disabled: true, hint: known ? 'none found' : 'still looking, open this menu again' }]),
    ].filter(Boolean), { anchor });
  }

  /** The line of a text editor that is in view: that of the cursor when it is, else the first one. Null without an editor on screen. */
  function lineInView(view) {
    const box = view?.scrollDOM?.getBoundingClientRect?.();
    if (!box?.height || !view.lineBlockAtHeight) return null;
    const top = box.top - view.documentTop;
    const cursor = view.lineBlockAt(view.state.selection.main.head);
    const first = view.lineBlockAtHeight(top);
    // One that is cut off at the top is not the first that can be read.
    const next = first.top < top - 2 && first.to < view.state.doc.length ? view.lineBlockAt(first.to + 1) : first;
    const isInView = cursor.top >= top - 2 && cursor.bottom <= top + box.height;
    return view.state.doc.lineAt((isInView ? cursor : next).from).number;
  }

  /** A folder in the file manager. Main opens nothing here that is not a folder. */
  const openFolder = folder => run(async path => {
    const { error } = await root.api.openPath(path);
    return { ok: !error, error };
  }, folder);

  /** The path below the deepest of `roots` ([{ path }]) that holds the file, as the system writes it, or null. */
  function relativePath(filePath, roots) {
    const windows = root.api.platform === 'win32';
    const inside = root.FileBrowser.breadcrumbFor(filePath, roots, root.api.platform)?.segments.at(-1)?.path;
    return inside ? (windows ? inside.replace(/\//g, '\\') : inside) : null;
  }

  function copyItems(filePath, roots) {
    const relative = relativePath(filePath, roots);
    return [
      { label: 'Copy path', icon: root.ICONS.copyPath(14), onClick: () => copyText(filePath) },
      ...(relative ? [{ label: 'Copy relative path', onClick: () => copyText(relative) }] : []),
    ];
  }

  /**
   * The menu of a file: what is done in the viewer, where the file goes, what is copied. `before` are rows
   * of the viewer, those with isRare are behind "More". `beside`, `copies` and `after` are rows of the caller
   * too: with the ways out, before what is copied, and at the end. `position` is showContextMenu's:
   * { anchor } or { x, y }.
   */
  async function showFileMenu(filePath, position, { roots = [], before = [], beside = [], copies = [], after = [], line = null } = {}) {
    const [opens, known] = await Promise.all([canOpen(filePath), findEditors()]);
    const found = known || NO_EDITORS;
    // The tab or the toolbar can be gone by now.
    if (position.anchor?.isConnected === false) return null;
    const rare = before.filter((row) => row.isRare);
    const isOne = rare.length === 1; // needs no menu of its own
    return showContextMenu([
      before.filter((row) => isOne || !row.isRare),
      [
        opens !== false ? { label: OPEN, icon: root.ICONS.outside(14), onClick: () => open(filePath) } : null,
        { label: SHOW, icon: root.ICONS.folder(14), onClick: () => show(filePath) },
        ...editorItems(found, filePath, line, 'Open in'),
        ...beside,
        rare.length > 1 ? { label: 'More', icon: root.ICONS.more(14), submenu: rare } : null,
      ],
      [...copies, ...copyItems(filePath, roots)],
      after,
    ].filter((group) => group.length).flatMap((group, i) => (i ? [{ sep: true }, ...group] : group)), position);
  }

  /** Behind "…" of a page that shows one text: a plan or a note (app.js). panel: its ViewerPanel. */
  const showTextMenu = (anchor, before, panel) => showFileMenu(panel.filePath, { anchor }, {
    before, copies: panel.showsText() ? [{ label: 'Copy the text', icon: root.ICONS.copy(14), onClick: () => copyText(panel.getContent()) }] : [], line: panel.lineInView(),
  });

  /** The same for a file the viewer has no preview of: two buttons, the first when main allows it. */
  function outsideButtons(filePath) {
    const group = document.createElement('div');
    group.className = 'viewer-outside';
    const add = (label, act) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'fp-toolbar-btn viewer-outside-btn';
      button.textContent = label;
      button.addEventListener('click', () => act(filePath));
      return button;
    };
    group.appendChild(add(SHOW, show));
    canOpen(filePath).then(opens => { if (opens) group.insertBefore(add(OPEN, open), group.firstChild); });
    return group;
  }

  const api = { openedOutside, showFileMenu, showTextMenu, showOpenMenu, lineInView, openFolder, outsideButtons, relativePath, copyItems, show, openOrWhy };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FileMenu = api;
})(typeof window !== 'undefined' ? window : globalThis);
