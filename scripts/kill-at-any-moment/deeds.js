'use strict';

// What is done while the app is killed. Each deed:
//
//   name
//   make(ctx)   gets ready and answers { act, after, between, begun }
//     act()          the one thing that is said to be done once its promise is kept. Answers { error } when it is not
//     after(state)   changes a copy of what look() has said before it into what must be there afterwards
//     between(state, before, after)   true for what may be there when it was cut off, beside the two. Only for
//                    what is done in several steps that each leave something whole: one file after the other
//     id, verify(list)   for a message to a session: what is wrong with its list of next messages, by what the program got
//     begun()        true once the disk shows that it writes. The writing is a small part of the time, and a
//                    moment taken at random would seldom be in it: half of the kills wait for this first
//
// ctx: { run, state, no, below(n), one(list), ask(action, ...args), project }. no: another number each time.

const fs = require('fs');
const path = require('path');
const { sumOf } = require('../../replace-in-files-match');
const { encodeProjectPath } = require('../../encode-project-path');
const { makeTranscript } = require('../smoke/transcripts');
const { screenOf } = require('../smoke/checks');
const { IDS } = require('./session');

const COLORS = ['red', 'green', 'blue', 'purple'];
const LARGE = 'large.txt';
const boats = (state) => Object.keys(state.files).filter((name) => name.startsWith('boat-'));
/** As text, with the names of every object in one order. */
const inOrder = (value) => (Array.isArray(value) ? value.map(inOrder) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, inOrder(value[key])])) : value);
const same = (a, b) => JSON.stringify(inOrder(a)) === JSON.stringify(inOrder(b));

/** Several files: each as before or as afterwards, and nothing else is different. */
const eachFileWhole = (state, before, after) => Object.keys({ ...before.files, ...after.files }).every((name) => [before.files[name], after.files[name]].includes(state.files[name]))
  && ['sessions', 'settings', 'prompts', 'schedules', 'order', 'groups', 'next'].every((key) => same(state[key], before[key]));

/** A git that was cut off itself: its own words say so, and what it had committed is there. */
const gitWasCut = (run) => (state, before, after) => eachFileWhole(state, before, after) && [before.git.log, after.git.log].some((log) => same(log, state.git.log));

const session = (change) => async (ctx) => {
  const id = ctx.one(IDS);
  return change(ctx, id, (state) => state.sessions[id]);
};
const isThere = (...parts) => fs.existsSync(path.join(...parts));
const inGit = (run, ...parts) => () => isThere(run.harbor, '.git', ...parts);
const refused = (answer) => (answer?.error || answer?.ok === false ? { error: answer.error || JSON.stringify(answer) } : {});

const changesOf = async ({ ask, project }) => {
  const { repositories, error } = await ask('getProjectGitInfo', project);
  if (error) throw new Error(error);
  return repositories[0].changes;
};
const seenIn = (changes) => changes.map(({ path: name, code, oldPath, inIndex, stamp, listedAt }) => ({ path: name, code, oldPath, inIndex, stamp, listedAt }));

/** A clean folder: what a git left that was killed is taken away, as its user would. */
function tidyRepository(run) {
  for (const lock of ['index.lock', 'HEAD.lock']) fs.rmSync(path.join(run.harbor, '.git', lock), { force: true });
  run.git('reset', '-q', '--hard', 'main');
}

/** So many boats are painted by hand, and not staged. */
function paint({ run, state, no, below }, count) {
  tidyRepository(run);
  const names = boats(state).sort(() => below(3) - 1).slice(0, count);
  for (const name of names) fs.writeFileSync(path.join(run.harbor, name), `The boat is painted, ${no}, ${name}.\n`.repeat(300));
  return names;
}

const DEEDS = {
  rename: session(({ ask, no }, id, of) => ({ act: () => ask('renameSession', id, `Name ${no}`), after: (state) => { of(state).name = `Name ${no}`; } })),
  archive: session(({ ask, state }, id, of) => {
    const archived = !of(state).archived;
    return { act: () => ask('archiveSession', id, archived ? 1 : 0, []), after: (next) => { of(next).archived = archived; } };
  }),
  pin: session(({ ask, state }, id, of) => { const starred = !of(state).starred; return { act: () => ask('toggleStar', id), after: (next) => { of(next).starred = starred; } }; }),
  color: session(({ ask, one }, id, of) => { const color = one(COLORS); return { act: () => ask('setSessionColor', id, color), after: (state) => { of(state).color = color; } }; }),
  labels: session(({ ask, no }, id, of) => ({ act: async () => refused(await ask('setSessionLabels', id, [`label ${no}`, 'tide'])), after: (state) => { of(state).labels = [`label ${no}`, 'tide']; } })),

  star: async ({ ask, run, state }) => {
    const on = !state.stars.includes(run.quay);
    return { act: () => ask('setProjectStar', run.quay, on), after: (next) => { next.stars = on ? [...next.stars, run.quay] : next.stars.filter((one) => one !== run.quay); } };
  },
  order: async ({ ask, state }) => {
    const last = state.order.at(-1), first = state.order[0];
    return { act: () => ask('changeFolderGroups', { type: 'order', path: last, before: first }), after: (next) => { next.order = [last, ...next.order.slice(0, -1)]; } };
  },
  group: async ({ ask, run, state, no }) => {
    const there = state.groups.length > 0;
    if (!there) return { act: () => ask('changeFolderGroups', { type: 'place', folders: [run.pier], group: { name: `Group ${no}` } }), after: (next) => { next.groups = [{ name: `Group ${no}`, folders: [run.pier] }]; } };
    const [{ id }] = await ask('getFolderGroups');
    return { act: () => ask('changeFolderGroups', { type: 'rename', id, name: `Group ${no}` }), after: (next) => { next.groups[0].name = `Group ${no}`; } };
  },
  settings: async ({ ask, no }) => ({
    act: async () => refused(await ask('mergeSetting', 'global', { terminalFontSize: 10 + no % 8, visibleSessionCount: 5 + no % 20 }, [])),
    after: (state) => { Object.assign(state.settings, { terminalFontSize: 10 + no % 8, visibleSessionCount: 5 + no % 20 }); },
  }),
  schedule: async ({ ask, run, no }) => ({
    act: async () => refused(await ask('createSchedule', { name: `Task ${no}`, cwd: run.quay, prompt: 'count the boats', every: 'week', enabled: false })),
    after: (state) => { state.schedules[`Task ${no}`] = { prompt: 'count the boats', enabled: false, every: 'week' }; },
  }),
  prompt: async ({ ask, no }) => ({
    act: async () => refused(await ask('savedPrompts', 'save', { name: `Prompt ${no}`, text: `paint ${no}` })),
    after: (state) => { state.prompts.push(`Prompt ${no}: paint ${no}`); },
  }),
  'prompt deleted, and Undo': async ({ ask, no }) => {
    const text = `Prompt ${no}: gone and back`;
    const { id } = await ask('savedPrompts', 'save', { name: `Prompt ${no}`, text: 'gone and back' });
    return {
      act: async () => { await ask('savedPrompts', 'remove', id); return refused(await ask('savedPrompts', 'restore', id)); },
      after: () => {},
      between: (state, before) => same(state.prompts, before.prompts.filter((one) => one !== text)),
    };
  },
  'next message': async ({ ask, no, one, state }) => {
    const id = one(IDS.slice(1)); // none that runs: there it would be sent
    const [first] = (await ask('nextMessages', 'list', id)).items;
    if (first && state.next[id].length > 3) return { act: async () => refused(await ask('nextMessages', 'remove', id, first.id)), after: (next) => { next.next[id].shift(); } };
    return { act: async () => refused(await ask('nextMessages', 'add', id, `step ${no}`)), after: (next) => { next.next[id].push(`step ${no}`); } };
  },
  'next message sent': async ({ ask, run, no }) => {
    const id = IDS[0], text = `sail ${no}`;
    const { page } = run;
    for (const { id: old } of (await ask('nextMessages', 'list', id)).items) await ask('nextMessages', 'remove', id, old);
    if (!await page.value(`!!sessionSignals.get(${JSON.stringify(id)})?.live`)) {
      await page.eval(`openSession(sessionMap.get(${JSON.stringify(id)})).then(() => 1)`);
      await page.waitFor('the program', `sessionSignals.get(${JSON.stringify(id)})?.live && (${screenOf(id)}).includes('stand-in ready')`, 15000);
      // With its input box, as Claude Code has one: nothing is typed into anything else.
      await page.eval(`window.api.sendInput(${JSON.stringify(id)}, 'box\\r')`);
      await page.waitFor('its input box', `(${screenOf(id)}).includes('\u276f')`, 15000);
    }
    const { itemId } = await ask('nextMessages', 'add', id, text);
    const heard = () => fs.readFileSync(run.heard, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)).filter((one) => one.sessionId === id && one.data).map(({ data }) => data).join('');
    const times = () => heard().replaceAll('\x1b[200~', '').replaceAll('\x1b[201~', '').split(`${text}\r`).length - 1;
    return {
      id,
      act: async () => { const { sent, why, error } = await ask('nextMessages', 'sendNow', id, itemId); return sent ? {} : { error: why || error }; },
      after: (state) => { state.next[id] = []; },
      begun: () => times() > 0, // the Enter is there; whether the app has written that down is the question
      verify: (list) => (times() > 1 ? `the program got it ${times()} times`
        : times() && list.items.some((item) => item.text === text) && !/may have been sent/.test(list.why) ? `the program got it, and the list says only: ${list.why}` : ''),
    };
  },
  'start set': async ({ ask, no, run }) => {
    // One is saved of what is open; without that, by its parts: a set in the store and a session that comes into it.
    const sets = await ask('startSets', 'list');
    const [set] = Array.isArray(sets) ? sets : sets.sets;
    if (!set) throw new Error('there is no set');
    return { act: async () => refused(await ask('startSets', 'add-new', set.id, { projectPath: no % 2 ? run.quay : run.pier })), after: (state) => { state.sets[set.name]++; } };
  },
  bookmark: async ({ ask, no }) => ({
    act: async () => refused(await ask('putBookmark', { messageId: `message-${no}`, sessionId: IDS[0], note: `note ${no}`, text: 'words', at: null })),
    after: (state) => { state.marks[`message-${no}`] = `note ${no}`; },
  }),
  'project deleted, and Undo': async ({ ask, no }) => {
    const made = await ask('createProject', { name: `Yard ${no}` });
    if (made.error) throw new Error(made.error);
    const { id } = made.project;
    return {
      act: async () => { const { undo, error } = await ask('deleteProject', id); return error ? { error } : refused(await ask('undoProjectRemoval', undo)); },
      after: () => {},
    };
  },
  'import of settings': async ({ ask, run, no }) => {
    const file = path.join(run.root, 'carried.json');
    fs.writeFileSync(file, JSON.stringify({
      app: 'Switchboard', kind: 'settings', version: 1, made: new Date().toISOString(), platform: process.platform,
      settings: { visibleSessionCount: 30 + no % 20 }, prompts: [{ name: `Carried ${no}`, text: 'from there' }],
      schedules: [{ name: `Carried task ${no}`, folder: run.quay, prompt: 'count', every: 'hour', atMinute: 0 }],
    }));
    await run.main.value(`killFile = ${JSON.stringify(file)}; 1`);
    const open = await ask('settingsCarry', 'open');
    if (open.error || !open.items) throw new Error(open.error || JSON.stringify(open));
    const folders = Object.fromEntries(open.folders.map((folder) => [folder.path, folder.here]));
    return {
      act: async () => refused(await ask('settingsCarry', 'import', open.token, folders, open.items.map((item) => item.id), open.state)),
      after: (state) => {
        state.settings.visibleSessionCount = 30 + no % 20;
        state.prompts.push(`Carried ${no}: from there`);
        state.schedules[`Carried task ${no}`] = { prompt: 'count', enabled: false, every: 'hour' };
      },
    };
  },

  'an edit in the viewer': async ({ ask, run, no, state }) => {
    const file = path.join(run.harbor, LARGE);
    // Nearly as large as one may be that is edited here: the smaller it is, the less can be cut.
    const text = `line of ${no}, which is another one each time\n`.repeat(20000 + (no % 5) * 5000);
    if (!(LARGE in state.files)) fs.writeFileSync(file, 'the first line\n');
    const read = await ask('readFileForPanel', file, {});
    const base = read.content ?? fs.readFileSync(file, 'utf8');
    return {
      act: async () => refused(await ask('saveFileForPanel', file, text, base)), after: (next) => { next.files[LARGE] = text; },
      begun: () => { try { return fs.readdirSync(path.join(run.data, 'unfinished')).length > 0; } catch { return false; } },
    };
  },
  'replace in files': async ({ ask, run, state, no }) => {
    const files = boats(state).filter((name) => state.files[name].includes('boat'));
    // The word that all of them have is another one each time.
    const from = /The (\w+) /.exec(state.files[files[0]])[1], by = `boat${no}`;
    const which = files.filter((name) => state.files[name].includes(from));
    return {
      act: async () => {
        const answer = await ask('replaceInFiles', { id: no, root: run.harbor, words: from, regex: false, matchCase: true, whole: false, by, files: which.map((name) => ({ path: name, sum: sumOf(Buffer.from(state.files[name])) })) });
        return answer.error || answer.files.some((file) => file.state !== 'done') ? { error: answer.error || JSON.stringify(answer.files.filter((file) => file.state !== 'done')) } : {};
      },
      after: (next) => { for (const name of which) next.files[name] = next.files[name].replaceAll(from, by); next.git.status = null; },
      begun: () => fs.readdirSync(run.harbor).some((name) => name.endsWith('.tmp')),
      between: eachFileWhole,
    };
  },

  stage: async (ctx) => {
    const names = paint(ctx, 5);
    const files = seenIn(await changesOf(ctx));
    return {
      act: async () => { const answer = await ctx.ask('projectGitStage', ctx.project, ctx.run.harbor, files, true); return answer.left?.length ? { error: JSON.stringify(answer.left) } : refused(answer); },
      begun: inGit(ctx.run, 'index.lock'),
      after: (state) => { state.git.status = names.map((name) => `M  ${name}`).sort(); },
    };
  },
  commit: async (ctx) => {
    const names = paint(ctx, 5);
    ctx.run.git('add', ...names);
    const seen = seenIn(await changesOf(ctx));
    return {
      act: async () => { const answer = await ctx.ask('projectGitCommit', ctx.project, ctx.run.harbor, { message: `Paint ${ctx.no}`, amend: null, seen }); return answer.made ? {} : { error: JSON.stringify(answer.failed || answer) }; },
      after: (state) => { state.git.status = []; state.git.log.unshift(`Paint ${ctx.no}`); },
      begun: inGit(ctx.run, 'index.lock'),
      between: gitWasCut(ctx.run),
    };
  },
  discard: async (ctx) => {
    const names = paint(ctx, 5);
    const files = seenIn(await changesOf(ctx));
    const texts = names.map((name) => fs.readFileSync(path.join(ctx.run.harbor, name), 'utf8'));
    return {
      act: async () => { const answer = await ctx.ask('projectGitDiscard', ctx.project, ctx.run.harbor, files); return answer.left?.length ? { error: JSON.stringify(answer.left) } : refused(answer); },
      after: (state) => {
        state.git.status = [];
        state.trash = [...state.trash, ...texts].sort();
        for (const name of names) state.files[name] = ctx.run.git('show', `main:${name}`) + '\n';
      },
      begun: inGit(ctx.run, 'switchboard-discarded'),
      // Either it is still there, or the bin has it.
      between: (state, before, after) => eachFileWhole(state, before, after)
        && names.every((name, i) => state.files[name] === texts[i] || state.trash.includes(texts[i])),
    };
  },
  'merge into': async (ctx) => {
    const { run, no } = ctx;
    tidyRepository(run);
    const branch = `work/${no}`, away = path.join(run.root, 'work', `away-${no}`);
    run.git('worktree', 'add', '-q', '-b', branch, away);
    for (let i = 0; i < 30; i++) fs.writeFileSync(path.join(away, `crane-${no}-${i}.txt`), `The crane ${i} of ${no}.\n`.repeat(100));
    run.git('-C', away, 'add', '.');
    run.git('-C', away, 'commit', '-q', '-m', `Raise crane ${no}`);
    run.git('worktree', 'remove', '--force', away);
    const [head, source] = ['main', branch].map((name) => run.git('rev-parse', name));
    return {
      act: async () => {
        const answer = await ctx.ask('gitLand', 'merge', { projectId: ctx.project, folderPath: run.harbor }, { into: 'main', head, sources: [{ branch, head: source, forward: false, message: `Merge ${no}` }] });
        return answer.ok && answer.done?.length ? {} : { error: JSON.stringify(answer) };
      },
      after: (state) => {
        state.git.log.unshift(`Merge ${no}`);
        for (let i = 0; i < 30; i++) state.files[`crane-${no}-${i}.txt`] = `The crane ${i} of ${no}.\n`.repeat(100);
      },
      begun: () => isThere(run.harbor, '.git', 'index.lock') || isThere(run.harbor, `crane-${no}-0.txt`),
      between: gitWasCut(run),
    };
  },
  worktree: async ({ ask, run, no, project }) => {
    const target = path.join(run.root, 'work', `tree-${no}`), name = `tree/${no}`;
    const plan = await ask('gitWorktrees', 'plan', project, run.harbor);
    return {
      act: async () => refused(await ask('gitWorktrees', 'add', project, run.harbor, { name, from: plan.from, target })),
      begun: inGit(run, 'worktrees', `tree-${no}`),
      after: (state) => { state.git.branches = [...state.git.branches, name].sort(); state.git.worktrees = [...state.git.worktrees, `worktree /work/tree-${no}`]; },
    };
  },
  'delete a session': async ({ ask, run, no }) => {
    const id = `d${String(no).padStart(7, '0')}-0000-4000-8000-000000000000`;
    const text = makeTranscript({ sessionId: id, cwd: run.quay, title: `Doomed ${no}`, startMs: Date.now() - 7200000, turns: 2 });
    fs.writeFileSync(path.join(run.home, '.claude', 'projects', encodeProjectPath(run.quay), `${id}.jsonl`), text);
    await run.page.waitFor('the new session in the lists', `window.api.getProjectLists().then((text) => JSON.parse(text).allProjects.some((one) => one.sessions.some((s) => s.sessionId === ${JSON.stringify(id)})))`, 15000);
    await ask('archiveSession', id, 1, []);
    const found = await ask('lookAtSessionToDelete', id);
    if (found.error) throw new Error(found.error);
    return {
      act: async () => refused(await ask('deleteSession', id, found.usedMs)),
      after: (next) => { delete next.sessions[id]; next.trash = [...next.trash, text].sort(); },
    };
  },
};

module.exports = { DEEDS, tidyRepository, same };
