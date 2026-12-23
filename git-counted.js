'use strict';
// git-counted.js: numbers between two commits, asked for once. What a commit has that another one
// does not have never changes, so as long as both are where they were git need not count again.
//
//   const counted = createCounted()
//   await counted(place, head, ids, count) → Map(id → number)
//
// count(ids) → [[id, number]] asks git, only for those that are not known. It may answer for other
// ids than it was asked for: a branch can move meanwhile. Two that want the same wait for one git.
// place: of git-place.js, or null when the numbers may not be kept (git-refs.js, isPlain).
// Commits that come to a repository that was cloned without its older ones do change a number: that is
// written in its file "shallow", which counts too.

const fsp = require('fs/promises');
const path = require('path');

const KEPT = 5000;

const stampOf = (file) => fsp.stat(file).then(({ mtimeMs, size, ino }) => `${mtimeMs}-${size}-${ino}`, () => '');

/** Another text once the history was cut off somewhere else. Commits that come to a clone without its older ones do that. */
const cutStamp = async ({ commonDir }) => (await Promise.all(['shallow', 'info/grafts'].map((name) => stampOf(path.join(commonDir, name))))).join('\n');

function createCounted() {
  const known = new Map();  // key → number
  const asking = new Map(); // key → the question that is on its way

  return async function counted(place, head, ids, count) {
    const wanted = [...new Set(ids)];
    if (!wanted.length) return new Map();
    if (!place) return new Map(await count(wanted));
    const stamp = await cutStamp(place);
    const before = [place.commonDir, stamp, head].join('\n');
    const keyOf = (id) => `${before}\n${id}`;
    const left = wanted.filter((id) => !known.has(keyOf(id)) && !asking.has(keyOf(id)));
    if (left.length) {
      const question = (async () => {
        const found = await count(left);
        if (known.size > KEPT) known.clear();
        // Commits that came or went while git counted: whose number this is nobody knows. "No such file" can come back.
        if (await cutStamp(place) === stamp) for (const [id, number] of found) known.set(keyOf(id), number);
        return new Map(found);
      })();
      for (const id of left) asking.set(keyOf(id), question);
      const over = () => { for (const id of left) asking.delete(keyOf(id)); };
      question.then(over, over);
    }
    // Taken now: what is known can be cleared before the last answer.
    const answers = await Promise.all(wanted.map((id) => [id, keyOf(id)]).map(([id, key]) => (known.has(key) ? [id, known.get(key)] : asking.get(key).then((found) => [id, found.get(id)]))));
    return new Map(answers.filter(([, number]) => number !== undefined));
  };
}

module.exports = { createCounted, cutStamp };
