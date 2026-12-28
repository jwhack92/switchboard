// What the app says where there is nothing to show yet: the page before a
// session is chosen (#placeholder), the Notes page, the
// grid without a session, and Stats without Claude.
//
// Each says in one or two short sentences what belongs there, with a button for
// the next step. firstStartWords decides and is pure; the rest draws it and
// presses the button.
//
// Depends on globals, read when it is called: cachedProjects, cachedAllProjects,
// cachedProjectTree, cachedPlans, cachedMemoryData, shownNotes, noteKindShown (plans-memory-view.js), activeTab, showAddProjectDialog,
// openFirstSession, resolveDefaultSessionOptions, launchNewSession, openQuickSwitcher, Help (help-view.js), placeholder (app.js,
// dialogs.js, quick-switcher.js), launchInView (switcher-actions.js),
// showNewProjectDialog (projects-view.js), shortProjectPath (utils.js),
// cachedMemoryData (plans-memory-view.js)

const INSTALL_CLAUDE_URL = 'https://code.claude.com/docs/en/setup';
const INSTALL_GIT_URL = 'https://git-scm.com/downloads';
const LOOK_MS = 400;

/**
 * place: 'sessions', 'projects', 'plans' (the Notes page with only these), 'memory' (Notes), 'grid'
 * now:   { folder      the name of the folder a first session would start in, or ''
 *          sessions, projects, plans, notes    whether there is one
 *          claude      false when a session would not find the program
 *          reading     the sessions of this computer are still being read
 *          canLookAgain  a program installed meanwhile can be found without a restart
 *          looking       claude is being looked for because the user asked
 *          stillMissing  it was, and it is not there }
 * → { title, text, actions: [[id, label], …], box }, the first action being the next step.
 * box: the field that starts a session stands under the text (start-box.js).
 */
function firstStartWords(place, now) {
  const start = now.folder ? ['start', `New session in ${now.folder}`] : ['folder', 'Add folder…'];
  const keys = ['keys', 'Keyboard shortcuts'];
  if (now.claude === false && !now.sessions && place !== 'projects') {
    return {
      title: 'Claude Code was not found',
      text: `${now.stillMissing ? 'It is still not there.' : 'Switchboard runs Claude Code, which has to be installed on this computer.'} ${now.canLookAgain ? 'Install it, then look again.' : 'Install it, then restart Switchboard.'}`,
      actions: [['install', 'How to install it'], ...(now.canLookAgain ? [['look', now.looking ? 'Looking…' : 'Look again']] : [])],
    };
  }
  if (place === 'projects') {
    return now.projects
      ? { title: '', text: 'Choose a project in the list to see its sessions, plan, files and Git.', actions: [['project', 'New project…']] }
      : { title: 'No projects yet', text: 'A project is a folder with a brief, a plan, and the sessions that work on it.', actions: [['project', 'New project…']] };
  }
  if (place === 'plans') {
    return now.plans ? { title: '', text: 'Choose a plan in the list to read or edit it.', actions: [] }
      : { title: 'No plans yet', text: 'Claude writes a plan here when a session works in plan mode.',
        actions: [now.folder ? ['plan', `New session in plan mode in ${now.folder}`] : start] };
  }
  if (place === 'memory') {
    return now.notes ? { title: '', text: 'Choose a note in the list to read it.', actions: [] }
      : { title: 'No notes yet', text: 'CLAUDE.md is one, and so are the other files Claude reads at the start of a session. Type /init in a session, and Claude writes one.', actions: [start] };
  }
  if (now.reading && !now.sessions) return { title: '', text: 'Reading the sessions on this computer…', actions: [] };
  if (place === 'grid') {
    return { title: 'No session is open in this window', text: 'The grid shows every open session side by side.',
      actions: [now.sessions ? ['find', 'Open a session…'] : start] };
  }
  if (now.sessions && now.folder) return { title: '', text: 'Choose a session in the list to open it, or start one here.', box: true, actions: [['find', 'Find a session…'], keys] };
  if (now.sessions) return { title: '', text: 'Choose a session in the list to open it.', actions: [['find', 'Find a session…'], keys] };
  if (now.folder) return { title: 'No sessions yet', text: 'A session is one conversation with Claude, in one folder.', actions: [start, ['folder', 'Add another folder…'], keys] };
  return { title: 'Welcome to Switchboard', text: 'Your Claude Code sessions appear on the left, by the folder they work in. Add a folder to start the first one. Claude asks you to sign in there, if you have not yet.', actions: [start, keys] };
}

(function () {
  if (typeof window === 'undefined') return;
  let claude = null;   // what main said last: true, false, or null for not known
  let asked = false;   // once for a window: it starts a shell
  let reading = false;
  let looking = false;
  let stillMissing = false;

  const hasSession = () => cachedAllProjects.some((folder) => folder.sessions.length > 0);
  const firstFolder = () => cachedProjects.find((folder) => folder.projectPath && !folder.missing);

  function now() {
    const folder = firstFolder();
    return {
      folder: folder ? shortProjectPath(folder.projectPath) : '',
      sessions: hasSession(),
      projects: !!cachedProjectTree?.projects?.length,
      plans: cachedPlans.length > 0,
      notes: cachedPlans.length > 0 || cachedMemoryData.global.files.length > 0 || cachedMemoryData.projects.some((p) => p.files.length > 0)
        || !!shownNotes?.handoffs?.files.length || !!shownNotes?.folders?.some((folder) => folder.files.length),
      claude,
      reading,
      looking,
      stillMissing,
      canLookAgain: window.api.platform !== 'win32', // there the app keeps the PATH it was started with
    };
  }

  async function askForClaude() {
    asked = true;
    try { claude = await window.api.findClaude(); } catch { claude = null; }
    show();
  }

  /** The answer can be there at once and be the same one: the button says for a moment that it looks. */
  async function lookAgain() {
    if (looking) return;
    looking = true;
    show();
    const seen = new Promise((resolve) => setTimeout(resolve, LOOK_MS));
    let found = null;
    try { found = await window.api.findClaude(); } catch { /* nobody could say */ }
    await seen;
    looking = false;
    if (found !== null) claude = found;
    stillMissing = claude === false;
    show();
  }

  const ACTIONS = {
    folder: () => showAddProjectDialog(),
    project: () => showNewProjectDialog(),
    start: () => launchInView(() => openFirstSession(firstFolder())),
    plan: () => launchInView(async () => {
      const { dangerouslySkipPermissions, ...options } = await resolveDefaultSessionOptions(firstFolder());
      await launchNewSession(firstFolder(), { ...options, permissionMode: 'plan' });
    }),
    find: () => openQuickSwitcher(),
    keys: () => window.Help.open('keys'),
    install: () => openWebPage(INSTALL_CLAUDE_URL),
    git: () => openWebPage(INSTALL_GIT_URL),
    look: () => lookAgain(),
  };

  function button([id, label], first) {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'first-start-btn' + (first ? ' first-start-btn--main' : '');
    el.textContent = label;
    el.dataset.action = id;
    el.addEventListener('click', () => ACTIONS[id]());
    return el;
  }

  /** Puts the words into an element, and leaves it alone when they are there: a button may have the keyboard. */
  function fill(el, words) {
    const sign = JSON.stringify(words);
    if (el.dataset.words === sign) return;
    el.dataset.words = sign;
    const box = document.createElement('div');
    box.className = 'first-start';
    if (words.title) {
      const title = document.createElement('h2');
      title.textContent = words.title;
      box.append(title);
    }
    const text = document.createElement('p');
    text.textContent = words.text;
    text.id = `${el.id}-text`;
    box.append(text);
    const typing = words.box && window.StartBox.inline().contains(document.activeElement) ? document.activeElement : null;
    if (words.box) box.append(window.StartBox.inline());
    if (words.actions.length) {
      const row = document.createElement('div');
      row.className = 'first-start-actions';
      row.append(...words.actions.map((action, i) => button(action, i === 0 && (words.title !== ''))));
      row.querySelector('[data-action="look"]')?.setAttribute('aria-describedby', text.id); // read with the button, which keeps the keyboard
      box.append(row);
    }
    const pressed = el.contains(document.activeElement) ? document.activeElement.dataset.action : null;
    el.replaceChildren(box);
    typing?.focus(); // moving the field took the keyboard from it
    if (pressed) (box.querySelector(`[data-action="${pressed}"]`) || box.querySelector('button'))?.focus();
  }

  /** The page behind everything, for the tab that is open. Called when a tab opens and when a list was read. */
  function show() {
    const place = activeTab === 'stats' || activeTab === 'changes' ? 'sessions' : activeTab === 'memory' && noteKindShown() === 'plan' ? 'plans' : activeTab;
    fill(placeholder, firstStartWords(place, now()));
    window.StartBox.refresh();
    const grid = document.getElementById('grid-empty');
    if (grid && !grid.hidden) fill(grid, firstStartWords('grid', now()));
    if (!asked && !hasSession()) askForClaude();
  }

  /** The grid has this many cards. */
  function gridCount(count) {
    const el = document.getElementById('grid-empty');
    if (!el) return;
    el.hidden = count > 0;
    if (!count) fill(el, firstStartWords('grid', now()));
  }

  window.api.onStatusUpdate((_text, type) => {
    if (reading === (type === 'active')) return;
    reading = type === 'active';
    show();
  });

  window.FirstStart = { show, gridCount, button, words: (place) => firstStartWords(place, now()) };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = { firstStartWords };
