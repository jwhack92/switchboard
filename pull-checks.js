'use strict';
// pull-checks.js: how the pull requests of the sessions stand, for every window.
//
// Off until the user turns it on (pullChecks in the global settings): it asks
// GitHub, through the user's own gh (pull-checks-read.js).
//
// A page says which sessions it shows (pull-checks-watch), and nothing while it is
// hidden. Their open pull requests are looked at, one at a time, each every five
// minutes and after a turn that pushed. One that is merged is not asked for again,
// and one that is closed only after the next start: it can be opened again.
//
// A timer runs only while a page shows such a session. When gh gives no answer
// everything rests: until the app starts again, the settings are opened or the
// switch is turned when gh is missing, too old or signed out, else for a while.
//
// What was seen before is still shown then. The page is told of when it is
// (oldMs), and also for one that nobody looked at for long.

const { askable, argsFor, findGh, standOf, troubleOf } = require('./pull-checks-read');

const EVERY_MS = 5 * 60 * 1000;
/** Between two looks: a list with many pull requests is no burst, and stays far below what GitHub allows in an hour. */
const APART_MS = 3000;
/** The last lines of a turn are written, then GitHub has begun the checks. */
const READ_AFTER_MS = 3000;
const PUSHED_AFTER_MS = 10000;
const LOOK_LIMIT_MS = 30000;
const REST_MS = { many: 60 * 60 * 1000, failed: 15 * 60 * 1000 };
/** Longer than two looks are apart: a state from before that is an old one. */
const OLD_MS = 15 * 60 * 1000;
/** A computer that wakes up has no network at first. */
const WAKE_MS = 20000;
const KEPT = 300;
const VARS = { GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', GH_NO_EXTENSION_UPDATE_NOTIFIER: '1', GH_DEBUG: '', GH_FORCE_TTY: '', NO_COLOR: '1', CLICOLOR_FORCE: '0' };

/**
 * isOn()                    the setting
 * pullsOf(id)               the addresses the index kept of a session, newest first
 * pushedSince(id, ms)       whether the session pushed since then
 * load(), save(list)        what was seen, over a restart
 * run(file, args, options, done)   as runGit in git-off-main.js
 */
function createPullChecks({
  ipcMain, registry, log, isOn, pullsOf, pushedSince, load, save, home,
  run = require('./git-off-main').runGit, find = findGh,
  now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout,
}) {
  let on = null;
  let known = null;           // url -> { url, ...standOf(), atMs, seenMs, asked, pushAt }
  const views = new Map();    // window id -> the sessions it shows
  const heard = new WeakSet();
  const turns = new Map();    // session -> since when it works
  const pushTimers = new Set();
  const gone = new Set();     // pull requests that gh does not get
  const failed = new Map();   // url -> when gh gave no answer for it
  let trouble = null;         // { kind, untilMs }
  let toldOld = '[]';         // the old ones the pages know of
  let looking = false;
  let lastMs = 0;
  let wokeMs = 0;
  let timer = null;
  let over = false;

  function all() {
    if (!known) {
      let list = [];
      try { list = load() || []; } catch (err) { log.warn('[pull-checks] load:', err.message); }
      known = new Map((Array.isArray(list) ? list : []).filter((one) => one && askable(one.url) && Number.isFinite(one.atMs) && Array.isArray(one.failed) && Array.isArray(one.said)).map((one) => [one.url, { ...one, asked: false, pushAt: 0 }]));
    }
    return known;
  }

  function keep() {
    const list = [...all().values()].sort((a, b) => b.atMs - a.atMs).slice(0, KEPT);
    try { save(list.map(({ asked, pushAt, ...one }) => one)); } catch (err) { log.warn('[pull-checks] save:', err.message); }
  }

  const isActive = () => {
    if (on === null) on = isOn() === true;
    return on && !over;
  };

  const isOld = (one) => one.state !== 'merged' && (!!trouble || gone.has(one.url) || now() - one.atMs > OLD_MS);
  const oldOnes = () => JSON.stringify([...all().values()].filter(isOld).map(({ url }) => url));

  function snapshot() {
    if (!isActive()) return { on: false, trouble: null, pulls: {} };
    return {
      on: true, trouble: trouble?.kind || null,
      pulls: Object.fromEntries([...all().values()].map((one) => [one.url, {
        state: one.state, checks: one.checks, failed: one.failed, more: one.more, changes: one.changes,
        comments: one.said.filter((ms) => ms > one.seenMs).length, ...(isOld(one) ? { oldMs: one.atMs } : {}),
      }])),
    };
  }
  const tell = () => {
    toldOld = isActive() ? oldOnes() : '[]';
    registry.broadcast('pull-checks', snapshot());
  };
  /** Time makes them old, and nobody waits for that: asked when somebody looks again. */
  const tellOld = () => { if (isActive() && oldOnes() !== toldOld) tell(); };

  const shownIds = () => [...new Set([...views.values()].flat())];
  const linksOf = (id) => pullsOf(id).map(askable).filter(Boolean);

  /** When this one is to be looked at: 0 at once, Infinity never. */
  function dueAt(url) {
    const one = all().get(url);
    if (gone.has(url)) return Infinity;
    // GitHub gives up on some that are very large. The others have their turn first.
    const notBefore = failed.has(url) ? failed.get(url) + REST_MS.failed : 0;
    if (!one) return notBefore;
    if (one.state === 'merged') return Infinity;
    // Its session may have opened a closed one again.
    const every = one.state === 'closed' && one.asked ? Infinity : one.atMs + EVERY_MS;
    return Math.max(notBefore, Math.min(one.pushAt || Infinity, every));
  }

  function next() {
    let first = null;
    for (const id of shownIds()) {
      for (const link of linksOf(id)) {
        const at = dueAt(link.url);
        if (at < (first ? first.at : Infinity)) first = { at, link };
      }
    }
    return first;
  }

  function plan() {
    clearTimer(timer);
    timer = null;
    if (!isActive() || looking || !views.size) return;
    const wanted = next();
    if (!wanted) return;
    // No longer than that: the clock may have been set back.
    const at = Math.max(wanted.at, Math.min(lastMs + APART_MS, now() + WAKE_MS), trouble ? trouble.untilMs : 0);
    if (at === Infinity) return;
    timer = setTimer(() => {
      timer = null;
      if (trouble && trouble.untilMs <= now()) trouble = null;
      const due = next(); // the list may be another one by now
      if (due && due.at <= now()) look(due.link);
      else plan();
    }, Math.max(0, at - now()));
  }

  function rest(kind) {
    trouble = { kind, untilMs: REST_MS[kind] ? now() + REST_MS[kind] : Infinity };
    log.info(`[pull-checks] no answer (${kind})`); // not what gh wrote: names of private repositories can be in it
    tell();
  }

  function look(link) {
    const file = find();
    if (!file) { rest('none'); return; }
    looking = true;
    const startedMs = now();
    run(file, argsFor(link), { cwd: home, vars: VARS, timeout: LOOK_LIMIT_MS, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
      looking = false;
      lastMs = Math.max(lastMs, now()); // later already, when the computer woke up
      if (!isActive()) return; // turned off meanwhile
      let kind = err ? troubleOf(err, String(stderr || '')) : null;
      if (!kind) try { learned(link, standOf(stdout), startedMs); } catch (fault) {
        log.warn('[pull-checks] not understood:', fault.name);
        kind = 'failed';
      }
      if (kind === 'gone') { gone.add(link.url); trouble = null; tell(); }
      // Asleep in between: that says nothing about gh.
      else if (kind && !(kind === 'failed' && wokeMs > startedMs)) {
        if (kind === 'failed') failed.set(link.url, now());
        rest(kind);
      }
      plan();
    });
  }

  function learned(link, stand, startedMs) {
    const before = all().get(link.url);
    const { pushAt = 0, atMs: _at, asked: _asked, seenMs, ...had } = before || {};
    trouble = null;
    failed.delete(link.url);
    known.set(link.url, {
      ...stand, url: link.url, atMs: now(), asked: true,
      // What was said before the app first looked is not new.
      seenMs: seenMs ?? startedMs,
      pushAt: pushAt > startedMs ? pushAt : 0,
    });
    const { url, ...rested } = had;
    if (!before || JSON.stringify(Object.entries(rested).sort()) !== JSON.stringify(Object.entries(stand).sort())) keep();
    tell();
    if (before) news(link, before, stand);
  }

  /** What the user is to hear of: checks that failed on this commit, and a merge. Not what was so at the first look. */
  function news(link, before, stand) {
    let kind = null, text = '';
    if (stand.state === 'merged' && before.state !== 'merged') {
      kind = 'merged';
      text = `Pull request #${link.number} was merged`;
    } else if (['open', 'draft'].includes(stand.state) && stand.checks === 'failed' && (before.checks !== 'failed' || before.head !== stand.head)) {
      kind = 'checks';
      const count = stand.failed.length + stand.more;
      text = count === 1 ? `Check failed on pull request #${link.number}: ${stand.failed[0]}` : `${count} checks failed on pull request #${link.number}`;
    }
    if (!kind) return;
    const id = shownIds().find((one) => linksOf(one).some(({ url }) => url === link.url));
    const owner = id && registry.ownerWindow(id);
    const windowId = owner ? owner.id : [...views].find(([, ids]) => ids.includes(id))?.[0];
    if (windowId !== undefined) registry.sendTo(windowId, 'pull-checks-news', id, kind, text);
  }

  function setView(windowId, ids) {
    if (ids.length) views.set(windowId, ids);
    else if (!views.delete(windowId)) return;
    if (ids.length) tellOld();
    plan();
  }

  ipcMain.handle('pull-checks', () => snapshot());
  ipcMain.on('pull-checks-watch', (event, ids) => {
    const windowId = registry.windowIdOf(event);
    if (windowId == null || !Array.isArray(ids)) return;
    const page = event.sender;
    if (!heard.has(page)) {
      heard.add(page);
      // A page that closes, crashes or is loaded again says nothing any more.
      for (const end of ['destroyed', 'render-process-gone', 'did-navigate']) page.on(end, () => setView(windowId, []));
    }
    setView(windowId, ids.filter((id) => typeof id === 'string').slice(0, 1000));
  });
  /** The user opened it in the browser from here. */
  ipcMain.on('pull-checks-opened', (_event, url) => {
    const one = isActive() && typeof url === 'string' && all().get(url);
    if (!one) return;
    one.seenMs = now();
    keep();
    tell();
  });
  /** For the settings: whether gh is there, without a start of it. Somebody who looks there may just have repaired it. */
  ipcMain.handle('pull-checks-gh', () => {
    const last = trouble?.kind || null;
    const isThere = !!find();
    if (isThere) {
      if (trouble?.untilMs === Infinity) trouble = null;
      gone.clear(); // perhaps another account is signed in now
      plan();
    }
    return isThere ? (last === 'none' ? null : last) : 'none';
  });

  function quiet() {
    clearTimer(timer);
    timer = null;
    for (const one of pushTimers) clearTimer(one);
    pushTimers.clear();
    turns.clear();
  }

  return {
    /** The signals of a session changed: at the end of a turn that pushed, its pull requests are looked at anew. */
    signals(id, entry) {
      if (!isActive()) return;
      if (entry?.busy) { if (!turns.has(id)) turns.set(id, entry.busySinceMs || now()); return; }
      const sinceMs = turns.get(id);
      turns.delete(id);
      if (sinceMs === undefined || !entry?.live || !linksOf(id).length) return;
      const wait = setTimer(async () => {
        pushTimers.delete(wait);
        const pushed = await Promise.resolve(pushedSince(id, sinceMs)).catch(() => false);
        if (pushed !== true || !isActive()) return;
        for (const { url } of linksOf(id)) {
          const one = all().get(url);
          if (one) one.pushAt = now() + PUSHED_AFTER_MS;
        }
        plan();
      }, READ_AFTER_MS);
      pushTimers.add(wait);
    },
    /** Some global settings were saved; patch has the ones that were. */
    settingsSaved(patch) {
      if (!('pullChecks' in patch)) return;
      const was = on;
      on = null;
      if (isActive() === was) return; // the settings page saves all it shows
      if (trouble?.kind !== 'many') trouble = null;
      gone.clear();
      failed.clear();
      if (!isActive()) quiet();
      tell();
      plan();
    },
    /** The computer was asleep: timers do not count that everywhere. */
    wake() {
      if (!isActive()) return;
      wokeMs = now();
      lastMs = wokeMs + WAKE_MS - APART_MS;
      if (trouble?.kind === 'failed') { trouble.untilMs = Math.min(trouble.untilMs, lastMs); failed.clear(); }
      tellOld();
      plan();
    },
    shutdown() { over = true; quiet(); },
  };
}

module.exports = { createPullChecks, EVERY_MS, APART_MS, READ_AFTER_MS, PUSHED_AFTER_MS, REST_MS, WAKE_MS };
