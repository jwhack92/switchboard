'use strict';
// What main sends while the scripts of the page still run (preload.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const settled = () => new Promise(setImmediate);

/** A task for each message, as in a page: Node takes all that are there in one. */
class Channel {
  constructor() {
    this.port2 = { onmessage: null };
    this.port1 = { postMessage: () => setImmediate(() => this.port2.onmessage()), close() {} };
  }
}

/** The preload as a page has it. send: a message of main; answers: how each question is answered; allRan: the last script has run. */
function page(readyState) {
  const heard = new Map();
  const answers = [];
  const ipcRenderer = {
    on: (channel, listener) => heard.set(channel, [...heard.get(channel) || [], listener]),
    invoke: () => new Promise((resolve, reject) => { answers.push({ resolve, reject }); }),
    send() {},
  };
  const waiting = [];
  const document = { readyState, addEventListener: (name, listener) => { assert.equal(name, 'DOMContentLoaded'); waiting.push(listener); } };
  let api = null;
  const failed = [];
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../preload.js'), 'utf8'), {
    require: () => ({ ipcRenderer, contextBridge: { exposeInMainWorld: (_name, value) => { api ??= value; } } }),
    process, console, document, MessageChannel: Channel, performance, reportError: (err) => failed.push(err.message),
  });
  return {
    api, failed, answers,
    send: (channel, ...values) => heard.get(channel).forEach((listener) => listener({}, ...values)),
    allRan: async () => { waiting.forEach((listener) => listener()); for (let i = 0; i < 20; i++) await settled(); },
  };
}

test('what main says while the scripts of the page run is heard when all have, in its order', async () => {
  const { api, send, allRan, failed } = page('loading');
  const heard = [];
  api.onStatusUpdate((text) => { heard.push(text); });
  api.onStatusUpdate((text) => { if (text === 'one') throw new Error('it needs what is missing'); });
  api.onProjectsChanged((reason) => { heard.push(reason); });
  send('status-update', 'one');
  send('projects-changed', 'two');
  send('status-update', 'three');
  assert.deepEqual(heard, []);
  await allRan();
  assert.deepEqual(heard, ['one', 'two', 'three']);
  assert.deepEqual(failed, ['it needs what is missing'], 'the others were heard all the same');
  send('status-update', 'four');
  assert.equal(heard.at(-1), 'four', 'from then on at once');
});

test('an answer stays between the messages it came between, and so does what the page does with it', async () => {
  const { api, send, answers, allRan } = page('loading');
  const seen = [];
  const later = async (word) => { for (let i = 0; i < 5; i++) await null; seen.push(word); };
  api.onTerminalData((_id, text) => { seen.push(text); });
  api.openTerminal('a').then(() => later('open'));
  api.getPlans().catch((err) => later(err.message));
  api.getStats().then(() => seen.push('stats'));
  send('terminal-data', 'a', 'before');
  answers[0].resolve({ ok: true });
  await settled();
  send('terminal-data', 'a', 'after');
  answers[1].reject(new Error('no plans'));
  await settled();
  send('terminal-data', 'a', 'last');
  assert.deepEqual(seen, []);
  await allRan();
  assert.deepEqual(seen, ['before', 'open', 'after', 'no plans', 'last']);
  answers[2].resolve({});
  await settled();
  assert.equal(seen.at(-1), 'stats', 'asked early and answered late: nothing holds it any more');
});

test('what comes while the rest is handed over waits behind it', async () => {
  const { api, send, answers, allRan } = page('loading');
  const seen = [];
  api.onTerminalData((_id, text) => { seen.push(text); });
  api.openTerminal('a').then(() => { seen.push('open'); send('terminal-data', 'a', 'during'); });
  answers[0].resolve({});
  await settled();
  send('terminal-data', 'a', 'waiting');
  await allRan();
  assert.deepEqual(seen, ['open', 'waiting', 'during']);
});

test('a long queue is handed over in pieces, so that a key comes between', async () => {
  const { api, send, allRan } = page('loading');
  const seen = [];
  api.onTerminalData((_id, text) => { for (const end = performance.now() + 3; performance.now() < end;); seen.push(text); });
  for (let i = 0; i < 12; i++) send('terminal-data', 'a', i);
  let between = null;
  setImmediate(() => { between = seen.length; });
  await allRan();
  assert.deepEqual(seen, Array.from({ length: 12 }, (_, i) => i));
  assert.ok(between > 0 && between < 12, `${between} of 12 had come`);
});

test('no script of a page is a module', () => {
  for (const file of fs.readdirSync(path.join(__dirname, '../public')).filter((name) => name.endsWith('.html'))) {
    assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '../public', file), 'utf8'), /<script[^>]*type=["']module/, `${file}: its messages and answers wait for all scripts (preload.js)`);
  }
});

test('in a page that is there already nothing waits', () => {
  const { api, send } = page('complete');
  const heard = [];
  api.onStatusUpdate((text) => { heard.push(text); });
  send('status-update', 'one');
  assert.deepEqual(heard, ['one']);
});
