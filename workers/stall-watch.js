'use strict';
// The second clock of main-stall.js. It counts the time in which this thread
// stood still as well (sleep), and writes a line to the fault file while the
// main thread is held: a freeze that ends in a kill leaves nothing else.
const fs = require('fs');
const { workerData } = require('worker_threads');

const { shared, SLOT, SLOTS, NAME_BYTES, BEAT_MS, HELD_AT_MS, file, pid } = workerData;

const slots = new Int32Array(shared, 0, SLOTS);
const names = new Uint8Array(shared, SLOTS * 4);

function nameOf(id) {
  const bytes = Buffer.from(names.slice(id * NAME_BYTES, (id + 1) * NAME_BYTES));
  return id ? bytes.toString('utf8', 0, bytes.indexOf(0)) : 'unnamed';
}

let lastTick = performance.now();
let lastBeat = Atomics.load(slots, SLOT.BEAT);
let heldMs = 0;
let written = 0;

while (Atomics.wait(slots, SLOT.STOP, 0, BEAT_MS) === 'timed-out') {
  const now = performance.now();
  const late = now - lastTick - BEAT_MS;
  lastTick = now;
  // Late by less than this is ordinary load, which the main thread's own line should keep.
  if (late >= 1000) Atomics.add(slots, SLOT.STILL_MS, Math.min(Math.round(late), 0x3fffffff));
  const beat = Atomics.load(slots, SLOT.BEAT);
  if (beat !== lastBeat) { lastBeat = beat; heldMs = 0; written = 0; continue; }
  heldMs += BEAT_MS + (late < 1000 ? late : 0);
  if (written < HELD_AT_MS.length && heldMs >= HELD_AT_MS[written]) {
    written += 1;
    const line = { t: Date.now(), ev: 'main-thread-held', pid, ms: Math.round(heldMs), during: nameOf(Atomics.load(slots, SLOT.CALL)) };
    try { if (file) fs.appendFileSync(file, JSON.stringify(line) + '\n'); } catch {}
  }
}
