// The lines a file got from the disk, marked in the editor until the mark is
// taken away again (viewer-follow.js). An ES module: codemirror-setup.js
// imports it into the bundle.
import { StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView } from '@codemirror/view';

/** [{ from, to }] in the text as it is now; from === to where lines went away. [] takes the marks off. */
export const setDiskMarks = StateEffect.define();

// A file that is new from top to bottom has nothing to point at.
const MAX_LINES = 2000;

const changed = Decoration.line({ class: 'cm-from-disk' });
const removed = Decoration.line({ class: 'cm-gone-from-disk' });

export function diskMarks(doc, places) {
  const lines = new Map();
  for (const { from, to } of places) {
    const first = doc.lineAt(Math.min(from, doc.length));
    if (from === to) {
      if (!lines.has(first.from)) lines.set(first.from, removed);
      continue;
    }
    // Up to the last character: the line after a line end is not part of it.
    const last = doc.lineAt(Math.min(to, doc.length) - 1).number;
    if (lines.size + last - first.number >= MAX_LINES) return Decoration.none;
    for (let n = first.number; n <= last; n++) lines.set(doc.line(n).from, changed);
  }
  return Decoration.set([...lines].sort((a, b) => a[0] - b[0]).map(([from, mark]) => mark.range(from)));
}

export const diskMarksField = StateField.define({
  create: () => Decoration.none,
  update(marks, tr) {
    let next = tr.docChanged ? marks.map(tr.changes) : marks;
    for (const effect of tr.effects) if (effect.is(setDiskMarks)) next = diskMarks(tr.state.doc, effect.value);
    return next;
  },
  provide: field => EditorView.decorations.from(field),
});
