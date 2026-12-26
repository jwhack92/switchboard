'use strict';
// The entry of the View menu for the texts on the cards: its tick, and what they cost today (public/card-texts-switch.js).
// How it stands in the menu: view-menu.test.js. In the app: npm run smoke -- --active-top

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { MODELS } = require('../card-texts');
const { load } = require('../test-support/source-cut');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'public', 'card-texts-switch.js'), 'utf8');
const one = (runs, tokens, usd) => ({ runs, tokens, usd });
const none = one(0, 0, 0);
const cards = (today, week = today) => ({ today: { cards: today, notes: one(9, 9, 9), speech: none }, week: { cards: week, notes: none, speech: none }, month: { cards: week, notes: none, speech: none } });
const settled = () => new Promise((resolve) => setTimeout(resolve, 5));

/** use: what main has counted; global: the settings; answer(patch): what main says to a save. */
async function boot({ use = cards(one(48, 96000, 0.041), one(260, 510000, 0.11)), global = {}, answer = () => ({ ok: true }), ...api } = {}) {
  const h = { use, asked: 0, saved: [], notes: [], cleared: [], listeners: {}, aheadMs: 0, written: [] };
  const on = (name) => (fn) => { h.listeners[name] = fn; };
  h.tell = (name, ...args) => h.listeners[name](...args);
  const window = {
    OwnUse: require('../public/own-use'),
    api: {
      ownUse: async () => { h.asked += 1; return h.use; }, onOwnUseChanged: on('use'), onSettingsChanged: on('settings'), getSetting: async () => global,
      mergeSetting: async (key, patch) => { h.saved.push([key, { ...patch }]); return answer(patch); }, ...api,
    },
  };
  load(SOURCE, { file: 'public/card-texts-switch.js', globals: {
    window, showStatusNote: (note) => h.notes.push(note), clearStatusNote: (key) => h.cleared.push(key), failureReason: (error) => String(error?.message || error || ''),
    Date: class extends Date { constructor(...args) { super(...(args.length ? args : [Date.now() + h.aheadMs])); } },
  } });
  await settled();
  const part = window.CardTextsSwitch;
  /** As the menu that opens has it, and from then on what is written into it. */
  h.open = () => { const now = part.now(); now?.onRow((change) => h.written.push([change.isOn, change.hint])); return now; };
  h.says = () => { const now = part.now(); return now && [now.label, now.isOn, now.hint]; };
  return Object.assign(h, { turn: part.turn });
}

test('it says who writes, whether that is on, and what it cost today; nothing of a cost before there is one', async () => {
  const says = async (options) => (await boot(options)).says();
  assert.deepEqual(await says(), ['Descriptions by Haiku', true, '$0.04 today']);
  assert.deepEqual(await says({ use: cards(none) }), ['Descriptions by Haiku', true, '']);
  assert.deepEqual(await says({ use: null }), ['Descriptions by Haiku', true, '']);
  assert.deepEqual(await says({ use: cards(one(1, 900, 0.0004)), global: { cardTextModel: 'claude-sonnet-5-6' } }), ['Descriptions by Sonnet', true, 'under $0.01 today']);
  assert.deepEqual(await says({ global: { cardTexts: false } }), ['Descriptions by Haiku', false, '$0.04 today']);
  assert.equal((await boot()).open().title, 'What each card says of its session. Today 48 texts, 96K tokens, about $0.04. Last 7 days $0.11, at list price.');
});

test('until the settings were read there is no entry: nobody knows whether it is on', async () => {
  let answer;
  const h = await boot({ getSetting: () => new Promise((resolve) => { answer = resolve; }) });
  assert.equal(h.says(), null);
  answer({ cardTexts: false });
  await settled();
  assert.equal(h.says()[1], false);
});

test('the number goes on in the open menu as main counts', async () => {
  const h = await boot();
  h.open();
  await settled();
  h.written.length = 0;
  h.tell('use', cards(one(49, 98000, 0.052)));
  assert.deepEqual(h.written, [[true, '$0.05 today']]);
});

test('an answer that is older than what main has told since is not shown', async () => {
  const answers = [];
  const h = await boot({ ownUse: () => new Promise((resolve) => answers.push(resolve)) });
  h.tell('use', cards(one(2, 2000, 0.09)));
  answers[0](cards(one(1, 1000, 0.03)));
  await settled();
  assert.equal(h.says()[2], '$0.09 today');
});

test('after midnight the cost of yesterday is not that of today, and the menu asks for the new one', async () => {
  const h = await boot();
  h.aheadMs = 24 * 3600 * 1000;
  h.use = cards(one(1, 2000, 0.02));
  assert.equal(h.open().hint, '');
  await settled();
  assert.deepEqual(h.written.at(-1), [true, '$0.02 today']);
});

test('it saves the one setting, shows it at once, and follows other windows', async () => {
  const h = await boot();
  const saved = h.turn();
  assert.deepEqual(h.says(), ['Descriptions by Haiku', false, '$0.04 today'], 'before main has answered');
  await saved;
  assert.deepEqual([h.saved, h.says()[1], h.notes], [[['global', { cardTexts: false }]], false, []]);
  h.open();
  h.written.length = 0;
  h.tell('settings', { cardTexts: true });
  assert.deepEqual(h.written, [[true, '$0.04 today']], 'also in the open menu');
  h.tell('settings', { terminalFontSize: 14 });
  assert.equal(h.says()[1], true);
  h.tell('settings', { cardTextModel: 'claude-sonnet-5-6' });
  assert.equal(h.says()[0], 'Descriptions by Sonnet');
});

test('what main says to the first of two quick clicks does not turn it round for a moment', async () => {
  const waiting = [];
  const h = await boot({ answer: () => new Promise((resolve) => waiting.push(resolve)) });
  const both = [h.turn(), h.turn()];
  await settled();
  assert.equal(h.says()[1], true);
  h.tell('settings', { cardTexts: false });
  waiting[0]({ ok: true });
  await both[0];
  assert.equal(h.says()[1], true);
  h.tell('settings', { cardTexts: true });
  waiting[1]({ ok: true });
  await both[1];
  assert.deepEqual([h.says()[1], h.saved.length], [true, 2]);
});

test('when it could not be saved the tick goes back, also in the open menu, and a sentence says so', async () => {
  for (const answer of [() => ({ ok: false, error: 'The disk is full.' }), () => { throw new Error('The disk is full.'); }]) {
    const h = await boot({ answer });
    const saved = h.turn();
    assert.equal(h.open().isOn, false);
    await saved;
    assert.deepEqual([h.says()[1], h.written.at(-1)[0], h.notes.map(({ text, error }) => [text, error])], [true, true, [['The descriptions were not turned off. The disk is full.', true]]]);
    assert.ok(h.notes[0].ms > 0);
    await h.turn();
    assert.deepEqual(h.cleared, ['card-texts-switch', 'card-texts-switch'], 'the next click takes the sentence away');
  }
});

test('the name is that of the model main writes with, also for one it does not know', async () => {
  const named = async (cardTextModel) => (await boot({ global: { cardTextModel } })).says()[0].split(' ').at(-1);
  assert.deepEqual([...await Promise.all(MODELS.map(named)), await named('claude-sonnet-4'), await named(7)], ['Haiku', 'Sonnet', 'Haiku', 'Haiku']);
});
