'use strict';

// What must hold outside of the windows of the random user: no file of the
// invented projects is lost, no program runs that no window shows, and each text
// that was sent to sessions comes whole, once, and to nobody else.
//
// createWatch is one run's; the rest is pure (test/random-user.test.js).

const fs = require('fs');
const path = require('path');
const { running } = require('../smoke/run-folder');

/** "Ask the session to repair it", and "Ask a session" about branches that do not fit. */
const DRAFTS = ['The check "', 'Merge the local branch '];
/** What main says (WHY in next-messages.js) of a message that was typed, and perhaps not sent. */
const UNSURE = /^(Switchboard ended while it sent|The message stands at the prompt|Enter was pressed while|Nobody knows whether|The window was closed or loaded again while|The session ended or moved while)/;
const START_MS = 20000; // a program with a first message, beside other copies

/** What the app writes first and then gives the name of the file (write-whole.js, replace-in-files-disk.js). It is there for a moment. */
const HALF_WRITTEN = /\.\d+(-\d+)?\.tmp$/;

/** The briefs of a project: the app writes its name and its folders into them (projects.js). */
const BRIEF = '<!-- switchboard:managed -->';

/** "Replace in files" changes only this word for that one and back (newest.js). */
const nameOfText = (text) => (text.includes(BRIEF) ? BRIEF : text.replaceAll('ship', 'boat'));

/** Every file below the folder: [{ file, id }]. id: its text, or for an empty one its place on the disk. */
function filesBelow(dir, found = []) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return found; } // it has just gone
  for (const entry of entries) {
    const file = path.join(dir, entry.name);
    if (entry.name === '.git') continue; // in a worktree it is a file
    if (entry.isDirectory()) { filesBelow(file, found); continue; }
    if (!entry.isFile()) continue;
    try {
      const { size, ino } = fs.statSync(file);
      found.push({ file, id: size ? nameOfText(fs.readFileSync(file, 'utf8')) : `empty ${ino}` });
    } catch { /* it has just gone */ }
  }
  return found;
}

/**
 * Takes the texts of "Message all" out of what a program got.
 *   messages   Map: text -> { to: [ids], got: Map id -> how often, most: Map id -> how often it may come, once when it is left out }
 *   due        Set of the ids whose text is there and whose Enter can still come
 *   isPasted   the user has pasted there: any of the texts can have been in the clipboard
 *   drafts     how a text begins that the app puts at a prompt and the user sends
 * Answers { rest, found }.
 */
function takeMessages(id, data, messages, due, drafts = [], isPasted = false) {
  const found = [];
  // eslint-disable-next-line no-control-regex
  let rest = data.replace(/\x1b\[200~([^\x1b]*)\x1b\[201~(\r?)/g, (all, text, enter) => {
    const message = messages.get(text);
    if (!message) return drafts.some((begin) => text.startsWith(begin)) ? enter : all;
    if (isPasted) return enter;
    const times = (message.got.get(id) || 0) + 1;
    message.got.set(id, times);
    if (!message.to.includes(id)) found.push({ rule: 'message to another session', text: `${id} got "${text}"` });
    if (message.to.includes(id) && times > (message.most?.get(id) ?? 1)) found.push({ rule: 'message comes twice', text: `${id} got "${text}" ${times} times` });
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

/** starts: [{ text, at, count }], count: of the programs, 1 when it is left out; prompts: what the programs were started with. */
function judgeStarts(starts, prompts, now) {
  return starts.flatMap(({ text, at, count = 1 }) => {
    const n = prompts.filter((one) => one === text).length;
    if (n > count) return [{ rule: 'started twice', text: `${n} programs were started with "${text}"` }];
    return n < count && now - at > START_MS ? [{ rule: 'first message is lost', text: `${n || 'no'} program was started with "${text}", and not ${count}` }] : [];
  });
}

/**
 * A next message waits in the list of its session until the session has got it.
 *   nexts     [{ text, id, added, deleted }]
 *   waiting   { id of a session: { texts, why } }, or null when nobody has asked
 * One that has come may come again only when main says that its Enter went wrong: then the user decides.
 */
function judgeNexts(nexts, waiting, messages) {
  if (!waiting) return [];
  for (const { text, id } of nexts) {
    const { got, most } = messages.get(text);
    if (got.get(id) && waiting[id]?.texts.includes(text) && UNSURE.test(waiting[id].why)) most.set(id, got.get(id) + 1);
  }
  return nexts.filter(({ text, id, added, deleted }) => added && !deleted && waiting[id] && !waiting[id].texts.includes(text) && !messages.get(text).got.size)
    .map(({ text, id }) => ({ rule: 'next message is lost', text: `"${text}" is not in the list of ${id}, and it did not get it` }));
}

/**
 * A list that rests sends nothing until the user lets it go on.
 *   before, now   { id of a session: { rests, sent } } of two looks. sent: how many of its messages have come
 *   touched       Set of the ids whose list the user has used since the look before
 */
function judgeRests(before, now, touched) {
  return Object.keys(now).filter((id) => before[id]?.rests && now[id].rests && !touched.has(id) && now[id].sent > before[id].sent)
    .map((id) => ({ rule: 'a paused list went on', text: `${id} got a next message while its list was paused` }));
}

/** isStopped(pid, sessionId): it was told to end, and goes on for a while. folders: of the projects.
 * edited: files whose text changes: only that they are there is looked at. */
function createWatch({ run, repo = null, folders, sessions, isStopped, nowOf = (pid, id) => id, edited = [] }) {
  const work = path.dirname(run.harbor);
  const transcripts = path.join(run.home, '.claude', 'projects');
  const messages = new Map();
  const due = new Set();
  const starts = [];
  const nexts = [];
  const touched = new Set();
  let rests = {};
  const pastedAt = new Map(); // id of a session -> when the user pasted there
  const marks = new Map(); // what was typed into a file: a word of it -> the file (desk-hands.js)
  const known = new Map(); // id of a file -> where it was seen
  const wrong = [];        // of what has come: it does not get right by waiting

  const everyFile = () => [...filesBelow(work), ...filesBelow(run.project), ...filesBelow(run.trash)];

  function files() {
    const found = [];
    for (const { file, id } of folders.flatMap((dir) => filesBelow(dir))) if (HALF_WRITTEN.test(path.basename(file))) found.push({ rule: 'half a file is left', text: path.relative(run.root, file) });
    else if (!edited.includes(file) && !known.has(id)) known.set(id, file);
    const there = new Set(everyFile().map(({ id }) => id));
    for (const [id, file] of known) if (!there.has(id)) if (repo?.has(id)) known.delete(id); else found.push({ rule: 'file is lost', text: `${path.relative(run.root, file)} is in no folder and not in the bin: ${JSON.stringify(id.slice(0, 80))}` });
    for (const file of edited) if (!fs.existsSync(file)) found.push({ rule: 'file is lost', text: `${path.relative(run.root, file)} is not there` });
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
      start: (text, count = 1) => starts.push({ text, count, at: Date.now() }),
      /** It may be sent to this session, once more each time it is chosen. */
      command(text, id) {
        if (!messages.has(text)) messages.set(text, { to: [], got: new Map(), most: new Map() });
        const { to, most } = messages.get(text);
        to.push(id);
        most.set(id, (most.get(id) || 0) + 1);
      },
      /** One text again: a step that did not work out is done a second time (hands.js). */
      next(text, id) {
        const { to, got, most } = messages.get(text) || { to: [], got: new Map(), most: new Map() };
        if (to.includes(id)) most.set(id, (most.get(id) ?? 1) + 1);
        messages.set(text, { to: [...to, id], got, most });
        nexts.push({ text, id });
        touched.add(id);
      },
      /** The user lets a list go on, or sends one of it by hand. */
      touched: (id) => touched.add(id),
      /** The user, or a session, writes something else into the file that had this text. */
      replaced(text) {
        known.delete(nameOfText(text));
        for (const mark of marks.keys()) if (text.includes(mark)) marks.delete(mark); // it was saved
      },
      marks,
      pastes: (id) => pastedAt.set(id, Date.now()),
      /** Every text that is on the disk now, or in the bin. */
      texts: () => new Set(everyFile().map(({ id }) => id)),
      /** Whether the program of this session got that text. */
      came: (text, id) => !!messages.get(text)?.got.get(id),
      /** After /clear the terminal goes on under another ID, and its list goes with it. */
      moved(from, to) {
        for (const message of messages.values()) if (message.to.includes(from)) {
          message.to.push(to);
          if (message.most?.has(from)) message.most.set(to, message.most.get(from));
        }
        for (const next of nexts) if (next.id === from) next.id = to;
      },
      added: (text) => { const one = nexts.find((next) => next.text === text); if (one) one.added = true; },
      deleted: (text) => { const one = nexts.find((next) => next.text === text); if (one) one.deleted = true; },
    },
    /** A file that is not in one of the projects, and has to stay as well. */
    keep: (file) => known.set(fs.readFileSync(file, 'utf8'), file),
    /** What is left of what a program got, without the messages. */
    take(id, data) {
      const { rest, found } = takeMessages(id, data, messages, due, DRAFTS, Date.now() - pastedAt.get(id) < 5000);
      wrong.push(...found);
      return rest;
    },
    /** The sessions whose list has to be asked for. Also for one that was deleted: Undo brings it back. */
    asked: () => [...new Set(nexts.filter(({ added }) => added).map(({ id }) => id))],
    /** Another program begins there. What stood at the prompt of the one before without an Enter was never sent: it may come again. */
    startsAnew(id) {
      if (!due.delete(id)) return;
      for (const { id: to, text } of nexts) if (to === id && messages.get(text).got.get(id)) messages.get(text).most.set(id, messages.get(text).got.get(id) + 1);
    },
    /** The texts of the project's own files. */
    projectTexts: () => filesBelow(run.project).map(({ id }) => id),
    look(looks, waiting = null) {
      const live = running(run).map((one) => ({ ...one, sessionId: nowOf(one.pid, one.sessionId) })).filter(({ pid, sessionId, isStats }) => sessionId && !isStats && !isStopped(pid, sessionId));
      if (waiting) {
        const now = Object.fromEntries(Object.entries(waiting).map(([id, { why }]) => [id, { rests: !!why, sent: nexts.filter((next) => next.id === id).reduce((sum, { text }) => sum + (messages.get(text).got.get(id) || 0), 0) }]));
        wrong.push(...judgeRests(rests, now, touched));
        rests = now;
        touched.clear();
      }
      return [...wrong, ...files(), ...judgePrograms(live, looks), ...judgeNexts(nexts, waiting, messages), ...judgeStarts(starts, programs().map(({ args }) => args.at(-1)), Date.now())];
    },
  };
}

module.exports = { createWatch, takeMessages, judgePrograms, judgeStarts, judgeNexts, judgeRests, filesBelow };
