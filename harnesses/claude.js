// Claude Code harness.
//
// Owns everything that is specific to how the `claude` CLI stores sessions on
// disk and how it is launched:
//
//   - transcript layout: ~/.claude/projects/<encoded-project>/<sessionId>.jsonl
//   - transcript format: one JSON object per line
//   - launch flags: --session-id / --resume / --fork-session / …
//
// Nothing outside this file should assume any of that. See harnesses/index.js
// for the shape every harness implements.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { scanLineRanges, withoutLongTexts, CUT } = require('../jsonl-scan');
const { ROW_TAG } = require('../session-row-version');
const { encodeProjectPath, belongsToFolder } = require('../encode-project-path');
const { deriveProjectPath, resolveWorktreePath } = require('../derive-project-path');
const { withLine } = require('../public/pull-requests');
const { sourceOf } = require('../public/session-origin');
const CloudLink = require('../public/cloud-link');
const { messageWords } = require('../values');

const id = 'claude';
const label = 'Claude';
const binary = 'claude';

// --- Layout ---

function sessionsRoot() {
  return path.join(os.homedir(), '.claude', 'projects');
}

/**
 * Is there anything to index here?
 *
 * Deliberately NOT a check for the binary on PATH: the packaged app inherits a
 * minimal environment from the Dock, while sessions are launched through a
 * login shell that sources the user's profile — so the main process's PATH is
 * not the PATH a session actually runs under, and probing it reported every CLI
 * as missing. Whether a CLI can be started is left to the launch itself, which
 * surfaces the shell's own error.
 * On Windows, sessions start claude.exe directly (launch-plan.js), without a login shell: only the app's PATH is searched.
 */
function available() {
  return fs.existsSync(sessionsRoot());
}

/** Folder keys under sessionsRoot(). For Claude these are encoded project paths. */
function listFolders() {
  try {
    return fs.readdirSync(sessionsRoot(), { withFileTypes: true })
      .filter(d => d.isDirectory() && d.name !== '.git')
      .map(d => d.name);
  } catch {
    return [];
  }
}

function folderPath(folder) {
  return path.join(sessionsRoot(), folder);
}

/** Which folder a project's sessions live in. */
function folderForProject(projectPath) {
  return encodeProjectPath(projectPath);
}

/** Transcript files inside a folder, as absolute paths. */
function listTranscripts(folder) {
  try {
    const dir = folderPath(folder);
    return fs.readdirSync(dir)
      .filter(f => f.endsWith('.jsonl'))
      .map(f => path.join(dir, f));
  } catch {
    return [];
  }
}

/**
 * Absolute transcript path for a cached row. `sessionFile` is authoritative
 * when present; rows written before that column existed reconstruct the path
 * from folder + sessionId, which is exactly how Claude names its files.
 */
function transcriptPath({ sessionId, folder, sessionFile }) {
  if (sessionFile) return sessionFile;
  return path.join(folderPath(folder), sessionId + '.jsonl');
}

// --- Transcript parsing ---

const HEAD_BYTES = 4096;          // guard window for append-only transcripts
const TEXT_CONTENT_CAP = 8000;    // how much body text the search index keeps
const TEXT_LINE_CAP = 500;
const LONG_LINE = 2048;           // bytes. A shorter one is parsed sooner than looked through

function hashHead(fd, stat) {
  const n = Math.min(HEAD_BYTES, stat.size);
  if (n === 0) return '';
  const buf = Buffer.allocUnsafe(n);
  if (fs.readSync(fd, buf, 0, n, 0) !== n) throw new Error('JSONL head changed during read');
  // Tag the state so a change to WHAT is accumulated invalidates saved offsets:
  // a row resumed from an older offset would never see what is new.
  // Include file identity so an atomic replacement with the same prefix resets.
  return ROW_TAG + crypto.createHash('sha1')
    .update(`${stat.dev}:${stat.ino}:`).update(buf).digest('hex');
}

// The end of each long transcript this process has read: path -> { size, hash }.
const tails = new Map();
const TAIL_BYTES = 65536;
const LONG_FILE = 4 * 1024 * 1024;

function hashTail(fd, size) {
  const buf = Buffer.allocUnsafe(Math.min(TAIL_BYTES, size));
  if (fs.readSync(fd, buf, 0, buf.length, size - buf.length) !== buf.length) return null;
  return crypto.createHash('sha1').update(buf).digest('hex');
}

/**
 * A long transcript with another time, but the same size, beginning and end: something gave it a new
 * time and wrote nothing. That comes every hour for sessions that run. To read 200 MB for it again
 * stopped the app for more than a second.
 */
function wasOnlyTouched(fd, filePath, size) {
  const known = size >= LONG_FILE && tails.get(filePath);
  return !!known && known.size === size && known.hash === hashTail(fd, size);
}

/** Accumulator. Every field is either a first-occurrence or a running total,
 *  which is what makes resuming mid-file valid. */
function emptyState() {
  return { summary: '', messageCount: 0, textContent: '', slug: null, customTitle: null, aiTitle: null, firstTimestamp: null, lastTimestamp: null, cwd: null, scripted: null, pulls: null, forkedFrom: null, cloud: null };
}

function stateFrom(prev, folder) {
  return {
    summary: prev.summary || '',
    messageCount: prev.messageCount || 0,
    textContent: prev.textContent || '',
    slug: prev.slug || null,
    customTitle: prev.customTitle || null,
    aiTitle: prev.aiTitle || null,
    firstTimestamp: prev.firstTimestamp || null,
    lastTimestamp: prev.lastTimestamp || null,
    // A transcript that was moved here is looked at afresh: see applyEntry.
    cwd: (prev.folder === folder && prev.cwd) || null,
    scripted: prev.scripted ?? null,
    pulls: prev.pulls || null,
    forkedFrom: prev.forkedFrom || null,
    cloud: prev.cloud || null,
  };
}

const isText = (value) => typeof value === 'string' && value !== '';

const isMessage = (entry) => entry.type === 'user' || entry.type === 'assistant'
  || (entry.type === 'message' && (entry.role === 'user' || entry.role === 'assistant'));

/**
 * Whether somebody worked in the session with this record. A title, a summary, a mode or another
 * state is written long after that too, when the session is only looked at or tidied up. So are the
 * notes Claude Code puts between the messages in its own name, and what a /compact leaves behind.
 */
const isWork = (entry) => isMessage(entry) && !entry.isMeta && !entry.isCompactSummary;

/** The first text block of a record of any kind, whatever it is there. */
function firstText({ message: msg }) {
  if (typeof msg === 'string') return msg;
  return typeof msg?.content === 'string' ? msg.content : msg?.content?.[0]?.text;
}

function parsed(line) {
  try { return JSON.parse(line); } catch { return null; }
}

/**
 * Whether a text that was cut out of this record is one that applyEntry would look at: whatever that
 * reads has to stand here. Three things need not. Of isMeta and isCompactSummary only counts whether
 * there is something. An id in forkedFrom or sessions has 36 characters, with every one of them
 * written as an escape still fewer than are cut out, and a longer text is no id either way.
 */
function lacksText(entry, st) {
  if (!entry || typeof entry !== 'object') return false;
  const { type, role, timestamp, cwd, slug, customTitle, aiTitle, entrypoint, sessionId, prUrl } = entry;
  if ([type, role, timestamp, cwd, slug, customTitle, aiTitle, entrypoint, sessionId, prUrl].includes(CUT)) return true;
  return (!st.summary || st.textContent.length < TEXT_CONTENT_CAP) && firstText(entry) === CUT;
}

/** The same for the report of a cloud session. A long output is common, so only one that can hold an id is read whole. */
function lacksReport(entry, data, from, to) {
  const result = entry?.type === 'user' && entry.toolUseResult;
  return !!result && [result.sessionUrl, result.stdout].includes(CUT) && data.subarray(from, to).includes('session_');
}

function applyLine(data, from, to, st, folder, sessionId) {
  const short = to - from >= LONG_LINE ? withoutLongTexts(data, from, to) : null;
  if (short) {
    const entry = parsed(short);
    if (!lacksText(entry, st) && !lacksReport(entry, data, from, to)) return applyEntry(entry, st, folder, sessionId);
  }
  applyEntry(parsed(data.toString('utf8', from, to)), st, folder, sessionId);
}

function applyEntry(entry, st, folder, sessionId) {
  if (!entry || typeof entry !== 'object') return;

  // Only texts are taken from a record. The database refuses anything else, and
  // it refuses the whole folder with it: one odd record hid every session there.
  if (isText(entry.timestamp)) {
    if (!st.firstTimestamp || entry.timestamp < st.firstTimestamp) st.firstTimestamp = entry.timestamp;
    if (isWork(entry) && (!st.lastTimestamp || entry.timestamp > st.lastTimestamp)) st.lastTimestamp = entry.timestamp;
  }

  // The first directory that fits the folder is the one the session runs in. A
  // later one is only a cd. An earlier one that does not fit is where it was
  // before a fork or a move into a worktree.
  if (!st.cwd && typeof entry.cwd === 'string' && belongsToFolder(entry.cwd, folder)) st.cwd = entry.cwd;
  // How Claude Code was started stands in every message: "cli" in a terminal,
  // "sdk-cli" for claude -p, "sdk-ts" and "sdk-py" for the Agent SDK. One message
  // from anywhere else, and somebody has gone on with it: a session like others.
  if (isText(entry.entrypoint)) {
    st.scripted = entry.entrypoint.startsWith('sdk-') && st.scripted !== 0 ? 1 : 0;
  }
  st.pulls = withLine(st.pulls, entry, sessionId);
  st.cloud = CloudLink.withLine(st.cloud, entry, sessionId);
  if (!st.forkedFrom) st.forkedFrom = sourceOf(entry, sessionId);
  if (isText(entry.slug) && !st.slug) st.slug = entry.slug;
  if (entry.type === 'custom-title' && isText(entry.customTitle)) st.customTitle = entry.customTitle;
  if (entry.type === 'ai-title' && isText(entry.aiTitle)) st.aiTitle = entry.aiTitle;

  if (isMessage(entry)) st.messageCount++;

  // First text block only, and for any record that carries one. Upstream joins
  // every text block and pushes only for conversation records — a different
  // corpus, which would need a new head-hash tag (see hashHead) and another
  // re-index to make old and new rows consistent.
  const found = firstText(entry);
  const text = isText(found) ? found : '';

  if (!st.summary && (entry.type === 'user' || (entry.type === 'message' && entry.role === 'user'))) {
    // Skip local command messages (! prefix) — use the next real user message
    if (text && !/<bash-input>|<bash-stdout>|<local-command-caveat>/.test(text)) {
      // Use scheduled task name if present
      const taskMatch = text.match(/<scheduled-task\s+name="([^"]+)"/);
      st.summary = taskMatch ? 'Scheduled: ' + taskMatch[1] : text.slice(0, 120);
    }
  }

  if (text && st.textContent.length < TEXT_CONTENT_CAP) {
    st.textContent += text.slice(0, TEXT_LINE_CAP) + '\n';
  }
}

/**
 * What a message says, as the message history shows it: its text blocks. '' for anything else, that
 * is tool calls and their results, thinking, and records that are no message.
 */
function messageText(entry) {
  const role = entry?.type === 'message' ? entry.role : entry?.type;
  if (role !== 'user' && role !== 'assistant') return '';
  return messageWords(entry.message?.content || entry.content);
}

/**
 * Parse metadata in bounded chunks. A cached row lets append-only transcripts
 * resume at the previous newline instead of re-reading their entire history.
 * Head changes, replacement, truncation, or a changed file with no growth reset
 * the accumulator; a long one that was only touched does not (wasOnlyTouched). In-place edits beyond the head while also growing the file
 * are outside this append-only contract; a full re-index is needed for those.
 *
 * Null is also the answer for a transcript without a conversation. onUnread() is
 * called when it means that the file is there and could not be read, because
 * another program holds it for one or rewrote it meanwhile: then it has to be looked at again.
 */
function readSessionFile(filePath, folder, projectPath, prev = null, onUnread = () => {}) {
  const sessionId = path.basename(filePath, '.jsonl');
  let fd = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const stat = fs.fstatSync(fd);
    if (stat.isDirectory()) throw new Error('a folder has the name of a transcript'); // Windows would call it empty
    const fileMtime = stat.mtime.toISOString();
    const headHash = hashHead(fd, stat);
    const canResume = !!prev && !!headHash
      && prev.sessionId === sessionId && prev.headHash === headHash
      && Number.isSafeInteger(prev.indexedBytes) && prev.indexedBytes > 0
      && prev.indexedBytes <= stat.size
      && (prev.indexedBytes < stat.size || prev.fileMtime === fileMtime || wasOnlyTouched(fd, filePath, stat.size));
    const st = canResume ? stateFrom(prev, folder) : emptyState();
    const start = canResume ? prev.indexedBytes : 0;
    // Hash and scan the same descriptor and only the size captured above.
    // Concurrent appends are left for the next pass; read errors return null
    // rather than saving partial metadata under a supposedly up-to-date mtime.
    const { consumed, read, tail } = scanLineRanges(fd, start, (data, from, to) => applyLine(data, from, to, st, folder, sessionId), stat.size);
    const after = fs.fstatSync(fd);
    if (after.size < stat.size || (after.size === stat.size && after.mtimeMs !== stat.mtimeMs)) {
      onUnread();
      return null;
    }
    if (!st.summary || st.messageCount < 1) return null;
    if (stat.size >= LONG_FILE && !tail && consumed === stat.size) tails.set(filePath, { size: stat.size, hash: hashTail(fd, stat.size) });
    return {
      sessionId, folder, projectPath, cwd: st.cwd,
      summary: st.summary, firstPrompt: st.summary,
      created: st.firstTimestamp || stat.birthtime.toISOString(),
      modified: st.lastTimestamp || fileMtime,
      fileMtime,
      messageCount: st.messageCount, textContent: st.textContent,
      slug: st.slug, customTitle: st.customTitle, aiTitle: st.aiTitle,
      firstTimestamp: st.firstTimestamp, lastTimestamp: st.lastTimestamp,
      scripted: st.scripted, pulls: st.pulls, forkedFrom: st.forkedFrom, cloud: st.cloud,
      headHash,
      // A complete JSON value without a newline is displayed but cannot be
      // accumulated safely: re-read it next time instead of double-counting it.
      indexedBytes: tail ? 0 : consumed,
      bytesRead: read + Math.min(HEAD_BYTES, stat.size),
    };
  } catch (err) {
    if (err.code !== 'ENOENT') onUnread();
    return null;
  } finally {
    if (fd !== null) { try { fs.closeSync(fd); } catch {} }
  }
}

/**
 * Transcript records as the JSONL viewer wants them.
 *
 * Claude's own format IS the viewer's format — the viewer was written against
 * it — so this is identity. It exists so the viewer never has to know which
 * CLI wrote the file it is showing.
 */
function toViewerEntries(entries) {
  return entries;
}

// --- Activity signalling ---

// Claude marks a working session by prefixing its terminal title with a spinner
// frame, and an idle one with U+2733. Versions through 2.1.227 used braille;
// 2.1.228+ use the four rotating half-circle glyphs U+25D0-U+25D3.
//
// Both ranges are accepted because testing only braille stopped matching at
// that release, silently: measured across this machine's logs when the
// half-circles were added to main.js, busy=true appeared 0 times in 10,730
// title events, every one of them U+25D0 or U+25D1. (Upstream doctly/switchboard
// a8fe1e3 reached the same two ranges.)
const SPINNER_MIN = 0x2800, SPINNER_MAX = 0x28FF;
const HALF_CIRCLE_MIN = 0x25D0, HALF_CIRCLE_MAX = 0x25D3;
const IDLE_MARK = '\u2733'; // ✳

/** What an OSC 0 title says about the session: 'busy', 'idle', or nothing. */
function parseTitleState(title) {
  const first = String(title || '').charAt(0);
  if (!first) return null;
  const code = first.charCodeAt(0);
  if ((code >= SPINNER_MIN && code <= SPINNER_MAX) ||
      (code >= HALF_CIRCLE_MIN && code <= HALF_CIRCLE_MAX)) return 'busy';
  if (first === IDLE_MARK) return 'idle';
  return null;
}

// A notification used to be one of a few fixed sentences ("Claude needs your
// permission"). In logs since 2026-12-18 it is "Claude Code ·
// <session title>: <text>", the text being the question itself or the last reply.
const TITLED_NOTIFICATION = 'Claude Code \u00B7 ';

// The new form words a question and a finished reply alike, so the time since the
// title went idle decides: the CLI announces a question about 6 s after it and
// reminds of a finished turn about 60 s after it. In ten days of logs (321 first
// notices, checked against the transcripts) no question came later than 22.1 s
// and no reminder sooner than 30.9 s.
const QUESTION_WITHIN_MS = 30000;

/** The words of a notification without the prefix that names the session. */
function notificationText(message, title) {
  if (!message.startsWith(TITLED_NOTIFICATION)) return message;
  const rest = message.slice(TITLED_NOTIFICATION.length);
  // The title is the user's text and may hold ": " itself, so the known one is cut off whole.
  if (title && rest.startsWith(title + ': ')) return rest.slice(title.length + 2);
  const colon = rest.indexOf(': ');
  return colon < 0 ? rest : rest.slice(colon + 2);
}

/**
 * What an OSC 9 notification means: { kind, text }.
 *
 * kind  'attention' — the session is blocked on the user
 *       'idle'      — a reminder that a finished turn is waiting to be read
 *       null        — neither
 * text  the message without its "Claude Code · <title>: " prefix
 *
 * title, titleBusy and idleMs describe the session's OSC 0 title: its words, whether
 * it says working (undefined: it never said), and how long ago it went idle.
 * asked is the set of texts that were 'attention' since the session last worked: an
 * open question is announced again minutes later, in the same words.
 */
function classifyNotification(message, { title, titleBusy, idleMs, asked } = {}) {
  const whole = String(message || '');
  const text = notificationText(whole, title);
  if (text === whole) {
    // "Claude Code needs your attention", "…needs your approval for the plan",
    // "Claude needs your permission to use {tool}", "…wants to enter plan mode"
    if (/attention|approval|permission|needs your|wants to enter/i.test(text)) return { kind: 'attention', text };
    if (/waiting for your input/i.test(text)) return { kind: 'idle', text };
    return { kind: null, text };
  }
  // In the new form only a whole known sentence counts: the text is prose.
  if (/^Claude needs your permission(?:$|:| to use )/.test(text)
    || /^Claude Code (?:needs your attention|needs your approval|wants to enter plan mode)/.test(text)) return { kind: 'attention', text };
  if (/^Claude is waiting for your input\.?$/.test(text)) return { kind: 'idle', text };
  if (/^Claude Code login successful/.test(text)) return { kind: null, text };
  // The reminder has only been seen under an idle title; a question can arrive just ahead of it.
  if (titleBusy === true || asked?.has(text)) return { kind: 'attention', text };
  if (titleBusy === false && Number.isFinite(idleMs)) return { kind: idleMs < QUESTION_WITHIN_MS ? 'attention' : 'idle', text };
  return { kind: null, text };
}

// --- Launch ---

// The values `claude --effort` accepts. Checked rather than passed blind: a
// stored setting can outlive the claude version that understood it. The
// installed CLI does not fail the launch on an unknown value -- it warns and
// starts at the default effort -- but the allowlist still keeps one from
// reaching it. 'ultracode' is not a sixth level: `--effort ultracode` starts
// the session with ultracode on at xhigh effort. `claude --help` does not
// list it; read in the CLI itself, Claude Code 2.1.289.
const EFFORT_LEVELS = new Set(['low', 'medium', 'high', 'xhigh', 'max', 'ultracode']);

/**
 * Argv for the claude binary. Returned as an array so the caller can quote it
 * for the target shell rather than building a command string here.
 *
 * Two flags, because they answer two different questions:
 *
 *   startFresh — does this launch begin a NEW CONVERSATION? It picks
 *                --session-id over --resume and gates the positional first
 *                prompt. A session that died before writing a transcript has
 *                nothing to resume, so recovering it is a fresh start.
 *   isNew      — was this session created by THIS launch? It alone gates
 *                --worktree, because that flag CREATES a git worktree. The
 *                recovery case above may already have made one, and asking
 *                for a second breaks the launch.
 *
 * startFresh defaults to isNew, so a caller holding only one flag gets the
 * straightforward behaviour.
 */
function buildLaunchArgs({ sessionId, isNew, startFresh = isNew, options }) {
  const args = [];
  // These options accept multiple values. Keep them before the required
  // session selector so it ends their lists before the positional prompt.
  // Otherwise project attachments can consume a schedule's entire prompt
  // as one more --add-dir value, leaving an empty interactive session.
  if (options?.allowedTools) args.push('--allowedTools', String(options.allowedTools));
  if (options?.addDirs) {
    // Typed in the settings: one text with commas. A list is taken as it is,
    // because a folder's name may hold a comma.
    const dirs = Array.isArray(options.addDirs)
      ? options.addDirs
      : String(options.addDirs).split(',').map(d => d.trim()).filter(Boolean);
    for (const dir of dirs) args.push('--add-dir', dir);
  }
  // --worktree belongs up here with the other flags whose value is optional or
  // repeatable, and for the same reason: its name argument is optional, so if
  // it were emitted last a trailing positional prompt would be swallowed as the
  // worktree name. This is the bug 809b754 fixed for --add-dir, in the same
  // function. Putting it before the session selector means that selector always
  // terminates it. Latent today — nothing sets a positional prompt — and live
  // the moment upstream's scheduled-task launch arrives, which does.
  //
  // --worktree only applies when STARTING a session: it creates a fresh
  // isolated git worktree, and resuming must reuse the session's existing
  // directory. Gated on the raw isNew, NOT startFresh: a session can create its
  // worktree and still die before writing a transcript, so a recovery start
  // passing --worktree again risks a second one or a failed attach.
  if (isNew && options?.worktree) {
    args.push('--worktree');
    if (options.worktreeName) {
      args.push(String(options.worktreeName));
    }
  }
  if (options?.forkFrom) {
    args.push('--resume', String(options.forkFrom), '--fork-session');
    // The fork gets the id we know it by. Its transcript need not say what it was
    // forked from, and one of somebody else's can look the same. Claude Code takes
    // the two together since 2.0.73.
    args.push('--session-id', String(sessionId));
  } else if (startFresh) {
    args.push('--session-id', String(sessionId));
  } else {
    args.push('--resume', String(sessionId));
  }

  if (options) {
    if (options.dangerouslySkipPermissions) {
      args.push('--dangerously-skip-permissions');
    } else if (options.permissionMode) {
      args.push('--permission-mode', String(options.permissionMode));
    }
    // Empty leaves the choice to claude's own default.
    if (options.model) {
      args.push('--model', String(options.model));
    }
    if (EFFORT_LEVELS.has(options.effort)) {
      args.push('--effort', options.effort);
    }
    if (options.chrome) {
      args.push('--chrome');
    }
  }

  if (options?.appendSystemPrompt) {
    args.push('--append-system-prompt', String(options.appendSystemPrompt));
  }

  // A first prompt, as the positional argument. Only for a brand-new session:
  // a resume continues where it was, and a fork carries its parent's prompt.
  // One that starts with '-' ("- fix the tests") would be read as an option and
  // the launch refused, so a '--' goes before it. launch-plan.js puts main's own
  // flags ahead of that '--'.
  if (startFresh && !options?.forkFrom && options?.initialPrompt) {
    const prompt = String(options.initialPrompt);
    if (prompt.startsWith('-')) args.push('--');
    args.push(prompt);
  }

  return args;
}

/**
 * Argv that shows a running background session (claude --bg) in a terminal.
 * attachId: its short id, not the id of the conversation. Nothing else goes
 * along: the session keeps the settings it was started with.
 * https://code.claude.com/docs/en/agent-view#manage-sessions-from-the-shell
 */
const buildAttachArgs = (attachId) => ['attach', attachId];

module.exports = {
  id, label, binary,
  available, sessionsRoot, listFolders, folderPath, folderForProject,
  listTranscripts, transcriptPath,
  deriveProjectPath, resolveWorktreePath,
  readSessionFile, messageText, hashHead, toViewerEntries,
  parseTitleState, classifyNotification,
  buildLaunchArgs, buildAttachArgs,
};
