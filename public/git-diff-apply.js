// git-diff-apply.js: a diff against the text of the file it is about. No DOM.
//
//   gitTextPossible(change, model)          can the diff be put onto a text at all
//   gitOldText(model, text)                 the text before all of its changes, or null
//   gitBlockOf(rows, change)                { dels, adds, hunk } of one change of gitDiffRows()
//   gitBlockPossible(change, model, block)  can this one change be taken back
//   gitTakeBlock(block, text)               { text, back } without this change, or null
//   gitPutBlock(back, text)                 the text with the change in it again, or null
//
// `text` is always that of TextBase.plainText(): "\n" line ends and no byte order
// mark. null: the file does not say what the diff shows. A file is written while a
// diff of it is on screen, so nothing is guessed then and nothing is moved.
//
// Lines are compared with their ends: a last line without one is another line.

(function (root) {
  'use strict';

  const BOM = '\uFEFF';

  /** 'a\nb' → ['a\n', 'b']; an empty text has no line. */
  const linesOf = (text) => text.match(/[^\n]*\n|[^\n]+$/g) || [];
  const isFirst = (line) => line.old === 1 || line.new === 1;
  const textOf = (line) => (isFirst(line) && line.text.startsWith(BOM) ? line.text.slice(1) : line.text) + (line.noEnd ? '' : '\n');
  const isNew = (line) => line.kind !== 'del';
  const isOld = (line) => line.kind !== 'add';
  const texts = (lines) => lines.map(textOf);

  /** null when a line without an end would run into the next one: somebody wrote below the end of the file. */
  const joined = (lines) => (lines.slice(0, -1).every((line) => line.endsWith('\n')) ? lines.join('') : null);

  const standsAt = (lines, at, wanted) => at >= 0 && wanted.every((text, i) => lines[at + i] === text);

  /** Where the new side of a hunk begins in the file, from 0. A side without lines names the line before it. */
  const placeOf = (hunk) => {
    const count = hunk.lines.filter(isNew).length;
    return hunk.newNext - count - (count ? 1 : 0);
  };
  const stillThere = (hunk, lines) => standsAt(lines, placeOf(hunk), texts(hunk.lines.filter(isNew)));

  /**
   * Not a file without a text of its own to write (a link, a submodule, one that is
   * gone), not two diffs in one, not a part of one, and no letters that could not be read.
   */
  function gitTextPossible(change, model) {
    if (!model || !model.hunks.length || model.clipped || model.submodule || model.link || model.several) return false;
    if (change.status === 'deleted' || change.worktreeStatus === 'D' || change.path.endsWith('/')) return false;
    if (model.readable === undefined) model.readable = !model.hunks.some((hunk) => hunk.lines.some((line) => line.text.includes('\ufffd')));
    return model.readable;
  }

  function gitOldText(model, text) {
    const lines = linesOf(text);
    const out = [];
    let from = 0;
    for (const hunk of model.hunks) {
      if (!stillThere(hunk, lines)) return null;
      const at = placeOf(hunk);
      for (let i = from; i < at; i += 1) out.push(lines[i]);
      out.push(...texts(hunk.lines.filter(isOld)));
      from = at + hunk.lines.filter(isNew).length;
    }
    for (let i = from; i < lines.length; i += 1) out.push(lines[i]);
    return joined(out);
  }

  function gitBlockOf(rows, { from, to }) {
    const lines = rows.slice(from, to).flatMap((row) => (row.kind === 'pair' ? [row.left, row.right] : [row.line])).filter(Boolean);
    return { dels: lines.filter((line) => line.kind === 'del'), adds: lines.filter((line) => line.kind === 'add'), hunk: lines[0].hunk };
  }

  /**
   * Not in a new file: nothing was there before. And not where line ends or a byte
   * order mark are a part of it: a save keeps those of the file, so they would stay.
   * A file that has no line end left would get "\n" for the "\r\n" it had.
   */
  function gitBlockPossible(change, model, { dels, adds, hunk }) {
    if (!gitTextPossible(change, model) || change.status === 'untracked' || change.status === 'added') return false;
    // Asked for each change of the hunk, and there can be thousands in one.
    if (hunk.mixedEnds === undefined) hunk.mixedEnds = hunk.lines.some((line) => line.cr !== hunk.lines[0].cr && !line.noEnd);
    if (hunk.mixedEnds) return false;
    if (dels.some((line) => line.cr) && !hunk.lines.some((line) => isNew(line) && !line.noEnd)) return false;
    const marked = (lines) => lines.some((line) => isFirst(line) && line.text.startsWith(BOM));
    return marked(dels) === marked(adds);
  }

  function gitTakeBlock({ dels, adds, hunk }, text) {
    const lines = linesOf(text);
    if (!stillThere(hunk, lines)) return null;
    const at = placeOf(hunk) + hunk.lines.slice(0, hunk.lines.indexOf(dels[0] || adds[0])).filter(isNew).length;
    const old = texts(dels);
    const taken = texts(adds);
    // What stands around it tells the place again, when it is put back.
    const back = { at, old, taken, before: lines.slice(Math.max(0, at - 3), at), after: lines.slice(at + taken.length, at + taken.length + 3) };
    lines.splice(at, taken.length, ...old);
    const left = joined(lines);
    return left === null ? null : { text: left, back };
  }

  /** At its line, or where the same lines have moved to, when that is one place only. */
  function gitPutBlock({ at, old, taken, before, after }, text) {
    const lines = linesOf(text);
    const wanted = [...before, ...old, ...after];
    let from = at - before.length;
    if (!wanted.length ? lines.length > 0 : !standsAt(lines, from, wanted)) {
      const places = [];
      if (wanted.length) for (let i = 0; i + wanted.length <= lines.length && places.length < 2; i += 1) if (standsAt(lines, i, wanted)) places.push(i);
      if (places.length !== 1) return null;
      from = places[0];
    }
    lines.splice(from + before.length, old.length, ...taken);
    return joined(lines);
  }

  const api = { gitTextPossible, gitOldText, gitBlockOf, gitBlockPossible, gitTakeBlock, gitPutBlock };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else Object.assign(root, api);
})(typeof window !== 'undefined' ? window : globalThis);
