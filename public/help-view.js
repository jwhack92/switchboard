// Help: what is new (help-news.js), where the things of an older version are now
// (moved-things.js), what else there is (help-more.js), all keys (keyboard-keys.js), and
// one search over all four.
//
// Opened with the Help button in the status bar, from the quick switcher and with F1.
// In a terminal F1 goes to the program: mc, htop, vim and others have their help on it.
// Ctrl+Shift+H (Cmd on a Mac) opens it at the keys, from a terminal too: xterm.js sends
// nothing for Ctrl+Shift and a letter, so no program can want it. So do Global settings,
// the quick switcher and the page before the first session.
// It is one more view of the panel that lies over the window (git-graph-panel.js),
// which brings Close, Escape, Alt+Left and the way back of the keyboard.
//
// The button has a dot while there is an entry that no window has shown yet. The
// ids of those that were are in localStorage, which all windows share.
//
// The first functions are pure. The rest reads these when it is called:
//   git-graph-panel.js: openPanelOver, historyPanel
//   quick-switcher.js: closeCoveringViews, ignoreHeldKey, openQuickSwitcher, sessionOnScreen, showQuickSwitchNote
//   switcher-actions.js: switcherActions; view-history.js: viewHistory, clickTab
//   view-history.js: showStats; settings-panel.js: openSettingsViewer
//   projects-view.js: selectProject, projectsUi; project-git-view.js: setProjectGitView
//   settings-find.js: SettingsFind
//   app.js: cachedProjectTree, isMac, sessionMap; file-panel.js: openFileBrowser; dialogs.js: isDialogOpen; open-menus.js: closeOpenMenus

const HELP_SEEN_KEY = 'helpSeen';

const helpNewsIds = (news) => news.flatMap((batch) => batch.entries.map((entry) => entry.id));

/** Is there an entry nobody has seen? stored: what was kept, or null. */
function helpHasNews(news, stored) {
  let seen = [];
  try { seen = JSON.parse(stored) || []; } catch { /* as if nothing had been seen */ }
  return !Array.isArray(seen) || helpNewsIds(news).some((id) => !seen.includes(id));
}

/** Every typed word has to begin a word of the text: "log" is not in "dialog". A sign, such as @, may stand anywhere. */
function helpMatches(text, query) {
  const lower = text.toLowerCase();
  const isLetter = (char) => /[\p{L}\p{N}]/u.test(char);
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((word) => {
    for (let at = lower.indexOf(word); at >= 0; at = lower.indexOf(word, at + 1)) {
      if (!at || !isLetter(word[0]) || !isLetter(lower[at - 1])) return true;
    }
    return false;
  });
}

const HELP_SMALL_WORDS = new Set(("a an the and or of to in on at by for from with as is are am be do does did can could should would will how what where when why which who "
  + "i me my we you your it its this that these those there have has get want need please").split(' '));

/**
 * A question without its small words, for a search that found nothing: "How do I see what
 * a session changed?" → "see session changed". '' when that is the same, or nothing is left.
 */
function helpQuestion(query) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const left = words.map((word) => word.replace(/[?!.,;:]+$/, '')).filter((word) => word && !HELP_SMALL_WORDS.has(word));
  const plain = left.join(' ');
  return plain === words.join(' ') ? '' : plain;
}

/** What the search reads of an entry of help-news.js or help-more.js. */
const helpEntryText = ({ text, where, also }, title) => [title, text, where, also].join('\n');

/** 'news' for the key of Help (F1 in a terminal is the program's), 'keys' for the one at the keys, else null: where Help opens. */
const helpKey = (e) => ({ help: 'news', 'help-keys': 'keys' }[AppKeys.actionOf(e)] || null);

(function () {
  if (typeof document === 'undefined') return;

  const button = document.getElementById('help-btn');
  let keyGroups = []; // with the keys as they are set when Help opens
  let panel = null; // the one of git-graph-panel.js while Help is in it
  let view = null;  // what is in it
  const isOpen = () => !!panel && historyPanel === panel;

  const el = makeEl; // utils.js

  // --- The dot ---

  function showDot() {
    let news = false; // without a storage it would never go
    try { news = helpHasNews(HELP_NEWS, localStorage.getItem(HELP_SEEN_KEY)); } catch {}
    button.classList.toggle('has-news', news);
    button.setAttribute('aria-label', news ? 'Help, there is something new' : 'Help');
  }

  function noteSeen() {
    if (!button.classList.contains('has-news')) return; // each write wakes the other windows
    try { localStorage.setItem(HELP_SEEN_KEY, JSON.stringify(helpNewsIds(HELP_NEWS))); } catch {}
    showDot();
  }

  // --- Show me ---

  function gitProject() {
    const projects = (cachedProjectTree?.projects || []).filter((project) => project.folders?.length);
    return projects.find((project) => project.id === projectsUi.selectedProjectId) || projects[0];
  }

  /** needs: what has to be there first, or ''. run: opens the place, once Help is closed. inside: it is in Help. */
  function showGitView(view) {
    const project = gitProject();
    clickTab('projects');
    setProjectGitView(project, view);
    selectProject(project.id, { tab: 'git' });
  }

  const SHOW = {
    settings: { needs: () => '', run: () => openSettingsViewer('global') },
    stats: { needs: () => '', run: showStats },
    notes: { needs: () => '', run: () => clickTab('memory') },
    switcher: { needs: () => '', run: openQuickSwitcher },
    search: {
      needs: () => '',
      run() {
        clickTab('sessions');
        document.getElementById('sidebar').classList.remove('collapsed');
        document.getElementById('search-input').focus();
      },
    },
    keys: { needs: () => '', inside: true, run: () => view.goTo('keys', { focus: true }) },
    moved: { needs: () => '', inside: true, run: () => view.goTo('moved', { focus: true }) },
    folder: {
      needs: (sessionId) => (sessionMap.get(sessionId)?.projectPath ? '' : 'Open a session first'),
      run: () => openFileBrowser(sessionOnScreen(), '', { focus: true }),
    },
    'git-changes': {
      needs: () => (gitProject() ? '' : 'Needs a project with a folder'),
      run: () => showGitView('changes'),
    },
    'git-worktrees': {
      needs: () => (gitProject() ? '' : 'Needs a project with a folder'),
      run: () => showGitView('worktrees'),
    },
  };

  const findAction = (id, sessionId) => switcherActions(sessionId).find((action) => action.key === 'action:' + id);

  /** What a "Show me" does: { needs, run }. sessionId: the session behind Help, or null. */
  function placeOf(show, sessionId) {
    const [kind, id] = show.split(':');
    if (kind === 'setting') return { needs: '', run: () => window.SettingsFind.show(id) };
    if (kind !== 'action') return { ...SHOW[show], needs: SHOW[show].needs(sessionId) };
    return {
      needs: findAction(id, sessionId) ? '' : 'Open a session first',
      run() {
        // Asked for again: the session can have ended, or have another id now.
        const action = findAction(id, sessionOnScreen());
        if (!action) { showQuickSwitchNote('Not possible now: the session has ended or is not on screen'); return undefined; }
        return action.run();
      },
    };
  }

  function goToPlace(place) {
    if (place.inside) { place.run(); return; }
    ignoreHeldKey(); // the Enter that pressed the button must not go on into a session
    closeCoveringViews({ focus: false });
    viewHistory.during(async () => place.run()).catch((err) => console.error('[help] it could not be shown', err));
  }

  // --- The page ---

  /** Text of keyboard-keys.js: what stands in `backticks` is a key, and the ** are the README's. */
  function rich(parent, text) {
    for (const [i, piece] of text.split('`').entries()) {
      if (i % 2) parent.append(el('kbd', '', piece));
      else if (piece) parent.append(piece.replace(/\*\*/g, ''));
    }
    return parent;
  }

  /** The commas between keys go: each has a frame of its own. */
  const keyChips = (key) => rich(el('span', 'help-keys'), key.replace(/`, (?=`)/g, '` ').replace(/`, /g, '` '));

  function newsRow(entry, sessionId) {
    const row = el('li', 'help-row');
    const text = el('div', 'help-text');
    text.append(el('div', 'help-what', entry.text), el('div', 'help-where', entry.where));
    const side = el('div', 'help-side');
    const key = entry.key && keyGroups.flatMap((group) => group.keys).find((one) => one.id === entry.key);
    if (key) side.append(keyChips(key.key));
    if (entry.show) {
      const place = placeOf(entry.show, sessionId);
      if (place.needs) side.append(el('span', 'help-needs', place.needs));
      else {
        const go = el('button', 'help-show', 'Show me');
        go.setAttribute('aria-label', `Show me: ${entry.text}`);
        go.addEventListener('click', () => goToPlace(place));
        side.append(go);
      }
    }
    row.append(text, side);
    return row;
  }

  function keyRow({ key, what, where }) {
    const row = el('li', 'help-row help-key-row');
    const text = el('div', 'help-text');
    text.append(rich(el('div', 'help-what'), what));
    if (where !== window.KeyboardKeys.NOT_OVER_A_DIALOG) text.append(el('div', 'help-where', where)); // said once, over the first of them
    row.append(keyChips(key), text);
    return row;
  }

  function createHelpView(sessionId) {
    keyGroups = window.KeyboardKeys.keysFor(window.api.platform, AppKeys);
    const root = el('div', 'help');
    const bar = el('div', 'help-bar');
    const input = el('input', 'help-search');
    input.type = 'text';
    input.spellcheck = false;
    input.placeholder = 'Search features and keys';
    input.setAttribute('aria-label', input.placeholder);
    const found = el('span', 'help-found');
    found.setAttribute('role', 'status');
    const page = el('div', 'help-page');
    page.tabIndex = 0; // the arrows and Page Down scroll it
    page.setAttribute('role', 'region');
    page.setAttribute('aria-label', 'Help');
    const nothing = el('p', 'help-nothing', 'Nothing matches.');
    nothing.hidden = true;

    // Each heading with what is under it: what the search leaves nothing of is hidden with it.
    const rows = [];     // { el, text }
    const movedRows = new Map(); // id of moved-things.js -> its row
    const sections = []; // from the inside to the outside

    /** What a row shows, a line for each part: a key and the word beside it are not one word. */
    const rowText = (title, row) => [title, ...[...row.querySelectorAll('.help-what, .help-where, .help-keys')].map((one) => one.textContent)].join('\n');

    function addGroup(parent, level, title, items, makeRow, textOf = () => '') {
      const box = el('section', 'help-group');
      const list = el('ul', 'help-list');
      for (const item of items) {
        const row = makeRow(item);
        rows.push({ el: row, text: `${textOf(item, title)}\n${rowText(title, row)}` });
        list.append(row);
      }
      box.append(el(level, 'help-group-title', title), list);
      parent.append(box);
      sections.push(box);
    }
    const parts = {};
    const jumps = {}; // to each part
    let at = 'news'; // the part gone to last: a search shows what it found there first
    /** focus: the heading gets the keyboard, not the search box. */
    function goTo(id, { focus = false, entry = null } = {}) {
      at = id;
      if (id === 'news') noteSeen();
      page.scrollTop = parts[id].hidden || id === 'news' ? 0
        : page.scrollTop + parts[id].getBoundingClientRect().top - page.getBoundingClientRect().top;
      if (focus && !parts[id].hidden) parts[id].querySelector('.help-title').focus({ preventScroll: true });
      if (entry) showRow(movedRows.get(entry));
    }
    /** Marked for a moment, and with the keyboard: a screen reader says what stands there. */
    function showRow(row) {
      if (!row) return;
      row.tabIndex = -1;
      row.scrollIntoView({ block: 'center' });
      row.focus({ preventScroll: true });
      row.classList.add('help-shown');
      row.addEventListener('animationend', () => row.classList.remove('help-shown'), { once: true });
    }
    function part(id, title) {
      const box = parts[id] = el('section', 'help-part');
      const heading = el('h2', 'help-title', title);
      heading.tabIndex = -1;
      box.append(heading);
      page.append(box);
      const jump = jumps[id] = el('button', 'help-jump', title);
      jump.addEventListener('click', () => goTo(id, { focus: true }));
      bar.append(jump);
      return box;
    }

    bar.append(input);
    const news = part('news', 'What is new');
    for (const batch of HELP_NEWS) {
      const box = el('section', 'help-batch');
      box.append(el('h3', 'help-date', batch.title));
      for (const { id, title } of HELP_NEWS_GROUPS) {
        const entries = batch.entries.filter((entry) => entry.group === id);
        if (entries.length) addGroup(box, 'h4', title, entries, (entry) => newsRow(entry, sessionId), helpEntryText);
      }
      news.append(box);
      sections.push(box);
    }
    const moved = part('moved', 'Where is it now?');
    const { MOVED_THINGS, textOf } = window.MovedThings;
    addGroup(moved, 'h3', 'What was elsewhere, or had another name, in the version of 22 December 2026', MOVED_THINGS, (one) => {
      const row = newsRow({ text: textOf(one), where: one.now, show: one.show }, sessionId);
      movedRows.set(one.id, row);
      return row;
    }, (one, title) => helpEntryText({ text: textOf(one), where: one.now, also: one.also }, title));
    const more = part('more', 'What else there is');
    for (const { id, title } of HELP_NEWS_GROUPS) {
      const entries = HELP_MORE.filter((entry) => entry.group === id);
      if (entries.length) addGroup(more, 'h3', title, entries, (entry) => newsRow(entry, sessionId), helpEntryText);
    }
    const keys = part('keys', 'All keys');
    keys.append(el('div', 'help-where', 'A key without a place works everywhere, but not over a dialog.'));
    const firstKey = rows.length;
    for (const group of keyGroups) addGroup(keys, 'h3', group.place, group.keys, keyRow);
    /** The user has changed a key, here or in another window. The rows are the same ones. */
    function drawKeys() {
      keyGroups = window.KeyboardKeys.keysFor(window.api.platform, AppKeys);
      keyGroups.flatMap(({ place, keys: items }) => items.map((item) => ({ place, item }))).forEach(({ place, item }, i) => {
        const row = rows[firstKey + i];
        const drawn = keyRow(item);
        drawn.hidden = row.el.hidden;
        row.el.replaceWith(drawn);
        Object.assign(row, { el: drawn, text: rowText(place, drawn) });
      });
    }
    sections.push(news, moved, more, keys);
    page.append(nothing);
    bar.append(found);
    root.append(bar, page);

    function search() {
      const query = input.value.trim();
      const find = (words) => {
        for (const row of rows) row.el.hidden = !helpMatches(row.text, words);
        return rows.filter((row) => !row.el.hidden).length;
      };
      let count = find(query);
      const question = count ? '' : helpQuestion(query);
      if (question) count = find(question);
      for (const box of sections) box.hidden = !box.querySelector('.help-row:not([hidden])');
      for (const id of Object.keys(jumps)) jumps[id].hidden = parts[id].hidden; // it would lead nowhere
      nothing.hidden = count > 0;
      found.textContent = query ? `${count} found` : '';
      goTo(at);
    }
    input.addEventListener('input', search);
    // The first Escape clears the search, the next one closes Help.
    root.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !input.value) return;
      e.preventDefault();
      e.stopPropagation();
      input.value = '';
      search();
      input.focus();
    });

    return {
      mount: (body) => body.append(root),
      focus: () => { if (!root.contains(document.activeElement)) input.focus(); },
      destroy() {},
      goTo, drawKeys,
      at: () => at,
    };
  }

  /** at: the part it opens at, 'news', 'moved', 'more' or 'keys'. entry: the id of one of moved-things.js, to go to its row. */
  function open(at = 'news', { entry = null } = {}) {
    if (isOpen()) { view.goTo(at, { entry }); return; }
    closeOpenMenus();
    closeCoveringViews({ focus: false });
    const sessionId = sessionOnScreen(); // before Help covers it
    openPanelOver({ sessionId: null, title: 'Help', view: () => (view = createHelpView(sessionId)) });
    panel = historyPanel;
    view.goTo(at, { entry });
  }

  button.addEventListener('click', () => open());
  AppKeys.onChange(() => { if (isOpen()) view.drawKeys(); });
  // Capturing: the panels and the quick switcher keep the keys pressed in them to
  // themselves, and a terminal would send them on.
  window.addEventListener('keydown', (e) => {
    const at = helpKey(e);
    if (!at) return;
    e.preventDefault();
    e.stopPropagation();
    // dialog[open]: the question before a quit.
    if (e.repeat || isDialogOpen() || document.querySelector('dialog[open]')) return;
    // F1 closes it wherever it is, Ctrl+Shift+H when it is at the keys.
    if (isOpen() && (at === 'news' || view.at() === 'keys')) { panel.close(); return; }
    if (quickSwitcher) quickSwitcher.close();
    window.RecentFiles?.close();
    open(at);
  }, true);
  // Another window has shown it.
  window.addEventListener('storage', (event) => { if (event.key === HELP_SEEN_KEY) showDot(); });
  showDot();

  window.Help = { open, isOpen };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = { helpHasNews, helpMatches, helpQuestion, helpEntryText, helpKey, helpNewsIds };
