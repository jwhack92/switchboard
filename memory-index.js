'use strict';
const fs = require('fs');
const path = require('path');
const { SCRATCH_LABEL, isScratchPath } = require('./scratch-folder');
const { hiddenTest } = require('./public/worktree-groups');

/**
 * The memory and notes files: the list the Memory tab shows, and their rows in the search index.
 *
 * A pass lists the files and reads only those whose time, size or label changed since they were
 * indexed. Opening one file can take 25 ms (a virus scanner looks at each) and there are hundreds.
 * Passes run in the background one after another; nothing here holds the main thread for long.
 * main.js loads this file after its reloader line: a change here needs an app restart.
 */

const READERS = 2;         // of the four threads every asynchronous read in this process shares
const ROWS_AT_ONCE = 5;    // a search row takes milliseconds to write
const FILES_AT_ONCE = 20;  // so does looking up the real path of a file

const PROJECT_ROOT_FILES = ['CLAUDE.md', 'GEMINI.md', 'agents.md'];

const breathe = () => new Promise(setImmediate);

/** "-Users-home-dev-MyClaude" → "dev/MyClaude" */
const folderToShortPath = (folder) => folder.split('-').filter(Boolean).slice(-2).join('/');

/**
 * hiddenProjects()               the project paths the user hid
 * folderMeta()                   Map of folder → { projectPath }, as the session index knows it
 * deriveProjectPath(dir)         for a folder that is not in it yet
 * reachable(paths)               those whose drive or share answers
 * surface(filePath)              the file is one the Memory tab offers: it may be read and saved there
 * keepRows(ids), writeRows(rows) drop the memory rows with other ids; write these
 * passed()                       a pass has ended, also one that failed
 */
function createMemoryIndex({ claudeDir, projectsDir, hiddenProjects, folderMeta, deriveProjectPath, reachable = async (paths) => paths, surface, keepRows, writeRows, passed = () => {}, log }) {
  // path → { mtimeMs, size, empty, title } of what is in the index.
  const indexed = new Map();
  let closed = false;
  let last = Promise.resolve();
  let waiting = null;

  async function statMd(filePath) {
    const { mtime, mtimeMs, size } = await fs.promises.stat(filePath);
    return { filename: path.basename(filePath), filePath, modified: mtime.toISOString(), mtimeMs, size };
  }

  /** The .md files directly in a folder. */
  async function listMd(dir) {
    const files = [];
    try {
      for (const e of await fs.promises.readdir(dir, { withFileTypes: true })) {
        if (!e.isFile() || !e.name.endsWith('.md')) continue;
        try { files.push(await statMd(path.join(dir, e.name))); } catch {}
      }
    } catch {}
    return files;
  }

  /** The skills in a folder: each is a folder with a SKILL.md, called by the name of its folder. A link to one counts. */
  async function listSkills(dotClaude, shown) {
    const files = [];
    const dir = path.join(dotClaude, 'skills');
    try {
      for (const e of await fs.promises.readdir(dir, { withFileTypes: true })) {
        if (!e.isDirectory() && !e.isSymbolicLink()) continue;
        try { files.push({ ...await statMd(path.join(dir, e.name, 'SKILL.md')), name: e.name, displayPath: `${shown}skills/${e.name}/` }); } catch {}
      }
    } catch {}
    return files.sort((a, b) => a.name.localeCompare(b.name));
  }

  /** isThere false: only what Claude Code keeps itself. Each file of a share that does not answer holds a read for half a minute. */
  async function listProject(folder, projectPath, isThere) {
    // The same two-part short path as the Sessions tab, e.g. "dev/MyClaude".
    const shortName = isScratchPath(projectPath) ? SCRATCH_LABEL : projectPath ? projectPath.split(/[\\/]/).filter(Boolean).slice(-2).join('/') : folderToShortPath(folder);
    const files = [];
    const seen = new Set();
    const add = (found, displayPath, source) => {
      for (const f of found) {
        if (seen.has(f.filePath)) continue;
        seen.add(f.filePath);
        files.push({ displayPath, ...f, source });
      }
    };
    const home = path.join(projectsDir, folder);
    add(await listMd(home), '~/.claude', 'claude-home');
    add(await listMd(path.join(home, 'memory')), '~/.claude', 'claude-home');
    if (isThere) {
      for (const name of PROJECT_ROOT_FILES) {
        try { add([await statMd(path.join(projectPath, name))], shortName + '/', 'project'); } catch {}
      }
      const dotClaude = path.join(projectPath, '.claude');
      add(await listMd(dotClaude), shortName + '/.claude/', 'project');
      add(await listMd(path.join(dotClaude, 'commands')), shortName + '/.claude/commands/', 'project');
      add(await listSkills(dotClaude, shortName + '/.claude/'), '', 'project');
    }
    return { folder, projectPath: projectPath || '', shortName, files };
  }

  async function listAll() {
    const globalFiles = [...(await listMd(claudeDir)).map(f => ({ ...f, displayPath: '~/.claude' })), ...await listSkills(claudeDir, '~/.claude/')];
    const projects = [];
    const isHidden = hiddenTest(hiddenProjects());
    const known = folderMeta();
    try {
      const listed = [];
      for (const d of await fs.promises.readdir(projectsDir, { withFileTypes: true })) {
        if (!d.isDirectory() || d.name === '.git') continue;
        const meta = known.get(d.name);
        // Reads a transcript, which can be a long one.
        if (!meta) await breathe();
        const projectPath = meta ? meta.projectPath : deriveProjectPath(path.join(projectsDir, d.name));
        if (projectPath && isHidden(projectPath)) continue;
        listed.push([d.name, projectPath]);
      }
      const there = new Set(await reachable(listed.map(([, projectPath]) => projectPath).filter(Boolean)));
      for (const [folder, projectPath] of listed) projects.push(await listProject(folder, projectPath, there.has(projectPath)));
    } catch (err) {
      if (err.code !== 'ENOENT') log.error('[memory] scan failed:', err.message);
    }
    return { globalFiles, projects };
  }

  /** The text of each file that changed, by path. One that cannot be read is null. */
  async function readChanged(titles) {
    const texts = new Map();
    const left = [...titles.values()].filter(({ file, title }) => {
      const was = indexed.get(file.filePath);
      return !was || was.mtimeMs !== file.mtimeMs || was.size !== file.size || was.title !== title;
    });
    const reader = async () => {
      while (left.length && !closed) {
        const { file } = left.shift();
        let text = null;
        try { text = await fs.promises.readFile(file.filePath, 'utf8'); } catch {}
        texts.set(file.filePath, text);
      }
    };
    await Promise.all(Array.from({ length: READERS }, reader));
    return texts;
  }

  async function writeIndex(titles, texts, isListed) {
    if (closed) return;
    keepRows([...titles.keys()].filter(isListed));
    for (const filePath of indexed.keys()) if (!titles.has(filePath)) indexed.delete(filePath);

    for (const [filePath, text] of texts) if (text === null) indexed.delete(filePath);

    const changed = [...texts].filter(([, text]) => text !== null);
    for (let i = 0; i < changed.length; i += ROWS_AT_ONCE) {
      if (i) await breathe();
      if (closed) return;
      const batch = changed.slice(i, i + ROWS_AT_ONCE);
      writeRows(batch.filter(([filePath]) => isListed(filePath)).map(([filePath, body]) => (
        { id: filePath, type: 'memory', folder: null, title: titles.get(filePath).title, body })));
      for (const [filePath, text] of batch) {
        const { file, title } = titles.get(filePath);
        indexed.set(filePath, { mtimeMs: file.mtimeMs, size: file.size, title, empty: !text.trim() });
      }
    }
  }

  async function pass(surfaceAll) {
    if (closed) return { global: { files: [] }, projects: [] };
    const { globalFiles, projects } = await listAll();

    // One row per file. Of two places that list the same file the last names it.
    const titles = new Map();
    const name = (file, label) => titles.set(file.filePath, { file, title: [label, file.name, file.filename].filter(Boolean).join(' ') });
    for (const f of globalFiles) name(f, 'Global');
    for (const p of projects) for (const f of p.files) name(f, p.shortName);

    const texts = await readChanged(titles);
    const isListed = (filePath) => (texts.has(filePath) ? !!texts.get(filePath)?.trim() : !indexed.get(filePath)?.empty);
    const listed = (files) => files.filter(f => isListed(f.filePath)).map(({ mtimeMs, size, ...f }) => f);
    const result = {
      global: { files: listed(globalFiles) },
      projects: projects.map(p => ({ ...p, files: listed(p.files) })).filter(p => p.files.length > 0),
    };
    // ISO times sort as text.
    const newest = new Map(result.projects.map(p => [p, p.files.reduce((max, f) => (f.modified > max ? f.modified : max), '')]));
    result.projects.sort((a, b) => (newest.get(b) > newest.get(a)) - (newest.get(b) < newest.get(a)));

    // Every file offered in the Memory tab is one it may read and write back, and nothing else is.
    // A failure must not cost the list: the worst is then a refused save.
    try {
      const offered = [...titles.keys()].filter(f => isListed(f) && (surfaceAll || texts.has(f)));
      for (let i = 0; i < offered.length; i++) {
        if (i && i % FILES_AT_ONCE === 0) await breathe();
        surface(offered[i]);
      }
    } catch (err) {
      log.warn('[memory] could not record the scanned files as savable: ' + err.message);
    }

    try { await writeIndex(titles, texts, isListed); } catch (err) { log.error('[memory] index failed:', err.message); }
    return result;
  }

  /** A pass that starts after this call. Calls that come while one runs share the next one. */
  function next(surfaceAll) {
    if (!waiting) {
      const own = waiting = { surfaceAll, promise: null };
      own.promise = last.then(() => {
        waiting = null;
        return pass(own.surfaceAll);
      }).finally(() => { passed(); }); // not waited for
      last = own.promise.catch(() => {});
    }
    waiting.surfaceAll = waiting.surfaceAll || surfaceAll;
    return waiting.promise;
  }

  return {
    /** The files for the Memory tab: { global: { files }, projects: [{ folder, projectPath, shortName, files }] }. */
    list: () => next(true),
    /** Brings the search index up to date. Never rejects. */
    refresh: () => next(false).then(() => {}, (err) => log.error('[memory] refresh failed:', err.message)),
    /** Nothing is written after this: the database closes right behind it. */
    close() { closed = true; },
  };
}

module.exports = { createMemoryIndex, folderToShortPath };
