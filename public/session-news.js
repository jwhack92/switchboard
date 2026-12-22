// session-news.js: tells a screen reader that a session needs an answer or failed.
//
// Everybody else sees the count and the color of the row change. The line this
// writes is for the ears only. Said once for each session, when it begins: not at
// every redraw, not what was so when the window opened, not in a window that is
// not in front, and not of a session that is on screen or told of nowhere
// (session-alerts.js). A turn that ended is not said: with twenty sessions that
// would be all day.
//
// signals-client.js calls begin() with what is so at the start, and alarms() when they changed. Depends on globals, then:
// sessionNameOf (app.js), SessionState (session-state.js), sessionAlerts.
(function () {
  'use strict';

  const SAID_SINGLY = 3;
  let known = null;    // session id -> its alarm
  // Not all its words: those of a limit change with the clock.
  const alarmsOf = (states) => new Map(states.map(({ id, st }) => [id, `${st.state} ${st.word}`]));

  /** The lines for it: each by name, or how many when there are more. */
  function linesOf(news, nameOf) {
    if (news.length > SAID_SINGLY) return [`${news.length} sessions need you or failed`];
    return news.map(({ id, st }) => `${nameOf(id)}: ${SessionState.stateText(st)}`);
  }

  /** What is so when the window opens is no news. Without it the first alarm after that would be taken for it. */
  function begin(states) { known ??= alarmsOf(states); }

  /** states: [{ id, st }] of the sessions that need an answer or failed. */
  function alarms(states) {
    const before = known;
    known = alarmsOf(states);
    const news = before ? states.filter(({ id }) => before.get(id) !== known.get(id)) : [];
    if (!news.length || !document.hasFocus()) return;
    say(linesOf(news.filter(({ id }) => !window.sessionAlerts.staysQuiet(id) && !window.sessionAlerts.isSeen(id)), sessionNameOf));
  }

  let log = null;
  function say(lines) {
    if (!lines.length) return;
    for (const line of lines) {
      const el = document.createElement('div');
      el.textContent = line;
      log.append(el);
    }
    while (log.children.length > SAID_SINGLY) log.firstElementChild.remove();
  }

  window.SessionNews = { begin, alarms };
  // There from the start: a region that comes with its text is not read.
  log = document.createElement('div');
  log.id = 'session-news';
  log.className = 'cp-spoken';
  log.setAttribute('role', 'log');
  log.setAttribute('aria-label', 'News of the sessions');
  document.body.append(log);
  window.beginSessionNews?.(); // main can have answered before this file was there
})();
