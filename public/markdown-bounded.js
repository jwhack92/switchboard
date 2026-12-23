// markdown-bounded.js: Markdown to HTML in a time that has an end.
//
// marked looks for the end of each "*", "~" and "[" through the rest of its paragraph. 16 KB of
// "*a **a " take it three seconds, 64 KB take minutes, and the window answers to nothing until then.
// A file can come from anywhere, so after LIMIT_MS what is left is shown as it is written, and
// the page says so. 2 MB of prose take a tenth of the limit; in a table of 2 MB the last cells reach it.
//
// Not a sanitizer: its HTML goes through markdown-sanitize.js as that of marked does.
// Depends on: marked (the editor bundle), handed in.

(function (root) {
  const LIMIT_MS = 1000;
  const DEEPEST = 50;       // quotes and lists in each other; marked calls itself for each
  // Before it reads a paragraph, marked copies all of it once for each link and code span in it.
  const MOST_COPIED = 1e9;  // letters: about half a second

  const copied = (text) => {
    let count = 0;
    for (const mark of ['](', '`']) for (let at = text.indexOf(mark); at >= 0; at = text.indexOf(mark, at + mark.length)) count++;
    return count * text.length;
  };

  /** { html, isCut }: isCut when some of it is only text. */
  function parseBounded(marked, source, options = {}, { limitMs = LIMIT_MS, now = () => performance.now() } = {}) {
    const until = now() + limitMs;
    let isCut = false;
    let depth = 0;
    const isOver = () => now() > until && (isCut = true);

    class Tokenizer extends marked.Tokenizer {
      // The first thing marked asks at each place in a paragraph: all of the rest as one piece ends it.
      escape(src) { return isOver() ? { type: 'text', raw: src, text: src } : super.escape(src); }
      blockquote(src) { return this.within(() => super.blockquote(src)); }
      list(src) { return this.within(() => super.list(src)); }
      within(read) {
        if (isOver()) return undefined;
        if (depth >= DEEPEST) { isCut = true; return undefined; }
        depth++;
        try { return read(); } finally { depth--; }
      }
    }
    class Lexer extends marked.Lexer {
      inlineTokens(src, tokens = []) {
        if (!isOver() && copied(src) <= MOST_COPIED) return super.inlineTokens(src, tokens);
        isCut = true;
        if (src) tokens.push({ type: 'text', raw: src, text: src });
        return tokens;
      }
    }

    const all = { ...marked.defaults, ...options };
    all.tokenizer = new Tokenizer(all);
    const tokens = new Lexer(all).lex(source);
    return { html: marked.parser(tokens, all), isCut };
  }

  const api = { parseBounded };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MarkdownBounded = api;
})(typeof window !== 'undefined' ? window : globalThis);
