// Git tab for a project. Repositories are the folders attached to the project;
// all commands run in main and the renderer only receives data. Read only, but
// for "Add to .gitignore" on an untracked file, "Stage" (git-stage.js), "Commit"
// (git-commit.js) and "Discard changes…" (git-discard.js).
// The tab has three views: Changes, here, History (git-graph-panel.js) and
// Worktrees (git-worktrees-view.js). The diffs of Changes are git-changes-view.js.

const projectGitTabState = new Map();

function gitTabState(projectId) {
  if (!projectGitTabState.has(projectId)) {
    projectGitTabState.set(projectId, {
      workspaceView: 'changes',
      repositories: null,
      selectedRepo: null,
      request: 0,
      error: '',
    });
  }
  return projectGitTabState.get(projectId);
}

// --- The views of the Git tab ---

const GIT_VIEWS = { changes: 'Changes', history: 'History', worktrees: 'Worktrees' };

function projectGitView(projectOrId) {
  const projectId = typeof projectOrId === 'string' ? projectOrId : projectOrId?.id;
  return projectId ? gitTabState(projectId).workspaceView : 'changes';
}

function setProjectGitView(projectOrId, view) {
  const projectId = typeof projectOrId === 'string' ? projectOrId : projectOrId?.id;
  if (!projectId || !Object.hasOwn(GIT_VIEWS, view)) return;
  gitTabState(projectId).workspaceView = view;
}

function gitWorkspaceNavHtml(view) {
  const button = (name, label) => `<button type="button" id="git-workspace-${name}-tab" class="git-workspace-nav-btn${view === name ? ' active' : ''}" data-git-view="${name}" role="tab" aria-selected="${view === name}" aria-controls="git-workspace-view">${label}</button>`;
  return `<div class="git-workspace-subnav"><div class="git-workspace-nav" role="tablist" aria-label="Git view">${Object.entries(GIT_VIEWS).map(([name, label]) => button(name, label)).join('')}</div><div class="git-repo-slot" id="git-repo-slot"></div></div>`;
}

/** Which of the folders is meant, beside the three views: it is the same one in each. Nothing for a single one. */
function showGitRepoPicker(paths, chosen, pick) {
  const slot = document.getElementById('git-repo-slot');
  if (!slot) return;
  const key = JSON.stringify([paths, chosen]);
  if (slot._pick) slot._pick = pick;
  if (slot._shown === key) return;
  Object.assign(slot, { _shown: key, _pick: pick });
  const back = rememberFocus(slot);
  slot.replaceChildren();
  if (paths.length > 1) {
    const picker = document.createElement('div');
    picker.className = 'git-repo-picker';
    picker.setAttribute('role', 'group');
    picker.setAttribute('aria-label', 'Repositories');
    for (const path of paths) {
      const option = document.createElement('button');
      option.type = 'button';
      option.className = 'git-repo-option' + (path === chosen ? ' active' : '');
      option.textContent = gitRepoName({ path });
      option.title = path;
      option.setAttribute('aria-pressed', String(path === chosen));
      option.onclick = () => slot._pick(path);
      picker.appendChild(option);
    }
    slot.appendChild(picker);
  }
  back();
}

function renderProjectGitWorkspace(project, body) {
  const view = projectGitView(project);
  const back = rememberFocus(body);
  body.className = 'ws-body git-workspace-body';
  body.innerHTML = `${gitWorkspaceNavHtml(view)}<div class="git-workspace-view" id="git-workspace-view" role="tabpanel" aria-labelledby="git-workspace-${view}-tab"></div>`;
  body.querySelectorAll('.git-workspace-nav-btn').forEach((button) => {
    button.onclick = () => {
      if (button.dataset.gitView === projectGitView(project)) return;
      setProjectGitView(project, button.dataset.gitView);
      renderProjectGitWorkspace(project, body);
    };
  });
  const viewBody = body.querySelector('#git-workspace-view');
  if (view === 'history') renderProjectHistoryTab(project, viewBody);
  else if (view === 'worktrees') renderGitFolderTab(project, viewBody, 'git-tab-body', GitWorktrees.render);
  else renderProjectGitTab(project, viewBody);
  back();
}

function renderProjectHistoryTab(project, body) {
  renderGitFolderTab(project, body, 'git-history-body', renderProjectGitHistory);
}

/** A view of one attached folder: render(project, body, path). Which folder is shared with Changes. */
function renderGitFolderTab(project, body, className, render) {
  const state = gitTabState(project.id);
  body.className = `git-workspace-view ${className}`;
  const folders = (project.folders || []).map(folder => folder.path);
  if (!folders.length) {
    paintNoGitFolder(project, body);
    return;
  }
  const isRepo = (path) => (state.repositories || []).some(repo => repo.path === path && repo.git);
  const chosen = folders.includes(state.selectedRepo) ? state.selectedRepo : folders.find(isRepo) || folders[0];
  state.selectedRepo = chosen;
  body.replaceChildren();
  showGitRepoPicker(folders, chosen, (path) => { state.selectedRepo = path; renderGitFolderTab(project, body, className, render); });
  render(project, body, chosen);
}

/** The project whose Git page is on screen: one made by hand, or the folder of the page Changes (changes-page.js). Or null. */
function gitPageProject() {
  if (globalThis.ChangesPage?.isOpen()) return ChangesPage.project();
  const project = selectedProject();
  return project && projectTab(project) === 'git' ? project : null;
}

/** The element its view is in. */
const gitPageView = () => (globalThis.ChangesPage?.isOpen() ? ChangesPage.view() : document.getElementById('git-workspace-view'));

/** Whether the Changes view of this project is what somebody looks at. */
const isGitChangesOf = (project) => gitPageProject()?.id === project.id && projectGitView(project) === 'changes';

/** Behind the "⋯" of the Changes view, also of one without changes. */
const gitPageItems = (project) => [
  window.GitPageMenu?.fetch(window.BranchBehind?.fetchState()),
  window.GitPageMenu?.refresh(() => readGitChangesAgain(project, rememberFocus(gitPageView()))),
].filter(Boolean);

/** The branch that is checked out, '' for a commit without one. */
const gitBranchOf = (repo) => (repo.detached ? '' : repo.branch || '');

/** The full path of a file of the repository, as the system writes it. */
function gitPathOf(repo, path) {
  const full = `${repo.root || repo.path}/${path}`;
  return window.api.platform === 'win32' ? full.replace(/\//g, '\\') : full;
}

function gitRepoName(repo) {
  return pathBasename(repo.path);
}

function gitRelativeTime(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : formatDate(date);
}

/** What this branch and its remote branch do not have of each other, or '' when that is nothing, or there is none. */
function gitSyncText(repo) {
  const commits = (count) => `${count} ${count === 1 ? 'commit' : 'commits'}`;
  return [repo.ahead && `${commits(repo.ahead)} not pushed`, repo.behind && `${commits(repo.behind)} behind its remote branch`].filter(Boolean).join(' · ');
}

function gitChangeMeta(change) {
  if (change.status === 'untracked') return 'Untracked';
  if (change.status === 'conflicted') return 'Conflicted';
  const inIndex = change.indexStatus !== ' ' && change.indexStatus !== '?';
  const inWorktree = change.worktreeStatus !== ' ' && change.worktreeStatus !== '?';
  if (inIndex && inWorktree) return 'Staged + unstaged';
  return inIndex ? 'Staged' : 'Unstaged';
}

/** What the row of a file says of it: only what is not so of most. "?" and the heading say that one is untracked. */
function gitChangeSaid(change) {
  const said = gitChangeMeta(change);
  return said === 'Unstaged' || said === 'Untracked' ? '' : said;
}

function gitChangeCode(change) {
  return {
    conflicted: '!',
    untracked: '?',
    added: 'A',
    deleted: 'D',
    renamed: 'R',
    modified: 'M',
  }[change.status] || 'M';
}

function gitWarningHtml(repo) {
  const warnings = [];
  const conflicts = repo.changes.filter(change => change.status === 'conflicted').length;
  if (repo.operation) warnings.push(`${repo.operation[0].toUpperCase()}${repo.operation.slice(1)} in progress`);
  if (conflicts) warnings.push(`${conflicts} conflicted file${conflicts === 1 ? '' : 's'}`);
  if (repo.detached) warnings.push(`Detached at ${repo.head || 'HEAD'}`);
  if (!warnings.length) return '';
  return `<div class="git-alert">${escapeHtml(warnings.join(' · '))}</div>`;
}

/** Why a file can look changed when it is not: git-filters.js in main left a filter off that it uses. */
function gitFilterNoteHtml(names) {
  if (!names?.length) return '';
  // The names come from the repository, and can be of any length and number.
  const shown = names.slice(0, 3).map(name => (name.length > 40 ? name.slice(0, 40) + '…' : name));
  if (names.length > shown.length) shown.push('…');
  const [filter, is] = names.length === 1 ? ['filter', 'is'] : ['filters', 'are'];
  return `<div class="git-alert">${escapeHtml(`This repository has its own ${filter} (${shown.join(', ')}), which ${is} not run here: a file may show changes that are only the filter's.`)}</div>`;
}

/** That what stands here is not the newest, because git took too long. */
function gitLateHtml(repo, isReading) {
  if (!repo.lateAt) return '';
  const at = new Date(repo.lateAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return `<div class="git-alert" id="git-late">${escapeHtml(`Git is slow now, so this is as it was at ${at}.`)} ${isReading ? 'It is being read again…' : '<button type="button" class="git-late-again" id="git-late-again">Refresh</button>'}</div>`;
}

/**
 * The new answers, with what is known already in the place of what git did not say in time. readAt: when
 * each was read. A folder that git could read and that has a fault now is not kept: that is news.
 */
function gitKeepKnown(repositories, known, now = Date.now()) {
  const before = new Map((known || []).map(repo => [repo.path, repo]));
  return repositories.map((repo) => {
    const old = before.get(repo.path);
    if (repo.slow && old?.git) return { ...old, lateAt: old.lateAt || old.readAt || now };
    const read = { ...repo, readAt: now };
    if (!repo.commitsUnknown || !old?.commits?.length || old.commitsUnknown || !(old.commits[0].hash === repo.oid)) return read;
    return { ...read, commits: old.commits, commitsUnknown: false };
  });
}

function gitOverviewHtml(repo, isReading = false) {
  const latest = repo.commits[0];
  const sync = gitSyncText(repo);
  const follows = repo.ahead === null || repo.behind === null ? '\nIt has no remote branch' : '';
  const statParts = [];
  if (repo.stats.insertions) statParts.push(`<span class="git-plus">+${repo.stats.insertions}</span>`);
  if (repo.stats.deletions) statParts.push(`<span class="git-minus">−${repo.stats.deletions}</span>`);
  if (repo.stats.partial) statParts.push('<span title="There are many new files, or the computer is slow: the lines of some new files are not in this number.">Not all lines counted</span>');
  if (repo.stats.uncounted) statParts.push('<span title="Git could not compare the changed files, or took too long. In a partial clone some of their text is not on this computer.">Lines not counted</span>');
  return `
    ${gitLateHtml(repo, isReading)}
    ${gitWarningHtml(repo)}
    ${gitFilterNoteHtml(repo.filtersOff)}
    <section class="git-summary">
      <span class="git-branch" title="${escapeHtml(`${repo.path || ''}${follows}`)}">${PICONS.branch(14)}<span>${escapeHtml(repo.detached ? (repo.head || 'Detached HEAD') : (repo.branch || 'Unknown branch'))}</span></span>
      ${statParts.length ? `<span class="git-stat">${statParts.join(' ')}</span>` : ''}
      ${sync ? `<span>${escapeHtml(sync)}</span>` : ''}
      ${repo.changes.length && latest ? '' : gitLatestHtml(repo, latest)}
    </section>`;
}

/** The last commit: what there is to say of a folder in which nothing has changed since. History has it always. */
function gitLatestHtml(repo, latest) {
  if (!latest) return `<span class="git-latest">${repo.commitsUnknown ? 'The last commit is not known: Git took too long' : 'No commits yet'}</span>`;
  return `<span class="git-latest" title="${escapeHtml(`${latest.shortHash} · ${latest.author}`)}">Last commit: <span class="git-latest-subject">${escapeHtml(latest.subject)}</span> · ${escapeHtml(gitRelativeTime(latest.date))}</span>`;
}

/** Add an untracked file to .gitignore, then read the list again. */
async function addGitIgnore(project, repo, change) {
  const back = rememberFocus(gitPageView());
  let error;
  try {
    const result = await window.api.projectGitIgnore(project.id, repo.path, change.path);
    if (!result?.ok) error = result?.error || 'Could not change .gitignore.';
  } catch (err) {
    error = err?.message || 'Could not change .gitignore.';
  }
  if (error) await alertDialog(error, { title: 'Still in the list of changes' });
  readGitChangesAgain(project, back);
}

/** Draws the Changes view with what is known and reads the list again, if it is still on screen. */
function readGitChangesAgain(project, back) {
  // The page may have been built again meanwhile: refresh the one on screen.
  const body = gitPageView();
  if (body && isGitChangesOf(project)) {
    renderProjectGitTab(project, body, back);
  }
}

/**
 * The new list that came with an answer. now: the rest of what is known of the repository,
 * read in the same look: then nothing is read again. Without it, or while an older
 * question is still open whose answer would come after this one, all is.
 */
function showGitChanges(project, repoPath, changes, now = null) {
  const view = gitPageView();
  const back = rememberFocus(view);
  const state = gitTabState(project.id);
  const at = state.repositories ? state.repositories.findIndex(item => item.path === repoPath) : -1;
  globalThis.ChangesPage?.told(project.id, changes, now ? gitBranchOf(now) : undefined);
  state.changedAt = state.request; // what was asked up to now can be of before the change
  if (at < 0 || !now || state.reading) {
    if (at >= 0) state.repositories[at].changes = changes;
    readGitChangesAgain(project, back);
    return;
  }
  // marksAsked -1: a mark may have been set meanwhile, so those on screen count.
  state.repositories = state.repositories.with(at, { ...state.repositories[at], lateAt: 0, commitsUnknown: false, ...now, readAt: Date.now(), changes, marksAsked: -1 });
  if (view) paintGitAgain(project, state, view, back);
}

/** Draws what is known now into the Changes view, if that is what somebody looks at. */
function paintGitAgain(project, state, body, back) {
  if (!body.isConnected || !isGitChangesOf(project)) return;
  // At every change of a session, while somebody reads. The diffs hold
  // their own place (git-changes-view.js).
  const top = body.scrollTop;
  const same = !!body.querySelector('.git-tab-shell');
  const place = rememberFocus(body);
  paintGitRepository(project, state, body);
  if (same) body.scrollTop = top;
  place();
  back();
}

/** [[status, changes]] in the order they are listed. */
function gitChangeGroups(changes) {
  return ['conflicted', 'modified', 'added', 'deleted', 'renamed', 'untracked']
    .map(status => [status, changes.filter(change => change.status === status)])
    .filter(([, group]) => group.length);
}

/**
 * The list of changed files. onPick(change).
 * groups: [[heading, changes]] in place of those by kind; a heading is a text or an element.
 * tree: { closed, onFold } for a tree of folders in place of groups (git-file-tree.js).
 * by(change): what stands below a row (changed-by.js), or null.
 */
function paintGitFileList(list, changes, { onPick, groups, tree, by = () => null }) {
  const groupLabels = {
    conflicted: 'Conflicted', modified: 'Modified', added: 'Added',
    deleted: 'Deleted', renamed: 'Renamed', untracked: 'Untracked',
  };
  const rowOf = (change, { name } = {}) => gitFileRow(change, { onPick, by, name });
  list.classList.toggle('as-tree', !!tree);
  if (tree) {
    paintGitFileTree(list, changes, { rowOf, ...tree });
    return;
  }
  list.replaceChildren();
  for (const [heading, group] of groups || gitChangeGroups(changes).map(([kind, of]) => [groupLabels[kind], of])) {
    const label = document.createElement('div');
    label.className = 'git-file-group';
    if (typeof heading === 'string') label.textContent = heading;
    else label.append(heading);
    list.appendChild(label);
    for (const change of group) list.appendChild(rowOf(change));
  }
}

/** One file of the list. name: shown in place of its path. */
function gitFileRow(change, { onPick, by, name }) {
  const row = document.createElement('button');
  row.type = 'button';
  row.className = 'git-file-row';
  row.setAttribute('aria-pressed', 'false');
  row.title = change.oldPath ? `${change.oldPath} → ${change.path}` : change.path;
  row._path = change.path;
  const said = gitChangeSaid(change);
  row.innerHTML = `
    <span class="git-file-code ${escapeHtml(change.status)}">${gitChangeCode(change)}</span>
    <span class="git-file-text"><span class="git-file-path mono">${escapeHtml(name || change.path)}</span><span class="git-file-meta${said ? '' : ' git-file-meta--none'}">${escapeHtml(said)}<span class="git-file-reviewed">${said ? ' · ' : ''}Reviewed</span></span></span>`;
  row.onclick = () => onPick(change);
  const below = by(change);
  if (!below) return row;
  // Beside the row, not in it: a button cannot hold another one.
  const line = document.createElement('div');
  line.className = 'git-file-line';
  line.append(row, below);
  return line;
}

/** A Git tab with nothing to show: why, and a button for the next step: [label, what it does]. */
function gitEmptyState(title, text, action) {
  const box = document.createElement('div');
  box.className = 'git-empty-state';
  const line = (className, words) => {
    const el = document.createElement('div');
    el.className = className;
    tellIn(el, words);
    box.append(el);
  };
  line('git-empty-title', title);
  if (text) line('', text);
  if (action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'first-start-btn';
    button.textContent = action[0];
    button.onclick = action[1];
    box.append(button);
  }
  return box;
}

function paintNoGitFolder(project, body) {
  body.replaceChildren(gitEmptyState('No folders attached', 'Attach a repository to see its changes and its history here.',
    ['Attach folder…', () => attachFolderAsk(project)]));
}

/** Why a folder shows no changes. */
function gitFolderProblem(repo) {
  if (repo.problem) return gitEmptyState('This folder cannot be used', repo.problem);
  if (repo.slow) return gitEmptyState('Git is slow now, so this is not read yet', repo.error, ['Try again', () => readGitChangesAgain(gitPageProject(), () => {})]);
  if (repo.error) return gitEmptyState('Git cannot read this folder', repo.error);
  if (repo.missing === 'no-git') {
    return gitEmptyState('Git was not found on this computer', 'Install it, then restart Switchboard.',
      ['Get Git', () => openWebPage(INSTALL_GIT_URL)]);
  }
  if (repo.missing === 'no-folder') return gitEmptyState('This folder does not exist any more', repo.path);
  return gitEmptyState('This folder is not a Git repository', '“git init” in a terminal makes it one.',
    ['Open a terminal here', () => launchInView(() => launchTerminalSession({ projectPath: repo.path }))]);
}

const gitFoldersKey = (repositories) => JSON.stringify(repositories.map(item => item.path));

function paintGitRepository(project, state, body) {
  paintGitPage(project, state, body);
  const again = body.querySelector('#git-late-again');
  if (again) again.onclick = () => { again.disabled = true; readGitChangesAgain(project, rememberFocus(body)); };
  window.PullMake?.place(body, project, state);
  window.BranchBehind?.place(body, project, state);
}

function paintGitPage(project, state, body) {
  const repositories = state.repositories || [];
  if (!repositories.length) {
    showGitRepoPicker([], null);
    paintNoGitFolder(project, body);
    return;
  }

  let repo = repositories.find(item => item.path === state.selectedRepo);
  if (!repo) repo = repositories.find(item => item.git) || repositories[0];
  state.selectedRepo = repo.path;
  showGitRepoPicker(repositories.map(item => item.path), repo.path, (path) => {
    state.selectedRepo = path;
    const place = rememberFocus(body);
    paintGitRepository(project, state, body);
    place();
  });

  body.classList.toggle('git-tab-body--changes', !!repo.git && repo.changes.length > 0);
  // The same page read again: only what is above the diffs is written anew.
  const shown = body.querySelector('#git-changes');
  if (shown && repo.git && repo.changes.length && shown.dataset.repo === repo.path && shown.dataset.folders === gitFoldersKey(repositories)) {
    body.querySelector('#git-overview').innerHTML = gitOverviewHtml(repo, state.reading);
    mountGitChanges(project, repo, shown);
    return;
  }
  const clean = body.querySelector('#git-clean');
  if (clean && repo.git && !repo.changes.length && clean.dataset.repo === repo.path && clean.dataset.folders === gitFoldersKey(repositories)) {
    body.querySelector('#git-overview').innerHTML = gitOverviewHtml(repo, state.reading);
    gitCommit.place(clean, project, repo);
    return;
  }
  const commitFocus = rememberFocus(body); // the box for a commit goes from one page to the other

  if (!repo.git) {
    body.innerHTML = `
      <div class="git-tab-shell">
        <div class="git-tab-top"><div class="git-tab-title">${escapeHtml(gitRepoName(repo))}</div><div class="git-tab-path mono">${escapeHtml(repo.path)}</div></div>
      </div>`;
    body.querySelector('.git-tab-shell').append(gitFolderProblem(repo));
  } else {
    const changed = repo.changes.length;
    body.innerHTML = `
      <div class="git-tab-shell">
        <div class="git-tab-head${gitAboveKnown(project, repo) ? '' : ' late'}"><div class="git-overview" id="git-overview">${gitOverviewHtml(repo, state.reading)}</div></div>
        ${changed ? '<section class="git-section git-section--changes" id="git-changes" aria-label="Changes"></section>' : `
        <section class="git-section">
          <div class="git-empty-row">Nothing has changed since the last commit.</div>
          <div id="git-clean"></div>
        </section>`}
      </div>`;
    const host = body.querySelector(changed ? '#git-changes' : '#git-clean');
    host.dataset.repo = repo.path;
    host.dataset.folders = gitFoldersKey(repositories);
    // With changes it is in the line above them (git-changes-view.js).
    if (!changed && window.GitPageMenu) body.querySelector('.git-tab-head').append(window.GitPageMenu.button('More for the changes', 'More: fetch, refresh', () => gitPageItems(project)));
    if (changed) mountGitChanges(project, repo, host);
    else gitCommit.place(host, project, repo);
    commitFocus();
  }
}

const GIT_ABOVE_MS = 1200; // on Windows it takes 700 right after a start

/** Whether that can be drawn now. If not, a line is kept free for it (calm-panel.css), so that it moves no file when it comes. */
const gitAboveKnown = (project, repo) => (window.BranchBehind?.isKnown(project, repo) ?? true) && (window.PullMake?.isKnown(project, repo) ?? true);

/** What stands beside the branch, for the first drawing: it would push the files down when it came after them. Not for long. */
function gitAboveReady(project, state, repositories) {
  const repo = repositories.find(item => item.path === state.selectedRepo) || repositories.find(item => item.git);
  if (!repo?.git || !window.BranchBehind || !window.PullMake) return null;
  return Promise.race([Promise.all([window.BranchBehind.ready(project, repo), window.PullMake.ready(project, repo)]), new Promise(done => { setTimeout(done, GIT_ABOVE_MS); })]);
}

/** back: gives the keyboard back once the list is drawn (press-keys.js). */
function renderProjectGitTab(project, body, back = () => {}) {
  const state = gitTabState(project.id);
  state.reading = true;
  body.className = 'git-workspace-view git-tab-body';
  attachGitFile(project, body); // a file opened from a diff lies over the page
  const first = state.selectedRepo || project.folders?.[0]?.path;
  if (!state.repositories && first) for (const beside of [window.BranchBehind, window.PullMake]) beside?.ahead?.(project, first);
  if (state.repositories) paintGitRepository(project, state, body);
  else body.innerHTML = '<div class="git-loading"><span class="git-loading-dot"></span>Reading repository…</div>';

  const request = ++state.request;
  const marksAsked = gitMarksSet;
  const began = Date.now();
  state.error = '';
  window.api.getProjectGitInfo(project.id).then(async (result) => {
    // Every change of a session asks, and the answer can take longer than the next change: the
    // older ones count too, or on a slow computer none ever would.
    if (request <= Math.max(state.shownRequest || 0, state.changedAt || 0)) return;
    if (request === state.request) state.reading = false;
    if (!result?.ok) throw new Error(result?.error || 'Git gave no answer.');
    const repositories = gitKeepKnown(result.repositories || [], state.repositories);
    if (!state.repositories) {
      await gitAboveReady(project, state, repositories);
      if (request <= Math.max(state.shownRequest || 0, state.changedAt || 0)) return;
    }
    state.shownRequest = request;
    state.repositories = gitKeepKnown(repositories, state.repositories);
    for (const repo of state.repositories) repo.marksAsked = marksAsked;
    const [top] = state.repositories;
    // Not a list that stayed because git took too long.
    if (top?.git && !top.lateAt) globalThis.ChangesPage?.told(project.id, top.changes, gitBranchOf(top), began);
    // The page may have been built again since.
    paintGitAgain(project, state, body.isConnected ? body : gitPageView() || body, back);
  }).catch((err) => {
    if (request !== state.request) return;
    state.reading = false;
    state.error = err?.message || 'Git gave no answer.';
    // Not one that is late: that is said for each folder, and its list stays (gitKeepKnown).
    if (body.isConnected) body.replaceChildren(gitEmptyState('The changes could not be read', state.error, ['Try again', () => renderProjectGitTab(project, body)]));
  });
}
