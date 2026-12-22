// Decides what gets said, and for which session.
//
// Kept out of app.js on purpose: app.js is in the 24-file collision set for the
// pending upstream rebase, so the logic lives here and app.js only gains a few
// call sites.
//
// Two things get spoken. A background session gets a short alert — "pr-review
// needs plan approval" — built from signals already in the renderer. The FOCUSED
// session gets its actual reply, which is not in the renderer at all: the
// terminal stream is escape sequences, so the prose comes from the transcript on
// disk via the speech-new-text IPC, and is summarised when it will not fit the
// spoken window.

(function () {
  'use strict';

  const STORE_ENABLED = 'speechEnabled';
  const STORE_MUTED = 'speechMutedSessions';

  // localStorage, not sessionStorage: this survives the renderer reloads that
  // electron-reloader fires on every file save (only when hot reload is on,
  // SWITCHBOARD_HOT_RELOAD=1), which sessionStorage would not.
  // Phase 2 moves the enabled flag into real settings; the muted set stays here
  // because there is no per-session settings table.
  function readStore(key, fallback) {
    try {
      const raw = window.localStorage.getItem(key);
      return raw === null ? fallback : JSON.parse(raw);
    } catch { return fallback; }
  }
  function writeStore(key, value) {
    try { window.localStorage.setItem(key, JSON.stringify(value)); } catch {}
  }

  /** The mute list as it is stored now. With nothing readable there, ours stays. */
  function readMuted() {
    const stored = readStore(STORE_MUTED, null);
    if (!Array.isArray(stored)) return;
    muted.clear();
    for (const id of stored) muted.add(id);
  }

  let enabled = readStore(STORE_ENABLED, false) === true;
  const muted = new Set();
  readMuted();

  const spokenBytes = new Map();   // sessionId -> byte offset already spoken
  const turnToken = new Map();     // sessionId -> generation, to drop stale summaries
  let replyOf = null;              // the session whose reply was handed to the voice last

  // Voice and rate are needed on the synchronous alert path, which cannot await
  // an IPC, so the last known settings are kept here and refreshed on the async
  // reply path and at load.
  let cachedSettings = {};

  // The switch and the mutes are the same in every window: the browser tells the
  // others what one has written (never the one that wrote it).
  let changed = () => {};
  window.addEventListener?.('storage', (e) => {
    if (e.key === STORE_ENABLED) {
      enabled = readStore(STORE_ENABLED, false) === true;
      if (!enabled) cancel();
    } else if (e.key === STORE_MUTED) {
      readMuted();
      if (muted.has(replyOf)) cancel();
    } else return;
    changed();
  });

  /** To draw the button and the rows again after a change in another window. */
  function onChanged(draw) { changed = draw; }

  function isEnabled() { return enabled; }

  function setEnabled(value) {
    enabled = !!value;
    writeStore(STORE_ENABLED, enabled);
    if (!enabled) { cancel(); return enabled; }

    // Say something immediately on enable. Without this the toggle is silent in
    // every case that matters: replies default to off, and alerts only fire for
    // a BACKGROUND session on a finish or attention edge — so a user who turns
    // it on and waits hears nothing and reasonably concludes it is broken.
    // This also doubles as proof the audio path works at all.
    confirmEnabled();
    return enabled;
  }

  /** Spoken confirmation, naming anything that would still keep it quiet.
   *  Reads settings fresh: the cache may predate a change made in Settings, and
   *  saying "replies are off" when they are on would be worse than silence. */
  async function confirmEnabled() {
    if (!window.tts || !window.tts.isAvailable()) return;
    const settings = await currentSettings();
    if (!enabled) return;   // toggled off again while we were asking
    say(settings.speakReplies === 'focused'
      ? 'Voice on.'
      : 'Voice on. Replies are off, so only background sessions will speak. Turn on Speak Replies in settings to hear this one.');
  }

  function isMuted(sessionId) { return muted.has(sessionId); }

  function toggleMuted(sessionId) {
    // What the button showed here decides, not what another window made of it since.
    const mute = !muted.has(sessionId);
    // Every window writes the whole list: without this, ours erases a mute set in another.
    readMuted();
    if (mute) { muted.add(sessionId); cancel(); }
    else muted.delete(sessionId);
    writeStore(STORE_MUTED, [...muted]);
    return muted.has(sessionId);
  }

  /** A session is spoken for only when speech is on, it is not muted, and the
   *  engine actually works in this build. */
  function shouldSpeakFor(sessionId) {
    if (!enabled) return false;
    if (muted.has(sessionId)) return false;
    if (!window.tts || !window.tts.isAvailable()) return false;
    return true;
  }

  /**
   * Turn a CLI notification into a few spoken words.
   *
   * The message comes without its "Claude Code · <title>: " prefix (harnesses/claude.js
   * classifyNotification). The CLI's own sentences are long and all start the same
   * way, so they collapse to the part that differs — what it wants from you. They
   * are matched from the start: any other text is a question's own words.
   */
  function stateFromMessage(message) {
    const m = typeof message === 'string' ? message : '';
    if (/^Claude Code needs your approval for the plan/i.test(m)) return 'needs plan approval';
    if (/^Claude Code wants to enter plan mode/i.test(m)) return 'wants to enter plan mode';
    if (/^Claude needs your permission/i.test(m)) return 'needs permission';
    if (/^Claude is waiting for your input/i.test(m)) return 'is waiting for you';
    if (/^Claude Code needs your attention/i.test(m)) return 'needs your attention';
    return 'needs your input';
  }

  function say(text) {
    if (!window.tts) return false;
    replyOf = null;
    return window.tts.speak(text, speakOpts(cachedSettings));
  }

  /** The same for an alert, by the rule the notifications use too (session-alerts.js). */
  function shouldAlertFor(sessionId) {
    return shouldSpeakFor(sessionId) && !window.sessionAlerts?.staysQuiet(sessionId);
  }

  /** Speak Alerts, as far as it is known: the alert path cannot wait for the settings. */
  function alertsWanted() { return cachedSettings.speakAlerts !== false; }

  /** A background session wants something. */
  function announceAttention(sessionId, name, message) {
    if (!alertsWanted() || !shouldAlertFor(sessionId)) return false;
    const who = (name || 'a session').trim();
    return say(who + ' ' + stateFromMessage(message) + '.');
  }

  /** A background session finished its turn. */
  function announceFinished(sessionId, name) {
    if (!alertsWanted() || !shouldAlertFor(sessionId)) return false;
    const who = (name || 'a session').trim();
    return say(who + ' finished.');
  }

  /** Barge-in. Called when you start talking, press Escape, or switch sessions. */
  function cancel() {
    if (window.tts) window.tts.cancel();
    replyOf = null;
    // Any summary still in flight belongs to a turn you are no longer listening
    // to. Bumping the token makes its result arrive stale and be dropped.
    for (const id of turnToken.keys()) turnToken.set(id, (turnToken.get(id) || 0) + 1);
  }

  // --- Speaking the focused session's actual reply -------------------------
  //
  // The text is not in the renderer — the terminal stream is escape sequences,
  // not prose — so it comes from the transcript through speech-new-text. Each
  // session keeps a byte offset; the first call for a session returns a baseline
  // and no text, so switching the feature on never reads the backlog aloud.

  async function currentSettings() {
    try {
      const s = await window.api.getEffectiveSettings(null);
      if (s) cachedSettings = s;
    } catch {}
    return cachedSettings;
  }

  function speakOpts(settings) {
    return { rate: Number(settings.speechRate) || 1, voice: settings.speechVoice || '' };
  }

  function sayReply(sessionId, text, settings) {
    if (window.tts.speak(text, speakOpts(settings))) replyOf = sessionId;
  }

  /** True while the reply of this very session is being read aloud. */
  function isReadingReply(sessionId) {
    return replyOf === sessionId && window.tts.isSpeaking();
  }

  /**
   * Called when the FOCUSED session finishes a turn.
   *
   * Measured on real transcripts: the median reply is ~88 seconds of speech and
   * 26 of 28 turns exceed 30, so the summarizer is the normal path rather than
   * an exception. A reply that already fits is spoken verbatim.
   *
   * whenOff, if given, is called when the settings say replies are not read.
   */
  async function speakReply(sessionId, whenOff) {
    if (!shouldSpeakFor(sessionId)) return;

    // Before the first wait: cancel() can only drop what is counted here.
    const token = (turnToken.get(sessionId) || 0) + 1;
    turnToken.set(sessionId, token);
    const stale = () => turnToken.get(sessionId) !== token || !shouldSpeakFor(sessionId);

    const settings = await currentSettings();
    if (settings.speakReplies !== 'focused') { if (whenOff) whenOff(); return; }

    let res;
    try {
      res = await window.api.speechNewText(sessionId, spokenBytes.get(sessionId));
    } catch { return; }
    if (!res || res.error) return;

    spokenBytes.set(sessionId, res.bytes);
    if (res.baseline || !res.text) return;   // first sighting, or a tools-only turn
    if (stale()) return;

    const maxWords = window.speechText.wordsForSeconds(Number(settings.speechWindowSec) || 30);
    const fit = window.speechText.fitOrSummarize(res.text, maxWords);

    if (!fit.needsSummary) {
      if (fit.speak) sayReply(sessionId, fit.speak, settings);
      return;
    }

    let spokenText = '';
    try {
      const sum = await window.api.speechSummarize(fit.clean, maxWords);
      if (sum && sum.summary) spokenText = sum.summary;
    } catch { /* fall through to extractive */ }

    // Any failure — HALT engaged, timeout, no output — degrades to the local
    // summary rather than going silent.
    if (!spokenText) spokenText = window.speechText.extractiveSummary(fit.clean, maxWords);

    if (stale() || !spokenText) return;
    sayReply(sessionId, spokenText, settings);
  }

  /**
   * Start the summarizer ahead of need, when the focused session begins working.
   *
   * Gated on speech actually being on and replies actually being enabled, so a
   * user who only wants background alerts never spawns a summarizer at all.
   * Uses the cached settings rather than awaiting, because this fires on a hot
   * path and being a turn late here costs nothing.
   */
  function warmUp() {
    if (!enabled) return;
    if (cachedSettings.speakReplies !== 'focused') return;
    if (!window.tts || !window.tts.isAvailable()) return;
    if (!window.api || !window.api.speechWarmUp) return;
    window.api.speechWarmUp().catch(() => {});
  }

  /** The session goes on under a new id: it stays muted, and its reply stays its own.
   *  Not its offset, which is a place in the old transcript. */
  function rekey(oldId, newId) {
    if (oldId === newId) return;
    readMuted(); // as in toggleMuted
    if (muted.delete(oldId)) { muted.add(newId); writeStore(STORE_MUTED, [...muted]); }
    if (replyOf === oldId) replyOf = newId;
  }

  /** Forget a session's offset, so a re-opened session re-baselines. */
  function forget(sessionId) {
    spokenBytes.delete(sessionId);
    turnToken.delete(sessionId);
  }

  // Prime the settings cache; the first alert can arrive before any reply does.
  if (window.api && window.api.getEffectiveSettings) {
    window.api.getEffectiveSettings(null).then((s) => { if (s) cachedSettings = s; }).catch(() => {});
  }

  window.speech = {
    speakReply,
    isReadingReply,
    warmUp,
    forget,
    rekey,
    settingsChanged: currentSettings,
    onChanged,
    isEnabled,
    setEnabled,
    isMuted,
    toggleMuted,
    shouldSpeakFor,
    stateFromMessage,
    announceAttention,
    announceFinished,
    cancel,
  };
})();
