// front-matter.js: the block between two lines of --- that a memory, a skill or
// an agent starts with. A Markdown parser makes a rule and one run of words of
// it; here it becomes a small table above the text.
//
// Not a YAML parser. Each name at the start of a line is a row, and what
// belongs to it is shown as it is written: nothing is left out, and nothing is
// guessed. A block that is not made of names is left to the Markdown parser.
//
// Depends on: renderMarkdownSafe (markdown-sanitize.js), escapeHtml (utils.js),
// both when a preview is drawn.

const FRONT_MATTER_KEY = /^([A-Za-z_][\w.-]{0,99}|"[^"\n]{1,100}"|'[^'\n]{1,100}')[ \t]*:(?:[ \t]+(.*)|)$/;

/** { rows: [[name, value]], body }, or null when the text has no such block. */
function splitFrontMatter(source) {
  const text = String(source ?? '').replace(/^\uFEFF/, '');
  if (!/^---[ \t]*\r?\n/.test(text)) return null;
  const lines = text.split('\n');
  const bare = (line) => line.replace(/\r$/, '');
  let end = 1;
  while (end < lines.length && !/^(?:---|\.\.\.)[ \t]*$/.test(bare(lines[end]))) end++;
  if (end === lines.length) return null;

  const rows = [];
  for (const line of lines.slice(1, end).map(bare)) {
    const key = FRONT_MATTER_KEY.exec(line);
    if (key) rows.push({ name: unquoteFrontMatter(key[1]), first: (key[2] || '').trim(), more: [] });
    else if (!line.trim() || (line[0] === '#')) { if (rows.length && !line.trim()) rows.at(-1).more.push(''); }
    else if (rows.length && /^(?:[ \t]|- |-$)/.test(line)) rows.at(-1).more.push(line);
    else return null;
  }
  if (!rows.length) return null;
  return { rows: rows.map((row) => [row.name, frontMatterValue(row)]), body: lines.slice(end + 1).join('\n') };
}

function unquoteFrontMatter(value) {
  if (/^"(?:[^"\\]|\\["\\])*"$/.test(value)) return value.slice(1, -1).replace(/\\(["\\])/g, '$1');
  if (/^'(?:[^']|'')*'$/.test(value)) return value.slice(1, -1).replace(/''/g, "'");
  return value;
}

function frontMatterValue({ first, more }) {
  while (more.length && !more.at(-1)) more.pop();
  if (!more.length) return unquoteFrontMatter(first);
  const indent = more.filter(Boolean).reduce((least, line) => Math.min(least, /^[ \t]*/.exec(line)[0].length), Infinity);
  const lines = more.map((line) => line.slice(indent));
  const block = /^([|>])[-+\d]*$/.exec(first);
  if (block && block[1] === '|') return lines.join('\n');
  // The lines of one long text; an empty line stays a break.
  const isText = block || (first && !/^[[{&*!]/.test(first));
  if (isText) return unquoteFrontMatter([block ? '' : first, ...lines].filter((l, i) => i || l).map((l) => l.trim() || '\n').join(' ').replace(/ ?\n ?/g, '\n'));
  return [first, ...lines].filter((l, i) => i || l).join('\n');
}

/**
 * A Markdown file -> HTML that is safe for innerHTML, its front matter as a table.
 * parse: as of renderMarkdownSafe. prepare: changes the Markdown below the front matter first (note-view.js).
 */
function renderMarkdownDocument(source, { parse, prepare = (text) => text } = {}) {
  const found = splitFrontMatter(source);
  if (!found) return renderMarkdownSafe(prepare(source), parse);
  const rows = found.rows.map(([name, value]) => `<tr><th scope="row">${escapeHtml(name)}</th><td>${escapeHtml(value)}</td></tr>`);
  return `<table class="front-matter" aria-label="Properties of this file"><tbody>${rows.join('')}</tbody></table>${renderMarkdownSafe(prepare(found.body), parse)}`;
}

if (typeof module !== 'undefined' && module.exports) module.exports = { splitFrontMatter };
