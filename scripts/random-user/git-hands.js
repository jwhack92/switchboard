'use strict';

// What the random user does in the Git tab of a project: stage, commit, amend, discard, look at
// branches and make a pull request, while a session changes files, branches and the index from
// outside. What must hold afterwards whatever was done is in repo.js; what only a step can know,
// that a "No" changed nothing for one, it says itself: { found: [{ rule, text }] }.
//
// fillOrigin gives the repository a place on GitHub that is a folder of this computer, and a
// stand-in for gh that writes down what it is asked for (as scripts/smoke/pull-make.js).

const fs = require('fs');
const path = require('path');
const { encodeProjectPath } = require('../../encode-project-path');
const { sleep } = require('../smoke/app');
const { word, SESSIONS } = require('./steps');

const SSH = path.join(__dirname, '..', '..', 'test-support', 'ssh-standin.sh');
const GUARD_MS = 700; // an answer sooner than this is taken for a slip (dialogs.js)
const GIT_MS = 12000; // beside other copies
const LIST = '#git-changes .git-file-row';

/** git(...args) in the repository. pull: what gh says of a pull request somebody looks at. Not on Windows, where no script is started for gh. */
function fillOrigin(run, git, pull) {
  run.origin = path.join(run.root, 'github', 'acme-harbor.git');
  run.pulls = path.join(run.root, 'github', 'pulls');
  fs.mkdirSync(run.origin, { recursive: true });
  fs.mkdirSync(run.pulls);
  git('init', '-q', '--bare', '-b', 'master', run.origin);
  for (const [key, value] of [['commit.gpgSign', 'false'], ['protocol.allow', 'never'], ['protocol.ssh.allow', 'always'], ['ssh.variant', 'simple'],
    ['core.sshCommand', `SSH_STANDIN_DIR='${path.dirname(run.origin)}' sh '${SSH}'`], ['remote.origin.url', 'git@github.com:acme/harbor.git'],
    ['remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*']]) git('config', key, value);
  git('push', '-q', 'origin', 'master');
  git('remote', 'set-head', 'origin', 'master');
  // A pull request is a file: the branch in its first line, and what gh lists of it in the second.
  fs.writeFileSync(path.join(run.bin, 'gh'), `#!/bin/sh
case "$*" in
  *"--method POST"*)
    head=$(sed -n 's/.*"head":"\\([^"]*\\)".*/\\1/p'); n=$(( 90 + $(ls '${run.pulls}' | wc -l) ))
    printf '%s\\n{"number":%s,"url":"https://github.com/acme/harbor/pull/%s","into":"master","head":"%s"}\\n' "$head" $n $n "$head" > '${run.pulls}'/$n
    echo "{\\"url\\":\\"https://github.com/acme/harbor/pull/$n\\"}";;
  *"--method GET"*)
    out=; for one in '${run.pulls}'/*; do [ -f "$one" ] || continue; { read -r head; read -r line; } < "$one"; case "$*" in *"head=acme:$head "*) out="$out\${out:+,}$line";; esac; done; echo "[$out]";;
  *) cat <<'END'
${JSON.stringify(pull)}
END
  ;;
esac
`, { mode: 0o755 });
}

/** What git says is changed: { path: its two letters }. */
function statusOf(repo) {
  const parts = repo.git('--no-optional-locks', 'status', '--porcelain', '-z', '--untracked-files=all').split('\0').filter(Boolean);
  const all = {};
  for (let i = 0; i < parts.length; i++) { all[parts[i].slice(3)] = parts[i].slice(0, 2); if ('RC'.includes(parts[i][0])) i++; }
  return all;
}

/** For the page: what its Changes view has of this repository, { path: its two letters }, or null while it is not on screen. */
const CHANGES = (project, folder) => `(() => {
  const at = document.querySelector('#git-changes, #git-clean');
  if (!at?.getClientRects().length || selectedProject()?.id !== ${JSON.stringify(project)}) return null;
  const repo = gitTabState(${JSON.stringify(project)}).repositories?.find((one) => one.path === ${JSON.stringify(folder)});
  return repo?.git && at.dataset.repo === repo.path ? Object.fromEntries(repo.changes.map((change) => [change.path, change.code])) : null;
})()`;

/** seen: what a window has, or null. now: what git says. */
function judgeChanges(window, seen, now) {
  if (!seen) return [];
  const say = (all) => Object.keys(all).sort().map((name) => `${all[name]} ${name}`).join(', ') || 'nothing';
  return say(seen) === say(now) ? [] : [{ rule: 'the changes are others', text: `window ${window} lists ${say(seen)}, and git says ${say(now)}` }];
}

function createGitHands({ run, repo, promised, tools }) {
  const { click, clickNth, choose, pick, mouse, isThere, comes, insert, all, button, answerQuestion } = tools;
  const fault = (rule, text) => ({ found: [{ rule, text }] });
  const status = () => statusOf(repo);
  const head = () => repo.git('rev-parse', 'HEAD').trim();
  const branch = () => repo.git('rev-parse', '--abbrev-ref', 'HEAD').trim();
  const stagedNames = () => repo.git('diff', '--cached', '--name-only', '--no-renames', '-z').split('\0').filter(Boolean).sort();
  async function until(ask, ms = GIT_MS) {
    for (const from = Date.now(); Date.now() - from < ms; await sleep(60)) if (await ask()) return true;
    return false;
  }

  /** What Claude does after each change: a line in its transcript, by which the pages read git again. */
  function told(at) {
    const { id, project } = SESSIONS.find((one) => one.project === 'harbor');
    fs.appendFileSync(path.join(run.home, '.claude', 'projects', encodeProjectPath(run[project]), `${id}.jsonl`),
      JSON.stringify({ type: 'user', sessionId: id, cwd: run[project], timestamp: new Date().toISOString(), message: { role: 'user', content: `Change ${at}` } }) + '\n');
  }

  async function onChanges(page) {
    if (await page.value('!!document.querySelector(KEY_LAYERS)')) return false; // a question from before: it is answered first (hands.js)
    if (!await isThere(page, '#git-commit-text')) {
      await page.value(`(clickTab('projects'), selectProject(${JSON.stringify(run.projectId)}, { tab: 'git' }), 1)`);
      if (!await comes(page, '#git-workspace-changes-tab', 40) || !await click(page, '#git-workspace-changes-tab')) return false;
    }
    return comes(page, '#git-commit-text', 80);
  }
  /** The number of files on screen, once the page has read what git says now. */
  const caughtUp = (page) => until(async () => !judgeChanges(0, await page.value(CHANGES(run.projectId, run.harbor)), status()).length, 6000);
  const message = (page) => page.value('document.getElementById("git-commit-text")?.value ?? null');
  async function put(page, text) {
    if (!await click(page, '#git-commit-text')) return false;
    await all(page);
    await insert(page, text);
    return await message(page) === text;
  }

  /** A session writes, makes branches and stashes, or commits. */
  function outside(act, n, at) {
    const file = (name) => path.join(run.harbor, name);
    const tracked = repo.git('ls-files', '-z').split('\0').filter((name) => name && name !== 'README.md' && fs.existsSync(file(name)));
    const text = `The net ${word(at)} is out.\n`;
    if (act === 'change') {
      const name = tracked[n % (tracked.length + 2)];
      if (!name) { fs.mkdirSync(file('nets'), { recursive: true }); fs.writeFileSync(file(n % 2 ? `net ${word(at)}.txt` : `nets/${word(at)}.txt`), text); } else {
        promised.replaced(fs.readFileSync(file(name), 'utf8'));
        fs.writeFileSync(file(name), text);
      }
    } else if (act === 'stash') {
      if (!Object.values(status()).some((code) => !/[?U!]/.test(code))) return false; // nothing that a stash takes
      const id = repo.git('stash', 'create', `Stash ${word(at)}`).trim();
      repo.git('stash', 'store', '-m', `Stash ${word(at)}`, id);
    } else if (act === 'branch') {
      if (repo.look().length) return false;
      const own = [...repo.git('for-each-ref', '--format=%(refname:short)', 'refs/heads/topic').split('\n').filter(Boolean), 'master'];
      // What is changed and would be written over keeps git where it is.
      try { if (own.length > 4 || n % 2) repo.git('switch', '-q', own[n % own.length]); else repo.git('switch', '-q', '-c', `topic/${word(at)}`); } catch { return false; }
    } else {
      fs.writeFileSync(file(`log ${word(at)}.md`), text);
      try { repo.git('add', '--', `log ${word(at)}.md`); repo.git('commit', '-q', '-m', `Log ${word(at)}`, '--', `log ${word(at)}.md`); } catch { return false; }
    }
    told(at);
    return true;
  }

  async function commit(page, { n, end, at }, amend) {
    if (!await onChanges(page) || !await caughtUp(page)) return false;
    if (!amend && !stagedNames().length) {
      if (!await isThere(page, LIST)) return false;
      if (!await button(page, '.gd-stage', 'Stage all') || !await until(() => stagedNames().length > 0)) return false;
      await caughtUp(page);
    }
    if (await page.value('document.getElementById("git-commit-amend")?.checked') !== amend) {
      if (!await isThere(page, '#git-commit-amend') || !await click(page, '#git-commit-amend')) return !amend;
      await sleep(100);
    }
    const text = `${amend ? 'Amend' : 'Commit'} ${word(at)}`;
    if (!await put(page, text)) return false;
    if (end === 'nothing') return true;
    if (end === 'Escape') {
      await page.escape();
      await sleep(100);
      const left = await message(page);
      return left === null || left === text ? true : fault('what was typed is gone', `the message was "${text}", and after Escape it is "${left}"`);
    }
    if (await page.value('document.getElementById("git-commit-amend")?.checked') !== amend) return false; // it went off by itself as it was clicked: there is a newer commit
    const [before, wanted] = [head(), stagedNames()];
    if (await page.value('document.getElementById("git-commit-btn").getAttribute("aria-disabled") === "true"')) return true; // a merge, a conflict: the page says why
    if (amend) repo.amends();
    if (n % 2) await click(page, '#git-commit-btn'); else await page.key('Enter', { keyCode: 13, modifiers: 2 });
    const refused = () => page.value('document.querySelector(".gd-commit-failed")?.getClientRects().length ? document.querySelector(".gd-commit-failed-why").textContent : /^(Commit|Amend)$/.test(document.getElementById("git-commit-btn")?.textContent) && document.getElementById("git-commit-btn").getAttribute("aria-disabled") === "true" ? document.getElementById("git-commit-why").textContent : ""').catch(() => 'the page is gone');
    if (!await until(async () => head() !== before || await refused())) return fault('a commit was not made', `"${text}" was sent, and nothing says why there is no commit`);
    if (head() === before) return (await message(page)) === text ? true : fault('what was typed is gone', `the commit was refused, and the message is "${await message(page)}"`);
    const subject = repo.git('log', '-1', '--format=%s').trim();
    if (subject !== text) return fault('another commit was made', `"${subject}" and not "${text}"`);
    const went = repo.git('show', '--format=', '--name-only', '--no-renames', '-z', 'HEAD').split('\0').filter(Boolean).sort();
    if (!amend && went.join() !== wanted.join()) return fault('other files were committed', `${went.join(', ')} and not ${wanted.join(', ')}`);
    return await until(async () => await message(page) !== text, 6000) ? true : fault('a commit is not said', `"${text}" is made, and still stands in the field`);
  }

  async function discard(page, { act, n, answer }) {
    if (!await onChanges(page) || !await caughtUp(page) || !await isThere(page, LIST)) return false;
    const names = await page.value(`[...document.querySelectorAll('${LIST}')].filter((el) => el.getClientRects().length).map((el) => el._path)`);
    const chosen = act === 'discard' ? [names[n % names.length]] : [...new Set([names[n % names.length], names[(n + 1) % names.length]])];
    const at = async (name) => page.value(`(() => { const el = [...document.querySelectorAll('${LIST}')].find((one) => one._path === ${JSON.stringify(name)}); if (!el) return null; el.scrollIntoView({ block: 'nearest' }); const box = el.getBoundingClientRect(); return { x: box.left + 30, y: box.top + box.height / 2 }; })()`);
    const before = status();
    const texts = chosen.map((name) => { try { return fs.readFileSync(path.join(run.harbor, name), 'utf8'); } catch { return null; } });
    if (act === 'discard') {
      const place = await at(chosen[0]);
      if (!place) return false;
      for (const kind of ['mousePressed', 'mouseReleased']) await mouse(page, kind, place, { button: 'right', clickCount: 1 });
      if (!await pick(page, 'Discard changes')) { await page.escape(); return false; }
    } else {
      for (const name of chosen) {
        const place = await at(name);
        if (!place) return false;
        for (const kind of ['mousePressed', 'mouseReleased']) await mouse(page, kind, place, { button: 'left', clickCount: 1, modifiers: 2 });
      }
      // The list can have been drawn anew under the pointer.
      const picked = await page.value(`[...document.querySelectorAll('${LIST}.picked')].map((el) => el._path)`);
      if (picked.sort().join() !== [...chosen].sort().join()) return false;
      if (!await button(page, '.gd-picked', 'Discard')) return false;
    }
    if (!await comes(page, '.app-dialog', 10)) return true; // a conflict
    if (answer === 'later') return true;
    const question = await page.value('document.querySelector(".app-dialog")?.textContent') || '';
    if (!chosen.every((name) => question.includes(name))) return false; // the click has met another row
    await sleep(GUARD_MS);
    if (answer === 'Enter') await page.enter(); else if (answer === 'yes') await page.sayYes(); else await page.escape();
    if (answer !== 'yes') {
      await sleep(300);
      return JSON.stringify(status()) === JSON.stringify(before) ? true : fault('No does it all the same', `${chosen.join(', ')} was not to be discarded`);
    }
    // Done, or said why not in a dialog. What the files held is in the bin, or still there.
    if (!await until(async () => chosen.every((name) => status()[name] !== before[name]) || await isThere(page, '.app-dialog'))) return fault('nothing was discarded', `${chosen.map((name) => `${name} (${before[name]}, now ${status()[name]})`).join(', ')}, and nothing says why. The question was "${question}"`);
    const kept = promised.texts();
    const lost = chosen.filter((name, i) => texts[i] && !kept.has(texts[i]) && !repo.has(texts[i]));
    return lost.length ? fault('file is lost', `what ${lost.join(', ')} held is not in the bin`) : true;
  }

  const steps = {
    async outside(page, { act, n, at }) { return outside(act, n, at); },

    async gitTab(page, step) {
      const { act, n } = step;
      if (act === 'commit' || act === 'amend') return commit(page, step, act === 'amend');
      if (act === 'discard' || act === 'several') return discard(page, step);
      if (!await onChanges(page)) return false;
      if (act === 'refresh') return press5(page);
      if (act === 'history') return click(page, '#git-workspace-history-tab');
      if (act === 'how') return choose(page, '.gd-bar .gd-more', ['One file', 'All files', 'Inline', 'Side by side', 'Wrap lines', 'By kind', 'By session', 'By folder'][n % 8]);
      if (act === 'all' || act === 'none') return button(page, '.gd-stage', act === 'all' ? 'Stage all' : 'Unstage all');
      if (!await isThere(page, LIST)) return false;
      if (act === 'open') return clickNth(page, LIST, n);
      if (act === 'key') { await clickNth(page, LIST, n); await page.key('s', { code: 'KeyS', keyCode: 83, text: 's' }); return true; }
      const label = act === 'stage' ? 'Stage' : 'Unstage';
      // One file is on screen: another one of the list, if that has nothing to stage.
      return await button(page, '.gd-head', label, n) || (await clickNth(page, LIST, n) && await sleep(150), button(page, '.gd-head', label, n));
    },

    /** "Not merged yet" on the Overview: a branch, and its last commit in the history. */
    async branches(page, { n }) {
      if (await page.value('!!document.querySelector(KEY_LAYERS)')) return false;
      await page.value(`(clickTab('projects'), selectProject(${JSON.stringify(run.projectId)}, { tab: 'overview' }), 1)`);
      if (!await comes(page, '.pb-name', 60)) return false;
      if (n % 5 === 4) return click(page, '.pb-more');
      return await clickNth(page, '.pb-name', n) && comes(page, '#git-workspace-history-tab');
    },

    /** Nothing leaves this computer before the button is pressed, and what was written is there again. */
    async pullMake(page, { act, end, at }) {
      if (!run.origin) return false;
      if (branch() === 'master' && !outside('branch', 0, at)) return false;
      if (repo.git('rev-list', '--count', 'origin/master..HEAD').trim() === '0') outside('commit', 0, at);
      if (!await isThere(page, '.pm-dialog')) {
        if (!await onChanges(page) || !await until(() => isThere(page, '#git-pull-make'), 6000)) return false;
        if (!(await page.value('document.getElementById("git-pull-make").textContent')).startsWith('Make')) return true; // it has one
        if (!await click(page, '#git-pull-make') || !await comes(page, '.pm-dialog')) return false;
      }
      if (!await until(() => page.value('!document.querySelector(".pm-dialog") || !/^Looking/.test(document.querySelector(".pm-dialog .gl-status").textContent)'))) return fault('a pull request is looked at for ever', 'the dialog stays at "Looking"');
      if (!await isThere(page, '.pm-form')) { if (end !== 'nothing') await page.escape(); return true; }
      if (act === 'write') {
        const text = `Pull ${word(at)}`;
        if (!await click(page, '.pm-title')) return false;
        await all(page);
        await insert(page, text);
        await page.escape();
        if (!await until(async () => !await isThere(page, '.pm-dialog'), 3000)) return fault('no way out', 'Escape does not close the pull request');
        if (!await click(page, '#git-pull-make') || !await until(() => isThere(page, '.pm-form'))) return true;
        const now = await page.value('document.querySelector(".pm-title").value');
        return now === text ? true : fault('what was typed is gone', `the title was "${text}", and is "${now}"`);
      }
      if (act === 'make') {
        const name = branch();
        repo.publishes(name);
        if (!await button(page, '.pm-dialog .add-project-actions', 'Push and make') && !await button(page, '.pm-dialog .add-project-actions', 'Make the')) return true;
        if (end === 'click') { await page.escape(); return true; } // while it runs: how far it was is said
        if (!await until(() => page.value('!document.querySelector(".pm-dialog") || /is made|already/.test(document.querySelector(".pm-dialog .gl-status").textContent) || !!document.querySelector(".pm-dialog .gl-problem").textContent'), 20000)) return fault('a pull request is made for ever', 'the dialog says neither that it is made nor why not');
        if (await page.value('/is made/.test(document.querySelector(".pm-dialog .gl-status")?.textContent)') && !repo.atOrigin().has(`refs/heads/${name}`)) return fault('a pull request without its branch', `${name} is not at origin`);
      }
      if (end !== 'nothing') await page.escape();
      return true;
    },
  };
  const press5 = async (page) => { await page.key('F5', { keyCode: 116 }); return true; };
  return steps;
}

module.exports = { createGitHands, fillOrigin, statusOf, judgeChanges, CHANGES };
