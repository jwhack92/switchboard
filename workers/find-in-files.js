'use strict';
// Finds files by name and lines by words below one folder. A thread of its own,
// one for each page that searches; find-in-files.js in the root starts and ends it.
//
//   main -> worker  { type: 'find', id, root, words, regex, matchCase, whole, fresh, replace, unsaved }   ends the search before it
//                   { type: 'stop' }
//                   { type: 'complete', id, root, words, more }   the names for what is typed after "@"
//                     (public/complete-paths.js), beside a search. more: the list of files may be an older one
//   worker -> main  { type: 'begin', id }           the one before has ended
//                   { type: 'child', pid, runs }    a git that was started, or has ended
//                   { type: 'names', id, names: [{ path, marks }], total }     again when more files are known
//                   { type: 'lines', id, files: [{ path, lines: [{ line, column, length, text, marks }], cut }] }
//                   { type: 'done', id, error, limits, large, odd }
//                   { type: 'completed', id, items: [{ path, folder, marks }], error }
//
// replace: the list is for a replace (listForReplace). No names then; a row is one match,
// and a file has { sum, matches } too, also when it has no rows any more.
//
// Paths are below the root, with "/". In a repository git finds the lines of the
// files it tracks. The untracked ones are read here: `git grep --untracked`
// leaves out a tracked file that .gitignore names. Elsewhere all are read here.
//
// The files are read synchronously, with a pause every few milliseconds for the
// messages: what is asynchronous in fs shares its four threads with main.
// Links are not followed. That loses nothing inside the folder, and what a link
// leads to outside of it is not read. Requiring this outside a worker only
// gives createFinder.

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { parentPort, isMainThread } = require('worker_threads');
const { findGit } = require('../git-program');
const { GLOBAL_ARGS, GIT_ENV } = require('../git');
const { resolveProjectEntry } = require('../project-files');
const { kindOf } = require('../entry-kind');
const { LIMITS } = require('./find-in-files-limits');
const { listMatches } = require('../replace-in-files-match');
const { Problem, unsavedBelow, readForReplace, sumOf, sumOfText } = require('../replace-in-files-disk');
const { linePattern, gitExpression, shownLine, grepReader, rankNames, matchNames } = require('../find-in-files-match');
const { indexNames, offerNames, MOST_ROWS } = require('../complete-names');

const SKIPPED = new Set(['.git', 'node_modules']);
const PAUSE_EVERY_MS = 15;
const SEND_EVERY_MS = 80;
const SEND_LINES = 200;
/** As git: a NUL near the beginning is no text. */
const BINARY_SAMPLE = 8000;
const MAX_STDERR = 4096;

const STOPPED = Symbol('stopped');
const pause = () => new Promise((resolve) => setImmediate(resolve));

function createFinder({ post, limits = {}, now = Date.now, git = findGit() }) {
  const max = { ...LIMITS, ...limits };
  let current = null; // the search that runs
  let list = null;    // { root, at, repo, tracked, others, cut }: the files, others are those git does not track
  const isKnown = (search) => list?.root === search.root && !search.fresh && (search.more || now() - list.at < max.listAge);

  /** Runs git and gives its output to onData, which answers false when it wants no more. Resolves with { code, stderr }. */
  function runGit(search, args, onData, before = GLOBAL_ARGS) {
    return new Promise((resolve, reject) => {
      // Letters beyond ASCII have upper and lower case only in a UTF-8 locale, which an app may start without.
      const { LC_ALL, LC_CTYPE, LANG } = process.env;
      const locale = process.platform === 'linux' && !/utf-?8/i.test(LC_ALL || LC_CTYPE || LANG || '') ? { LC_CTYPE: 'C.UTF-8' } : {};
      const child = spawn(git.file, [...before, ...args], {
        cwd: search.root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, ...git.vars, GIT_TERMINAL_PROMPT: '0', ...GIT_ENV, ...locale },
      });
      const end = () => child.kill('SIGKILL');
      search.children.add(end);
      if (child.pid) post({ type: 'child', pid: child.pid, runs: true });
      let stderr = '';
      let enough = false;
      child.stderr.on('data', (chunk) => { if (stderr.length < MAX_STDERR) stderr += chunk; });
      child.stdout.on('data', (chunk) => {
        if (enough || search.over) return;
        try { if (onData(chunk) !== false) return; } catch (err) { reject(err); }
        enough = true;
        end();
      });
      child.on('error', reject);
      child.on('close', (code) => {
        search.children.delete(end);
        if (child.pid) post({ type: 'child', pid: child.pid, runs: false });
        if (search.over) reject(STOPPED); else resolve({ code: enough ? 0 : code, stderr });
      });
    });
  }

  /** The names git prints with -z. */
  async function namesFrom(search, args) {
    const chunks = [];
    const { code, stderr } = await runGit(search, args, (chunk) => { chunks.push(chunk); });
    if (code !== 0) throw new Error(stderr.trim() || 'git ls-files failed');
    // A folder at the end is a repository of its own, and not looked into.
    return Buffer.concat(chunks).toString().split('\0').filter((name) => name && !name.endsWith('/'));
  }

  /** Whether git knows the files of the folder: not in one that the repository around it ignores. */
  async function isRepository(search) {
    if (!git) return false;
    try {
      let inside = '';
      await runGit(search, ['rev-parse', '--is-inside-work-tree'], (chunk) => { inside += chunk; });
      if (inside.trim() !== 'true') return false;
      // It refuses to work with literal pathspecs.
      return (await runGit(search, ['check-ignore', '-q', '.'], () => {}, GLOBAL_ARGS.filter((arg) => arg !== '--literal-pathspecs'))).code !== 0;
    } catch (err) {
      if (err === STOPPED) throw err;
      return false; // git cannot be started
    }
  }

  /** Lets messages in, and ends a search that is over. */
  async function rest(search) {
    if (now() - search.rested >= PAUSE_EVERY_MS) {
      await pause();
      search.rested = now();
    }
    if (search.over) throw STOPPED;
  }

  /** Every file below the root, breadth first: what a limit cuts off is the deepest. */
  async function walk(search) {
    const files = [];
    const queue = [{ below: '', depth: 0 }];
    let cut = false;
    for (let at = 0; at < queue.length; at += 1) {
      const { below, depth } = queue[at];
      let entries;
      try { entries = fs.readdirSync(path.join(search.root, below), { withFileTypes: true }); } catch { entries = []; }
      for (const entry of entries) {
        const name = below + entry.name;
        const kind = kindOf(entry, path.join(search.root, name));
        if (kind === 'folder') {
          if (SKIPPED.has(entry.name)) continue;
          if (depth < max.depth) queue.push({ below: name + '/', depth: depth + 1 }); else cut = true;
        } else if (kind === 'file') {
          if (files.length >= max.files) return { files, cut: true };
          files.push(name);
        }
      }
      await rest(search);
    }
    return { files, cut };
  }

  function sendNames(search, paths) {
    if (search.replace) return;
    const ranked = search.regex ? matchNames(paths, search.pattern) : rankNames(paths, search.words);
    const names = [];
    let gone = 0;
    for (const one of ranked) {
      if (names.length >= max.names) break;
      // git also names a file that was deleted, a submodule, and a link that leads out.
      let there = false;
      try { there = fs.statSync(resolveProjectEntry(search.root, one.path).resolved).isFile(); } catch {}
      if (there) names.push(one); else gone += 1;
    }
    post({ type: 'names', id: search.id, names, total: ranked.length - gone });
  }

  /** The files, from the last search if it is not long ago. The names are given to tell() on the way. */
  async function filesOf(search, tell = sendNames) {
    if (isKnown(search)) {
      tell(search, list.tracked.concat(list.others));
      return list;
    }
    list = null;
    const made = { root: search.root, at: 0, repo: search.repo, tracked: [], others: [], cut: false };
    if (made.repo) {
      // One in conflict is named three times.
      made.tracked = [...new Set(await namesFrom(search, ['ls-files', '-z', '--cached']))];
      tell(search, made.tracked);
      made.others = await namesFrom(search, ['ls-files', '-z', '--others', '--exclude-standard']);
      if (made.others.length) tell(search, made.tracked.concat(made.others));
    } else {
      const { files, cut } = await walk(search);
      Object.assign(made, { others: files, cut });
      tell(search, files);
    }
    made.at = now();
    list = made;
    return made;
  }

  // ── Lines ───────────────────────────────────────────────────────────────

  function send(search) {
    clearTimeout(search.timer);
    search.timer = null;
    if (!search.found.length || search.over) return;
    post({ type: 'lines', id: search.id, files: search.found });
    search.found = [];
    search.waiting = 0;
    search.sent = now();
  }

  /** False when there are enough. */
  function addLine(search, file, number, line) {
    const count = file === search.last?.path ? search.last.count + 1 : 1;
    search.last = { path: file, count };
    if (count > max.linesPerFile + 1) return true;
    let shown = search.found.at(-1);
    if (shown?.path !== file) search.found.push(shown = { path: file, lines: [] });
    if (count > max.linesPerFile) { shown.cut = true; return true; }
    if (search.lines >= max.lines) {
      if (!shown.lines.length) search.found.pop();
      search.limits.add('lines');
      return false;
    }
    search.lines += 1;
    search.waiting += 1;
    shown.lines.push({ line: number, ...(line === null ? { text: 'This line is too long to show.', marks: [] } : shownLine(line, search.pattern)) });
    // The first at once, then not more often than a page draws.
    if (search.waiting >= SEND_LINES || now() - search.sent >= SEND_EVERY_MS) send(search);
    else search.timer ||= setTimeout(send, SEND_EVERY_MS, search);
    return true;
  }

  const textOf = (bytes, number) => {
    const text = bytes.toString().replace(/\r$/, '');
    return number === 1 ? text.replace(/^\uFEFF/, '') : text;
  };

  const isIn = (pattern, text) => { pattern.lastIndex = 0; return pattern.test(text); };

  async function grep(search, kind) {
    const read = grepReader((file, number, bytes) => {
      // A folder that git knows can have become a link.
      if (!search.isInside(file)) return true;
      const line = bytes && textOf(bytes, number);
      // Git has another idea of a word than linePattern, so it is not asked for whole ones.
      if (search.whole && !(line !== null && isIn(search.pattern, line))) return true;
      return addLine(search, file, number, line);
    });
    const words = kind === '-P' ? gitExpression(search.words) : search.words;
    const args = ['-c', 'grep.column=false', '-c', 'grep.fullName=false', '-c', 'grep.fallbackToNoIndex=false',
      'grep', '--no-color', '-I', '-z', '-n', ...(search.pattern.ignoreCase ? ['-i'] : []), kind, '-e', words, '--'];
    const { code, stderr } = await runGit(search, args, read);
    if (code === 0 || code === 1) return;
    // A git that was made without that kind of expression.
    if (kind === '-P' && /perl-compatible|pcre/i.test(stderr) && /compiled|support/i.test(stderr)) { await grep(search, '-E'); return; }
    throw new Error(`git: ${stderr.trim().split('\n').pop().replace(/^fatal: (?:-e option, )?/, '') || 'the search failed'}`);
  }

  /** The text of a file, or null when it is none of ours. */
  function readText(search, file) {
    const full = path.join(search.root, file);
    try {
      const stat = fs.lstatSync(full);
      if (!stat.isFile() || !stat.size || !search.isInside(file)) return null;
      if (stat.size > max.fileBytes) { search.large += 1; return null; }
      const bytes = fs.readFileSync(full);
      return bytes.subarray(0, BINARY_SAMPLE).includes(0) ? null : bytes.toString();
    } catch { return null; } // gone, or not for us
  }

  async function readFiles(search, files) {
    const { pattern } = search;
    if (search.limits.has('lines')) return;
    for (const file of files) {
      await rest(search);
      const text = readText(search, file);
      if (text === null) continue;
      // Most files have none of the words. An expression can mean the end of a line.
      pattern.lastIndex = 0;
      if (!search.regex && !pattern.test(text)) continue;
      for (let at = 0, number = 1; at < text.length; number += 1) {
        let end = text.indexOf('\n', at);
        if (end < 0) end = text.length;
        let line = text.slice(at, end);
        if (line.endsWith('\r')) line = line.slice(0, -1);
        if (number === 1 && line[0] === '\uFEFF') line = line.slice(1);
        at = end + 1;
        pattern.lastIndex = 0;
        if (!pattern.test(line)) continue;
        if (!addLine(search, file, number, line)) return;
        if (search.last.count > max.linesPerFile) break;
      }
    }
  }

  // ── For a replace ───────────────────────────────────────────────────────

  /** The tracked files that have the words, by git: it reads faster than this thread. */
  async function filesWith(search) {
    const chunks = [];
    const args = ['-c', 'grep.fullName=false', '-c', 'grep.fallbackToNoIndex=false',
      'grep', '--no-color', '-I', '-z', '-l', ...(search.pattern.ignoreCase ? ['-i'] : []), '-F', '-e', search.words, '--'];
    const { code, stderr } = await runGit(search, args, (chunk) => { chunks.push(chunk); });
    if (code !== 0 && code !== 1) throw new Error(`git: ${stderr.trim().split('\n').pop().replace(/^fatal: /, '') || 'the search failed'}`);
    return new Set(Buffer.concat(chunks).toString().split('\0'));
  }

  /**
   * Every match as a row, from the texts themselves: what is written is found the same
   * way (replace-in-files-match.js), and git reads an expression a little differently.
   * Text that is typed and not saved counts instead of what is on the disk.
   */
  async function listForReplace(search) {
    const files = await filesOf(search);
    if (files.cut) search.limits.add('files');
    const typed = unsavedBelow(search.root, search.unsaved);
    const possible = search.repo && !search.regex ? await filesWith(search) : null;
    for (const [at, file] of files.tracked.concat(files.others).entries()) {
      const editor = typed(file)?.text;
      if (possible && editor === undefined && at < files.tracked.length && !possible.has(file)) continue;
      await rest(search);
      let text = editor;
      let sum;
      if (text === undefined) {
        try {
          const read = readForReplace(search.root, file, max.fileBytes);
          text = read.text;
          sum = sumOf(read.bytes);
        } catch (err) {
          if (!(err instanceof Problem)) throw err;
          if (err.code === 'large') search.large += 1;
          else if (err.code === 'encoding' && isIn(search.pattern, readText(search, file) || '')) search.odd += 1;
          continue;
        }
      } else sum = sumOfText(text);
      if (!search.regex && !isIn(search.pattern, text)) continue;
      const found = listMatches(text, search.pattern, search.regex, Math.min(max.linesPerFile, max.lines - search.lines));
      if (!found) continue;
      search.lines += found.lines.length;
      search.waiting += found.lines.length + 1;
      if (found.cut && search.lines >= max.lines) search.limits.add('lines');
      search.found.push({ path: file, sum, ...(editor === undefined ? {} : { editor: true }), ...found });
      if (search.waiting >= SEND_LINES || now() - search.sent >= SEND_EVERY_MS) send(search);
      else search.timer ||= setTimeout(send, SEND_EVERY_MS, search);
    }
  }

  // ── One search ──────────────────────────────────────────────────────────

  function end(search) {
    search.over = true;
    clearTimeout(search.timer);
    clearTimeout(search.clock);
    for (const endChild of search.children) endChild();
  }

  const leadsInside = (root, relative) => { try { return !!resolveProjectEntry(root, relative); } catch { return false; } };

  /** (file) => whether its folder is inside the root, links followed. */
  function insideOf(root) {
    const known = new Map();
    return (file) => {
      const folder = path.posix.dirname(file);
      if (!known.has(folder)) known.set(folder, leadsInside(root, folder));
      return known.get(folder);
    };
  }

  async function run(search) {
    search.pattern = linePattern(search.words, search.regex, { matchCase: search.matchCase, whole: search.whole, letters: search.replace });
    search.root = resolveProjectEntry(search.root).root;
    if (!fs.statSync(search.root).isDirectory()) throw new Error('This is not a folder');
    search.isInside = insideOf(search.root);
    search.repo = isKnown(search) ? list.repo : await isRepository(search);
    if (search.replace) { await listForReplace(search); return; }
    if (!search.repo) {
      const files = await filesOf(search);
      if (files.cut) search.limits.add('files');
      await readFiles(search, files.others);
      return;
    }
    const files = filesOf(search);
    files.catch(() => {}); // it is awaited below
    await grep(search, search.regex ? '-P' : '-F');
    await readFiles(search, (await files).others);
  }

  async function find({ id, root, words, regex, matchCase = false, whole = false, fresh, replace = false, unsaved = [] }) {
    stop();
    const search = current = {
      // "All files" of a replace has the one that was made a moment ago, too.
      id, root, words, regex, matchCase, whole, fresh: fresh || replace, replace, unsaved, odd: 0, over: false, rested: now(), children: new Set(), limits: new Set(), large: 0,
      found: [], waiting: 0, lines: 0, sent: 0, timer: null, last: null,
    };
    post({ type: 'begin', id });
    let error;
    let late = false;
    search.clock = setTimeout(() => { send(search); late = true; end(search); }, max.ms);
    try { await run(search); } catch (err) { if (err !== STOPPED) error = err.message; }
    if (search.over && !late) return;
    if (late) search.limits.add('time');
    else send(search);
    end(search);
    if (current === search) current = null;
    post({ type: 'done', id, error, limits: [...search.limits], large: search.large, ...(search.odd ? { odd: search.odd } : {}) });
  }

  // ── Names for "@" ───────────────────────────────────────────────────────

  /** When each file was changed, a few at a time. Ends early when there is a newer list. */
  async function readTimes(files) {
    const until = now() + max.timesMs;
    let rested = now();
    for (const file of files.index.files) {
      try {
        const stat = fs.lstatSync(path.join(files.root, file), { throwIfNoEntry: false });
        if (stat?.isFile()) files.times.set(file, stat.mtimeMs);
      } catch {} // not for us
      if (now() - rested < PAUSE_EVERY_MS) continue;
      await pause();
      rested = now();
      if (list !== files || rested > until) return;
    }
  }

  async function complete({ id, root, words, more }) {
    const search = { root, more, over: false, rested: now(), children: new Set() };
    search.clock = setTimeout(end, max.ms, search);
    let items = [];
    let error;
    try {
      search.root = resolveProjectEntry(root).root;
      search.repo = isKnown(search) ? list.repo : await isRepository(search);
      const files = await filesOf(search, () => {});
      if (!files.index) {
        files.index = indexNames(files.tracked.concat(files.others));
        files.times = new Map();
        files.timed = readTimes(files);
        let timer;
        await Promise.race([files.timed, new Promise((resolve) => { timer = setTimeout(resolve, max.timesWait); })]);
        clearTimeout(timer);
      }
      for (const one of offerNames(files.index, words, { times: files.times, now: now() })) {
        if (items.length >= MOST_ROWS) break;
        // git also names what was deleted, and a link that leads out.
        try {
          const stat = fs.statSync(resolveProjectEntry(search.root, one.path).resolved);
          if (stat.isDirectory() || stat.isFile()) items.push({ ...one, folder: stat.isDirectory() });
        } catch {}
      }
    } catch (err) {
      items = [];
      error = err === STOPPED ? 'The folder has too many files, or does not answer.'
        : err.code === 'ENOENT' && !fs.existsSync(root) ? 'This folder is not there.' : err.message;
    }
    end(search);
    post({ type: 'completed', id, items, error });
  }

  function stop() {
    if (current) end(current);
    current = null;
  }

  return { find, stop, complete };
}

module.exports = { createFinder, LIMITS };

if (!isMainThread && parentPort) {
  const finder = createFinder({ post: (message) => parentPort.postMessage(message) });
  parentPort.on('message', (message) => {
    if (message.type === 'find') finder.find(message);
    else if (message.type === 'complete') finder.complete(message);
    else if (message.type === 'stop') { finder.stop(); parentPort.postMessage({ type: 'stopped' }); }
  });
}
