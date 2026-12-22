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

const START = '\x1b[200~';
const END = '\x1b[201~';
// The first build of Windows 11. Measured is 19045, the last one of Windows 10.
const KEEPS_MARKS = 22000;

/** data as it is to be written; anything but a whole paste stays as it is. A shell wants its Enter. */
function pasteLines(data, { isPlainTerminal, platform = process.platform, release = os.release() }) {
  if (platform !== 'win32' || typeof data !== 'string') return data;
  if (!data.startsWith(START) || !data.endsWith(END)) return data;
  const text = isPlainTerminal ? data : data.replace(/\r\n?/g, '\n');
  return Number(release.split('.')[2]) < KEEPS_MARKS ? text.slice(START.length, -END.length) : text;
}

module.exports = { pasteLines };
