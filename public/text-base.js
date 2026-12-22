// text-base.js: an editor's text and the text of the file behind it.
//
// One file for both sides, like plan-parser.js: the page loads it as a classic
// script (window.TextBase), main requires it. Needs text-changes.js beside it.
//
// The editor (CodeMirror) splits on every kind of line end and gives its text
// back with "\n" only. So the two sides never compare or write that text as it
// is: plainText() is how it is compared, keepFileFormat() is how it is written.
// Pure: no DOM, no fs.

(function (root) {
  const LINE_END = /\r\n?|\n/g;
  const BOM = '\uFEFF';

  /** The text alone: "\n" line ends, no byte order mark. Two texts are the same when these are. */
  function plainText(text) {
    const out = String(text ?? '');
    return (out.startsWith(BOM) ? out.slice(1) : out).replace(LINE_END, '\n');
  }

  /**
   * `text` written the way the file was: its byte order mark and its line ends.
   * In a file with mixed line ends, a line that was not changed keeps its own;
   * a new line gets the kind the file has most of.
   */
  function keepFileFormat(text, old) {
    const before = String(old ?? '');
    const bom = before.startsWith(BOM) ? BOM : '';
    const now = plainText(text).split('\n');
    const ends = before.match(LINE_END) || [];
    const kinds = new Map();
    for (const end of ends) kinds.set(end, (kinds.get(end) || 0) + 1);
    if (kinds.size < 2) return bom + now.join(ends[0] || '\n');

    const usual = [...kinds].sort((a, b) => b[1] - a[1])[0][0];
    const was = plainText(before).split('\n');
    const last = now.length - 1;
    const { differingParts } = typeof require === 'function' ? require('./text-changes') : root.TextChanges;
    // The line end after each line: that of the same line before, or of the one
    // it replaced when as many came as went.
    const kept = [];
    let from = 0;
    for (const [wasFrom, wasTo, nowFrom, nowTo] of [...differingParts(was, now), [was.length, was.length, now.length, now.length]]) {
      while (from < wasFrom) kept.push(ends[from++]);
      for (let i = nowFrom; i < nowTo; i++) kept.push(wasTo - wasFrom === nowTo - nowFrom ? ends[wasFrom + i - nowFrom] : undefined);
      from = wasTo;
    }
    let out = bom;
    for (let i = 0; i < last; i++) {
      const end = kept[i] || usual;
      // A lone "\r" and then an empty line's "\n" would be read as one line end.
      if (end === '\n' && !now[i] && out.endsWith('\r')) out += '\n';
      out += now[i] + end;
    }
    return out + now[last];
  }

  /**
   * What to do in an editor when the file is read again. All three are plainText:
   *   base     what the file held when it was last loaded or saved here
   *   current  what the editor holds
   *   disk     what the file holds now
   *
   *   'same'      the file did not change
   *   'known'     it now holds what the editor holds: only the base moves
   *   'load'      nothing was typed: show the new text
   *   'conflict'  both changed: the user has to choose
   */
  function diskChange({ base, current, disk }) {
    if (disk === base) return 'same';
    if (disk === current) return 'known';
    return current === base ? 'load' : 'conflict';
  }

  const api = { plainText, keepFileFormat, diskChange };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TextBase = api;
})(typeof window !== 'undefined' ? window : globalThis);
