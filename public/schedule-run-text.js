// A time as the app writes it (clockTime, runTime), and what the page of scheduled tasks says
// about a run, in words. No DOM, no clock of its own. The fields of a run are in schedule-runs-db.js in the root.
(function (root) {
  const DAY_MS = 24 * 60 * 60 * 1000;
  // "9:00 AM" as the rest of the app has it, and "09:00" where the day has 24 hours.
  // Asked for with the first time that is written: the question takes 15 ms, and main loads this file before its first window.
  let hour = null;
  const clockTime = (at) => {
    hour ||= new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hour12 ? 'numeric' : '2-digit';
    return at.toLocaleTimeString(undefined, { hour, minute: '2-digit' });
  };

  /** "today 09:00", "yesterday 09:00", "tomorrow 09:00", "Mon 09:00", else "Sep 20, 09:00". */
  function runTime(ms, nowMs) {
    const at = new Date(ms);
    const time = clockTime(at);
    const startOf = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
    // Rounded: a day on which the clock changes has 23 or 25 hours.
    const days = Math.round((startOf(at) - startOf(new Date(nowMs))) / DAY_MS);
    const near = { '-1': 'yesterday', 0: 'today', 1: 'tomorrow' }[days];
    if (near) return `${near} ${time}`;
    if (Math.abs(days) < 7) return `${at.toLocaleDateString(undefined, { weekday: 'short' })} ${time}`;
    const year = at.getFullYear() === new Date(nowMs).getFullYear() ? {} : { year: 'numeric' };
    return `${at.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...year })}, ${time}`;
  }

  /** The time of day, and the day too when it is another one than that of `from`. */
  function endTime(ms, from, nowMs) {
    const at = new Date(ms);
    return at.toDateString() === new Date(from).toDateString() ? clockTime(at) : runTime(ms, nowMs);
  }

  const span = (run, nowMs) => (run.times > 1
    ? `${run.times} times, from ${runTime(run.firstAt ?? run.at, nowMs)} to ${runTime(run.at, nowMs)}` : runTime(run.at, nowMs));

  const SENTENCE = {
    starting: (at) => `Starting since ${at}`,
    working: (at) => `Started ${at}, works still`,
    waiting: (at) => `Started ${at}, waits for you`,
    finished: (at, end) => `Started ${at}, finished ${end}`.trim(),
    stopped: (at, end) => `Started ${at}, was stopped ${end}`.trim(),
    failed: (at) => `Did not start ${at}`,
    missed: (at) => `Missed ${at}`,
  };

  /**
   * A run in a sentence, with its time; and more: why, or the first line of its
   * reply. That comes from a transcript, so it is only ever set as text.
   */
  function describeRun(run, nowMs) {
    const end = run.endedAt ? endTime(run.endedAt, run.at, nowMs) : '';
    const more = [run.reason, run.reply];
    if (run.skipped) more.push(run.skipped === 1 ? 'One start was left out while it worked.' : `${run.skipped} starts were left out while it worked.`);
    if (run.madeUpBy) more.push('Made up for.');
    return { text: SENTENCE[run.state]?.(span(run, nowMs), end) || span(run, nowMs), more: more.filter(Boolean).join(' ') };
  }

  const api = { clockTime, runTime, describeRun };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ScheduleRunText = api;
})(typeof window !== 'undefined' ? window : globalThis);
