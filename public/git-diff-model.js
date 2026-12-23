// git-diff-model.js: what a unified diff says, as data. No DOM.
//
//   parseGitDiff(text)            → { hunks, notes, added, removed, lines, chars, clipped, submodule, link, several }
//   gitDiffRows(model, split)     → { rows, changes } for one of the two layouts
//   gitDiffHash(text)             → a short text that is another one for another diff
//
// The numbers in a hunk's header say how many lines belong to it, so a removed
// line that reads "-- x" is not taken for the header of a file.
//
// A line is { kind: 'ctx'|'add'|'del', text, old, new, at, hunk, from, mate }:
//   old, new  its line numbers, null on the side it is not on
//   at        the line of the file as it is now that is there, or follows
//   from      where its text begins in hunk.oldText (del) or hunk.newText
//   mate      the line it replaced, or was replaced by

(function (root) {
  'use strict';

  const CLIPPED = '\n\n… diff truncated by Switchboard …\n'; // git.js
  const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/;
  const NO_TEXT = 'Binary file: there is no text to compare.';
  // Said by the badge, the name and the line numbers already.
  const SILENT = /^(diff --git |index |--- |\+\+\+ |similarity index |dissimilarity index |rename to |new file mode 100644|deleted file mode )/;

  function noteOf(line, before) {
    if (SILENT.test(line) || !line) return '';
    if (/^rename from /.test(line)) return `Renamed from ${line.slice(12)}`;
    if (/^old mode /.test(line)) return '';
    if (/^new mode /.test(line)) return `File mode ${(/^old mode (\d+)/.exec(before) || [])[1] || '?'} → ${line.slice(9)}`;
    if (line === 'new file mode 100755') return 'New file, executable';
    if (line === 'new file mode 120000') return 'New symbolic link';
    if (/^Binary files .* differ$/.test(line)) return NO_TEXT;
    return line;
  }

  function parseGitDiff(diff) {
    let text = String(diff || '');
    const clipped = text.endsWith(CLIPPED);
    if (clipped) {
      text = text.slice(0, -CLIPPED.length);
      text = text.slice(0, text.lastIndexOf('\n') + 1); // the last line may be a part of one
    }
    const model = { hunks: [], notes: [], added: 0, removed: 0, lines: 0, chars: text.length, clipped, submodule: false, link: false, several: false };
    const source = text.split('\n');
    if (source.at(-1) === '') source.pop();
    let hunk = null;
    let left = 0;   // lines the hunk still has on the old side, and on the new one
    let right = 0;
    let last = null;
    for (let i = 0; i < source.length; i += 1) {
      let line = source[i];
      const sign = line[0];
      if (hunk && (left > 0 || right > 0) && (sign === ' ' || sign === '+' || sign === '-' || line === '')) {
        line = line.slice(1);
        const cr = line.endsWith('\r');
        if (cr) line = line.slice(0, -1);
        const entry = { kind: sign === '+' ? 'add' : sign === '-' ? 'del' : 'ctx', text: line, old: null, new: null, at: 0, hunk, from: 0, mate: null, cr, noEnd: false };
        if (entry.kind !== 'add') { entry.old = hunk.oldNext; hunk.oldNext += 1; left -= 1; }
        entry.at = Math.max(1, hunk.newNext);
        if (entry.kind !== 'del') { entry.new = hunk.newNext; hunk.newNext += 1; right -= 1; }
        if (entry.kind === 'add') model.added += 1;
        if (entry.kind === 'del') model.removed += 1;
        // Where its text begins on each side; an unchanged line is on both.
        entry.from = entry.kind === 'del' ? hunk.oldLength : hunk.newLength;
        if (entry.kind !== 'add') hunk.oldLength += line.length + 1;
        if (entry.kind !== 'del') hunk.newLength += line.length + 1;
        hunk.lines.push(entry);
        model.lines += 1;
        last = entry;
        continue;
      }
      if (sign === '\\') { if (last) last.noEnd = true; continue; }
      const head = HUNK.exec(line);
      if (head) {
        left = head[2] === undefined ? 1 : Number(head[2]);
        right = head[4] === undefined ? 1 : Number(head[4]);
        hunk = { header: line, about: head[5], oldNext: Number(head[1]), newNext: Number(head[3]), oldLength: 0, newLength: 0, lines: [] };
        model.hunks.push(hunk);
        last = null;
        continue;
      }
      // Without a commit there are two diffs of the file: the staged one first.
      if (line.startsWith('diff --git ') && model.hunks.length) {
        model.several = true;
        model.notes.push('Staged changes first, then those that are not staged.');
      }
      if (/^(index .*|(new|old|deleted)( file)? mode) 120000$/.test(line)) model.link = true;
      if (/^(index .*|new file mode|deleted file mode) 160000$/.test(line)) model.submodule = true;
      hunk = null;
      last = null;
      const note = noteOf(line, source[i - 1] || '');
      if (note) model.notes.push(note);
    }
    // What this does not know (a diff with two parents) is shown as it came.
    if (model.notes.length > 200) model.notes = [...model.notes.slice(0, 200), '…'];
    for (const each of model.hunks) pairLines(each);
    return model;
  }

  /** In a run of changed lines the first removed one goes with the first added one, and so on. */
  function pairLines(hunk) {
    for (const { dels, adds } of runsOf(hunk.lines)) {
      for (let i = 0; i < Math.min(dels.length, adds.length); i += 1) {
        dels[i].mate = adds[i];
        adds[i].mate = dels[i];
      }
    }
  }

  function runsOf(lines) {
    const runs = [];
    let run = null;
    for (const line of lines) {
      if (line.kind === 'ctx') { run = null; continue; }
      if (!run) runs.push(run = { dels: [], adds: [] });
      (line.kind === 'del' ? run.dels : run.adds).push(line);
    }
    return runs;
  }

  /**
   * rows: { kind: 'hunk', hunk } | { kind: 'ctx'|'add'|'del', line }, and when
   * split, for changed lines, { kind: 'pair', left, right } with null for none.
   * changes: { from, to, line }, the rows of each run and where it begins.
   */
  function gitDiffRows(model, split) {
    const rows = [];
    const changes = [];
    for (const hunk of model.hunks) {
      rows.push({ kind: 'hunk', hunk });
      let dels = [];
      let adds = [];
      const flush = () => {
        if (!dels.length && !adds.length) return;
        const from = rows.length;
        if (split) {
          for (let i = 0; i < Math.max(dels.length, adds.length); i += 1) rows.push({ kind: 'pair', left: dels[i] || null, right: adds[i] || null });
        } else {
          for (const line of dels) rows.push({ kind: 'del', line });
          for (const line of adds) rows.push({ kind: 'add', line });
        }
        changes.push({ from, to: rows.length, line: (adds[0] || dels[0]).at });
        dels = [];
        adds = [];
      };
      for (const line of hunk.lines) {
        if (line.kind === 'del') dels.push(line);
        else if (line.kind === 'add') adds.push(line);
        else { flush(); rows.push({ kind: 'ctx', line }); }
      }
      flush();
    }
    return { rows, changes };
  }

  /** The text of one side of a hunk, for the colors. As long as the lines say. */
  function gitHunkText(hunk, side) {
    const not = side === 'old' ? 'add' : 'del';
    let text = '';
    // A \r inside a line would count as the end of it.
    for (const line of hunk.lines) if (line.kind !== not) text += line.text.replace(/\r/g, ' ') + '\n';
    return text;
  }

  /** 53 bits (cyrb53) and the length: enough to tell two states of one file apart. */
  function gitDiffHash(text) {
    let a = 0xdeadbeef;
    let b = 0x41c6ce57;
    for (let i = 0; i < text.length; i += 1) {
      const code = text.charCodeAt(i);
      a = Math.imul(a ^ code, 2654435761);
      b = Math.imul(b ^ code, 1597334677);
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return `${(4294967296 * (2097151 & b) + (a >>> 0)).toString(36)}-${text.length}`;
  }

  const api = { parseGitDiff, gitDiffRows, gitHunkText, gitDiffHash, GIT_NO_TEXT: NO_TEXT };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else Object.assign(root, api);
})(typeof window !== 'undefined' ? window : globalThis);
