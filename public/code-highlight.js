// Colors a code block the way the editor colors a file. An ES module:
// codemirror-setup.js imports it into the bundle.
import { LanguageDescription } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { highlightTree, tagHighlighter, tags } from '@lezer/highlight';

const MAX_CODE = 40 * 1024;

const ALIASES = new Map(Object.entries({
  py: 'python', rs: 'rust', ps1: 'powershell', pwsh: 'powershell',
  console: 'shell', 'shell-session': 'shell', jsonc: 'json', md: 'markdown',
}));

// The tags of the editor's Dracula theme; style.css gives the classes its colors.
const highlighter = tagHighlighter([
  { tag: tags.keyword, class: 'code-keyword' },
  { tag: [tags.name, tags.deleted, tags.character, tags.macroName], class: 'code-name' },
  { tag: [tags.propertyName], class: 'code-function' },
  { tag: [tags.processingInstruction, tags.string, tags.inserted, tags.special(tags.string)], class: 'code-string' },
  { tag: [tags.function(tags.variableName), tags.labelName], class: 'code-function' },
  { tag: [tags.color, tags.constant(tags.name), tags.standard(tags.name)], class: 'code-constant' },
  { tag: [tags.definition(tags.name), tags.separator], class: 'code-name' },
  { tag: [tags.className], class: 'code-type' },
  { tag: [tags.number, tags.changed, tags.annotation, tags.modifier, tags.self, tags.namespace], class: 'code-constant' },
  { tag: [tags.typeName], class: 'code-type' },
  { tag: [tags.operator, tags.operatorKeyword], class: 'code-keyword' },
  { tag: [tags.url, tags.escape, tags.regexp, tags.link], class: 'code-string' },
  { tag: [tags.meta, tags.comment], class: 'code-comment' },
  { tag: tags.strong, class: 'code-strong' },
  { tag: tags.emphasis, class: 'code-emphasis' },
  { tag: tags.heading, class: 'code-heading' },
  { tag: [tags.atom, tags.bool, tags.special(tags.variableName)], class: 'code-name' },
  { tag: tags.invalid, class: 'code-invalid' },
]);

/** The language a fence's info string names, by its exact name or a known alias. */
function languageFor(info) {
  const name = String(info || '').trim().split(/\s+/)[0].toLowerCase();
  if (!name) return null;
  // Not fuzzy: that reads `text` as LaTeX.
  return LanguageDescription.matchLanguageName(languages, ALIASES.get(name) || name, false);
}

/**
 * `code` as `[[text, className], ...]`, the texts joined being `code`; null for
 * a language that is not known and for a block over 40 KB.
 */
export async function highlightCode(code, info) {
  if (typeof code !== 'string' || code.length > MAX_CODE) return null;
  const description = languageFor(info);
  if (!description) return null;
  let support;
  try { support = await description.load(); } catch { return null; }
  const pieces = [];
  let at = 0;
  highlightTree(support.language.parser.parse(code), highlighter, (from, to, classes) => {
    if (from > at) pieces.push([code.slice(at, from), '']);
    pieces.push([code.slice(from, to), classes]);
    at = to;
  });
  if (at < code.length) pieces.push([code.slice(at), '']);
  return pieces;
}
