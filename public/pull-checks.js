// --- How the pull requests of the sessions stand -----------------------------------
//
// Main asks the user's own gh (pull-checks.js in the root) and sends word when
// something is new. This page says which sessions it shows, and nothing while it is
// hidden. It draws the mark in the row; the menus, the card and the button in the
// header are those of pull-requests.js, which asks here for the words.
//
// With the switch in the settings off, or without an answer, there is no mark, and
// everything is as it was before.
//
// The names of the checks come from GitHub: main has cut them to plain text, and
// here they are only ever set as text.
//
// Reads when called: sessionMap, activeSessionId, openSessions (app.js),
// refreshSidebar (sidebar.js), showContextMenu (projects-view.js), openSessionHere
// (quick-switcher.js), showCopyNote (copy-text.js), PromptTyping, PullRequests.

(function () {
  'use strict';

  const LOOK_MS = 400; // after the last render or the end of scrolling

  const svg = (inner) => `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
  const RING = '<circle cx="12" cy="12" r="9"/>';
  const ICONS_OF = {
    failed: svg(`${RING}<path d="M9 9l6 6M15 9l-6 6"/>`),
    changes: svg('<path d="M4 4h16v12h-9l-5 4v-4H4z"/><path d="M12 7v3.2M12 13v.1"/>'),
    comments: svg('<path d="M4 4h16v12h-9l-5 4v-4H4z"/><path d="M8.5 10h7"/>'),
    running: svg(`<circle cx="12" cy="12" r="9" stroke-dasharray="4 5"/><circle cx="12" cy="12" r="2.4" fill="currentColor" stroke="none"/>`),
    passed: svg(`${RING}<path d="M8 12.4l2.8 2.8L16 9.6"/>`),
    draft: svg('<circle cx="12" cy="12" r="9" stroke-dasharray="4 5"/>'),
    open: svg(RING),
    merged: svg('<circle cx="6" cy="5" r="2.6"/><circle cx="6" cy="19" r="2.6"/><circle cx="18" cy="13" r="2.6"/><path d="M6 7.6v8.8M6 8c1 3.5 4 5 9.4 5"/>'),
    closed: svg(`${RING}<path d="M7.5 12h9"/>`),
  };
  // What calls for the user most stands in the row.
  const ORDER = Object.keys(ICONS_OF);
  const STATES = { open: 'open', draft: 'draft', merged: 'merged', closed: 'closed' };

  /** What to do about it, in one word: the sign of a pull request. */
  function kindOf(pull) {
    if (pull.state === 'merged' || pull.state === 'closed') return pull.state;
    if (pull.checks === 'failed') return 'failed';
    if (pull.changes) return 'changes';
    if (pull.comments) return 'comments';
    return pull.checks === 'running' ? 'running' : pull.state === 'draft' ? 'draft' : pull.checks === 'passed' ? 'passed' : 'open';
  }

  const failedCount = (pull) => pull.failed.length + pull.more;

  /** With the day: these words stand there until the list is drawn again. */
  const whenText = (ms) => new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

  /** "draft, 2 checks failed, changes asked for, 3 new comments", and of when that is, if it is old */
  function wordsOf(pull, { when = true } = {}) {
    const words = [STATES[pull.state]];
    if (pull.state === 'open' || pull.state === 'draft') {
      if (pull.checks === 'failed') words.push(`${failedCount(pull)} ${failedCount(pull) === 1 ? 'check' : 'checks'} failed`);
      else if (pull.checks) words.push(`checks ${pull.checks}`);
      if (pull.changes) words.push('changes asked for');
    }
    if (pull.comments) words.push(`${pull.comments} new ${pull.comments === 1 ? 'comment' : 'comments'}`);
    if (when && pull.oldMs) words.push(`as of ${whenText(pull.oldMs)}`);
    return words.join(', ');
  }

  /** "lint, test and 2 more" */
  function namesOf(pull) {
    const { failed: names, more } = pull;
    if (more) return `${names.join(', ')} and ${more} more`;
    return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] || '';
  }

  /** What is put at the prompt. */
  function messageFor(number, pull) {
    return failedCount(pull) === 1
      ? `The check "${namesOf(pull)}" failed on pull request #${number}. Look at why and repair it.`
      : `${failedCount(pull)} checks failed on pull request #${number}: ${namesOf(pull)}. Look at why and repair them.`;
  }

  /** The one of these that the row speaks of: of the open ones what calls for the user most, else the newest. */
  function foremost(pulls) {
    const open = pulls.filter(({ pull }) => pull.state === 'open' || pull.state === 'draft');
    return open.sort((a, b) => ORDER.indexOf(kindOf(a.pull)) - ORDER.indexOf(kindOf(b.pull)))[0] || pulls[0] || null;
  }

  const TROUBLE = {
    none: 'gh was not found on this computer: install it from cli.github.com.',
    signedOut: 'gh is not signed in: run “gh auth login” in a terminal.',
    old: 'This gh is too old: install a newer one from cli.github.com.',
    many: 'GitHub says there were too many requests. It is asked again within an hour.',
    failed: 'gh gave no answer. It is asked again within 15 minutes.',
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = { kindOf, wordsOf, namesOf, messageFor, foremost, TROUBLE };
  if (typeof document === 'undefined') return;

  let now = { on: false, trouble: null, pulls: {} };
  const of = (url) => (now.on ? now.pulls[url] || null : null);

  // --- Which sessions are on screen ---

  let timer = null;
  let said = '[]';

  function onScreen() {
    if (!now.on || document.hidden) return [];
    const ids = activeSessionId ? [activeSessionId] : [];
    const list = document.getElementById('sidebar-content');
    const box = list?.getBoundingClientRect();
    if (box?.width && box.height) {
      for (const row of list.querySelectorAll('.session-item[data-session-id]')) {
        const id = row.dataset.sessionId;
        if (!sessionMap.get(id)?.pulls) continue; // most have none, and are not measured
        const at = row.getBoundingClientRect();
        if (at.height && at.bottom > box.top && at.top < box.bottom) ids.push(id);
      }
    }
    return [...new Set(ids)].filter((id) => sessionMap.get(id)?.pulls);
  }

  function say() {
    clearTimeout(timer);
    timer = null;
    const ids = onScreen();
    // A new pull request of the same session is news too.
    const text = JSON.stringify(ids.map((id) => [id, sessionMap.get(id).pulls]));
    if (text === said) return;
    said = text;
    window.api.pullChecksWatch(ids);
  }

  /** The list was drawn, or another session is on screen. */
  function shown() {
    if (!now.on) return;
    clearTimeout(timer);
    timer = setTimeout(say, LOOK_MS);
  }

  document.getElementById('sidebar-content')?.addEventListener('scroll', shown, { passive: true });
  window.addEventListener('resize', shown);
  document.addEventListener('visibilitychange', () => { if (now.on) say(); });

  function take(news) {
    if (JSON.stringify(news) === JSON.stringify(now)) return; // most looks find nothing new
    const wasOn = now.on;
    now = news;
    refreshSidebar();
    window.PullRequests.showInHeader(activeSessionId);
    window.GitWorktrees?.pullsChanged();
    settingsLine();
    if (now.on !== wasOn) say();
  }
  window.api.onPullChecks(take);
  // Not before: the files after this one are not there yet.
  document.addEventListener('DOMContentLoaded', () => window.api.pullChecks().then((news) => { if (news.on) take(news); }, () => {}));
  window.api.onPullChecksNews((id, kind, text) => window.sessionAlerts?.pull(id, kind, text));

  // --- The marks, the menu and the message ---

  /** The mark in a row of the Sessions tab, or null. A click on it opens the menu (sidebar.js). */
  function buildMark(id) {
    if (!now.on) return null;
    const first = foremost(window.PullRequests.linksFor(id).map((link) => ({ link, pull: of(link.url) })).filter(({ pull }) => pull));
    if (!first) return null;
    const mark = document.createElement('span');
    mark.className = 'session-pull';
    mark.dataset.kind = kindOf(first.pull);
    if (first.pull.oldMs) mark.dataset.old = 'true';
    mark.title = `Pull request #${first.link.number}: ${wordsOf(first.pull)}`;
    mark.setAttribute('role', 'img');
    mark.setAttribute('aria-label', mark.title);
    mark.innerHTML = ICONS_OF[mark.dataset.kind];
    return mark;
  }

  /** Puts the message at the prompt and shows the session. Enter is the user's to press. */
  async function ask(entry, link) {
    const pull = of(link.url);
    if (!pull || pull.checks !== 'failed') { showCopyNote('Nothing was typed: no check of it fails any more.'); return; }
    try {
      const { typed, why } = await window.PromptTyping.typeSlashCommand({ id: entry.session.sessionId, entry }, messageFor(link.number, pull));
      if (!typed) { showCopyNote(`Nothing was typed. ${why}`); return; }
      await openSessionHere(sessionMap.get(entry.session.sessionId) || entry.session);
      showCopyNote('The message is at the prompt. Press Enter to send it.');
    } catch (err) {
      console.warn('[pull-checks]', err);
      showCopyNote('Something went wrong. Look at the prompt before you press Enter.');
    }
  }

  /** What the menu has under a pull request: of when this is, if it is old, the checks that failed, and the way to the session. */
  function menuItems(id, link) {
    const pull = of(link.url);
    if (!pull) return [];
    const old = pull.oldMs ? [{ label: `As of ${whenText(pull.oldMs)}`, disabled: true, muted: true }] : [];
    if (kindOf(pull) !== 'failed') return old;
    const entry = openSessions.get(id);
    const why = entry ? window.PromptTyping.whyNot({ id, entry }, { onScreen: false }) : 'Open the session first.';
    return [
      ...old,
      { label: `Failed: ${namesOf(pull)}`, title: `Failed: ${namesOf(pull)}`, disabled: true, muted: true },
      { label: 'Ask the session to repair it', disabled: !!why, title: why || 'Puts a message at its prompt. You send it.', hint: !why ? '' : entry ? 'not at its prompt' : 'not open here', onClick: () => ask(entry, link) },
      { label: 'Show the log', title: 'What the failed steps printed. gh asks GitHub for it.', onClick: () => window.PullLog.open({ link, entry }) },
    ];
  }

  // --- The settings ---

  let line = null;

  function settingsLine(trouble = now.on ? now.trouble : null) {
    if (line?.isConnected) line.textContent = TROUBLE[trouble] || '';
  }

  /** The settings are open: whether gh is there, below what the switch says. */
  function inSettings(description) {
    if (!description) return;
    line = document.createElement('div');
    line.id = 'sv-pullChecks-trouble';
    line.setAttribute('role', 'status');
    description.append(line);
    window.api.pullChecksGh().then(settingsLine, () => {});
  }

  window.PullChecks = {
    of, wordsOf, shown, buildMark, menuItems, inSettings,
    /** Whether the menu has more under it than the way to the browser. */
    hasMore: (pull) => kindOf(pull) === 'failed',
    iconOf: (pull) => ICONS_OF[kindOf(pull)], kindOf,
    opened: (url) => { if (now.on) window.api.pullChecksOpened(url); },
  };
})();
