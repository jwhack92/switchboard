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
  const marking = new Map();       // sessionId -> the mark that is being set (noteTurn)
  const turnToken = new Map();     // sessionId -> generation, to drop stale summaries
  // Everything that is said goes through here, one after the other (voice-queue.js).
  const queue = window.VoiceQueue.create({ tts: window.tts, locks: typeof navigator === 'undefined' ? null : navigator.locks, onResult });
  let trouble = null;              // why the last text could not be spoken, or null

  function onResult(error) {
    if (error === trouble) return;
    trouble = error;
    changed('voice');
  }

  // The last known settings. A change in Settings comes here at once (settingsChanged).
  let cachedSettings = {};

  // The switch and the mutes are the same in every window: the browser tells the
  // others what one has written (never the one that wrote it).
  let changed = () => {};
  window.addEventListener?.('storage', (e) => {
    if (e.key === STORE_ENABLED) {
      enabled = readStore(STORE_ENABLED, false) === true;
      if (!enabled) hush(() => true);
      changed('voice');
    } else if (e.key === STORE_MUTED) {
      readMuted();
      hush((id) => muted.has(id));
      changed('mutes');
    }
  });

  /** draw('voice') when the button has something else to say, draw('mutes') when
   *  another window muted a session or took that back. */
  function onChanged(draw) { changed = draw; }

  function isEnabled() { return enabled; }

  function setEnabled(value) {
    enabled = !!value;
    writeStore(STORE_ENABLED, enabled);
    if (!enabled) { hush(() => true); return enabled; }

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
    await readSettings();
    if (!enabled) return;   // toggled off again while we were asking
    const text = repliesWanted() ? 'Voice on.'
      : alertsWanted() ? 'Voice on. Replies are off, so only background sessions will speak. Turn on Speak Replies in settings to hear this one.'
        : 'Voice on, but replies and alerts are both off in settings, so nothing will speak.';
    queue.add({ kind: 'notice', id: null, prepare: () => (enabled ? { text, opts: speakOpts() } : null) });
  }

  function isMuted(sessionId) { return muted.has(sessionId); }

  function toggleMuted(sessionId) {
    // What the button showed here decides, not what another window made of it since.
    const mute = !muted.has(sessionId);
    // Every window writes the whole list: without this, ours erases a mute set in another.
    readMuted();
    if (mute) { muted.add(sessionId); hush((id) => id === sessionId); }
    else muted.delete(sessionId);
    writeStore(STORE_MUTED, [...muted]);
    return muted.has(sessionId);
  }

  /** A session is spoken for only when speech is on, it is not muted or set aside, and the
   *  engine actually works in this build. */
  function shouldSpeakFor(sessionId) {
    if (!enabled) return false;
    if (muted.has(sessionId)) return false;
    if (typeof isSessionSetAside === 'function' && isSessionSetAside(sessionId)) return false; // signals-client.js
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

  /** An alert waits for its turn, and is said only if it is wanted then. */
  function announce(kind, sessionId, text) {
    if (!alertsWanted() || !shouldAlertFor(sessionId)) return false;
    queue.add({
      kind,
      id: sessionId,
      prepare: async (item) => {
        await readSettings();
        return alertsWanted() && shouldAlertFor(item.id) ? { text, opts: speakOpts() } : null;
      },
    });
    return true;
  }

  /** The same for an alert, by the rule the notifications use too (session-alerts.js). */
  function shouldAlertFor(sessionId) {
    return shouldSpeakFor(sessionId) && !window.sessionAlerts?.staysQuiet(sessionId);
  }

  /** Speak Alerts and Speak Replies, as far as they are known. */
  function alertsWanted() { return cachedSettings.speakAlerts !== false; }
  function repliesWanted() { return cachedSettings.speakReplies === 'focused'; }

  /** A background session wants something. */
  function announceAttention(sessionId, name, message) {
    return announce('attention', sessionId, (name || 'a session').trim() + ' ' + stateFromMessage(message) + '.');
  }

  /** A background session finished its turn. */
  function announceFinished(sessionId, name) {
    return announce('finished', sessionId, (name || 'a session').trim() + ' finished.');
  }

  /** An alert that still waits is no longer true: the session was looked at, or works again. */
  function dropAlert(sessionId) {
    queue.drop((item) => item.id === sessionId && item.kind !== 'reply');
  }

  /** Nothing more from the sessions `which` names, a summary in flight included. */
  function hush(which) {
    queue.stop((item) => which(item.id));
    // Bumping the token makes its result arrive stale and be dropped.
    for (const id of turnToken.keys()) if (which(id)) turnToken.set(id, turnToken.get(id) + 1);
  }

  /** Barge-in. Called when you start talking or press Escape: silence, in every window. */
  function cancel() {
    hush(() => true);
    if (window.tts) window.tts.cancel();
  }

  /** Another session comes on screen: the reply of the one you leave ends, and
   *  nobody has to tell you about this one. Alerts of the others stay. */
  function show(sessionId) {
    queue.stop((item) => item.kind === 'reply' || item.id === sessionId);
    for (const id of turnToken.keys()) turnToken.set(id, turnToken.get(id) + 1);
  }

  // --- Speaking the focused session's actual reply -------------------------
  //
  // The text is not in the renderer — the terminal stream is escape sequences,
  // not prose — so it comes from the transcript through speech-new-text. Each
  // session keeps a byte offset; the first call for a session returns a baseline
  // and no text, so switching the feature on never reads the backlog aloud.

  async function readSettings() {
    try {
      const s = await window.api.getEffectiveSettings(null);
      if (s) cachedSettings = s;
    } catch {}
  }

  function speakOpts() {
    return { rate: Number(cachedSettings.speechRate) || 1, voice: cachedSettings.speechVoice || '' };
  }

  function sayReply(sessionId, text) {
    queue.add({
      kind: 'reply',
      id: sessionId,
      prepare: (item) => (repliesWanted() && shouldSpeakFor(item.id) ? { text, opts: speakOpts() } : null),
    });
  }

  /** True while the reply of this very session is being read aloud. */
  function isReadingReply(sessionId) {
    const item = queue.current();
    return !!item && item.kind === 'reply' && item.id === sessionId;
  }

  /** A turn begins, on screen or not. A reply to the one before that was not begun is old now. */
  function turnStarts(sessionId) {
    queue.drop((item) => item.kind === 'reply' && item.id === sessionId);
    if (turnToken.has(sessionId)) turnToken.set(sessionId, turnToken.get(sessionId) + 1);
    noteTurn(sessionId);
  }

  /**
   * Notes where the turn of this session begins: its reply is what comes after
   * this place. Without a mark the first reply of every session would be taken
   * for history. A session that has one keeps it.
   */
  function noteTurn(sessionId) {
    if (!enabled || spokenBytes.has(sessionId) || marking.has(sessionId)) return;
    marking.set(sessionId, window.api.speechNewText(sessionId).then((res) => {
      // A new session has no transcript yet, or is not in the index: all of it is new.
      if (res && !spokenBytes.has(sessionId)) spokenBytes.set(sessionId, res.error ? 0 : res.bytes);
    }).catch(() => {}).then(() => { marking.delete(sessionId); }));
  }

  /**
   * Called when the FOCUSED session finishes a turn.
   *
   * Measured on real transcripts: the median reply is ~88 seconds of speech and
   * 26 of 28 turns exceed 30, so the summarizer is the normal path rather than
   * an exception. A reply that already fits is spoken verbatim.
   *
   * whenOff, if given, is called when nothing is read: the settings say so, or
   * there are no words in the reply.
   */
  async function speakReply(sessionId, whenOff) {
    if (!shouldSpeakFor(sessionId)) return;

    // Before the first wait: cancel() can only drop what is counted here.
    const token = (turnToken.get(sessionId) || 0) + 1;
    turnToken.set(sessionId, token);
    const stale = () => turnToken.get(sessionId) !== token || !shouldSpeakFor(sessionId);

    await readSettings();
    if (!repliesWanted()) { if (whenOff) whenOff(); return; }

    let res;
    try {
      await marking.get(sessionId);
      res = await window.api.speechNewText(sessionId, spokenBytes.get(sessionId));
    } catch { res = null; }
    if (!res || res.error) { if (whenOff) whenOff(); return; }

    spokenBytes.set(sessionId, res.bytes);
    if (stale()) return;
    if (res.baseline || !res.text) { if (whenOff) whenOff(); return; }   // first sighting, or a tools-only turn

    const maxWords = window.speechText.wordsForSeconds(Number(cachedSettings.speechWindowSec) || 30);
    const fit = window.speechText.fitOrSummarize(res.text, maxWords);

    if (!fit.needsSummary) {
      if (fit.speak) sayReply(sessionId, fit.speak);
      else if (whenOff) whenOff();
      return;
    }

    let spokenText = '';
    try {
      // While nothing can be heard, no summary is paid for.
      const sum = trouble ? null : await window.api.speechSummarize(fit.clean, maxWords);
      if (sum && sum.summary) spokenText = sum.summary;
    } catch { /* fall through to extractive */ }

    // Any failure — HALT engaged, timeout, no output — degrades to the local
    // summary rather than going silent.
    if (!spokenText) spokenText = window.speechText.extractiveSummary(fit.clean, maxWords);

    if (stale() || !spokenText) return;
    sayReply(sessionId, spokenText);
  }

  /**
   * Start the summarizer ahead of need, when the focused session begins working.
   *
   * Gated on speech actually being on and replies actually being enabled, so a
   * user who only wants background alerts never spawns a summarizer at all.
   * Uses the cached settings rather than awaiting, because this fires on a hot
   * path and being a turn late here costs nothing.
   */
  function warmUp(sessionId) {
    if (!repliesWanted() || !shouldSpeakFor(sessionId)) return;
    if (!window.api || !window.api.speechWarmUp) return;
    window.api.speechWarmUp().catch(() => {});
  }

  /** The session goes on under a new id: it stays muted, and its reply stays its own.
   *  Not its offset, which is a place in the old transcript. */
  function rekey(oldId, newId) {
    if (oldId === newId) return;
    readMuted(); // as in toggleMuted
    if (muted.delete(oldId)) { muted.add(newId); writeStore(STORE_MUTED, [...muted]); }
    queue.rename(oldId, newId);
    noteTurn(newId);
  }

  /** Forget a session's offset, so a re-opened session re-baselines. */
  function forget(sessionId) {
    spokenBytes.delete(sessionId);
    turnToken.delete(sessionId);
  }

  // Prime the settings cache; the first alert can arrive before any reply does.
  readSettings();

  window.speech = {
    trouble: () => trouble,
    speakReply,
    turnStarts,
    noteTurn,
    isReadingReply,
    warmUp,
    forget,
    rekey,
    settingsChanged: readSettings,
    onChanged,
    isEnabled,
    setEnabled,
    isMuted,
    toggleMuted,
    shouldSpeakFor,
    stateFromMessage,
    announceAttention,
    announceFinished,
    dropAlert,
    show,
    hush: (sessionId) => hush((id) => id === sessionId),
    cancel,
  };
})();
