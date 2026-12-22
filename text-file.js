'use strict';
// text-file.js: reading and writing the text files the editors show.
//
// Every save from an editor used to be writeFileSync(path, text). Two things
// went wrong with that. The editor gives its text back with "\n" line ends, so
// one changed word rewrote every line of a CRLF file. And a file that is not
// UTF-8 is read with U+FFFD in place of each letter it cannot read, so a save
// wrote those over the real letters, on lines nobody had touched.
//
// And a save knew nothing of what others had written meanwhile. So it says
// which text it started from (`base`), and is refused when the file holds
// something else by now. The answer carries that newer text: saving with it as
// the base is how the user says "replace it".
//
// Plain fs and one shared pure file, no Electron, so node --test can run it.

const fs = require('fs');
const { isUtf8 } = require('buffer');
const { plainText, keepFileFormat } = require('./public/text-base');

const NOT_UTF8 = 'This file is not UTF-8 text. Saving it here would destroy letters in it, so it is left as it is.';
const CONFLICT = 'The file on disk is newer than the text you started from.';

/** { content }, and notUtf8: true when some letters in `content` are only U+FFFD. */
function decodeText(buffer) {
  const content = buffer.toString('utf8');
  return isUtf8(buffer) ? { content } : { content, notUtf8: true };
}

/** decodeText of a file. Throws what fs throws. */
function readTextFile(filePath) {
  return decodeText(fs.readFileSync(filePath));
}

/** The file as it is now, or null when there is none. */
function currentText(filePath) {
  try { return readTextFile(filePath); } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}

function refusal(disk, content, base) {
  if (!disk) return null;   // nothing there that could be lost
  if (disk.notUtf8) return { ok: false, code: 'NOT_UTF8', error: NOT_UTF8 };
  if (typeof base !== 'string') return { ok: false, error: 'The save did not say which text it started from.' };
  const now = plainText(disk.content);
  if (now === plainText(base) || now === plainText(content)) return null;
  return { ok: false, code: 'CONFLICT', error: CONFLICT, disk: disk.content };
}

/** Why the file must not be written, as the answer for the window, or null when it may be. */
function refuseTextSave(filePath, content, base) {
  return refusal(currentText(filePath), content, base);
}

/** Write an editor's text with the line ends and byte order mark the file has. */
function saveTextFile(filePath, content, base) {
  const disk = currentText(filePath);
  const refused = refusal(disk, content, base);
  if (refused) return refused;
  fs.writeFileSync(filePath, disk ? keepFileFormat(content, disk.content) : content, 'utf8');
  return { ok: true };
}

module.exports = { NOT_UTF8, decodeText, readTextFile, refuseTextSave, saveTextFile };
