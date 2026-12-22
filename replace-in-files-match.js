'use strict';
// replace-in-files-match.js: which places of a text a replace changes, and what they
// become. The search that shows them (workers/find-in-files.js) and the step that
// writes them (workers/replace-in-files.js) both ask here, so that what is written is
// what was shown. No disk here.
//
// As in the search, a match is within one line: an expression does not see the end of
// the line, and "$" is before a CR.

const { createHash } = require('crypto');
const { isUtf8 } = require('buffer');
const { LINE_CHARS, LINE_BYTES } = require('./find-in-files-match');
const { replacementFor } = require('./public/replace-text');

/** As git: a NUL near the beginning is no text. */
const BINARY_SAMPLE = 8000;
/** So much of the line is shown before the match: old and new text have to fit beside it. */
const LEAD_CHARS = 12;
/** Of a group only this much goes to the page, which only shows it. */
const GROUP_CHARS = 300;
const BOM = '\uFEFF';

/** Tells whether a file is still as it was. */
const sumOf = (bytes) => createHash('sha1').update(bytes).digest('base64');

const isBinary = (bytes) => bytes.subarray(0, BINARY_SAMPLE).includes(0);

/** { text }, or { problem: 'binary' | 'encoding' }: writing that text back would destroy letters. */
function textIn(bytes) {
  if (isBinary(bytes)) return { problem: 'binary' };
  return isUtf8(bytes) ? { text: bytes.toString() } : { problem: 'encoding' };
}

/**
 * Every match: { at, line, lineAt, lineEnd, column, groups, named }, in order. `at` and
 * the ends of the line count in the whole text. An empty match counts too: "^" is
 * how something is put before each line. A line that is too long to be shown is left alone.
 */
function* matchesIn(text, pattern) {
  for (let lineAt = text.startsWith(BOM) ? 1 : 0, number = 1; lineAt < text.length; number += 1) {
    let end = text.indexOf('\n', lineAt);
    if (end < 0) end = text.length;
    const next = end + 1;
    if (end > lineAt && text[end - 1] === '\r') end -= 1;
    if (end - lineAt <= LINE_BYTES) {
      const line = text.slice(lineAt, end);
      pattern.lastIndex = 0;
      for (let match; (match = pattern.exec(line));) {
        yield { at: lineAt + match.index, line: number, lineAt, lineEnd: end, column: match.index + 1, groups: [...match], named: match.groups };
        // Never into the middle of a letter that takes two places.
        if (!match[0]) pattern.lastIndex += pattern.unicode && line.codePointAt(pattern.lastIndex) > 0xFFFF ? 2 : 1;
      }
    }
    lineAt = next;
  }
}

const cutTo = (text, most) => (text && text.length > most ? text.slice(0, most - 1) + '…' : text);

/** A match as a row of the list: like shownLine, but one match, and with what the page needs to show the new text. */
function shownMatch(text, { at, line, lineAt, lineEnd, column, groups, named }, regex) {
  const length = groups[0].length;
  const whole = text.slice(lineAt, lineEnd);
  const indent = Math.min(whole.length - whole.trimStart().length, at - lineAt);
  const place = at - lineAt;
  let from = indent;
  if (place - from > 2 * LEAD_CHARS) from = place - LEAD_CHARS;
  const to = Math.min(whole.length, from + LINE_CHARS);
  const start = from > indent ? '…' : '';
  const shift = start.length - from;
  return {
    line, column, length,
    text: start + whole.slice(from, to) + (to < whole.length ? '…' : ''),
    marks: [[place + shift, Math.min(place + length, to) + shift]],
    ...(regex ? { groups: groups.map((group) => cutTo(group, GROUP_CHARS)),
      ...(named ? { named: Object.fromEntries(Object.entries(named).map(([name, group]) => [name, cutTo(group, GROUP_CHARS)])) } : {}) } : {}),
  };
}

/**
 * The matches of a file for the list: { matches: how many, lines: the first `most` as
 * rows, cut }, or null without one. A row knows its number `nth` in the file.
 */
function listMatches(text, pattern, regex, most) {
  const lines = [];
  let matches = 0;
  for (const match of matchesIn(text, pattern)) {
    if (lines.length < most) lines.push({ ...shownMatch(text, match, regex), nth: matches });
    matches += 1;
  }
  return matches ? { matches, lines, ...(matches > lines.length ? { cut: true } : {}) } : null;
}

/** What changes: [{ from, to, insert }] in `text`. only: the number of the one match that is meant. */
function editsIn(text, pattern, { regex, by, only }) {
  const edits = [];
  let nth = 0;
  for (const { at, groups, named } of matchesIn(text, pattern)) {
    if (only === undefined || only === nth) edits.push({ from: at, to: at + groups[0].length, insert: replacementFor(by, regex, groups, named) });
    nth += 1;
    if (only !== undefined && nth > only) break;
  }
  return edits;
}

function applyEdits(text, edits) {
  const parts = [];
  let at = 0;
  for (const { from, to, insert } of edits) {
    parts.push(text.slice(at, from), insert);
    at = to;
  }
  parts.push(text.slice(at));
  return parts.join('');
}

/** What takes `edits` of `text` back, in the text they made. */
function inverseOf(text, edits) {
  let shift = 0;
  return edits.map(({ from, to, insert }) => {
    const at = from + shift;
    shift += insert.length - (to - from);
    return { from: at, to: at + insert.length, insert: text.slice(from, to) };
  });
}

module.exports = { sumOf, textIn, isBinary, matchesIn, listMatches, editsIn, applyEdits, inverseOf, BINARY_SAMPLE };
