// Git tab for a project. Repositories are the folders attached to the project;
// all commands run in main and the renderer only receives data. Read only, but
// for "Add to .gitignore" on an untracked file.
// The tab has two views: Changes, here, and History (git-graph-panel.js).

const projectGitTabState = new Map();

function gitTabState(projectId) {
  if (!projectGitTabState.has(projectId)) {
    projectGitTabState.set(projectId, {
      workspaceView: 'changes',
      repositories: null,
      selectedRepo: null,
      selectedFiles: new Map(),
      diffs: new Map(),
      request: 0,
      error: '',
    });
  }
  return projectGitTabState.get(projectId);
}

// --- The two views of the Git tab ---

function projectGitView(projectOrId) {
  const projectId = typeof projectOrId === 'string' ? projectOrId : projectOrId?.id;
  return projectId && gitTabState(projectId).workspaceView === 'history' ? 'history' : 'changes';
}

function setProjectGitView(projectOrId, view) {
  const projectId = typeof projectOrId === 'string' ? projectOrId : projectOrId?.id;
  if (!projectId || !['changes', 'history'].includes(view)) return;
  gitTabState(projectId).workspaceView = view;
}

function gitWorkspaceNavHtml(view) {
  const button = (name, label) => `<button type="button" id="git-workspace-${name}-tab" class="git-workspace-nav-btn${view === name ? ' active' : ''}" data-git-view="${name}" role="tab" aria-selected="${view === name}" aria-controls="git-workspace-view">${label}</button>`;
  return `<div class="git-workspace-subnav"><div class="git-workspace-nav" role="tablist" aria-label="Git view">${button('changes', 'Changes')}${button('history', 'History')}</div></div>`;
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
  else renderProjectGitTab(project, viewBody);
  back();
}

/** The history of one attached folder. Which one is shared with Changes. */
function renderProjectHistoryTab(project, body) {
  const state = gitTabState(project.id);
  body.className = 'git-workspace-view git-history-body';
  const folders = (project.folders || []).map(folder => folder.path);
  if (!folders.length) {
    const empty = document.createElement('div');
    empty.className = 'git-empty-state';
    empty.textContent = 'No folders attached. The history of an attached repository will appear here.';
    body.replaceChildren(empty);
    return;
  }
  const isRepo = (path) => (state.repositories || []).some(repo => repo.path === path && repo.git);
  const chosen = folders.includes(state.selectedRepo) ? state.selectedRepo : folders.find(isRepo) || folders[0];
  state.selectedRepo = chosen;
  body.replaceChildren();
  if (folders.length > 1) {
    const picker = document.createElement('div');
    picker.className = 'git-repo-picker';
    picker.setAttribute('role', 'tablist');
    picker.setAttribute('aria-label', 'Repositories');
    for (const path of folders) {
      const option = document.createElement('button');
      option.type = 'button';
      option.className = 'git-repo-option' + (path === chosen ? ' active' : '');
      option.textContent = gitRepoName({ path });
      option.title = path;
      option.onclick = () => { state.selectedRepo = path; renderProjectHistoryTab(project, body); };
      picker.appendChild(option);
    }
    body.appendChild(picker);
  }
  renderProjectGitHistory(project, body, chosen);
}

function gitRepoName(repo) {
  return pathBasename(repo.path) || repo.path;
}

function gitRelativeTime(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : formatDate(date);
}

function gitSyncText(repo) {
  if (repo.ahead === null || repo.behind === null) return 'No upstream';
  if (!repo.ahead && !repo.behind) return 'Up to date';
  const parts = [];
  if (repo.ahead) parts.push(`${repo.ahead} ahead`);
  if (repo.behind) parts.push(`${repo.behind} behind`);
  return parts.join(' · ');
}

function gitChangeMeta(change) {
  if (change.status === 'untracked') return 'Untracked';
  if (change.status === 'conflicted') return 'Conflicted';
  const inIndex = change.indexStatus !== ' ' && change.indexStatus !== '?';
  const inWorktree = change.worktreeStatus !== ' ' && change.worktreeStatus !== '?';
  if (inIndex && inWorktree) return 'Staged + unstaged';
  return inIndex ? 'Staged' : 'Unstaged';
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

function gitOverviewHtml(repo) {
  const latest = repo.commits[0];
  const changed = repo.changes.length;
  const statParts = [];
  if (repo.stats.insertions) statParts.push(`<span class="git-plus">+${repo.stats.insertions}</span>`);
  if (repo.stats.deletions) statParts.push(`<span class="git-minus">−${repo.stats.deletions}</span>`);
  if (repo.stats.uncounted) statParts.push('<span title="Git could not compare the changed files. In a partial clone some of their text is not on this computer.">Lines not counted</span>');
  return `
    ${gitWarningHtml(repo)}
    ${gitFilterNoteHtml(repo.filtersOff)}
    <section class="git-summary">
      <div class="git-summary-top">
        <span class="git-branch">${PICONS.branch(14)}<span>${escapeHtml(repo.detached ? (repo.head || 'Detached HEAD') : (repo.branch || 'Unknown branch'))}</span></span>
        <span class="git-clean-state ${changed ? 'changed' : 'clean'}">${changed ? `${changed} changed file${changed === 1 ? '' : 's'}` : 'Clean'}</span>
      </div>
      <div class="git-summary-meta">
        <span>${escapeHtml(gitSyncText(repo))}</span>
        ${statParts.length ? `<span class="git-stat">${statParts.join(' ')}</span>` : ''}
      </div>
      <div class="git-latest">
        <span class="git-kicker">Latest commit</span>
        ${latest
          ? `<span class="git-latest-subject">${escapeHtml(latest.subject)}</span><span class="git-latest-meta"><span class="mono">${escapeHtml(latest.shortHash)}</span> · ${escapeHtml(latest.author)} · ${escapeHtml(gitRelativeTime(latest.date))}</span>`
          : '<span class="git-empty-inline">No commits yet</span>'}
      </div>
    </section>`;
}

function gitDiffLines(diff) {
  return String(diff || '').split('\n').map((line) => {
    let cls = '';
    if (line.startsWith('@@')) cls = ' hunk';
    else if (line.startsWith('+') && !line.startsWith('+++')) cls = ' add';
    else if (line.startsWith('-') && !line.startsWith('---')) cls = ' remove';
    else if (/^(diff --git|index |--- |\+\+\+ |new file|deleted file|similarity index|rename (from|to))/.test(line)) cls = ' header';
    return `<span class="git-diff-line${cls}">${line ? escapeHtml(line) : ' '}</span>`;
  }).join('');
}

/** Read a diff, and paint it if it is still the one on screen and not what is there already. */
async function loadGitDiff(project, state, repo, body, change) {
  const key = `${repo.path}\0${change.path}`;
  const known = state.diffs.get(key);
  if (known) known.stale = false;
  let next;
  try {
    const result = await window.api.getProjectGitDiff(project.id, repo.path, change.path);
    next = result?.ok ? { diff: result.diff || '', truncated: !!result.truncated } : { error: result?.error || 'Could not load this diff.' };
  } catch (err) {
    next = { error: err?.message || 'Could not load this diff.' };
  }
  state.diffs.set(key, next);
  if (!body.isConnected || state.selectedRepo !== repo.path || state.selectedFiles.get(repo.path) !== change.path) return;
  if (known && known.diff === next.diff && known.error === next.error) return;
  keepGitScroll(body, () => paintGitDiff(project, state, repo, body, change));
}

/** Draw, and leave the tab scrolled to where it was: the list and the diff scroll with it. */
function keepGitScroll(body, draw) {
  const top = body.scrollTop;
  draw();
  body.scrollTop = top;
}

function paintGitDiff(project, state, repo, body, change) {
  const pane = body.querySelector('#git-diff-pane');
  if (!pane) return;
  if (!change) {
    pane.innerHTML = '<div class="git-diff-empty">Select a changed file to view its diff.</div>';
    return;
  }
  const key = `${repo.path}\0${change.path}`;
  const cached = state.diffs.get(key);
  pane.dataset.path = change.path;
  if (!cached || cached.stale) loadGitDiff(project, state, repo, body, change);
  if (!cached) {
    pane.innerHTML = '<div class="git-diff-empty">Loading diff…</div>';
    return;
  }
  if (cached.error) {
    pane.innerHTML = `<div class="git-diff-empty">${escapeHtml(cached.error)}</div>`;
    return;
  }
  pane.innerHTML = cached.diff
    ? `<div class="git-diff-title mono">${escapeHtml(change.path)}</div><pre class="git-diff">${gitDiffLines(cached.diff)}</pre>`
    : `<div class="git-diff-title mono">${escapeHtml(change.path)}</div><div class="git-diff-empty">No textual diff is available.</div>`;
}

/** Add an untracked file to .gitignore, then read the list again. */
async function addGitIgnore(project, repo, change, button) {
  const back = rememberFocus(document.getElementById('git-workspace-view'));
  button.disabled = true;
  let error;
  try {
    const result = await window.api.projectGitIgnore(project.id, repo.path, change.path);
    if (!result?.ok) error = result?.error || 'Could not change .gitignore.';
  } catch (err) {
    error = err?.message || 'Could not change .gitignore.';
  }
  if (error) await alertDialog(error, { title: 'Add to .gitignore' });
  // The page may have been built again meanwhile: refresh the one on screen.
  const body = document.getElementById('git-workspace-view');
  if (body && selectedProject()?.id === project.id && projectTab(project) === 'git' && projectGitView(project) === 'changes') {
    renderProjectGitTab(project, body, back);
  }
}

function paintGitChanges(project, state, repo, body) {
  const list = body.querySelector('#git-file-list');
  if (!list) return;
  const groupOrder = ['conflicted', 'modified', 'added', 'deleted', 'renamed', 'untracked'];
  const groupLabels = {
    conflicted: 'Conflicted', modified: 'Modified', added: 'Added',
    deleted: 'Deleted', renamed: 'Renamed', untracked: 'Untracked',
  };
  const selectedPath = state.selectedFiles.get(repo.path);
  let selected = repo.changes.find(change => change.path === selectedPath) || repo.changes[0] || null;
  if (selected) state.selectedFiles.set(repo.path, selected.path);

  list.replaceChildren();
  for (const kind of groupOrder) {
    const changes = repo.changes.filter(change => change.status === kind);
    if (!changes.length) continue;
    const label = document.createElement('div');
    label.className = 'git-file-group';
    label.textContent = groupLabels[kind];
    list.appendChild(label);
    for (const change of changes) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'git-file-row' + (selected?.path === change.path ? ' selected' : '');
      row.setAttribute('aria-pressed', String(selected?.path === change.path));
      row.title = change.oldPath ? `${change.oldPath} → ${change.path}` : change.path;
      row.innerHTML = `
        <span class="git-file-code ${escapeHtml(change.status)}">${gitChangeCode(change)}</span>
        <span class="git-file-text"><span class="git-file-path mono">${escapeHtml(change.path)}</span><span class="git-file-meta">${escapeHtml(gitChangeMeta(change))}</span></span>`;
      row.onclick = () => {
        selected = change;
        state.selectedFiles.set(repo.path, change.path);
        list.querySelectorAll('.git-file-row').forEach(el => { el.classList.toggle('selected', el === row); el.setAttribute('aria-pressed', String(el === row)); });
        paintGitDiff(project, state, repo, body, change);
      };
      if (change.status !== 'untracked') {
        list.appendChild(row);
        continue;
      }
      // Beside the row, not in it: a button cannot hold another one.
      const line = document.createElement('div');
      line.className = 'git-file-line';
      const ignore = document.createElement('button');
      ignore.type = 'button';
      ignore.className = 'git-file-ignore';
      ignore.textContent = 'Add to .gitignore';
      ignore.onclick = () => addGitIgnore(project, repo, change, ignore);
      line.append(row, ignore);
      list.appendChild(line);
    }
  }
  paintGitDiff(project, state, repo, body, selected);
}

function paintGitRepository(project, state, body) {
  const repositories = state.repositories || [];
  if (!repositories.length) {
    body.innerHTML = '<div class="git-empty-state"><div class="git-empty-title">No folders attached</div><div>Git information will appear here when this project has an attached repository.</div></div>';
    return;
  }

  let repo = repositories.find(item => item.path === state.selectedRepo);
  if (!repo) repo = repositories.find(item => item.git) || repositories[0];
  state.selectedRepo = repo.path;

  const picker = repositories.length > 1 ? `
    <div class="git-repo-picker" role="tablist" aria-label="Repositories">
      ${repositories.map((item, index) => `<button type="button" class="git-repo-option ${item.path === repo.path ? 'active' : ''}" data-index="${index}">${escapeHtml(gitRepoName(item))}</button>`).join('')}
    </div>` : '';

  if (!repo.git) {
    body.innerHTML = `
      <div class="git-tab-shell">
        <div class="git-tab-top"><div><div class="git-tab-title">Git</div><div class="git-tab-path mono">${escapeHtml(repo.path)}</div></div><span class="git-readonly">Read only</span></div>
        ${picker}
        <div class="git-empty-state"><div class="git-empty-title">${repo.problem ? 'This folder cannot be used' : repo.error ? 'Git information unavailable' : 'Not a Git repository'}</div><div>${escapeHtml(repo.problem || repo.error || repo.path)}</div></div>
      </div>`;
  } else {
    const changed = repo.changes.length;
    body.innerHTML = `
      <div class="git-tab-shell">
        <div class="git-tab-top"><div><div class="git-tab-title">${escapeHtml(gitRepoName(repo))}</div><div class="git-tab-path mono">${escapeHtml(repo.path)}</div></div></div>
        ${picker}
        ${gitOverviewHtml(repo)}
        <section class="git-section">
          <div class="git-section-heading"><span>Changes</span><span class="git-section-meta">${changed ? `${changed} file${changed === 1 ? '' : 's'}` : 'Working tree clean'}</span></div>
          ${changed ? '<div class="git-changes"><div class="git-file-list" id="git-file-list"></div><div class="git-diff-pane" id="git-diff-pane"></div></div>' : '<div class="git-empty-row">There are no staged, unstaged, or untracked files.</div>'}
        </section>
      </div>`;
    if (changed) paintGitChanges(project, state, repo, body);
  }

  body.querySelectorAll('.git-repo-option').forEach(button => {
    const item = repositories[Number(button.dataset.index)];
    if (!item) return;
    button.title = item.path;
    button.onclick = () => {
      state.selectedRepo = item.path;
      const place = rememberFocus(body);
      paintGitRepository(project, state, body);
      place();
    };
  });
}

/** back: gives the keyboard back once the list is drawn (press-keys.js). */
function renderProjectGitTab(project, body, back = () => {}) {
  const state = gitTabState(project.id);
  body.className = 'git-workspace-view git-tab-body';
  // Asked at every change of a session. What is on screen stays until the answer
  // is another one: somebody may be reading a diff.
  const shown = () => !!body.querySelector('.git-tab-shell');
  if (state.repositories) { if (!shown()) paintGitRepository(project, state, body); }
  else body.innerHTML = '<div class="git-loading"><span class="git-loading-dot"></span>Reading repository…</div>';

  const request = ++state.request;
  state.error = '';
  window.api.getProjectGitInfo(project.id).then((result) => {
    if (request !== state.request) return;
    if (!result?.ok) throw new Error(result?.error || 'Could not read Git information.');
    for (const diff of state.diffs.values()) diff.stale = true;
    const before = JSON.stringify(state.repositories);
    state.repositories = result.repositories || [];
    if (body.isConnected && selectedProject()?.id === project.id && projectTab(project) === 'git' && projectGitView(project) === 'changes') {
      if (!shown() || JSON.stringify(state.repositories) !== before) {
        const place = rememberFocus(body);
        keepGitScroll(body, () => paintGitRepository(project, state, body));
        place();
        back();
        return;
      }
      // The same list, but the file may have other text by now.
      const repo = state.repositories.find(item => item.path === state.selectedRepo);
      const change = repo?.changes?.find(item => item.path === state.selectedFiles.get(repo.path));
      if (change) loadGitDiff(project, state, repo, body, change);
      back();
    }
  }).catch((err) => {
    if (request !== state.request) return;
    state.error = err?.message || 'Could not read Git information.';
    if (body.isConnected) body.innerHTML = `<div class="git-empty-state"><div class="git-empty-title">Git information unavailable</div><div>${escapeHtml(state.error)}</div></div>`;
  });
}
