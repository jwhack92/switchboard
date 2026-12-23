'use strict';

// Part of the second set (more.js): an agent that goes on after the turn has
// ended (session-work.js), in the row, in both windows, and in the card beside it.

const fs = require('fs');
const path = require('path');
const { row } = require('./checks');
const { agentWriter } = require('./agents-page');
const { encodeProjectPath } = require('../../encode-project-path');

const AGENT = 'a9b8c7d6e5f40312';
const CALL = 'toolu_smoke_agent';

/** session: runs, rests, and its folder is a repository. there: a row the pointer goes to afterwards. */
async function checkAgents({ run, page, second, picture, session, there }) {
  const file = path.join(run.home, '.claude', 'projects', encodeProjectPath(run[session.project]), `${session.id}.jsonl`);
  const write = (entry) => fs.appendFileSync(file, JSON.stringify({ isSidechain: false, sessionId: session.id, timestamp: new Date().toISOString(), ...entry }) + '\n');
  const item = JSON.stringify(row(session));
  const rowSays = (state, pill) => `(() => { const el = document.querySelector(${item}); const pill = el.querySelector('.session-pill');
    return el.dataset.state === ${JSON.stringify(state)} && (pill.hidden ? '' : pill.textContent) === ${JSON.stringify(pill)}; })()`;
  const pointAt = async (selector) => {
    const at = await page.eval(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.scrollIntoView({ block: 'center' });
      const box = el.getBoundingClientRect(); return { x: box.left + box.width / 2, y: box.top + box.height / 2 }; })()`);
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at });
  };
  const { begin, line: said, call } = agentWriter({ home: run.home, cwd: run[session.project], session: session.id });
  const line = (label) => `[...document.querySelectorAll('#sidebar-details-card:not([hidden]) > span')].find((el) => el.textContent === ${JSON.stringify(label)})?.nextSibling.textContent || ''`;

  await page.waitFor('the session to rest', rowSays('idle', ''));
  write({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: CALL, name: 'Agent', input: { description: 'Look up <b>the tide</b>', prompt: 'When?', run_in_background: true } }] } });
  write({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: CALL, content: 'Async agent launched successfully.' }] },
    toolUseResult: { isAsync: true, status: 'async_launched', agentId: AGENT, description: 'Look up <b>the tide</b>' } });
  for (const where of [page, second]) await where.waitFor('the row to say that an agent works', rowSays('running', '1 agent'));

  for (const where of [page, second]) await where.waitFor('the switcher to say the same', `quickSwitchStatus(${JSON.stringify(session.id)}) === 'working'`);

  await pointAt(`${row(session)} .session-summary`);
  await page.waitFor('the agent in the card', `(${line('Agents')}).startsWith('Look up <b>the tide</b> · running for ')`);
  await page.waitFor('the branch in the card', `/^(main|master)$/.test(${line('Branch')})`);
  await picture();
  begin({ id: AGENT, name: 'Look up <b>the tide</b>', call: CALL, task: 'When?', ms: Date.now() }, said('assistant', call('t', 'Grep', { pattern: 'tide' }), Date.now()));
  await page.click('.details-agent', 'the name of the agent in the card');
  await page.waitFor('what it does', `document.querySelector('.ag-open[aria-current="true"] .ag-did')?.textContent === 'Searches for tide'`);
  await page.escape();
  await page.waitFor('the page to close', '!document.getElementById("agents-list").offsetParent');
  await pointAt(`${row(session)} .session-summary`);
  await page.waitFor('the card again', `(${line('Agents')}).startsWith('Look up')`);
  write({ type: 'queue-operation', operation: 'enqueue', content: `<task-notification>\n<task-id>${AGENT}</task-id>\n<status>completed</status>\n</task-notification>` });
  await page.waitFor('the card to say that it is done', `(${line('Agents')}).includes(' · done after ')`);
  for (const where of [page, second]) await where.waitFor('the row to rest', rowSays('idle', ''));
  await pointAt(`${row(there)} .session-summary`);
}

module.exports = { checkAgents };
