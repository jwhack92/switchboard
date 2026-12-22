// diff-colors-setup.js: the languages and word changes for the diffs of the Git
// tab. Part of the CodeMirror bundle (codemirror-setup.js), as window.DiffColors.
// It hands out positions and class names, never HTML.

import { EditorState } from '@codemirror/state';
import { ensureSyntaxTree, LanguageDescription } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { presentableDiff } from '@codemirror/merge';
import { classHighlighter, highlightTree } from '@lezer/highlight';

const LONGEST_COMPARED = 2000;

/** The language of a file by its name, or null. */
export async function languageFor(name) {
  const known = LanguageDescription.matchFilename(languages, name.split('/').pop());
  return known ? (await known.load()).language : null;
}

/** A text to ask colors() about. It is parsed as far as it is asked for. */
export const colorText = (text, language) => EditorState.create({ doc: text, extensions: [language] });

/** [[from, to, classes]] in order, or null when `ms` was not enough: ask again. */
export function colors(state, from, to, ms) {
  const tree = ensureSyntaxTree(state, to, ms);
  if (!tree) return null;
  const found = [];
  highlightTree(tree, classHighlighter, (a, b, classes) => found.push([a, b, classes]), from, to);
  return found;
}

/**
 * What changed between two lines: { old: [[from, to]], new: [[from, to]] }.
 * null when that would say nothing: they are the same, or have little in common.
 */
export function wordChanges(before, after) {
  if (before === after || before.length > LONGEST_COMPARED || after.length > LONGEST_COMPARED) return null;
  const changes = presentableDiff(before, after, { scanLimit: 200 });
  const changed = changes.reduce((sum, c) => sum + (c.toA - c.fromA) + (c.toB - c.fromB), 0);
  if (changed > 0.7 * (before.trim().length + after.trim().length)) return null;
  return {
    old: changes.filter((c) => c.toA > c.fromA).map((c) => [c.fromA, c.toA]),
    new: changes.filter((c) => c.toB > c.fromB).map((c) => [c.fromB, c.toB]),
  };
}
