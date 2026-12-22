// editor-keys-setup.js: what the editors take from the hand. Several cursors,
// a column of text, Tab, and the keys for them. An ES module: codemirror-setup.js
// imports it into the bundle. Undo, moving about and the keys of lines are
// CodeMirror's own default keymap.
//
//   Alt+click          one more cursor, or takes the one there away
//   Alt+drag           a column; the cursors from before go
//   Ctrl+D             the word at the cursor, then the next same one too
//   Tab, Shift+Tab     more, less indent
//
// Tab indents only for somebody who works in the text. Whoever came to the
// editor with Tab goes on with Tab, until a key or a click does something in it.
// Escape and then Tab leaves always, and Ctrl+M makes Tab leave until it is
// pressed again (both are CodeMirror's).

import { EditorView, ViewPlugin, crosshairCursor, keymap } from '@codemirror/view';
import { EditorSelection, EditorState, countColumn, findColumn } from '@codemirror/state';
import { defaultKeymap, historyKeymap, indentLess, indentMore } from '@codemirror/commands';
import { foldKeymap, indentUnit } from '@codemirror/language';
import { selectNextOccurrence } from '@codemirror/search';

// --- Alt and the mouse ---

const LONG_LINE = 2000; // further right a column is counted in letters, as CodeMirror does

/** Where a mouse event is: { pos, line, col }. Right of the end of a line the column goes on. */
function pointOf(view, event) {
  const pos = view.posAtCoords({ x: event.clientX, y: event.clientY }, false);
  const line = view.state.doc.lineAt(pos);
  const letters = pos - line.from;
  let col = letters > LONG_LINE ? letters : countColumn(line.text, view.state.tabSize, letters);
  if (pos === line.to) {
    const end = view.coordsAtPos(pos);
    if (end && event.clientX > end.left) col += Math.round((event.clientX - end.left) / view.defaultCharacterWidth);
  }
  return { pos, line: line.number, col };
}

/** One selection for each line between the two points. A line that ends before the column is left out, unless all do. */
export function columnRanges(state, from, to) {
  const [top, bottom] = [Math.min(from.line, to.line), Math.max(from.line, to.line)];
  const at = (text, col) => {
    const found = findColumn(text, col, state.tabSize, true);
    return found < 0 ? text.length : found;
  };
  const left = Math.min(from.col, to.col);
  const reaches = [];
  const ends = [];
  for (let number = top; number <= bottom; number += 1) {
    const { from: start, text } = state.doc.line(number);
    const range = EditorSelection.range(start + at(text, from.col), start + at(text, to.col));
    (countColumn(text, state.tabSize) >= left ? reaches : ends).push(range);
  }
  return reaches.length ? reaches : ends;
}

/** The selection with one more cursor, or without the one that is there. */
export function toggleCursor(selection, pos) {
  const rest = selection.ranges.filter((range) => pos < range.from || pos > range.to);
  if (rest.length < selection.ranges.length) return rest.length ? EditorSelection.create(rest, rest.length - 1) : EditorSelection.single(pos);
  return selection.addRange(EditorSelection.cursor(pos));
}

const altMouse = EditorView.mouseSelectionStyle.of((view, event) => {
  if (!event.altKey || event.button !== 0 || event.ctrlKey || event.metaKey) return null;
  event.preventDefault(); // begun in a selection, the browser would drag its text away
  let before = view.state.selection;
  let start = pointOf(view, event);
  let moved = false;
  return {
    get(now) {
      const point = pointOf(view, now);
      moved ||= point.line !== start.line || point.col !== start.col;
      if (!moved) return toggleCursor(before, start.pos);
      return EditorSelection.create(columnRanges(view.state, start, point));
    },
    // A program can write the file while the button is down.
    update(update) {
      if (!update.docChanged) return;
      before = before.map(update.changes);
      const pos = update.changes.mapPos(start.pos);
      start = { ...start, pos, line: update.state.doc.lineAt(pos).number };
    },
  };
});

// --- Tab ---

/** What one step of indent is in this text: a tab, or two or four blanks. */
export function indentOf(doc) {
  const SAMPLE = 300;
  let least = 0;
  for (let number = 1; number <= Math.min(doc.lines, SAMPLE); number += 1) {
    const [blank] = /^[ \t]*/.exec(doc.line(number).text);
    if (blank[0] === '\t') return '\t';
    // One blank is the "*" of a comment, and no step.
    if (blank.length > 1 && (!least || blank.length < least)) least = blank.length;
  }
  return least === 4 || least === 8 ? '    ' : '  ';
}

/** In the text of a line: blanks up to the next step. At its start, and with a selection: the whole line. */
export function indentHere({ state, dispatch }) {
  if (state.readOnly) return false;
  const inText = ({ head }) => {
    const line = state.doc.lineAt(head);
    return /\S/.test(line.text.slice(0, head - line.from));
  };
  if (!state.selection.ranges.every((range) => range.empty && inText(range))) return indentMore({ state, dispatch });
  const unit = state.facet(indentUnit);
  const changes = state.changeByRange((range) => {
    const line = state.doc.lineAt(range.head);
    const col = countColumn(line.text, state.tabSize, range.head - line.from);
    const insert = unit === '\t' ? unit : ' '.repeat(unit.length - (col % unit.length));
    return { changes: { from: range.head, insert }, range: EditorSelection.cursor(range.head + insert.length) };
  });
  dispatch(state.update(changes, { userEvent: 'input.indent', scrollIntoView: true }));
  return true;
}

const PASSES = new Set(['Tab', 'Shift', 'Control', 'Alt', 'Meta', 'Escape']);
let tabbed = false; // the last thing done in this window was a Tab
if (typeof document !== 'undefined') {
  document.addEventListener('keydown', (event) => { tabbed = event.key === 'Tab'; }, true);
  document.addEventListener('mousedown', () => { tabbed = false; }, true);
  window.addEventListener('blur', () => { tabbed = false; }); // the editor has it again when the window comes back
}

const tabGoesOn = ViewPlugin.fromClass(class {
  constructor() {
    this.passing = false;
    this.leaves = false; // chosen with Ctrl+M
  }

  /** Ctrl+M: Tab leaves until it is pressed again, also after the keyboard was elsewhere. */
  toggle(view) {
    this.leaves = !this.leaves;
    this.passing = false;
    view.setTabFocusMode(this.leaves);
  }

  stop(view) {
    if (!this.passing) return;
    this.passing = false;
    view.setTabFocusMode(false);
  }
}, {
  eventObservers: {
    focus(event, view) {
      if (!tabbed || this.leaves) return;
      this.passing = true;
      view.setTabFocusMode(true);
    },
    blur(event, view) { this.stop(view); },
    mousedown(event, view) { this.stop(view); },
    keydown(event, view) { if (!PASSES.has(event.key)) this.stop(view); },
  },
});

// --- All of it ---

/** For an editor. doc: its text, for the indent. */
export const editorKeys = (doc) => [
  EditorState.allowMultipleSelections.of(true),
  altMouse,
  crosshairCursor(),
  tabGoesOn,
  indentUnit.of(indentOf(EditorState.create({ doc }).doc)),
  EditorView.contentAttributes.compute([EditorState.readOnly], (state) => (state.readOnly ? {}
    : { 'aria-description': 'Tab indents. Escape and then Tab goes on to the next button.' })),
  keymap.of([
    // Also when there is no other one: Chromium has a use of its own for it.
    { key: 'Mod-d', run: (view) => selectNextOccurrence(view) || true },
    { key: 'Tab', run: indentHere, shift: indentLess },
    // CodeMirror's own keys for it, but it cannot say whether it is on.
    { key: 'Ctrl-m', mac: 'Shift-Alt-m', run: (view) => { view.plugin(tabGoesOn)?.toggle(view); return true; } },
    ...defaultKeymap,
    ...historyKeymap,
    ...foldKeymap,
  ]),
];
