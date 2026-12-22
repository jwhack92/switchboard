// attempts.js: one task that several sessions try, as this window knows it: main's
// list (../session-attempts.js), which session belongs to which attempt, the group
// they stand in in the Sessions list, and "Keep this one".
//
// attempts-start.js is the dialog that begins one, attempts-compare.js the page that
// compares them. A session belongs to an attempt by its folder, so a /clear or a
// new start changes nothing.
//
// The group stands at the top of the list, however that is grouped: the task waits
// for the user to choose.
//
// Names, paths and branches are only ever set as text.
//
// The functions down to nowText are pure. The rest looks up when it is called:
// cachedAllProjects, activePtyIds, sessionMap, projectsLoadedOnce, refreshSidebar,
// stopSessionPlain, pollActiveSessions (app.js), buildSessionItem, isSessionRunning (sidebar.js),
// buildRollup (sidebar-layout.js), stateForId, stateForSession (signals-client.js),
// SessionState, SidebarMotion, PICONS, showContextMenu (projects-view.js),
// confirmDialog, alertDialog (dialogs.js), showStatusNote, clearStatusNote (status-note.js),
// handoffNameStore (ctx-handoff.js), WorktreeDialogs (git-worktrees-dialogs.js), GitWorktrees (git-worktrees-view.js),
// AttemptsCompare (attempts-compare.js), makeEl (utils.js).
const Attempts = (() => {
  const inPage = typeof window !== 'undefined';
  const { samePathKey: keyOfPath } = inPage ? { samePathKey } : require('./worktree-groups');

  let tasks = [];
  let byFolder = new Map(); // folder -> { task, attempt }

  const folderKey = (folder) => keyOfPath(String(folder || '')).replace(/[\\/]+$/, '');

  /** Answers whether anything changed. */
  function take(next) {
    if (!Array.isArray(next) || JSON.stringify(next) === JSON.stringify(tasks)) return false;
    tasks = next;
    byFolder = new Map(tasks.flatMap((task) => task.attempts.map((attempt) => [folderKey(attempt.folder), { task, attempt }])));
    return true;
  }

  const byId = (id) => tasks.find((task) => task.id === id) || null;
  /** { task, attempt } of a folder, or null. */
  const ofFolder = (folder) => (byFolder.size && byFolder.get(folderKey(folder))) || null;

  /** What a session is called at its start: apart from the others also where they do not stand together. */
  const sessionName = (taskName, n) => `${taskName} (attempt ${n})`;

  /** Whether a session is called what the app called it: at its start, or after a /clear or a handoff, with a number and cut short (continue-name.js). */
  function hasOwnName(name, taskName, n, isOurs = () => false) {
    const given = sessionName(taskName, n);
    if (name === given) return true;
    const stem = /^(.*\S) [1-9]\d*$/.exec(name || '')?.[1];
    return !!stem && given.startsWith(stem) && isOurs(name);
  }

  /** "opus, high effort", or '' when it was started as the settings say. */
  const howText = ({ model, effort }) => [model, effort && `${effort === 'xhigh' ? 'extra high' : effort} effort`].filter(Boolean).join(', ');
  const labelOf = (attempt) => [`Attempt ${attempt.n}`, howText(attempt)].filter(Boolean).join(' · ');

  /** The one of its sessions that stands for an attempt: one that runs, else the one used last. */
  function newestOf(sessions, isRunning) {
    const rank = (session) => (isRunning(session.sessionId) ? 1 : 0);
    const used = (session) => Date.parse(session.modified) || 0;
    return sessions.filter((session) => session.type !== 'terminal' && !session.archived)
      .sort((a, b) => rank(b) - rank(a) || used(b) - used(a))[0] || null;
  }

  const api = { take, all: () => tasks, byId, ofFolder, sessionName, hasOwnName, howText, labelOf, newestOf };
  if (!inPage) return api;

  // --- Its sessions ---

  const ask = async (action, ...args) => {
    try { return await window.api.sessionAttempts(action, ...args); } catch (err) { return { ok: false, error: err.message }; }
  };

  function sessionsOf(attempt) {
    const key = folderKey(attempt.folder);
    return cachedAllProjects.filter((project) => folderKey(project.projectPath) === key).flatMap((project) => project.sessions);
  }
  const sessionOf = (attempt) => newestOf(sessionsOf(attempt), isSessionRunning);

  /** What it does now, in words. */
  const nowText = (session) => (session ? SessionState.stateText(stateForSession(session)) : 'No session');

  // --- The group in the Sessions list ---

  function rowFor(session, { task, attempt }) {
    const item = buildSessionItem(session);
    const summary = item.querySelector('.session-summary');
    if (hasOwnName(session.name, task.name, attempt.n, (name) => !!handoffNameStore()?.isOurs(session.sessionId, name))) {
      summary.textContent = labelOf(attempt);
      summary.title = session.name;
    }
    const now = makeEl('span', 'session-folder attempt-now', nowText(session));
    item.classList.add('names-folder');
    summary.after(now);
    return item;
  }

  function buildGroup(task, found) {
    const group = makeEl('div', 'project-group attempts-group');
    group.id = `attempts-${task.id}`;
    const head = makeEl('div', 'project-header attempts-header');
    head.id = `ph-attempts-${task.id}`;
    head.title = `${task.name}: ${task.attempts.length} attempts at one task`;
    const compare = makeEl('button', 'attempts-compare-btn', 'Compare');
    compare.type = 'button';
    compare.title = `Compare the attempts at ${task.name}`;
    const more = makeEl('button', 'project-more-btn');
    more.type = 'button';
    more.title = 'More actions';
    more.setAttribute('aria-label', more.title);
    stampHtml(more, PICONS.dots(14));
    head.append(makeEl('span', 'arrow', '▼'), makeEl('span', 'project-name', task.name), buildRollup(found.map(({ session }) => stateForSession(session).state)), compare, more);
    // Kept by the head on the page over every render, so they need nothing of this one.
    const { id } = task;
    head.onclick = (e) => {
      if (e.target.closest('.attempts-compare-btn')) window.AttemptsCompare.open(id);
      else if (e.target.closest('.project-more-btn')) openMenu(id, { anchor: e.target.closest('button') });
      else head.classList.toggle('collapsed');
    };
    head.oncontextmenu = (e) => { e.preventDefault(); openMenu(id, { x: e.clientX, y: e.clientY }); };
    const list = makeEl('div', 'project-sessions');
    list.id = `sessions-attempts-${task.id}`;
    list.append(...found.map(({ session, at }) => rowFor(session, at)));
    group.append(head, list);
    return group;
  }

  /**
   * Takes the folders of the attempts out of what the list is about to draw, and answers
   * the groups for them. drawn: Map of project -> { visible, hasTaskBadge, … } (sidebar.js).
   * filtered: only what was found is shown.
   */
  function takeOut(drawn, { filtered }) {
    if (!tasks.length) return [];
    const found = new Map(tasks.map((task) => [task, []]));
    for (const [project, group] of [...drawn]) {
      const at = ofFolder(project.projectPath);
      if (!at) continue;
      found.get(at.task).push(...group.visible.map((session) => ({ session, at })));
      // Its header is what shows a task that runs in the folder or failed.
      if (group.hasTaskBadge) drawn.set(project, { ...group, visible: [] });
      else drawn.delete(project);
    }
    return tasks.filter((task) => !filtered || found.get(task).length)
      .map((task) => buildGroup(task, found.get(task).sort((a, b) => a.at.attempt.n - b.at.attempt.n)));
  }

  /** A session stands in its group until one is kept, also when it is over. Asked for every session at each render. */
  const holds = (session) => byFolder.size > 0 && !session.archived && !!ofFolder(session.projectPath);

  function openMenu(id, position) {
    if (!byId(id)) return;
    showContextMenu([
      { label: 'Compare…', icon: PICONS.list(14), onClick: () => window.AttemptsCompare.open(id) },
      { sep: true },
      { label: 'Take the group apart', icon: SidebarMenu.DISMISS_ICON, hint: 'all sessions stay', onClick: () => dissolve(id) },
    ], position);
  }

  async function dissolve(id) {
    const task = byId(id);
    if (!task) return;
    const text = 'All of them stay as they are, each an ordinary session in its worktree. They cannot be compared here any more.';
    const title = `Take “${task.name}” apart?`;
    if (!await confirmDialog(text, { title, confirm: 'Take apart' })) return;
    SidebarMotion.letGo(); // asked for just now: it does not wait for the pointer to leave the list
    const done = await ask('forget', id);
    if (!done.ok) await alertDialog(done.error, { title: 'The group is still together' });
  }

  // --- Keep one ---

  const decided = new Set(); // the tasks of which one was kept here
  /** False once one was kept, or the attempt is gone: then attempts-start.js starts no session for it any more. */
  const isWanted = (id, n) => !decided.has(id) && !!byId(id)?.attempts.some((attempt) => attempt.n === n);

  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

  /** The line after one was kept, when no worktree of the others can go. The reason first: a narrow window cuts the line. */
  function stayText(staying) {
    if (staying.length !== 1) return 'The other worktrees stay, for something in each would be lost. “Remove worktree…” in the menu of one says what.';
    return `${staying[0].stays.join(' ')} So the worktree “${staying[0].path.split(/[\\/]/).pop()}” stays.`;
  }

  /** The question, the stop of the others, and what becomes of their worktrees. Answers whether it was kept. */
  async function keep(id, n) {
    const task = byId(id);
    if (!task?.attempts.some((attempt) => attempt.n === n)) return false;
    let rest = task.attempts.filter((attempt) => attempt.n !== n);
    const running = () => rest.flatMap(sessionsOf).filter((session) => isSessionRunning(session.sessionId));
    const now = running();
    const busy = now.filter((session) => ['running', 'long'].includes(stateForSession(session).state)).length;
    const text = [
      now.length ? `${plural(now.length, 'session')} of the other attempts ${now.length === 1 ? 'is' : 'are'} stopped.${busy ? ` ${busy} of them ${busy === 1 ? 'is' : 'are'} working right now, and that ends unfinished.` : ''}` : '',
      `Attempt ${n} goes on as an ordinary session, on the branch “${task.attempts.find((attempt) => attempt.n === n).branch}”. Nothing is merged or pushed.`,
      rest.length ? 'Next you can choose which worktrees of the others are removed, where nothing would be lost.' : '',
    ].filter(Boolean).join('\n\n');
    const title = `Keep attempt ${n} of “${task.name}”?`;
    if (!await confirmDialog(text, { title, confirm: 'Keep this one', danger: now.length > 0 })) return false;
    // Another window can have decided meanwhile, and the one that was kept there must not be stopped.
    const still = byId(id);
    if (!still?.attempts.some((attempt) => attempt.n === n)) {
      await alertDialog('Another window has decided about these attempts meanwhile. Nothing was stopped here.', { title: 'Keep this one' });
      return false;
    }
    rest = still.attempts.filter((attempt) => attempt.n !== n);
    decided.add(id);

    // Asked again: one can have started, or have another id, while the question was open.
    const failed = [];
    await Promise.all(running().map(async (session) => {
      if (await stopSessionPlain(session.sessionId)) activePtyIds.delete(session.sessionId);
      else failed.push(session);
    }));
    pollActiveSessions();
    refreshSidebar();
    if (failed.length) await alertDialog(`${plural(failed.length, 'session')} did not stop. ${failed.length === 1 ? 'It stays' : 'They stay'} in the list, and so ${failed.length === 1 ? 'does its worktree' : 'do their worktrees'}.`, { title: 'Not stopped' });
    // Looked at first: a box in which nothing can be chosen would only be one to close.
    if (rest.length) showStatusNote({ key: 'attempts-kept', text: 'Looking whether anything would be lost with the worktrees of the others…' });
    const found = rest.length ? await ask('others', id, n) : null;
    if (found) clearStatusNote('attempts-kept');
    if (found?.ok && !found.safe.length) showStatusNote({ key: 'attempts-kept', text: stayText(found.staying), ms: 20000 });
    else if (found) {
      const gone = await WorktreeDialogs.cleanUp({
        title: task.name,
        ask: (action, ...args) => (action === 'merged' ? Promise.resolve(found) : action === 'stop' ? ask('stop') : ask('remove', id, n, ...args)),
        words: {
          title: 'The worktrees of the others',
          found: () => 'All files in these are committed. The folders of those you choose are deleted, the branches stay.',
          staying: 'These stay',
          cancel: 'Leave them',
        },
      });
      if (gone) GitWorktrees.changed();
    }
    SidebarMotion.letGo();
    const done = await ask('forget', id);
    if (!done.ok) await alertDialog(done.error, { title: 'The group is still in the list' });
    return true;
  }

  // --- The list from main ---

  const taken = (next) => {
    if (!take(next)) return;
    window.AttemptsCompare?.changed();
    if (typeof projectsLoadedOnce === 'undefined' || !projectsLoadedOnce) return;
    refreshSidebar({ reason: 'sessions' });
  };
  window.api.onSessionAttempts?.(taken);
  ask('list').then((answer) => { if (answer?.ok) taken(answer.tasks); });

  return Object.assign(api, { ask, taken, sessionOf, sessionsOf, nowText, takeOut, holds, keep, isWanted, dissolve });
})();

if (typeof window !== 'undefined') window.Attempts = Attempts;
if (typeof module !== 'undefined' && module.exports) module.exports = Attempts;
