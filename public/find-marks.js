// The matches of the editor's find bar and their marks. An ES module:
// codemirror-setup.js imports it into the bundle.
import { StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView } from '@codemirror/view';
import { findMatches } from './find-matches.js';

export const setSearchQuery = StateEffect.define();
/** The place in `matches` of the one the bar is at. */
export const setActiveMatch = StateEffect.define();

const NO_SEARCH = { query: null, matches: [], limited: false, active: -1 };
const searchIn = (doc, query) => (query ? { query, active: -1, ...findMatches(doc.toString(), query) } : NO_SEARCH);

const match = Decoration.mark({ class: 'cm-find-match' });
const activeMatch = Decoration.mark({ class: 'cm-find-match cm-find-match-active' });

// One search per query and text; the marks and the count both read it.
export const searchField = StateField.define({
  create() { return NO_SEARCH; },
  update(value, tr) {
    let next = value;
    let stale = tr.docChanged;
    for (const effect of tr.effects) {
      if (!effect.is(setSearchQuery)) continue;
      next = searchIn(tr.state.doc, effect.value);
      stale = false;
    }
    if (stale) next = searchIn(tr.state.doc, next.query);
    for (const effect of tr.effects) {
      if (effect.is(setActiveMatch) && next.matches[effect.value]) next = { ...next, active: effect.value };
    }
    return next;
  },
  provide: field => EditorView.decorations.from(field, ({ matches, active }) =>
    Decoration.set(matches.map(([from, to], i) => (i === active ? activeMatch : match).range(from, to)))),
});
