'use strict';
// A pasted text on its way to a program on Windows: its line ends and its marks.
//
// A terminal sends them as Enter and puts a mark before and after the paste, so
// that the program does not take them for Enter keys. The console of Windows 10
// drops the marks. Claude Code then goes by the amount of text: measured with
// 2.1.355, two lines of 12 characters were sent as a message after the first
// line, 100 characters and more stayed in the box. A line feed is a new line in
// the box whatever the length, with the marks and without them.
//
// And it drops a mark only when it reads it in one piece. It reads 256
// characters at a time, so of a paste of 245 or 505 the program got "~" or
// "Esc[201~" as keys behind the text. There the marks are left out here.

const os = require('os');

const PASTE = /\x1b\[200~([^]*?)\x1b\[201~/g;
// The first build of Windows 11. Measured is 19045, the last one of Windows 10.
const KEEPS_MARKS = 22000;

/** data as it is to be written; what is not a whole paste stays as it is. A shell wants its Enter. */
function pasteLines(data, { isPlainTerminal, platform = process.platform, release = os.release() }) {
  if (platform !== 'win32' || typeof data !== 'string') return data;
  const marks = Number(release.split('.')[2]) >= KEEPS_MARKS;
  return data.replace(PASTE, (whole, text) => {
    const lines = isPlainTerminal ? text : text.replace(/\r\n?/g, '\n');
    return marks ? `\x1b[200~${lines}\x1b[201~` : lines;
  });
}

module.exports = { pasteLines };
