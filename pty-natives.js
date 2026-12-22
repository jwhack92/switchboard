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

const fs = require('fs');
const path = require('path');

/**
 * createNativePool({ source, dir, load, log })
 *   source   the path of node-pty's conpty.node
 *   dir      where the copies are kept, from one start of the app to the next
 *   take()   { file, native } for one terminal, or null: there is no copy to be had
 *   give(copy)  that terminal is over: its program has ended and nobody closes it
 */
function createNativePool({ source, dir, load = require, log }) {
  const free = [];
  let made = 0;
  let told = false;

  function make() {
    const bytes = fs.readFileSync(source);
    const file = path.join(dir, `conpty-${made + 1}.node`);
    let same = false;
    try { same = fs.readFileSync(file).equals(bytes); } catch {}
    if (!same) {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(file, bytes);
    }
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

  return { take, give: (copy) => { free.push(copy); } };
}

module.exports = { createNativePool };
