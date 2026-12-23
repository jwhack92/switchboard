'use strict';

// What is on screen of a terminal is what its program printed. The stand-in writes all
// it prints beside its record when SMOKE_SAID is set (claude-standin.js); the end of
// that, from the last time it cleared the screen, has to be the end of the terminal's text.
//
// Spaces are not compared: a line that was broken at another width has others at the break.

const fs = require('fs');
const path = require('path');

const READ_BYTES = 24 * 1024;
const MOST = 600; // characters that are compared

/** For the page: { id: { text, waits } } of the terminals whose program runs. */
const TERMINALS = `Object.fromEntries([...openSessions].filter(([, e]) => !e.closed && !e.opening && !e.openFailure && e.terminal).map(([id, e]) => {
  const buffer = e.terminal.buffer.active;
  let text = '';
  for (let y = Math.max(0, buffer.length - 160); y < buffer.length; y++) text += buffer.getLine(y).translateToString(true);
  return [id, { text, waits: terminalWriteBuffers.has(id) || e.terminal._core._writeBuffer._pendingData > 0 }];
}))`;

const bare = (text) => text.replace(/\s+/g, '');

/** The text that is left on screen of what was printed: no escapes, and nothing from before the last clearing. */
function shownOf(raw) {
  const cleared = Math.max(raw.lastIndexOf('\x1b[2J'), raw.lastIndexOf('\x1b[?1049h'), raw.lastIndexOf('\x1b[?1049l'));
  const text = cleared < 0 ? raw : raw.slice(cleared);
  // eslint-disable-next-line no-control-regex
  return text.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[?>=<]?[\d;:]*[ -/]*[@-~]|\x1b[78=>]/g, '');
}

/** printed: the end of what the program printed. text: of its terminal. '' when they agree. */
function differs(printed, text) {
  // Printed behind a cursor that was put back into the picture, by lines that still came when the input box was
  // drawn: they stand in the middle of it, and not at the end.
  const back = printed.lastIndexOf('\x1b8');
  if (back > printed.lastIndexOf('\x1b[2J') && bare(shownOf(printed.slice(back)))) return '';
  const wanted = bare(shownOf(printed)).slice(-MOST);
  if (!wanted || bare(text).includes(wanted)) return '';
  return `it printed ${JSON.stringify(wanted.slice(-120))}, and its terminal ends with ${JSON.stringify(bare(text).slice(-120))}`;
}

function tailOf(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const { size } = fs.fstatSync(fd);
    const buffer = Buffer.alloc(Math.min(size, READ_BYTES));
    fs.readSync(fd, buffer, 0, buffer.length, size - buffer.length);
    // The first line can be cut in the middle of a character or an escape.
    const text = buffer.toString();
    return { size, text: size > READ_BYTES ? text.slice(text.indexOf('\n') + 1) : text };
  } finally { fs.closeSync(fd); }
}

/**
 * What is wrong with the terminals of the pages. pidOf(id): the program that runs there now. One that prints
 * while it is read is left out: which of its lines are here already nobody can say.
 */
async function lookAtTerminals(pages, runDir, pidOf) {
  const found = [];
  for (const page of pages) {
    const files = new Map();
    const fileOf = (id) => path.join(runDir, `${pidOf(id)}.said`);
    const ids = await page.value('[...openSessions.keys()]');
    for (const id of ids) if (pidOf(id)) try { files.set(id, tailOf(fileOf(id))); } catch { /* it has printed nothing yet */ }
    const shown = await page.value(TERMINALS);
    for (const [id, { size, text: printed }] of files) {
      if (!shown[id] || shown[id].waits || fs.statSync(fileOf(id)).size !== size) continue;
      const how = differs(printed, shown[id].text);
      if (how) found.push({ rule: 'terminal shows something else', text: `${id}: ${how}` });
    }
  }
  return found;
}

module.exports = { shownOf, differs, lookAtTerminals };
