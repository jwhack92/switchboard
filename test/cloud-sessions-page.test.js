'use strict';
// The page "Cloud sessions" and its dialogs (public/cloud-sessions.js) on a small fake page:
// what is asked of main, and what is said when it does not work. The real app is in scripts/smoke/cloud-sessions.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { Element } = require('../test-support/fake-page');
const { cut } = require('../test-support/source-cut');
const CloudLink = require('../public/cloud-link');

const SOURCE = path.join(__dirname, '..', 'public', 'cloud-sessions.js');
const ID = 'session_01HJKLMNOPQRSTUVWXYZ';
const UUID = '11111111-1111-4111-8111-111111111111';
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve)); };

class Node extends Element {
  append(...nodes) { for (const node of nodes) this.appendChild(typeof node === 'string' ? Object.assign(new Node('span'), { textContent: node }) : node); }
  replaceChildren(...nodes) { this._text = ''; this.children = []; this.append(...nodes); }
  get options() { return this.children; }
  get isConnected() { let el = this; while (el.parentElement) el = el.parentElement; return el.tagName === 'BODY'; }
  matches(selector) { return selector.split(', ').some((one) => (/^[a-z]/.test(one) ? this.tagName === one.toUpperCase() : super.matches(one))); }
}

function page({ sessions = [], running = [], list = [], api = {} } = {}) {
  const body = new Node('body');
  const heard = {}; // of the document
  const h = { body, launched: [], terminals: [], opened: [], adopted: [], notes: [], list, changed: null };
  const document = {
    body, hidden: false, activeElement: body, createElement: (tag) => new Node(tag),
    addEventListener: (type, fn) => (heard[type] ||= []).push(fn),
    removeEventListener: (type, fn) => { heard[type] = (heard[type] || []).filter((one) => one !== fn); },
  };
  const window = {
    api: {
      cloudSessions: async () => structuredClone(h.list), onCloudSessionsChanged: (callback) => { h.changed = callback; },
      removeCloudSession: async () => true, putBackCloudSession: async () => true, ...api,
    },
  };
  const ctx = {
    window, document, console, CloudLink, Intl, Date,
    historyPanel: null, cachedAllProjects: [{ projectPath: '/p' }], activeSessionId: null, activePtyIds: new Set(running),
    sessionMap: new Map(sessions.map((one) => [one.sessionId, one])),
    closeCoveringViews() { ctx.historyPanel = null; }, closeOpenMenus() {}, ignoreHeldKey() {}, isTopLayer: () => true, holdDialogKeys: () => ({ release() {} }),
    openPanelOver({ view }) {
      const panel = new Node('div');
      panel.className = 'gg-panel';
      body.append(panel);
      ctx.historyPanel = panel;
      view().mount(panel);
    },
    launchInView: (launch) => launch(),
    launchTerminalSession: async (project, { cloud }) => { h.terminals.push([project.projectPath, cloud]); },
    launchNewSession: async (project, options) => { h.launched.push([project.projectPath, options]); },
    openSession: async (session) => { h.opened.push(session.sessionId); },
    adoptSession: async (one) => { h.adopted.push(one.sessionId); },
    resolveDefaultSessionOptions: async () => ({}),
    listedFolderName: (folder) => folder, shortProjectPath: (folder) => folder, copyText: async () => true, showCopyNote: (text) => h.notes.push(text),
  };
  vm.createContext(ctx);
  vm.runInContext(`${cut('public/utils.js', 'function formatDate(', 'function escapeHtml(')}\nconst MONTHS = [];`, ctx);
  vm.runInContext(fs.readFileSync(SOURCE, 'utf8'), ctx, { filename: SOURCE });
  Object.assign(h, {
    ctx, api: window.CloudSessions,
    button: (label) => body.all('button').find((one) => one.textContent.startsWith(label)),
    press: async (label) => { h.button(label).click(); await settle(); },
    key: async (key, target = body) => { for (const fn of [...(heard.keydown || [])]) fn({ key, target, preventDefault() {} }); await settle(); },
    dialog: () => body.querySelector('.cs-dialog'),
    text: (selector) => body.querySelector(selector)?.textContent,
  });
  return h;
}

const ONE = { id: ID, name: 'Harbor', folder: '/p', from: 'added', addedAt: 1, lookedAt: null, address: CloudLink.addressFor(ID) };

test('one that another window is attached to comes here, and is not attached to a second time', async () => {
  // This window has not read its list of sessions again since: it does not know the terminal.
  const h = page({ list: [{ ...ONE, terminal: UUID }] });
  h.api.open();
  await settle();
  await h.press('Attach');
  assert.deepEqual([h.terminals, h.adopted], [[], [UUID]]);
  // It has ended since the page was drawn: then a new one.
  const later = page({ list: [{ ...ONE, terminal: UUID }] });
  later.api.open();
  await settle();
  later.list = [ONE];
  later.button('Attach').click(); // twice, before main has answered
  await later.press('Attach');
  assert.deepEqual([later.terminals.map(([folder, cloud]) => [folder, cloud.attach]), later.adopted], [[['/p', ID]], []]);
});

test('a text main would refuse is refused in the dialog, which keeps it', async () => {
  const h = page();
  for (const [text, why] of [['x'.repeat(20001), /too long: 20001 characters, and 20000 at most/], ['claude.ai/code/cse_01ABC', /link of a session/], [ID, /link of a session/], ['  ', /^Write what/]]) {
    h.api.startNew('/p');
    h.dialog().querySelector('#cs-text').value = text;
    await h.press('Start in the cloud');
    assert.match(h.text('.add-project-error'), why);
    assert.equal(h.dialog().querySelector('#cs-text').value, text);
    await h.press('Cancel');
    assert.equal(h.dialog(), null);
  }
  assert.deepEqual(h.terminals, []);
  h.api.startNew('/p');
  h.dialog().querySelector('#cs-text').value = ' Mend the net\n';
  await h.press('Start in the cloud');
  assert.deepEqual(h.terminals.map(([folder, cloud]) => [folder, cloud.start]), [['/p', 'Mend the net']]);
});

test('what was typed for a new one is there again after Cancel, and gone once it has started', async () => {
  const h = page();
  h.api.startNew('/p');
  const text = () => h.dialog().querySelector('#cs-text');
  text().value = 'Mend the net';
  text().emit('input');
  await h.press('Cancel');
  h.api.startNew('/p');
  assert.equal(text().value, 'Mend the net');
  await h.press('Start in the cloud');
  assert.equal(h.terminals.length, 1);
  h.api.startNew('/p');
  assert.equal(text().value, '');
});

test('Cancel holds, also while the settings are read', async () => {
  const h = page({ list: [ONE] });
  let answer;
  h.ctx.resolveDefaultSessionOptions = () => new Promise((resolve) => { answer = resolve; });
  h.api.open();
  await settle();
  await h.press('Take it over here');
  await h.press('Take over');
  await h.press('Cancel');
  answer({});
  await settle();
  assert.deepEqual(h.launched, []);
  h.ctx.resolveDefaultSessionOptions = async () => ({ worktree: true, preLaunchCmd: 'x' });
  await h.press('Take it over here');
  await h.press('Take over');
  assert.deepEqual(JSON.parse(JSON.stringify(h.launched)), [['/p', { preLaunchCmd: 'x', cloud: { takeOver: ID } }]]);
});

test('an Undo that did not work says so', async () => {
  // false: another window has added it again, and it is there.
  for (const [putBackCloudSession, says] of [[async () => false, ''], [async () => { throw new Error('disk full'); }, 'It could not be put back. Add it by its link.']]) {
    const h = page({ list: [ONE], api: { putBackCloudSession } });
    h.api.open();
    await settle();
    await h.press('Remove from this list');
    await h.press('Undo');
    assert.equal(h.text('.cs-note'), says);
  }
});

test('an Undo from the quick switcher says when it did not work, and when there is nothing to take back', async () => {
  for (const [putBackCloudSession, says] of [[async () => true, null], [async () => false, /^Nothing to take back: .* again$/], [async () => { throw new Error('disk full'); }, /could not be put back/]]) {
    const h = page({ list: [ONE], api: { putBackCloudSession } });
    const [kept, notes] = [[], []];
    h.ctx.window.UndoList = { add: (entry) => { kept.push(entry); return entry; } };
    h.ctx.showStatusNote = ({ text }) => notes.push(text);
    h.api.open();
    await settle();
    await h.press('Remove from this list');
    await kept[0].run();
    if (says) assert.match(notes[0], says); else assert.deepEqual(notes, []);
  }
});

test('when one was looked at is a time that is still true when the page stays open', async () => {
  const at = Date.now();
  const h = page({ list: [{ ...ONE, lookedAt: at }] });
  h.api.open();
  await settle();
  assert.equal(h.text('.cs-seen'), `Added by its link \u00b7 Last looked at here: ${new Intl.DateTimeFormat([], { dateStyle: 'medium', timeStyle: 'short' }).format(at)}`);
});

test('nothing is asked before the page is open, while its window is hidden, or after it is closed', async () => {
  let asked = 0;
  const h = page({ api: { cloudSessions: async () => { asked++; return []; } } });
  h.changed();
  await settle();
  assert.equal(asked, 0);
  h.api.open();
  await settle();
  assert.equal(asked, 1);
  assert.equal(h.text('.cs-note'), 'None yet. Start one, or add one by its link.');
  h.ctx.document.hidden = true;
  for (let i = 0; i < 5; i++) h.changed();
  await settle();
  assert.equal(asked, 1);
  h.ctx.document.hidden = false;
  h.ctx.historyPanel = null;
  h.changed();
  await settle();
  assert.equal(asked, 1);
});
