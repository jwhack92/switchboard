// --- The pull requests a session opened -------------------------------------------
//
// Claude Code writes a line of its own into the transcript when a session has
// opened a pull request:
//   { type: 'pr-link', prNumber, prUrl, prRepository, sessionId, timestamp }
// The index keeps them (harnesses/claude.js), and the list of sessions brings them
// here. Nothing is asked of the network here: whether one is merged, and what its
// checks say, is known when the user has turned that on (pull-checks.js).
//
// The address comes from a file, so linkOf lets only one shape through, in the
// index and again before a click hands it to the browser.
//
// Reads when called: sessionMap (app.js), PICONS, showContextMenu (projects-view.js),
// showCopyNote (copy-text.js), PullChecks (pull-checks.js).

(function () {
  'use strict';

  const KEPT = 20; // of one session, the newest

  // GitHub, GitLab and Bitbucket, also on a host of one's own.
  const ADDRESS = /^https:\/\/([a-z0-9.-]+(?::\d{1,5})?)\/((?:[\w.~-]+\/)+)(?:pull|merge_requests|pull-requests)\/(\d{1,9})\/?$/i;

  /** { number, url, repo } of an address that is one of a pull request, or null. */
  function linkOf(url) {
    if (typeof url !== 'string' || url.length > 500) return null;
    const found = ADDRESS.exec(url);
    // "a/b/../../c/d" would name one repository and open another.
    if (found && found[2].split('/').some((part) => part === '.' || part === '..')) return null;
    return found ? { number: Number(found[3]), url, repo: found[2].replace(/(?:\/-)?\/$/, '') } : null;
  }

  /** The kept addresses as one text, with that of a line of the transcript of `ownId` as the newest. Unchanged for any other line. */
  function withLine(kept, entry, ownId) {
    // A fork begins with the lines of its source, which name that session.
    const copied = ownId && typeof entry?.sessionId === 'string' && entry.sessionId !== ownId;
    const link = entry?.type === 'pr-link' && !copied && linkOf(entry.prUrl);
    if (!link) return kept;
    return JSON.stringify([...addresses(kept).filter((url) => url !== link.url), link.url].slice(-KEPT));
  }

  function addresses(kept) {
    try {
      const list = JSON.parse(kept || '[]');
      return Array.isArray(list) ? list : [];
    } catch { return []; }
  }

  /** What the index has kept, as links, the newest first. */
  const linksOf = (kept) => addresses(kept).map(linkOf).filter(Boolean).reverse();

  const api = { linkOf, withLine, linksOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window === 'undefined') return;

  // --- The page ---

  window.PullRequests = api;
  const of = (id) => linksOf(sessionMap.get(id)?.pulls);
  /** The repository, with the site when it is not GitHub: the address is what a transcript says. */
  const placeOf = (link) => { const host = ADDRESS.exec(link.url)[1].toLowerCase(); return host === 'github.com' ? link.repo : `${link.repo} on ${host}`; };
  const standOf = (link) => window.PullChecks?.of(link.url) || null;
  const titleOf = (link) => { const pull = standOf(link); return `Open pull request #${link.number} of ${placeOf(link)} in the browser${pull ? ` (${window.PullChecks.wordsOf(pull)})` : ''}`; };

  async function open(url) {
    const link = linkOf(url);
    try {
      if (!link) throw new Error('not an address of a pull request');
      await window.api.openExternal(link.url);
      window.PullChecks?.opened(link.url);
    } catch { showCopyNote('Not opened: there is no browser to open it.'); }
  }

  /** Two repositories can have the same number. */
  function menuItems(id) {
    const links = of(id);
    const several = new Set(links.map(placeOf)).size > 1;
    return links.flatMap((link) => {
      const pull = standOf(link);
      const hint = [several || placeOf(link) !== link.repo ? placeOf(link) : '', pull ? window.PullChecks.wordsOf(pull, { when: false }) : ''].filter(Boolean).join(' · ');
      return [{ label: `Open pull request #${link.number}`, icon: PICONS.open(14), hint, title: titleOf(link), onClick: () => open(link.url) },
        ...(pull ? window.PullChecks.menuItems(id, link) : [])];
    });
  }

  /** For both menus of a session: one line, however many there are. */
  api.menuItems = (id) => {
    const items = menuItems(id);
    return of(id).length > 1 ? [{ label: 'Open pull request', icon: PICONS.open(14), submenu: items }] : items;
  };

  api.linksFor = of;
  api.open = open;
  /** All of them, from the mark in the row. */
  api.openMenu = (id, anchor) => showContextMenu(menuItems(id), { anchor });

  /** For the details card. */
  api.cardLinks = (id) => of(id).map((link) => ({ text: `#${link.number}${standOf(link) ? ` ${window.PullChecks.wordsOf(standOf(link))}` : ''}`, title: titleOf(link), run: () => open(link.url) }));

  /** One click opens the only one, unless there is something to do about it. */
  const hasMenu = (links) => links.length > 1 || (!!links.length && !!standOf(links[0]) && window.PullChecks.hasMore(standOf(links[0])));

  let button = null;

  /** The newest one in the terminal header, with a menu when there are more. id null: no session is on screen. */
  api.showInHeader = (id) => {
    window.PullChecks?.shown();
    const links = id ? of(id) : [];
    if (!button) {
      const controls = links.length && document.getElementById('terminal-header-controls');
      if (!controls) return;
      button = document.createElement('button');
      button.id = 'header-pull';
      button.type = 'button';
      button.addEventListener('click', () => {
        const now = of(button.dataset.sessionId);
        if (hasMenu(now)) api.openMenu(button.dataset.sessionId, button);
        else if (now.length) open(now[0].url);
      });
      controls.prepend(button);
    }
    button.hidden = !links.length;
    button.dataset.sessionId = id || '';
    if (!links.length) return;
    const more = links.length - 1;
    button.textContent = `#${links[0].number}${more ? ` +${more}` : ''}`;
    const pull = standOf(links[0]);
    if (pull) {
      const sign = document.createElement('span');
      sign.className = 'pull-sign';
      sign.dataset.kind = window.PullChecks.kindOf(pull);
      if (pull.oldMs) sign.dataset.old = 'true';
      sign.innerHTML = window.PullChecks.iconOf(pull);
      button.prepend(sign);
    }
    button.title = more ? `${links.length} pull requests of this session${pull ? `. #${links[0].number}: ${window.PullChecks.wordsOf(pull)}` : ''}` : titleOf(links[0]);
    button.setAttribute('aria-label', button.title);
    if (hasMenu(links)) button.setAttribute('aria-haspopup', 'menu');
    else button.removeAttribute('aria-haspopup');
  };
})();
