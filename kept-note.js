'use strict';
// kept-note.js: what a terminal that outlives the app carries of its session, so
// that the next start can make the session's record in activeSessions again.
//
//   noteOf(id, session, more)   the record -> a JSON object, kept with the terminal
//   isSame(a, b)                whether the two say the same, apart from when they were written
//   recordOf(note)              the note -> fields for the record; null when it is no such note
//
// What stands in for a password goes under `secret`: the word of the session's
// connection to the app and the mark of its terminal. The process with the terminals
// writes that on no disk, and nobody writes the note into a log. Pure: no Electron, no file system.

const VERSION = 1;

/** Taken over as they are. */
const PLAIN = [
  'realSessionId', 'priorIds', 'isPlainTerminal', 'projectPath', 'projectFolder', 'sessionSlug', 'worktreeLaunch',
  'terminalKind', 'attachedTo', 'cloud', 'takesOver', 'startedWith', 'projectId', 'trackId', 'formerTrackName', 'stopRequested',
  '_openedAt', '_cliBusy', '_busySince', '_oscIdle', '_idleSince', '_titleText', '_titleBusy', '_titleNow',
  'altScreen', 'inputModes', 'sizesAt', 'away', 'leftIds', 'leftByResume', 'rekeyedAtMs', 'movedTo',
];
const SIGNALS = ['busy', 'busySinceMs', 'needsYou', 'needsYouSinceMs', 'movedOn', 'enterAtMs'];
const RUN = ['id', 'scheduleId', 'state', 'seen', 'isNew'];

const pick = (from, names) => Object.fromEntries(names.filter((name) => from[name] != null).map((name) => [name, from[name]]));
const isText = (value) => typeof value === 'string' && value !== '';

/** at: how far the output had been read; now: the transcripts that are older than this are known. */
function noteOf(id, session, { at = 0, now = Date.now() } = {}) {
  return {
    v: VERSION, id, at, savedAt: now,
    ...pick(session, PLAIN),
    ...(session.sig && { sig: pick(session.sig, SIGNALS) }),
    ...(session._asked?.size && { asked: [...session._asked] }),
    ...(session._scheduleRun && { run: pick(session._scheduleRun, RUN) }),
    secret: { ...pick(session, ['hostToken']), ...(session.mcpServer && { mcp: pick(session.mcpServer, ['port', 'authToken']) }) },
    ...((session._cli?.pid || session.cliPid) && { cliPid: session._cli?.pid || session.cliPid }),
    ...(session._cli?.on && { cliOn: session._cli.on }), // it may be on another session by the next start
    ...(session.knownJsonlFiles && { known: session.knownJsonlFiles.size }),
  };
}

function isSame(a, b) {
  const said = ({ at: _at, savedAt: _savedAt, ...rest }) => JSON.stringify(rest);
  return !!a && !!b && said(a) === said(b);
}

/** The note comes from another process, maybe one of another day: what makes no sense is not taken. */
function recordOf(note) {
  if (!note || note.v !== VERSION || !isText(note.id) || !isText(note.projectPath)) return null;
  const { sig, asked, away, priorIds } = note;
  return {
    ...pick(note, [...PLAIN, 'cliPid', 'cliOn']),
    ...pick(note.secret || {}, ['hostToken']),
    isPlainTerminal: !!note.isPlainTerminal,
    priorIds: Array.isArray(priorIds) ? priorIds.filter(isText) : undefined,
    ...(sig && { sig: { busy: false, busySinceMs: null, needsYou: false, needsYouSinceMs: null, movedOn: true, turn: null, lastReadAtMs: null, enterTimer: null, ...pick(sig, SIGNALS) } }),
    ...(Array.isArray(asked) && { _asked: new Set(asked.filter(isText)) }),
    ...(away && typeof away === 'object' && { away: { doneAt: 0, waitAt: 0, startedAt: null, workedMs: 0, stoppedAt: 0, seenAt: 0, toldAt: 0, ...away } }),
  };
}

module.exports = { noteOf, isSame, recordOf };
