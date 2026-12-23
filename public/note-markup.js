// note-markup.js: the links in a note, and what the page makes of them.
//
// One file for both sides, like text-base.js: the page loads it as a classic
// script (window.NoteMarkup) and shows the links, main requires it and knows
// from it what links to what. One reader, so that the two never disagree.
//
// Three kinds of link. A key is how both sides name one:
//   n:<name>             [[name]] or [[name|text]]
//   f:<path>             [text](path.md), relative to the note's own folder
//   m:<project>/<file>   memory:project/file.md, bare or as the target of a link
// `#heading` at the end of any of them is not part of the key.
//
// Code is left out by the main rules of Markdown (fences, indented blocks,
// spans), not by a full parser: main reads hundreds of files with this. Notes
// come from anywhere, so the time must grow with the length of the text only:
// no pattern below may look back or ahead without a bound.
// Pure: no DOM, no fs.

(function (root) {
  const FENCE = /^((?:[ \t>]|[-*+] |\d{1,9}[.)] )*)(`{3,}|~{3,})(.*)$/;
  const LIST_ITEM = /^ {0,3}(?:[-*+]|\d{1,9}[.)])[ \t]/;
  const INDENTED = /^(?: {4}| {0,3}\t)/;
  const REFERENCE = /^( {0,3}\[[^\]\n]{1,200}\]:[ \t]*)(<[^<>\n]{1,1000}>|[^\s<]\S{0,1000})/;
  const WIKI = /\[\[([^[\]\n]{1,300})\]\]/y;
  const MEMORY = /memory:([^\s/<>()[\]`|"']{1,200}\/[^\s/<>()[\]`|"']{1,300}?\.md)(?:#([\w%-]{1,200}))?(?![\w/])/iy;
  const TOKEN = /\\[^\n]|`+|\[|\]|memory:/gi;
  const LONGEST_TARGET = 1000;
  const PIECE = 64 * 1024;    // what is read in one go
  const DEEPEST = 200;        // "[" that are open at once

  function decode(text) {
    try { return decodeURIComponent(text); } catch { return text; }
  }

  /** `text` before and after its first "#". The target of a [text](target) is still encoded there. */
  function splitHeading(text, read = (t) => t) {
    const at = text.indexOf('#');
    return at < 0 ? { target: read(text).trim(), heading: '' }
      : { target: read(text.slice(0, at)).trim(), heading: read(text.slice(at + 1)).trim() };
  }

  /** The { key, heading } of what stands in [text](here), or null for a link that is not one between notes. */
  function readTarget(raw) {
    const text = raw.replace(/\\([!-/:-@[-`{-~])/g, '$1');
    const memory = /^memory:/i.test(text);
    if (!memory && /^(?:[a-z][a-z0-9+.-]*:|[\\/#])/i.test(text)) return null;
    const { target, heading } = splitHeading(memory ? text.slice('memory:'.length) : text, decode);
    if (!/[^/\\]\.md$/i.test(target)) return null;
    if (memory) return /^[^/]+\/./.test(target) ? { key: 'm:' + target, heading } : null;
    return { key: 'f:' + target.replace(/\\/g, '/'), heading };
  }

  /** The target of a link whose "(" is at `at` - 1: { from, to, raw, end } without its title, or null. */
  function destination(s, at) {
    let from = at;
    while (s[from] === ' ') from++;
    if (s[from] === '<') {
      const close = /<([^<>\n]{1,1000})>[^()\n]{0,300}\)/y;
      close.lastIndex = from;
      const found = close.exec(s);
      return found && { from, to: from + found[1].length + 2, raw: found[1], end: close.lastIndex };
    }
    let depth = 0;
    let end = from;
    for (; ; end++) {
      const ch = s[end];
      if (ch === undefined || ch === '\n' || end - from > LONGEST_TARGET) return null;
      if (ch === '\\') end++;
      else if (ch === '(') depth++;
      else if (ch === ')' && depth-- === 0) break;
      // Another link starts: this one was never closed.
      else if (ch === ']' && s[end + 1] === '(') return null;
    }
    let raw = s.slice(from, end).trimEnd();
    const quote = raw[raw.length - 1];
    if (quote === '"' || quote === "'") {
      const open = raw.lastIndexOf(quote, raw.length - 2);
      if (open > 0 && /[ \t]/.test(raw[open - 1])) raw = raw.slice(0, open).trimEnd();
    }
    return raw ? { from, to: from + raw.length, raw, end: end + 1 } : null;
  }

  /** The links in lines that belong together: no blank line and no code block between them. */
  function scanBlock(s, base, links) {
    const runs = new Map(); // length → where the backtick runs of that length start, for the end of a code span
    if (s.includes('`')) {
      for (const { 0: run, index } of s.matchAll(/`+/g)) {
        if (!runs.has(run.length)) runs.set(run.length, { at: [], next: 0 });
        runs.get(run.length).at.push(index);
      }
    }
    const open = []; // each "[" that was not closed yet: { at, count: links before it }
    const add = (from, to, link, label) => links.push({ ...link, from: base + from, to: base + to, label });
    TOKEN.lastIndex = 0;
    for (let found; (found = TOKEN.exec(s));) {
      const at = found.index;
      const token = found[0];
      let next = TOKEN.lastIndex;
      if (token[0] === '`') {
        const same = runs.get(token.length);
        while (same && same.at[same.next] <= at) same.next++;
        if (same && same.next < same.at.length) next = same.at[same.next] + token.length;
      } else if (token === '[') {
        WIKI.lastIndex = at;
        const wiki = s[at + 1] === '[' ? WIKI.exec(s) : null;
        const link = wiki && s[WIKI.lastIndex] !== '(' ? readWiki(wiki[1]) : null;
        if (link) {
          next = WIKI.lastIndex;
          add(s[at - 1] === '!' ? at - 1 : at, next, link, link.label);
        } else if (open.length < DEEPEST) open.push({ at, count: links.length });
      } else if (token === ']') {
        const start = open.pop();
        const to = start && s[next] === '(' ? destination(s, next + 1) : null;
        if (to) {
          next = to.end;
          links.length = start.count; // what looks like a link in the text of one is only text
          const link = s[start.at - 1] === '!' ? null : readTarget(to.raw);
          if (link) add(to.from, to.to, link, null);
        }
      } else if (token[0] !== '\\' && !/[\w/]/.test(s[at - 1] || '')) {
        MEMORY.lastIndex = at;
        const memory = MEMORY.exec(s);
        if (memory) {
          next = MEMORY.lastIndex;
          add(at, next, { key: 'm:' + decode(memory[1]), heading: decode(memory[2] || '') }, memory[0]);
        }
      }
      TOKEN.lastIndex = next;
    }
  }

  function readWiki(inner) {
    const bar = inner.indexOf('|');
    // In a table the bar is written "\|".
    const name = (bar < 0 ? inner : inner.slice(0, inner[bar - 1] === '\\' ? bar - 1 : bar)).trim();
    const label = (bar < 0 ? '' : inner.slice(bar + 1).trim()) || name;
    if (!name) return null;
    if (/^memory:/i.test(name)) {
      const memory = readTarget(name);
      if (memory) return { ...memory, label };
    }
    const { target, heading } = splitHeading(name);
    return target || heading ? { key: target && 'n:' + target, heading, label } : null;
  }

  /**
   * The links of a note, in order: { key, heading, from, to, label }. `from` and `to` are the text the
   * page replaces: all of it when there is a `label`, else only the target of a [text](target).
   * A key of '' is a heading of the note itself.
   */
  function findLinks(source) {
    const reader = readLinks(source);
    let step = reader.next();
    while (!step.done) step = reader.next();
    return step.value;
  }

  /** findLinks in steps, for main, which has other things to do in between: it yields after each piece. */
  function* readLinks(source) {
    const text = String(source ?? '');
    const links = [];
    let block = -1;        // where the lines that are not read yet start
    let fence = null;      // { mark, quoted } inside a fenced block
    let afterBlank = true;
    let inList = false;
    let indentedCode = false;
    let rested = 0;
    const begin = text[0] === '\uFEFF' ? 1 : 0; // the byte order mark is no part of the first line
    const flush = (to) => {
      if (block >= 0) scanBlock(text.slice(block, to), block, links);
      block = -1;
    };
    for (let from = begin; from < text.length;) {
      const lf = text.indexOf('\n', from);
      const next = lf < 0 ? text.length : lf + 1;
      const line = text.slice(from, next).trimEnd();
      const start = from;
      from = next;
      if (start - rested > PIECE) {
        flush(start);
        rested = start;
        yield;
      }
      if (fence) {
        if (fence.quoted && !/^\s*>/.test(line)) fence = null; // the quote has ended, and the block with it
        else {
          const rest = line.replace(/^[ \t>]+/, '');
          if (rest.length >= fence.mark.length && rest === fence.mark[0].repeat(rest.length)) fence = null;
          continue;
        }
      }
      if (!line) {
        flush(start);
        afterBlank = true;
        continue;
      }
      const opened = FENCE.exec(line);
      if (opened && !(opened[2][0] === '`' && opened[3].includes('`'))) {
        flush(start);
        fence = { mark: opened[2], quoted: opened[1].includes('>') };
        afterBlank = false;
        indentedCode = false;
        continue;
      }
      const indented = INDENTED.test(line);
      if (LIST_ITEM.test(line)) inList = true;
      else if (afterBlank && !/^[ \t]/.test(line)) inList = false;
      indentedCode = indented && !inList && (afterBlank || indentedCode);
      afterBlank = false;
      if (indentedCode) { flush(start); continue; }
      const reference = REFERENCE.exec(line);
      const target = reference && readTarget(reference[2].replace(/^<(.*)>$/, '$1'));
      if (target) {
        flush(start);
        const at = start + reference[1].length;
        links.push({ ...target, from: at, to: at + reference[2].length, label: null });
        continue;
      }
      if (block < 0) block = start;
    }
    flush(text.length);
    return links;
  }

  // Also the letters encodeURIComponent leaves alone and Markdown does not.
  const encode = (text) => encodeURIComponent(text.toWellFormed()).replace(/[!'()*_~]/g, (ch) => '%' + ch.charCodeAt(0).toString(16));

  const linkHref = (key, heading) => '#note:' + encode(key) + (heading ? '#' + encode(heading) : '');

  /** { key, heading } of an address made by linkHref, or null for any other. */
  function parseHref(href) {
    const found = /^#note:([^#]*)(?:#(.*))?$/.exec(href || '');
    if (!found) return null;
    try { return { key: decodeURIComponent(found[1]), heading: decodeURIComponent(found[2] || '') }; } catch { return null; }
  }

  // "<" is not in it: markdown-sanitize.js puts a mark in its place before the text is parsed.
  const escapeLabel = (text) => text.replace(/[!-/:;=>?@[-`{-~]/g, '\\$&');

  /** The Markdown of a note with every link between notes turned into a #note: link, and without its byte order mark. */
  function rewriteLinks(source) {
    const text = String(source ?? '');
    let out = '';
    let at = text[0] === '\uFEFF' ? 1 : 0; // with it, a heading in the first line would not be one
    for (const { key, heading, from, to, label } of findLinks(text)) {
      const href = linkHref(key, heading);
      out += text.slice(at, from) + (label === null ? href : `[${escapeLabel(label)}](${href})`);
      at = to;
    }
    return out + text.slice(at);
  }

  /** A heading as links name it: "Big part!", "big-part" and "Big  Part" are the same. */
  const headingSlug = (text) => String(text ?? '').normalize('NFC').toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().replace(/[\s-]+/g, '-');

  /** [the lines between the "---" at the start of a note, where the text after them starts]. */
  function frontmatter(text) {
    const head = /^\uFEFF?---[ \t]*\r?\n/.exec(text);
    if (!head) return ['', 0];
    const end = /^---[ \t]*$/m;
    const rest = text.slice(head[0].length, head[0].length + 20000);
    const found = end.exec(rest);
    return found ? [rest.slice(0, found.index), head[0].length + found.index + found[0].length] : ['', 0];
  }

  /** The `name:` in the frontmatter of a note, or ''. */
  function noteName(text) {
    const found = /^name:[ \t]*(.*)$/m.exec(frontmatter(text)[0]);
    const name = found ? found[1].trim() : '';
    return (/^(["']).*\1$/.test(name) && name.length > 1 ? name.slice(1, -1) : name).slice(0, 200);
  }

  /** "Title ##" is "Title". Not a pattern: one that ends in "$" is tried again at each blank of a long line. */
  function withoutClosing(text) {
    let end = text.length;
    while (text[end - 1] === '#') end--;
    return end < text.length && /[ \t]/.test(text[end - 1] || '') ? text.slice(0, end).trim() : text;
  }

  /** The first heading of a note, or ''. Only its beginning is looked at. */
  function noteTitle(text) {
    const at = frontmatter(text)[1];
    let fence = '';
    for (const line of text.slice(at, at + 20000).replace(/^\uFEFF/, '').split(/\r?\n/)) {
      const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line);
      if (mark && (!fence || mark[1].startsWith(fence))) fence = fence ? '' : mark[1];
      const found = fence ? null : /^#{1,6}[ \t]+(.*)$/.exec(line);
      const title = found && withoutClosing(found[1].trim());
      if (title) return title.slice(0, 200);
    }
    return '';
  }

  /** The name of the skill a file is, by its folder, or ''. Every skill is a SKILL.md. */
  const skillOf = (file) => /[\\/]skills[\\/]([^\\/]+)[\\/]SKILL\.md$/.exec(file)?.[1] || '';

  const api = { skillOf, findLinks, readLinks, rewriteLinks, linkHref, parseHref, headingSlug, noteName, noteTitle };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.NoteMarkup = api;
})(typeof window !== 'undefined' ? window : globalThis);
