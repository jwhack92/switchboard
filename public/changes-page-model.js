// changes-page-model.js: what the page Changes (changes-page.js) shows, worked out without a page.
(function (root) {
  const FIRST_FILES = 8; // of a folder; the rest are behind "more"

  /**
   * The new list with those that were there before in their old order, and what is new after them: nothing on screen
   * changes its place while somebody looks at it. Each list is in the order it should have.
   */
  function keepOrder(before, now, keyOf) {
    const place = new Map(before.map((one, i) => [keyOf(one), i]));
    const known = now.filter((one) => place.has(keyOf(one))).sort((a, b) => place.get(keyOf(a)) - place.get(keyOf(b)));
    return [...known, ...now.filter((one) => !place.has(keyOf(one)))];
  }

  const newestFirst = (rows) => [...rows].sort((a, b) => b.ms - a.ms || (a.path < b.path ? -1 : 1));

  /** The rows with this one in place of the one of its folder. keeps: the order on screen stays. A folder without changes goes, unless it is `open`. */
  function withRow(rows, row, { keeps, open = null } = {}) {
    const old = rows.find((one) => one.path === row.path);
    const rest = rows.filter((one) => one !== old);
    if (!row.count && (!old || row.path !== open)) return rest;
    const files = old && keeps ? keepOrder(old.files, row.files, (file) => file.path) : row.files;
    const next = { ...row, files, by: old?.by || new Map() };
    if (!keeps) return newestFirst([...rest, next]);
    return old ? rows.map((one) => (one === old ? next : one)) : [...rest, next];
  }

  /** Whether two rows have the same files in the same state. Of a long list only the first ones are told: then the count has to do. */
  function isSameList(a, b) {
    if (!a || !b || a.count !== b.count) return false;
    if (a.files.length !== b.files.length) return true;
    const states = new Map(a.files.map((file) => [file.path, file.status]));
    return b.files.every((file) => states.get(file.path) === file.status);
  }

  /** What git said in the Changes view of this folder, for its row in the list: the files have no times there. */
  function rowFrom(row, changes, now) {
    const times = new Map(row.files.map((file) => [file.path, file.ms]));
    const files = changes.map(({ path, oldPath, status }) => ({ path, oldPath: oldPath || null, status, ms: times.get(path) || now }));
    files.sort((a, b) => b.ms - a.ms || (a.path < b.path ? -1 : 1));
    return { ...row, count: files.length, ms: Math.max(0, ...files.map((file) => file.ms)), files };
  }

  const parts = (path) => String(path).split(/[\\/]/).filter(Boolean);

  /** path → its name in the list: the last part, and when two have the same, with the nearest folder above it in which they differ. */
  function namesOf(rows) {
    const all = rows.map(({ path }) => ({ path, parts: parts(path) }));
    const endOf = (one, count) => one.parts.slice(-count).join('/') || one.path;
    const isAlone = (one, nameOf) => all.every((other) => other === one || nameOf(other) !== nameOf(one));
    const count = new Map();
    for (const one of all) {
      let most = 1;
      while (most < one.parts.length && !isAlone(one, (other) => endOf(other, most))) most += 1;
      count.set(one, most);
    }
    const short = (one) => (count.get(one) < 3 ? endOf(one, count.get(one)) : `${one.parts.at(-count.get(one))}/…/${one.parts.at(-1)}`);
    return new Map(all.map((one) => [one.path, isAlone(one, short) ? short(one) : endOf(one, count.get(one))]));
  }

  /** { name, folder } of a file as git writes it. A folder that is not in the repository ends with a stroke. */
  function placeOf(path) {
    const all = parts(path);
    const name = all.pop() || path;
    return { name: /[\\/]$/.test(path) ? `${name}/` : name, folder: all.join('/') };
  }

  /**
   * The rows a search leaves: every word is in the folder, its branch, or the file and who changed it. A folder that is
   * meant itself keeps all its files.
   */
  function found(rows, query, nameOf) {
    const words = String(query || '').toLowerCase().replace(/\\/g, '/').split(/\s+/).filter(Boolean);
    if (!words.length) return rows;
    return rows.flatMap((row) => {
      const around = `${row.path}\n${row.branch}`.toLowerCase().replace(/\\/g, '/');
      const left = words.filter((word) => !around.includes(word));
      if (!left.length) return [row];
      const files = row.files.filter((file) => {
        const id = row.by.get(file.path);
        const text = `${file.path}\n${id ? nameOf(id) : ''}`.toLowerCase();
        return left.every((word) => text.includes(word));
      });
      return files.length ? [{ ...row, files, total: row.count }] : [];
    });
  }

  const filesText = (count) => `${count} ${count === 1 ? 'file' : 'files'}`;

  /** Whose changes are on top when the page opens: the folder that was open, else the one changed last. */
  const firstOf = (rows, last) => rows.find((row) => row.path === last) || rows[0] || null;

  const api = { FIRST_FILES, keepOrder, withRow, isSameList, rowFrom, namesOf, placeOf, found, filesText, firstOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ChangesPageModel = api;
})(typeof window !== 'undefined' ? window : globalThis);
