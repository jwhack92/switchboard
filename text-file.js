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
const path = require('path');
const { isUtf8 } = require('buffer');
const { plainText, keepFileFormat } = require('./public/text-base');
const { beginSave } = require('./unfinished');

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

/**
 * decodeText of the last `bytes` of a file of `size` bytes, from the start of a
 * line on. In one line longer than that, from the start of a letter on.
 */
function readTextEnd(filePath, size, bytes) {
  const buffer = Buffer.alloc(Math.min(size, bytes));
  const fd = fs.openSync(filePath, 'r');
  let read;
  try { read = fs.readSync(fd, buffer, 0, buffer.length, size - buffer.length); } finally { fs.closeSync(fd); }
  let start = 0;
  if (buffer.length < size) {
    start = buffer.indexOf(10) + 1;
    if (!start || start === read) for (start = 0; start < 4 && (buffer[start] & 0xC0) === 0x80;) start++;
  }
  return decodeText(buffer.subarray(start, read));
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
  if (typeof base !== 'string') return { ok: false, error: 'The file on disk may be newer than your text, so it was not replaced. Copy your text, open the file again, and paste it there.' };
  const now = plainText(disk.content);
  if (now === plainText(base) || now === plainText(content)) return null;
  return { ok: false, code: 'CONFLICT', error: CONFLICT, disk: disk.content };
}

/** Why the file must not be written, as the answer for the window, or null when it may be. */
function refuseTextSave(filePath, content, base) {
  return refusal(currentText(filePath), content, base);
}

function writeAll(fd, bytes, from, to) {
  while (from < to) from += fs.writeSync(fd, bytes, from, to - from, from);
}

/**
 * writeFileSync(path, text) for a file that somebody wrote: when the disk is
 * full, the file keeps what it held. writeFileSync empties the file first and
 * then finds that the new text does not fit. Here the part by which the file
 * grows is written first, behind the old text: that is what needs new space.
 * Not a second file renamed over this one: that would lose its owner, its
 * rights and its links. An app that is ended in the middle finishes it at its
 * next start (unfinished.js): until then the file holds a mix of both texts.
 */
function writeTextInPlace(filePath, text) {
  const next = Buffer.from(text, 'utf8');
  let fd;
  try { fd = fs.openSync(filePath, 'r+'); } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    const end = beginSave(path.resolve(filePath), null, next);
    try { fs.writeFileSync(filePath, next, { flag: 'wx' }); } catch (failed) {
      // Half of a new file is no file. One that somebody else just made is theirs.
      if (failed.code !== 'EEXIST') { try { fs.unlinkSync(filePath); } catch {} }
      throw failed;
    } finally { end(); }
    return;
  }
  try {
    const old = fs.readFileSync(fd);
    const end = beginSave(path.resolve(filePath), old, next);
    try {
      writeAll(fd, next, old.length, next.length);
      writeAll(fd, next, 0, Math.min(old.length, next.length));
      fs.ftruncateSync(fd, next.length);
      try { fs.fsyncSync(fd); } catch {} // before the note goes: the power can fail as well
    } catch (err) {
      try {
        fs.ftruncateSync(fd, old.length);
        writeAll(fd, old, 0, old.length);
      } catch {}
      throw err;
    } finally { end(); }
  } finally {
    fs.closeSync(fd);
  }
}

/** Write an editor's text with the line ends and byte order mark the file has. */
function saveTextFile(filePath, content, base) {
  const disk = currentText(filePath);
  const refused = refusal(disk, content, base);
  if (refused) return refused;
  writeTextInPlace(filePath, disk ? keepFileFormat(content, disk.content) : content);
  return { ok: true };
}

module.exports = { NOT_UTF8, decodeText, readTextFile, readTextEnd, refuseTextSave, saveTextFile, writeTextInPlace };
