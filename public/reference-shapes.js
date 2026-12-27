// The ways a file is named in a text beyond "one word that looks like a path":
// a line in words, a frame of a stack trace, the message of a compiler, a path
// with spaces, a wiki link, a path that the edge of the window cut in two.
//
// One text can be read in several ways. All of them are asked about, and
// `choose` keeps the fullest one that is on the disk (terminal-file-links.js),
// so a reading that is wrong costs one stat and is never a link.
(function (root) {
  const TOO_LONG = 1024;        // as main has it
  const WORDS_IN_A_NAME = 6;
  const MOST_PLACES = 12;       // as main has it
  const NAMED_LINES = String.raw`lines?\s+(\d{1,7})(?:\s*(?:-|\u2013|to|through)\s*(\d{1,7}))?`;
  // `main.js line 12`, `main.js, lines 12-20`, `File "x.py", line 12`, `x.cs:line 12`, `x.sh: line 12:`
  const LINE_AFTER = new RegExp(String.raw`^["'\x60\u201d\u2019)*]{0,3}(?:\s*[,:(\u00b7]\s*|\s+)${NAMED_LINES}(?!\d|\s+(?:of|in)\s+\S*\.\w)`, 'i');
  // `lines 40 to 60 of x.py`, "line 7 in the file `x.py`"
  const LINE_BEFORE = new RegExp(String.raw`(?:^|[^\w-])${NAMED_LINES}\s+(?:of|in|from)\s+(?:the\s+)?(?:file\s+)?["'\x60(\u201c\u2018*]{0,3}$`, 'i');
  const HAS_LINE = /(?::\d+|#L\d+(?:C\d+)?(?:-L?\d+(?:C\d+)?)?)$/i;
  const ENDS_IN_FILE = /[^./\\\s]\.[a-z][\w-]{0,15}$/i;
  // What stands at the end of a name in a tight form of its line.
  const TIGHT = [
    /^(.+?)\((\d+)(?:,\d+)?(?:,\d+,\d+)?\)?$/,         // tsc, csc: b.ts(12,5)
    /^(.+?):\[(\d+)(?:,\d+)?\]?$/,                     // maven: A.java:[12,5]
    /^(.+?):L(\d+)(?:[-\u2013]L?(\d+))?$/i,            // a.js:L12-L20
    /^(.+?)(?::|#L)(\d+)\u2013L?(\d+)$/i,              // a.js:12\u201320
  ];
  const BETWEEN = /[,;|=\u2192\u2014\u2026\u201c\u201d\u201e\u2018\u2019\u00ab\u00bb\uff08\uff09]|->|::/g;
  const EDGE = /^[([{*_"'\u201c\u201e\u2018\u00ab]+/;
  const TRAIL = /[.,;:!?*"'\u201d\u2019\u00bb]+$/;
  const pair = (from, to) => (to && Number(to) >= Number(from) ? `${from}-${to}` : from);

  /** Without the closing brackets at the end that nothing in it opens. `trail`: what else goes with each. */
  function unbalanced(value, trail = TRAIL) {
    for (const [open, close] of [['(', ')'], ['[', ']'], ['{', '}']]) {
      if (!value.endsWith(close)) continue;
      let left = value.split(close).length - value.split(open).length;
      while (left-- > 0 && value.endsWith(close)) value = trail ? value.slice(0, -1).replace(trail, '') : value.slice(0, -1);
    }
    return value;
  }

  /**
   * All readings of `text`, the fullest first: `[{ reference, start, end }]`.
   * `plain` are the ones of terminal-links.js, `looksLikeFile` its test.
   */
  function readings(text, plain, looksLikeFile) {
    const found = [];
    const add = (reference, start, end) => {
      if (reference.length <= TOO_LONG && looksLikeFile(reference)) found.push({ reference, start, end });
    };
    if (text.includes('[[')) wikiLinks(text, add);
    if (text.includes('](')) markdownLinks(text, add);
    if (text.includes('=> ')) movedFiles(text, add);
    if (/[\u201c\u201e\u2018\u00ab]/.test(text)) {
      for (const match of text.matchAll(/[\u201c\u201e\u2018\u00ab]([^\u201c\u201d\u201e\u2018\u2019\u00ab\u00bb\r\n]+)[\u201d\u201c\u2019\u00bb]/g)) {
        add(match[1], match.index + 1, match.index + 1 + match[1].length);
      }
    }
    const words = [...text.matchAll(/\S+/g)];
    if (/[\\/]/.test(text)) spacedNames(text, words, add);
    looseNames(text, words, add);
    found.push(...plain);
    const seen = new Set(plain.map(one => one.start));
    for (const word of words) partsOfWord(word[0], word.index, (reference, start, end) => {
      if (!seen.has(start) || !plain.some(one => one.start === start && one.reference === reference)) add(reference, start, end);
    });
    return withLines(text, found);
  }

  // A line that stands beside the name, in words. The link stays on the name.
  function withLines(text, found) {
    if (!/\bline/i.test(text)) return found;
    return found.flatMap(one => {
      if (HAS_LINE.test(one.reference)) return [one];
      const beside = LINE_AFTER.exec(text.slice(one.end, one.end + 60)) || LINE_BEFORE.exec(text.slice(Math.max(0, one.start - 60), one.start));
      return beside ? [{ ...one, reference: `${one.reference}:${pair(beside[1], beside[2])}` }, one] : [one];
    });
  }

  function wikiLinks(text, add) {
    for (const match of text.matchAll(/\[\[([^\s\][|#](?:[^\][|#\r\n]{0,200}[^\s\][|#])?)(?:#[^\][|\r\n]{0,200})?(?:\|[^\][\r\n]{0,200})?\]\]/g)) {
      const start = match.index + 2;
      const end = match.index + match[0].length - 2;
      add(`${match[1]}.md`, start, end);
      add(match[1], start, end);
    }
  }

  // An address with a title or with %20 in it.
  function markdownLinks(text, add) {
    for (const match of text.matchAll(/\]\(([^()\r\n<>]{1,1024})\)/g)) {
      const target = match[1].replace(/\s+["'(].*$/, '');
      const start = match.index + 2;
      let name = target;
      try { name = decodeURIComponent(target); } catch {}
      if (name !== match[1]) add(name, start, start + target.length);
    }
  }

  // git: `src/{old => new}/a.js`
  function movedFiles(text, add) {
    for (const match of text.matchAll(/([^\s{}]{0,500})\{([^{}\r\n]{0,200}) => ([^{}\r\n]{0,200})\}([^\s{}]{0,500})/g)) {
      add(`${match[1]}${match[3]}${match[4]}`.replace(/\/\//g, '/'), match.index, match.index + match[0].length);
    }
  }

  // `docs/My Report.md` without quotes: from a word with a separator on, up to
  // one that ends as a file does. The longest first.
  function spacedNames(text, words, add) {
    for (let i = 0; i < words.length; i++) {
      const [word] = words[i];
      const cut = word.match(/^[A-Za-z][\w-]*\(/)?.[0].length || word.match(EDGE)?.[0].length || 0;
      const first = word.slice(cut);
      if (!/[\\/]/.test(first) || /["`<>|*?]/.test(first) || /^[a-z][a-z\d+.-]+:\/\//i.test(first)) continue;
      const start = words[i].index + cut;
      // In a shell: My\ Report.md
      if (first.endsWith('\\')) {
        const escaped = /^(?:[^\s\\"'`<>|]|\\.)+/.exec(text.slice(start, start + TOO_LONG))?.[0] || ''; // none: the word is only the \ at the end of a command that goes on
        if (escaped.includes('\\ ')) add(escaped.replace(/\\(.)/g, '$1'), start, start + escaped.length);
      }
      if (ENDS_IN_FILE.test(first.replace(TRAIL, ''))) continue;
      const ends = [];
      for (let n = i + 1; n < words.length && n <= i + WORDS_IN_A_NAME; n++) {
        const before = words[n - 1];
        if (words[n].index !== before.index + before[0].length + 1 || /["`<>|*?]/.test(words[n][0])) break;
        const whole = unbalanced(text.slice(start, words[n].index + words[n][0].length).replace(TRAIL, ''));
        if (ENDS_IN_FILE.test(whole.replace(/(?::\d+(?::\d+)?(?:-\d+)?|#L\d+(?:-L?\d+)?)$/i, ''))) ends.unshift(whole);
      }
      for (const whole of ends.slice(-3)) add(whole, start, start + whole.length);
    }
  }

  const LINE_AT_END = /(?::\d+(?::\d+)?(?:-\d+)?|#L\d+(?:-L?\d+)?)$/i;
  // A word after which no name goes on: `REPORT.md and`, `Saved.`, `a|b`
  const ENDS_A_NAME = /["'`<>|*?\\/\u2192\u2014\u2026]|[.,;:!)\]}]$/;

  // `My Report.xlsx` without quotes and without a folder: up to a word that ends as
  // a file does, from as many words before it. The longest first. In a text that
  // names no folder only from a word that begins like a title.
  function looseNames(text, words, add) {
    const isNamed = /[\\/]/.test(text);
    for (let n = 1; n < words.length; n++) {
      const [last] = words[n];
      if (!last.includes('.') || /["`<>|*?\\/]/.test(last)) continue;
      const trimmed = unbalanced(last.replace(TRAIL, ''));
      const file = trimmed.replace(LINE_AT_END, '');
      if (!ENDS_IN_FILE.test(file) || EDGE.test(last)) continue;
      const end = words[n].index + trimmed.length;
      const names = [];
      for (let i = n - 1; i >= 0 && i >= n - WORDS_IN_A_NAME; i--) {
        const [word] = words[i];
        if (words[i + 1].index !== words[i].index + word.length + 1) break;
        const cut = word.match(EDGE)?.[0].length || 0;
        const first = word.slice(cut);
        if (!first || ENDS_A_NAME.test(first) || ENDS_IN_FILE.test(first)) break;
        if (isNamed || /^[\p{Lu}\p{Lo}\d]/u.test(first)) names.unshift(words[i].index + cut);
        if (cut) break;
      }
      for (const start of names) add(text.slice(start, end), start, end);
    }
  }

  /**
   * The folders and the files with a folder that a text names, of its `readings`:
   * what a name without one, beside them, can lie in. Full paths first.
   */
  function placesNamed(list) {
    const isFull = value => /^(?:[a-z]:[\\/]|~[\\/]|\/|file:)/i.test(value);
    const rank = value => (isFull(value) ? 0 : 2) + (/\s/.test(value) ? 1 : 0);
    return [...new Set(list.map(one => one.reference).filter(value => /[\\/]/.test(value) && value.length > 1))]
      .sort((a, b) => rank(a) - rank(b)).slice(0, MOST_PLACES);
  }

  // What one word holds: `a.js,b.js`, `--config=a.json`, `x.Foo.bar(Foo.java:31)`, `b.ts(12,5)`
  function partsOfWord(word, at, add) {
    if (word.length > TOO_LONG || !/[.\\/]/.test(word) || /^[a-z][a-z\d+.-]+:\/\//i.test(word)) return;
    const tight = (value, start) => {
      for (const form of TIGHT) {
        const [whole, name, from, to] = form.exec(value) || [];
        if (whole) add(`${name}:${pair(from, to)}`, start, start + whole.length);
      }
    };
    const edge = word.match(EDGE)?.[0].length || 0;
    // C#: `Printer.cs:line 18`
    if (/:line$/i.test(word)) add(word.slice(edge, -':line'.length), at + edge, at + word.length - ':line'.length);
    tight(word.slice(edge).replace(TRAIL, ''), at + edge);
    const frame = /^([\w$.<>/@-]+)\(([\w$-]+\.[a-z]\w*):(\d+)\)/i.exec(word);
    if (frame) {
      const [, method, name, line] = frame;
      const start = at + method.length + 1;
      const end = start + name.length + 1 + line.length;
      // The package says which of several; and a class of Java itself is not one of the project's.
      const folders = method.split('/').at(-1).split('.').slice(0, -2).filter(part => !/^[A-Z<]/.test(part));
      add([...folders, `${name}:${line}`].join('/'), start, end);
      if (!/\.java$/i.test(name) || !folders.length) add(`${name}:${line}`, start, end);
      return;
    }
    const pieces = [[0, word.length]]; // whole as well: in a quoted command only the quotes were seen
    let from = 0;
    for (const cut of word.matchAll(BETWEEN)) {
      pieces.push([from, cut.index]);
      from = cut.index + cut[0].length;
    }
    if (from) pieces.push([from, word.length]);
    // `main.js/preload.js`: a pair of files, not a folder with a file in it.
    const files = word.replace(TRAIL, '').split('/');
    if (files.length > 1 && files.every(name => ENDS_IN_FILE.test(name.replace(EDGE, '')))) {
      let start = 0;
      for (const name of files) { pieces.push([start, start + name.length]); start += name.length + 1; }
    }
    for (const [begin, end] of pieces) {
      const lead = word.slice(begin, end).match(EDGE)?.[0].length || 0;
      const value = unbalanced(word.slice(begin + lead, end).replace(TRAIL, ''));
      if (!value) continue;
      add(value, at + begin + lead, at + begin + lead + value.length);
      tight(value, at + begin + lead);
    }
  }

  /** Of the readings that `isThere`, the fullest of each place, in the order of the text. */
  function choose(list, isThere) {
    const kept = [];
    for (const one of list) {
      if (isThere(one) && !kept.some(other => one.start < other.end && other.start < one.end)) kept.push(one);
    }
    return kept.sort((a, b) => a.start - b.start);
  }

  const api = { readings, choose, unbalanced, placesNamed };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ReferenceShapes = api;
})(typeof window !== 'undefined' ? window : globalThis);
