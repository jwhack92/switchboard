// Help: what is new (help-news.js), all keys (help-keys.js), and one search over both.
//
// Opened with the Help button in the status bar, from the quick switcher and with F1.
// In a terminal F1 goes to the program: mc, htop, vim and others have their help on it.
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
//   projects-view.js: selectProject, projectsUi; project-git-view.js: setProjectGitView
//   settings-panel.js: returnToSettings, openSettingsViewer
//   app.js: cachedProjectTree, isMac; dialogs.js: isDialogOpen; open-menus.js: closeOpenMenus

const HELP_SEEN_KEY = 'helpSeen';

const helpNewsIds = (news) => news.flatMap((batch) => batch.entries.map((entry) => entry.id));

/** Is there an entry nobody has seen? stored: what was kept, or null. */
function helpHasNews(news, stored) {
  let seen = [];
  try { seen = JSON.parse(stored) || []; } catch { /* as if nothing had been seen */ }
  return !Array.isArray(seen) || helpNewsIds(news).some((id) => !seen.includes(id));
}

/** Every typed word has to be somewhere in the text. */
function helpMatches(text, query) {
  const lower = text.toLowerCase();
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((word) => lower.includes(word));
}

/** F1 alone, and not in a terminal. */
function isHelpKey(e) {
  return e.key === 'F1' && !e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey
    && !e.target?.classList?.contains('xterm-helper-textarea');
}

(function () {
  if (typeof document === 'undefined') return;

  const button = document.getElementById('help-btn');
  let panel = null; // the one of git-graph-panel.js while Help is in it
  const isOpen = () => !!panel && historyPanel === panel;

  const el = (tag, className, text = '') => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  };

  // --- The dot ---

  function showDot() {
    let news = false; // without a storage it would never go
    try { news = helpHasNews(HELP_NEWS, localStorage.getItem(HELP_SEEN_KEY)); } catch {}
    button.classList.toggle('has-news', news);
    button.setAttribute('aria-label', news ? 'Help, there is something new' : 'Help');
  }

  function noteSeen() {
    try { localStorage.setItem(HELP_SEEN_KEY, JSON.stringify(helpNewsIds(HELP_NEWS))); } catch {}
    showDot();
  }

  // --- Show me ---

  function gitProject() {
    const projects = (cachedProjectTree?.projects || []).filter((project) => project.folders?.length);
    return projects.find((project) => project.id === projectsUi.selectedProjectId) || projects[0];
  }

  /** needs: what has to be there first, or ''. run: opens the place, once Help is closed. */
  const SHOW = {
    switcher: { needs: () => '', run: openQuickSwitcher },
    search: {
      needs: () => '',
      run() {
        clickTab('sessions');
        document.getElementById('sidebar').classList.remove('collapsed');
        document.getElementById('search-input').focus();
      },
    },
    memory: { needs: () => '', run: () => clickTab('memory') },
    'git-changes': {
      needs: () => (gitProject() ? '' : 'Needs a project with a folder'),
      run() {
        const project = gitProject();
        clickTab('projects');
        setProjectGitView(project, 'changes');
        selectProject(project.id, { tab: 'git' });
      },
    },
  };

  async function showSetting(id) {
    // What was typed into the form and not saved stays.
    if (!returnToSettings('global')) await openSettingsViewer('global');
    const field = document.getElementById(id);
    if (!field) return;
    const row = field.closest('.settings-field');
    row.scrollIntoView({ block: 'center' });
    row.classList.add('help-shown');
    row.addEventListener('animationend', () => row.classList.remove('help-shown'), { once: true });
    field.focus({ preventScroll: true });
  }

  const findAction = (id, sessionId) => switcherActions(sessionId).find((action) => action.key === 'action:' + id);

  /** What a "Show me" does: { needs, run }. sessionId: the session behind Help, or null. */
  function placeOf(show, sessionId) {
    const [kind, id] = show.split(':');
    if (kind === 'setting') return { needs: '', run: () => showSetting(id) };
    if (kind !== 'action') return { needs: SHOW[show].needs(), run: SHOW[show].run };
    return {
      needs: findAction(id, sessionId) ? '' : 'Open a session first',
      run() {
        // Asked for again: the session can have ended, or have another id now.
        const action = findAction(id, sessionOnScreen());
        if (!action) { showQuickSwitchNote('That is not possible right now'); return undefined; }
        return action.run();
      },
    };
  }

  function goTo(place) {
    ignoreHeldKey(); // the Enter that pressed the button must not go on into a session
    closeCoveringViews({ focus: false });
    viewHistory.during(async () => place.run()).catch((err) => console.error('[help] it could not be shown', err));
  }

  // --- The page ---

  /** `**bold**` and `` `key` `` of the texts that the README shares. */
  function rich(parent, text) {
    for (const [i, piece] of text.split(/\*\*|`/).entries()) if (piece) parent.append(i % 2 ? el('strong', '', piece) : piece);
    return parent;
  }

  function keyChips(entry) {
    const box = el('span', 'help-keys');
    for (const key of entry ? helpKeysOn(entry, isMac) : []) box.append(el('kbd', '', key));
    return box;
  }

  function newsRow(entry, sessionId) {
    const row = el('li', 'help-row');
    const text = el('div', 'help-text');
    text.append(el('div', 'help-what', entry.text), el('div', 'help-where', entry.where));
    const side = el('div', 'help-side');
    if (entry.key) side.append(keyChips(HELP_KEYS.find((one) => one.id === entry.key)));
    if (entry.show) {
      const place = placeOf(entry.show, sessionId);
      if (place.needs) side.append(el('span', 'help-needs', place.needs));
      else {
        const go = el('button', 'help-show', 'Show me');
        go.type = 'button';
        go.setAttribute('aria-label', `Show me: ${entry.text}`);
        go.addEventListener('click', () => goTo(place));
        side.append(go);
      }
    }
    row.append(text, side);
    return row;
  }

  function keyRow(entry) {
    const row = el('li', 'help-row help-key-row');
    const text = el('div', 'help-text');
    text.append(rich(el('div', 'help-what'), entry.what), el('div', 'help-where', entry.where));
    const keys = keyChips(entry);
    if (entry.also) keys.append(el('span', 'help-also', entry.also));
    row.append(keys, text);
    return row;
  }

  function createHelpView(sessionId) {
    const root = el('div', 'help');
    const bar = el('div', 'help-bar');
    const input = el('input', 'help-search');
    input.type = 'text';
    input.spellcheck = false;
    input.placeholder = 'Search what is new and all keys';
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
    const sections = []; // from the inside to the outside

    function group(parent, level, title, items, makeRow, textOf) {
      const box = el('section', 'help-group');
      const list = el('ul', 'help-list');
      for (const item of items) {
        const row = makeRow(item);
        rows.push({ el: row, text: `${title} ${textOf(item)} ${row.textContent}` });
        list.append(row);
      }
      box.append(el(level, 'help-group-title', title), list);
      parent.append(box);
      sections.push(box);
    }
    function part(title) {
      const box = el('section', 'help-part');
      const heading = el('h2', 'help-title', title);
      heading.tabIndex = -1;
      box.append(heading);
      page.append(box);
      const jump = el('button', 'help-jump', title);
      jump.type = 'button';
      jump.addEventListener('click', () => { heading.focus({ preventScroll: true }); page.scrollTop += box.getBoundingClientRect().top - page.getBoundingClientRect().top; });
      bar.append(jump);
      return box;
    }

    bar.append(input);
    const news = part('What is new');
    for (const batch of HELP_NEWS) {
      const box = el('section', 'help-batch');
      box.append(el('h3', 'help-date', batch.title));
      for (const { id, title } of HELP_NEWS_GROUPS) {
        const entries = batch.entries.filter((entry) => entry.group === id);
        if (entries.length) group(box, 'h4', title, entries, (entry) => newsRow(entry, sessionId), () => '');
      }
      news.append(box);
      sections.push(box);
    }
    const keys = part('All keys');
    for (const { id, title } of HELP_KEY_GROUPS) {
      const entries = HELP_KEYS.filter((entry) => entry.group === id && (helpKeysOn(entry, isMac).length || entry.also));
      if (entries.length) group(keys, 'h3', title, entries, keyRow, (entry) => entry.keys.join(' '));
    }
    sections.push(news, keys);
    page.append(nothing);
    bar.append(found);
    root.append(bar, page);

    function search() {
      const query = input.value.trim();
      let count = 0;
      for (const row of rows) {
        row.el.hidden = !helpMatches(row.text, query);
        if (!row.el.hidden) count++;
      }
      for (const box of sections) box.hidden = !box.querySelector('.help-row:not([hidden])');
      nothing.hidden = count > 0;
      found.textContent = query ? `${count} found` : '';
      page.scrollTop = 0;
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
    };
  }

  function open() {
    if (isOpen()) return;
    closeOpenMenus();
    closeCoveringViews({ focus: false });
    const sessionId = sessionOnScreen(); // before Help covers it
    openPanelOver({ sessionId: null, title: 'Help', view: () => createHelpView(sessionId) });
    panel = historyPanel;
    noteSeen();
  }

  button.addEventListener('click', open);
  // Capturing: the panels and the quick switcher keep the keys pressed in them to themselves.
  window.addEventListener('keydown', (e) => {
    if (!isHelpKey(e)) return;
    e.preventDefault();
    if (e.repeat || isDialogOpen()) return;
    if (isOpen()) { panel.close(); return; }
    if (quickSwitcher) quickSwitcher.close();
    open();
  }, true);
  // Another window has shown it.
  window.addEventListener('storage', (event) => { if (event.key === HELP_SEEN_KEY) showDot(); });
  showDot();

  window.Help = { open, isOpen };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = { helpHasNews, helpMatches, isHelpKey, helpNewsIds };
