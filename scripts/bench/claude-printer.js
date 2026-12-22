'use strict';

// Stands in for claude in a bench: the stand-in of the smoke check, and some
// sessions print without a pause, as a session does that works on something.
// Such a session also goes on writing its transcript. printers.json in the run
// folder says which ones.

const fs = require('fs');
const path = require('path');

const [runDir, , ...args] = process.argv.slice(2);
require('../smoke/claude-standin');

const PRINT_EVERY_MS = 16;
const WRITE_EVERY_MS = 1000;

const sessionId = args[args.indexOf('--resume') + 1];
const printers = JSON.parse(fs.readFileSync(path.join(runDir, 'printers.json'), 'utf8'));
const file = args.includes('--resume') && printers[sessionId];
if (file) {
  let n = 0;
  let full = false;
  process.stdout.on('drain', () => { full = false; });
  setInterval(() => {
    if (full) return; // a terminal that does not keep up slows the program down, as it does for a real one
    let text = '';
    for (let i = 0; i < 12; i++) text += `\x1b[3${1 + (n % 6)}m${String(++n).padStart(8)}\x1b[0m the invented boat unloads \x1b[1mcrate ${n % 977}\x1b[0m and leaves again\r\n`;
    full = !process.stdout.write(text);
  }, PRINT_EVERY_MS);
  setInterval(() => {
    fs.appendFile(file, JSON.stringify({
      type: 'assistant', sessionId, cwd: process.cwd(), timestamp: new Date().toISOString(),
      message: { role: 'assistant', content: [{ type: 'text', text: `Line ${n} is done.` }] },
    }) + '\n', () => {});
  }, WRITE_EVERY_MS);
}
