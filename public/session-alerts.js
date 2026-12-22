// Tells the user outside the app that a session needs an answer or has finished.
//
// app.js calls this where it calls the voice (speech.js), at the same events and
// after the same wait. Main makes the notification of it (session-notify.js) and
// looks at the settings. staysQuiet() is the one decision which sessions are not
// told of; the voice asks it too.
//
// app.js, projects-view.js and snooze.js are loaded around this file, so their
// names are looked up only when something happens.

(function () {
  'use strict';

  const told = new Set(); // the sessions this window has told of, until the user looks

  /** Set aside, muted, archived, or in a project that is snoozed. */
  function staysQuiet(sessionId) {
    if (isSessionSetAside(sessionId)) return true; // signals-client.js
    if (window.speech && window.speech.isMuted(sessionId)) return true;
    const session = sessionMap.get(sessionId);
    if (!session) return false;
    if (session.archived) return true;
    const found = projectForSession(session);
    return !!found && projectSnoozed(found.project, Date.now());
  }

  /** On screen in a window that has the keyboard: the single terminal, or a card of the grid. */
  function isSeen(sessionId) {
    if (!document.hasFocus() || document.hidden || !isTerminalUncovered(sessionId)) return false;
    const box = openSessions.get(sessionId).element.getBoundingClientRect();
    return box.bottom > 0 && box.right > 0 && box.top < window.innerHeight && box.left < window.innerWidth;
  }

  function tell(sessionId, kind, text) {
    if (staysQuiet(sessionId) || isSeen(sessionId)) return false;
    const session = sessionMap.get(sessionId);
    const project = session && (projectForSession(session)?.project.name || pathBasename(session.projectPath));
    told.add(sessionId);
    window.api.sessionAlert({ sessionId, kind, text, name: sessionNameOf(sessionId), project: project || '' });
    return true;
  }

  window.sessionAlerts = {
    staysQuiet,
    isSeen,
    /** byVoice: the voice says it too, or reads the reply it is in. */
    question(sessionId, text, { byVoice = false } = {}) {
      if (tell(sessionId, 'question', text || 'Claude has a question for you')) window.questionSound?.ask(sessionId, { byVoice });
    },
    finished: (sessionId) => tell(sessionId, 'finished', 'Finished its turn'),
    /** Of a pull request of it (pull-checks.js). kind: 'checks' or 'merged' */
    pull: (sessionId, kind, text) => tell(sessionId, kind, text),
    /** The user has it on screen now. */
    seen(sessionId) {
      if (told.delete(sessionId)) window.api.sessionAlertSeen(sessionId);
    },
    rekey(oldId, newId) {
      if (told.delete(oldId)) told.add(newId);
    },
  };

  window.api.onUnshownSessionAsks((sessionId, text) => window.sessionAlerts.question(sessionId, text));
})();
