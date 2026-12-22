'use strict';
// quit-work.js: what a quit would stop, and how the question before it says so.
//
//   createQuitWork   reads it from the sessions, the tasks and the schedules
//   describeQuit     makes the question of it, or null when nothing is lost
//
// A session that rests at its prompt is nothing to lose: it comes back at the
// next start (session-restore.js). When to ask is quit-question.js.

const { turnOf } = require('./public/session-state');
const { isRecorded } = require('./session-restore-plan');
const { processTree } = require('./process-table');

const MOST_NAMES = 6;
const MOST_IN_LINE = 3;
/** How long the process list may take: when the question comes anyway, and when it alone decides. */
const LIST_MS = { asking: 500, deciding: 2000 };

// Some shells run in a second process of their own (Git Bash, WSL): that is no program the user started.
const SHELL = /^-?(?:bash|sh|dash|zsh|fish|ksh|tcsh|cmd|powershell|pwsh|nu|wsl|wslhost|wslrelay|conhost|openconsole|winpty-agent|login)(?:\.exe)?$/i;

/** The names are from transcripts and files: one line, and not endless. */
const oneLine = (text, most = 120) => {
  const line = String(text ?? '').replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim();
  return line.length > most ? line.slice(0, most - 1) + '\u2026' : line;
};
const folderName = (dir) => String(dir || '').split(/[\\/]/).filter(Boolean).pop() || '';

/** What a Claude session does that a quit would cut off, or ''. By the rule of its row (public/session-state.js). */
function doingOf(session, signals) {
  if (signals?.needsYou) return 'waits for your answer';
  if (turnOf(signals).running) return 'works';
  if (signals?.workflows?.count > 0 || signals?.work?.agents > 0) return 'works in the background';
  return '';
}

/** The program that runs in a shell, by name, or ''. */
function programIn(sample, shellPid) {
  const found = processTree(sample, shellPid).slice(1).find((proc) => !SHELL.test(proc.name));
  return found ? found.name.replace(/\.exe$/i, '') : '';
}

/**
 * sessions     main's activeSessions
 * signals()    session-signals.js snapshot()
 * tasks()      the running tasks: [{ label, projectPath }]
 * runs()       the names of the schedules that run without a terminal ("run now")
 * titleOf(id)  the name of a session, or ''
 * sampler      process-sampler.js; asked only when a plain terminal is open
 */
function createQuitWork({ sessions, signals, tasks, runs, titleOf, sampler, log, setTimer = setTimeout, clearTimer = clearTimeout }) {
  /** One source that fails must not hide the others, nor stop the quit. */
  const list = (what, read) => {
    try { return read(); } catch (err) {
      log.warn(`[quit] ${what} could not be read: ${err.message}`);
      return [];
    }
  };

  function readSessions() {
    const known = signals();
    const found = [];
    for (const [id, session] of sessions) {
      // One that is attached runs in the background service of Claude Code, and goes on without this view.
      if (session.exited || session.stopRequested || session.isPlainTerminal || session.attachedTo) continue;
      const does = doingOf(session, known[id]);
      if (does) found.push({ id, name: oneLine(titleOf(id)) || 'New session', does });
    }
    return found;
  }

  async function sampleWithin(ms) {
    let timer;
    const late = new Promise((resolve) => { timer = setTimer(() => resolve(null), ms); });
    try { return await Promise.race([sampler.sample(), late]); } catch { return null; } finally {
      clearTimer(timer);
      sampler.stop();
    }
  }

  /** hasOther: something else is lost already. */
  async function readTerminals(hasOther) {
    const open = [...sessions].filter(([, session]) => session.isPlainTerminal && !session.exited && !session.stopRequested);
    if (!open.length) return { terminals: [], unknown: 0 };
    const sample = await sampleWithin(hasOther ? LIST_MS.asking : LIST_MS.deciding);
    if (!sample) return { terminals: [], unknown: open.length };
    return {
      unknown: 0,
      terminals: open.flatMap(([id, session]) => {
        const program = programIn(sample, session.pty?.pid);
        const folder = folderName(session.projectPath);
        return program ? [{ id, name: oneLine(folder ? `Terminal in ${folder}` : 'Terminal'), does: `runs ${oneLine(program, 40)}` }] : [];
      }),
    };
  }

  /** unsaved: the names of the files with text that is not saved, from the pages. */
  return async function look(unsaved = []) {
    const working = list('the sessions', readSessions);
    const taskRuns = list('the tasks', tasks).map((run) => oneLine(`${run.label} (${folderName(run.projectPath)})`));
    const scheduled = list('the schedules', runs).map((name) => oneLine(name));
    const files = [...new Set(unsaved.map((name) => oneLine(name)).filter(Boolean))];
    const { terminals, unknown } = await readTerminals(working.length + taskRuns.length + scheduled.length + files.length > 0);
    return {
      // What works first, then what waits: more is lost there.
      sessions: [...working.filter((s) => s.does !== 'waits for your answer'), ...working.filter((s) => s.does === 'waits for your answer'), ...terminals],
      unknown, tasks: taskRuns, scheduled, unsaved: files,
      claude: [...sessions.values()].some(isRecorded),
    };
  };
}

const named = (names) => names.slice(0, MOST_IN_LINE).join(', ')
  + (names.length > MOST_IN_LINE ? ` and ${names.length - MOST_IN_LINE} more` : '');

/** What the next start does with the sessions. restore: the setting restoreOnStartup. */
function comesBack({ claude, sessions, tasks, scheduled, unsaved, unknown }, restore) {
  const lost = [
    sessions.some((s) => s.does.startsWith('runs ')) || unknown ? 'programs in terminals' : '',
    tasks.length || scheduled.length ? 'tasks' : '',
    unsaved.length ? 'unsaved text' : '',
  ].filter(Boolean);
  const gone = lost.length ? `${lost.length > 1 ? `${lost.slice(0, -1).join(', ')} and ${lost.at(-1)}` : lost[0]} ${lost.length === 1 && lost[0] === 'unsaved text' ? 'does' : 'do'} not come back.` : '';
  const parts = [];
  if (claude) {
    parts.push({
      auto: 'The next start reopens the Claude sessions with their conversations.',
      off: 'The Claude sessions keep their conversations. They stay in the list, and do not reopen by themselves.',
    }[restore] || 'The next start offers to reopen the Claude sessions with their conversations.');
  }
  if (gone) parts.push(gone[0].toUpperCase() + gone.slice(1));
  return parts.join(' ');
}

/** The question the page shows, all of it text, or null when the quit costs nothing. what: 'quit' or 'restart'. */
function describeQuit(work, { what = 'quit', restore = 'ask' } = {}) {
  const { sessions, tasks, scheduled, unsaved, unknown } = work;
  const stops = sessions.length + tasks.length + scheduled.length > 0;
  if (!stops && !unsaved.length) return null;
  const lines = [];
  if (unknown) lines.push(unknown === 1 ? '1 plain terminal is open' : `${unknown} plain terminals are open`);
  if (tasks.length) lines.push(`${tasks.length === 1 ? 'Task' : `${tasks.length} tasks`} running: ${named(tasks)}`);
  if (scheduled.length) lines.push(`${scheduled.length === 1 ? 'Schedule' : `${scheduled.length} schedules`} running: ${named(scheduled)}`);
  if (unsaved.length) lines.push(`Text not saved: ${named(unsaved)}`);
  const restart = what === 'restart';
  return {
    title: restart ? 'Restart Switchboard?' : 'Quit Switchboard?',
    intro: stops ? `This stops when you ${restart ? 'restart' : 'quit'}:` : `This is lost when you ${restart ? 'restart' : 'quit'}:`,
    sessions: sessions.slice(0, MOST_NAMES),
    more: Math.max(0, sessions.length - MOST_NAMES),
    lines,
    back: comesBack(work, restore),
    confirm: `${stops ? 'Stop them' : 'Lose the text'} and ${restart ? 'restart' : 'quit'}`,
  };
}

module.exports = { createQuitWork, describeQuit, doingOf, programIn, MOST_NAMES };
