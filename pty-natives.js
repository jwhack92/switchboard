'use strict';
// pty-natives.js: node-pty's native part once per terminal, on Windows.
//
// node-pty 1.1.0 keeps its terminals in one list for the process, and the thread
// that waits for a program takes its terminal off that list without a lock. Two
// programs that end at the same moment end the whole app: 14 consoles closed
// together did it within a few tries, two of them within 200, and so did 14
// programs that ended by themselves. The list belongs to the loaded file, and
// Windows loads a second file a second time. So each terminal gets a file of its
// own, used again once its terminal is over: then no two threads share a list.
//
// The files stay in the user's data folder, as many as there were terminals at
// the same time, 16 at least, 312 KB each. Nothing removes them: the next start
// uses them. After an update of node-pty the content differs, so they are written
// anew. Two copies of the app with the same data folder cannot run (the
// single-instance lock), and others have a folder of their own. A file that
// cannot be written or loaded costs one warning, and that terminal is made from
// node-pty's own file, as before. A program that inspects new files may take its
// time at the first load: hence writeAhead.

const fs = require('fs');
const path = require('path');

/**
 * createNativePool({ source, dir, load, log, ahead })
 *   source   the path of node-pty's conpty.node
 *   dir      where the copies are kept, from one start of the app to the next
 *   writeAhead()  writes the first files, `ahead` of them, where they are missing. A
 *            security product inspects a new file: loaded at once that took 60 to
 *            200 ms, a moment after the writing 5 ms
 *   take()   { file, native } for one terminal, or null: there is no copy to be had
 *   give(copy)  that terminal is over: its program has ended and nobody closes it
 */
function createNativePool({ source, dir, load = require, log, ahead = 16 }) {
  const free = [];
  let made = 0;
  let told = false;

  const fileOf = (number) => path.join(dir, `conpty-${number}.node`);

  /** The file with this number, written if it is not there or of another version. */
  function fileFor(number) {
    const bytes = fs.readFileSync(source);
    const file = fileOf(number);
    let same = false;
    try { same = fs.readFileSync(file).equals(bytes); } catch {}
    if (!same) {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(file, bytes);
    }
    return file;
  }

  function writeAhead() {
    try {
      // The size alone, at every start of the app: make() compares the whole file.
      const { size } = fs.statSync(source);
      for (let number = made + 1; number <= ahead; number++) {
        const there = fs.statSync(fileOf(number), { throwIfNoEntry: false });
        if (!there || there.size !== size) fileFor(number);
      }
    } catch {} // take() says it, for a terminal that has to do without
  }

  function make() {
    const file = fileFor(made + 1);
    const native = load(file);
    made++;
    return { file, native };
  }

  function take() {
    if (free.length) return free.pop();
    try { return make(); } catch (error) {
      if (!told) log.warn(`[pty-natives] no own copy for a terminal, closing it will hold the app: ${error.message}`);
      told = true;
      return null;
    }
  }

  return { take, writeAhead, give: (copy) => { free.push(copy); } };
}

module.exports = { createNativePool };
