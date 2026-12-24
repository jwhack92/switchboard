// git-commit.js: "Commit" below the list of changes in the Git tab.
//
//   gitCommit.place(slot, project, repo, listed)   puts the box there, about this
//                             repository. listed: how many of its staged files the
//                             list shows, when that can be fewer than all
//   gitCommit.say(root, text)     a line in the box of that repository, for a minute
//   gitCommit.sessionsChanged()   another session works, or one has stopped
//
// Main does it (git-commit.js in the root) and is told which files were staged on
// screen, so that nothing else goes in. It can take minutes, for the hooks of the
// repository run: what is known of a commit is kept here per repository, and the box
// can be gone meanwhile and come back.
//
// A message that is not committed yet is in localStorage under the top folder of the
// repository, for every window and after a restart. The one of a commit that is
// amended is kept beside it, for that commit only.
//
// Texts come from git, hooks and sessions: they are only ever set as text.
//
// Depends on globals: gitEl, gitButton (git-changes-view.js), showGitChanges
// (project-git-view.js), stateForId (signals-client.js), sessionMap, sessionFilesName.

const GIT_COMMIT_KEY = 'gitCommitText:'; // + the top folder
const GIT_SUBJECT_LONG = 72;
const GIT_MADE_MS = 60_000;

const gitStaged = (changes) => changes.filter((change) => change.staged && change.status !== 'conflicted');
const gitFilesText = (count) => `${count} ${count === 1 ? 'file' : 'files'}`;

/** How long the first line is, once that is worth saying. */
function gitSubjectText(message) {
  const length = [...message.split('\n')[0].trimEnd()].length;
  return length >= GIT_SUBJECT_LONG ? `The first line has ${length} characters. Lists of commits cut it at about ${GIT_SUBJECT_LONG}.` : '';
}

/** Why there is nothing to commit now, or ''. */
function gitCommitBlocked({ changes, operation }, { busy, amend, message }) {
  if (busy) return 'A commit is being made';
  if (changes.some((change) => change.status === 'conflicted')) return 'Some files have a conflict';
  if (operation && operation !== 'bisect') return `A ${operation} is in progress. Finish it in a terminal`;
  if (!gitStaged(changes).length && !amend) return 'Nothing is staged';
  return message.trim() ? '' : 'Write a message first';
}

/** Whether a folder is the repository's or in it. Not one in a worktree, which has an index of its own. */
function gitWorksIn(root, folder) {
  if (!root || !folder) return false;
  const windows = /^[a-z]:|^[\\/]{2}/i.test(root);
  const spell = (text) => { const plain = windows ? text.replace(/\\/g, '/').toLowerCase() : text; return plain.replace(/\/+$/, ''); };
  const [top, inside] = [spell(root), spell(folder)];
  return inside === top || (inside.startsWith(`${top}/`) && !/\/\.?worktrees\//.test(inside.slice(top.length)));
}

function gitSessionsText(names) {
  if (!names.length) return '';
  return names.length === 1 ? `A session is working in this folder, and may stage or commit too: “${names[0]}”` : `${names.length} sessions are working in this folder, and may stage or commit too.`;
}

const gitCommit = (() => {
  const states = new Map(); // top folder → what is known of its commits
  let shown = null;         // { project, repo, listed, state }
  let parts = null;

  const loosePlace = (root) => `commit:${root}`; // of a message that may not be on the disk (typed-drafts.js)
  function readDraft(root) {
    try { return { text: '', amend: null, ...(globalThis.TypedDrafts?.take(loosePlace(root)) || JSON.parse(localStorage.getItem(GIT_COMMIT_KEY + root))) }; } catch { return { text: '', amend: null }; }
  }

  function stateOf(root) {
    if (!states.has(root)) states.set(root, { root, draft: readDraft(root), busy: false, made: null, failed: null, last: null, asked: '', note: '' });
    return states.get(root);
  }

  function keep(state) {
    const { text, amend } = state.draft;
    const drafts = globalThis.TypedDrafts;
    const place = loosePlace(state.root);
    const isSecret = !!drafts?.isSecret(place, [text, amend?.text].filter(Boolean).join('\n'));
    if (isSecret) drafts.keepLoose(place, { text, amend }); else if (drafts?.has(place)) drafts.drop(place);
    try {
      if ((text || amend) && !isSecret) localStorage.setItem(GIT_COMMIT_KEY + state.root, JSON.stringify({ text, amend }));
      else localStorage.removeItem(GIT_COMMIT_KEY + state.root);
      drafts?.writeSoon(); // else a power failure takes it
    } catch { /* full: it stays in this window */ }
  }

  /** The commit that would be amended, while that is chosen and possible. */
  const amending = ({ draft, last }) => (draft.amend?.on && last && !last.shared && draft.amend.id === last.id ? last : null);
  const keptText = (root) => { try { return localStorage.getItem(GIT_COMMIT_KEY + root); } catch { return null; } };
  const messageOf = (state) => (amending(state) ? state.draft.amend.text : state.draft.text);

  // --- The box ---

  function build() {
    const el = gitEl('section', 'gd-commit');
    el.setAttribute('aria-label', 'Commit');
    const text = gitEl('textarea', 'gd-commit-text');
    text.id = 'git-commit-text';
    text.rows = 3;
    text.placeholder = 'Message';
    text.setAttribute('aria-label', 'Commit message');
    text.setAttribute('aria-describedby', 'git-commit-long git-commit-why');
    text.setAttribute('aria-keyshortcuts', 'Control+Enter');
    text.spellcheck = true;
    const long = gitEl('div', 'gd-commit-long');
    long.id = 'git-commit-long';
    const row = gitEl('div', 'gd-commit-row');
    const button = gitButton('gd-btn gd-stage-btn gd-commit-btn', 'Commit');
    button.id = 'git-commit-btn';
    button.setAttribute('aria-describedby', 'git-commit-why');
    const stop = gitButton('gd-btn', 'Stop', 'End the hooks that run, and commit nothing');
    stop.id = 'git-commit-stop';
    const why = gitEl('span', 'gd-commit-why');
    why.id = 'git-commit-why';
    why.setAttribute('role', 'status');
    row.append(button, stop, why);
    const amend = gitEl('label', 'gd-commit-amend');
    const box = gitEl('input');
    box.type = 'checkbox';
    box.id = 'git-commit-amend';
    amend.append(box, gitEl('span', '', 'Amend the last commit'));
    const sessions = gitEl('div', 'gd-commit-sessions');
    const said = gitEl('div', 'gd-commit-said');
    said.setAttribute('role', 'status');
    const failed = gitEl('div', 'gd-commit-failed');
    const failedWhy = gitEl('div', 'gd-commit-failed-why');
    failedWhy.setAttribute('role', 'alert');
    const output = gitEl('pre', 'gd-commit-output');
    output.tabIndex = 0;
    output.setAttribute('role', 'group');
    output.setAttribute('aria-label', 'What Git and the hooks printed');
    const close = gitButton('gd-btn', 'Close');
    close.setAttribute('aria-label', 'Close the message about the commit');
    failed.append(failedWhy, output, close);
    el.append(said, failed, sessions, text, long, amend, row);

    text.oninput = () => {
      const { state } = shown;
      if (amending(state)) state.draft.amend.text = text.value; else state.draft.text = text.value;
      keep(state);
      paint();
    };
    text.onkeydown = (e) => {
      if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.isComposing) return;
      e.preventDefault();
      if (!e.repeat) commit();
    };
    button.onclick = () => commit();
    stop.onclick = () => { window.api.projectGitCommitStop(shown.project.id, shown.repo.path).catch(() => {}); text.focus(); };
    close.onclick = () => { shown.state.failed = null; text.focus(); paint(); };
    box.onchange = () => {
      const { state } = shown;
      const { id, message } = state.last;
      if (state.draft.amend?.id === id) state.draft.amend.on = box.checked;
      else state.draft.amend = { id, text: message, was: message, on: box.checked };
      // As it was, and not chosen: nothing to keep.
      if (!box.checked && state.draft.amend.text === message) state.draft.amend = null;
      keep(state);
      paint();
    };
    return { el, text, long, button, stop, why, amend, box, sessions, said, failed, failedWhy, output };
  }

  const setText = (el, text) => { if (el.textContent !== text) el.textContent = text; };

  function paint() {
    if (!shown) return;
    const { state, repo, listed } = shown;
    const p = parts;
    const amend = amending(state);
    const message = messageOf(state);
    if (p.text.value !== message) p.text.value = message;
    p.text.readOnly = state.busy;
    const long = gitSubjectText(message);
    setText(p.long, long);
    p.long.hidden = !long;
    p.amend.hidden = !state.last || state.last.shared || (!!repo.operation && repo.operation !== 'bisect');
    p.amend.title = state.last ? `${state.last.short} ${state.last.subject}\nNo remote branch has it yet` : '';
    p.box.checked = !!amend;
    p.box.disabled = state.busy;

    const staged = gitStaged(repo.changes).length;
    const blocked = gitCommitBlocked(repo, { busy: state.busy, amend, message });
    const hidden = staged - listed;
    const what = staged ? `${gitFilesText(staged)} staged${hidden > 0 ? `, ${hidden} of them not in this list` : ''}` : amend ? 'Only the message changes' : '';
    p.button.setAttribute('aria-disabled', String(!!blocked));
    p.button.title = blocked ? `${blocked}.` : 'Commit what is staged, with the hooks of this repository, as “git commit” does (Ctrl+Enter)';
    setText(p.button, state.busy ? 'Committing…' : amend ? 'Amend' : 'Commit');
    if (!state.busy && document.activeElement === p.stop) p.text.focus({ preventScroll: true }); // hidden, it would drop the keyboard
    p.stop.hidden = !state.busy;
    setText(p.why, state.busy ? 'The hooks of this repository may take a while' : [what, blocked].filter(Boolean).join('. '));

    paintSessions();
    const { made, failed, note } = state;
    setText(p.said, made ? [`${made.amended ? 'Amended' : 'Committed'}${made.short ? ` ${made.short}` : ''} ${made.subject}`,
      made.differs.length ? `\nOther than it was staged: ${gitNamesText(made.differs)}\nA hook, or another Git command, changed it meanwhile.` : ''].join('') : note);
    p.said.hidden = !made && !note;
    p.failed.hidden = !failed;
    // Nothing has changed: then only the last commit can be changed, and that is one line.
    const isRest = !repo.changes.length && !message && !amend && !state.busy && !made && !failed && !note && !p.el.contains(document.activeElement);
    p.el.classList.toggle('gd-commit--rest', isRest);
    setText(p.failedWhy, failed?.why || '');
    p.output.hidden = !failed?.output;
    if (p.output.textContent !== (failed?.output || '')) {
      p.output.textContent = failed?.output || '';
      p.output.scrollTop = p.output.scrollHeight; // the reason is mostly the last thing said
    }
  }

  function paintSessions() {
    const ids = [...sessionMap.values()].filter((session) => session.type !== 'terminal' && gitWorksIn(shown.repo.root, session.projectPath)
      && ['running', 'long'].includes(stateForId(session.sessionId).state)).map((session) => session.sessionId);
    const text = gitSessionsText(ids.map(sessionFilesName));
    setText(parts.sessions, text);
    parts.sessions.title = text; // it has one line
    parts.sessions.hidden = !text;
  }

  // --- What main knows ---

  const lastKey = ({ head, ahead }) => `${head} ${ahead}`;
  /** When the commit to amend is not the last one any more, or was pushed. What was written for it is not lost. */
  function dropOldAmend({ draft, last }) {
    if (!draft.amend || (draft.amend.id === last?.id && !last.shared)) return false;
    if (draft.amend.on && draft.amend.text !== draft.amend.was) draft.text = [draft.text.trimEnd(), draft.amend.text].filter(Boolean).join('\n\n');
    draft.amend = null;
    return true;
  }

  /** The last commit, asked for when it is another one, or was pushed. */
  async function askLast({ project, repo, state }) {
    const now = lastKey(repo);
    if (state.asked === now) return;
    state.asked = now;
    const answer = await window.api.projectGitLastCommit(project.id, repo.path).catch(() => null);
    if (state.asked !== now) return;
    const isKnown = !!answer && !answer.error;
    if (isKnown || !state.draft?.amend) state.last = answer?.commit || null; // an amend stays one while git gives no answer
    if (!isKnown || !state.last) state.asked = ''; // before the first commit, or no answer: the next look asks again
    if (answer && !answer.error && dropOldAmend(state)) keep(state);
    if (shown?.state === state) paint();
  }

  /** Takes away what was said, after a while. */
  function sayFor(state) {
    clearTimeout(state.timer);
    state.timer = setTimeout(() => { state.made = null; state.note = ''; if (shown?.state === state) paint(); }, GIT_MADE_MS);
  }

  const stagedNow = (changes) => JSON.stringify(gitStaged(changes).map(({ path, code, inIndex }) => [path, code[0], inIndex]));

  async function commit() {
    const { project, repo, state } = shown;
    const amend = amending(state);
    const message = messageOf(state);
    const blocked = gitCommitBlocked(repo, { busy: state.busy, amend, message });
    if (blocked) {
      // Said again to a screen reader, also when it is the same.
      parts.why.textContent = '';
      requestAnimationFrame(paint);
      return;
    }
    const seen = gitStaged(repo.changes).map(({ path, code, oldPath, inIndex }) => ({ path, code, oldPath, inIndex }));
    const kept = keptText(state.root);
    clearTimeout(state.timer);
    Object.assign(state, { busy: true, made: null, failed: null, note: '' });
    paint();
    let answer;
    try { answer = await window.api.projectGitCommit(project.id, repo.path, { message, amend: amend?.id || null, seen, branch: repo.branch }); } catch (err) { answer = { error: err?.message }; }
    state.busy = false;
    state.asked = '';
    // Another window does not know of the commit, and what was written there meanwhile is newer.
    if (keptText(state.root) !== kept) state.draft = readDraft(state.root);
    if (answer?.made) {
      state.made = { ...answer.made, amended: !!amend };
      const { draft } = state;
      if (amend) { if (draft.amend?.text === message) draft.amend = null; } else if (draft.text === message) draft.text = '';
      // It came with the answer, so that nobody has to ask for it when the box is drawn.
      state.last = answer.last || null;
      if (answer.last && answer.state) {
        state.asked = lastKey(answer.state);
        dropOldAmend(state);
      }
      keep(state);
      // What a hook changed stays until the next commit.
      if (!answer.made.differs.length) sayFor(state);
    }
    if (answer?.stale) state.failed = { why: 'What is staged, or the branch, is not what was on screen any more, so nothing was committed. The list is new now: look at it, then commit again.', output: '', about: stagedNow(answer.changes) };
    else if (answer?.failed) state.failed = answer.failed;
    else if (!answer?.made) state.failed = { why: answer?.error || 'Git gave no answer.', output: '' };
    if (shown?.state === state) paint();
    // Without a list after a commit the page reads it.
    if (answer?.changes || answer?.made || answer?.failed) showGitChanges(project, repo.path, answer.changes || repo.changes, answer.state);
  }

  addEventListener('storage', ({ key }) => {
    const root = key?.startsWith(GIT_COMMIT_KEY) && key.slice(GIT_COMMIT_KEY.length);
    const state = root && states.get(root);
    if (!state || state.busy) return;
    state.draft = readDraft(root); // written in another window
    if (shown?.state === state) paint();
  });

  return {
    place(slot, project, repo, listed = gitStaged(repo.changes).length) {
      parts ||= build();
      shown = { project, repo, listed, state: stateOf(repo.root) };
      if (parts.el.parentElement !== slot) {
        const back = parts.el.contains(document.activeElement) ? document.activeElement : null;
        slot.append(parts.el);
        back?.focus({ preventScroll: true });
      }
      const { state } = shown;
      // Other files are staged now: what was said of the earlier ones is over.
      if (state.failed?.about && state.failed.about !== stagedNow(repo.changes)) state.failed = null;
      paint();
      askLast(shown);
    },
    say(root, text) {
      const state = stateOf(root);
      Object.assign(state, { note: text, made: null });
      sayFor(state);
      if (shown?.state === state) paint();
    },
    sessionsChanged() { if (shown && parts.el.isConnected) paintSessions(); },
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = { gitCommit, gitSubjectText, gitCommitBlocked, gitWorksIn, gitSessionsText };
