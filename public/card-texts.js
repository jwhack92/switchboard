// What a model wrote about where each session stands, for its card on top of the Sessions list
// (active-top.js). Main has it written and keeps it; it only does so for sessions that have a
// card on screen in some window, so this says which those are.
//
//   CardTexts.show(ids)     these have a card on screen now, [] when none can be seen
//   CardTexts.of(id)        { where, now, next, isYours, atMs }, or null. isYours: next is for the user to do
//   CardTexts.seen(id)      the user went to it: its step does not call any more, in no window
//   CardTexts.byItself(run)  what run shows was not asked for: that is no seen
//   CardTexts.onChange      called with the id of a session whose text is new, set by active-top.js
//
// Without the calls of main, or with the setting turned off, there is no text for any.
(function () {
  'use strict';

  const texts = new Map();
  const AGAIN_MS = 20000;
  let shown = '[]';
  let isOff = false;   // by the last word of main
  let asks = 0;
  let failedMs = 0;    // when main gave no answer; then it is asked again, but not with every draw

  const plain = (text) => (typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : '');
  const isSame = (a, b) => ['where', 'now', 'next', 'isYours', 'atMs'].every((key) => a?.[key] === b?.[key]);

  function keep(id, text) {
    const next = text && plain(text.where) ? { where: plain(text.where), now: plain(text.now), next: plain(text.next), isYours: text.isYours === true, atMs: Number(text.atMs) || 0 } : null;
    const before = texts.get(id) || null;
    if (!next && !before) return;
    // The answer to an older question can come after a newer text.
    if (next && before && (isSame(next, before) || next.atMs < before.atMs)) return;
    if (next) texts.set(id, next); else texts.delete(id);
    api.onChange(id);
  }

  async function ask(ids) {
    const mine = ++asks;
    const answer = await Promise.resolve(window.api?.cardTexts ? window.api.cardTexts(ids) : { ok: true, isOn: false }).catch(() => null);
    if (mine !== asks) return;
    // What is held stays: a text that was written is not wrong because of that.
    if (!answer?.ok) { failedMs = Date.now(); return; }
    failedMs = 0;
    isOff = !answer.isOn;
    if (!ids.length) return;
    // Turned off, or a main that has no such thing: what Claude wrote last stands there.
    if (!answer.isOn) { for (const id of [...texts.keys()]) keep(id, null); return; }
    for (const id of ids) if (answer.texts?.[id]) keep(id, answer.texts[id]);
  }

  function show(ids) {
    const next = JSON.stringify([...ids].sort());
    if (next === shown && !(failedMs && Date.now() - failedMs >= AGAIN_MS)) return;
    shown = next;
    void ask([...ids]);
  }

  // One can be on its way while the setting is turned off.
  window.api?.onCardText?.((text) => { if (text?.sessionId && !isOff) keep(text.sessionId, text); });
  // Turned on or off: main says anew what there is.
  window.api?.onSettingsChanged?.((patch) => {
    if (!patch || !('cardTexts' in patch)) return;
    isOff = patch.cardTexts === false;
    void ask(JSON.parse(shown));
  });

  let isByItself = false;

  /** Main has the word, also for a text that is being written; here it goes at once. */
  function seen(id) {
    if (isByItself) return;
    const text = texts.get(id);
    if (text?.isYours) { texts.set(id, { ...text, isYours: false }); api.onChange(id); }
    window.api?.cardTextSeen?.(id);
  }

  /** What the page brings up by itself, at a start or in place of one that went, the user did not go to. */
  function byItself(run) {
    isByItself = true;
    try { return run(); } finally { isByItself = false; }
  }

  const api = { show, seen, byItself, of: (id) => texts.get(id) || null, onChange: (_id) => {} };
  window.CardTexts = api;
})();
