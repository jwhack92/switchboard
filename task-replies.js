'use strict';
// task-replies.js: the log of a task can be open in several windows, and each of their
// terminals answers a program that asks the terminal something (where the cursor is,
// which colors it has). The task gets one answer: that of the window that is first.
// What the user types goes in from every window.

const HOLD_MS = 2000;

/** What a terminal sends as an answer: a position, what it can do, a mode, a color, a string. */
const REPLY = /^\x1b(?:[\]P_][\s\S]|\[(?:[?>=]?[\d;]*c|\??\d+;\d+R|\??[\d;]+\$y|\??\d+n|[\d;]+t))/;

/** Answers whether what a window sends to a task goes on to it. */
function createTaskReplies({ now = Date.now } = {}) {
  const answers = new Map(); // task -> { windowId, atMs } of the last answer that went on
  return function passes(windowId, projectPath, label, data) {
    if (typeof data !== 'string' || !REPLY.test(data)) return true;
    const key = `${projectPath}\0${label}`;
    const last = answers.get(key);
    if (last && last.windowId !== windowId && Math.abs(now() - last.atMs) < HOLD_MS) return false;
    answers.set(key, { windowId, atMs: now() });
    return true;
  };
}

module.exports = { createTaskReplies, HOLD_MS };
