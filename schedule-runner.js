// schedule-runner.js — Scan schedule-*.md files, match cron, build commands
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { readHead } = require('./jsonl-scan');

const CLAUDE_DIR = path.join(os.homedir(), '.claude');
const PROJECTS_DIR = path.join(CLAUDE_DIR, 'projects');

// Keys that would be written through the prototype chain instead of onto the
// result. A schedule file arrives with whatever repository a project folder
// holds, so a `__proto__:` block must not reach Object.prototype.
const UNSAFE_FRONTMATTER_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

// What buildScheduleCommand knows. An option it does not get means no limit.
const CLI_OPTIONS = new Set(['permission-mode', 'allowed-tools', 'max-budget-usd', 'model', 'append-system-prompt', 'add-dirs']);

/** A key without quotes, dashes and capitals: `"cli"` and `- cli` give `cli`. */
const bareKey = (key) => key.replace(/[^a-z]/gi, '').toLowerCase();

/** YAML needs quotes around a value that starts with *, and allows them around any. */
const unquote = (value) => value.replace(/^(?:"([^"]*)"|'([^']*)')$/, (_, double, single) => double ?? single);

/**
 * Parse YAML-like frontmatter from a markdown file (simple key: value parser).
 * `unread` is there, and true, when the file has a settings block that could
 * not be read, or something under `cli:` that was not understood (a YAML list,
 * for one). The block is what limits a run, so whoever starts one must not go
 * on as if there were no limits.
 */
function parseFrontmatter(content) {
  // An editor on Windows, or git's autocrlf, writes the same file with CRLF
  // and sometimes a byte order mark.
  const text = content.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const match = text.match(/^---[ \t]*\n([\s\S]*?)\n---[ \t]*\n?([\s\S]*)$/);
  if (!match) {
    const plain = { meta: {}, body: text.trim() };
    // A NUL means UTF-16 read as UTF-8: no line of it can be recognised.
    return /^\s*---[ \t]*(?:[#{\n]|$)|\0/.test(text) ? { ...plain, unread: true } : plain;
  }

  const meta = {};
  let currentKey = null;
  let lost = false;
  // Null prototype: a block named `hasOwnProperty` or `toString` has to start
  // a fresh inner object, not resolve to the shared built-in and write on it.
  const nested = Object.create(null);

  for (const line of match[1].split('\n')) {
    // A comment must not end the block it stands in.
    if (/^\s*(?:#|$)/.test(line)) continue;
    if (currentKey && line.match(/^\s+/) && line.includes(':')) {
      const m = line.match(/^\s+([^:]+):\s*(.*)$/);
      if (currentKey === 'cli' && !(m && CLI_OPTIONS.has(m[1].trim()) && /^[^#]/.test(unquote(m[2].trim())))) lost = true;
      if (m) {
        const innerKey = m[1].trim();
        if (!UNSAFE_FRONTMATTER_KEYS.has(currentKey) && !UNSAFE_FRONTMATTER_KEYS.has(innerKey)) {
          if (!nested[currentKey]) nested[currentKey] = {};
          nested[currentKey][innerKey] = unquote(m[2].trim());
        }
      }
      continue;
    }
    const kv = line.match(/^([^:]+):\s*(.*)$/);
    if (kv) {
      const key = kv[1].trim();
      // No cron field starts with #, so what follows one is a comment.
      const val = unquote((key === 'cron' ? kv[2].replace(/\s#.*$/, '') : kv[2]).trim());
      if (key !== 'cli' && bareKey(key) === 'cli') lost = true;
      // Below `cli:` without an indent, so it was not read as part of it.
      if (currentKey === 'cli' && (key.startsWith('-') || (!nested.cli && CLI_OPTIONS.has(key)))) lost = true;
      if (val === '' || val === undefined) {
        currentKey = key;
      } else {
        if (!UNSAFE_FRONTMATTER_KEYS.has(key)) meta[key] = val;
        currentKey = null;
      }
    } else if (currentKey === 'cli') {
      lost = true;
    }
  }
  for (const [k, v] of Object.entries(nested)) {
    if (!UNSAFE_FRONTMATTER_KEYS.has(k)) meta[k] = v;
  }
  const parsed = { meta, body: match[2].trim() };
  // `cli: { ... }` on one line is YAML, but this parser reads only a block.
  return lost || typeof meta.cli === 'string' ? { ...parsed, unread: true } : parsed;
}

// Check if a cron field matches a value. Supports *, ranges (1-5), lists (1,3,5), and steps.
function cronFieldMatches(field, value) {
  if (field === '*') return true;
  if (field.startsWith('*/')) {
    const step = parseInt(field.slice(2), 10);
    return value % step === 0;
  }
  if (field.includes(',')) {
    return field.split(',').some(f => cronFieldMatches(f.trim(), value));
  }
  if (field.includes('-')) {
    const [lo, hi] = field.split('-').map(Number);
    return value >= lo && value <= hi;
  }
  return parseInt(field, 10) === value;
}

/** Check if a 5-field cron expression matches the current time. */
function cronMatches(cronExpr, now) {
  const parts = cronExpr.trim().split(/\s+/);
  if (parts.length !== 5) return false;
  const [minute, hour, dom, month, dow] = parts;
  return (
    cronFieldMatches(minute, now.getMinutes()) &&
    cronFieldMatches(hour, now.getHours()) &&
    cronFieldMatches(dom, now.getDate()) &&
    cronFieldMatches(month, now.getMonth() + 1) &&
    cronFieldMatches(dow, now.getDay())
  );
}

/**
 * Resolve a project folder name to its project path from the SQLite cache.
 * Returns a Map<folder, projectPath>, or an empty Map if the cache is
 * unavailable (e.g. in tests that don't load the native DB binding).
 */
function loadFolderMetaMap() {
  try {
    // Lazy require so requiring schedule-runner.js never forces the native
    // better-sqlite3 binding to load (keeps the module test-friendly).
    const { getAllFolderMeta } = require('./db');
    const meta = getAllFolderMeta();
    const map = new Map();
    for (const [folder, row] of meta) {
      if (row && row.projectPath) map.set(folder, row.projectPath);
    }
    return map;
  } catch {
    return new Map();
  }
}

/** Read a project folder's first JSONL just enough to extract its cwd. */
function readProjectPathFromJsonl(folderPath) {
  try {
    const jsonlFiles = fs.readdirSync(folderPath).filter(f => f.endsWith('.jsonl'));
    for (const jf of jsonlFiles) {
      const head = readHead(path.join(folderPath, jf), 16000).slice(0, 4000);
      for (const line of head.split('\n').filter(Boolean)) {
        try {
          const entry = JSON.parse(line);
          if (entry.cwd) return entry.cwd;
        } catch {}
      }
    }
  } catch {}
  return null;
}

/** Scan all projects for schedule-*.md files and return parsed schedule objects. */
function scanSchedules(log) {
  const schedules = [];
  try {
    if (!fs.existsSync(PROJECTS_DIR)) return schedules;
    const folders = fs.readdirSync(PROJECTS_DIR, { withFileTypes: true })
      .filter(d => d.isDirectory());

    // Prefer the cached folder→projectPath mapping; only read JSONLs for
    // folders genuinely missing from the cache. This avoids re-reading 4KB of
    // every JSONL of every project on each 60s tick.
    const folderMeta = loadFolderMetaMap();

    for (const folder of folders) {
      const folderPath = path.join(PROJECTS_DIR, folder.name);
      let projectPath = folderMeta.get(folder.name) || null;
      if (!projectPath) {
        projectPath = readProjectPathFromJsonl(folderPath);
      }
      if (!projectPath) continue;

      const commandsDir = path.join(projectPath, '.claude', 'commands');
      try {
        if (!fs.existsSync(commandsDir)) continue;
        const files = fs.readdirSync(commandsDir).filter(f => f.startsWith('schedule-') && f.endsWith('.md'));
        for (const file of files) {
          try {
            const content = fs.readFileSync(path.join(commandsDir, file), 'utf8');
            const { meta, body, unread } = parseFrontmatter(content);
            if (unread) {
              if (log) log.warn(`[schedule] ${file}: its settings block could not be read, skipped`);
              continue;
            }
            if (!meta.cron || !body) continue;
            if (meta.enabled === 'false') continue;
            schedules.push({
              file, filePath: path.join(commandsDir, file),
              projectPath, folder: folder.name,
              name: meta.name || file, cron: meta.cron,
              slug: meta.slug || file.replace(/^schedule-/, '').replace(/\.md$/, ''),
              cli: meta.cli || {}, prompt: body,
            });
          } catch (err) {
            if (log) log.warn(`[schedule] Failed to parse ${file}:`, err.message);
          }
        }
      } catch {}
    }
  } catch (err) {
    if (log) log.error('[schedule] Error scanning schedules:', err);
  }
  return schedules;
}

/** Create a pre-seeded JSONL session file with user message and slug for grouping. */
function createScheduleSession(schedule) {
  const sessionId = crypto.randomUUID();
  const timestamp = new Date().toISOString();
  const claudeProjectDir = path.join(PROJECTS_DIR, schedule.folder);

  fs.mkdirSync(claudeProjectDir, { recursive: true });
  const jsonlPath = path.join(claudeProjectDir, `${sessionId}.jsonl`);

  const msgId = crypto.randomUUID();
  const lines = [
    JSON.stringify({ type: 'user', parentUuid: null, uuid: msgId, sessionId, cwd: schedule.projectPath, slug: schedule.slug, timestamp, message: { role: 'user', content: 'Scheduled Task: ' + schedule.prompt } }),
  ];
  fs.writeFileSync(jsonlPath, lines.join('\n') + '\n');
  return { sessionId, jsonlPath };
}

// Defense-in-depth: reject control chars in frontmatter values (shell-quoter is the real defense)
function isSafeScalar(s) {
  if (s == null) return true;
  return !/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/.test(String(s));
}

function assertSafe(field, value) {
  if (!isSafeScalar(value)) {
    throw new Error(`Schedule field "${field}" contains unsafe characters`);
  }
  return value;
}

/**
 * Build the argv for a scheduled claude invocation.
 * Returns `{ claudeArgs: string[] }` — a plain argv array, with zero shell interpretation.
 * The caller is responsible for shell-quoting when constructing a shell command string.
 */
function buildScheduleCommand(sessionId, schedule) {
  const cli = schedule.cli || {};
  const args = [
    '--resume', assertSafe('sessionId', sessionId),
    '-p', 'Run the scheduled task',
    '--permission-mode', assertSafe('permission-mode', cli['permission-mode'] || 'acceptEdits'),
  ];

  if (cli.model) args.push('--model', assertSafe('model', cli.model));
  if (cli['max-budget-usd']) {
    const budget = String(cli['max-budget-usd']).trim();
    if (!/^\d+(\.\d+)?$/.test(budget)) {
      throw new Error(`Schedule field "max-budget-usd" must be a number, got: ${cli['max-budget-usd']}`);
    }
    args.push('--max-budget-usd', budget);
  }
  args.push('--allowedTools', assertSafe('allowed-tools', cli['allowed-tools'] || 'Bash,Read,Write,Edit,Glob,Grep,WebFetch,WebSearch'));
  if (cli['append-system-prompt']) {
    // Allow newlines in prompt text, but not control chars other than \n, \r, \t
    const prompt = String(cli['append-system-prompt']);
    if (/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/.test(prompt)) {
      throw new Error('Schedule field "append-system-prompt" contains unsafe characters');
    }
    args.push('--append-system-prompt', prompt);
  }
  if (cli['add-dirs']) {
    for (const dir of String(cli['add-dirs']).split(',').map(d => d.trim()).filter(Boolean)) {
      args.push('--add-dir', assertSafe('add-dirs', dir));
    }
  }

  return { claudeArgs: args };
}

/**
 * Identify the local wall-clock minute an instant falls in.
 *
 * cronMatches compares now.getHours()/getMinutes() (:69-70) against the
 * expression and keeps no memo of what already fired, which double-fires on a
 * DST fall-back: on 2026-11-01 in America/Los_Angeles, local 01:00-01:59
 * happens twice, 60 real minutes apart, so `cron: 30 1 * * *` matches both
 * 08:30Z and 09:30Z. Those are different instants but one wall-clock slot, and
 * a cron entry means "at this wall time on this date" — once.
 *
 * Keying on this also absorbs a tick that lands twice inside the same minute,
 * which timer drift and a resumed machine can both produce.
 */
function localSlotKey(d) {
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}T${d.getHours()}:${d.getMinutes()}`;
}

/**
 * Start the cron loop. Checks every 60 seconds.
 * @param {object} log - Logger
 * @param {function} runCommand - Function to spawn a shell command: runCommand(cmd, cwd, name)
 * @returns {function} stop - Call to stop the scheduler
 */
function startScheduler(log, runCommand) {
  let running = true;
  const runningTasks = new Set();
  // One entry per task, overwritten, so this cannot grow. In-memory, so a
  // restart inside the same minute could still double-fire; closing that needs
  // the durable store and is out of scope here.
  const lastFiredSlot = new Map();

  function tick() {
    if (!running) return;
    const now = new Date();
    const schedules = scanSchedules(log);

    for (const schedule of schedules) {
      if (!cronMatches(schedule.cron, now)) continue;
      const taskKey = `${schedule.folder}:${schedule.slug}`;
      if (runningTasks.has(taskKey)) {
        log.info(`[schedule] Skipping ${schedule.name} — still running from previous trigger`);
        continue;
      }

      const slot = localSlotKey(now);
      if (lastFiredSlot.get(taskKey) === slot) {
        log.info(`[schedule] Skipping ${schedule.name} — already fired for local slot ${slot}`);
        continue;
      }
      lastFiredSlot.set(taskKey, slot);

      log.info(`[schedule] Triggering: ${schedule.name} (${schedule.cron})`);
      try {
        const { sessionId } = createScheduleSession(schedule);
        const { claudeArgs } = buildScheduleCommand(sessionId, schedule);

        runningTasks.add(taskKey);
        runCommand(claudeArgs, schedule.projectPath, schedule.name, () => {
          runningTasks.delete(taskKey);
        });
      } catch (err) {
        log.error(`[schedule] Failed to run ${schedule.name}:`, err);
      }
    }
  }

  const msUntilNextMinute = (60 - new Date().getSeconds()) * 1000;
  const initialTimer = setTimeout(() => {
    tick();
    const interval = setInterval(tick, 60 * 1000);
    initialTimer._interval = interval;
  }, msUntilNextMinute);

  return function stop() {
    running = false;
    clearTimeout(initialTimer);
    if (initialTimer._interval) clearInterval(initialTimer._interval);
  };
}

module.exports = { parseFrontmatter, cronMatches, scanSchedules, startScheduler,
  createScheduleSession, buildScheduleCommand, localSlotKey };
