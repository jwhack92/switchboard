// git-stage.js: "Stage" and "Unstage" in the Changes view (git-changes-view.js):
// for the file of a header, and for all files that are listed.
//
//   gitCanStage(change), gitCanUnstage(change)
//   createGitStage({ ask, listed, done })
//     .el          the line above the list: how many are staged, and both buttons for all
//     .buttons(change)   those of a header
//     .toggle(change)    what the key S does
//
// Main does it (git-stage.js in the root) and answers with the new list, which is
// on screen at once. No commit, no push.

/** Something of it is not staged. Not a conflict (to stage it says it is solved), and no repository inside this one. */
const gitCanStage = (change) => change.status !== 'conflicted' && change.worktreeStatus !== ' ' && !change.path.endsWith('/');
const gitCanUnstage = (change) => change.status !== 'conflicted' && change.indexStatus !== ' ' && change.indexStatus !== '?';

/**
 * ask(paths, on)  promise of { changes } or { error }
 * listed()        the changes that are listed
 * done(changes, text)   the new list; text: what was done, for screen readers
 */
function createGitStage({ ask, listed, done }) {
  let busy = false;
  const shown = new Set(); // the buttons of the headers: { change, stage, unstage }

  const button = (text, title, act) => {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'gd-btn gd-stage-btn';
    el.textContent = text;
    el.title = title;
    // aria-disabled and not disabled: a button that is disabled loses the keyboard.
    el.onclick = () => { if (el.getAttribute('aria-disabled') !== 'true') act(); };
    return el;
  };
  const enable = (el, on) => el.setAttribute('aria-disabled', String(!on));

  const el = document.createElement('div');
  el.className = 'gd-stage';
  const count = document.createElement('span');
  count.className = 'gd-stage-count';
  const all = button('Stage all', 'Stage all files of this list, as “git add” does', () => run(listed().filter(gitCanStage), true));
  const none = button('Unstage all', 'Take all files of this list out of the index. The files stay as they are', () => run(listed().filter(gitCanUnstage), false));
  el.append(count, all, none);

  async function run(changes, on) {
    if (busy || !changes.length) return;
    busy = true;
    paintAll();
    let answer;
    try { answer = await ask(changes.map(change => change.path), on); } catch (err) { answer = { error: err?.message }; }
    busy = false;
    const what = changes.length === 1 ? changes[0].path : `${changes.length} files`;
    if (answer?.changes) await done(answer.changes, `${on ? 'Staged' : 'Unstaged'}: ${what}`);
    paintAll();
    if (!answer?.changes) await alertDialog(answer?.error || 'Git gave no answer.', { title: on ? 'Not staged' : 'Not unstaged' });
  }

  function paintAll() {
    const changes = listed();
    const staged = changes.filter(gitCanUnstage).length;
    count.textContent = `${staged} of ${changes.length} staged`;
    enable(all, !busy && changes.some(gitCanStage));
    enable(none, !busy && staged > 0);
    for (const one of shown) paintOne(one);
  }

  function paintOne({ stage, unstage, change }) {
    const [canStage, canUnstage] = [gitCanStage(change), gitCanUnstage(change)];
    const held = document.activeElement;
    stage.hidden = !canStage;
    unstage.hidden = !canUnstage;
    stage.textContent = canUnstage ? 'Stage the rest' : 'Stage';
    stage.setAttribute('aria-label', `${stage.textContent}: ${change.path}`);
    unstage.setAttribute('aria-label', `Unstage: ${change.path}`);
    enable(stage, !busy);
    enable(unstage, !busy);
    // The one that was pressed is gone, and the other has its place.
    if (held === stage && !canStage) unstage.focus({ preventScroll: true });
    if (held === unstage && !canUnstage) stage.focus({ preventScroll: true });
  }

  return {
    el,
    paintAll,
    /** The two buttons of one file. The same ones for as long as its header lives. */
    buttons(change) {
      const one = {
        change,
        stage: button('Stage', 'Stage this file, as “git add” does (S)', () => run([one.change], true)),
        unstage: button('Unstage', 'Take this file out of the index. The file stays as it is (S)', () => run([one.change], false)),
        paint(now) { one.change = now; paintOne(one); },
        forget() { shown.delete(one); },
      };
      shown.add(one);
      return one;
    },
    toggle(change) {
      if (gitCanStage(change)) return run([change], true);
      return gitCanUnstage(change) ? run([change], false) : undefined;
    },
  };
}

if (typeof module !== 'undefined' && module.exports) module.exports = { gitCanStage, gitCanUnstage, createGitStage };
