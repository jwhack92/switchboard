'use strict';

// Stands in for claude in a bench: the stand-in of the smoke check, and some
// sessions print without a pause, as a session does that works on something.
// Others only go on writing their transcript. printers.json in the run folder says
// which ones do what: { <session>: { file, prints, writes, every } }. Every so many
// milliseconds it prints twelve lines.

const fs = require('fs');
const path = require('path');

const [runDir, , ...args] = process.argv.slice(2);
require('../smoke/claude-standin');

const WRITE_EVERY_MS = 1000;

const sessionId = args[args.indexOf('--resume') + 1];
const printers = JSON.parse(fs.readFileSync(path.join(runDir, 'printers.json'), 'utf8'));
const { file, prints, writes, every = 16 } = (args.includes('--resume') && printers[sessionId]) || {};
let n = 0;
if (prints) {
  let full = false;
  let held = false; // by Ctrl+S, until Ctrl+Q
  process.stdin.on('data', (typed) => { held = String(typed).includes('\x13') || (held && !String(typed).includes('\x11')); });
  process.stdout.on('drain', () => { full = false; });
  setInterval(() => {
    if (full || held) return; // a terminal that does not keep up slows the program down, as it does for a real one
    let text = '';
    for (let i = 0; i < 12; i++) text += `\x1b[3${1 + (n % 6)}m${String(++n).padStart(8)}\x1b[0m the invented boat unloads \x1b[1mcrate ${n % 977}\x1b[0m and leaves again\r\n`;
    full = !process.stdout.write(text);
  }, every);
}
if (writes) {
  setInterval(() => {
    fs.appendFile(file, JSON.stringify({
      type: 'assistant', sessionId, cwd: process.cwd(), timestamp: new Date().toISOString(),
      message: {
        id: `msg_${sessionId}_live_${++n}`, role: 'assistant', model: 'claude-invented-1', content: [{ type: 'text', text: `Line ${n} is done.` }],
        usage: { input_tokens: 5, output_tokens: 300, cache_read_input_tokens: 20000, cache_creation_input_tokens: 900 },
      },
    }) + '\n', () => {});
  }, WRITE_EVERY_MS);
}
