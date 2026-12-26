'use strict';

// The Agents page: its list, the conversation that grows, the filters and the
// keyboard, in the real app with invented transcripts beside a session that runs.

const fs = require('fs');
const path = require('path');
const { sleep } = require('./app');
const { shown, choose, hasKeyboard } = require('./checks');
const { encodeProjectPath } = require('../../encode-project-path');

const HOSTILE = '<img src=x onerror="window.smokeHacked=1">';

/** Writes the transcripts of invented agents beside that of a session. Also for pictures and measuring. */
function agentWriter({ home, cwd, session }) {
  const dir = path.join(home, '.claude', 'projects', encodeProjectPath(cwd), session);
  const line = (type, content, ms, more = {}) => JSON.stringify({
    isSidechain: true, sessionId: session, cwd, type, uuid: `${type}-${ms}-${Math.random().toString(36).slice(2)}`, timestamp: new Date(ms).toISOString(),
    message: { role: type, content, ...(type === 'assistant' && { model: 'claude-invented-1', usage: { input_tokens: 40, cache_read_input_tokens: 41200, output_tokens: 700 } }), ...more },
  }) + '\n';
  const fileOf = (id, run) => path.join(dir, 'subagents', ...(run ? ['workflows', run] : []), `agent-${id}.jsonl`);
  const add = (id, text, run) => fs.appendFileSync(fileOf(id, run), text);
  const call = (id, name, input) => [{ type: 'tool_use', id, name, input }];
  return {
    dir, line, call, add,
    toMain: (type, content, ms, more) => fs.appendFileSync(`${dir}.jsonl`, JSON.stringify({ isSidechain: false, sessionId: session, cwd, type, timestamp: new Date(ms).toISOString(), message: { role: type, content }, ...more }) + '\n'),
    /** said: the lines after its task. */
    begin({ id, run, name, type = 'Explore', phase, call: toolUseId = `toolu_${id}`, task, ms }, ...said) {
      const file = fileOf(id, run);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      // Claude Code makes it when the workflow starts. On Linux a file in a folder that is new at that moment is not told.
      if (run) fs.mkdirSync(path.join(dir, 'workflows', 'scripts'), { recursive: true });
      fs.writeFileSync(file.replace(/\.jsonl$/, '.meta.json'), JSON.stringify({ agentType: type, description: name, ...(run ? { workflowPhase: phase } : { toolUseId }) }));
      fs.writeFileSync(file, line('user', task, ms) + said.join(''));
    },
    journal: (run, entries) => fs.writeFileSync(path.join(dir, 'subagents', 'workflows', run, 'journal.jsonl'), entries.map((e) => JSON.stringify(e) + '\n').join('')),
  };
}

/** From the whole list to a workflow by its heading: its overview, its end, one of its agents, and back again. */
async function checkWorkflow({ page, w, picture }) {
  const seen = (selector) => `!!document.querySelector(${JSON.stringify(selector)})?.checkVisibility()`;
  const texts = (selector) => `[...document.querySelectorAll(${JSON.stringify(selector)})].filter((el) => el.checkVisibility()).map((el) => el.textContent).join('|')`;
  await sleep(600); // else the list was only passed through
  await page.click('.ag-run .ag-heading', 'the name of the workflow');
  await page.waitFor('its phases and its agents alone', `document.querySelectorAll('.ag-open').length === 3 && ${seen('.ag-top')} && ${seen('.ag-up')}`);
  await page.waitFor('its overview in place of a conversation', `${seen('#agents-overview')} && !${seen('#jsonl-viewer-body')} && !${seen('#jsonl-viewer-header')} && ${texts('.ago-numbers')}.replace(' of 3', '') === '3 agents done'`);
  await page.waitFor('a line for each phase', `${texts('.ago-phase-name')} === 'Look|Judge'`);
  const kept = path.join(w.dir, 'workflows');
  fs.writeFileSync(path.join(kept, 'wf_smoke.json'), JSON.stringify({ runId: 'wf_smoke', workflowName: 'look-at-the-buoys', summary: `Says the color of each buoy ${HOSTILE}`, status: 'completed', startTime: Date.now() - 300000, durationMs: 180000, totalTokens: 123000,
    phases: [{ title: 'Look', detail: 'one for each buoy' }, { title: 'Judge' }, { title: 'Repair' }], logs: ['two are done'], result: Array.from({ length: 200 }, (_, i) => ({ buoy: i, color: `violet ${HOSTILE}` })) }));
  await page.waitFor('its end', `${texts('.ago-state .ag-state')} === 'Done in 3m' && ${texts('.ago-numbers')} === '3 of 3 agents done \u00b7 \u2193 123k tokens' && ${texts('.ago-phase-name')} === 'Look|Judge|Repair'`, 15000);
  const [box, most] = await page.eval(`[document.querySelector('.is-result .ago-text').clientHeight, innerHeight * 0.41]`);
  if (box > most || box < 100) throw new Error(`the result is ${box} px high`);
  await picture();
  await page.click('.is-result .ago-more', 'Show all');
  await page.waitFor('all of the result', `document.querySelector('.is-result .ago-text').clientHeight > ${box} * 2`);
  if (await page.eval('window.smokeHacked || document.querySelector("#agents-overview img")')) throw new Error('text of a workflow became HTML');
  await page.click('.ag-open', 'an agent of it');
  await page.waitFor('its conversation', `${seen('#jsonl-viewer-body')} && !${seen('#agents-overview')} && document.getElementById('jsonl-viewer-body').textContent.includes('is violet')`);
  await page.click('.ag-top .ag-heading', 'the name over the list');
  await page.waitFor('the overview again', seen('#agents-overview'));
  await sleep(600);
  await page.key('ArrowLeft', { code: 'ArrowLeft', keyCode: 37, modifiers: 1 });
  await page.waitFor('the whole list', `document.querySelectorAll('.ag-open').length === 5 && !${seen('.ag-top')}`);
  await sleep(600);
}

async function checkAgentsPage({ page, run, cwd, session, picture }) {
  const w = agentWriter({ home: run.home, cwd, session: session.id });
  const now = Date.now(), MIN = 60000;
  const text = (words) => [{ type: 'text', text: words }];
  const done = { stop_reason: 'end_turn' };
  w.toMain('assistant', w.call('toolu_run', 'Agent', { description: 'Count the masts', subagent_type: 'Explore', prompt: 'Count' }), now);
  w.begin({ id: 'run', name: `Count the masts ${HOSTILE}`, task: `Count the masts of ${HOSTILE}`, ms: now + 1000 }, w.line('assistant', w.call('t1', 'Read', { file_path: '/w/masts.md' }), now + 2000));
  w.toMain('assistant', w.call('toolu_bad', 'Agent', { description: 'Weigh the anchor' }), now);
  w.begin({ id: 'bad', name: 'Weigh the anchor', task: 'How heavy?', ms: now + 500 }, w.line('assistant', w.call('t2', 'Bash', { command: 'weigh anchor' }), now + 1000));
  w.toMain('user', [{ type: 'tool_result', tool_use_id: 'toolu_bad', content: 'It broke', is_error: true }], now + 1500);
  for (const [id, phase] of [['w1', 'Look'], ['w2', 'Look'], ['w3', 'Judge']]) {
    w.begin({ id, run: 'wf_smoke', name: `buoy ${id}`, phase, task: 'Look at the buoy', ms: now - 5 * MIN }, w.line('assistant', text(`The buoy ${id} is violet.`), now - 4 * MIN, done));
  }
  w.journal('wf_smoke', ['w1', 'w2', 'w3'].flatMap((id) => [{ type: 'started', key: id, agentId: id }, { type: 'result', key: id }]));

  await hasKeyboard(page, session.id);
  await sleep(600); // a view on screen for less was only passed through (view-history.js)
  await page.click('#header-more-btn', 'More in the header');
  await choose(page, 'Agents');
  const names = `[...document.querySelectorAll('#agents-list .ag-row')].map((el) => el.querySelector('.ag-name').textContent)`;
  const rowOf = (id) => `document.querySelector('.ag-open[data-key="agent-${id}"]')`;
  await page.waitFor('the list', `${names}.length === 8`);
  const listed = await page.eval(names);
  if (listed[0] !== `Count the masts ${HOSTILE}`) throw new Error(`the running one is not on top: ${listed.join(', ')}`);
  await page.waitFor('what the running one does', `${rowOf('run')}.querySelector('.ag-did').textContent === 'Reads masts.md' && ${rowOf('run')}.parentElement.dataset.state === 'running'`);
  await page.waitFor('the failed one', `${rowOf('bad')}.parentElement.dataset.state === 'failed'`);
  await page.waitFor('the workflow', `document.querySelector('.ag-run .ag-share').textContent === '3 of 3 done'`);
  await page.waitFor('its conversation, and the keyboard on its row', `document.getElementById('jsonl-viewer-body').textContent.includes('Count the masts of <img') && document.activeElement === ${rowOf('run')}`);

  // It goes on: the result goes to its call, the answer below it, and the row says it too.
  w.add('run', w.line('user', [{ type: 'tool_result', tool_use_id: 't1', content: 'three masts' }], now + 3000));
  await page.waitFor('the result at its call', `document.querySelector('#jsonl-viewer-body [data-tool-use-id="t1"]').textContent.includes('three masts')`);
  w.add('run', w.line('assistant', text('There are **three** masts.'), Date.now(), done));
  await page.waitFor('the answer in the conversation', `document.querySelectorAll('#jsonl-viewer-body .jsonl-text').length === 2`);
  await page.waitFor('the row to say it', `${rowOf('run')}.parentElement.dataset.state === 'done' && ${rowOf('run')}.querySelector('.ag-did').textContent === 'There are **three** masts.'`);
  if (await page.eval('window.smokeHacked || document.querySelector("#jsonl-viewer img")')) throw new Error('text of a transcript became HTML');
  await picture();

  // Beside the filters while there is room for all of its words, else below them.
  for (let width = 1100; width <= 1500; width += 25) {
    await page.send('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false });
    try {
      const room = `(() => { const field = document.querySelector('.ag-search'), style = getComputedStyle(field), pen = document.createElement('canvas').getContext('2d');
        pen.font = style.font; return [innerWidth, pen.measureText(field.placeholder).width, field.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 16 /* the button that empties it */, style.font, field.parentElement.clientWidth, document.querySelector('#agents-list').clientWidth]; })()`;
      await page.waitFor(`the words in the search field at a width of ${width}`, `(([is, words, has]) => Math.abs(is - ${width}) <= 1 /* with the scaling of Windows it is rounded */ && words <= has)(${room})`).catch(async (err) => { throw new Error(`${err.message}: ${JSON.stringify(await page.eval(room))}`); });
    } finally { await page.send('Emulation.clearDeviceMetricsOverride'); }
  }

  await page.click('.ag-pair:nth-child(2) .ag-copy', 'Copy, of the answer');
  await page.waitFor('the note', `document.getElementById('history-note').textContent === 'Last answer copied'`);
  await page.click('[aria-controls="agents-text"]', 'Task');
  await page.waitFor('the task', `document.getElementById('agents-text').textContent === ${JSON.stringify(`Count the masts of ${HOSTILE}`)}`);

  await page.fill('.ag-search', 'violet w2', 'the search');
  await page.waitFor('the one with this answer', `document.querySelectorAll('.ag-open').length === 1 && document.querySelector('.ag-open .ag-name').textContent === 'buoy w2'`);
  await page.escape();
  await page.waitFor('all again', `document.querySelectorAll('.ag-open').length === 5`);
  await page.click('.ag-filter:last-child', 'Failed');
  await page.waitFor('the failed one alone', `document.querySelectorAll('.ag-open').length === 1 && !!${rowOf('bad')}`);
  await page.click('.ag-filter', 'All');

  await page.eval(`${rowOf('run')}.focus()`);
  await page.key('ArrowDown', { keyCode: 40 });
  await page.enter();
  await page.waitFor('the next one', `document.activeElement.getAttribute('aria-current') === 'true' && document.getElementById('jsonl-viewer-title').textContent.includes('buoy') === document.activeElement.textContent.includes('buoy') && document.activeElement !== ${rowOf('run')}`);

  await checkWorkflow({ page, w, picture });

  await page.send('Emulation.setDeviceMetricsOverride', { width: 800, height: 600, deviceScaleFactor: 1, mobile: false });
  try {
    await page.waitFor('the list over the conversation', `(() => { const at = (id) => document.getElementById(id).getBoundingClientRect(); return at('agents-list').bottom <= at('jsonl-viewer-header').top + 1 && at('jsonl-viewer-body').height > 80; })()`);
    const outside = await page.eval(`[...document.querySelectorAll('#jsonl-viewer button')].filter((el) => el.checkVisibility() && el.getBoundingClientRect().right > innerWidth).map((el) => el.id || el.className)`);
    if (outside.length) throw new Error(`out of the window: ${outside}`);
  } finally { await page.send('Emulation.clearDeviceMetricsOverride'); }

  await page.escape();
  await page.waitFor('the page to close', `!(${shown('#agents-list')})`);
  await hasKeyboard(page, session.id, 'after the Agents page');
  await page.key('X', { code: 'KeyX', keyCode: 88, modifiers: 10 });
  await page.waitFor('the page again', shown('#agents-list'));
  await page.click('#history-close-btn', 'Close');
  await page.waitFor('it to close with its button', `!(${shown('#agents-list')})`);
  await hasKeyboard(page, session.id, 'after Close');
  await page.key('X', { code: 'KeyX', keyCode: 88, modifiers: 10 });
  await page.waitFor('it to open with its key', shown('#agents-list'));
  await page.key('X', { code: 'KeyX', keyCode: 88, modifiers: 10 });
  await page.waitFor('it to close with its key', `!(${shown('#agents-list')})`);
  await hasKeyboard(page, session.id, 'after its key');
}

module.exports = { agentWriter, checkAgentsPage };
