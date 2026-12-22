'use strict';
// public/program-notice.js: the notice that the program on disk is another one, and
// the line in Settings, with a few stand-in elements for the page.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'public', 'program-notice.js'), 'utf8');
const settle = () => new Promise((resolve) => setImmediate(resolve));

async function boot({ state = {}, answer = true } = {}) {
  const h = { did: [], asked: [], state: { where: 'Installed in /opt.', changed: false, notice: false, running: 0, ...state } };
  h.element = () => {
    const on = {};
    return {
      children: [], isConnected: true,
      get firstChild() { return this.children[0]; },
      setAttribute() {}, append(...nodes) { this.children.push(...nodes); }, replaceChildren() { this.children = []; },
      contains(node) { return this.children.includes(node); },
      addEventListener: (type, listener) => { on[type] = listener; }, fire: (type, event) => on[type](event),
      focus: () => h.did.push('focus'),
    };
  };
  const window = {
    api: {
      getProgramState: async () => h.state, onProgramChanged: (listener) => { h.changed = listener; },
      dismissProgramNotice: () => h.did.push('later'), restartProgram: async () => h.did.push('restart'),
    },
  };
  vm.runInNewContext(SOURCE, {
    window, document: { createElement: h.element, body: { appendChild: (el) => { h.region = el; } } },
    confirmDialog: async (message) => { h.asked.push(message); return answer; },
  }, { filename: 'public/program-notice.js' });
  await settle();
  h.window = window;
  h.press = async (label) => { h.region.children.find((el) => el.textContent === label).fire('click'); await settle(); await settle(); };
  return h;
}

test('program notice: nothing until main says so, one notice however often it does', async () => {
  const h = await boot();
  assert.equal(h.region.children.length, 0);
  h.changed();
  h.changed();
  assert.deepEqual(h.region.children.map((el) => el.textContent), ['Switchboard was updated on disk.', 'Restart', 'Later']);
});

test('program notice: Later takes it away and gives the keyboard back', async () => {
  const h = await boot();
  h.changed();
  const terminal = h.element();
  h.region.fire('focusin', { relatedTarget: terminal });
  h.region.fire('focusin', { relatedTarget: h.region.children[1] }); // from Restart to Later
  await h.press('Later');
  assert.equal(h.region.children.length, 0);
  assert.deepEqual(h.did, ['focus', 'later']);
});

test('program notice: it is back after the page was loaded again', async () => {
  assert.equal((await boot({ state: { changed: true, notice: true } })).region.children.length, 3);
});

test('program notice: a restart asks when sessions would end, and only then', async () => {
  const none = await boot();
  none.changed();
  await none.press('Restart');
  assert.deepEqual([none.asked, none.did], [[], ['restart']]);

  const two = await boot({ state: { running: 2 }, answer: false });
  two.changed();
  await two.press('Restart');
  assert.match(two.asked[0], /^The 2 sessions that are running end\. /);
  assert.deepEqual(two.did, []);
  assert.equal(two.region.children.length, 3);
});

test('program notice: Settings say where the program is, with a Restart when it changed', async () => {
  const h = await boot();
  const line = h.element();
  await h.window.showProgramPlace(line);
  assert.deepEqual([line.textContent, line.children.length], ['Installed in /opt.', 0]);
  h.state.changed = true;
  await h.window.showProgramPlace(line);
  assert.equal(line.children[1].textContent, 'Restart');
});
