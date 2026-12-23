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
//   TypedDrafts.writeSoon()          something else in the store of the page must be on the disk in a moment
//   TypedDrafts.hasLoose()           something is only in this window, and goes with it
//
// The store is shared by all windows, and two of them can write at the same place at a
// time. So each has its own, and one that is closed leaves it to the next that asks: main
// knows which windows there are (main.js, 'typed-owners').
//
// What looks like a password or a key is not written to the disk. It is in the store of the
// window, which a reload leaves alone, and the question before a quit speaks of it.
(function (root) {
  'use strict';

  const START = 'typed|';
  const FLUSH_MS = 1000; // so much of the typing is lost at most when the computer goes off

  // The certain ones of hide-secrets.js: "the token is wrong" in a message is no secret.
  const SECRETS = [
    /-----BEGIN [A-Z ]*PRIVATE KEY/,
    /\b[a-z][a-z0-9+.-]{0,20}:\/\/[^\s/@:]*:[^\s/@]+@/i,
    /\b(?:sk[-_]|gh[a-z]_|github_pat_|glpat-|xox[a-z]-|xapp-|npm_|whsec_)[\w-]{16,}/,
    /\b(?:AKIA|ASIA)[A-Z0-9]{12,}|\bAIza[\w-]{20,}|\beyJ[\w-]{8,}\.[\w-]+/,
    /(?:password|passwd|passphrase|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key)["']?\s*[:=]\s*["']?(?=[^\s"']{0,60}\d)[^\s"']{6,}/i,
    /\b(?:password|passphrase)\s+(?:is|:|=)\s*\S{4,}/i,
  ];
  const looksSecret = (text) => SECRETS.some((one) => one.test(text));

  /** windows(): { own, open }: the name of this window, and those of all there are. */
  function createTypedDrafts({ disk, here, windows, flush = () => {}, later = setTimeout, now = Date.now }) {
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

    function drop(place) {
      const key = keyOf(own(), place);
      if (read(disk, key)) flushSoon();
      remove(disk, key);
      remove(here, key);
    }

    /** isFile: it is in a file on this computer, or was going to be: what stands there is no reason. True when it is on the disk. */
    function keep(place, value, { isFile = false } = {}) {
      if (isEmpty(value) && !isFile) { drop(place); return true; }
      const key = keyOf(own(), place);
      const text = JSON.stringify({ at: now(), value });
      if (isFile || !looksSecret(textsIn(value).join('\n'))) {
        try {
          disk.setItem(key, text);
          remove(here, key);
          flushSoon();
          return true;
        } catch { /* full */ }
      }
      remove(disk, key); // what was there is older, and would come back in its place
      flushSoon();
      try { here.setItem(key, text); } catch { /* full too: it is in its box */ }
      return false;
    }

    /** Every entry on the disk whose place is wanted: [{ key, owner, place }]. */
    function entries(isWanted) {
      const found = [];
      for (let i = 0; i < disk.length; i++) {
        const key = disk.key(i);
        if (!key?.startsWith(START)) continue;
        const cut = key.indexOf('|', START.length);
        const [owner, place] = [key.slice(START.length, cut), key.slice(cut + 1)];
        if (isWanted(place)) found.push({ key, owner, place });
      }
      return found;
    }

    /** The newest one a window left that is gone. It is this window's from now on. */
    function inherit(place) {
      const { own: mine, open } = windows();
      const left = entries((one) => one === place).filter(({ owner }) => owner !== mine && !open.includes(owner))
        .map(({ key }) => ({ key, kept: read(disk, key) })).filter(({ kept }) => kept)
        .sort((a, b) => b.kept.at - a.kept.at);
      if (!left.length) return null;
      const [{ key, kept }] = left;
      try { disk.setItem(keyOf(mine, place), JSON.stringify(kept)); } catch { return kept.value; } // full: it stays where it is
      remove(disk, key);
      flushSoon();
      return kept.value;
    }

    const ownAt = (place) => { const key = keyOf(own(), place); return read(here, key) || read(disk, key); };
    const take = (place) => ownAt(place)?.value ?? inherit(place);

    // The page before this one may have gone before it could have it written.
    if (disk.length) flushSoon();

    const places = (start) => { const mine = own(); return entries((place) => place.startsWith(start)).filter(({ owner }) => owner === mine).map(({ place }) => place); };

    return {
      keep, take, drop, places, writeSoon: flushSoon,
      has: (place) => !!ownAt(place),
      adopt(start) {
        const { own: mine, open } = windows();
        const left = entries((place) => place.startsWith(start)).filter(({ owner }) => owner === mine || !open.includes(owner));
        return [...new Set(left.map(({ place }) => place))];
      },
      move(from, to) {
        const had = ownAt(from);
        if (!had) return;
        drop(from);
        keep(to, had.value);
      },
      hasLoose() {
        const mine = keyOf(own(), '');
        for (let i = 0; i < here.length; i++) if (here.key(i)?.startsWith(mine)) return true;
        return false;
      },
    };
  }

  if (typeof module !== 'undefined' && module.exports) { module.exports = { createTypedDrafts, looksSecret }; return; }

  // The small window for answers is one of a kind, and has none of these calls.
  const alone = { own: 'answers', open: ['answers'] };
  root.TypedDrafts = createTypedDrafts({
    disk: root.localStorage, here: root.sessionStorage,
    windows: () => root.api.typedOwners?.() ?? alone,
    flush: () => window.api.flushTyped(),
  });
  root.addEventListener('pagehide', () => window.api.flushTyped());
})(typeof window !== 'undefined' ? window : globalThis);
