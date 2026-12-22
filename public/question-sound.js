// question-sound.js: one short sound when a session needs an answer, for whoever
// has it on (Settings, Notifications; off at first). session-alerts.js says when:
// for the sessions a notification is for, and not when the voice says it. The
// page makes the two notes itself, so there is no file to load.
//
// signals-client.js tells it which sessions wait.
(function () {
  'use strict';

  const NOTES = [[660, 0], [880, 0.12]]; // hertz, seconds from the start
  const NOTE_S = 0.22;
  const LOUD = 0.12;
  const APART_MS = 1000; // two sessions that ask at once are one sound

  let isOn = false;
  const PLAYED = 'questionSoundAt'; // in localStorage, which all windows share
  const rung = new Set(); // sessions whose open question has been told

  function play() {
    const context = new AudioContext();
    let last = null;
    for (const [hertz, after] of NOTES) {
      const from = context.currentTime + after;
      const tone = context.createOscillator();
      const loud = context.createGain();
      tone.frequency.value = hertz;
      // Up and down again softly: a sudden start or end is a click.
      loud.gain.setValueAtTime(0, from);
      loud.gain.linearRampToValueAtTime(LOUD, from + 0.015);
      loud.gain.exponentialRampToValueAtTime(0.001, from + NOTE_S);
      tone.connect(loud).connect(context.destination);
      tone.start(from);
      tone.stop(from + NOTE_S);
      last = tone;
    }
    last.onended = () => context.close(); // nothing of it stays
  }

  /** Whether any window has played it a moment ago. Else it is this one that does now. */
  function justPlayed() {
    const now = Date.now();
    let last = 0;
    try {
      last = Number(localStorage.getItem(PLAYED)) || 0;
      if (Math.abs(now - last) >= APART_MS) localStorage.setItem(PLAYED, String(now)); // the clock can have been set back
    } catch { /* no store: then it is played */ }
    return Math.abs(now - last) < APART_MS;
  }

  /** A session asks. byVoice: the voice says it already. Claude Code can tell of one question more than once. */
  function ask(sessionId, { byVoice = false } = {}) {
    if (rung.has(sessionId)) return;
    rung.add(sessionId);
    if (!isOn || byVoice || justPlayed()) return;
    try { play(); } catch (err) { console.warn('[question-sound]', err); }
  }

  /** The sessions that wait have changed: one that got its answer may ask the next question. */
  function waitingChanged(ids) {
    const waiting = new Set(ids);
    for (const id of rung) if (!waiting.has(id)) rung.delete(id);
  }

  const take = (settings) => { if (settings && 'questionSound' in settings) isOn = settings.questionSound === true; };

  window.questionSound = { ask, play, waitingChanged };
  window.api.getSetting('global').then(take, () => {});
  window.api.onSettingsChanged?.(take);
})();
