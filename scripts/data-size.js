'use strict';
// data-size.js: where the bytes of the app's two databases go, by table and by index. Dev only;
// the app never loads this.
//
//   look at a data folder (only reads; the app may run on it):
//     ELECTRON_RUN_AS_NODE=1 <electron> scripts/data-size.js --data-dir <folder>
//   make one first, with rows that the app's own code writes (token-usage.js, db.js):
//     ELECTRON_RUN_AS_NODE=1 SWITCHBOARD_DATA_DIR=<folder> <electron> scripts/data-size.js --data-dir <folder> --make
//       --messages <n>   answers in token-usage.db (default 200000)
//       --sessions <n>   sessions in switchboard.db (default 1500)
//       --days <n>       over how many days they are spread (default 90)
//       --older          as versions left it that did not make the two smaller
//       --app <folder>   with the code of the app in that folder, for example an older version
//   --json               one JSON object instead of the tables
//
// better-sqlite3 is built for Electron, hence Electron as Node. --make wants a folder that has no
// database yet and lies below the folder for temporary files, so it can never write into a real one.

const fs = require('fs');
const os = require('os');
const path = require('path');

const DAY_MS = 24 * 60 * 60 * 1000;
const DATABASES = ['switchboard.db', 'token-usage.db'];
// Claude Code deletes a transcript after 30 days (cleanupPeriodDays).
const KEPT_DAYS = 30;

function parseArgs(argv) {
  const out = { dataDir: null, make: false, messages: 200000, sessions: 1500, days: 90, json: false, older: false, app: path.join(__dirname, '..') };
  const names = { '--data-dir': 'dataDir', '--messages': 'messages', '--sessions': 'sessions', '--days': 'days', '--app': 'app' };
  for (let i = 0; i < argv.length; i++) {
    if (['--make', '--json', '--older'].includes(argv[i])) { out[argv[i].slice(2)] = true; continue; }
    const key = names[argv[i]];
    const value = argv[++i];
    if (!key || value === undefined) throw new Error(`unknown option or no value: ${argv[i - 1]}`);
    const isFolder = key === 'dataDir' || key === 'app';
    out[key] = isFolder ? path.resolve(value) : Number(value);
    if (!isFolder && !(Number.isInteger(out[key]) && out[key] > 0)) throw new Error(`${argv[i - 1]} needs a whole number`);
  }
  if (!out.dataDir) throw new Error('--data-dir is needed');
  return out;
}

const sizeOf = (file) => { try { return fs.statSync(file).size; } catch { return 0; } };

// --- Looking ---

/** { file, bytes, wal, free, parts: [{ name, table, index, rows, bytes, unused }] }, the largest part first. */
function lookAt(file, Database) {
  const db = new Database(file, { readonly: true, fileMustExist: true });
  try {
    const pageSize = db.pragma('page_size', { simple: true });
    const kinds = new Map(db.prepare("SELECT name, type, tbl_name FROM sqlite_master WHERE type IN ('table', 'index')").all().map((row) => [row.name, row]));
    const rowsOf = new Map();
    const rows = (table) => {
      if (!rowsOf.has(table)) rowsOf.set(table, db.prepare(`SELECT COUNT(*) FROM "${table}"`).pluck().get());
      return rowsOf.get(table);
    };
    // dbstat walks every page once: seconds for a gigabyte.
    const parts = db.prepare('SELECT name, SUM(pgsize) AS bytes, SUM(unused) AS unused FROM dbstat GROUP BY name ORDER BY bytes DESC').all()
      .map(({ name, bytes, unused }) => {
        const kind = kinds.get(name);
        return { name, index: kind?.type === 'index', table: kind?.tbl_name || name, rows: kind ? rows(kind.tbl_name) : null, bytes, unused };
      });
    return {
      file: path.basename(file), bytes: sizeOf(file), wal: sizeOf(file + '-wal'),
      free: db.pragma('freelist_count', { simple: true }) * pageSize, parts,
    };
  } finally { db.close(); }
}

const mb = (bytes) => (bytes / 1e6).toFixed(1).padStart(8);

function asText({ file, bytes, wal, free, parts }) {
  const lines = [`${file}: ${mb(bytes).trim()} MB, of that free ${mb(free).trim()} MB; journal beside it ${mb(wal).trim()} MB`,
    `${'MB'.padStart(8)} ${'empty'.padStart(8)} ${'rows'.padStart(9)} ${'a row'.padStart(7)}  `];
  for (const part of parts) {
    if (part.bytes < 50000) continue;
    lines.push(`${mb(part.bytes)} ${mb(part.unused)} ${String(part.rows ?? '').padStart(9)} ${(part.rows ? Math.round(part.bytes / part.rows) + ' B' : '').padStart(7)}  ${part.index ? `  index ${part.name}` : part.name}`);
  }
  return lines.join('\n');
}

// --- Making ---

/** The same numbers at every run. */
function seeded(seed) {
  let state = seed;
  return () => {
    state = (state + 0x6D2B79F5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz123456789';

/** The files of a heavy user: { rel, kind, slug, sessionId, agentId, wfId, at, answers }, the oldest first. */
function planFiles({ messages, days }, nowMs, random) {
  const between = (low, high) => Math.floor(low + random() * (high - low));
  const hex = (count) => Array.from({ length: count }, () => between(0, 16).toString(16)).join('');
  const uuid = () => `${hex(8)}-${hex(4)}-4${hex(3)}-8${hex(3)}-${hex(12)}`;
  const slugs = Array.from({ length: 25 }, (_, n) => `C--Users-somebody-Projects-${['harbor', 'lantern', 'ferry', 'signal-tower', 'chart-room'][n % 5]}-${n}${n % 3 ? '' : '--claude-worktrees-try-' + n}`);
  const files = [];
  for (let made = 0; made < messages;) {
    const sessionId = uuid();
    const slug = slugs[Math.floor(random() ** 2 * slugs.length)];
    const at = nowMs - random() * days * DAY_MS;
    const main = { rel: `${slug}/${sessionId}.jsonl`, kind: 'main', slug, sessionId, agentId: null, wfId: null, at, answers: between(10, 400) };
    files.push(main);
    made += main.answers;
    const agents = random() < 0.5 ? between(1, 25) : 0;
    const wfId = random() < 0.1 ? `wf_${hex(8)}-${hex(3)}` : null;
    for (let i = 0; i < agents; i++) {
      const agentId = `a${hex(16)}`;
      const dir = `${slug}/${sessionId}/subagents/${wfId ? `workflows/${wfId}/` : ''}`;
      const agent = { rel: `${dir}agent-${agentId}.jsonl`, kind: wfId ? 'workflow' : 'subagent', slug, sessionId, agentId, wfId, at: at + i * 60000, answers: between(5, 60) };
      files.push(agent);
      made += agent.answers;
    }
  }
  return files.sort((a, b) => a.at - b.at);
}

const MODELS = ['claude-opus-5-6', 'claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5-20251001'];

function answerRow(file, n, id, random) {
  const written = Math.floor(random() * 4000);
  return {
    message_id: id, session_id: file.sessionId, kind: file.kind, slug: file.slug, wf_id: file.wfId, agent_id: file.agentId,
    owner_birth_ms: Math.floor(file.at), model: MODELS[file.kind === 'main' ? 0 : file.answers % MODELS.length], ts_ms: Math.floor(file.at) + n * 20000,
    input: 2 + n % 9, output: Math.floor(random() * 3000), cache_write: written, cache_write_5m: 0, cache_write_1h: written, cache_read: 20000 + n * 700,
    thinking: null, finalized: 1, stop_reason: n % 5 ? 'tool_use' : 'end_turn',
  };
}

function fileRow(file, answers) {
  const { rel, kind, slug, sessionId, agentId, wfId, at } = file;
  const hash = 'v1:' + rel.replace(/[^a-z0-9]/gi, '').slice(-40).padStart(40, '0');
  const size = answers * 3000;
  return {
    rel_path: rel, kind, slug, session_id: sessionId, agent_id: agentId, wf_id: wfId,
    size, mtime_ms: Math.floor(at), birthtime_ms: Math.floor(at), head_hash: hash, indexed_bytes: size, tail_hash: hash.slice(3),
  };
}

/** token-usage.db by the store itself: the first tenth as the first read of everything does it, the rest piece by piece as the days bring it. */
function makeTokens(options, nowMs) {
  const store = require(path.join(options.app, 'token-usage'));
  const random = seeded(7);
  const never = () => 0;
  const started = store.init({ projectsDir: path.join(options.dataDir, 'no-projects'), dataDir: options.dataDir, clock: { now: () => nowMs, setTimeout: never, clearTimeout: never } });
  if (started.error) throw new Error(started.error);
  const files = planFiles(options, nowMs, random);
  const id = () => 'msg_01' + Array.from({ length: 22 }, () => LETTERS[Math.floor(random() * LETTERS.length)]).join('');
  const meta = (key) => store._handle().prepare('UPDATE meta SET value = ? WHERE key = ?').run('1', key);
  let before = null;
  files.forEach((file, at) => {
    if (at === Math.floor(files.length / 10)) { store.createIndexes(store._handle()); meta('indexes_built'); }
    const rows = Array.from({ length: file.answers }, (_, n) => answerRow(file, n, id(), random));
    // One session in twenty goes on in a new file, which begins with a copy of what was before.
    if (before && file.kind === 'main' && random() < 0.05) rows.unshift(...before);
    if (file.kind === 'main') before = rows.slice(0, 200);
    const EACH = 40;
    for (let from = 0, seq = 0; from < rows.length; from += EACH, seq++) {
      const last = from + EACH >= rows.length;
      const done = store.applyChunk({ gen: store._gen(), rel_path: file.rel, seq, last, fullRescan: false, lines_skipped: 0, resumed_from: 0,
        fileRow: fileRow(file, rows.length), candidates: rows.slice(from, from + EACH), compactions: [] });
      if (!done.ok) throw new Error(JSON.stringify(done));
    }
  });
  meta('backfill_done');
  if (options.older) {
    // As versions before token-usage-tidy.js left it: the owner of each answer a second time, and two more indexes.
    const db = store._handle();
    db.exec('INSERT OR IGNORE INTO sightings SELECT message_id, file_id FROM responses');
    db.exec('CREATE INDEX IF NOT EXISTS idx_resp_day_slug ON responses (local_day, slug); CREATE INDEX IF NOT EXISTS idx_resp_model ON responses (model)');
    db.exec("DELETE FROM meta WHERE key = 'last_tidy'");
  }
  // A transcript that Claude Code deleted meanwhile keeps its rows and is marked.
  const gone = store._handle().prepare('UPDATE files SET missing_since = mtime_ms + ? WHERE mtime_ms < ?').run(KEPT_DAYS * DAY_MS, nowMs - KEPT_DAYS * DAY_MS).changes;
  const wal = sizeOf(path.join(options.dataDir, 'token-usage.db-wal'));
  store.close();
  return { files: files.length, gone, wal };
}

/** switchboard.db by db.js: each session is written several times, as it is while it goes on. The text is that of this program's own documents and code. */
function makeSessions(options, nowMs) {
  const db = require(path.join(options.app, 'db'));
  const random = seeded(11);
  const root = path.join(__dirname, '..');
  const from = [...fs.readdirSync(path.join(root, 'docs')).filter((f) => f.endsWith('.md')).map((f) => path.join(root, 'docs', f)),
    ...fs.readdirSync(root).filter((f) => f.endsWith('.js')).map((f) => path.join(root, f))];
  const lines = from.flatMap((f) => fs.readFileSync(f, 'utf8').split('\n')).map((line) => line.trim()).filter((line) => line.length > 20);
  const TEXT_CONTENT_CAP = 8000; // harnesses/claude.js
  const files = [];
  while (files.length < options.sessions) files.push(...planFiles({ messages: 2000, days: options.days }, nowMs, random).filter((file) => file.kind === 'main'));
  files.length = options.sessions;
  files.sort((a, b) => a.at - b.at);
  const texts = files.map(() => '');
  const write = (n, part) => {
    const file = files[n];
    const whole = n % 10 < 7 ? TEXT_CONTENT_CAP : 600 * (n % 10); // most sessions have more text than is kept
    while (texts[n].length < whole * part) texts[n] += lines[Math.floor(random() * lines.length)].slice(0, 500) + '\n';
    const at = new Date(file.at).toISOString();
    const summary = texts[n].slice(0, 120);
    const row = {
      sessionId: file.sessionId, folder: file.slug, projectPath: 'C:\\' + file.slug.slice(3), summary, firstPrompt: summary, created: at, modified: at, messageCount: file.answers,
      slug: 'a-quiet-harbor', aiTitle: summary.slice(0, 50), fileMtime: at, customTitle: null, textContent: texts[n], headHash: 'v5:' + file.sessionId, indexedBytes: 1e6,
      firstTimestamp: at, lastTimestamp: at, cwd: 'C:\\' + file.slug.slice(3), scripted: 0, pulls: null, forkedFrom: null, cloud: null,
    };
    db.upsertCachedSessions([row]);
    db.upsertSearchEntries([{ id: file.sessionId, type: 'session', folder: file.slug, title: `${row.aiTitle} ${summary}`, body: options.older ? texts[n] : '' }]);
  };
  // Twenty go on at the same time.
  for (let first = 0; first < files.length; first += 20) {
    for (const part of [0.1, 0.4, 1]) for (let n = first; n < Math.min(first + 20, files.length); n++) write(n, part);
  }
  const wal = sizeOf(path.join(options.dataDir, 'switchboard.db-wal'));
  db.closeDb();
  return { sessions: files.length, wal };
}

function make(options) {
  const real = (p) => fs.realpathSync.native(p); // the native one knows the short names of Windows (RUNNER~1)
  fs.mkdirSync(options.dataDir, { recursive: true });
  if (!real(options.dataDir).startsWith(real(os.tmpdir()) + path.sep)) throw new Error(`--make writes only below ${os.tmpdir()}`);
  if (path.resolve(process.env.SWITCHBOARD_DATA_DIR || '.') !== options.dataDir) throw new Error('SWITCHBOARD_DATA_DIR has to name the same folder');
  if (DATABASES.some((name) => fs.existsSync(path.join(options.dataDir, name)))) throw new Error('there is a database in that folder already');
  const nowMs = Date.now();
  return { tokens: makeTokens(options, nowMs), sessions: makeSessions(options, nowMs) };
}

if (require.main === module) {
  try {
    const options = parseArgs(process.argv.slice(2));
    const made = options.make ? make(options) : null;
    const Database = require(require.resolve('better-sqlite3', { paths: [options.app] }));
    const looks = DATABASES.map((name) => path.join(options.dataDir, name)).filter((file) => fs.existsSync(file)).map((file) => lookAt(file, Database));
    if (options.json) console.log(JSON.stringify({ made, looks }));
    else console.log([made && `made: ${JSON.stringify(made)}`, ...looks.map(asText)].filter(Boolean).join('\n\n'));
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}

module.exports = { parseArgs, lookAt, asText, planFiles, make };
