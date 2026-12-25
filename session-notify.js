'use strict';
// Notifications of the system: a session needs an answer, or has finished.
//
// A page says that something happened (public/session-alerts.js). It knows what
// the user looks at and which sessions are to stay quiet, and decides with what
// the voice uses. Here is what only main can do: one notification per session
// whichever window it is in, several at once made one, and taking it back.
//
// Nothing polls. changed() is called when a session's state or window changed,
// and does nothing while no notification is open.

const { hideSecrets } = require('./hide-secrets');

const GROUP_MS = 2000;
const NAME_MAX = 60;
const PROJECT_MAX = 30;
const TEXT_MAX = 100;      // two lines of a Windows notification
const LISTED_NAMES = 3;

function cutTo(text, max) {
  const chars = [...text];
  return chars.length <= max ? text : chars.slice(0, max - 1).join('').trimEnd() + '…';
}

/** One line without control characters, escape sequences, text direction marks and secrets. */
function plainLine(text, max) {
  const line = String(text ?? '').slice(0, 2000)
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b\u200e\u200f\u2028-\u202e\u2060-\u206f\ufeff]+/g, ' ');
  return cutTo(hideSecrets(line, line.length).replace(/\s+/g, ' ').trim(), max);
}

/** The news of a pull request (pull-checks.js), not of the session itself. */
const isOfPull = (kind) => kind === 'checks' || kind === 'merged';

const isAre = (n) => (n === 1 ? 'needs' : 'need');

/** Title and text for these alerts, already plain. */
function wordingOf(items) {
  if (items.length === 1) {
    const [{ name, project, text }] = items;
    return { title: project ? `${name} · ${project}` : name, body: text };
  }
  const asking = items.filter((item) => item.kind === 'question').length;
  const done = items.length - asking;
  const title = items.some((item) => isOfPull(item.kind)) ? 'News of your sessions'
    : !done ? `${asking} sessions need you`
    : !asking ? `${done} sessions finished`
      : `${items.length} sessions: ${asking} ${isAre(asking)} you, ${done} finished`;
  const all = [...new Map(items.map((item) => [item.sessionId, item.name])).values()]; // one can be there twice
  const names = all.slice(0, LISTED_NAMES).map((name) => cutTo(name, 28)).join(', ');
  const more = all.length - LISTED_NAMES;
  return { title, body: more > 0 ? `${names} and ${more} more` : names };
}

/**
 * Notification   Electron's
 * liveId(id)     the id a session has now: it can change while a notification is open
 * ownerOf(id)    the window that shows it, or null
 * holds(kind, id)   whether it still waits for an answer ('question'), or still rests ('finished')
 * enabled(kind)  the setting
 * open(id)       bring its window to the front and show it
 */
function createSessionNotify({
  Notification, liveId, ownerOf, holds, enabled, open, log, platform = process.platform,
  setTimer = setTimeout, clearTimer = clearTimeout,
}) {
  let coming = [];            // alerts of the last two seconds
  let timer = null;
  const shown = new Set();    // { note, items }: what the system shows, or keeps in its list
  let example = null;
  let failed = false;         // the system refused the last one

  const isOf = (id) => (item) => liveId(item.sessionId) === id;
  const stands = (item) => {
    const id = liveId(item.sessionId);
    if (!enabled(item.kind) || !holds(item.kind, id)) return false;
    // Another window has it now: the user took it there.
    const owner = ownerOf(id);
    return owner === null || owner === item.owner;
  };

  function close(entry) {
    shown.delete(entry);
    try { entry.note.close(); } catch (err) { log.warn('[notify] close:', err.message); }
  }

  /** Keeps the alerts that pass, and takes back a notification with none left. */
  function keep(passes) {
    coming = coming.filter(passes);
    if (!coming.length && timer) { clearTimer(timer); timer = null; }
    for (const entry of [...shown]) {
      entry.items = entry.items.filter(passes);
      if (!entry.items.length) close(entry);
    }
  }

  function make({ title, body }, { onClick, onFailed, onShow }) {
    // The servers of Linux read the text as markup, so its signs become ones that look alike.
    const safe = platform === 'linux' ? body.replace(/</g, '‹').replace(/>/g, '›').replace(/&/g, '＆') : body;
    const note = new Notification({ title, body: safe });
    note.on('click', onClick);
    note.on('show', () => { failed = false; onShow?.(); });
    note.on('failed', (_event, error) => {
      failed = true;
      log.warn('[notify] the system refused it:', String(error));
      onFailed?.();
    });
    return note;
  }

  function show() {
    timer = null;
    const items = coming.filter(stands);
    coming = [];
    if (!items.length || !Notification.isSupported()) return;
    const entry = { note: null, items };
    try {
      entry.note = make(wordingOf(items), {
        onClick: () => {
          const target = entry.items.find(stands) || entry.items[0] || items[0];
          close(entry);
          open(liveId(target.sessionId));
        },
        onFailed: () => shown.delete(entry),
      });
      // One that timed out still stands in the list of the system, and is taken
      // back from there. One that the user closed is gone.
      entry.note.on('close', (event) => { if (event?.reason === 'userCanceled') shown.delete(entry); });
      shown.add(entry);
      entry.note.show();
      log.info(`[notify] shown for ${items.map((item) => `${item.kind} ${item.sessionId}`).join(', ')}`);
    } catch (err) {
      shown.delete(entry);
      failed = true;
      log.warn('[notify] show:', err.message);
    }
  }

  return {
    /** Something happened to a session that the user does not see. True when it will be told. */
    alert({ sessionId, kind, name, project, text }) {
      const id = liveId(sessionId);
      const item = {
        sessionId, kind, owner: ownerOf(id),
        name: plainLine(name, NAME_MAX) || 'A session',
        project: plainLine(project, PROJECT_MAX),
        text: plainLine(text, TEXT_MAX),
      };
      if (!stands(item)) return false;
      // The new one takes the place of the old, but a question stays beside the news of a pull request.
      keep((other) => !isOf(id)(other) || isOfPull(other.kind) !== isOfPull(kind));
      coming.push(item);
      if (!timer) timer = setTimer(show, GROUP_MS);
      return true;
    },
    /** The user has looked at it. */
    seen(sessionId) {
      const id = liveId(sessionId);
      keep((item) => !isOf(id)(item));
    },
    /** A state, a window or a setting changed. */
    changed() {
      if (coming.length || shown.size) keep(stands);
    },
    /** Shows one whatever the settings say. Resolves to 'shown', 'refused' or 'unknown'. */
    example(onClick, waitMs = 3000) {
      if (!Notification.isSupported()) return Promise.resolve('refused');
      return new Promise((resolve) => {
        const late = setTimer(() => resolve('unknown'), waitMs);
        const done = (answer) => { clearTimer(late); resolve(answer); };
        try {
          example?.close();
          example = make({ title: 'Example session · Switchboard', body: 'Claude needs your permission' }, {
            onClick, onShow: () => done('shown'), onFailed: () => done('refused'),
          });
          example.show();
        } catch (err) {
          log.warn('[notify] example:', err.message);
          done('refused');
        }
      });
    },
    allowed: () => Notification.isSupported() && !failed,
    /** The app ends: a click on one that stays behind would start it again for nothing. */
    shutdown() {
      keep(() => false);
      try { example?.close(); } catch { /* it is gone */ }
    },
  };
}

module.exports = { createSessionNotify, plainLine, isOfPull };
