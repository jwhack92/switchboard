// work-page.js: "Work of this session": what one session left behind, on one page.
//
//   openSessionWork(sessionId)   the panel over the window: the button in the terminal
//                                header, the menus of a session, the quick switcher
//
// Main answers twice (work-page.js in the root): at once with what the transcript says
// and which repositories there are, then for each repository with what git says. The
// repositories stand in the left column and are filled from the top, so nothing that is
// there already moves for one that comes later.
//
// Main tells when the transcript has more. Then, and when the window is looked at again,
// all is asked anew, at most every WORK_EVERY_MS. Nothing is asked while it is hidden.
//
// Names, subjects and paths are of others: only ever set as text.
//
// Depends on globals: WorkText (work-text.js), openPanelOver, openSessionHistory
// (git-graph-panel.js), sessionFilesEl, sessionFilesName, sessionFilePlace,
// openSessionFiles (session-files.js), reviewChanges, changedByName (changed-by.js),
// alertDialog (dialogs.js), copyText, showCopyNote (copy-text.js), sessionMap,
// openSessions, activeSessionId (app.js), formatDate (utils.js)

const WORK_EVERY_MS = 5000;
const WORK_ROWS = 15;
const WORK_MORE_ROWS = 200;
const WORK_AT_ONCE = 2; // repositories: each starts some ten programs

function createSessionWorkView(sessionId) {
  const el = (...args) => sessionFilesEl(...args);
  const T = WorkText;
  const root = el('div', 'wp-view');
  const top = el('div', 'wp-top');
  const where = el('div', 'wp-where', 'Reading what the session did\u2026');
  const only = el('div', 'wp-only');
  only.setAttribute('role', 'status');
  const copy = el('button', 'gg-btn wp-copy', 'Copy as text');
  copy.title = 'Copy this page as short Markdown';
  const lines = el('div', 'wp-lines');
  lines.append(where, only);
  top.append(lines, copy);
  const cols = el('div', 'wp-cols');
  const left = el('div', 'wp-left');
  const right = el('div', 'wp-right');
  cols.append(left, right);
  root.append(top, cols);

  let facts = null;
  let place = null;            // the branch of its own folder
  let answers = [];            // one for each of facts.repos
  let gone = false, loading = null, again = false, timer = null, endedAt = -Infinity;
  let round = 0;
  const rowsShown = new Map(); // list -> how many rows

  // --- Asking ---

  async function read(mine) {
    const isOld = () => gone || mine !== round;
    const id = sessionId;
    const [said, branch] = await Promise.all([
      window.api.sessionWork(id).catch((err) => ({ error: err.message })),
      window.api.sessionBranch(id).catch(() => null),
    ]);
    if (isOld()) return;
    if (said.error) { showError(said.error); return; }
    // What is there stays until the new answer for the same repository comes.
    const before = new Map((facts?.repos || []).map((repo, i) => [repo, answers[i]]));
    facts = said;
    place = branch;
    answers = facts.repos.map((repo) => before.get(repo));
    draw();
    const waiting = facts.repos.map((repo, i) => [repo, i]);
    await Promise.all(Array.from({ length: WORK_AT_ONCE }, async () => {
      for (let next = waiting.shift(); next && !isOld() && !document.hidden; next = waiting.shift()) {
        const [repo, i] = next;
        const answer = await window.api.sessionWorkRepository(id, repo).catch((err) => ({ error: err.message }));
        if (isOld()) return;
        answers[i] = answer;
        draw();
      }
    }));
  }

  /** Now, or as soon as the last time is long enough ago. */
  function load() {
    if (gone || document.hidden) return;
    if (loading) { again = true; return; }
    const wait = endedAt + WORK_EVERY_MS - Date.now();
    if (wait > 0) { timer ??= setTimeout(() => { timer = null; load(); }, wait); return; }
    clearTimeout(timer);
    timer = null;
    const mine = ++round;
    loading = read(mine).catch((err) => { if (!gone) { console.error('[work-page]', err); showError(err.message); } }).finally(() => {
      if (mine !== round) return;
      loading = null;
      endedAt = Date.now();
      if (again) { again = false; load(); }
    });
  }

  // --- The page ---

  function showError(message) {
    if (!facts) { where.textContent = 'The work of this session cannot be read.'; }
    only.className = 'wp-only wp-unknown';
    only.textContent = message;
  }

  /** Draws a part only when it says something else, and gives the keyboard back to the same thing. */
  function fill(host, key, make) {
    if (host._key === key) return;
    host._key = key;
    const at = host.contains(document.activeElement) ? document.activeElement : null;
    const name = at?.dataset.key;
    host.replaceChildren(...make());
    if (!at || at.isConnected) return;
    const same = [...host.querySelectorAll('[data-key]')];
    (same.find((one) => one.dataset.key === name) || copy).focus({ preventScroll: true });
  }

  const nameOf = (id) => sessionFilesName(id);

  function draw() {
    if (gone || !facts) return;
    const shown = T.withoutTwice(answers);
    const folder = facts.folder ? facts.folder : 'Its folder is not known';
    const worked = T.workedText(facts.spans);
    fill(where, JSON.stringify([folder, place, facts.folderState, worked]), () => {
      const name = el('span', 'wp-folder', folder);
      name.title = folder;
      const said = { gone: 'This folder is not there any more', silent: 'This folder does not answer', share: 'On a network share, not looked at' }[facts.folderState];
      const time = worked && el('span', 'wp-time', worked);
      if (time) time.title = 'The time in which it or an agent of it worked. Time spent on your answer does not count, nor half an hour without a line in the transcript.';
      return [name, said && el('span', 'wp-bad', said), !said && place && el('span', 'wp-branch', T.placeText(place) + (place.worktree ? ', in a worktree' : '')), time].filter(Boolean);
    });
    const { state, text, unmerged } = T.onlyHere(facts, shown);
    const whole = unmerged ? `${text}. ${unmerged}` : text;
    if (only.textContent !== whole) only.textContent = whole; // each change is read out
    only.className = `wp-only wp-${state}`;
    only.title = 'By the last fetch or push from this computer. Files that a shell command changed are not known to be of the session.';

    // One that is ready waits for those above it.
    const ready = shown.findIndex((answer) => !answer);
    const boxes = shown.map((answer, i) => (ready !== -1 && i > ready ? undefined : answer));
    fill(left, JSON.stringify([facts.repos, boxes, facts.outside, facts.shares, facts.more, facts.transcript, facts.ownRoot, facts.folderState, facts.copiedFrom, [...rowsShown], minute()]), () => drawLeft(boxes));
    fill(right, JSON.stringify([facts.transcript, facts.pulls, facts.tasks, facts.agents, facts.said, [...rowsShown]]), drawRight);
  }
  const minute = () => Math.floor(Date.now() / 60000); // "3m ago"

  function section(title, note, ...content) {
    const box = el('section', 'wp-box');
    const head = el('div', 'wp-head');
    const heading = el('h3', 'wp-title', title);
    head.append(heading);
    if (note) head.append(el('span', 'wp-note', note));
    box.setAttribute('aria-label', title);
    box.append(head, ...content.filter(Boolean));
    return box;
  }
  const hint = (text, className = 'wp-hint') => el('div', className, text);

  /** A list with its first rows, and a button for more. */
  function list(key, all, make, first = WORK_ROWS) {
    const ul = el('ul', 'wp-list');
    const n = rowsShown.get(key) || first;
    ul.append(...all.slice(0, n).map((one) => { const li = el('li', 'wp-row'); li.append(...make(one).filter(Boolean)); return li; }));
    if (all.length > n) {
      const li = el('li', 'wp-row');
      const more = button(`Show more (${(all.length - n).toLocaleString('en-US')})`, 'wp-link', `more ${key}`, () => {
        rowsShown.set(key, n + WORK_MORE_ROWS);
        draw();
        [...root.querySelectorAll('[data-list]')].find((one) => one.dataset.list === key)?.children[n]?.querySelector('button')?.focus({ preventScroll: true });
      });
      li.append(more);
      ul.append(li);
    }
    ul.dataset.list = key;
    return ul;
  }

  function button(text, className, key, onClick) {
    const one = el('button', className, text);
    one.dataset.key = key;
    one.addEventListener('click', onClick);
    return one;
  }

  function drawLeft(boxes) {
    const parts = [];
    if (!facts.transcript) parts.push(hint('The transcript of this session is not there any more, so its commits, files, tasks and agents are not known. Claude Code deletes old transcripts.', 'wp-hint wp-bad'));
    if (facts.copiedFrom) {
      const from = hint('It began as a copy of ');
      from.append(changedByName(facts.copiedFrom, 'wp-link wp-session', 'Forked from'), '. What that one did before is not counted here.');
      const link = from.querySelector('button');
      if (link) link.dataset.key = 'copied-from';
      parts.push(from);
    }
    parts.push(...facts.repos.map((repo, i) => drawRepository(repo, boxes[i])));
    if (!facts.repos.length && facts.transcript && facts.folderState === 'ok') parts.push(hint('Its folder is in no Git repository, and it changed no file in another one.'));
    if (facts.more) parts.push(hint(`${T.count(facts.more, 'more repository', 'more repositories')} with changes of this session ${facts.more === 1 ? 'is' : 'are'} not shown.`));
    if (facts.outside?.count) {
      parts.push(section('In no repository', T.count(facts.outside.count, 'file'), list('outside', facts.outside.paths, (name) => {
        const { name: file, folder } = sessionFilePlace(name, facts.folder);
        const row = el('span', 'wp-file');
        row.title = name;
        row.append(el('span', 'wp-name', file), el('span', 'wp-in', folder));
        return [row];
      }, 5)));
    }
    if (facts.shares) parts.push(hint(`${T.count(facts.shares, 'changed file')} on a network share or a drive that does not answer ${facts.shares === 1 ? 'was' : 'were'} not looked at.`));
    if (facts.transcript) {
      const all = button('All files it read or changed', 'wp-link', 'all-files', () => openSessionFiles(sessionId));
      const last = hint('');
      last.append(all);
      parts.push(last);
    }
    return parts;
  }

  function drawRepository(repo, answer) {
    const name = T.baseName(repo);
    if (!answer) return section(name, '', hint('Asking git\u2026'));
    if (answer.error) return section(name, '', hint(answer.error, 'wp-hint wp-bad'), hint(repo, 'wp-hint wp-path'));
    const { commits, files, ignored, branches, stashes, problems } = answer;
    const box = section(name, T.placeText(answer) + (answer.worktree ? ', worktree' : ''));
    box.querySelector('.wp-title').title = repo;
    if (repo === facts.ownRoot) {
      const history = button('Git history', 'wp-link wp-history', `history ${repo}`, () => openSessionHistory(sessionId));
      box.firstChild.append(history);
    }
    const part = (title, ...content) => { box.append(el('h4', 'wp-sub', title), ...content.filter(Boolean)); };
    if (commits.length) {
      const guess = commits.some((commit) => commit.maybe.length);
      part(T.count(commits.length, 'commit') + (answer.remote ? '' : ', and this repository has no remote'), list(`commits ${repo}`, commits, (commit) => {
        const notes = T.commitNotes(commit, answer, nameOf);
        const subject = el('span', 'wp-name wp-subject', commit.subject || '(no subject)');
        subject.title = `${commit.subject}\n${commit.hash}`;
        const note = notes.length && el('span', commit.pushed || !answer.remote ? 'wp-note' : 'wp-note wp-here', notes.join(', '));
        if (note) note.title = notes.join('\n');
        return [el('code', 'wp-hash', commit.short), subject, note, el('span', 'wp-when', formatDate(new Date(commit.ms)))];
      }), guess && hint('\u201cMaybe of\u201d: another session worked here at the same time, so whose commit it is, is a guess.'));
    }
    if (files.length) {
      part(`${T.count(files.length, 'file')} not committed`, list(`files ${repo}`, files, (file) => {
        const [name_, folder] = T.placeOf(file.path);
        const row = button('', 'wp-file', `file ${repo} ${file.path}`, () => openWorkDiff(repo, file.path));
        row.title = `Show the changes of ${file.path}`;
        const lines_ = el('span', 'wp-changed');
        if (file.added === null) lines_.append(el('span', 'wp-in', file.status));
        else lines_.append(el('span', 'wp-added', `+${file.added}`), ' ', el('span', 'wp-removed', `\u2212${file.removed}`));
        row.append(el('span', 'wp-name', name_), el('span', 'wp-in', folder), lines_);
        row.setAttribute('aria-label', `${file.path}, ${file.added === null ? file.status : `${file.added} added, ${file.removed} removed`}. Show the changes`);
        return [row];
      }));
    }
    if (branches.length) {
      part(`Not merged into ${answer.base}`, list(`branches ${repo}`, branches, (branch) => [el('span', 'wp-name', branch.name), el('span', 'wp-note', T.count(branch.ahead, 'commit'))]));
    }
    if (ignored.length) {
      part('Ignored by git, so never committed', list(`ignored ${repo}`, ignored, (path) => {
        const [file, folder] = T.placeOf(path);
        const row = el('span', 'wp-file');
        row.title = path;
        row.append(el('span', 'wp-name', file), el('span', 'wp-in', folder));
        return [row];
      }, 5));
    }
    if (!commits.length && !files.length && !ignored.length && !stashes && !problems.length) box.append(hint(facts.transcript ? 'No commit of this session, and none of its changes is waiting to be committed.' : 'Which changes are of this session is not known.'));
    for (const { text, isBad } of T.repositoryNotes(answer)) box.append(hint(text, isBad ? 'wp-hint wp-bad' : 'wp-hint'));
    return box;
  }

  function drawRight() {
    if (!facts.transcript) return [];
    const { pulls, tasks, agents, said } = facts;
    const parts = [];
    parts.push(section('Tasks still open', tasks.total ? `${tasks.open.length} of ${tasks.total}` : '',
      tasks.open.length ? list('tasks', tasks.open, (task) => [el('span', 'wp-task', task.text), task.state === 'in_progress' && el('span', 'wp-note', 'in work')], 10)
        : hint(tasks.total ? 'All are done.' : 'It keeps no list of tasks.')));
    parts.push(section('Pull requests', '', ...(pulls.length ? [
      list('pulls', pulls, (pull) => {
        const link = button(`#${pull.number}`, 'wp-link', `pull ${pull.url}`, () => {
          Promise.resolve(window.api.openExternal(pull.url)).catch(() => showCopyNote('Not opened: there is no browser to open it.'));
        });
        link.title = `Open ${pull.url} in the browser`;
        link.setAttribute('aria-label', `Open pull request ${pull.number} of ${pull.repo} in the browser`);
        return [link, el('span', 'wp-in', pull.repo)];
      }, 10), hint('Whether one is merged is not known here.')] : [hint('It opened none that Claude Code wrote down.')])));
    const failed = agents.failed ? el('div', 'wp-hint wp-bad', `${agents.failed} failed`) : null;
    parts.push(section('Agents', String(agents.total), failed || hint(agents.total ? 'None is known to have failed.' : 'It started none.')));
    parts.push(section('Said last', '', said ? el('p', 'wp-said', said) : hint('Nothing yet.')));
    return parts;
  }

  /** The Changes view of the project at this file; without a project the Git history, which shows it too. */
  async function openWorkDiff(repo, name) {
    const full = `${repo.replace(/[\\/]+$/, '')}/${name}`;
    const found = await window.api.sessionReviewPlace(sessionId, [full]).catch((err) => ({ error: err.message }));
    if (gone) return;
    if (found && !found.error) reviewChanges({ projectId: found.projectId, folderPath: found.folderPath, sessionId, select: name });
    else if (!found && repo === facts.ownRoot) openSessionHistory(sessionId);
    else await alertDialog(found?.error || 'This repository is not attached to a project, so its changes cannot be shown here. Attach its folder to a project first.', { title: T.baseName(name) });
  }

  copy.addEventListener('click', async () => {
    copy.textContent = 'Reading\u2026';
    while (loading) await loading;
    if (gone) return;
    const isCopied = !!facts && await copyText(T.workMarkdown({ name: nameOf(sessionId), facts, answers: T.withoutTwice(answers), place, nameOf }));
    copy.textContent = isCopied ? 'Copied' : 'Not copied';
    setTimeout(() => { copy.textContent = 'Copy as text'; }, 1500);
  });

  function tell() {
    window.api.sessionFilesWatch(sessionId, !document.hidden).catch(() => {});
    load();
  }

  return {
    mount(body) {
      body.append(root);
      sessionWorkOpen = { get sessionId() { return sessionId; }, load };
      document.addEventListener('visibilitychange', tell);
      window.addEventListener('focus', load);
      tell();
    },
    rekey(_oldId, newId) {
      sessionId = newId;
      round++; // an answer on its way is about the old one
      loading = null;
      endedAt = -Infinity;
      tell();
    },
    focus() { if (!root.contains(document.activeElement)) copy.focus({ preventScroll: true }); },
    destroy() {
      gone = true;
      clearTimeout(timer);
      sessionWorkOpen = null;
      document.removeEventListener('visibilitychange', tell);
      window.removeEventListener('focus', load);
      window.api.sessionFilesWatch(null, false).catch(() => {});
    },
  };
}

let sessionWorkOpen = null; // { sessionId, load } while the page is on screen

function openSessionWork(sessionId) {
  openPanelOver({ sessionId, title: 'Work of this session', view: () => createSessionWorkView(sessionId) });
}

/** The header has it wherever it has "Changed files" (session-files.js). */
function addSessionWorkButton() {
  const files = document.getElementById('session-files-btn');
  if (!files) return;
  const button = sessionFilesEl('button', 'fp-toolbar-btn header-icon-btn');
  button.id = 'session-work-btn';
  button.title = 'Work of this session: commits, open files, pull requests and tasks';
  button.setAttribute('aria-label', 'Work of this session');
  button.append(sessionFilesEl('span', 'header-btn-label', 'Work'));
  button.addEventListener('click', () => { if (activeSessionId) openSessionWork(activeSessionId); });
  files.before(button);
  window.api.onSessionWorkTouched?.((id) => { if (sessionWorkOpen?.sessionId === id) sessionWorkOpen.load(); });
}

if (typeof document !== 'undefined') addSessionWorkButton();
if (typeof module !== 'undefined' && module.exports) module.exports = { createSessionWorkView };
