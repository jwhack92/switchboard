// work-text.js: the words of the page "Work of this session" (work-page.js), and the
// same page as short Markdown. Nothing here touches the page.
//
// Names, subjects and paths come from transcripts and repositories. The page only sets
// them as text; in the Markdown a path stands in backticks.

(function () {
  'use strict';

  const count = (n, one, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
  const line = (text) => String(text ?? '').replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim();
  const baseName = (name) => String(name).split(/[\\/]/).filter(Boolean).pop() || String(name);

  /** [name, folder] of a path as git writes it. A repository inside this one ends in "/". */
  function placeOf(name) {
    const at = name.replace(/\/$/, '').lastIndexOf('/');
    return [name.slice(at + 1), name.slice(0, Math.max(0, at))];
  }

  function workLength(ms) {
    const minutes = Math.round(ms / 60000);
    if (minutes < 1) return 'less than a minute';
    return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
  }

  /** "worked 2 h 5 min, 9:12 AM to 3:40 PM" with the days when it is not all one. */
  function workedText(spans, language) {
    if (!spans?.length) return '';
    const [from, to] = [new Date(spans[0][0]), new Date(spans.at(-1)[1])];
    const time = (date) => date.toLocaleTimeString(language, { hour: 'numeric', minute: '2-digit' });
    const day = (date) => date.toLocaleDateString(language, { month: 'short', day: 'numeric' });
    const length = `worked ${workLength(spans.reduce((sum, [a, b]) => sum + b - a, 0))}`;
    return day(from) === day(to) ? `${length}, ${day(from)} ${time(from)} to ${time(to)}` : `${length}, ${day(from)} ${time(from)} to ${day(to)} ${time(to)}`;
  }

  /**
   * The answers for several worktrees of one repository: a commit, and a branch that is not merged,
   * stands with the worktree that has it checked out, or with the first of them.
   */
  function withoutTwice(answers) {
    const keyOf = (answer, one) => `${answer.common}\n${one.hash}`;
    const onHead = new Set(answers.flatMap((answer) => (answer?.commits || []).filter((commit) => commit.onHead).map((commit) => keyOf(answer, commit))));
    const seen = new Set();
    const branches = new Set();
    const repositories = new Set();
    const first = (set, key) => !set.has(key) && !!set.add(key);
    return answers.map((answer) => (!answer?.commits ? answer : {
      ...answer,
      commits: answer.commits.filter((commit) => (commit.onHead || !onHead.has(keyOf(answer, commit))) && first(seen, keyOf(answer, commit))),
      branches: answer.branches.filter((branch) => first(branches, `${answer.common}\n${branch.name}`)),
      // All worktrees of a repository have the same stashes and the same commits of others.
      ...(first(repositories, answer.common) ? {} : { stashes: 0, lost: 0, otherCommits: 0 }),
    }));
  }

  /**
   * Whether anything is only on this computer: { state, text, unmerged }.
   *   state  'wait' while an answer is missing, 'only', 'none', or 'unknown' when something cannot be told
   * answers: one for each repository, undefined while it is read, or { error }.
   */
  function onlyHere(facts, answers) {
    if (!facts.transcript) return { state: 'unknown', text: 'What it changed is not known: its transcript is not there.', unmerged: '' };
    if (answers.some((answer) => !answer)) return { state: 'wait', text: 'Looking for work that is only on this computer\u2026', unmerged: '' };
    const read = answers.filter((answer) => !answer.error);
    const sum = (of) => read.reduce((total, answer) => total + of(answer), 0);
    const files = sum((answer) => answer.files.length);
    const commits = sum((answer) => answer.commits.filter((commit) => !commit.pushed).length);
    const branches = sum((answer) => answer.branches.length);
    const stashes = sum((answer) => answer.stashes);
    const ignored = sum((answer) => answer.ignored.length);
    const lost = sum((answer) => answer.lost);
    const elsewhere = read.length ? read[0].elsewhere.filter((hash) => read.every((answer) => answer.elsewhere.includes(hash))).length : answers.length ? 0 : facts.named || 0;
    const parts = [
      files && `${count(files, 'file')} not committed`,
      commits && `${count(commits, 'commit')} not pushed`,
      stashes && count(stashes, 'stash', 'stashes'),
      ignored && `${count(ignored, 'file')} that git ignores`,
      facts.outside.count && `${count(facts.outside.count, 'file')} in no repository`,
    ].filter(Boolean);
    const isPartly = (!!facts.folderState && facts.folderState !== 'ok') || read.length < answers.length || facts.shares > 0 || facts.more > 0 || read.some((answer) => answer.problems.length);
    const unmerged = branches ? `Not merged: ${count(branches, 'branch', 'branches')}` : '';
    if (parts.length) return { state: 'only', text: `Only on this computer: ${parts.join(', ')}${isPartly || lost || elsewhere ? ', and maybe more' : ''}`, unmerged };
    const others = sum((answer) => answer.others), otherCommits = sum((answer) => answer.otherCommits);
    const notKnown = [others && count(others, 'changed file'), otherCommits && `${count(otherCommits, 'commit')} not pushed`].filter(Boolean).join(' and ');
    const but = [
      notKnown && `${notKnown} here ${others + otherCommits === 1 ? 'is' : 'are'} not known to be of it`,
      lost && `${count(lost, 'commit')} of it ${lost === 1 ? 'is' : 'are'} on no branch any more`,
      elsewhere && `${count(elsewhere, 'commit')} it was told of ${elsewhere === 1 ? 'is' : 'are'} not in these repositories`,
    ].filter(Boolean);
    if (but.length) return { state: 'unknown', text: `Nothing found of this session that is only on this computer, but ${but.join(', and ')}${isPartly ? ', and not everything could be looked at' : ''}`, unmerged };
    return isPartly ? { state: 'unknown', text: 'Not everything could be looked at. In the rest, nothing is only on this computer', unmerged }
      : { state: 'none', text: 'Nothing found that is only on this computer', unmerged };
  }

  const placeText = ({ branch, detached }) => (branch ? `on ${branch}` : detached ? 'on no branch' : 'no commit yet');
  const linesText = (file) => (file.added === null || file.added === undefined ? '' : `+${file.added} \u2212${file.removed}`);

  /** What is said about a commit beside its subject. nameOf(session id). */
  function commitNotes(commit, answer, nameOf) {
    return [
      commit.branch ? `on ${commit.branch}` : !commit.onHead && 'on no branch',
      !commit.pushed && (answer.remote ? 'not pushed' : ''),
      commit.maybe?.length && `maybe of ${commit.maybe.map((id) => `\u201c${nameOf(id)}\u201d`).join(' or ')}`,
    ].filter(Boolean);
  }

  /** What else is to be said about a repository, as sentences: [{ text, isBad }]. */
  function repositoryNotes({ stashes, lost, others, otherCommits, problems }) {
    const isAre = (n) => (n === 1 ? 'is' : 'are');
    return [
      stashes && { text: `${count(stashes, 'stash', 'stashes')} ${stashes === 1 ? 'was' : 'were'} made here while it worked.`, isBad: true },
      lost && { text: `${count(lost, 'commit')} of it ${isAre(lost)} on no branch any more: squashed, or left behind. Git deletes such commits after some weeks.`, isBad: true },
      others && { text: `${count(others, 'other file')} ${isAre(others)} not committed here and not known to be of this session. A file that a shell command changed would be among them.` },
      otherCommits && { text: `${count(otherCommits, 'other commit')} from the time it worked ${isAre(otherCommits)} not pushed and not known to be of this session.` },
      ...problems.map((text) => ({ text, isBad: true })),
    ].filter(Boolean);
  }

  function agentsText({ total, failed }) {
    return total ? `${count(total, 'agent')}${failed ? `, ${failed} failed` : ''}` : 'No agents';
  }

  /** Text in backticks, more of them than it has itself. */
  function code(text) {
    const inner = line(text) || ' ';
    const fence = '`'.repeat(Math.max(0, ...(inner.match(/`+/g) || []).map((run) => run.length)) + 1);
    return fence.length > 1 ? `${fence} ${inner} ${fence}` : fence + inner + fence;
  }
  /** Words of others in a line of Markdown: no mark of theirs begins a link, a picture, HTML, a heading or a list. */
  const plain = (text) => line(text).replace(/[\\`*_[\]<>~]|&(?=#?\w+;)/g, '\\$&').replace(/^[#+=-]|(?<=^\d{1,9})[.)]/, '\\$&');

  const MARKDOWN_ROWS = 20;
  function rows(list, make) {
    const lines = list.slice(0, MARKDOWN_ROWS).map((one) => `- ${make(one)}`);
    if (list.length > MARKDOWN_ROWS) lines.push(`- and ${(list.length - MARKDOWN_ROWS).toLocaleString('en-US')} more`);
    return lines;
  }

  /** The page as Markdown. place: the branch of its own folder, or null. */
  function workMarkdown({ name, facts, answers, place = null, nameOf, language }) {
    const only = onlyHere(facts, answers);
    const top = [facts.folder && `${code(facts.folder)}${place ? ` ${plain(placeText(place))}` : ''}`, workedText(facts.spans, language)].filter(Boolean);
    const parts = [[`## ${plain(name)}`], [top.join(', '), `**${only.text}**${only.unmerged ? `. ${only.unmerged}` : ''}`].filter(Boolean)];
    answers.forEach((answer, i) => {
      const root = facts.repos[i];
      if (answer?.error) { parts.push([`### ${plain(baseName(root))}`, '', `${code(root)} could not be read: ${plain(answer.error)}`]); return; }
      const notes = answer ? repositoryNotes(answer) : [];
      if (!answer || !(answer.commits.length || answer.files.length || answer.ignored.length || answer.branches.length || notes.length)) return;
      parts.push([`### ${plain(baseName(root))}, ${plain(placeText(answer))}`]);
      if (answer.commits.length) {
        parts.push([`${count(answer.commits.length, 'commit')}${answer.remote ? '' : ' (this repository has no remote)'}:`, '',
          ...rows(answer.commits, (commit) => [`${code(commit.short)} ${plain(commit.subject)}`, ...commitNotes(commit, answer, nameOf).map(plain)].join(', '))]);
      }
      if (answer.files.length) parts.push(['Not committed:', '', ...rows(answer.files, (file) => `${code(file.path)} ${linesText(file) || file.status}`)]);
      if (answer.ignored.length) parts.push(['Ignored by git, so never committed:', '', ...rows(answer.ignored, code)]);
      if (answer.branches.length) parts.push([`Not merged into ${plain(answer.base)}:`, '', ...rows(answer.branches, (branch) => `${code(branch.name)}, ${count(branch.ahead, 'commit')}`)]);
      if (notes.length) parts.push([notes.map((note) => plain(note.text)).join('\n\n')]);
    });
    if (facts.outside?.count) parts.push(['### In no repository', '', ...rows(facts.outside.paths, code)]);
    if (facts.pulls?.length) parts.push(['### Pull requests', '', ...rows(facts.pulls, (pull) => `[${plain(pull.repo)} #${pull.number}](${pull.url})`)]);
    if (facts.tasks?.open.length) parts.push(['### Open tasks', '', ...rows(facts.tasks.open, (task) => `[ ] ${plain(task.text)}${task.state === 'in_progress' ? ' (in work)' : ''}`)]);
    if (facts.agents?.total) parts.push([`${agentsText(facts.agents)}.`]);
    if (facts.said) parts.push(['### Said last', '', `> ${plain(facts.said)}`]);
    return parts.map((part) => part.join('\n')).join('\n\n') + '\n';
  }

  const api = { count, baseName, placeOf, workLength, workedText, withoutTwice, onlyHere, placeText, linesText, commitNotes, repositoryNotes, agentsText, workMarkdown };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.WorkText = api;
})();
