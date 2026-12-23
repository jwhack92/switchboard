// note-graph-worker.js: runs the layout of the notes graph (note-graph-layout.js)
// off the window's thread. note-graph-view.js makes it when the graph opens and
// ends it when the graph closes.
//
//   in    { run, layout, quiet }   lay this out; an earlier run is dropped. quiet: only the end is told
//         { paused }               the window is hidden, or back
//   out   { run, x, y, settled }

/* global importScripts, NoteGraphLayout */
importScripts('note-graph-layout.js');

const SLICE_MS = 40; // between two pictures while it moves

let run = 0;
let quiet = false;
let layout = null; // null: nothing to do
let paused = false;
let timer = null;

function tell(settled) {
  const x = Float32Array.from(layout.x);
  const y = Float32Array.from(layout.y);
  postMessage({ run, x, y, settled }, [x.buffer, y.buffer]);
}

function work() {
  timer = null;
  const until = performance.now() + SLICE_MS;
  while (!layout.isSettled() && performance.now() < until) layout.step();
  const settled = layout.isSettled();
  if (settled || !quiet) tell(settled);
  if (settled) layout = null;
  goOn();
}

/** Messages are read between two slices. */
function goOn() {
  if (layout && !paused && timer === null) timer = setTimeout(work, 0);
}

self.onmessage = ({ data }) => {
  if (data.paused !== undefined) {
    paused = data.paused;
    if (paused) { clearTimeout(timer); timer = null; }
  } else {
    ({ run, quiet } = data);
    layout = NoteGraphLayout.createGraphLayout(data.layout);
  }
  goOn();
};
