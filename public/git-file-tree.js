// git-file-tree.js: the changed files of the Changes view as a tree of folders,
// and the arrow keys in the list of files, whatever its groups are.
//
//   gitFileTree(changes)            → the tree, as data
//   gitTreeOrder(nodes)             → its changes from top to bottom
//   paintGitFileTree(list, changes, { rowOf, closed, onFold })
//   gitListKey(e, list)             a key that was pressed in the list
//   gitHoldList(list)               keeps what is in sight there when the list is written anew
//
// A folder that has nothing but one folder in it stands in one line with it. One
// that is closed says how many files changed below it. Which are closed is kept
// for each repository as long as the window lives (gitClosedFolders).
//
// Names come from the repository: they are only ever set as text.

const GIT_TREE_STEP_PX = 14;
const GIT_TREE_DEEPEST = 12; // further in, a row would have no room for its name

const gitClosedFolders = new Map(); // path of the repository → Set of folders

function gitClosedIn(repoPath) {
  if (!gitClosedFolders.has(repoPath)) gitClosedFolders.set(repoPath, new Set());
  return gitClosedFolders.get(repoPath);
}

const gitNameOrder = new Intl.Collator(undefined, { numeric: true });

/**
 * [{ folder, name, count, children }] and [{ change, name }], the folders first.
 * folder: its path without a "/" at the end. name: what its line says, "a/b" for
 * two in one.
 */
function gitFileTree(changes) {
  const top = { folders: new Map(), files: [] };
  for (const change of changes) {
    // A repository inside this one is listed as "path/".
    const parts = change.path.split('/');
    const last = parts.pop() || `${parts.pop()}/`;
    let at = top;
    for (const part of parts) {
      if (!at.folders.has(part)) at.folders.set(part, { folders: new Map(), files: [] });
      at = at.folders.get(part);
    }
    at.files.push({ change, name: last });
  }
  const byName = (a, b) => gitNameOrder.compare(a.name, b.name) || (a.name < b.name ? -1 : 1);
  const nodesOf = ({ folders, files }, above) => {
    const inside = [...folders].map(([first, start]) => {
      let [name, at] = [first, start];
      while (!at.files.length && at.folders.size === 1) {
        const [[next, only]] = at.folders;
        name += `/${next}`;
        at = only;
      }
      const folder = above + name;
      const children = nodesOf(at, `${folder}/`);
      return { folder, name, children, count: children.reduce((sum, node) => sum + (node.change ? 1 : node.count), 0) };
    });
    return [...inside.sort(byName), ...files.sort(byName)];
  };
  return nodesOf(top, '');
}

const gitTreeOrder = (nodes) => nodes.flatMap((node) => (node.change ? [node.change] : gitTreeOrder(node.children)));

/** The closed folder that a file is out of sight in, or null. The outermost one. */
function gitFolderHiding(path, closed) {
  for (let at = path.indexOf('/'); at > 0; at = path.indexOf('/', at + 1)) if (closed.has(path.slice(0, at))) return path.slice(0, at);
  return null;
}

/**
 * rowOf(change, { name }): the element for a file. closed: Set of the folders
 * that are closed. onFold(folder, close): a folder was clicked.
 */
function paintGitFileTree(list, changes, { rowOf, closed, onFold }) {
  const made = [];
  const paint = (nodes, depth) => {
    for (const node of nodes) {
      let el;
      if (node.change) el = rowOf(node.change, { name: node.name });
      else {
        const isClosed = closed.has(node.folder);
        el = gitFolderRow(node, isClosed);
        el.onclick = () => onFold(node.folder, !isClosed);
      }
      el.style.setProperty('--git-tree-px', `${Math.min(depth, GIT_TREE_DEEPEST) * GIT_TREE_STEP_PX}px`);
      made.push(el);
      if (node.children && !closed.has(node.folder)) paint(node.children, depth + 1);
    }
  };
  paint(gitFileTree(changes), 0);
  list.replaceChildren(...made);
}

function gitFolderRow({ folder, name, count }, isClosed) {
  const row = document.createElement('button');
  row.type = 'button';
  row.className = 'git-folder-row';
  row._folder = folder;
  row.title = folder;
  row.setAttribute('aria-expanded', String(!isClosed));
  const files = `${count} changed ${count === 1 ? 'file' : 'files'}`;
  row.setAttribute('aria-label', `${name}, ${files}`);
  const part = (className, text) => {
    const el = document.createElement('span');
    el.className = className;
    el.textContent = text;
    row.append(el);
    return el;
  };
  part('git-folder-arrow', '▾');
  part('git-folder-name mono', name);
  if (isClosed) part('git-folder-count', String(count)).title = files;
  return row;
}

/**
 * Up, Down, Home and End go through the files and folders of the list, Right
 * opens a folder, Left closes it or goes to the one a file is in. True when the
 * key was for it.
 */
function gitListKey(e, list) {
  if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return false;
  const row = e.target.closest?.('.git-file-row, .git-folder-row');
  if (!row || !list.contains(row)) return false;
  const rows = [...list.querySelectorAll('.git-file-row, .git-folder-row')];
  const at = rows.indexOf(row);
  const isOpen = row.getAttribute('aria-expanded') === 'true';
  const go = (to) => {
    const next = rows[Math.max(0, Math.min(rows.length - 1, to))];
    next.focus({ preventScroll: true });
    gitShowInList(list, next);
  };
  const open = () => { if (row._folder && !isOpen) row.click(); else if (row._folder) go(at + 1); };
  const close = () => {
    if (row._folder && isOpen) { row.click(); return; }
    const inside = row._folder || row._path;
    const above = rows.findLastIndex((other, i) => i < at && other._folder && inside.startsWith(`${other._folder}/`));
    if (above >= 0) go(above);
  };
  const act = {
    ArrowUp: () => go(at - 1),
    ArrowDown: () => go(at + 1),
    Home: () => go(0),
    End: () => go(rows.length - 1),
    ArrowRight: () => open(),
    ArrowLeft: () => close(),
  }[e.key];
  if (!act) return false;
  act();
  return true;
}

/** Scrolls the list alone: scrollIntoView would move the page too. */
function gitShowInList(list, row) {
  const [box, frame] = [row.getBoundingClientRect(), list.getBoundingClientRect()];
  if (box.top < frame.top) list.scrollTop += box.top - frame.top;
  else if (box.bottom > frame.bottom) list.scrollTop += box.bottom - frame.bottom;
}

/**
 * Call it before the list is written anew, and its answer after it: the row that
 * has the keyboard, or else the first one in sight, stays at its height. Files
 * above it can have come or gone. When it is gone itself, the next one that is there.
 */
function gitHoldList(list) {
  const { scrollTop } = list;
  const frame = list.getBoundingClientRect();
  if (!frame.height || !scrollTop) return () => { list.scrollTop = scrollTop; };
  const nameOf = (row) => row._folder ? `${row._folder}/` : row._path; // a repository inside is listed as "path/", and is no folder here
  const rows = [...list.querySelectorAll('.git-file-row, .git-folder-row')];
  let [low, high] = [0, rows.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (rows[middle].getBoundingClientRect().bottom > frame.top + 1) high = middle; else low = middle + 1;
  }
  const focused = rows.indexOf(document.activeElement?.closest?.('.git-file-line')?.firstChild || document.activeElement);
  if (focused > low && rows[focused].getBoundingClientRect().top < frame.bottom) low = focused;
  const below = rows.slice(low).map(nameOf);
  const height = low < rows.length ? rows[low].getBoundingClientRect().top - frame.top : 0;
  return () => {
    list.scrollTop = scrollTop;
    const now = new Map([...list.querySelectorAll('.git-file-row, .git-folder-row')].map((row) => [nameOf(row), row]));
    const name = below.find((one) => now.has(one));
    if (name === undefined) return;
    // Twice: rows that come into sight get their own height.
    for (let i = 0; i < 2; i += 1) list.scrollTop += now.get(name).getBoundingClientRect().top - list.getBoundingClientRect().top - height;
  };
}

if (typeof module !== 'undefined' && module.exports) module.exports = { gitFileTree, gitTreeOrder, gitFolderHiding, gitListKey, gitHoldList };
