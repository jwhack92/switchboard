const path = require('path');
const fs = require('fs');
const { writesHere } = require('./worktree-folder');
const { headLines } = require('./session-head');

/**
 * Loads after the reloader line of main.js: a change here needs an app restart.
 * Every change of a live session's id (fork, plan-accept, /clear, /resume) goes through one rekey().
 * The clear pass follows a /clear only by a note that carries the terminal's own tag.
 * followProgram follows what the program in the terminal says itself, whatever led there (cli-status.js).
 * Whichever comes first moves the session; the others then find it under the new id.
 * resolveInputSession follows the newest earlier id for 5 s, for typed input and resize only.
 * keyOf answers the key under which the live list holds a record.
 * Call init(ctx) once with shared context.
 */
let PROJECTS_DIR, activeSessions, sendToOwner, rekeyOwner, log, rekeyMcpServer;
let copySessionAssignment, copyLabels, rekeyPlanLinks, rekeyScheduleSession, copyStar, copyKeepCopy, readClearOrigin, broadcast, ownerId, now, setTimer, clearTimer;
let isOpening, copyHandoffOff, copyStartOptions, rekeyAside, rekeyNext, linkParts, waitingRekeyed, getMeta, resumed, rekeySets, rekeyRemoved;
let clearFolders = new Map(); // by folderKey
let platform = process.platform;

function init(ctx) {
  for (const state of clearFolders.values()) {
    if (state.timer) clearTimer(state.timer);
  }
  clearFolders = new Map();
  PROJECTS_DIR = ctx.PROJECTS_DIR;
  activeSessions = ctx.activeSessions;
  // A fork is only meaningful to the window displaying the session, and the
  // session's id changes, so ownership has to be re-keyed in the same breath.
  // Both default to no-ops so the unit tests can init without Electron.
  sendToOwner = ctx.sendToOwner || (() => false);
  rekeyOwner = ctx.rekeyOwner || (() => {});
  log = ctx.log;
  platform = ctx.platform || process.platform;
  rekeyMcpServer = ctx.rekeyMcpServer;
  copySessionAssignment = ctx.copySessionAssignment || (() => {});
  rekeyPlanLinks = ctx.rekeyPlanLinks || (() => {});
  rekeyScheduleSession = ctx.rekeyScheduleSession || (() => {});
  copyStar = ctx.copyStar || (() => {});
  copyLabels = ctx.copyLabels || (() => {});
  copyKeepCopy = ctx.copyKeepCopy || (() => {});
  copyHandoffOff = ctx.copyHandoffOff || (() => {});
  copyStartOptions = ctx.copyStartOptions || (() => {}); // it is the same program, started with the same
  rekeyAside = ctx.rekeyAside || (() => {});
  rekeyNext = ctx.rekeyNext || (() => {});
  linkParts = ctx.linkParts || (() => {});
  rekeySets = ctx.rekeySets || (() => {});
  rekeyRemoved = ctx.rekeyRemoved || (() => {});
  waitingRekeyed = ctx.waitingRekeyed || (() => {});
  getMeta = ctx.getMeta || (() => null);
  resumed = ctx.resumed || (() => {});
  readClearOrigin = ctx.readClearOrigin || (() => null);
  broadcast = ctx.broadcast || (() => {});
  ownerId = ctx.ownerId || (() => null);
  isOpening = ctx.isOpening || (() => false);
  now = ctx.now || (() => Date.now());
  setTimer = ctx.setTimer || setTimeout;
  clearTimer = ctx.clearTimer || clearTimeout;
}

/**
 * What two names of one project folder have in common. A session's folder name
 * is worked out from its path, the watcher reports the name on disk, and on
 * Windows the two can differ in capitals: Claude once started from c:\work
 * made c--work, and C:\work lands in the same folder.
 */
function folderKey(folder) {
  return platform === 'win32' && typeof folder === 'string' ? folder.toLowerCase() : folder;
}

/**
 * The key under which the live list holds THIS record (the same object), or
 * null. Two callers ask, both in main.js: the exit code, before it touches the
 * id a terminal started with, and the stall report, for the id the record
 * lives under at that moment. It tries startId when one is given, then
 * session.realSessionId, then looks through the list.
 */
function keyOf(session, startId) {
  if (!session || !activeSessions) return null;
  if (startId != null && activeSessions.get(startId) === session) return startId;
  if (session.realSessionId != null && activeSessions.get(session.realSessionId) === session) return session.realSessionId;
  for (const [key, held] of activeSessions) {
    if (held === session) return key;
  }
  return null;
}

/**
 * An old id stops pointing at the terminal that moved on as soon as another
 * terminal is started under that id. main.js calls this when open-terminal
 * starts a terminal under `id`. From then on resolveLiveSession (main.js)
 * follows the id to no other terminal, so once the new terminal has ended a
 * Stop under the id is answered 'not running', without rekeyedTo.
 * Every record of the live list that has `id` among its priorIds gets a NEW
 * array without it; the array is never changed in place.
 */
function forgetPriorId(id) {
  if (!activeSessions || typeof id !== 'string' || id === '') return;
  for (const session of activeSessions.values()) {
    if (session && Array.isArray(session.priorIds) && session.priorIds.includes(id)) {
      session.priorIds = session.priorIds.filter((prior) => prior !== id);
    }
  }
}

// --- Fork / plan-accept detection ---

/** Read first few lines of a new .jsonl to extract signals.
 *  Skips file-history-snapshot lines which can be very large (tens of KB)
 *  and reads on until it has the first user/assistant entry, whole: a pasted
 *  screenshot makes that one line larger than a block of 512 KB. */
function readNewSessionSignals(filePath) {
  try {
    let forkedFrom = null;
    let planContent = false;
    let slug = null;
    let parentSessionId = null;
    let derivedFrom = null;
    let firstMessageMs = null; // stays null while there is no whole message
    for (const line of headLines(filePath, () => true)) {
      const entry = JSON.parse(line); // throws while the line is still being written: no signals yet
      // Skip snapshot lines — they carry no fork/session signals
      if (entry && entry.type === 'file-history-snapshot') continue;
      if (entry.forkedFrom) forkedFrom = entry.forkedFrom.sessionId;
      if (entry.planContent) planContent = true;
      if (entry.slug && !slug) slug = entry.slug;
      if (entry.sessionId && !parentSessionId) parentSessionId = entry.sessionId;
      if (entry.type === 'derived-from' && Array.isArray(entry.sessions)) derivedFrom = entry.sessions.filter(Boolean);
      // Only up to the first user or assistant message
      if (entry.type === 'user' || entry.type === 'assistant') { firstMessageMs = Date.parse(entry.timestamp) || 0; break; }
    }
    return { forkedFrom, planContent, slug, parentSessionId, derivedFrom, firstMessageMs };
  } catch {
    return { forkedFrom: null, planContent: false, slug: null, parentSessionId: null, derivedFrom: null, firstMessageMs: null };
  }
}

function validClearNote(note, id) {
  return !!note && typeof note === 'object' && !Array.isArray(note)
    && note.v === 1 && note.session_id === id && note.source === 'clear'
    && typeof note.host_token === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(note.host_token)
    && Number.isFinite(note.ts);
}

/** Read tail of old session file for ExitPlanMode and slug */
function readOldSessionTail(filePath) {
  try {
    const stat = fs.statSync(filePath);
    const size = stat.size;
    const readSize = Math.min(size, 8192);
    const buf = Buffer.alloc(readSize);
    const fd = fs.openSync(filePath, 'r');
    fs.readSync(fd, buf, 0, readSize, size - readSize);
    fs.closeSync(fd);
    const tail = buf.toString('utf8');
    const hasExitPlanMode = tail.includes('ExitPlanMode');
    // Extract slug from tail (last occurrence)
    let slug = null;
    const slugMatches = tail.match(/"slug"\s*:\s*"([^"]+)"/g);
    if (slugMatches) {
      const last = slugMatches[slugMatches.length - 1].match(/"slug"\s*:\s*"([^"]+)"/);
      if (last) slug = last[1];
    }
    return { hasExitPlanMode, slug };
  } catch {
    return { hasExitPlanMode: false, slug: null };
  }
}

function holderOf(id, except) {
  const keyed = activeSessions.get(id);
  if (keyed !== undefined && keyed !== except) return id;
  for (const [key, held] of activeSessions) {
    if (held !== except && !held.exited && Array.isArray(held.priorIds) && held.priorIds.includes(id)) return key;
  }
  return null;
}

/** The record is filed where its conversation is, as when that is opened by a click: main.js goes by it when a track is deleted, projects.js when a plan item is ticked. */
function takeAssignment(session, id) {
  let own = null;
  try { own = getMeta(id); } catch (err) { log.warn(`[session-transition] no project read for ${id}: ${err && err.message}`); }
  session.projectId = own?.projectId || null;
  session.trackId = (own?.projectId && own.trackId) || null;
}

function rekey(session, oldId, newId, kind, signals) {
  if (newId === oldId) return false;
  // A note or a look at the files can come after the program has said that it is no longer there.
  if (session.leftIds?.includes(newId)) {
    log.info(`[session-transition] ${oldId} stays: its program has left ${newId} again (${kind})`);
    return false;
  }
  const holderKey = holderOf(newId, session);
  if (holderKey !== null) {
    log.warn(`[session-transition] refused old=${oldId} new=${newId} kind=${kind} holder=${holderKey}`);
    return false;
  }
  log.info(`[session-transition] ${oldId} → ${newId} (${kind})`);
  session.knownJsonlFiles = new Set(signals.currentFiles);
  session.realSessionId = newId;
  // Update slug from new session
  if (signals.slug) session.sessionSlug = signals.slug;
  // Jason's answer CK-A (forgetPriorId): a missed id another record holds now is not an earlier id of this one.
  const missed = (signals.missedIds || []).filter((id) => holderOf(id, session) === null);
  // Remember where this session used to live. A re-key DELETES the old
  // key, so anything still holding the old id — most importantly a
  // tear-off whose adopt payload has not been delivered yet — would
  // otherwise look it up, find nothing, and conclude the session had
  // exited, when in fact it is alive under a new id and still billing.
  // See the adopt delivery in main.js's createWindow.
  session.priorIds = [...(session.priorIds || []), ...missed, oldId];
  // What a /resume left is no part of what goes on here: whoever wants that conversation has to open it.
  if (kind === 'resume') session.leftByResume = [...session.priorIds];
  session.rekeyedAtMs = now();
  activeSessions.delete(oldId);
  activeSessions.set(newId, session);
  // Re-key MCP server to match new session ID
  rekeyMcpServer(oldId, newId);
  // Ownership must move with the id BEFORE the notification, or the send
  // below would look up a session id nobody owns any more.
  rekeyOwner(oldId, newId);
  if (kind === 'resume') takeAssignment(session, newId);
  // A conversation that was there already has all of these of its own, and the one that was left keeps them.
  const followUps = kind === 'resume' ? [['resumed', resumed]] : [
    ['copySessionAssignment', copySessionAssignment],
    ['rekeyPlanLinks', rekeyPlanLinks],
    ['rekeyScheduleSession', rekeyScheduleSession],
    // With an accepted plan linkParts takes the pin over. A fork leaves both with the session it was made from.
    ...(['clear', 'teleport'].includes(kind) ? [['copyStar', copyStar]] : []),
    ...(kind === 'fork' ? [] : [['copyKeepCopy', copyKeepCopy]]),
    ['copyLabels', copyLabels],
    ['rekeyRemoved', rekeyRemoved],
    ['rekeyAside', rekeyAside],
    ['rekeyNext', rekeyNext],
    ['copyStartOptions', copyStartOptions],
    ['copyHandoffOff', copyHandoffOff],
    // One that was taken over from the cloud goes on from nothing that is here: no link leads a set of sessions to it.
    kind === 'teleport' ? ['rekeySets', rekeySets] : ['linkParts', (from, to) => linkParts(from, to, kind)],
  ];
  for (const [name, followUp] of followUps) {
    try {
      followUp(oldId, newId);
    } catch (err) {
      log.warn(`[session-transition] follow-up failed name=${name} old=${oldId} new=${newId} error=${err && err.message}`);
    }
  }
  if (kind === 'clear') {
    sendToOwner(newId, 'session-forked', oldId, newId, 'clear', { clearedAtMs: signals.clearedAtMs });
  } else if (kind === 'resume') {
    sendToOwner(newId, 'session-forked', oldId, newId, 'resume');
  } else {
    sendToOwner(newId, 'session-forked', oldId, newId);
  }
  broadcast('session-owner-changed', { sessionId: newId, windowId: ownerId(newId) });
  broadcast('session-owner-changed', { sessionId: oldId, windowId: null });
  waitingRekeyed(session);
  return true;
}

/**
 * A session taken over from the cloud has the id that teleport gave it, and its
 * terminal was started under one of ours, which no conversation ever had: so the
 * new one goes on from nothing (cloud-sessions.js).
 */
function followTeleport(session, oldId, newId) {
  if (!activeSessions || activeSessions.get(oldId) !== session) return false;
  let currentFiles = [];
  try { currentFiles = fs.readdirSync(path.join(PROJECTS_DIR, session.projectFolder)).filter((f) => f.endsWith('.jsonl')); } catch {}
  return rekey(session, oldId, newId, 'teleport', { currentFiles });
}

function clearNoteMemo() {
  const notes = new Map();
  return (id) => {
    if (!notes.has(id)) notes.set(id, readClearOrigin(id));
    return notes.get(id);
  };
}

function isClearEligible(session, folder) {
  return folderKey(session.projectFolder) === folderKey(folder) && !!session.hostToken && !session.exited && !session.isPlainTerminal
    && !!session.knownJsonlFiles;
}

function walkBack(note, key, priorIds, noteOf) {
  const earlier = Array.isArray(priorIds) ? priorIds : [];
  const missed = [];
  const visited = new Set([note.session_id]);
  let current = note;
  for (let hops = 0; ; hops++) {
    if (typeof current.cleared_from !== 'string') return missed;
    const prior = Array.isArray(current.prior) ? current.prior.filter((id) => typeof id === 'string').slice(0, 8) : [];
    for (const id of [current.cleared_from, ...prior]) {
      if (id === key || earlier.includes(id)) return missed;
      missed.push(id);
    }
    const nextId = current.cleared_from;
    if (hops === 8 || visited.has(nextId)) return null;
    const next = noteOf(nextId);
    if (!validClearNote(next, nextId) || next.host_token !== note.host_token) return null;
    visited.add(nextId);
    current = next;
  }
}

function clearPass(folder, currentFiles, noteOf) {
  const eligible = [...activeSessions].filter(([, session]) => isClearEligible(session, folder));
  let state = clearFolders.get(folderKey(folder));
  if (eligible.length === 0) {
    if (state && state.timer) clearTimer(state.timer);
    clearFolders.delete(folderKey(folder));
    return;
  }
  if (!state) {
    state = { files: new Map(), timer: null };
    clearFolders.set(folderKey(folder), state);
  }
  const knownToAll = (file) => eligible.every(([, session]) => session.knownJsonlFiles.has(file));
  const held = (id) => {
    if (holderOf(id) === null) return false;
    state.files.delete(id);
    return true;
  };
  const end = (id, outcome) => {
    const entry = state.files.get(id);
    if (entry) entry.outcome = outcome;
    else state.files.set(id, { firstSeenMs: now(), outcome });
  };

  for (const [id, entry] of [...state.files]) {
    if (!currentFiles.includes(id + '.jsonl') || (entry.outcome !== null && knownToAll(id + '.jsonl'))) state.files.delete(id);
  }

  const agreeing = [];
  currentFiles.forEach((file, order) => {
    const id = path.basename(file, '.jsonl');
    const entry = state.files.get(id);
    if (entry ? entry.outcome !== null : knownToAll(file)) return;
    if (held(id)) return;
    const note = noteOf(id);
    if (!validClearNote(note, id)) {
      if (!entry) state.files.set(id, { firstSeenMs: now(), outcome: null });
      if (now() - state.files.get(id).firstSeenMs >= 60000) {
        end(id, 'no note');
        log.info(`[clear-detect] new=${id} tag=none not followed: no note after 60 s`);
      }
      return;
    }
    const tag = note.host_token.slice(0, 8);
    const terminal = eligible.find(([, session]) => session.hostToken === note.host_token);
    if (!terminal) {
      end(id, 'no terminal');
      log.info(`[clear-detect] new=${id} tag=${tag} not followed: no live terminal has this tag`);
      return;
    }
    const missed = walkBack(note, terminal[0], terminal[1].priorIds, noteOf);
    if (missed === null) {
      end(id, 'no lead');
      log.warn(`[clear-detect] new=${id} tag=${tag} not followed: old id does not lead back to this terminal`);
      return;
    }
    agreeing.push({ id, session: terminal[1], ts: note.ts, tag, missed, order, look: entry ? 'recheck' : 'first' });
  });

  for (const [key, session] of eligible) {
    const mine = agreeing.filter((found) => found.session === session);
    if (mine.length === 0) continue;
    const chosen = mine.reduce((best, found) => (found.ts > best.ts ? found : best));
    const missedIds = [];
    const add = (id) => { if (id !== chosen.id && !missedIds.includes(id)) missedIds.push(id); };
    [...chosen.missed].reverse().forEach(add);
    mine.filter((found) => found !== chosen).sort((a, b) => a.ts - b.ts || a.order - b.order).forEach((found) => add(found.id));
    const clearedAtMs = chosen.ts * 1000;
    if (rekey(session, key, chosen.id, 'clear', { clearedAtMs, missedIds, currentFiles })) {
      log.info(`[clear-detect] new=${chosen.id} tag=${chosen.tag} followed: old=${key} look=${chosen.look} afterMs=${now() - clearedAtMs}`);
    } else {
      end(chosen.id, 'refused');
    }
  }

  for (const id of [...state.files.keys()]) held(id);
  const waits = [...state.files.values()].some((entry) => entry.outcome === null);
  if (waits && !state.timer) {
    state.timer = setTimer(() => {
      state.timer = null;
      let files;
      try {
        files = fs.readdirSync(path.join(PROJECTS_DIR, folder)).filter(f => f.endsWith('.jsonl'));
      } catch { clearFolders.delete(folderKey(folder)); return; }
      clearPass(folder, files, clearNoteMemo());
    }, 2000);
  } else if (!waits && state.timer) {
    clearTimer(state.timer);
    state.timer = null;
  }
}

// --- What the program says itself ---

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SINCE_SLACK_MS = 2000; // a file system may keep times to two seconds
// The message of an accepted plan is made before the SessionEnd hooks run, sessionSince is set after them. A hook has ten minutes.
const PLAN_SLACK_MS = 600_000;

const transcriptOf = (folder, id) => path.join(PROJECTS_DIR, folder, id + '.jsonl');

/**
 * The program in this terminal is on the session `id` now, by its status file
 * (cli-status.js onMoved). It is followed as soon as that conversation has its
 * first message on disk. After a /clear Claude Code 2.1.355 writes one by itself,
 * the command, once its SessionStart hooks are done; nothing here relies on that.
 * A session without a conversation has no row, cannot be resumed, and is left out
 * when the app offers its sessions again (session-restore-plan.js). So until then
 * the terminal stays the one of the conversation that was left.
 */
function followProgram(session, id, sinceMs) {
  const key = keyOf(session);
  if (key === null || session.exited || session.isPlainTerminal || !session.projectFolder) return;
  const was = session.movedTo;
  session.movedTo = null;
  session.leftIds = (session.leftIds || []).filter((left) => left !== id);
  if (was && was.id !== key && was.id !== id) session.leftIds.push(was.id);
  if (typeof id !== 'string' || !ID.test(id) || id === key) return;
  session.movedTo = {
    id,
    sinceMs: Number.isFinite(sinceMs) ? sinceMs : null,
    seenAtMs: now(),
    // Begun by this move. Where a session writes is not known yet in a new worktree.
    isNew: !session.worktreeLaunch && !fs.existsSync(transcriptOf(session.projectFolder, id)),
    through: goneThrough(session, key, was),
    told: false,
  };
  if (!followMoved(session, key)) log.info(`[follow] session=${key} its program is on ${id} now, not followed yet`);
  else followPass(session.projectFolder, []); // one that waited for the id this one had
}

/**
 * The conversations the program went through since `key` without being followed,
 * each begun from the one before. Null when one of them was somebody else's, of
 * another terminal or folder: what begins after that does not go on from `key`.
 */
function goneThrough(session, key, was) {
  if (!was || was.id === key) return [];
  if (!was.through) return null;
  let folders = [];
  try { folders = fs.readdirSync(PROJECTS_DIR); } catch {}
  const folder = [session.projectFolder, ...folders].find((name) => fs.existsSync(transcriptOf(name, was.id)));
  if (folder) { // otherwise nothing was written there
    if (folder !== session.projectFolder && !session.worktreeLaunch) return null;
    const file = transcriptOf(folder, was.id);
    if (kindOfMove(session, was, key, file, readNewSessionSignals(file)) === 'resume') return null;
  }
  return [...was.through, was.id];
}

/** Whether the conversation in this file began with the move. A /resume can go to one that a /clear or a fork made long ago. */
function beganWithMove({ isNew, sinceMs }, file) {
  if (isNew || sinceMs === null) return isNew;
  try { return fs.statSync(file).birthtimeMs >= sinceMs - SINCE_SLACK_MS; } catch { return false; }
}

/** What the move was, or null while the head of the new conversation is still being written. */
function kindOfMove(session, moved, key, file, signals) {
  if (!beganWithMove(moved, file)) return 'resume';
  if (signals.firstMessageMs === null) return null;
  if (signals.forkedFrom === key) return 'fork';
  const own = [key, ...(session.priorIds || []), ...(moved.through || [])];
  const from = signals.derivedFrom?.filter((one) => own.includes(one.id));
  // A fork of something else, or begun out of a conversation that this terminal was not followed to.
  if (signals.forkedFrom || !(from?.length || moved.through)) return 'resume';
  // Older than the move: its file has only come into this folder now.
  const slack = signals.planContent ? PLAN_SLACK_MS : SINCE_SLACK_MS;
  if (moved.sinceMs !== null && signals.firstMessageMs && signals.firstMessageMs < moved.sinceMs - slack) return 'resume';
  if (signals.planContent) return 'plan-accept';
  if (!from) return 'clear'; // not every version says what a conversation was derived from
  if (from.some((one) => one.via === 'clear')) return 'clear';
  return from.some((one) => one.id === key) ? 'fork' : 'resume';
}

function followMoved(session, key) {
  const moved = session.movedTo;
  if (moved.id === key) { session.movedTo = null; return true; } // a note or the look at the files was first
  if (session.worktreeLaunch) return false;
  const file = transcriptOf(session.projectFolder, moved.id);
  if (!fs.existsSync(file)) return false;
  const refuse = (why) => {
    if (!moved.told) log.warn(`[follow] session=${key} not followed to ${moved.id}: ${why}`);
    moved.told = true;
    return false;
  };
  if (activeSessions.has(moved.id) || isOpening(moved.id)) return refuse('another terminal has it');
  const signals = readNewSessionSignals(file);
  const kind = kindOfMove(session, moved, key, file, signals);
  if (kind === null) return false;
  // Whoever had it once has left it, as when it is opened by a click.
  forgetPriorId(moved.id);
  let currentFiles;
  try { currentFiles = fs.readdirSync(path.dirname(file)).filter(f => f.endsWith('.jsonl')); } catch { return false; }
  session.movedTo = null;
  return rekey(session, key, moved.id, kind, { ...signals, currentFiles, clearedAtMs: moved.sinceMs ?? moved.seenAtMs });
}

/** The conversations some terminals have moved to may be in this folder now. */
function followPass(folder, currentFiles) {
  for (const [key, session] of [...activeSessions]) {
    const moved = session.movedTo;
    if (!moved || session.exited) continue;
    if (folderKey(session.projectFolder) === folderKey(folder)) followMoved(session, key);
    else if (!moved.told && currentFiles.includes(moved.id + '.jsonl')) {
      // Its files, its row and a restart all go by the project of the terminal.
      moved.told = true;
      log.warn(`[follow] session=${key} not followed to ${moved.id}: that is in ${folder}, not in ${session.projectFolder}`);
    }
  }
}

/** Detect fork or plan-accept transitions for active PTY sessions in a folder */
function detectSessionTransitions(folder) {
  const folderPath = path.join(PROJECTS_DIR, folder);
  let currentFiles;
  try {
    currentFiles = fs.readdirSync(folderPath).filter(f => f.endsWith('.jsonl'));
  } catch { return; }

  const noteOf = clearNoteMemo();
  const clearedIn = (file) => {
    const id = path.basename(file, '.jsonl');
    return validClearNote(noteOf(id), id) ? noteOf(id).host_token : null;
  };
  for (const [sessionId, session] of activeSessions) {
    const moved = session.movedTo;
    const begun = moved && beganWithMove(moved, transcriptOf(folder, moved.id)) ? moved.id : null;
    if (!writesHere(session, sessionId, folder, currentFiles, clearedIn, begun)) continue;
    log.info(`[worktree] session=${sessionId} writes to ${folder}, not ${session.projectFolder}`);
    session.projectFolder = folder;
    session.worktreeLaunch = false;
  }
  clearPass(folder, currentFiles, noteOf);

  for (const [sessionId, session] of [...activeSessions]) {
    if (session.exited || session.isPlainTerminal || !session.knownJsonlFiles || folderKey(session.projectFolder) !== folderKey(folder)) {
      continue;
    }

    const newFiles = currentFiles.filter(f => !session.knownJsonlFiles.has(f));

    if (newFiles.length > 0) log.debug(`[detect] session=${sessionId} folder=${folder} newFiles=${newFiles.length} knownCount=${session.knownJsonlFiles.size} currentCount=${currentFiles.length}`);

    if (newFiles.length === 0) continue;

    const emptyFiles = new Set(); // files with no signals yet (still being written)

    for (const newFile of newFiles) {
      const newFilePath = path.join(folderPath, newFile);
      const newId = path.basename(newFile, '.jsonl');
      const signals = readNewSessionSignals(newFilePath);

      // File exists but has no parseable content yet — skip and retry next cycle
      // But if the file's mtime is older than 1 hour, treat it as stale and archive it
      if (!signals.forkedFrom && !signals.parentSessionId && !signals.slug && !signals.planContent) {
        let stale = false;
        try {
          const mtime = fs.statSync(path.join(folderPath, newFile)).mtimeMs;
          if (Date.now() - mtime > 3600000) stale = true;
        } catch {}
        if (stale) {
          log.info(`[detect] session=${sessionId} archiving stale empty file=${newId}`);
        } else {
          emptyFiles.add(newFile);
        }
        continue;
      }

      log.debug(`[detect] session=${sessionId} checking newFile=${newId} signals=${JSON.stringify({forkedFrom: signals.forkedFrom||null, parentSessionId: signals.parentSessionId||null, slug: signals.slug||null})}`);

      // A fork made inside this session names it. A session started as a fork
      // waits for no file: it was told its id (buildLaunchArgs in
      // harnesses/claude.js), and what merely looks like its fork is not taken.
      // The program of another terminal that says it is there (followProgram) made it: it had been in this conversation too.
      let matched = signals.forkedFrom === sessionId && ![...activeSessions.values()].some((other) => other !== session && !other.exited && other.movedTo?.id === newId);

      // Plan-accept: shared slug + planContent + old session has ExitPlanMode
      if (!matched && signals.planContent && signals.slug) {
        const oldFilePath = path.join(folderPath, sessionId + '.jsonl');
        const oldTail = readOldSessionTail(oldFilePath);
        if (oldTail.hasExitPlanMode && oldTail.slug === signals.slug) {
          // Temporal check: new file created within 30s of old file's last modification
          try {
            const oldMtime = fs.statSync(oldFilePath).mtimeMs;
            const newMtime = fs.statSync(newFilePath).mtimeMs;
            if (Math.abs(newMtime - oldMtime) < 30000) {
              matched = true;
            }
          } catch {}
        }
      }

      if (matched) {
        const kind = signals.forkedFrom ? 'fork' : 'plan-accept';
        if (rekey(session, sessionId, newId, kind, { ...signals, currentFiles })) {
          break; // Only one transition per session per flush
        }
      }
    }

    // Update known files, but exclude empty ones so they get rechecked next cycle
    const updated = new Set(currentFiles);
    for (const f of emptyFiles) updated.delete(f);
    session.knownJsonlFiles = updated;
  }
  followPass(folder, currentFiles);
}

/** For typed input and resize only (main.js terminal-input, terminal-resize): a key pressed while a re-key lands must not be lost. Follows only the NEWEST earlier id, for 5 seconds. Everything else that must follow an old id for good uses resolveLiveSession in main.js; stop-session follows neither. */
function resolveInputSession(sessionId, nowMs) {
  const session = activeSessions.get(sessionId);
  if (session !== undefined) return { id: sessionId, session };
  if (typeof sessionId !== 'string' || sessionId === '') return null;
  for (const [key, held] of activeSessions) {
    if (held.exited || !Array.isArray(held.priorIds) || held.priorIds[held.priorIds.length - 1] !== sessionId) continue;
    if (typeof held.rekeyedAtMs === 'number' && nowMs - held.rekeyedAtMs <= 5000) return { id: key, session: held };
  }
  return null;
}


module.exports = { init, detectSessionTransitions, followProgram, followTeleport, keyOf, forgetPriorId, resolveInputSession };
