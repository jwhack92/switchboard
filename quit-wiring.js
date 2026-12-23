'use strict';
// quit-wiring.js: ties the question before a quit (quit-question.js) and what
// it is about (quit-work.js) to the parts of main.

const { createQuitQuestion } = require('./quit-question');
const { createQuitWork, describeQuit } = require('./quit-work');
const { createProcessSampler } = require('./process-sampler');

/**
 * settings()   the global settings with the defaults filled in
 * custody      driver-custody.js: the schedules that run without a terminal
 * goesOn(session)   it outlives the app, unless the user ends it (kept-sessions.js)
 * prepare()    what these need before the quit
 */
function askBeforeQuit({
  app, ipcMain, registry, log, sessions, signals, tasks, custody, titleOf, settings, ending, openSession, goesOn = () => false, prepare,
  platform = process.platform, proc = process, dialog = null, sampler = createProcessSampler(),
}) {
  const look = createQuitWork({
    sessions, signals, tasks, titleOf, log, sampler, goesOn,
    // Those of a second Switchboard go on after this quit.
    runs: () => custody.running({ mine: true }).map((run) => run.label),
  });
  /** What public/quit-question.js shows, for when no page can. */
  async function askNatively({ title, intro, sessions: named, more, lines, goesOn: rest, back, confirm, keep }, signal) {
    const rows = ({ sessions: some = [], more: left = 0, lines: others = [] }) => [...some.map((one) => `${one.name}: ${one.does}`), ...(left ? [`and ${left} more`] : []), ...others];
    const detail = [...(rest ? [rest.intro, ...rows(rest), ''] : []), intro, ...rows({ sessions: named, more, lines }), '', back, 'The windows do not answer now, so text that is not saved may not be named here.'].join('\n').trim();
    const choices = [...(keep ? [[keep, 'keep']] : []), ...(confirm ? [[confirm, 'stop']] : []), ['Cancel', null]];
    const { response } = await dialog.showMessageBox({ type: 'question', title: 'Switchboard', message: title, detail, buttons: choices.map(([text]) => text), defaultId: choices.length - 1, cancelId: choices.length - 1, noLink: true, signal });
    return choices[response]?.[1] ?? null;
  }

  const question = createQuitQuestion({
    ...(dialog ? { askNatively } : {}),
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
