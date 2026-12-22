// The colors of the editor: the Dracula theme of @ddietr/codemirror-themes with
// the variables of colors.css for its values, so that an open file follows a
// change of the look by itself. An ES module: codemirror-setup.js imports it
// into the bundle.
import { EditorView } from '@codemirror/view';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { Prec } from '@codemirror/state';
import { tags } from '@lezer/highlight';

const color = (name) => `var(--c-code-${name})`;

// dark: it chooses the package's own rules for what is not named here, in both
// looks. Those that a light ground cannot take are in the list too.
const theme = EditorView.theme({
  '&': { color: color('text'), backgroundColor: color('ground') },
  '.cm-content': { caretColor: color('text') },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: color('text') },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': { backgroundColor: color('selection') },
  '.cm-panels': { backgroundColor: color('ground'), color: color('text') },
  '.cm-panels.cm-panels-top': { borderBottom: `2px solid ${color('bar')}` },
  '.cm-panels.cm-panels-bottom': { borderTop: `2px solid ${color('bar')}` },
  '.cm-activeLine': { backgroundColor: color('active') },
  '.cm-selectionMatch': { backgroundColor: color('selection') },
  '&.cm-focused .cm-matchingBracket, &.cm-focused .cm-nonmatchingBracket': { backgroundColor: color('selection'), outline: 'none' },
  '.cm-gutters': { backgroundColor: color('ground'), color: color('text'), border: 'none' },
  '.cm-activeLineGutter': { backgroundColor: color('ground') },
  '.cm-lineNumbers .cm-gutterElement': { color: color('mark') },
  '.cm-lineNumbers .cm-activeLineGutter': { color: color('text') },
  '.cm-foldPlaceholder': { backgroundColor: 'transparent', border: 'none', color: color('text') },
  // Those of @codemirror/merge.
  '& .cm-collapsedLines': {
    color: color('fold-text'),
    background: `linear-gradient(to bottom, transparent 0, ${color('fold')} 30%, ${color('fold')} 70%, transparent 100%)`,
  },
  '&.cm-merge-a .cm-changedLineGutter, & .cm-deletedLineGutter': { background: color('removed') },
  '&.cm-merge-b .cm-changedLineGutter': { background: color('added') },
  '.cm-tooltip': { border: `1px solid ${color('edge')}`, backgroundColor: color('ground'), color: color('text') },
}, { dark: true });

const highlight = HighlightStyle.define([
  { tag: tags.keyword, color: color('keyword') },
  { tag: [tags.name, tags.character, tags.macroName], color: color('text') },
  { tag: [tags.propertyName], color: color('function') },
  { tag: [tags.processingInstruction, tags.string, tags.special(tags.string)], color: color('string') },
  { tag: [tags.function(tags.variableName), tags.labelName], color: color('function') },
  { tag: [tags.color, tags.constant(tags.name), tags.standard(tags.name)], color: color('constant') },
  { tag: [tags.definition(tags.name), tags.separator], color: color('text') },
  { tag: [tags.className], color: color('type') },
  { tag: [tags.number, tags.changed, tags.annotation, tags.modifier, tags.self, tags.namespace], color: color('constant') },
  { tag: [tags.typeName], color: color('type') },
  { tag: [tags.operator, tags.operatorKeyword], color: color('keyword') },
  { tag: [tags.url, tags.escape, tags.regexp, tags.link], color: color('string') },
  { tag: [tags.meta, tags.comment], color: color('mark') },
  // A .diff or .patch file, as its lines are colored everywhere else.
  { tag: tags.inserted, color: 'var(--c-running-84)' },
  { tag: tags.deleted, color: 'var(--c-failed-82)' },
  { tag: tags.strong, fontWeight: 'bold' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.link, textDecoration: 'underline' },
  { tag: tags.heading, fontWeight: 'bold', color: color('constant') },
  { tag: [tags.atom, tags.bool, tags.special(tags.variableName)], color: color('text') },
  { tag: tags.invalid, color: color('invalid') },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
]);
const markdownExtras = HighlightStyle.define([{ tag: tags.monospace, color: color('type') }]);

// Dracula's comments and line numbers are 3:1 on its background; this is the
// same hue at 6:1. style.css has it as .code-comment.
const quietCode = Prec.high([
  syntaxHighlighting(HighlightStyle.define([{ tag: [tags.comment, tags.meta], color: color('comment') }])),
  EditorView.theme({
    '.cm-lineNumbers .cm-gutterElement:not(.cm-activeLineGutter)': { color: color('comment') },
  }, { dark: true }),
]);

export const editorColors = [theme, syntaxHighlighting(highlight), syntaxHighlighting(markdownExtras), quietCode];
