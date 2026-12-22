'use strict';

// How a pull request of a session stands: the mark, the menu and the message for the
// session, with a stand-in for gh. Called by more.js, in its app, with a session that
// shows an input box (claude-standin.js). The real gh is never run.

const fs = require('fs');
const path = require('path');
const { encodeProjectPath } = require('../../encode-project-path');
const { row, shown, screenOf, hasKeyboard, choose } = require('./checks');
const { sleep } = require('./app');

const URL = 'https://github.com/acme/harbor/pull/41';
const check = (name, conclusion) => ({ name, flow: 'CI', status: 'COMPLETED', conclusion, at: '2026-12-01T10:00:00Z' });

async function checkPullChecks({ page, run, out, session, waitFor, picture }) {
  if (process.platform === 'win32') return; // only a gh.exe is started there, and a script is none
  const { id } = session;
  const answer = path.join(run.home, 'gh-answer.json'), asked = path.join(run.home, 'gh-asked.txt');
  const says = (more) => fs.writeFileSync(answer, JSON.stringify({ state: 'OPEN', isDraft: false, reviewDecision: '', head: 'a'.repeat(40), author: 'me', checks: [], comments: [], reviews: [], ...more }));
  const looks = () => (fs.existsSync(asked) ? fs.readFileSync(asked, 'utf8').trim().split('\n') : []);
  // Sessions of other checks have pull requests too, and are looked at once they come into view.
  const looksAtMine = () => looks().filter((line) => line.startsWith('41 ')).length;
  const mark = `${row(session)} .session-pull`;
  const isMarked = (kind) => page.waitFor(`the mark "${kind}"`, `document.querySelector(${JSON.stringify(mark)})?.dataset.kind === '${kind}'`, 20000);
  const set = (on) => page.eval(`window.api.mergeSetting('global', { pullChecks: ${on} })`);
  const at = async (name, width, scale) => {
    await page.send('Emulation.setDeviceMetricsOverride', { width, height: 700, deviceScaleFactor: scale, mobile: false });
    await sleep(300);
    await page.screenshot(path.join(out, `pull-checks-${name}-${width}-at-${scale * 100}.png`));
  };

  // First one that is not signed in: gh ends with 4 then.
  const gh = (end) => fs.writeFileSync(path.join(run.bin, 'gh'), `#!/bin/sh\necho "$3 $4 $5" >> '${asked}'\n${end}\n`, { mode: 0o755 });
  const settings = async (what, wanted) => {
    await page.click('#global-settings-btn', 'the Settings button');
    await page.waitFor(what, wanted);
  };
  gh('exit 4');
  says({ checks: [check('lint', 'SUCCESS'), check('test (<b>22</b>, "x")', 'FAILURE')] });
  fs.appendFileSync(path.join(run.home, '.claude', 'projects', encodeProjectPath(run[session.project]), `${id}.jsonl`), JSON.stringify({
    type: 'pr-link', sessionId: id, prNumber: 41, prUrl: URL, prRepository: 'acme/harbor', timestamp: new Date().toISOString(),
  }) + '\n');
  await page.waitFor('it in the header', `(${shown('#header-pull')}) && document.getElementById('header-pull').textContent.includes('#41')`, 15000);
  await sleep(1000);
  if (looks().length) throw new Error('gh was asked before it was turned on');

  await set(true);
  const line = 'document.getElementById("sv-pullChecks-trouble")';
  await waitFor('gh to be asked', () => looks().length === 1);
  await settings('the line that says what is wrong', `${line}?.textContent.startsWith('gh is not signed in')`);
  await page.eval(`${line}.scrollIntoView({ block: 'center' })`);
  await page.screenshot(path.join(out, 'pull-checks-settings.png'));
  await page.escape();
  await waitFor('one more try, for the settings were opened', () => looks().length === 2);
  gh(`cat '${answer}'`);
  await sleep(500);
  await settings('the switch', 'document.getElementById("sv-pullChecks")?.checked === true');
  await isMarked('failed');
  await page.waitFor('the line to go', `${line}.textContent === ''`);
  await page.escape();
  if (!looks().includes('41 --repo github.com/acme/harbor')) throw new Error(`gh was asked for: ${looks().join(', ')}`);
  try {
    for (const [width, scale] of [[1280, 1], [800, 2]]) {
      await at('row', width, scale);
      await page.click(mark, 'the mark');
      await page.waitFor('its menu', '!!document.querySelector(".ctx-menu")');
      const labels = await page.eval('[...document.querySelectorAll(".ctx-menu .ctx-label")].map((el) => el.textContent).join("|")');
      if (labels !== 'Open pull request #41|Failed: test ( b 22 /b , x )|Ask the session to repair it|Show the log') throw new Error(`the menu has: ${labels}`);
      await at('menu', width, scale);
      await page.escape();
      await page.waitFor('it to close', '!document.querySelector(".ctx-menu")');
    }
  } finally { await page.send('Emulation.clearDeviceMetricsOverride'); }

  // With the keyboard, from the header.
  await page.eval('document.getElementById("header-pull").focus()');
  await page.enter();
  await page.waitFor('the menu of the header', '!!document.querySelector(".ctx-menu")');
  await choose(page, 'Ask the session to repair it');
  await page.waitFor('the message at the prompt', `${screenOf(id)}.replace(/\\s+/g, '').includes('failedonpullrequest#41.Lookatwhyandrepairit.')`);
  await sleep(500);
  if (await page.eval(`${screenOf(id)}.includes('heard: "The check')`)) throw new Error('it was sent');
  await picture();
  await hasKeyboard(page, id, 'after the menu');
  await page.enter();

  // Turned off and on, it is looked at when it is due and not before; off, nothing is left of it.
  await set(false);
  await page.waitFor('the mark to go', `!document.querySelector(${JSON.stringify(mark)}) && !document.querySelector('#header-pull .pull-sign')`);
  const times = looksAtMine();
  await set(true);
  await isMarked('failed');
  await sleep(4000);
  if (looksAtMine() !== times) throw new Error('gh was asked again within five minutes');

  await set(false);
}

module.exports = { checkPullChecks };
