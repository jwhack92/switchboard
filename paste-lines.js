'use strict';
// The line ends of a pasted text, on their way to the claude program on Windows.
//
// A terminal sends them as Enter and puts a mark before and after the paste, so
// that the program does not take them for Enter keys. The console of Windows 10
// drops the marks. Claude Code then goes by the amount of text: measured with
// 2.1.355, two lines of 12 characters were sent as a message after the first
// line, 100 characters and more stayed in the box. A line feed is a new line in
// the box whatever the length, with the marks and without them.

const START = '\x1b[200~';
const END = '\x1b[201~';

/** data as it is to be written; anything but a whole paste stays as it is. A shell wants its Enter. */
function pasteLines(data, { isPlainTerminal, platform = process.platform }) {
  if (platform !== 'win32' || isPlainTerminal || typeof data !== 'string') return data;
  if (!data.startsWith(START) || !data.endsWith(END)) return data;
  return data.replace(/\r\n?/g, '\n');
}

module.exports = { pasteLines };
