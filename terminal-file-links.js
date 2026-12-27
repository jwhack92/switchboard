// Validates the file references the renderer finds in terminal output, so a
// click can open a real file. The renderer only pattern-matches text; nothing
// is treated as a file until this module has parsed it and seen it on disk.
//
// Three rules hold the whole design together:
//
//   1. Absolute paths, `~` paths, `file:` URLs and a short list of editor URIs
//      name one file. A relative name is looked up only in the folders the main
//      process works out for the session (session-folders.js) and in an index of
//      the session's trees (file-name-index.js), never the process cwd. Where
//      that is not certain — two matches, a search that stopped early, a guess —
//      the answer is a list to choose from, because opening an unrelated file
//      that looks right is worse than asking.
//   2. A reference is a path to stat, never a string for a shell to run. The
//      main process resolves it and hands a plain path back; the URI itself
//      never reaches an external opener or a command line.
//   3. Nothing on a network is touched: no UNC path or folder, ever.
//
// Harness-neutral: nothing here reads a session, a harness id or a project
// root — `resolveFileReferences` takes strings and folders and returns targets.

const os = require('node:os');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const folderAccess = require('./folder-access');

const EDITOR_SCHEMES = new Set(['vscode:', 'vscode-insiders:', 'cursor:', 'windsurf:']);
const MAX_REFERENCES = 32;
const MAX_RELATIVE_LENGTH = 1024;
const MAX_CHOICES = 20;
const MAX_STATS_IN_FLIGHT = 16;
const MAX_INDEX_MATCHES = 40;
const MAX_INDEXED_WORKTREES = 2;
const MAX_PLACES = 12; // named beside a name, as public/reference-shapes.js has it
const NOT_INDEXED = { found: [], unseen: 0 };
const TIMED_OUT = Symbol('timed out');
// `and/or` has the shape of a path, and is far more often two words.
const FILE_NAME = /.\.[\w-]+$|^\.\w|^(?:README|LICENSE|Makefile|Dockerfile|CHANGELOG)$/;

/** Split a trailing `:line[:col][-end[:col]]` or `#Lline[Ccol][-Lend]` citation
 *  off a reference. */
function splitFileLocation(value) {
  const match = value.match(/(?::(\d+)(?::(\d+))?(?:-(\d+)(?::\d+)?)?|#L(\d+)(?:C(\d+))?(?:-L?(\d+)(?:C\d+)?)?)$/i);
  if (!match) return { path: value };
  const line = Number(match[1] || match[4]);
  const column = Number(match[2] || match[5] || 1);
  if (!Number.isSafeInteger(line) || !Number.isSafeInteger(column) || line < 1 || column < 1) return { path: value };
  const endLine = Number(match[3] || match[6] || 0);
  return { path: value.slice(0, match.index), line, column,
    ...(Number.isSafeInteger(endLine) && endLine >= line ? { endLine } : {}) };
}

function locationOf({ line, column, endLine }) {
  return line ? { line, column, ...(endLine ? { endLine } : {}) } : {};
}

/** Parse only local files and known editor URIs; no URI ever reaches a command line.
 *  Returns the candidate targets to try, most literal first, or [] for
 *  anything that is not an absolute local file reference. */
function parseTerminalFileReference(reference, { platform = process.platform, home = os.homedir(), hostname = os.hostname() } = {}) {
  if (typeof reference !== 'string' || !reference || reference.length > 4096 || /[\x00-\x1f\x7f]/.test(reference)) return [];
  const paths = platform === 'win32' ? path.win32 : path.posix;
  let value = reference;
  let uriLocation = {};
  const scheme = value.match(/^([a-z][a-z\d+.-]*:)/i)?.[1].toLowerCase();
  // A drive letter is a path, not a URI scheme.
  if (scheme && !/^[a-z]:[/\\]/i.test(value)) {
    if (scheme !== 'file:' && !EDITOR_SCHEMES.has(scheme)) return [];
    let url;
    try { url = new URL(value); } catch { return []; }
    if (url.username || url.password || url.port) return [];
    uriLocation = locationOf(splitFileLocation(url.hash));
    if (url.search) return [];
    url.hash = '';
    try {
      if (scheme === 'file:') {
        if (!/^file:\/\/[^/\\]*\//i.test(reference)) return [];
        // `ls --hyperlink` and gcc write the name of the computer. Another one's file is not here.
        if (url.hostname && url.hostname !== 'localhost' && url.hostname !== hostname.toLowerCase()) return [];
        url.hostname = '';
        // The `windows` option only matters when a caller overrides `platform`
        // (the cross-platform tests); in the app it equals the default.
        value = fileURLToPath(url, { windows: platform === 'win32' });
      } else {
        if (url.hostname !== 'file') return [];
        value = decodeURIComponent(url.pathname);
        if (platform === 'win32') value = value.replace(/^\/([a-z]:[/\\])/i, '$1');
      }
    } catch { return []; }
  }
  if (/[\x00-\x1f\x7f]/.test(value) || /^[/\\]{2}/.test(value)) return [];
  if (value.startsWith('~/') || (platform === 'win32' && value.startsWith('~\\'))) value = paths.join(home, value.slice(2));
  // Git Bash writes C:\work as /c/work (file-identity.js too).
  if (platform === 'win32') value = value.replace(/^\/([a-z])(?=\/)/i, '$1:');
  const location = splitFileLocation(value);
  // Prefer an existing literal filename, e.g. "notes#L10", over interpreting
  // its suffix as a location. The second candidate handles actual citations.
  const candidates = [{ path: value }, ...(location.path !== value ? [location] : [])];
  return candidates.flatMap(candidate => {
    if (!candidate.path) return [];
    if (platform !== 'win32' && /^[a-z]:[/\\]/i.test(candidate.path)) return [];
    if (platform === 'win32' && /^[a-z]:[^/\\]/i.test(candidate.path)) return [];
    if (!paths.isAbsolute(candidate.path)) return [];
    if (platform === 'win32' && !/^[a-z]:[/\\]/i.test(candidate.path)) return [];
    const filePath = paths.normalize(candidate.path);
    // UNC: a terminal link must not make the app reach onto the network.
    if (/^[/\\]{2}/.test(filePath)) return [];
    return [{ filePath, ...locationOf(candidate), ...uriLocation }];
  });
}

// Not rooted, not a flag, not a home path and not a URI (which also covers a
// drive-relative `C:x`).
function isRelativeName(value, windows) {
  return !!value && !/^[-~/]/.test(value) && !/^\\\\/.test(value) && !(windows && value.startsWith('\\'))
    && !/^[a-z][a-z\d+.-]*:/i.test(value);
}

/** The ways to read a relative reference, in the order to try them: as written,
 *  without its location, without a leading `@`, without a diff's `a/` or `b/`.
 *  Each is `{ relative, kind, line?, column?, endLine? }`; kind is `explicit`
 *  (`./x`, `../x`), `path` (has a separator) or `name`. [] for anything else. */
function parseRelativeReference(reference, { platform = process.platform } = {}) {
  if (typeof reference !== 'string' || !reference || reference.length > MAX_RELATIVE_LENGTH) return [];
  if (/[\x00-\x1f\x7f*?"<>|]/.test(reference)) return [];
  const windows = platform === 'win32';
  const location = splitFileLocation(reference);
  // On win32 a colon left in the name is an NTFS stream (`a.txt:stream`).
  if (!isRelativeName(location.path, windows) || (windows && location.path.includes(':'))) return [];
  const separator = windows ? /[\\/]/ : /\//;
  const explicit = windows ? /^\.\.?[\\/]/ : /^\.\.?\//;
  const forms = [];
  const add = (relative, at = {}) => {
    if (forms.some(form => form.relative === relative && form.line === at.line)) return;
    const kind = explicit.test(relative) ? 'explicit' : separator.test(relative) ? 'path' : 'name';
    forms.push({ relative, kind, ...locationOf(at) });
  };
  if (!(windows && reference.includes(':'))) add(reference);
  add(location.path, location);
  const unmentioned = location.path.replace(/^@/, '');
  const undiffed = unmentioned.replace(windows ? /^[ab][\\/]/ : /^[ab]\//, '');
  for (const stripped of [unmentioned, undiffed]) {
    if (isRelativeName(stripped, windows)) add(stripped, location);
  }
  // Written on Windows and read elsewhere, and an accent as two characters.
  if (!windows && undiffed.includes('\\')) add(undiffed.replace(/\\/g, '/'), location);
  if (undiffed.normalize('NFC') !== undiffed) add(undiffed.normalize('NFC'), location);
  return forms;
}

/** An absolute folder on this machine: no UNC, no `\\?\`, and on win32 a drive letter. */
function isLocalFolder(folder, platform = process.platform) {
  if (typeof folder !== 'string' || /[\x00-\x1f\x7f]/.test(folder) || /^[/\\]{2}/.test(folder)) return false;
  return platform === 'win32' ? /^[a-z]:[/\\]/i.test(folder) : folder.startsWith('/');
}

/** Whether any of these is looked up in folders: an absolute reference is not. */
function needsFolders(references, context, options) {
  if (!Array.isArray(references)) return false;
  return context?.mode === 'link' || references.some(reference => !parseTerminalFileReference(reference, options).length);
}

// The disk as one call sees it: a limit on stats in flight and one deadline for
// everything. A stat that hangs (a dead mapped drive) is abandoned, not waited
// for, and nothing new starts after the deadline.
function boundedDisk({ stat, realpath, deadlineMs }) {
  let expired = false;
  let active = 0;
  let timer;
  const waiting = [];
  const deadline = new Promise(resolve => {
    timer = setTimeout(() => { expired = true; resolve(TIMED_OUT); }, deadlineMs);
  });
  const within = work => Promise.race([Promise.resolve().then(work), deadline]);
  return {
    // TIMED_OUT instead of the result, and `work` is not started when it is late.
    soon: work => (expired ? Promise.resolve(TIMED_OUT) : within(work)),
    // 'file', 'folder', null for neither, or TIMED_OUT.
    async kindOf(file) {
      if (active < MAX_STATS_IN_FLIGHT) active++;
      else await new Promise(resolve => waiting.push(resolve));
      try {
        if (expired) return TIMED_OUT;
        const found = await within(() => stat(file));
        if (found === TIMED_OUT) return TIMED_OUT;
        // A socket or a device is nothing to open.
        return found.isFile() ? 'file' : found.isDirectory?.() ? 'folder' : null;
      } catch (err) {
        // Its drive does not answer: that is not "no such file".
        return err.code === 'NOT_REACHABLE' ? TIMED_OUT : null;
      } finally {
        const next = waiting.shift();
        if (next) next(); else active--;
      }
    },
    async realPath(file) {
      try {
        const real = await within(() => realpath(file));
        return real === TIMED_OUT ? file : real;
      } catch { return file; }
    },
    stop() { clearTimeout(timer); },
  };
}

/**
 * Resolve a batch of references against disk. The result has the same length as
 * the input (or is [] for a bad batch). An entry is:
 *   null                                       nothing found
 *   { filePath, line?, column?, endLine? }     the one file meant
 *   { filePath, directory: true }              a folder; a file of the name wins
 *   { choices: [{ filePath, label, ... }], more?, partial?, guessed?, worktrees?, beside? }
 * A search that stopped early and found nothing answers `choices: []` with
 * `partial`: null is only for a name that is not there.
 *
 * `bases` and `guesses` are folders, as strings or `{ path, label }`. `fromDir`
 * and `rootDir` matter for `mode: 'link'`: a Markdown link means "beside this
 * file", and a leading `/` means the repository root. `names` looks a file name
 * up under `indexRoots` (file-name-index.js). `worktrees` are the other worktrees
 * of the session's repository, the last used first: what only they have is asked
 * about (`worktrees: true`), as it is another version of the project, and so is
 * a file of the folder beside the project (`beside: true`). `incomplete`: a folder could not be
 * looked up in time, so what the others hold may not be all there is.
 *
 * `near` and `around` are paths, as text, that stand beside the references
 * ("REPORT.md and PLAN.md, both in C:\\work"); a file stands for its folder. A bare
 * name that lies in one of `near` is that file, whatever else has the name. Those of
 * `around` stand further off and count only when nothing else gives one certain file.
 * A file of the session's own folders counts last: in "public/app.js and main.js" the
 * second is not said to lie beside the first.
 */
async function resolveFileReferences(references, {
  bases, guesses, fromDir, rootDir, mode, names, indexRoots, worktrees, near, around, incomplete = false, platform = process.platform, home = os.homedir(),
  deadlineMs = 1500, stat = folderAccess.fsp.stat, realpath = folderAccess.fsp.realpath,
} = {}) {
  if (!Array.isArray(references) || references.length > MAX_REFERENCES) return [];
  const paths = platform === 'win32' ? path.win32 : path.posix;
  const folders = list => (Array.isArray(list) ? list : []).flatMap(item => {
    const folder = typeof item === 'string' ? item : item?.path;
    return isLocalFolder(folder, platform) ? [{ path: folder, label: item?.label || folder }] : [];
  });
  const baseFolders = folders(bases);
  const guessFolders = folders(guesses);
  const link = mode === 'link';
  const from = link ? folders([fromDir]) : [];
  const root = link ? folders([rootDir]) : [];
  const indexed = names ? folders(indexRoots) : [];
  const otherTrees = folders(worktrees);
  const separator = platform === 'win32' ? /[\\/]/ : /\//;
  const disk = boundedDisk({ stat, realpath, deadlineMs });

  // Each place is looked at once for the whole call, and only when a name asks.
  const isOfSession = file => [...baseFolders, ...indexed].some(({ path: folder }) => {
    const relative = paths.relative(folder, file);
    return !relative.startsWith('..') && !paths.isAbsolute(relative);
  });
  const placeOf = async file => {
    const kind = paths.dirname(file) === file || /^[/\\]{2}/.test(file) ? null : await disk.kindOf(file);
    if (kind === 'folder') return { path: file, isSure: true };
    return kind === 'file' ? { path: paths.dirname(file), isSure: !isOfSession(file) } : null;
  };
  async function folderNamed(place) {
    const full = parseTerminalFileReference(place, { platform, home }).map(candidate => candidate.filePath);
    const wanted = full.length ? full
      : parseRelativeReference(place, { platform }).flatMap(form => baseFolders.map(folder => paths.resolve(folder.path, form.relative)));
    for (const file of wanted) {
      const found = await placeOf(file);
      if (found) return found;
    }
    return null;
  }
  const foldersNamed = list => {
    let asked;
    return () => (asked ||= Promise.all((Array.isArray(list) ? list : []).slice(0, MAX_PLACES).map(folderNamed))
      .then(found => found.filter(Boolean).map(folder => ({ ...folder, label: 'Named beside it' }))));
  };
  const nearFolders = foldersNamed(near);
  const aroundFolders = foldersNamed(around);

  async function resolveOne(reference) {
    if (typeof reference !== 'string') return null;
    let partial = false;
    const kindOf = async file => {
      // The root of a disk is a lone `/` in a text far more often than a folder to look at.
      if (paths.dirname(file) === file) return null;
      const found = await disk.kindOf(file);
      if (found === TIMED_OUT) partial = true;
      return found === TIMED_OUT ? null : found;
    };
    const exists = async file => await kindOf(file) === 'file';
    const inFolders = async (form, list) => {
      const found = (await Promise.all(list.map(async folder => {
        const filePath = paths.resolve(folder.path, form.relative);
        const kind = /^[/\\]{2}/.test(filePath) ? null : await kindOf(filePath);
        if (!kind) return null;
        return { filePath, label: folder.label, ...(kind === 'folder' ? { directory: true } : locationOf(form)) };
      }))).filter(Boolean);
      const files = found.filter(target => !target.directory);
      return files.length ? files : found;
    };
    const firstForm = async (forms, list) => {
      for (const form of forms) {
        const found = await inFolders(form, list);
        if (found.length) return found;
      }
      return [];
    };
    // Each match is stat'ed: the index may be some seconds behind the disk.
    const inIndex = async (form, name, suffix, trees = indexed) => {
      if (!trees.length) return NOT_INDEXED;
      let result;
      try {
        result = await disk.soon(() => names.lookup(trees.map(folder => folder.path), name,
          { suffix, limit: MAX_INDEX_MATCHES }));
      } catch {}
      if (!result || result === TIMED_OUT || result.partial) partial = true;
      if (!result?.matches) return NOT_INDEXED;
      const found = await Promise.all(result.matches.map(async match => {
        const folder = trees.find(item => item.path === match.root);
        const filePath = folder && paths.resolve(folder.path, match.relative);
        if (!filePath || /^[/\\]{2}/.test(filePath) || !await exists(filePath)) return null;
        return { filePath, label: folder.label, ...locationOf(form) };
      }));
      return { found: found.filter(Boolean), unseen: result.total - result.matches.length };
    };
    const answer = async (found, guessed = false, unseen = 0, worktrees = false, beside = false) => {
      let unique = found;
      if (found.length > 1) {
        const real = await Promise.all(found.map(async target => {
          const resolved = await disk.realPath(target.filePath);
          return platform === 'win32' ? resolved.toLowerCase() : resolved;
        }));
        unique = found.filter((_target, index) => real.indexOf(real[index]) === index);
      }
      if (!unique.length) return partial ? { choices: [], partial: true } : null;
      if (unique.length === 1 && !partial && !guessed && !unseen && !worktrees && !beside) {
        const { label: _label, ...target } = unique[0];
        return target;
      }
      const more = Math.max(0, unique.length - MAX_CHOICES) + unseen;
      return { choices: unique.slice(0, MAX_CHOICES),
        ...(more ? { more } : {}),
        ...(partial ? { partial: true } : {}), ...(guessed ? { guessed: true } : {}),
        ...(worktrees ? { worktrees: true } : {}), ...(beside ? { beside: true } : {}) };
    };

    // A name that ends in a file's way. All worktrees are asked for the place it
    // names, and the ones used last, which the index has room for, also for the name.
    async function inWorktrees(forms) {
      const wanted = forms.filter(form => form.kind !== 'explicit' && FILE_NAME.test(form.relative.split(separator).at(-1)));
      if (!otherTrees.length || !wanted.length) return NOT_INDEXED;
      const placed = (await firstForm(wanted, otherTrees)).filter(target => !target.directory);
      if (placed.length) return { found: placed, unseen: 0 };
      if (!names) return NOT_INDEXED;
      for (const form of wanted.filter(item => item.kind === 'name')) {
        const below = await inIndex(form, form.relative, undefined, otherTrees.slice(0, MAX_INDEXED_WORKTREES));
        if (below.found.length) return below;
      }
      return NOT_INDEXED;
    }

    if (root.length && /^\/(?![/\\])/.test(reference)) {
      const rooted = await firstForm(parseRelativeReference(reference.slice(1), { platform }), root);
      if (rooted.length) {
        partial ||= incomplete;
        return answer(rooted);
      }
    }
    for (const candidate of parseTerminalFileReference(reference, { platform, home })) {
      const kind = await kindOf(candidate.filePath);
      if (kind) return kind === 'file' ? candidate : { filePath: candidate.filePath, directory: true };
    }
    const forms = parseRelativeReference(reference, { platform });
    const beside = await firstForm(forms, from);
    if (beside.length) return answer(beside);
    const filesIn = async (wanted, list) => (list.length ? (await firstForm(wanted, list)).filter(target => !target.directory) : []);
    const bare = link ? [] : forms.filter(form => form.kind === 'name');
    const sure = list => list.filter(folder => folder.isSure);
    const told = bare.length ? await filesIn(bare, sure(await nearFolders())) : [];
    if (told.length) return answer(told);
    const usual = await lookUp(forms);
    if (link || (usual?.filePath && !usual.directory)) return usual;
    // Not certain so far: what the text around it names can say it.
    const others = forms.filter(form => form.kind !== 'explicit');
    if (!others.length) return usual;
    const places = [...await nearFolders(), ...await aroundFolders()];
    const isNothing = !usual?.choices?.length || usual.guessed || usual.worktrees || usual.beside;
    partial = false;
    const said = await filesIn(others, sure(places));
    if (said.length) return answer(said);
    const last = isNothing && !usual?.filePath ? await filesIn(others, places) : [];
    return last.length ? answer(last) : usual;

    async function lookUp(forms) {
      if (forms.length) partial ||= incomplete;
      // A bare name is looked up in the folders and the index together, so that
      // it asks whenever it is not unique.
      for (const form of forms) {
        const here = await inFolders(form, baseFolders);
        const below = form.kind === 'name' ? await inIndex(form, form.relative) : NOT_INDEXED;
        // A folder of that name says nothing when there is a file.
        const all = below.found.length ? [...here.filter(target => !target.directory), ...below.found] : here;
        if (all.length) return answer(all, false, below.unseen);
      }
      // `src/x.js` is read from the index only when no folder has it.
      for (const form of forms.filter(item => item.kind === 'path')) {
        const parts = form.relative.split(separator).filter(Boolean);
        if (parts.some(part => part === '.' || part === '..') || !FILE_NAME.test(parts.at(-1))) continue;
        const below = await inIndex(form, parts.at(-1), parts.join('/'));
        if (below.found.length) return answer(below.found, false, below.unseen);
      }
      // `harbor/src/x.js`, said of the folder harbor itself or of one that lies beside it.
      const above = [];
      for (const { path: folder } of baseFolders) {
        const parent = paths.dirname(folder);
        if (paths.dirname(parent) !== parent && !above.some(item => item.path === parent)) above.push({ path: parent, label: 'Beside this project' });
      }
      const named = await firstForm(forms.filter(form => form.kind === 'path' && FILE_NAME.test(form.relative.split(separator).at(-1))), above);
      if (named.length) {
        const inProject = named.filter(target => baseFolders.some(({ path: folder }) => {
          const relative = paths.relative(folder, target.filePath);
          return !relative.startsWith('..') && !paths.isAbsolute(relative);
        }));
        return answer(inProject.length ? inProject : named, false, 0, false, !inProject.length);
      }
      const elsewhere = await inWorktrees(forms);
      if (elsewhere.found.length) return answer(elsewhere.found, false, elsewhere.unseen, true);
      return answer(await firstForm(forms.filter(form => form.kind !== 'name'), guessFolders), true);
    }
  }

  try {
    return await Promise.all(references.map(resolveOne));
  } finally {
    disk.stop();
  }
}

module.exports = {
  splitFileLocation, parseTerminalFileReference, parseRelativeReference, isLocalFolder,
  needsFolders, resolveFileReferences, resolveTerminalFiles: resolveFileReferences,
};
