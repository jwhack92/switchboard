'use strict';

// Part of the second set (more.js): how far a session is with its own list of
// tasks (session-tasks.js, public/task-list.js): the header, the panel that
// follows, the card beside the row, the grid, and a window that is loaded again.

const fs = require('fs');
const path = require('path');
const { sleep } = require('./app');
const { row, hasKeyboard } = require('./checks');
const { encodeProjectPath } = require('../../encode-project-path');

const EVIL = 'Write <img src=x onerror="window.smokeEvil=1"> the tests of the gate, the lamp and the pier, and run them on every system there is';

/** session: open in `page`, at rest. */
async function checkTasks({ run, page, second, out, session }) {
  const file = path.join(run.home, '.claude', 'projects', encodeProjectPath(run[session.project]), `${session.id}.jsonl`);
  const look = (name) => page.screenshot(path.join(out, `tasks-${name}.png`));
  let calls = 0;
  const line = (entry) => fs.appendFileSync(file, JSON.stringify({ isSidechain: false, sessionId: session.id, timestamp: new Date().toISOString(), ...entry }) + '\n');
  const call = (name, input, toolUseResult) => {
    const id = `toolu_smoke_task_${++calls}`;
    line({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
    line({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] }, toolUseResult });
  };
  const create = (id, subject, activeForm) => call('TaskCreate', { subject, description: '', activeForm }, { task: { id, subject } });
  const update = (taskId, status) => call('TaskUpdate', { taskId, status }, { success: true, taskId });
  const size = (width, height, deviceScaleFactor) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false });
  const count = `(document.querySelector('#task-list-btn:not([hidden])')?.textContent || '')`;
  const head = `(document.querySelector('#task-list-panel .tl-head')?.textContent || '')`;
  const evil = async () => { if (await page.eval('window.smokeEvil === 1 || !!document.querySelector("#task-list-panel img, #sidebar-details-card img, .grid-card img")')) throw new Error('the text of a task became markup'); };

  // The checks before this one have left notes in the header, and a full header has no room for the count.
  await size(1800, 870, 1);
  if (await page.eval(count)) throw new Error('a count without a list');
  await page.eval(`window.api.sendInput(${JSON.stringify(session.id)}, 'work\\r')`);
  await page.waitFor('it to work', `stateForId(${JSON.stringify(session.id)}).state === 'running'`);
  create('1', 'Read the plan of the harbor');
  create('2', EVIL, `Writing${EVIL.slice(5)}`);
  for (let i = 3; i <= 9; i += 1) create(String(i), `Step ${i} of the harbor`);
  update('1', 'completed');
  update('2', 'in_progress');
  await page.waitFor('the count in the header', `${count} === '1/9'`);
  const height = await page.eval(`document.getElementById('terminal-header').offsetHeight`);
  await page.click('#task-list-btn', 'the count');
  await page.waitFor('the panel', `${head}.startsWith('1 of 9, now: Writing <img src=x') && document.querySelectorAll('.tl-task').length === 9 && document.querySelector('.tl-task.is-in_progress .tl-text').textContent.includes('<img')`);
  await evil();
  await look('panel-100');

  update('2', 'completed');
  update('3', 'in_progress');
  await page.waitFor('the panel to follow', `${head} === '2 of 9, now: Step 3 of the harbor' && ${count} === '2/9'`);
  await page.key('Escape', { keyCode: 27 });
  await page.waitFor('the panel to close', `!document.getElementById('task-list-panel')`);
  await hasKeyboard(page, session.id, 'after Escape in the panel');
  if (await page.eval(`document.getElementById('terminal-header').offsetHeight`) !== height) throw new Error('the header changed its height');

  await checkKeyboard({ page, session, call, count });

  try {
    // Where the count is shown it takes no line from the terminal.
    const costs = [];
    for (let width = 800; width <= 1400; width += 40) {
      await size(width, 700, 1);
      costs.push(await page.eval(`(() => {
        const header = document.getElementById('terminal-header'), button = document.getElementById('task-list-btn');
        const high = header.offsetHeight;
        button.style.display = 'none';
        const without = header.offsetHeight;
        button.style.display = '';
        return high === without ? '' : 'a header ' + header.offsetWidth + ' wide is ' + (high - without) + ' px higher';
      })()`));
    }
    if (costs.some(Boolean)) throw new Error(costs.filter(Boolean).join(', '));
    for (const scale of [1, 2]) {
      await size(800, 600, scale);
      if (!await page.eval('TaskList.canOpen()')) throw new Error('it cannot be opened in a narrow window');
      await page.eval('TaskList.open()');
      await page.waitFor('the panel in a window 800 wide', `!!document.getElementById('task-list-panel')`);
      if (await page.eval(`(() => { const box = document.getElementById('task-list-panel').getBoundingClientRect(); return box.right > innerWidth || box.bottom > innerHeight || box.left < 0; })()`)) throw new Error('the panel stands out of the window');
      await look(`panel-800-${scale}00`);
      await page.key('Escape', { keyCode: 27 });
      // The scroll is told with the next frame, and takes a card away.
      const at = await page.eval(`(async () => { const el = document.querySelector(${JSON.stringify(`${row(session)} .session-summary`)}); el.scrollIntoView({ block: 'center' }); await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))); const box = el.getBoundingClientRect(); return { x: box.left + 9, y: box.top + box.height / 2 }; })()`);
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at });
      await page.waitFor('the tasks in the card beside the row', `document.querySelector('#sidebar-details-card:not([hidden])')?.textContent.includes('2 of 9, now: Step 3 of the harbor')`);
      if (await page.eval(`document.getElementById('sidebar-details-card').getBoundingClientRect().bottom > innerHeight`)) throw new Error('the card stands out of the window');
      await look(`card-800-${scale}00`);
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 790, y: 590 }); // beside the card, however long it is
      await page.waitFor('the card to go', `document.getElementById('sidebar-details-card').hidden`);
    }
  } finally {
    await page.send('Emulation.clearDeviceMetricsOverride');
  }

  await second.waitFor('the second window to know it', `sessionSignals.get(${JSON.stringify(session.id)})?.tasks?.done === 2`);
  await page.eval('toggleGridView()');
  const card = `document.querySelector('.grid-card[data-session-id="${session.id}"] .grid-card-tasks')?.textContent`;
  await page.waitFor('the task on its card', `${card} === '2 of 9, now: Step 3 of the harbor'`);
  await evil();
  await look('grid');
  await page.eval(`window.api.sendInput(${JSON.stringify(session.id)}, 'rest\\r')`);
  // The stand-in has written that as a turn of its own, which left the list alone.
  await page.waitFor('it to be called old', `${card} === '2 of 9, not touched in the last turn'`);
  update('3', 'in_progress');
  await page.waitFor('it to claim no work at rest', `${card} === '2 of 9, stopped at: Step 3 of the harbor'`);
  await page.eval('toggleGridView()');
  await hasKeyboard(page, session.id);

  line({ type: 'user', message: { role: 'user', content: 'Something else' } });
  line({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Done.' }] } });
  await page.waitFor('it to be called old', `document.getElementById('task-list-btn').title === 'Tasks: 2 of 9, not touched in the last turn'`);
  for (let i = 3; i <= 9; i += 1) update(String(i), 'completed');
  await page.waitFor('it to be done', `document.getElementById('task-list-btn').title === 'Tasks: 9 of 9, all done'`);
  await look('done');
}

/** Where the keyboard is after each way out of the panel, and a long list with a text that runs to the left. */
async function checkKeyboard({ page, session, call, count }) {
  const isOpen = `!!document.getElementById('task-list-panel')`;
  const wrong = [];
  // At once: a look after lost focus brings it back a second later, and what is typed until then is gone.
  const terminalHas = async (when) => { if (!await page.eval(`document.activeElement === window._openSessions.get(${JSON.stringify(session.id)}).terminal.textarea`)) wrong.push(`the terminal does not have the keyboard ${when}`); };
  const before = await page.eval(`sessionSignals.get(${JSON.stringify(session.id)}).tasks.list.map(({ text, state }) => ({ id: '', subject: text, status: state }))`);
  before.forEach((task, i) => { task.id = String(i + 1); });

  await page.click('#task-list-btn', 'the count');
  await page.waitFor('the panel', isOpen);
  await page.eval('refreshSidebar(); 0'); // any session that writes has the list drawn again
  await page.waitFor('the panel to stay, and keep the keyboard', `document.activeElement.matches('#task-list-panel .tl-list')`, 1000).catch((err) => wrong.push(err.message));
  if (!await page.eval(isOpen)) await page.click('#task-list-btn', 'the count');
  await page.click('#task-list-btn', 'the count again');
  await page.waitFor('the panel to close', `!${isOpen}`);
  await terminalHas('after a second click on the count');

  await page.eval(`document.getElementById('task-list-btn').focus()`);
  await page.enter();
  await page.waitFor('the panel by key', isOpen);
  await page.key('Tab', { keyCode: 9 });
  await page.waitFor('the keyboard to leave the panel', `!document.activeElement.closest('#task-list-panel')`);
  await page.waitFor('the panel to close behind it', `!${isOpen}`, 2000).catch((err) => wrong.push(err.message));
  await page.eval('TaskList.close()');

  const many = Array.from({ length: 300 }, (_, i) => ({ id: String(i + 1), subject: `Stone ${i + 1}`, status: i < 150 ? 'completed' : i === 150 ? 'in_progress' : 'pending' }));
  many[150].subject = '\u05e9\u05dc\u05d5\u05dd \u05e2\u05d5\u05dc\u05dd!';
  call('TaskList', {}, { tasks: many });
  await page.waitFor('the long list', `${count} === '150/300'`);
  await page.eval('TaskList.open()');
  const seen = await page.eval(`(() => {
    const text = document.querySelector('.tl-task.is-in_progress .tl-text');
    if (!text) return 'the task it works on is not in the panel';
    const at = (i) => { const range = document.createRange(); range.setStart(text.firstChild, i); range.setEnd(text.firstChild, i + 1); return range.getBoundingClientRect().left; };
    if (at(text.textContent.length - 1) > at(0)) return 'the end of a text that runs to the left stands at its right';
    const [box, list] = [text, document.querySelector('.tl-list')].map((el) => el.getBoundingClientRect());
    if (box.top < list.top || box.bottom > list.bottom) return 'the task it works on is not in sight';
    return [...document.querySelectorAll('.tl-rest')].map((el) => el.textContent).join() === '130 before these,70 after these' ? '' : 'the rest is not counted';
  })()`);
  if (seen) wrong.push(seen);
  await page.eval('TaskList.close()');

  await page.eval(`document.getElementById('task-list-btn').focus()`);
  call('TaskList', {}, { tasks: [] });
  await page.waitFor('the count to go', `${count} === ''`);
  await terminalHas('after the list went, with the keyboard on its count');
  if (wrong.length) throw new Error(wrong.join('; '));
  call('TaskList', {}, { tasks: before });
  await page.waitFor('the short list again', `${count} === '2/9'`);
  await page.eval(`window._openSessions.get(${JSON.stringify(session.id)}).terminal.focus()`);
}

/** After a new start of the app, with the session opened again. */
async function tasksStill(page) {
  await page.waitFor('the list to be there again', `document.getElementById('task-list-btn')?.title === 'Tasks: 9 of 9, all done'`);
}

/** main: the connection to the main process. session: open in `page`, without a list. While no window is seen its transcript is not read. */
async function tasksHidden({ run, page, main, session }) {
  const file = path.join(run.home, '.claude', 'projects', encodeProjectPath(run[session.project]), `${session.id}.jsonl`);
  const windows = async (what) => {
    const { exceptionDetails: thrown } = await main.send('Runtime.evaluate', { expression: `process.mainModule.require('electron').BrowserWindow.getAllWindows().forEach((w) => w.${what}())` });
    if (thrown) throw new Error(thrown.exception.description);
  };
  const lines = (n) => {
    const todos = Array.from({ length: n }, (_, i) => ({ content: `Stone ${i}`, status: 'pending', activeForm: '' }));
    const id = `toolu_smoke_hidden_${n}`;
    return [
      { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name: 'TodoWrite', input: { todos } }] } },
      { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] }, toolUseResult: { newTodos: todos } },
    ].map((entry) => JSON.stringify({ isSidechain: false, sessionId: session.id, timestamp: new Date().toISOString(), ...entry }) + '\n').join('');
  };
  const total = `sessionSignals.get(${JSON.stringify(session.id)})?.tasks?.total`;
  fs.appendFileSync(file, lines(2));
  await page.waitFor('the list', `${total} === 2`);
  await sleep(500); // Windows tells of one change more than once, and a reading that has begun goes on
  await windows('hide');
  try {
    fs.appendFileSync(file, lines(3));
    await sleep(1000);
    const n = await page.eval(total);
    if (n !== 2) {
      const { result } = await main.send('Runtime.evaluate', { returnByValue: true, expression: `process.mainModule.require('electron').BrowserWindow.getAllWindows().map((w) => w.id + (w.isVisible() ? ' visible' : ' hidden')).join()` });
      throw new Error(`the transcript was read while no window was seen: ${n} tasks, windows ${result.value}`);
    }
  } finally {
    await windows('show');
  }
  await page.waitFor('what came while the window was hidden', `${total} === 3`);
}

module.exports = { checkTasks, tasksStill, tasksHidden };
