// The file that a name in an open text means: Ctrl+click on the name, or F12
// with the cursor in it, in the editor of viewer-panel.js. A log, a source file
// and the source of a document name files as an answer of Claude does. Nothing is
// looked up before that, and the text is not changed.
(function (root) {
  const node = typeof module !== 'undefined' && module.exports;
  const links = node ? require('./terminal-links.js') : root.TerminalFileLinks;

  const AROUND = 1000; // of a line without end
  const BATCH = 32;    // what main takes in one call
  // `require('./a')`, `import './a'`: what the name of a module leaves out.
  const MODULE_ENDS = ['.js', '.ts', '.tsx', '.jsx', '.mjs', '.cjs', '.mts', '.d.ts', '.vue', '.svelte', '.json', '.css', '.scss',
    '/index.js', '/index.ts', '/index.tsx', '/index.jsx'];
  const MODULE = /^\.\.?\/(?:.*\/)?[^/]+$/;

  /** The readings of a line that hold `column` (from 0), the fullest first. */
  function readingsAt(line, column) {
    const from = Math.max(0, column - AROUND);
    return links.findReadings(line.slice(from, column + AROUND))
      .filter(({ start, end }) => from + start <= column && column <= from + end)
      .map(({ reference }) => reference);
  }

  /** What to ask main for, in the order of preference. */
  function questions(references) {
    return [...new Set(references.flatMap(reference => (MODULE.test(reference)
      ? [reference, ...MODULE_ENDS.map(end => reference + end)] : [reference])))].slice(0, BATCH);
  }

  const isThere = target => !!(target?.filePath || target?.choices?.length);
  /** The first answer that is a file; a folder `./a` only when there is no `./a.js`. */
  const best = answers => answers.find(target => isThere(target) && !target.directory) || answers.find(isThere) || null;

  /**
   * panel: a ViewerPanel. `open(target)` opens a file, `context()` is what main
   * looks a name up for. `ui` stands in for main and the page in tests.
   */
  function attach(panel, { open, openFolder, context, ui = {} }) {
    const resolve = ui.resolve || ((references, about) => root.api.resolveTerminalFiles(references, about));
    const choose = ui.chooseFile || ((...args) => root.FileRefs.chooseFile(...args));
    const isMac = /Mac|iPhone|iPad/.test(root.navigator?.platform || '');
    let request = 0;

    async function follow(references, event) {
      const mine = ++request;
      const file = panel.filePath;
      const asked = questions(references);
      const about = context();
      let answers;
      // Beside the file first, as a module is meant.
      try { answers = await resolve(asked, MODULE.test(asked[0]) ? { ...about, mode: 'link' } : about); } catch { answers = null; }
      if (mine !== request || panel.filePath !== file) return;
      if (!answers) { panel.notice.say(`Could not look up: ${references[0]}`); return; }
      const target = best(answers);
      if (!target) { panel.notice.say(`No such file: ${references[0]}`); return; }
      const go = ({ label: _label, ...picked }) => {
        if (!picked.directory) return open(picked);
        return openFolder ? openFolder(picked) : root.FileMenu.openFolder(picked.filePath);
      };
      if (target.choices) choose(event, target, go);
      else go(target);
    }

    const at = pos => {
      const { doc } = panel.editorView.state;
      const line = doc.lineAt(pos);
      return readingsAt(line.text, pos - line.from);
    };

    /** The file named at the cursor. */
    function openAtCursor() {
      if (!panel.editorView) return;
      const { head } = panel.editorView.state.selection.main;
      const references = at(head);
      if (!references.length) { panel.notice.say('No file is named at the cursor.'); return; }
      // The list of several opens below the name.
      const place = panel.editorView.coordsAtPos(head);
      follow(references, place ? { clientX: place.left, clientY: place.bottom + 4 } : {});
    }

    // Before the editor, which would put a cursor there. A click on no name is the editor's.
    panel.editorEl.addEventListener('mousedown', event => {
      if (event.button !== 0 || event.altKey || event.shiftKey || !(isMac ? event.metaKey : event.ctrlKey)) return;
      const view = panel.editorView;
      if (!view?.contentDOM.contains(event.target)) return;
      const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
      const references = pos == null ? [] : at(pos);
      if (!references.length) return;
      event.preventDefault();
      event.stopPropagation();
      follow(references, event);
    }, true);
    panel.editorEl.addEventListener('keydown', event => {
      if (event.key !== 'F12' || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      event.preventDefault();
      event.stopPropagation();
      openAtCursor();
    }, true);

    return { openAtCursor };
  }

  const api = { attach, readingsAt, questions, best };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.EditorRefs = api;
})(typeof window !== 'undefined' ? window : globalThis);
