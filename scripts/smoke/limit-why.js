'use strict';

// "What used my limit" in Plan usage, a set of its own with `--all`. Alone: npm run smoke -- --limit-why
// Sessions of three days, and a service that says in the last hour that the limit of the week went up
// by 9 points: 6 of them are the session with many agents, 3 were used somewhere else. The service is
// a function inside the main process; nothing goes over the network.

const fs = require('fs');
const path = require('path');
const { App, waitFor } = require('./app');
const { openOlder, createChecks } = require('./checks');
const { encodeProjectPath } = require('../../encode-project-path');

const MIN = 60000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const idOf = (n) => `${String(n).padStart(8, '0')}-0000-4000-8000-0000000000aa`;
const TITLES = ['Move the test suite to the new runner', 'Repair the login on small screens', 'Write the release notes', 'Find the slow query of the report page',
  'Rename the settings of the importer', 'Look at the failing build', 'Translate the help texts into plain words', 'Clean up the old migration scripts',
  'Draw the map of the harbor', 'Answer the review of the lamp room', 'Sort the pictures by date', 'Make the search forgive a typing mistake'];
const BUSY = 0;             // of TITLES: the one with the agents
const TOKENS = 200000;      // read from the cache by each answer; 25 answers are a point of the limit
const ANSWERS = 25;

/** The hours of work before the last one: [hours ago, points]. Two days with a night between, and today. */
const WORK = [...[58, 57, 56, 55, 54, 53, 52, 51], ...[34, 33, 32, 31, 30, 29, 28, 27], ...[6, 5, 4, 3, 2]].map((ago, i) => [ago, i % 3 ? 2 : 1]);

function fill(run) {
  const now = Date.now();
  const { projects, answer, write } = writer(run);
  WORK.forEach(([ago, points], hour) => {
    for (let i = 0; i < points * ANSWERS; i++) {
      const n = (hour * 5 + (i % 4) * (1 + (hour % 3))) % TITLES.length;
      answer(n, now - ago * HOUR + ((i + 0.5) / (points * ANSWERS)) * HOUR);
    }
  });
  for (let i = 0; i < 6 * ANSWERS; i++) {
    const at = now - 45 * MIN + (i / (6 * ANSWERS)) * 38 * MIN;
    if (i % 6 === 0) answer(3, at);
    else answer(BUSY, at, i % 6 === 1 ? null : i % 2 ? `agent-a${i % 9}` : `workflows/wf_1/agent-b${i % 7}`);
  }
  fs.mkdirSync(projects, { recursive: true });
  write();
}

/** Collects the lines of the invented transcripts. */
function writer(run) {
  const files = new Map();
  const projects = path.join(run.home, '.claude', 'projects');
  let count = 0;
  const cwdOf = (n) => (n % 3 ? run.harbor : run.lighthouse);
  function answer(n, atMs, agent = null) {
    const cwd = cwdOf(n), sessionId = idOf(n);
    const folder = path.join(projects, encodeProjectPath(cwd));
    const file = agent ? path.join(folder, sessionId, 'subagents', `${agent}.jsonl`) : path.join(folder, `${sessionId}.jsonl`);
    const more = { sessionId, cwd, timestamp: new Date(atMs).toISOString(), ...(agent && { isSidechain: true, agentId: path.basename(agent).slice(6) }) };
    if (!files.has(file)) {
      files.set(file, { lastMs: 0, lines: [{ type: 'user', uuid: `u${++count}`, ...more, message: { role: 'user', content: TITLES[n] } }, ...(agent ? [] : [{ type: 'ai-title', sessionId, aiTitle: TITLES[n] }])] });
    }
    const one = files.get(file);
    one.lastMs = Math.max(one.lastMs, atMs);
    one.lines.push({ type: 'assistant', uuid: `a${++count}`, ...more, requestId: `req_${count}`, message: { id: `msg_limit_${count}`, role: 'assistant', model: 'claude-opus-5-5', stop_reason: 'end_turn',
      content: [{ type: 'text', text: 'Done.' }], usage: { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: TOKENS } } });
  }
  function write() {
    for (const [file, { lines, lastMs }] of files) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, lines.map((line) => JSON.stringify(line)).join('\n') + '\n');
      fs.utimesSync(file, new Date(lastMs), new Date(lastMs));
    }
  }
  return { projects, answer, write };
}

/** What the service said, and when: [atMs, percent]. Nobody asked before the first of them, so the week begins with a gap. */
function readings(now) {
  const all = [];
  let percent = 4;
  const say = (atMs) => all.push([atMs, percent]);
  say(now - 59 * HOUR);
  for (const [ago, points] of WORK) {
    for (let at = 10; at <= 60; at += 10) {
      if (at === 30 && points === 2) percent += 1;
      if (at === 60) percent += 1;
      say(now - ago * HOUR + at * MIN);
    }
    if (ago === 51) for (let at = 50; at > 34; at -= 0.2) say(now - at * HOUR);
  }
  for (let at = 60; at > 45; at -= 5) say(now - at * MIN);
  const before = percent;
  [0, 1, 2, 3, 4, 4, 7, 9].forEach((more, i) => { percent = before + more; say(now - 40 * MIN + i * 5 * MIN); });
  return all;
}

async function runChecks(run, out, results) {
  let app = null, page = null, main = null;
  const { check } = createChecks({ run, out, results, on: () => ({ app, page }) });
  const shot = (name) => page.screenshot(path.join(out, `limit-${name}.png`));
  const text = (selector) => page.eval(`document.querySelector(${JSON.stringify(selector)})?.innerText || ''`);
  const rows = () => page.eval(`[...document.querySelectorAll('.pu-row')].map((row) => row.innerText.replace(/\\s*\\n\\s*/g, ' | '))`);
  const note = `document.getElementById('status-bar-note')?.innerText || ''`;
  const now = Date.now();

  await check('a limit that rises fast is told in the status bar, with the session it most likely was', async () => {
    app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log'), inspect: true });
    [page] = await app.windows(1);
    await openOlder(page);
    await page.eval(`window.api.mergeSetting('global', { planNotice: false })`); // its line would lie over this one
    main = await app.main();
    await main.eval(`(() => {
      const source = process.mainModule.require('./usage-source');
      const service = globalThis.smokeUsage = { at: 0, week: 0 };
      const body = () => ({ five_hour: { utilization: 22, resets_at: ${JSON.stringify(new Date(now + 3 * HOUR).toISOString())} }, seven_day: { utilization: service.week, resets_at: ${JSON.stringify(new Date(now + 4 * DAY).toISOString())} },
        limits: [{ kind: 'weekly_scoped', percent: Math.floor(service.week / 2), resets_at: ${JSON.stringify(new Date(now + 4 * DAY).toISOString())}, scope: { model: { display_name: 'Opus' } } }], extra_usage: { is_enabled: false } });
      source.init({ log: console, now: () => service.at, getCredentials: () => ({ accessToken: 'invented' }), fetchImpl: async () => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => body() }) });
      service.read = (at, week) => { Object.assign(service, { at, week }); source.reset(); };
    })()`);
    await waitFor('the store to be open', () => page.eval(`window.api.getTokenStatsSummary({ opened: true }).then((answer) => answer.scan.state === 'ok')`), 15000);
    await waitFor('the tokens to be counted', () => page.eval(`window.api.planUseSessions('hour', 'week').then((answer) => answer.sessions?.length === 2)`), 40000);
    for (const [at, percent] of readings(now)) {
      await main.eval(`globalThis.smokeUsage.read(${at}, ${percent})`);
      await page.eval('window.api.getUsage().then(() => true)');
    }
    await page.eval('refreshQuotaGauge()');
    await page.waitFor('the line', `(${note}).includes('The limit of the week rose')`);
    const said = await page.eval(note);
    if (!/^The limit of the week rose \d points in \d\d minutes, most likely through “Move the test suite to the new runner”\./.test(said)) throw new Error(`it says: ${said}`);
    await shot('note');
  });

  await check('its button shows the sessions of that time, the largest first, and how much came from elsewhere', async () => {
    await page.click('#status-bar-note button', 'Show');
    await page.waitFor('the sessions', `document.querySelectorAll('.pu-row').length >= 2 && /points/.test(document.querySelector('.lw-lines')?.innerText)`);
    const [first] = await rows();
    if (!/^Move the test suite.*\d\d% · about \d points.*lighthouse · Opus 5\.5 · 1\d agents \(1 workflow\), 80% of it/.test(first)) throw new Error(`the first is: ${first}`);
    if (!await page.eval(`!!document.querySelector('.lw-hour[aria-pressed="true"]')`)) throw new Error('no hour is marked');
    await shot('jump');
  });

  await check('a click on the limit shows its week, with the hours, the gap and what is not from this computer', async () => {
    await page.click('[data-key="limit week"]', 'What used it');
    await page.waitFor('the week', `document.querySelectorAll('.lw-hour').length > 70 && document.querySelectorAll('.pu-row').length === 8 && !document.querySelector('.lw-hour[aria-pressed="true"]')`);
    const lines = await text('.lw-lines');
    if (!/The limit of the week went up by .*points in this time\./.test(lines) || !/The history has .*gap.* Switchboard was not running/.test(lines)) throw new Error(`it says: ${lines}`);
    const began = /Since (.+?), when this limit began/.exec(await text('.pu-used'))?.[1];
    const first = await page.eval(`document.querySelector('.lw-hour').getAttribute('aria-label')`);
    if (!began || !first.startsWith(`${began} to `)) throw new Error(`the limit began ${began}, and its first bar is: ${first}`);
    await shot('week');
    await page.click('[data-key="range hour"]', 'Last hour');
    await page.waitFor('the hour', `document.querySelectorAll('.lw-hour').length >= 12 && document.querySelectorAll('.lw-hour').length <= 13 && document.querySelectorAll('.pu-row').length === 2`);
    await page.waitFor('what is not from here', `/Not from this computer: about [2-4] points\\./.test(document.querySelector('.lw-lines').innerText)`);
    await shot('hour');
  });

  await check('an hour is reached and picked with the keyboard, and left again', async () => {
    await page.click('[data-key="range today"]', 'Today');
    await page.click('[data-key="range week"]', 'Week');
    await page.waitFor('the week', `document.querySelectorAll('.lw-hour').length > 70`);
    await page.eval(`document.querySelector('.lw-hour[tabindex="0"]').focus()`);
    for (let i = 0; i < 4; i++) await page.key('ArrowLeft', { keyCode: 37 });
    await page.waitFor('what the hour was', `/ to .*: \\d+% of the use here/.test(document.querySelector('.lw-say').textContent)`);
    const at = await page.eval('document.activeElement.dataset.key');
    await page.enter();
    await page.waitFor('its sessions, with the keyboard still on the hour', `document.activeElement.dataset.key === ${JSON.stringify(at)} && document.activeElement.getAttribute('aria-pressed') === 'true'
      && document.querySelector('.pu-used').innerText.includes('Show the whole time again') && /points? in this time/.test(document.querySelector('.lw-lines').innerText)`);
    await shot('picked');
    await page.click('[data-key="whole time"]', 'the way back');
    await page.waitFor('the whole week', `!document.querySelector('.lw-hour[aria-pressed="true"]') && document.querySelectorAll('.pu-row').length === 8 && document.activeElement.matches('.lw-hour')`);
  });

  await check('at 800 pixels nothing is cut off', async () => {
    await page.send('Emulation.setDeviceMetricsOverride', { width: 800, height: 700, deviceScaleFactor: 0, mobile: false });
    try {
      const wide = await page.eval(`[document.querySelector('.pu-view').scrollWidth - document.querySelector('.pu-view').clientWidth, document.querySelector('.lw-hours').getBoundingClientRect().width]`);
      if (wide[0] > 0 || wide[1] < 300) throw new Error(`${wide}`);
      await shot('narrow');
    } finally { await page.send('Emulation.clearDeviceMetricsOverride'); }
    main.ws.terminate();
    main = null;
  });
}

module.exports = { projects: { harbor: 'harbor', lighthouse: 'lighthouse' }, fill, runChecks, totalMs: 120000 };
