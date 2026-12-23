// project-branches.js: the card "Not merged yet" on the Overview of a project: the
// branches with work that is not in the main branch, newest first, and the session
// that made the last commit where that is known (project-branches.js in the root).
//
// Asked when the page is drawn and when a session of it changed something, one question
// at a time. Names and subjects come from the repository: only ever set as text.
//
// Depends on globals: formatDate (utils.js), pathBasename, selectProject,
// selectedProject (projects-view.js), PICONS, gitTabState, setProjectGitView
// (project-git-view.js), projectHistory (git-graph-panel.js), changedByName (changed-by.js), rememberFocus (press-keys.js)

const PROJECT_BRANCHES_SHOWN = 5;
/** A session that works changes something every second, and each question starts some programs. */
const PROJECT_BRANCHES_EVERY_MS = 10000;
const PROJECT_BRANCHES_FRESH_MS = 2 * 60 * 1000;

const projectBranches = new Map(); // project id -> { list, more, repos, by: Map(hash -> session id), asked: key of the hashes, all, asking, again, endedAt, timer }

/** All branches of all repositories in one list, the newest first. */
function projectBranchList(repositories) {
  return repositories.flatMap(({ path, base, branches }) => branches.map((branch) => ({ ...branch, path, base }))).sort((a, b) => b.ms - a.ms);
}

function showProjectBranches(project, side) {
  const state = projectBranches.get(project.id) || { list: [], more: 0, repos: 0, by: new Map(), asked: '', all: false, asking: false, again: false, endedAt: -Infinity, timer: null };
  projectBranches.set(project.id, state);
  drawProjectBranches(project, state, side.querySelector('#ws-branches'));
  askProjectBranches(project, state);
}

async function askProjectBranches(project, state) {
  if (state.asking) { state.again = true; return; }
  const wait = state.endedAt + PROJECT_BRANCHES_EVERY_MS - Date.now();
  if (wait > 0) {
    // Once more at the end of it, for the last change, if somebody still looks.
    state.timer ??= setTimeout(() => {
      state.timer = null;
      if (!document.hidden && document.getElementById('ws-branches') && selectedProject()?.id === project.id) askProjectBranches(project, state);
    }, wait);
    return;
  }
  state.asking = true;
  const redraw = () => {
    const card = document.getElementById('ws-branches');
    if (card && selectedProject()?.id === project.id) drawProjectBranches(project, state, card);
  };
  try {
    const answer = await window.api.getProjectBranches(project.id);
    if (!answer || answer.error) return; // the Git tab says what is wrong with a folder
    const { repositories } = answer;
    state.list = projectBranchList(repositories);
    state.more = repositories.reduce((sum, repo) => sum + repo.more, 0);
    state.repos = repositories.length;
    redraw();
    // The transcripts are read once for the same commits, but for one made just now: the
    // transcript has it a moment later than git.
    const asked = state.list.map((branch) => branch.hash).join();
    const isFresh = (branch) => !state.by.has(branch.hash) && Date.now() - branch.ms < PROJECT_BRANCHES_FRESH_MS;
    if (asked === state.asked && !state.list.some(isFresh)) return;
    state.asked = asked;
    for (const { path, branches } of repositories) {
      if (!branches.length) continue;
      const found = await window.api.getCommittedBy(project.id, path, branches.map(({ hash, ms }) => ({ hash, ms })));
      for (const [hash, sessionId] of found?.by || []) state.by.set(hash, sessionId);
    }
    redraw();
  } catch (err) {
    console.error('[project-branches]', err);
  } finally {
    state.asking = false;
    state.endedAt = Date.now();
    if (state.again) { state.again = false; askProjectBranches(project, state); }
  }
}

function drawProjectBranches(project, state, card) {
  if (!card) return;
  const shown = state.all ? state.list : state.list.slice(0, PROJECT_BRANCHES_SHOWN);
  card.hidden = !shown.length;
  // As it is on screen: asked again at every change of a session, and somebody may be in it with the keyboard.
  const key = JSON.stringify([shown.map((branch) => [branch.path, branch.name, branch.hash, branch.ahead, projectBranchMeta(branch, state), sessionNameOfBranch(state, branch)]), state.list.length, state.more]);
  if (card._shown === key) return;
  card._shown = key;
  const back = rememberFocus(card);
  const el = makeEl;

  const head = el('div', 'ws-card-h');
  const count = state.list.length + state.more;
  head.append(el('span', 'ws-card-title', 'Not merged yet'), el('span', 'ws-card-meta', `${count} ${count === 1 ? 'branch' : 'branches'}`));
  head.title = 'Branches with commits that are not in the main branch of this computer or of the last fetch. One that was merged by squashing still counts.';
  const rows = shown.map((branch) => {
    const row = el('div', 'pb-row');
    const line = el('div', 'pb-line');
    const name = el('button', 'pb-name', branch.name);
    name.type = 'button';
    name.title = `${branch.name}\n${branch.subject}\n\nClick to see its last commit in the history of ${pathBasename(branch.path)}`;
    name.onclick = () => openBranchHistory(project, branch);
    line.append(name, el('span', 'ws-card-meta', projectBranchMeta(branch, state)));
    const last = el('div', 'pb-last');
    const sessionId = state.by.get(branch.hash);
    if (sessionId) last.append(changedByName(sessionId, 'pb-session', 'Last commit by'), el('span', 'pb-subject', ` · ${branch.subject}`));
    else last.append(el('span', 'pb-subject', branch.subject));
    row.append(line, last);
    return row;
  });
  card.replaceChildren(head, ...rows);
  if (shown.length < state.list.length) {
    const more = el('button', 'ws-ghost ws-ghost--muted pb-more', `+ ${state.list.length - shown.length} more`);
    more.type = 'button';
    more.onclick = () => {
      state.all = true;
      drawProjectBranches(project, state, card);
      card.querySelectorAll('.pb-name')[PROJECT_BRANCHES_SHOWN]?.focus();
    };
    card.append(more);
  } else if (state.more) card.append(el('div', 'ws-card-hint', `${state.more} older ${state.more === 1 ? 'one is' : 'ones are'} not shown.`));
  back();
}

const sessionNameOfBranch = (state, branch) => {
  const id = state.by.get(branch.hash);
  return id ? [id, sessionFilesName(id)] : null;
};

function projectBranchMeta(branch, state) {
  return [state.repos > 1 && pathBasename(branch.path), `${branch.ahead} ${branch.ahead === 1 ? 'commit' : 'commits'}`, formatDate(new Date(branch.ms))].filter(Boolean).join(' · ');
}

function openBranchHistory(project, branch) {
  gitTabState(project.id).selectedRepo = branch.path;
  setProjectGitView(project.id, 'history');
  selectProject(project.id, { tab: 'git' });
  projectHistory?.view.show({ hash: branch.hash, ref: `refs/heads/${branch.name}` });
}

if (typeof module !== 'undefined' && module.exports) module.exports = { projectBranchList, showProjectBranches };
