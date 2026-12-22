'use strict';

// --only main: what holds the main process up, part by part, as somebody uses the
// app who has three windows open and sessions at work in all of them. Each part
// is one thing the user does, done a few times. The processor profile of the
// main process says which code ran for 8 ms or more without a break
// (holds.js): typing in every terminal waits for that long.
//
// Every hold is in the file of --json, with the time since its part began.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { sleep } = require('../smoke/app');
const { moreLines, RARE_WORD } = require('./data');
const { holdsOf, groupHolds } = require('./holds');

const HOLD_MS = 8;
const COMMITS = 3000;
const PROJECTS = 8;
const AFTER_MS = 900; // for what follows an action: the watcher waits 500 ms, a page asks for its lists again
const quoted = JSON.stringify;

/** A repository with a long history and a few open changes. fast-import makes it in a moment. */
function makeRepository(dir, env, nowMs) {
  const git = (args, input) => execFileSync('git', args, { cwd: dir, env, input, stdio: ['pipe', 'ignore', 'ignore'] });
  const parts = [];
  for (let i = 1; i <= COMMITS; i++) {
    const when = `Bench <bench@invalid> ${Math.floor(nowMs / 1000) - (COMMITS - i) * 900} +0000`;
    const [subject, text] = [`Move crate ${i}`, `crate ${i}\n`.repeat(20)];
    parts.push(`commit refs/heads/main\nauthor ${when}\ncommitter ${when}\ndata ${subject.length}\n${subject}\n`
      + `M 100644 inline crates/${i % 300}.txt\ndata ${text.length}\n${text}\n`);
  }
  git(['init', '-q', '-b', 'main']);
  git(['fast-import', '--quiet'], parts.join(''));
  git(['reset', '-q', '--hard']);
  for (let i = 0; i < 40; i++) fs.appendFileSync(path.join(dir, 'crates', `${i}.txt`), 'one more line\n');
}

/** The file the Stats page shows, as Claude Code leaves it after a year. */
function writeStatsCache(home, nowMs) {
  const day = (back) => new Date(nowMs - back * 86400000).toISOString().slice(0, 10);
  const days = Array.from({ length: 365 }, (_, i) => day(364 - i));
  fs.writeFileSync(path.join(home, '.claude', 'stats-cache.json'), JSON.stringify({
    version: 1, lastComputedDate: day(1), totalSessions: 2000, totalMessages: 400000, hourCounts: {}, modelUsage: {},
    dailyActivity: days.map((date, i) => ({ date, messageCount: 500 + i, sessionCount: 5, toolCallCount: 200 })),
    dailyModelTokens: days.map((date, i) => ({ date, tokensByModel: { 'claude-invented-1': 100000 + i } })),
  }));
}

function prepareMain(data, run, nowMs) {
  makeRepository(data.transcripts[0].cwd, run.env, nowMs);
  writeStatsCache(run.home, nowMs);
}

/** Runs the parts and notes them in run.parts: [{ part, times, seconds, holds, pauses }]. start: one start of the app. */
async function measureMain({ run, options, data, start, phase }) {
  const parts = run.parts = [];
  let app, page;

  const beginProfile = async () => {
    await app.main.send('Profiler.enable');
    await app.main.send('Profiler.setSamplingInterval', { interval: 250 });
    await app.main.send('Profiler.start');
  };
  async function note(part, times, from) {
    const { profile } = await app.main.send('Profiler.stop', {}, 60000);
    const pauses = (await app.main.value('__bench.pauses')).filter(({ at }) => at >= from).map(({ ms }) => Math.round(ms));
    const holds = holdsOf(profile, { fromMs: HOLD_MS, appDir: run.appDir });
    parts.push({ part, times, seconds: (Date.now() - from) / 1000, holds, pauses });
    if (options.profile) {
      fs.mkdirSync(options.profile, { recursive: true });
      fs.writeFileSync(path.join(options.profile, `${part.replace(/\W+/g, '-')}.cpuprofile`), JSON.stringify(profile));
    }
  }
  /**
   * With 2000 sessions a page drops some hundred thousand elements at every change of the list, and three pages at
   * work do not come to collect them: the computer runs out of memory before the end.
   */
  async function tidyPages() {
    await app.windows((await app.targets()).length); // connects to the new ones
    for (const each of app.pages) await each.send('HeapProfiler.collectGarbage', {}, 60000);
  }

  /** One thing the user does, `times` times. A part that fails is said, and the run goes on. */
  async function part(name, times, body) {
    phase(run, name);
    await tidyPages();
    const from = Date.now();
    await beginProfile();
    let done = 0;
    try {
      for (; done < times; done++) await body(done);
    } catch (err) { console.log(`NOTE ${name}, time ${done + 1}: ${err.message.split('\n')[0]}`); }
    await note(name, Math.max(1, done), from);
  }
  /** Until the app has done nothing much for three seconds. */
  async function quiet(ms) {
    const used = async () => (await app.processes()).reduce((sum, p) => sum + p.cpuSeconds, 0);
    let last = await used();
    let since = Date.now();
    for (const until = Date.now() + ms; Date.now() < until && Date.now() - since < 3000;) {
      await sleep(500);
      const next = await used();
      if (next - last > 0.1) since = Date.now();
      last = next;
    }
  }
  const act = (expression) => page.eval(expression, 30000);
  const tab = async (name) => { await page.click(`.sidebar-tab[data-tab="${name}"]`); await sleep(AFTER_MS); };
  const byRole = (role) => data.transcripts.filter((t) => t.role === role);
  const sessions = byRole('session');

  async function startUp(name, settleMs) {
    phase(run, name);
    app = await start();
    ({ page } = app);
    await app.stopSampling(); // asking four times a second is work of the main process too
    await app.main.value('__bench.tick()');
    const from = app.startedAt;
    await beginProfile();
    await page.eval(`__bench.seen(() => __bench.listed() >= ${options.transcripts}, 60000)`, 61000);
    await sleep(settleMs);
    await note(name, 1, from);
  }

  await startUp('start without a database', 3000);
  const projects = await act(`Promise.all(${quoted(data.transcripts.slice(0, PROJECTS).map((t) => t.cwd))}.map((path, i) =>
    window.api.createProject({ name: 'Bench ' + i, folders: [{ path, mode: 'in-place' }] })))`);
  if (projects.some((p) => p.error)) throw new Error(`no project: ${quoted(projects)}`);
  // The search worker begins 15 s after the start and reads every conversation once.
  await part('the first index of the words', 1, async () => { await sleep(13000); await quiet(60000); });
  await app.quit();
  await startUp('start with a database', 22000); // the token store and the search worker start in this time

  await part('nothing happens', 1, () => sleep(options.idleSeconds * 1000));
  await part('open a window', 2, async () => {
    await act('window.api.newWindow()');
    await sleep(3000);
  });
  await page.value('__bench.openOlder()');
  await part('open a session', sessions.length, async (i) => {
    await page.click(`.session-item[data-session-id="${sessions[i].id}"] ${await page.value('__bench.rowPart()')}`);
    await page.waitFor('its text', `__bench.showsText(${quoted(sessions[i].id)})`, 15000);
    if (i % 4 === 3) await tidyPages();
  });
  await part('the sessions work', 1, () => sleep(options.workSeconds * 1000));
  const big = byRole('big');
  await part('a big transcript grows', 6, async (i) => {
    const transcript = big[i % big.length];
    fs.appendFileSync(transcript.file, moreLines(transcript, `grown ${i}`, Date.now()));
    await sleep(2000);
  });
  await part('search', 4, async (i) => {
    await page.value('clearSearch(); document.getElementById("search-input").focus()');
    await page.send('Input.insertText', { text: [RARE_WORD, 'answer', 'boat', 'crate rope'][i] });
    await sleep(2000);
  });
  await page.value('clearSearch()');
  await part('the page Stats', 3, async () => { await tab('stats'); await sleep(1500); await tab('sessions'); });
  await tab('stats');
  await page.click('.stats-subtab[data-subtab="tokens"]');
  await part('the page Tokens', 4, async () => {
    await tab('sessions');
    await tab('stats');
    await sleep(1000);
  });
  await page.click('.stats-subtab[data-subtab="activity"]');
  await tab('memory');
  await part('the page Agent files', 3, async () => { await tab('sessions'); await tab('memory'); });
  await part('the page Projects', 3, async () => { await tab('projects'); await tab('sessions'); });
  await part('the Git tab of a project', 3, async () => {
    await tab('projects');
    await act(`selectProject(${quoted(projects[0].id || projects[0].project?.id)})`);
    await page.click('.ws-tab[data-tab="git"]');
    await sleep(2000);
    await tab('sessions');
  });
  const source = quoted({ sessionId: data.transcripts[0].id });
  await part('the Git history', 3, async () => {
    const log = await act(`window.api.gitGraphLog(${source}, { limit: 1000 })`);
    if (!log.ok) throw new Error(log.error);
    await act(`window.api.gitGraphCommit(${source}, ${quoted(log.commits[1].hash)})`);
    await sleep(500);
  });
  const older = data.transcripts.filter((t) => !t.role).slice(0, 10);
  await part('archive a session', 10, async (i) => {
    await act(`window.api.archiveSession(${quoted(older[i].id)}, true).then(() => loadProjects())`);
    await sleep(300);
  });
  await part('delete a project', 3, async (i) => {
    const gone = await act(`window.api.deleteProject(${quoted(projects[PROJECTS - 1 - i].id || projects[PROJECTS - 1 - i].project?.id)})`);
    if (gone.error) throw new Error(gone.error);
    await sleep(AFTER_MS);
  });
  await part('delete a transcript', 5, async (i) => {
    fs.unlinkSync(data.transcripts.filter((t) => !t.role).at(-1 - i).file);
    await sleep(1500);
  });
  await part('save the settings', 5, async (i) => {
    await act(`window.api.mergeSetting('global', { terminalFontSize: ${12 + (i % 2)} }).then(() => loadProjects())`);
    await sleep(500);
  });
  // It has three windows and sessions at work: the clean-up ends it.
}

/** For each part: how long it held the main process per time, and by what. */
function formatParts(parts) {
  const lines = [];
  for (const { part, times, seconds, holds, pauses } of parts) {
    const sum = (list) => Math.round(list.reduce((a, b) => a + b, 0));
    lines.push('', `${part}: ${times} x in ${seconds.toFixed(0)} s; ${holds.length} holds of ${HOLD_MS} ms or more, ${sum(holds.map((h) => h.ms))} ms, `
      + `the longest ${sum([Math.max(0, ...holds.map((h) => h.ms))])}; late ticks ${sum(pauses)} ms, the longest ${Math.max(0, ...pauses)}`);
    for (const g of groupHolds(holds).slice(0, 7)) {
      lines.push(`  ${String(sum([g.total])).padStart(6)} ms  ${String(g.count).padStart(4)} x  longest ${String(sum([g.longest])).padStart(5)}  ${g.what}`, `            ${g.self.join(', ')}`);
    }
  }
  return lines;
}

module.exports = { prepareMain, measureMain, formatParts };
