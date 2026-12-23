'use strict';
// Writes what "replace in the files of a folder" shows, and takes it back. A thread
// for one job; replace-in-files.js in the root starts and ends it. An expression can
// take forever, and that must not hold up the app.
//
//   main -> worker  { type: 'replace', root, words, regex, matchCase, whole, by, files: [{ path, sum, nth }], unsaved }
//                   { type: 'undo', root, files: [{ path, before, after, edits, editor }], unsaved }
//                   Both with `mark`, for the names of files that are there while one is written (madeFor)
//                   { type: 'stop' }     after the file it is at
//   worker -> main  { type: 'file', path, state, count, again, undo, edits }   for each file
//                   { type: 'writing', path }          right before it is written
//                   { type: 'done', stopped, error }
//
// `sum` tells what the list was made from (workers/find-in-files.js). A file that is
// anything else by now is left alone, whoever wrote it. `nth`: only this match.
//
// state: 'done'; 'same', its text would not change; 'editor', it has text that is not
// saved: `edits` are for the window that has it; else the code of a Problem.
// `again`: what the file has for the list now. `unsaved`: [{ filePath, text }].

const fs = require('fs');
const { parentPort, isMainThread } = require('worker_threads');
const { LIMITS } = require('./find-in-files-limits');
const { linePattern } = require('../find-in-files-match');
const { listMatches, editsIn, applyEdits, inverseOf } = require('../replace-in-files-match');
const { Problem, unsavedBelow, readForReplace, writeOver, sumOf, sumOfText } = require('../replace-in-files-disk');

const PAUSE_EVERY_MS = 15;
/** A few letters can become a thousand each. */
const MAX_TEXT = 10 * LIMITS.fileBytes;
const pause = () => new Promise((resolve) => setImmediate(resolve));

function createReplacer({ post, limits = {}, now = Date.now, write = writeOver }) {
  const max = { ...LIMITS, ...limits };
  let stopped = false;

  /** One file after the other: step(file) answers the message for it, or throws a Problem. */
  async function each(files, step) {
    stopped = false;
    let rested = now();
    for (const file of files) {
      if (now() - rested >= PAUSE_EVERY_MS) {
        await pause();
        rested = now();
      }
      if (stopped) break;
      let result;
      try { result = step(file); } catch (err) { result = { state: err instanceof Problem ? err.code : 'failed', detail: err.message, again: err.again }; }
      post({ type: 'file', path: file.path, ...result });
    }
    post({ type: 'done', stopped });
  }

  function textFor(root, unsaved, file) {
    const typed = unsaved(file);
    // Which of the two is meant nobody can say.
    if (typed?.several) throw new Problem('several');
    if (typed) return { editor: true, text: typed.text, sum: sumOfText(typed.text) };
    const was = readForReplace(root, file, max.fileBytes);
    return { ...was, sum: sumOf(was.bytes) };
  }

  async function replace({ root: given, words, regex, matchCase, whole, by, files, unsaved: texts, mark }) {
    const pattern = linePattern(words, regex, { matchCase, whole, letters: true });
    const root = fs.realpathSync(given);
    const unsaved = unsavedBelow(root, texts);
    let rows = 0;
    const listed = (file, text, sum, editor) => {
      const found = listMatches(text, pattern, regex, Math.max(0, Math.min(max.linesPerFile, max.lines - rows)));
      rows += found?.lines.length || 0;
      return { path: file, sum, ...(editor ? { editor } : {}), matches: 0, lines: [], ...found };
    };
    await each(files, ({ path: file, sum, nth }) => {
      const was = textFor(root, unsaved, file);
      if (was.sum !== sum) throw Object.assign(new Problem('changed'), { again: listed(file, was.text, was.sum, was.editor) });
      const edits = editsIn(was.text, pattern, { regex, by, only: nth }).filter(({ from, to, insert }) => was.text.slice(from, to) !== insert);
      if (!edits.length) return { state: 'same', count: 0 };
      if (edits.reduce((size, { from, to, insert }) => size + insert.length - (to - from), was.text.length) > MAX_TEXT) throw new Problem('grown');
      const text = applyEdits(was.text, edits);
      // Half a letter cannot be written: it would be another one on the disk.
      if (!text.isWellFormed()) throw new Problem('halved');
      const after = was.editor ? sumOfText(text) : sumOf(text);
      // Before the file is written: an expression can take forever on the new text, and
      // when this thread is ended for it, nobody would know what was written.
      const again = listed(file, text, after, was.editor);
      const undo = { before: was.sum, after, edits: inverseOf(was.text, edits), editor: was.editor };
      if (!was.editor) { post({ type: 'writing', path: file }); write(was, text, mark); }
      return { state: was.editor ? 'editor' : 'done', count: edits.length, again, undo, ...(was.editor ? { edits } : {}) };
    });
  }

  async function undo({ root: given, files, unsaved: texts, mark }) {
    const root = fs.realpathSync(given);
    const unsaved = unsavedBelow(root, texts);
    await each(files, ({ path: file, before, after, edits }) => {
      const now = textFor(root, unsaved, file);
      if (now.sum !== after) throw new Problem('changed');
      const text = applyEdits(now.text, edits);
      if ((now.editor ? sumOfText(text) : sumOf(text)) !== before) throw new Problem('changed');
      if (!now.editor) { post({ type: 'writing', path: file }); write(now, text, mark); }
      return { state: now.editor ? 'editor' : 'done', count: edits.length, ...(now.editor ? { edits } : {}) };
    });
  }

  return { replace, undo, stop() { stopped = true; } };
}

module.exports = { createReplacer };

if (!isMainThread && parentPort) {
  const replacer = createReplacer({ post: (message) => parentPort.postMessage(message) });
  parentPort.on('message', (message) => {
    if (message.type === 'stop') { replacer.stop(); return; }
    replacer[message.type === 'undo' ? 'undo' : 'replace'](message)
      .catch((err) => parentPort.postMessage({ type: 'done', error: err.message }));
  });
}
