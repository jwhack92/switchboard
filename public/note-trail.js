// note-trail.js: back and forward through the notes that were read.
//
// A step is { note, place }. `place` is where the reader was in it (note-view.js
// makes it and reads it); it is written down when the note is left, so every
// way out of a note hands it over. Pure: no DOM.

(function (root) {
  function createNoteTrail(most = 100) {
    const steps = [];
    let at = -1;

    function go(by, place) {
      if (!steps[at + by]) return null;
      steps[at].place = place;
      at += by;
      return { ...steps[at] };
    }

    return {
      /** The note is on screen now; `place` is where the one before was left. */
      visit(note, place) {
        if (steps[at]) steps[at].place = place;
        if (steps[at] && steps[at].note.path === note.path) return;
        steps.length = ++at;
        steps.push({ note, place: undefined });
        if (steps.length > most) { steps.shift(); at--; }
      },
      back: (place) => go(-1, place),
      forward: (place) => go(1, place),
      canBack: () => at > 0,
      canForward: () => at < steps.length - 1,
      current: () => (steps[at] ? steps[at].note : null),
    };
  }

  const api = { createNoteTrail };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.NoteTrail = api;
})(typeof window !== 'undefined' ? window : globalThis);
