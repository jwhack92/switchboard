// git-stage.js: "Stage" and "Unstage" in the Changes view (git-changes-view.js):
// for the file of a header, and for all files that are listed.
//
//   gitCanStage(change), gitCanUnstage(change)
//   createGitStage({ ask, listed, seen, done })
//     .el          the line above the list: how many are staged, and both buttons for all
//     .buttons(change)   those of a header
//     .toggle(change)    what the key S does
//     .run(changes, on)  for several, as they are in the list
//
// Main does it (git-stage.js in the root) and answers with the new list, which is
// on screen at once. It is told what was on screen here, and leaves out a file
// that is another one by now.

/** Something of it is not staged. Not a conflict (to stage it says it is solved), and no repository inside this one. */
const gitCanStage = (change) => change.status !== 'conflicted' && change.worktreeStatus !== ' ' && !change.path.endsWith('/');
const gitCanUnstage = (change) => change.status !== 'conflicted' && change.indexStatus !== ' ' && change.indexStatus !== '?';

/** Staged, and not on the disk any more: the index has the only copy of what was staged, and both buttons take it away. */
const gitOnlyInIndex = (change) => change.worktreeStatus === 'D' && !' ?D'.includes(change.indexStatus) && change.status !== 'conflicted';

const gitNamesText = (paths) => paths.slice(0, 5).join('\n') + (paths.length > 5 ? `\nand ${paths.length - 5} more` : '');

/** What was left out, for a dialog: the files of each reason. */
function gitLeftText(left) {
  const reasons = new Map();
  for (const { path, why } of left) reasons.set(why, [...(reasons.get(why) || []), path]);
  return [...reasons].map(([why, paths]) => {
    const names = gitNamesText(paths);
    return paths.length === 1 ? `${names}\n${why[0].toUpperCase()}${why.slice(1)}.` : `${names}\nEach ${why}.`;
  }).join('\n\n');
}

/**
 * ask(files, on)  promise of { changes, left } or { error }
 * listed()        the changes that are listed
 * seen(change)    the stamp of the diff that is on screen for it
 * done(changes, text)   the new list; text: what was done, for screen readers
 */
function createGitStage({ ask, listed, seen = (change) => change.stamp, done }) {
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

  const asSeen = (change, stamp = change.stamp) => ({ path: change.path, code: change.code, oldPath: change.oldPath, stamp, listedAt: change.listedAt });

  async function run(changes, on, files = changes.map(change => asSeen(change))) {
    if (busy || !changes.length) return;
    busy = true;
    paintAll();
    let answer;
    const only = changes.filter(gitOnlyInIndex).map(change => change.path);
    const one = only.length === 1;
    const lost = `${one ? 'The file is' : `${gitNamesText(only)}\n\nThese files are`} deleted on disk: what was staged is the only copy, and is lost.`;
    if (only.length && !await confirmDialog(lost, { title: one ? `Lose the staged text of “${only[0]}”?` : `Lose the staged text of ${only.length} files?`, confirm: on ? 'Stage the deletion' : 'Unstage', danger: true })) {
      busy = false;
      paintAll();
      return;
    }
    try { answer = await ask(files, on); } catch (err) { answer = { error: err?.message }; }
    busy = false;
    const left = answer?.left || [];
    const count = changes.length - left.length;
    const what = changes.length === 1 ? changes[0].path : `${count} ${count === 1 ? 'file' : 'files'}`;
    if (answer?.changes) await done(answer.changes, count > 0 ? `${on ? 'Staged' : 'Unstaged'}: ${what}` : '', answer.state);
    paintAll();
    const not = on ? 'Not staged' : 'Not unstaged';
    const why = answer?.changes ? gitLeftText(left) : answer?.error || 'Git gave no answer.';
    if (why) await alertDialog(why, { title: left.length > 1 ? `${not}: ${left.length} files` : not });
  }

  /** One file, whose diff is on screen: that is what was seen, also when the list is newer. */
  const runOne = (change, on) => run([change], on, [asSeen(change, seen(change))]);

  function paintAll() {
    const changes = listed();
    const staged = changes.filter(gitCanUnstage).length;
    count.textContent = `${staged} of ${changes.length} staged`;
    const can = [[all, changes.some(gitCanStage)], [none, staged > 0]];
    for (const [one, on] of can) enable(one, !busy && on);
    // One that has nothing to do is not there. While git works both stay: the keyboard may be on one.
    if (!busy) {
      const at = [all, none].find((one) => one === document.activeElement);
      for (const [one, on] of can) one.hidden = !on;
      if (at?.hidden) (at === all ? none : all).focus({ preventScroll: true });
    }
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
    run,
    /** The two buttons of one file. The same ones for as long as its header lives. */
    buttons(change) {
      const one = {
        change,
        stage: button('Stage', 'Stage this file, as “git add” does (S)', () => runOne(one.change, true)),
        unstage: button('Unstage', 'Take this file out of the index. The file stays as it is (S)', () => runOne(one.change, false)),
        paint(now) { one.change = now; paintOne(one); },
        forget() { shown.delete(one); },
      };
      shown.add(one);
      return one;
    },
    toggle(change) {
      if (gitCanStage(change)) return runOne(change, true);
      return gitCanUnstage(change) ? runOne(change, false) : undefined;
    },
  };
}

if (typeof module !== 'undefined' && module.exports) module.exports = { gitCanStage, gitCanUnstage, gitLeftText, createGitStage };
