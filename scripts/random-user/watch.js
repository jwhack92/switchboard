'use strict';

// What must hold outside of the windows of the random user: no file of the
// invented projects is lost, no program runs that no window shows, and each text
// that was sent to sessions comes whole, once, and to nobody else.
//
// createWatch is one run's; the rest is pure (test/random-user.test.js).

const fs = require('fs');
const path = require('path');
const { running } = require('../smoke/run-folder');

const START_MS = 20000; // a program with a first message, beside other copies

/** Every file below the folder: [{ file, id }]. id: its text, or for an empty one its place on the disk. */
function filesBelow(dir, found = []) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return found; } // it has just gone
  for (const entry of entries) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) { if (entry.name !== '.git') filesBelow(file, found); continue; }
    if (!entry.isFile()) continue;
    try {
      const { size, ino } = fs.statSync(file);
      found.push({ file, id: size ? fs.readFileSync(file, 'utf8') : `empty ${ino}` });
    } catch { /* it has just gone */ }
  }
  return found;
}

/**
 * Takes the texts of "Message all" out of what a program got.
 *   messages   Map: text -> { to: [ids], got: Map id -> how often }
 *   due        Set of the ids whose text is there and whose Enter can still come
 * Answers { rest, found }.
 */
function takeMessages(id, data, messages, due) {
  const found = [];
  // eslint-disable-next-line no-control-regex
  let rest = data.replace(/\x1b\[200~([^\x1b]*)\x1b\[201~(\r?)/g, (all, text, enter) => {
    const message = messages.get(text);
    if (!message) return all;
    const times = (message.got.get(id) || 0) + 1;
    message.got.set(id, times);
    if (!message.to.includes(id)) found.push({ rule: 'message to another session', text: `${id} got "${text}"` });
    if (times > 1) found.push({ rule: 'message comes twice', text: `${id} got "${text}" ${times} times` });
    if (!enter) due.add(id);
    return '';
  });
  if (rest && due.has(id) && rest === data) { due.delete(id); if (rest.startsWith('\r')) rest = rest.slice(1); }
  return { rest, found };
}

/** programs: [{ pid, sessionId }] that run. looks: of the windows, with `running`, `sessions` and `begins`. */
function judgePrograms(programs, looks) {
  const found = [];
  for (const { pid, sessionId } of programs) {
    const not = looks.filter((look) => !look.running.includes(sessionId));
    if (not.length) found.push({ rule: 'runs unseen', text: `the program ${pid} of ${sessionId} runs, and window ${not[0].window} does not say so` });
    else if (looks.every((look) => !look.sessions[sessionId] && !look.begins.includes(sessionId))) found.push({ rule: 'runs unseen', text: `${sessionId} runs, and no list has it` });
  }
  return found;
}

/** starts: [{ text, at }]; prompts: what the programs were started with. */
function judgeStarts(starts, prompts, now) {
  return starts.flatMap(({ text, at }) => {
    const n = prompts.filter((one) => one === text).length;
    if (n > 1) return [{ rule: 'started twice', text: `${n} programs were started with "${text}"` }];
    return !n && now - at > START_MS ? [{ rule: 'first message is lost', text: `no program was started with "${text}"` }] : [];
  });
}

/** isStopped(pid, sessionId): it was told to end, and goes on for a while. folders: of the projects. */
function createWatch({ run, folders, sessions, isStopped }) {
  const work = path.dirname(run.harbor);
  const transcripts = path.join(run.home, '.claude', 'projects');
  const messages = new Map();
  const due = new Set();
  const starts = [];
  const known = new Map(); // id of a file -> where it was seen
  const wrong = [];        // of what has come: it does not get right by waiting

  function files() {
    for (const { file, id } of folders.flatMap((dir) => filesBelow(dir))) if (!known.has(id)) known.set(id, file);
    const there = new Set([...filesBelow(work), ...filesBelow(run.project), ...filesBelow(run.trash)].map(({ id }) => id));
    const found = [];
    for (const [id, file] of known) if (!there.has(id)) found.push({ rule: 'file is lost', text: `${path.relative(run.root, file)} is in no folder and not in the bin` });
    const names = [...filesBelow(transcripts), ...filesBelow(run.trash)].map(({ file }) => path.basename(file));
    for (const { id } of sessions) if (!names.some((name) => name.endsWith(`${id}.jsonl`))) found.push({ rule: 'session is lost', text: `the transcript of ${id} is in no folder and not in the bin` });
    return found;
  }

  function programs() {
    return fs.readdirSync(run.runDir).filter((name) => name.endsWith('.json')).flatMap((name) => {
      try { return [JSON.parse(fs.readFileSync(path.join(run.runDir, name), 'utf8'))]; } catch { return []; }
    });
  }

  return {
    promised: {
      message: (text, to) => messages.set(text, { to, got: new Map() }),
      start: (text) => starts.push({ text, at: Date.now() }),
    },
    /** A file that is not in one of the projects, and has to stay as well. */
    keep: (file) => known.set(fs.readFileSync(file, 'utf8'), file),
    /** What is left of what a program got, without the messages. */
    take(id, data) {
      const { rest, found } = takeMessages(id, data, messages, due);
      wrong.push(...found);
      return rest;
    },
    look(looks) {
      const live = running(run).filter(({ pid, sessionId, isStats }) => sessionId && !isStats && !isStopped(pid, sessionId));
      return [...wrong, ...files(), ...judgePrograms(live, looks), ...judgeStarts(starts, programs().map(({ args }) => args.at(-1)), Date.now())];
    },
  };
}

module.exports = { createWatch, takeMessages, judgePrograms, judgeStarts, filesBelow };
