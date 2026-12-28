// typed-drafts.js: what somebody typed and did not send or save outlives its box, its
// page, its window and the app. As the message of a commit (git-commit.js), it is in the
// store of the page: on this computer only, and gone once it was sent or thrown away.
//
//   TypedDrafts.keep(place, value)   at every change. value: a text, or an object with texts. Empty: as drop
//   TypedDrafts.take(place)          what was kept there, or null
//   TypedDrafts.drop(place)          it was sent, saved or thrown away
//   TypedDrafts.move(from, to)       a session has another id
//   TypedDrafts.places(start)        the places of this window that begin so
//   TypedDrafts.adopt(start)         the same, with those of windows that are gone
//   TypedDrafts.has(place)           something is kept there for this window
//   TypedDrafts.isLeft(place)        a window that is gone left something there; nobody has it for the question
//   TypedDrafts.writeSoon()          something else in the store of the page must be on the disk in a moment
//   TypedDrafts.leave(place)         its session went to another window: the next that asks has it
//   TypedDrafts.keepLoose(place, value)  not on the disk, whatever it is
//   TypedDrafts.isSecret(place, text)  it may not be on the disk, for a text that is kept elsewhere
//   TypedDrafts.looseNames()         what goes with the app, for the question before a quit
//
// The store is shared by all windows, and two of them can write at the same place at a
// time. So each has its own, and one that is closed leaves it to the next that asks: main
// knows which windows there are, and who asked first (typed-owners.js).
//
// What looks like a password or a key is not written to the disk, and neither is its beginning
// while it is typed: what was taken out of the store stays in its files for days. It is in the
// memory of main, not in the session storage, which is a file too. The question before a quit
// speaks of it.
//
// What a closed window left and nobody asked for in 90 days is deleted when a window starts.
(function (root) {
  'use strict';

  const START = 'typed|';
  const FLUSH_MS = 500; // so much of the typing is lost at most when the computer goes off
  const KEEP_FOR_MS = 90 * 24 * 60 * 60 * 1000;

  // The certain ones of hide-secrets.js: "the token is wrong" in a message is no secret.
  const SECRETS = [
    /-----BEGIN [A-Z ]*PRIVATE KEY/,
    /\b[a-z][a-z0-9+.-]{0,20}:\/\/[^\s/@:]*:[^\s/@]+@/i,
    /\b(?:[sprw]k[-_]|gh[a-z]_|github_pat_|glpat-|xox[a-z]-|xapp-|npm_|whsec_)[\w-]{16,}/,
    /\b(?:AKIA|ASIA)[A-Z0-9]{12,}|\bAIza[\w-]{20,}|\beyJ[\w-]{8,}\.[\w-]+/,
    /(?:password|passwd|passphrase|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key)["']?\s*[:=]\s*["']?(?=[^\s"']{0,60}\d)[^\s"']{6,}/i,
    /\b(?:password|passphrase)(?:\s+is\s|\s*[:=])\s*\S{4,}/i,
    /\bbearer\s+(?=\S*\d)[\w.~+/=-]{8,}/i,
  ];
  const looksSecret = (text) => SECRETS.some((one) => one.test(text));

  // A text that ends in what can become one with the next keys.
  const BEGINNINGS = [
    /(?:password|passwd|passphrase|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key)["']?\s*[:=]\s*["']?\S+$/i,
    /\b(?:(?:password|passphrase)\s+is|bearer)\s+\S+$/i,
    /\b(?:[sprw]k[-_]|gh[a-z]_|github_pat_|glpat-|xox[a-z]-|xapp-|npm_|whsec_|AKIA|ASIA|AIza|eyJ)[\w.-]+$/,
    /:\/\/[^\s/@:]*:(?!\d{1,5}(?:[/?#]|$))[^\s/@]+$/, // not the port of an address
  ];
  const NEAR = 60; // letters before a word that say what it is
  /** The word that was changed last may be the beginning of a password or of a key. */
  function maybeSecret(before, now) {
    const most = Math.min(before.length, now.length);
    let from = 0;
    while (from < most && before[from] === now[from]) from++;
    let end = 0;
    while (end < most - from && before[before.length - 1 - end] === now[now.length - 1 - end]) end++;
    end = now.length - end;
    while (from > 0 && /\S/.test(now[from - 1])) from--;
    while (end < now.length && /\S/.test(now[end])) end++;
    const near = now.slice(Math.max(0, from - NEAR), end);
    return BEGINNINGS.some((one) => one.test(near));
  }

  /**
   * disk: the store all windows share. here: what may not be on the disk, this window's and what closed ones left.
   * windows(): { own, open }: the name of this window, and those of all there are. here is up to date after it.
   * flush(isLeaving): writes the store to the disk now; isLeaving: and waits until main has all of it, for the page goes.
   * claim(key): whether this window is the first that asks for what a closed one left.
   */
  function createTypedDrafts({ disk, here, windows, claim = () => true, flush = () => {}, later = setTimeout, now = Date.now }) {
    let name = null;
    const own = () => name ??= windows().own; // main is asked once, and not at every key
    const keyOf = (owner, place) => `${START}${owner}|${place}`;
    const read = (store, key) => { try { return JSON.parse(store.getItem(key)); } catch { return null; } };
    const remove = (store, key) => { try { store.removeItem(key); } catch { /* there is no store */ } };

    let isDue = false;
    function flushSoon() {
      if (isDue) return;
      isDue = true;
      later(() => { isDue = false; flush(); }, FLUSH_MS);
    }

    const textsIn = (value) => (typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(textsIn) : []);
    const isEmpty = (value) => !textsIn(value).some((text) => text.trim());

    const judged = new Map(); // place → { text, isSecret } of the last look at it
    function isSecret(place, text) {
      const last = judged.get(place);
      if (last?.text !== text) judged.set(place, { text, isSecret: looksSecret(text) || maybeSecret(last?.text || '', text) });
      return judged.get(place).isSecret;
    }

    function drop(place) {
      const key = keyOf(own(), place);
      const was = read(disk, key);
      remove(disk, key);
      remove(here, key);
      // At once, or an app that is killed now has it again after it was sent. And once more, should the store be later than the call.
      if (was) { flush(); flushSoon(); }
    }

    /** isFile: it is in a file on this computer, or was going to be: what stands there is no reason. True when it is on the disk. */
    function keep(place, value, { isFile = false } = {}) {
      if (isEmpty(value) && !isFile) { drop(place); return true; }
      const key = keyOf(own(), place);
      const text = JSON.stringify({ at: now(), value });
      const mayBeThere = isFile || !isSecret(place, textsIn(value).join('\n'));
      if (mayBeThere) {
        try {
          disk.setItem(key, text);
          remove(here, key);
          if (isFile) flush(); else flushSoon(); // a file comes a moment after its keys (unsaved-reload.js)
          return true;
        } catch { /* full */ }
      }
      remove(disk, key); // what was there is older, and would come back in its place
      flushSoon();
      try { here.setItem(key, mayBeThere ? JSON.stringify({ at: now(), value, noRoom: true }) : text); } catch { /* it is in its box */ }
      return false;
    }

    /** What the caller knows may not be on the disk. isLeaving: the page goes, and waits until main has it. */
    function keepLoose(place, value, { isLeaving = false } = {}) {
      const key = keyOf(own(), place);
      remove(disk, key);
      here.setItem(key, JSON.stringify({ at: now(), value }));
      if (isLeaving) flush(true);
    }

    /** Every entry of a store whose place is wanted: [{ store, key, owner, place }]. */
    function entries(store, isWanted) {
      const found = [];
      for (let i = 0; i < store.length; i++) {
        const key = store.key(i);
        if (!key?.startsWith(START)) continue;
        const cut = key.indexOf('|', START.length);
        const [owner, place] = [key.slice(START.length, cut), key.slice(cut + 1)];
        if (isWanted(place)) found.push({ store, key, owner, place });
      }
      return found;
    }

    const everywhere = (isWanted) => [disk, here].flatMap((store) => entries(store, isWanted));

    /** The newest one a window left that is gone. It is this window's from now on. */
    function inherit(place) {
      const { own: mine, open } = windows();
      const left = everywhere((one) => one === place).filter(({ owner }) => owner !== mine && !open.includes(owner))
        .map(({ store, key }) => ({ store, key, kept: read(store, key) })).filter(({ kept }) => kept)
        .sort((a, b) => b.kept.at - a.kept.at);
      const got = left.find(({ key }) => claim(key));
      if (!got) return null;
      const { store, key, kept } = got;
      const text = JSON.stringify(kept);
      remove(store, key); // first: a full store has room for it then, and one that stayed would come back after it was sent
      try { store.setItem(keyOf(mine, place), text); } catch { here.setItem(keyOf(mine, place), text); }
      flushSoon();
      return kept.value;
    }

    const ownAt = (place) => { const key = keyOf(own(), place); return read(here, key) || read(disk, key); };
    const take = (place) => ownAt(place)?.value ?? inherit(place);

    /** What nobody asked for in all that time. Its age stands first, so nothing long is read for it. */
    function deleteOld() {
      const oldest = now() - KEEP_FOR_MS;
      const old = entries(disk, () => true).filter(({ key }) => Number(/^\{"at":(\d+)/.exec(disk.getItem(key)?.slice(0, 30))?.[1]) < oldest);
      if (!old.length) return;
      const { own: mine, open } = windows();
      for (const { key, owner } of old) if (owner !== mine && !open.includes(owner)) remove(disk, key);
    }

    // The page before this one may have gone before it could have it written.
    if (disk.length) { deleteOld(); flushSoon(); }

    const places = (start) => { const mine = own(); return entries(disk, (place) => place.startsWith(start)).filter(({ owner }) => owner === mine).map(({ place }) => place); };

    return {
      keep, keepLoose, take, drop, places, isSecret, writeSoon: flushSoon,
      has: (place) => !!ownAt(place),
      isLeft(place) {
        const others = () => everywhere((one) => one === place).filter(({ owner }) => owner !== own());
        if (!others().length) return false; // mostly, and main is not asked
        const { open } = windows();
        return others().some(({ owner }) => !open.includes(owner));
      },
      adopt(start) {
        const { own: mine, open } = windows();
        const left = everywhere((place) => place.startsWith(start)).filter(({ owner }) => owner === mine || !open.includes(owner));
        return [...new Set(left.map(({ place }) => place))];
      },
      move(from, to) {
        const value = take(from);
        if (value === null) return;
        const there = take(to); // written there meanwhile: neither goes
        drop(from);
        keep(to, typeof there === 'string' && typeof value === 'string' ? `${value}\n\n${there}` : there ?? value);
      },
      leave(place) {
        const key = keyOf(own(), place);
        for (const store of [disk, here]) {
          const kept = read(store, key);
          if (!kept) continue;
          remove(store, key);
          const left = keyOf(`left-${own()}-${now()}`, place); // the name of no window
          try { store.setItem(left, JSON.stringify(kept)); } catch { here.setItem(left, JSON.stringify(kept)); }
        }
        flush();
      },
      looseNames() {
        const { own: mine, open } = windows();
        return [...new Set(entries(here, () => true).filter(({ owner }) => owner === mine || !open.includes(owner)).map(({ key, place }) => (
          place.startsWith('file:') ? place.split(/[\\/]/).pop()
            : read(here, key)?.noRoom ? 'a text for which there was no room on the disk' : 'a text with what looks like a password')))];
      },
    };
  }

  /** The store for what may not be on the disk: here for the page, and with tell() for the pages after it. */
  function createLooseStore(tell) {
    let kept = new Map();
    return {
      get length() { return kept.size; },
      key: (i) => [...kept.keys()][i] ?? null,
      getItem: (key) => kept.get(key) ?? null,
      setItem(key, text) { kept.set(key, text); tell(key, text); },
      removeItem(key) { if (kept.delete(key)) tell(key, null); },
      /** Main has it, and what other windows left since. */
      read(all) { kept = new Map(all); },
    };
  }

  if (typeof module !== 'undefined' && module.exports) { module.exports = { createTypedDrafts, createLooseStore, looksSecret }; return; }

  // The small window for answers is one of a kind, and has none of these calls: what is only in its page stays there.
  const alone = { own: 'answers', open: ['answers'] };
  const here = createLooseStore((key, text) => root.api.keepLoose?.(key, text));
  root.TypedDrafts = createTypedDrafts({
    disk: root.localStorage, here,
    windows() {
      const now = root.api.typedOwners?.();
      if (now) here.read(now.loose);
      return now || alone;
    },
    claim: (key) => root.api.claimTyped?.(key) ?? true,
    flush: (isLeaving) => window.api.flushTyped(isLeaving),
  });
  root.addEventListener('pagehide', () => window.api.flushTyped(true));
})(typeof window !== 'undefined' ? window : globalThis);
