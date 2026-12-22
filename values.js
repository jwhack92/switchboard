'use strict';
// values.js: small questions about values that many parts of main and its workers ask.

const path = require('path');

/** An object with names, not a list. */
const isRecord = (value) => !!value && typeof value === 'object' && !Array.isArray(value);

/** A number for a date or a time of day: 7 is "07". */
const two = (n) => String(n).padStart(2, '0');

/** Whether `target` is `root` or lies in it. Both are whole paths. */
function isInside(root, target) {
  const relative = path.relative(root, target);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

/** What an error says, whatever was thrown. */
function errorText(err) {
  if (err && typeof err.message === 'string' && err.message) return err.message;
  try { return String(err); } catch { return 'unknown error'; }
}

/** The words in the content of a message of a transcript: a text, or a list of blocks. */
function messageWords(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.filter((block) => block?.type === 'text' && typeof block.text === 'string').map((block) => block.text).join('\n');
}

module.exports = { isRecord, isInside, two, errorText, messageWords };
