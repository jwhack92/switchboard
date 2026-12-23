'use strict';

// @files and /commands in the fields whose text goes to Claude (public/complete-paths.js,
// public/field-files.js): the real thread, git and keyboard. Called by more.js, in its app.
// The rules of the list are in test/complete-paths.test.js, what it finds in test/complete-names.test.js.

const fs = require('fs');
const path = require('path');
const { shown, programs } = require('./checks');
const { waitFor } = require('./app');

const FILES = { 'quay/crane log.md': 'x\n', 'quay/crane.js': 'x\n', 'quay/ropes/knot.js': 'x\n', 'ignored-crane.log': 'x\n', '.gitignore': '*.log\n' };

async function checkCompletePaths({ page, run, out, sleep, picture, open }) {
  const type = async (text) => { for (const ch of text) await page.send('Input.insertText', { text: ch }); };
  const down = () => page.key('ArrowDown', { keyCode: 40 });
  const tab = () => page.key('Tab', { keyCode: 9 });
  const enter = (modifiers) => page.key('Enter', { keyCode: 13, modifiers });
  const rows = '[...document.querySelectorAll(".cp-row")].filter((el) => el.offsetParent || el.getClientRects().length).map((el) => el.querySelector(".cp-name").textContent)';
  const lists = (what, test) => page.waitFor(what, `((rows) => ${test})(${rows})`);
  const has = (text) => page.waitFor(`the text ${JSON.stringify(text)}`, `document.activeElement.value === ${JSON.stringify(text)}`);
  const clear = async () => { await page.key('a', { code: 'KeyA', keyCode: 65, modifiers: process.platform === 'darwin' ? 4 : 2 }); await page.key('Backspace', { keyCode: 8 }); };
  const size = async (name, width, height, scale) => {
    await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });
    await sleep(300);
    await page.screenshot(path.join(out, `complete-${name}.png`));
    const why = await page.eval(`(() => {
      const box = document.querySelector('.cp').getBoundingClientRect();
      const row = document.querySelector('.cp-row.selected').getBoundingClientRect();
      if (box.left < 0 || box.right > innerWidth || box.top < 0 || box.bottom > innerHeight) return 'it does not fit';
      return row.height && document.elementFromPoint(row.left + 20, row.top + row.height / 2)?.closest('.cp-row.selected') ? '' : 'something lies over it';
    })()`);
    if (why) throw new Error(`the list at ${width} pixels: ${why}`);
  };

  const kept = fs.existsSync(path.join(run.harbor, '.gitignore')) ? fs.readFileSync(path.join(run.harbor, '.gitignore')) : null;
  for (const [name, text] of Object.entries(FILES)) {
    fs.mkdirSync(path.dirname(path.join(run.harbor, name)), { recursive: true });
    fs.writeFileSync(path.join(run.harbor, name), text);
  }
  const skill = path.join(run.harbor, '.claude', 'skills', 'moor');
  fs.mkdirSync(skill, { recursive: true });
  fs.writeFileSync(path.join(skill, 'SKILL.md'), '---\ndescription: Ties a <b>boat</b> to the pier\nargument-hint: "[boat]"\n---\n');
  let started;
  try {
    // New session field: a command, a file with a blank in its name, a folder that is gone into.
    await open();
    await page.key('B', { code: 'KeyB', keyCode: 66, modifiers: 10 });
    await page.waitFor('the field', 'document.activeElement?.matches(".start-box-overlay .start-box-text")');
    await tab();
    await page.waitFor('the folder field', 'document.activeElement?.matches(".start-box-folder-name")');
    await page.send('Input.insertText', { text: 'harbor' });
    await page.waitFor('the folder', 'document.querySelector(".start-box-option")?.title.includes("harbor")');
    await page.enter();
    await page.waitFor('the text', 'document.activeElement?.matches(".start-box-text")');
    await type('/moo');
    await lists('the skill of the folder', 'rows[0] === "/moor"');
    if (await page.eval('!!document.querySelector(".cp b")')) throw new Error('a description became HTML');
    await size('commands-100', 1200, 800, 1);
    await page.enter();
    await has('/moor ');
    await type('@crane');
    await lists('the files', 'rows.includes("crane log.md") && rows.includes("crane.js")');
    if ((await page.eval(rows)).some((name) => name.includes('ignored'))) throw new Error('an ignored file is offered');
    await picture();
    await size('files-100', 1200, 800, 1);
    await size('files-800-at-200', 800, 600, 2);
    await page.send('Emulation.clearDeviceMetricsOverride');
    for (let i = 0; i < 9 && await page.eval('document.querySelector(".cp-row.selected .cp-name").textContent') !== 'crane log.md'; i++) await down();
    if (!await page.eval('document.getElementById(document.activeElement.getAttribute("aria-activedescendant"))?.textContent.includes("crane log.md")')) throw new Error('a screen reader is not told what is chosen');
    await page.enter();
    await has('/moor @"quay/crane log.md" ');
    await type('@qua');
    await lists('the folder', 'rows[0] === "quay/"');
    await tab();
    await lists('what is in it', 'rows.includes("ropes/") && rows.includes("crane.js") && !rows.includes("README.md")');
    await page.escape();
    await page.waitFor('the list to close, and nothing else', `!document.querySelector('.cp') && (${shown('.start-box-overlay .start-box')})`);
    // A file that is dropped.
    const text = '/moor @"quay/crane log.md" @quay/ ';
    await type(' ');
    await has(text);
    const { root } = await page.send('DOM.getDocument');
    await page.eval('(() => { const input = document.createElement("input"); input.type = "file"; input.multiple = true; input.id = "smoke-file"; input.hidden = true; document.querySelector(".start-box-overlay .start-box").append(input); })()');
    const { nodeId } = await page.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#smoke-file' });
    await page.send('DOM.setFileInputFiles', { nodeId, files: [path.join(run.harbor, 'quay', 'ropes', 'knot.js'), path.join(run.lighthouse, 'lamp.js')] });
    await page.eval(`(() => {
      const dataTransfer = new DataTransfer();
      for (const file of document.getElementById('smoke-file').files) dataTransfer.items.add(file);
      document.getElementById('smoke-file').remove();
      document.activeElement.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
    })()`);
    await page.waitFor('the paths of the dropped files', `document.activeElement.value.startsWith(${JSON.stringify(`${text}@quay/ropes/knot.js @`)}) && document.activeElement.value.includes('lamp.js')`);
    const whole = await page.eval('document.activeElement.value');
    await enter(2);
    started = await waitFor('the program with the text', () => programs(run).find((p) => p.args.at(-1) === whole));

    // Message all sessions: files of the one folder, no commands. Ctrl+Enter, which sends there, takes the row.
    await page.key('Y', { code: 'KeyY', keyCode: 89, modifiers: 10 });
    await page.waitFor('the box', 'document.activeElement?.className === "message-all-text"');
    await type('@cra');
    await page.waitFor('files, or why there are none', 'document.querySelector(".cp-row") || document.querySelector(".cp-note")?.textContent.includes("different folders")');
    await page.eval(`document.querySelectorAll('.message-all-tick').forEach((tick, i) => { if (tick.checked !== (messageRecipients()[i].id === ${JSON.stringify(started.sessionId)})) tick.click(); })`);
    await clear();
    await type('/');
    if (await page.eval('!!document.querySelector(".cp")')) throw new Error('commands are offered, which cannot be sent there');
    await clear();
    await type('see @crane.');
    await lists('the file', 'rows[0] === "crane.js"');
    await size('message-all-100', 1200, 800, 1);
    await page.send('Emulation.clearDeviceMetricsOverride');
    await enter(2);
    await has('see @quay/crane.js ');
    if (await page.eval('messageAllList.some((message) => message.text.includes("crane"))')) throw new Error('it was sent');
    await clear();
    await page.escape();

    // A saved prompt that is written: its folder is the one it is for. Escape leaves the form open.
    await page.eval(`window.SavedPrompts.openEditor({ folder: ${JSON.stringify(run.harbor)} })`);
    await page.click('.sp-new', 'New prompt');
    await page.click('.sp-text', 'the text');
    await type('@cra');
    await page.waitFor('why there are none', 'document.querySelector(".cp-note")?.textContent.includes("Choose a folder")');
    await clear();
    await page.eval('(() => { const scope = document.querySelector(".sp-editor select"); scope.value = [...scope.options].find((one) => one.value.endsWith("harbor")).value; })()');
    await type('@crane.');
    await lists('the file', 'rows[0] === "crane.js"');
    await size('prompt-800-at-200', 800, 600, 2);
    await page.escape();
    await page.waitFor('only the list to close', `!document.querySelector('.cp') && (${shown('.sp-text')})`);
    await clear();
    await page.eval('document.querySelector(".sp-editor select").value = ""'); // nothing to ask about
    await page.escape();
    await page.escape();
    await page.waitFor('the editor to close', '!document.querySelector(".sp-editor")');
  } finally {
    await page.send('Emulation.clearDeviceMetricsOverride');
    // As it was, for the checks after this one.
    for (const name of ['quay', 'ignored-crane.log', path.join('.claude', 'skills', 'moor')]) fs.rmSync(path.join(run.harbor, name), { recursive: true, force: true });
    if (kept) fs.writeFileSync(path.join(run.harbor, '.gitignore'), kept); else fs.rmSync(path.join(run.harbor, '.gitignore'), { force: true });
  }
  const id = JSON.stringify(started.sessionId);
  await page.eval(`window.api.stopSession(${id}, { wait: true }).then(() => window.api.archiveSession(${id}, 1)).then(() => loadProjects())`);
  await open();
}

module.exports = { checkCompletePaths };
