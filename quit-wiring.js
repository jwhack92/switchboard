'use strict';
// quit-wiring.js: ties the question before a quit (quit-question.js) and what
// it is about (quit-work.js) to the parts of main.

const { createQuitQuestion } = require('./quit-question');
const { createQuitWork, describeQuit } = require('./quit-work');
const { createProcessSampler } = require('./process-sampler');

const SPEECH_HELPER = 'speech-summary-warm'; // speech-ipc.js

/**
 * settings()   the global settings with the defaults filled in
 * custody      driver-custody.js: the schedules that run without a terminal
 * goesOn(session)   it outlives the app, unless the user ends it (kept-sessions.js)
 * prepare()    what these need before the quit
 */
function askBeforeQuit({
  app, ipcMain, registry, log, sessions, signals, tasks, custody, titleOf, settings, ending, openSession, goesOn = () => false, prepare,
  platform = process.platform, proc = process, sampler = createProcessSampler(),
}) {
  const look = createQuitWork({
    sessions, signals, tasks, titleOf, log, sampler, goesOn,
    // The helper that words the spoken summaries is kept there too, and is nobody's work.
    runs: () => custody.list().filter((run) => run.tag !== SPEECH_HELPER && custody.isPidAlive(run.pid)).map((run) => run.tag),
  });
  const question = createQuitQuestion({
    app, ipcMain, registry, log, look, ending, openSession, platform, prepare,
    keeps: () => [...sessions.values()].some((session) => !session.exited && goesOn(session)),
    describe: (work, what) => describeQuit(work, { what, restore: settings().restoreOnStartup }),
    enabled: () => settings().askBeforeQuit !== false,
  });
  // The system ends its programs with these when it shuts down. On Windows no
  // quit begins then, only 'session-end', which main.js freezes the record at.
  // Not before the app is ready: Electron sets its own handlers after main.js has run.
  if (platform !== 'win32') {
    app.once('ready', () => {
      for (const signal of ['SIGTERM', 'SIGHUP', 'SIGINT']) proc.once(signal, () => { question.letGo(); app.quit(); });
    });
  }
  return question;
}

module.exports = { askBeforeQuit };
