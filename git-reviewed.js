// git-reviewed.js: which changed files the user has marked as reviewed in the
// Git tab. Kept here in main so that every window shows the same marks, and
// only in memory: they are gone when the app ends.
//
// A mark is { hash, key }. `hash` is of the diff the user has seen, and `key`
// says which state of the file that was (git-stamps.js). The page makes both and
// takes the mark off when the diff is another one.

const MAX_FILES = 5_000; // per folder

const marks = new Map(); // folder path → Map(file path → mark)

/** [[path, mark]] for the files that are still changed. The other marks go. */
function of(folderPath, changes) {
  const files = marks.get(folderPath);
  if (!files) return [];
  const listed = new Set(changes.map(change => change.path));
  for (const file of files.keys()) if (!listed.has(file)) files.delete(file);
  return [...files];
}

/** mark: { hash, key }, or null to take it off. */
function set(folderPath, filePath, mark) {
  if (typeof filePath !== 'string' || !filePath || filePath.length > 4096) throw new Error('This is not a file path');
  if (!marks.has(folderPath)) marks.set(folderPath, new Map());
  const files = marks.get(folderPath);
  if (!mark) { files.delete(filePath); return; }
  const { hash, key } = mark;
  if (typeof hash !== 'string' || hash.length > 100) throw new Error('This is not a mark');
  if (!files.has(filePath) && files.size >= MAX_FILES) throw new Error(`No more than ${MAX_FILES} files can be marked`);
  files.set(filePath, { hash, key: typeof key === 'string' && key.length <= 10_000 ? key : null });
}

module.exports = { of, set };
