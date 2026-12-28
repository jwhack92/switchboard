'use strict';

// The notes of the Notes page in the REAL app, with invented files.
//
//   npm run smoke -- --notes [--out <dir>]
//
// A set of its own with `--all`. The first set asks whether the app works at all. This
// one walks through the links, the read-only view, the search and the settings of the
// knowledge folders, mostly with the keyboard alone, and leaves one screenshot per step.

const fs = require('fs');
const path = require('path');
const { App, sleep } = require('./app');
const { createChecks } = require('./checks');
const { chooseFolders } = require('./notes-setup');
const { writeTranscripts } = require('./transcripts');
const { encodeProjectPath } = require('../../encode-project-path');

const EVIL = '<img src=x onerror=alert(1)>';
const row = (file) => `[data-row=${JSON.stringify('file ' + file)}]`;

function fill(run) {
  writeTranscripts(run.home, run, Date.now());
  const claude = path.join(run.home, '.claude');
  const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return file; };
  const memory = (project, name) => path.join(claude, 'projects', encodeProjectPath(run[project]), 'memory', name);
  const kb = (...parts) => path.join(run.kb, ...parts);
  const files = {
    tide: write(memory('harbor', 'tide.md'), '---\nname: Tide table\n---\n# Tide\n\nHigh at noon. The book has [[index|the start page]], and `[[code]]` is only code.\n\nSee [[nothing here]].\n'),
    harborNotes: write(memory('harbor', 'keepers.md'), '# Keepers of the harbor\n\nTwo of them.\n'),
    lightNotes: write(memory('lighthouse', 'keepers.md'), '# Keepers of the light\n\nOne of them.\n'),
    index: write(kb('index.md'), `# The harbor book\n\n1. [[Tide table]] from the memory\n2. [Red boats](boats/red%20boats.md#Colors)\n3. [[keepers]], there are two\n4. memory:lighthouse/keepers.md\n5. [[no such note]] and [out](../../outside.md)\n6. [the web](https://example.invalid/) and [bad](javascript:alert(1))\n7. [[${EVIL}]]\n8. [The plan](${path.relative(run.kb, path.join(claude, 'plans', 'pier.md')).replace(/\\/g, '/')})\n9. [a page](index.html), [a full path](/etc/hosts.md) and ![an image](../outside.png)\n\n${'A line about the harbor.\n\n'.repeat(60)}\n[[red boats|At the very end]]\n`),
    red: write(kb('boats', 'red boats.md'), `# Red boats\n\n${'They come in the morning.\n\n'.repeat(40)}## Colors\n\nRed, mostly. Back to [the book](../index.md).\n\n${'More.\n\n'.repeat(40)}`),
    plan: write(path.join(claude, 'plans', 'pier.md'), '# Build a pier\n\nStep one.\n'),
    handoff: write(path.join(claude, 'handoffs', 'second.md'), '# Paint the lighthouse, part two\n\nGo on with [[Tide table]].\n'),
  };
  for (let i = 0; i < 60; i++) write(kb('log', `day ${String(i).padStart(2, '0')}.md`), `# Day ${i}\n\nCalm.\n`);
  if (process.platform !== 'win32') files.evil = write(kb('boats', `${EVIL.replace(/\//g, '')}.md`), `# ${EVIL}\n\n${EVIL}\n<script>alert(2)</script> [x](javascript:alert(3)) [[a|${EVIL}]]\n`);
  write(kb('huge.md'), 'x'.repeat(2 * 1024 * 1024 + 1));
  files.heavy = write(kb('heavy.md'), `# Heavy\n\n${'*a **a '.repeat(150000)}\n`);
  write(kb('_drafts', 'secret.md'), '# Not listed\n');
  write(path.join(run.root, 'work', 'outside.md'), '# Outside\n');
  const first = write(path.join(claude, 'handoffs', 'first.md'), '# Paint the lighthouse\n');
  write(path.join(claude, 'handoffs', 'latest', encodeProjectPath(run.lighthouse) + '.json'), JSON.stringify({ entries: [
    { session_id: 's1', path: first, written_at: '2026-01-01T10:00:00Z', consumed_by: 's2', consumed_at: '2026-01-01T11:00:00Z' },
    { session_id: 's2', path: files.handoff, written_at: '2026-01-02T10:00:00Z', consumed_by: null, consumed_at: null }] }));
  chooseFolders(run, [run.kb, path.join(run.root, 'work', 'moved-away')]);
  run.files = files;
}

async function runChecks(run, out, results) {
  const { files } = run;
  if (run.over) throw new Error('the run is over');
  const app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log') });
  let page = null;
  const { check: plain } = createChecks({ run, out, results, on: () => ({ app, page }) });
  /** After each one: the page around a note was not scrolled, which puts its toolbar out of the window. */
  const check = (name, body) => plain(name, async () => {
    await body();
    const moved = await page.eval('[...document.querySelectorAll("*")].filter((el) => el.scrollTop && el.contains(memoryViewer) && el !== memoryViewer).map((el) => el.id || el.tagName).concat(memoryViewer.scrollTop ? "memoryViewer" : [])');
    if (moved.length) throw new Error(`the page around the note was scrolled: ${moved}`);
  });

  const press = (key, more) => page.key(key, { keyCode: { Tab: 9, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Home: 36, End: 35 }[key], ...more });
  const alt = (key) => press(key, { modifiers: 1 });
  const focusedRow = () => page.eval('document.activeElement.dataset.row || ""');
  /** Goes to a row with the arrow keys, from wherever the keyboard is in the list. */
  async function goToRow(name) {
    await press('Home');
    const seen = [];
    for (let i = 0; i < 120; i++) {
      const at = await focusedRow();
      if (at === name) return;
      if (seen.at(-1) === at) break;
      seen.push(at);
      await press('ArrowDown');
    }
    throw new Error(`the arrow keys do not reach ${name}`);
  }
  const kind = (name) => page.click(`#note-kinds [data-kind="${name}"]`, `the kind ${name}`);
  const reader = '.note-reader .markdown-preview';
  const title = (text) => page.waitFor(`the note "${text}"`, `[...document.querySelectorAll('.viewer-toolbar-title')].find((el) => el.offsetParent)?.textContent === ${JSON.stringify(text)}`);
  const linkOf = (text, where = reader) => `[...document.querySelectorAll(${JSON.stringify(where + ' a')})].find((a) => a.textContent === ${JSON.stringify(text)})`;
  /** Goes to a link with Tab and presses Enter. */
  async function follow(text, where = reader) {
    await page.waitFor(`the link "${text}"`, `!!(${linkOf(text, where)})?.classList.contains('note-link')`);
    await page.eval(`document.querySelector(${JSON.stringify(where)}).focus()`);
    for (let i = 0; i < 30; i++) {
      if (await page.eval(`document.activeElement === ${linkOf(text, where)}`)) { await page.enter(); return; }
      await press('Tab');
    }
    throw new Error(`Tab does not reach the link "${text}"`);
  }

  await check('each kind lists its notes', async () => {
    [page] = await app.windows(1);
    await page.waitFor('the page', 'document.readyState === "complete" && window._getMyWindowId() != null');
    await page.click('.sidebar-tab[data-tab="memory"]');
    await page.waitFor('everything to be read', 'shownNotes && shownNotes !== "failed" && !shownNotes.reading', 15000);
    // The rows have no text before they were laid out once (content-visibility in notes.css).
    const lists = async (name, texts) => {
      await kind(name);
      const said = await page.waitFor(`the rows of ${name}`, `(() => { const text = document.getElementById('memory-content').innerText; return ${JSON.stringify(texts)}.every((one) => text.includes(one)) && text; })()`);
      if (said.includes('Not listed')) throw new Error(`too much is listed: ${said}`);
    };
    await lists('memory', ['harbor', 'tide.md']);
    await lists('plan', ['Build a pier']);
    await lists('handoff', ['Paint the lighthouse, part two', 'Paint the lighthouse\n', 'work/lighthouse']);
    await lists('kb', ['harbor-book', 'moved-away', 'This folder was not found.']);
  });

  if (results.at(-1).outcome !== 'PASS') return; // the others all need the list

  await check('all kinds are one list, the newest first, drawn in pieces, and the kind that was chosen is kept', async () => {
    await kind('all');
    const seen = await page.eval(`({ rows: document.querySelectorAll('#memory-content .memory-item').length, last: document.getElementById('memory-content').lastElementChild.textContent,
      times: [...document.querySelectorAll('#memory-content .memory-item')].slice(0, 5).map((el) => el.querySelector('.note-time').textContent), pressed: [...document.querySelectorAll('#note-kinds [aria-pressed="true"]')].map((el) => el.textContent) })`);
    if (seen.rows !== 50 || !/^Show more \(\d+\)$/.test(seen.last) || seen.pressed.join() !== 'All') throw new Error(JSON.stringify(seen));
    await page.screenshot(path.join(out, 'notes-all.png'));
    await page.eval(`document.getElementById('memory-content').lastElementChild.click()`);
    // The handoffs are of January, and so the last ones.
    await page.waitFor('the oldest at the end', `[...document.querySelectorAll('#memory-content .session-summary')].at(-1).textContent === 'Paint the lighthouse'`);
    const kinds = await page.eval(`[...new Set([...document.querySelectorAll('.memory-source-badge')].map((el) => el.textContent))].sort().join()`);
    if (kinds !== 'Handoff,Knowledge,Memory,Plan') throw new Error(`the rows say ${kinds}`);
    await kind('kb');
    if (await page.eval(`localStorage.getItem('noteKind')`) !== 'kb') throw new Error('the choice is not kept');
    const tops = await page.eval(`['note-kinds', 'memory-content'].map((id) => Math.round(document.getElementById(id).getBoundingClientRect().top))`);
    await page.click('.sidebar-tab[data-tab="sessions"]', 'Sessions');
    if (await page.eval(`document.getElementById('note-kinds').checkVisibility()`)) throw new Error('the kinds are over the sessions');
    await page.click('.sidebar-tab[data-tab="memory"]', 'Notes');
    await page.waitFor('the same kind', `document.querySelector('#note-kinds [aria-pressed="true"]').dataset.kind === 'kb'`);
    if (tops[1] - tops[0] > 40) throw new Error(`the list begins ${tops[1] - tops[0]} pixels under the kinds`);
  });

  await check('the arrow keys open a group and a note', async () => {
    await page.eval('searchInput.focus()');
    for (let i = 0; i < 15 && !await focusedRow(); i++) await press('Tab'); // the kinds are on the way
    if (!await focusedRow()) throw new Error('Tab does not lead from the search to the list');
    await goToRow('group kb:' + run.kb);
    await press('ArrowRight');
    await page.waitFor('what was left out', 'document.getElementById("memory-content").innerText.includes("Left out: 1 file over 2 MB.")');
    await goToRow('file ' + files.index);
    await page.enter();
    await title('The harbor book');
    if (await focusedRow() !== 'file ' + files.index) throw new Error('the keyboard left the list');
    const dead = files.evil ? 2 : 3; // Windows has no file of that name for the hostile link
    await page.waitFor('the links to be marked', `document.querySelectorAll('${reader} a.note-link-dead').length === ${dead}`);
    const words = await page.eval('document.querySelector(".note-reader").innerText');
    for (const text of ['Read only', `${dead} links lead nowhere`, 'Linked from']) if (!words.includes(text)) throw new Error(`"${text}" is not there: ${words}`);
    if (!(await page.eval(`(${linkOf('no such note')}).title`)).startsWith('Leads nowhere')) throw new Error('no tooltip');
  });

  await check('a link goes to a heading, and Alt+Left back to the place', async () => {
    await follow('At the very end');
    await title('Red boats');
    await alt('ArrowLeft');
    await title('The harbor book');
    await page.waitFor('the place it was left at', `document.querySelector('${reader}').scrollTop >= 300 && document.activeElement.textContent === 'At the very end'`);
    await page.eval(`document.querySelector('${reader}').scrollTop = 0`);
    await follow('Red boats');
    await title('Red boats');
    await page.waitFor('the heading at the top', `(() => { const h = [...document.querySelectorAll('${reader} h2')][0].getBoundingClientRect().top - document.querySelector('${reader}').getBoundingClientRect().top; return h > -5 && h < 60; })()`);
  });

  await check('what links here is a list of buttons', async () => {
    await page.waitFor('the button', 'document.querySelector(".note-reader .note-foot-link")?.textContent === "The harbor book"');
    await page.click('.note-reader .note-foot-link');
    await title('The harbor book');
    await alt('ArrowLeft');
    await title('Red boats');
    await alt('ArrowRight');
    await title('The harbor book');
  });

  await check('several notes of one name are offered', async () => {
    await follow('keepers');
    await page.waitFor('the choice', 'document.querySelectorAll(".note-choice-item").length === 2 && document.activeElement.className === "note-choice-item"');
    await page.screenshot(path.join(out, 'notes-choice.png'));
    await page.escape();
    if (await page.eval('!!document.querySelector(".note-choice") || document.activeElement.textContent !== "keepers"')) throw new Error('Escape does not go back to the link');
    await page.enter();
    await page.waitFor('the choice again', '!!document.querySelector(".note-choice")');
    await press('ArrowDown');
    await page.enter();
    await title('keepers.md');
    await alt('ArrowLeft');
    await title('The harbor book');
  });

  await check('a link opens a plan, and there is a way back', async () => {
    await follow('The plan');
    await title('Build a pier'); // as in the list
    await page.screenshot(path.join(out, 'notes-plan.png'));
    if (!await page.eval('planViewer.offsetParent !== null || planViewer.style.display === "flex"')) throw new Error('not in the plan viewer');
    await alt('ArrowLeft');
    await title('The harbor book');
  });

  await check('a memory note keeps typed text over a visit elsewhere', async () => {
    await follow('Tide table');
    await title('tide.md');
    if (!await page.eval('memoryPanel.previewMode')) await page.click('#memory-viewer > .viewer-toolbar [title="Preview"]');
    await page.waitFor('its links', '!!document.querySelector("#memory-viewer > .markdown-preview a.note-link-dead")');
    await page.screenshot(path.join(out, 'notes-memory-preview.png'));
    await page.click('#memory-viewer > .viewer-toolbar [title="Back to editor"]');
    await page.eval('memoryPanel.editorView.focus()');
    for (const ch of 'typed') await page.key(ch, { code: `Key${ch.toUpperCase()}`, keyCode: ch.toUpperCase().charCodeAt(0), text: ch });
    await alt('ArrowLeft');
    await title('The harbor book');
    await alt('ArrowRight');
    await title('tide.md');
    if (!(await page.eval('memoryPanel.getContent()')).startsWith('typed---')) throw new Error('the typed text is gone');
    // Back and at once forward: the editor that was left has the keyboard until the next picture is drawn.
    await page.eval(`(async () => {
      memoryPanel.editorView.focus();
      const editor = document.activeElement;
      const alt = (key) => editor.dispatchEvent(new KeyboardEvent('keydown', { key, code: key, altKey: true, bubbles: true, cancelable: true }));
      alt('ArrowLeft');
      for (let i = 0; i < 100 && !noteReader.isShown(); i++) await null;
      if (!noteReader.isShown()) throw new Error('the way back does not begin at once: this proves nothing');
      alt('ArrowRight');
    })()`);
    await sleep(500);
    await title('tide.md');
    if (fs.readFileSync(files.tide, 'utf8').startsWith('typed')) throw new Error('it was saved without being asked');
  });

  await check('a link to neither a note nor the web leaves the page as it is', async () => {
    await alt('ArrowLeft');
    await title('The harbor book');
    await page.eval('window.isSamePage = true');
    for (const text of ['a page', 'a full path']) {
      await page.eval(`(${linkOf(text)}).click()`);
      await page.waitFor('the words', 'document.querySelector(".note-reader .note-foot-said").textContent.includes("is not opened")');
      await sleep(300);
      if (!await page.eval('window.isSamePage === true')) throw new Error('the window was loaded anew');
    }
    if (await page.eval(`!!document.querySelector('${reader} img[src]')`)) throw new Error('an image was asked for');
  });

  await check('back to a memory note that was deleted says so', async () => {
    await page.eval(`openNote({ kind: 'memory', path: ${JSON.stringify(files.harborNotes)}, title: 'keepers.md' })`);
    await title('keepers.md');
    await page.eval(`openNote({ kind: 'kb', path: ${JSON.stringify(files.index)}, title: 'The harbor book' })`);
    await title('The harbor book');
    fs.unlinkSync(files.harborNotes);
    await alt('ArrowLeft');
    await page.waitFor('the words', 'document.querySelector(".note-reader .note-words").textContent === "This file is no longer there."');
    await alt('ArrowRight');
    await title('The harbor book');
  });

  if (files.evil) {
    await check('a hostile name and text stay text', async () => {
      await page.eval('window.wasRun = 0; window.alert = () => { window.wasRun++; }; document.querySelector("#memory-content [data-row]").focus()');
      await goToRow('file ' + files.evil);
      await page.enter();
      await title(EVIL);
      await sleep(300);
      const found = await page.eval(`({ ran: window.wasRun, tags: document.querySelectorAll('${reader} img, ${reader} script, #memory-content img').length, bad: [...document.querySelectorAll('${reader} a')].map((a) => a.getAttribute('href')).filter((h) => h && !h.startsWith('#')) })`);
      if (found.ran || found.tags || found.bad.length) throw new Error(JSON.stringify(found));
    });
  }

  await check('a note that takes minutes to draw is on screen soon, and says what it left out', async () => {
    await page.eval(`openNote({ kind: 'kb', path: ${JSON.stringify(files.heavy)}, title: 'Heavy' })`, 30000); // it held the window for good
    await page.waitFor('the words', `document.querySelector('${reader} .preview-cut')?.textContent.includes('as it is written')`);
    await page.screenshot(path.join(out, 'notes-heavy.png'));
    await page.eval(`openNote({ kind: 'kb', path: ${JSON.stringify(files.index)}, title: 'The harbor book' })`);
    await title('The harbor book');
  });

  await check('no file of these sources can be read past the scan or saved', async () => {
    const answers = await page.eval(`Promise.all([
      window.api.saveMemory(${JSON.stringify(files.index)}, 'x', ''),
      window.api.saveFileForPanel(${JSON.stringify(files.index)}, 'x', ''),
      window.api.saveMemory(${JSON.stringify(files.handoff)}, 'x', ''),
      window.api.readNote(${JSON.stringify(path.join(run.root, 'work', 'outside.md'))}),
      window.api.readNote(${JSON.stringify(path.join(run.kb, '_drafts', 'secret.md'))}),
      window.api.setSetting('knowledgeFolders', ['/']),
      window.api.mergeSetting('knowledgeFolders', { 0: '/' }),
    ])`);
    if (answers.some((a) => a.ok !== false)) throw new Error(JSON.stringify(answers));
  });

  await check('the search finds in every source and names it', async () => {
    await page.eval('searchInput.focus()');
    for (const ch of 'tide') await page.key(ch, { code: `Key${ch.toUpperCase()}`, keyCode: ch.toUpperCase().charCodeAt(0), text: ch });
    await page.waitFor('hits of three sources', `new Set([...document.querySelectorAll('.memory-source-badge')].map((b) => b.textContent)).size === 3`);
    await page.screenshot(path.join(out, 'notes-search.png'));
    await page.eval('searchInput.value = "zzz"; searchInput.dispatchEvent(new Event("input"))');
    await page.waitFor('no hit', 'document.getElementById("memory-content").textContent.includes("Nothing found for “zzz”.")');
    await page.click('#search-clear');
    await page.waitFor('the whole list', '!!document.querySelector("#memory-content .project-header") && document.querySelector("#note-kinds [aria-pressed=\\"true\\"]").dataset.kind === "kb"');
  });

  await check('one search finds notes and sessions, and leads from one tab to the other', async () => {
    const also = 'document.getElementById("search-also")';
    await page.click('.sidebar-tab[data-tab="sessions"]');
    await page.eval('searchInput.focus()');
    for (const ch of 'tide') await page.key(ch, { code: `Key${ch.toUpperCase()}`, keyCode: ch.toUpperCase().charCodeAt(0), text: ch });
    await page.waitFor('both kinds', `!${also}.hidden && /notes match too/.test(${also}.textContent) && document.getElementById('search-status').textContent.includes('found')`);
    await page.screenshot(path.join(out, 'notes-search-sessions.png'));
    for (let i = 0; i < 10 && !await page.eval('document.activeElement.className === "search-also-row"'); i++) await press('Tab');
    const name = await page.eval('document.activeElement.firstChild.textContent');
    await page.enter();
    await title(name);
    if (await page.eval('activeTab !== "sessions" || searchInput.value !== "tide"')) throw new Error('the search is gone');
    await page.click('.search-also-all');
    await page.waitFor('the Notes page with the same words', `activeTab === 'memory' && searchInput.value === 'tide' && !!document.querySelector('.memory-source-badge') && /sessions? match(es)? too/.test(${also}.textContent)`);
    await page.click('.search-also-row');
    await page.waitFor('the messages of the session', '!!jsonlViewer.offsetParent');
    if (await page.eval('openSessions.size')) throw new Error('a session was started');
    await page.click('#search-clear');
    await page.waitFor('nothing of it to be left', `${also}.hidden`);
    await page.eval('document.activeElement.blur()'); // the hint of the empty box lies over the Graph button
  });

  await check('a file that changes on disk is read again', async () => {
    await page.eval(`document.querySelector(${JSON.stringify(row(files.index))}).click()`);
    await title('The harbor book');
    fs.writeFileSync(files.index, '# The new book\n\n[[Red boats]] and [[a third thing]]\n');
    await title('The new book');
    await page.waitFor('its links', 'document.querySelector(".note-reader .note-foot").textContent.includes("a third thing")');
  });

  await check('one back and forward: notes, the graph and pages, each where it was left', async () => {
    const graph = '!!document.querySelector(".note-graph")';
    const back = () => page.click('.note-reader .note-nav button', 'Back');
    await page.eval(`document.querySelector(${JSON.stringify(row(files.red))}).click()`);
    await title('Red boats');
    // The title is there before the text, and an empty note does not scroll.
    await page.waitFor('the text', `(() => { const el = document.querySelector('${reader}'); el.scrollTop = 400; return el.scrollTop === 400; })()`);
    await page.click('#note-graph-btn', 'Graph');
    await page.waitFor('a settled picture', 'document.querySelector(".note-graph")?.dataset.state === "settled"');
    await press('ArrowRight');
    const dot = await page.waitFor('a dot with the keyboard', 'document.querySelector(".note-graph-tip:not([hidden]) .note-graph-tip-title")?.textContent');
    await page.enter();
    await page.waitFor('the note of the dot', `!(${graph}) && document.activeElement.closest('#memory-viewer, #plan-viewer')`);
    await alt('ArrowLeft');
    await page.waitFor('the graph again, on the same dot', `document.querySelector('.note-graph')?.dataset.state === 'settled' && document.querySelector('.note-graph-tip:not([hidden]) .note-graph-tip-title')?.textContent === ${JSON.stringify(dot)}`);
    await alt('ArrowLeft');
    await title('Red boats');
    await page.waitFor('the place in the note', `!(${graph}) && document.querySelector('${reader}').scrollTop === 400`);
    await page.eval('openSettingsViewer("global")');
    await page.waitFor('Settings', '!!settingsViewer.offsetParent');
    await sleep(600);
    await page.eval('document.activeElement.blur()');
    await alt('ArrowLeft');
    await title('Red boats');
    await page.click('.sidebar-tab[data-tab="stats"]');
    await page.waitFor('Stats', '!!statsViewer.offsetParent');
    await sleep(600);
    await alt('ArrowLeft');
    await title('Red boats');
    if (await page.eval('activeTab') !== 'memory') throw new Error('the list beside the note is not the one of the notes');
    await back();
    await title('The new book');
  });

  await check('at 800 pixels everything is still there', async () => {
    await page.send('Emulation.setDeviceMetricsOverride', { width: 800, height: 700, deviceScaleFactor: 1, mobile: false });
    await sleep(300);
    const wide = await page.eval('({ page: document.documentElement.scrollWidth, buttons: [...document.querySelectorAll(".note-reader button")].filter((b) => b.offsetParent).every((b) => b.getBoundingClientRect().right <= 800) })');
    if (wide.page > 800 || !wide.buttons) throw new Error(JSON.stringify(wide));
  });

  await check('Settings show the folders, and one that is removed is gone at once', async () => {
    await page.eval('openSettingsViewer("global")');
    await page.waitFor('the folders', 'document.querySelectorAll(".knowledge-folder").length === 2');
    await page.eval('SettingsFind.reveal("sv-knowledge"); document.querySelector("#sv-knowledge .knowledge-add").focus()');
    await page.screenshot(path.join(out, 'notes-settings.png'));
    await page.click('.knowledge-folder button');
    await page.waitFor('it to go', `document.querySelectorAll('.knowledge-folder').length === 1 && !document.querySelector(${JSON.stringify(row(files.index))}) && !document.getElementById('memory-content').textContent.includes('harbor-book')`, 1000);
    const left = await page.eval(`Promise.all([window.api.readNote(${JSON.stringify(files.index)}), new Promise((r) => setTimeout(r, 1500)).then(() => window.api.searchNotes('boats', false))])`);
    if (left[0].ok || left[1].count) throw new Error(JSON.stringify(left));
    await page.send('Emulation.clearDeviceMetricsOverride');
  });
}

module.exports = { projects: { harbor: 'harbor', lighthouse: 'lighthouse', kb: 'harbor-book' }, fill, runChecks, totalMs: 180000 };
