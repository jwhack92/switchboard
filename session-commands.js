'use strict';
// session-commands.js: what can be typed into a session: commands, skills and agents, each
// with one line on what it does. Of Claude Code itself (claude-commands.js), of the user, of the
// project and of the plugins that are on. The page shows them with the saved prompts
// (public/saved-prompts.js).
//
// Where they are, by the documentation (skills, sub-agents, plugins/loading; read 2026-12-22):
//   ~/.claude and .claude of the project: skills/<name>/SKILL.md, commands/**/*.md, agents/**/*.md.
//     Those of the project from the folder of the session up to the root of its repository
//   plugins: ~/.claude/plugins/installed_plugins.json says where, enabledPlugins in the settings which
// Not in here: what an organization sets, and plugins that claude.ai synced.
//
// These files are read when the list is asked for, and only their beginning. They come from
// repositories and strangers: a name that is not plain letters is left out, for it is typed
// into a terminal, and a description is one line of text. A link of theirs that leads to
// another computer is not followed.
//
// A drive that does not answer holds the thread of each call, of four that all of main
// shares: so only AT_ONCE calls are under way, whatever is asked, and nobody waits longer
// than LONGEST_MS.

const nodeFs = require('fs');
const os = require('os');
const path = require('path');
const { COMMANDS, AGENTS } = require('./claude-commands');

const HEAD_BYTES = 16 * 1024;     // the block at the top of a file
const JSON_BYTES = 4 * 1024 * 1024;
const MOST_FILES = 1000;          // of one folder with everything in it
const MOST_ENTRIES = 5000;        // looked at for them
const LINKS = 20;                 // one after the other
const DEEPEST = 5;
const AT_ONCE = 2;
const LONGEST_MS = 5000;
const DESCRIPTION = 400;
const NAME = /^[\p{L}\p{N}_][\p{L}\p{N}_.-]{0,99}(?::[\p{L}\p{N}_][\p{L}\p{N}_.-]{0,99}){0,5}$/u;

/** Letters that show nothing: with one a name looks like another one. */
const UNSEEN = /\p{Default_Ignorable_Code_Point}/u;

/** One line without anything that is not to be seen. */
const oneLine = (text) => String(text ?? '').replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim().slice(0, DESCRIPTION);

function unquoted(value) {
  const text = value.trim();
  if (/^"(?:[^"\\]|\\.)*"$/.test(text)) { try { return JSON.parse(text); } catch { return text.slice(1, -1); } }
  return /^'.*'$/.test(text) ? text.slice(1, -1).replace(/''/g, "'") : text.replace(/\s#.*$/, '').trimEnd();
}

/** The fields at the top of a file as text, and the first line under them. Only what these files have: no lists, nothing nested. */
function readHead(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const fields = {};
  let at = 0;
  if (lines[0]?.trim() === '---') {
    const end = lines.findIndex((line, i) => i > 0 && line.trim() === '---');
    if (end < 0) return { fields: null, first: '' }; // it goes on past what was read, or is damaged
    let key = null;
    for (const line of lines.slice(1, end)) {
      const field = /^([\w-]+):(?:\s+(.*))?$/.exec(line);
      if (field) {
        key = field[1];
        fields[key] = /^[|>][-+\d]*\s*$/.test(field[2] || '') ? '' : (field[2] || '');
      } else if (key && /^\s+\S/.test(line)) fields[key] += ' ' + line.trim();
    }
    at = end + 1;
  }
  const first = lines.slice(at).find((line) => line.trim()) || '';
  return { fields: Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, unquoted(value)])), first: first.replace(/^#+\s*/, '') };
}

const isOff = (value) => /^(?:false|no|off)$/i.test(value || '');
const list = (value) => (typeof value === 'string' ? [value] : Array.isArray(value) ? value.filter((one) => typeof one === 'string') : null);

const BUILT_IN = [
  ...COMMANDS.map(([name, takes, what]) => ({ kind: 'command', text: '/' + name, takes, what, from: 'Claude Code' })),
  ...AGENTS.map(([name, what]) => ({ kind: 'agent', text: '@agent-' + name, takes: '', what, from: 'Claude Code' })),
];

/** configDir: ~/.claude. */
function createSessionCommands({ configDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), fs = nodeFs.promises, platform = process.platform } = {}) {
  let running = 0;
  const waiting = [];
  /** At most AT_ONCE files are open together. */
  async function inTurn(work) {
    if (running >= AT_ONCE) await new Promise((go) => waiting.push(go)); else running++;
    try { return await work(); } finally { if (waiting.length) waiting.shift()(); else running--; }
  }

  const links = new Map(); // path → whether it leads to another computer, while read() runs
  /** Does a link on the way to this path lead to another computer? To ask Windows about such a path is to sign in there. */
  async function leadsAway(at, followed = 0) {
    if (platform !== 'win32') return false;
    if (links.has(at)) return links.get(at);
    const parent = path.dirname(at);
    let away = parent !== at && await leadsAway(parent, followed);
    if (!away) {
      const to = await fs.readlink(at).catch(() => null);
      if (to !== null) away = followed >= LINKS || /^[\\/]{2}(?![?.][\\/][a-z]:)/i.test(to) || await leadsAway(path.resolve(parent, to), followed + 1);
    }
    links.set(at, away);
    return away;
  }
  /** The user's own folder may have such links. */
  const isMine = (at) => at.startsWith(configDir + path.sep);

  /** The beginning of a file, or null: none, no plain file (a pipe would never end), not readable. */
  const beginning = (file, most) => inTurn(async () => {
    let handle;
    try {
      if (!isMine(file) && await leadsAway(file)) return null;
      if (!(await fs.stat(file)).isFile()) return null;
      handle = await fs.open(file, 'r');
      const buffer = Buffer.alloc(most);
      const { bytesRead } = await handle.read(buffer, 0, most, 0);
      return buffer.toString('utf8', 0, bytesRead);
    } catch { return null; } finally { await handle?.close().catch(() => {}); }
  });
  const head = async (file) => { const text = await beginning(file, HEAD_BYTES); return text === null ? null : readHead(text); };
  async function json(file) {
    try { const value = JSON.parse(await beginning(file, JSON_BYTES)); return value && typeof value === 'object' ? value : {}; } catch { return {}; }
  }
  const entries = (dir) => inTurn(async () => (!isMine(dir) && await leadsAway(dir) ? [] : fs.readdir(dir, { withFileTypes: true }).catch(() => [])));

  /** Every .md under a folder: [{ file, parts: ['frontend', 'component'] }]. Links to folders are not followed: they can go round. */
  async function markdownIn(dir) {
    const found = [];
    let seen = 0;
    async function walk(at, parts) {
      for (const entry of await entries(at)) {
        if (found.length >= MOST_FILES || ++seen > MOST_ENTRIES) return;
        const file = path.join(at, entry.name);
        if (entry.isDirectory()) { if (parts.length < DEEPEST) await walk(file, [...parts, entry.name]); }
        else if (/\.md$/i.test(entry.name)) found.push({ file, parts: [...parts, entry.name.slice(0, -3)] });
      }
    }
    await walk(dir, []);
    return found;
  }

  const made = (kind, name, { fields, first }, from, prefix = '') => {
    const whole = prefix + name;
    if (!NAME.test(whole) || UNSEEN.test(whole)) return null;
    return {
      kind, text: (kind === 'agent' ? '@agent-' : '/') + whole,
      takes: kind === 'agent' ? '' : oneLine(fields['argument-hint']), what: oneLine(fields.description || (kind === 'agent' ? '' : first)), from,
    };
  };

  async function commandFile({ file, parts }, from, prefix) {
    const read = await head(file);
    return read?.fields && !isOff(read.fields['user-invocable']) ? made('command', parts.join(':'), read, from, prefix) : null;
  }
  async function skillIn(dir, from, prefix) {
    const read = await head(path.join(dir, 'SKILL.md'));
    if (!read?.fields || isOff(read.fields['user-invocable'])) return null;
    return made('skill', read.fields.name || path.basename(dir), read, from, prefix);
  }
  async function agentFile({ file, parts }, from, prefix) {
    const read = await head(file);
    const name = read?.fields?.name;
    if (!name || name.includes(':') || !read.fields.description) return null; // Claude Code leaves these out too
    return made('agent', prefix ? [...parts.slice(0, -1), name].join(':') : name, read, from, prefix);
  }

  const commandsIn = async (dir, from, prefix) => Promise.all((await markdownIn(dir)).map((one) => commandFile(one, from, prefix)));
  const agentsIn = async (dir, from, prefix) => Promise.all((await markdownIn(dir)).map((one) => agentFile(one, from, prefix)));

  /** The skills of a folder, and the folders in it that are a plugin. */
  async function skillsIn(dir, from, prefix) {
    const plugins = [];
    const skills = await Promise.all((await entries(dir)).slice(0, MOST_FILES).map(async (entry) => {
      if (!entry.isDirectory() && !entry.isSymbolicLink()) return null;
      const at = path.join(dir, entry.name);
      if (!prefix && await beginning(path.join(at, '.claude-plugin', 'plugin.json'), 1) !== null) { plugins.push(at); return null; }
      return skillIn(at, from, prefix);
    }));
    return { skills, plugins };
  }

  // --- Plugins ---

  /** What a manifest names, inside of the plugin only. */
  function inside(root, named) {
    const at = path.resolve(root, named);
    return at === root || at.startsWith(root + path.sep) ? at : null;
  }

  /** isOn(manifest): asked once its manifest is read. */
  async function plugin(root, idName, isOn) {
    const manifest = await json(path.join(root, '.claude-plugin', 'plugin.json'));
    const name = typeof manifest.name === 'string' && manifest.name ? manifest.name : idName;
    if (!NAME.test(name) || name.includes(':') || !isOn(manifest, name)) return [];
    const from = `Plugin ${name}`;
    const prefix = `${name}:`;
    const within = (value) => (list(value) || []).map((one) => inside(root, one)).filter(Boolean);
    const parts = [];

    if (manifest.commands && typeof manifest.commands === 'object' && !Array.isArray(manifest.commands)) {
      for (const [key, spec] of Object.entries(manifest.commands).slice(0, MOST_FILES)) {
        const file = typeof spec?.source === 'string' && inside(root, spec.source);
        parts.push((async () => {
          const read = (file && await head(file)) || { fields: {}, first: '' };
          const fields = { ...read.fields, ...(spec?.description ? { description: spec.description } : {}), ...(spec?.argumentHint ? { 'argument-hint': spec.argumentHint } : {}) };
          return [made('command', key, { ...read, fields }, from, prefix)];
        })());
      }
    } else {
      for (const at of manifest.commands ? within(manifest.commands) : [path.join(root, 'commands')]) {
        parts.push(/\.md$/i.test(at) ? commandFile({ file: at, parts: [path.basename(at).slice(0, -3)] }, from, prefix).then((one) => [one]) : commandsIn(at, from, prefix));
      }
    }
    const folders = [...new Set([path.join(root, 'skills'), ...within(manifest.skills)])];
    for (const at of folders) parts.push(skillsIn(at, from, prefix).then(({ skills }) => skills));
    for (const at of within(manifest.skills)) parts.push(skillIn(at, from, prefix).then((one) => [one]));
    for (const at of manifest.agents ? within(manifest.agents) : []) parts.push(agentFile({ file: at, parts: [path.basename(at)] }, from, prefix).then((one) => [one]));
    if (!manifest.agents) parts.push(agentsIn(path.join(root, 'agents'), from, prefix));
    return (await Promise.all(parts)).flat();
  }

  /** Windows: a terminal of VS Code says c:\app, others C:\app. */
  const keyOf = (folder) => { const full = path.resolve(folder); return platform === 'win32' ? full.toLowerCase() : full; };

  async function installedPlugins(folders, on) {
    const { plugins } = await json(path.join(configDir, 'plugins', 'installed_plugins.json'));
    const here = new Set(folders.map(keyOf));
    const found = Object.entries(plugins && typeof plugins === 'object' ? plugins : {}).map(([id, value]) => {
      const installs = (Array.isArray(value) ? value : [value]).filter((one) => typeof one?.installPath === 'string' && path.isAbsolute(one.installPath)
        && (!one.projectPath || here.has(keyOf(String(one.projectPath)))));
      const install = installs.find((one) => one.projectPath) || installs[0];
      return install && plugin(path.resolve(install.installPath), id.split('@')[0], (manifest) => on[id] ?? manifest.defaultEnabled !== false);
    });
    return (await Promise.all(found.filter(Boolean))).flat();
  }

  // --- All of them ---

  /** The folder of the session and those above it up to the root of its repository; without one only itself. */
  async function foldersUp(folder) {
    const up = [];
    for (let at = path.resolve(folder); ; at = path.dirname(at)) {
      up.push(at);
      if (await inTurn(() => fs.lstat(path.join(at, '.git'))).then(() => true, () => false)) return up;
      if (path.dirname(at) === at) return up.slice(0, 1);
    }
  }

  /**
   * folder: the one the session works in, or null.
   * → [{ kind: 'command' | 'skill' | 'agent', text: what is typed, takes, what, from }], each text once.
   */
  async function read(folder) {
    links.clear();
    const folders = folder && path.isAbsolute(folder) ? await foldersUp(folder) : [];
    const own = folders.map((one) => path.join(one, '.claude')).filter((one) => keyOf(one) !== keyOf(configDir));
    const settings = await Promise.all([path.join(configDir, 'settings.json'),
      ...(own.length ? [path.join(own.at(-1), 'settings.json'), path.join(own.at(-1), 'settings.local.json'), path.join(own[0], 'settings.json'), path.join(own[0], 'settings.local.json')] : [])].map(json));
    const merged = (key) => Object.assign({}, ...settings.map((one) => (one[key] && typeof one[key] === 'object' ? one[key] : {})));
    const on = merged('enabledPlugins');
    const hidden = merged('skillOverrides');

    const YOU = 'You';
    const PROJECT = 'This project';
    const of = (dir, from) => Promise.all([skillsIn(path.join(dir, 'skills'), from, ''), commandsIn(path.join(dir, 'commands'), from, ''), agentsIn(path.join(dir, 'agents'), from, '')]);
    const [mine, installed, ...theirs] = await Promise.all([of(configDir, YOU), installedPlugins(folders, on), ...own.map((dir) => of(dir, PROJECT))]);
    const asPlugins = await Promise.all([...mine[0].plugins, ...(theirs[0]?.[0].plugins || [])]
      .map((root) => plugin(root, path.basename(root), (manifest, name) => on[`${name}@skills-dir`] ?? manifest.defaultEnabled !== false)));

    const skills = [...mine[0].skills, ...theirs.flatMap((one) => one[0].skills)].filter((one) => one && hidden[one.text.slice(1)] !== 'off');
    // Of one name the first: a skill of the user before that of the project, an agent the other way round.
    const all = [
      ...skills, ...mine[1], ...theirs.flatMap((one) => one[1]), ...theirs.flatMap((one) => one[2]), ...mine[2],
      ...installed, ...asPlugins.flat(), ...BUILT_IN,
    ].filter(Boolean);
    const seen = new Set();
    const once = all.filter(({ text }) => !seen.has(text) && seen.add(text));
    const rank = { [PROJECT]: 0, [YOU]: 1, 'Claude Code': 3 };
    return once.sort((a, b) => (rank[a.from] ?? 2) - (rank[b.from] ?? 2) || a.text.localeCompare(b.text));
  }

  return { read };
}

/** folderOf(sessionId): where the session works. The page says which session, never which folder. */
function registerSessionCommands({ ipcMain, folderOf, log, commands = createSessionCommands(), longestMs = LONGEST_MS }) {
  const reading = new Map(); // folder → the look that is under way: a second one would wait for the same drive
  function look(folder) {
    if (!reading.has(folder)) {
      const work = commands.read(folder).finally(() => reading.delete(folder));
      work.catch(() => {}); // it may fail once nobody waits any more
      reading.set(folder, work);
    }
    let timer;
    const late = new Promise((_resolve, reject) => { timer = setTimeout(() => reject(new Error('the folder does not answer')), longestMs); });
    return Promise.race([reading.get(folder), late]).finally(() => clearTimeout(timer));
  }
  const answer = async (folder) => {
    try { return { commands: await look(folder) }; } catch (err) {
      log.error('[session-commands] not read:', err);
      return { commands: BUILT_IN, error: err.message };
    }
  };
  ipcMain.handle('session-commands', (_event, sessionId) => answer(folderOf(String(sessionId)) || null));
  // For a text that is written before there is a session (public/complete-paths.js): its folder, or null.
  ipcMain.handle('folder-commands', (_event, folder) => answer(typeof folder === 'string' && path.isAbsolute(folder) && !folder.includes('\0') ? folder : null));
}

module.exports = { createSessionCommands, registerSessionCommands, readHead };
