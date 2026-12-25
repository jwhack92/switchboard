'use strict';
// The line at the end of Active with what the texts on the cards cost, its switch, and the box over it
// (public/card-texts-line.js), in the real list on a page without a browser.
// With a real session and a text of the stand-in: npm run smoke -- --active-top

const test = require('node:test');
const assert = require('node:assert/strict');
const { listPage } = require('../test-support/list-page');
const { MODELS } = require('../card-texts');
const { cut, load } = require('../test-support/source-cut');

const one = (runs, tokens, usd) => ({ runs, tokens, usd });
const none = one(0, 0, 0);
const cards = (today, week = today, month = week) => ({ today: { cards: today, notes: one(9, 9, 9), speech: none }, week: { cards: week, notes: none, speech: none }, month: { cards: month, notes: none, speech: none } });
const settled = () => new Promise((resolve) => setTimeout(resolve, 5));
const PROJECTS = () => [{ projectPath: '/w/live', sessions: ['run', 'old'].map((sessionId) => ({ sessionId, modified: new Date().toISOString() })) }];

/** use: what main has counted; global: the settings; answer(patch): what main says to a save. */
async function boot({ use = cards(one(48, 96000, 0.041), one(260, 510000, 0.11), one(900, 1250000, 0.4)), global = {}, answer = () => ({ ok: true }), running = ['run'], ...more } = {}) {
  const h = { use, asked: 0, saved: [], notes: [], cleared: [], shown: [], listeners: {}, aheadMs: 0 };
  const on = (name) => (fn) => (h.listeners[name] ||= []).push(fn);
  h.tell = (name, ...args) => { for (const fn of h.listeners[name] || []) fn(...args); };
  const page = listPage({
    projects: PROJECTS(), onTop: true, activePtyIds: new Set(running),
    api: {
      ownUse: async () => { h.asked += 1; return h.use; }, onOwnUseChanged: on('use'), onSettingsChanged: on('settings'), getSetting: async () => global,
      mergeSetting: async (key, patch) => { h.saved.push([key, { ...patch }]); return answer(patch); },
      sessionNow: async () => null, sessionBranch: async () => null,
    },
    Date: class extends Date { constructor(...args) { super(...(args.length ? args : [Date.now() + h.aheadMs])); } static now() { return Date.now() + h.aheadMs; } },
    showStatusNote: (note) => h.notes.push(note), clearStatusNote: (key) => h.cleared.push([key, h.notes.length]), failureReason: (error) => String(error?.message || error || ''),
    viewHistory: { during: (run) => run() }, closeCoveringViews() {}, SettingsFind: { show: (id) => h.shown.push(id) },
    ...more,
  });
  await settled();
  const find = (selector) => page.page.document.querySelector(selector);
  const mouse = (selector, type = 'click', detail = 1) => page.page.dispatch(find(selector), { type, detail });
  return Object.assign(h, page, { find, mouse,
    line: () => page.byId('card-texts-line'), says: () => find('.texts-words')?.textContent, isOn: () => find('.texts-switch').getAttribute('aria-checked'), box: () => page.byId('card-texts-use'),
    rows: () => page.byId('card-texts-use').querySelectorAll('.texts-row').map((row) => row.children.map((cell) => cell.textContent)) });
}

test('it says who writes and what that cost today, and nothing of a cost before there is one', async () => {
  const h = await boot();
  assert.equal(h.says(), 'Descriptions by Haiku · $0.04 today');
  assert.deepEqual([h.isOn(), h.find('.texts-switch').getAttribute('role'), h.find('.texts-switch').getAttribute('aria-label')], ['true', 'switch', 'Descriptions by Haiku']);
  assert.equal((await boot({ use: cards(none) })).says(), 'Descriptions by Haiku');
  assert.equal((await boot({ use: null })).says(), 'Descriptions by Haiku');
  assert.equal((await boot({ use: cards(one(1, 900, 0.0004)), global: { cardTextModel: 'claude-sonnet-5-6' } })).says(), 'Descriptions by Sonnet · under $0.01 today');
  assert.equal((await boot({ global: { cardTexts: false } })).says(), 'Descriptions by Haiku · off · $0.04 today');
  assert.equal((await boot({ use: cards(none), global: { cardTexts: false } })).says(), 'Descriptions by Haiku · off');
});

test('until the settings were read it does not say that it is on', async () => {
  let answer;
  const h = await boot({ api: { ownUse: async () => null, getSetting: () => new Promise((resolve) => { answer = resolve; }), sessionNow: async () => null, sessionBranch: async () => null } });
  assert.ok(h.line().classList.contains('is-unknown'));
  answer({ cardTexts: false });
  await settled();
  assert.deepEqual([h.line().classList.contains('is-unknown'), h.isOn()], [false, 'false']);
});

test('it is the end of Active while there is a card: not in All, not during a search, not without the cards', async () => {
  const h = await boot();
  const order = () => h.list.children.map((el) => el.id).filter((id) => ['active-top', 'card-texts-line', 'others-fold'].includes(id));
  assert.deepEqual(order(), ['active-top', 'card-texts-line', 'others-fold']);
  h.click('others-head');
  assert.deepEqual(order(), ['active-top', 'others-fold'], 'All');
  h.click('others-head');
  assert.ok(h.line());
  h.context.searchMatchIds = new Set(['old']);
  h.draw();
  assert.equal(h.line(), null, 'a search');
  h.context.searchMatchIds = null;
  h.draw();
  assert.ok(h.line());
  h.context.ActiveTop.toggle();
  assert.equal(h.line(), null, 'the cards turned off');
  assert.equal((await boot({ running: [] })).line(), null, 'nothing runs');
});

test('the number goes on as main counts, with no other question, and stays when the list is drawn again', async () => {
  const h = await boot();
  assert.equal(h.asked, 1);
  h.tell('use', cards(one(49, 98000, 0.052)));
  assert.equal(h.says(), 'Descriptions by Haiku · $0.05 today');
  h.draw();
  h.context.ActiveTop.tick();
  assert.deepEqual([h.says(), h.asked], ['Descriptions by Haiku · $0.05 today', 1]);
});

test('an answer that is older than what main has told since is not shown', async () => {
  const answers = [];
  let tell;
  const h = await boot({ api: { ownUse: () => new Promise((resolve) => answers.push(resolve)), onOwnUseChanged: (fn) => { tell = fn; }, getSetting: async () => ({}), sessionNow: async () => null, sessionBranch: async () => null } });
  tell(cards(one(2, 2000, 0.09)));
  answers[0](cards(one(1, 1000, 0.03)));
  await settled();
  assert.equal(h.says(), 'Descriptions by Haiku · $0.09 today');
});

test('after midnight "today" is asked for anew, and when the window is seen again', async () => {
  const h = await boot();
  h.aheadMs = 24 * 3600 * 1000;
  h.use = cards(none, one(48, 96000, 0.041));
  h.context.ActiveTop.tick();
  await settled();
  assert.deepEqual([h.says(), h.asked], ['Descriptions by Haiku', 2]);
  h.context.ActiveTop.tick();
  assert.equal(h.asked, 2);
  h.page.document.hidden = false;
  h.context.matchMedia = () => ({ matches: true });
  h.page.dispatch(h.page.document.body, { type: 'visibilitychange' });
  await settled();
  assert.equal(h.asked, 3);
});

test('the switch saves the one setting, shows it at once, and follows other windows', async () => {
  const h = await boot();
  h.mouse('.texts-switch');
  assert.deepEqual([h.isOn(), h.says()], ['false', 'Descriptions by Haiku · off · $0.04 today'], 'before main has answered');
  await settled();
  assert.deepEqual([h.saved, h.isOn(), h.notes], [[['global', { cardTexts: false }]], 'false', []]);
  h.tell('settings', { cardTexts: true });
  assert.deepEqual([h.isOn(), h.says()], ['true', 'Descriptions by Haiku · $0.04 today']);
  h.tell('settings', { terminalFontSize: 14 });
  assert.equal(h.isOn(), 'true');
  h.tell('settings', { cardTextModel: 'claude-sonnet-5-6' });
  assert.equal(h.says(), 'Descriptions by Sonnet · $0.04 today');
});

test('what main says to the first of two quick clicks does not turn the switch round for a moment', async () => {
  const waiting = [];
  const h = await boot({ answer: () => new Promise((resolve) => waiting.push(resolve)) });
  h.mouse('.texts-switch');
  h.mouse('.texts-switch');
  assert.equal(h.isOn(), 'true');
  h.tell('settings', { cardTexts: false });
  waiting[0]({ ok: true });
  await settled();
  assert.equal(h.isOn(), 'true');
  h.tell('settings', { cardTexts: true });
  waiting[1]({ ok: true });
  await settled();
  assert.deepEqual([h.isOn(), h.saved.length], ['true', 2]);
});

test('when it could not be saved the switch goes back, and a sentence says so', async () => {
  for (const answer of [() => ({ ok: false, error: 'The disk is full.' }), () => { throw new Error('The disk is full.'); }]) {
    const h = await boot({ answer });
    h.mouse('.texts-switch');
    assert.equal(h.isOn(), 'false');
    await settled();
    assert.deepEqual([h.isOn(), h.notes.map(({ text, error }) => [text, error])], ['true', [['The descriptions were not turned off. The disk is full.', true]]]);
    h.mouse('.texts-switch');
    assert.deepEqual([h.cleared.at(-1), h.notes[0].ms > 0], [['card-texts-line', 1], true], 'the next click takes the sentence away, and time does');
  }
});

test('the name is that of the model main writes with, also for one it does not know', async () => {
  const named = async (cardTextModel) => (await boot({ global: { cardTextModel } })).says().split(' ')[2];
  assert.deepEqual([...await Promise.all(MODELS.map(named)), await named('claude-sonnet-4'), await named(7)], ['Haiku', 'Sonnet', 'Haiku', 'Haiku']);
});

test('a press on it leaves the keyboard where it is, and one that it has stays when the list is drawn', async () => {
  const h = await boot();
  assert.equal(h.mouse('.texts-switch', 'mousedown').defaultPrevented, true);
  assert.equal(h.mouse('.texts-words', 'mousedown').defaultPrevented, true);
  // morphdom keeps an element by its id: so each that can have the keyboard has one.
  for (const button of h.line().querySelectorAll('button')) assert.ok(button.id);
});

test('a click on the words opens the numbers of today, 7 and 30 days, which go on while it is open', async () => {
  const h = await boot();
  h.mouse('.texts-words');
  assert.deepEqual(h.rows(), [['Today', '48', '96K', '$0.04'], ['7 days', '260', '510K', '$0.11'], ['30 days', '900', '1.3M', '$0.40']]);
  assert.match(h.box().textContent, /At list price\. With a plan it is part of your usage, not extra money\./);
  assert.deepEqual([h.find('.texts-words').getAttribute('aria-expanded'), h.page.document.activeElement], ['true', h.box()]);
  h.tell('use', cards(one(1200, 97000, 0.06)));
  assert.deepEqual(h.rows()[0], ['Today', '1,200', '97K', '$0.06']);
  h.draw();
  assert.deepEqual([!!h.box(), h.find('.texts-words').getAttribute('aria-expanded')], [true, 'true'], 'a draw of the list leaves it');
  assert.ok(!h.list.contains(h.box()), 'it changes no height in the list');
});

test('the box goes with its line when the cards get another height, and closes when the line is out of view', async () => {
  const h = await boot();
  Object.assign(h.list, { clientHeight: 600, getBoundingClientRect: () => ({ left: 0, right: 340, top: 0, bottom: 600 }) });
  h.mouse('.texts-words');
  const { layoutSidebar } = load(cut('public/sidebar-layout.js', 'function layoutSidebar(', '// The second click of a double click'), {
    file: 'public/sidebar-layout.js',
    globals: { window: { CardTextsLine: h.context.CardTextsLine }, sidebarList: h.list, fitRows() {}, updateEdgeChips() {}, SidebarMotion: { isHeld: () => false, places: () => null, slide() {} } },
  });
  const put = (top) => { Object.assign(h.line(), { getBoundingClientRect: () => ({ top, bottom: top + 28 }) }); layoutSidebar(); };
  put(400);
  const before = h.box().style.bottom;
  put(460);
  assert.equal(parseInt(before, 10) - parseInt(h.box().style.bottom, 10), 60);
  put(640);
  assert.equal(h.box(), null);
});

test('Escape, a press elsewhere and the words again close it, and the keyboard goes back', async () => {
  const h = await boot();
  const terminal = h.page.make('textarea');
  const isBack = () => !h.box() && h.page.document.activeElement === terminal && h.find('.texts-words').getAttribute('aria-expanded') === 'false';
  for (const closes of [() => h.page.press('Escape'), () => h.page.dispatch(h.byId('si-run'), { type: 'pointerdown' }), () => h.mouse('.texts-words')]) {
    terminal.focus();
    h.mouse('.texts-words');
    assert.ok(h.box());
    closes();
    assert.ok(isBack(), String(closes));
  }
  // Opened from the words with a key, it goes on there.
  h.find('.texts-words').focus();
  h.mouse('.texts-words');
  h.page.press('Escape');
  assert.equal(h.page.document.activeElement, h.find('.texts-words'));
  // The second click of a double click is no click on the words again.
  h.mouse('.texts-words');
  h.mouse('.texts-words', 'click', 2);
  assert.ok(h.box());
  // The switch belongs to it, and with the line it goes.
  h.page.dispatch(h.find('.texts-switch'), { type: 'pointerdown' });
  assert.ok(h.box());
  h.click('others-head');
  assert.equal(h.box(), null);
});

test('its button opens the setting', async () => {
  const h = await boot();
  h.mouse('.texts-words');
  h.find('.texts-settings').click();
  assert.deepEqual([h.box(), h.shown], [null, ['sv-card-texts']]);
});

test('where the cards are rows, its height is not given to the rows', async () => {
  const h = await boot();
  for (const id of ['card-texts-line', 'others-head']) h.byId(id).offsetHeight = 28;
  let px = null;
  Object.assign(h.list, { clientHeight: 22 + 28 + 28 + 30, style: { getPropertyValue: () => '', setProperty: (_name, value) => { px = value; } } });
  load(cut('public/sidebar-layout.js', 'function fitRows(', '/**\n * After every render'), {
    file: 'public/sidebar-layout.js',
    globals: { window: {}, FOLDER_UNDER_PX: 300, UNDER_NAME_PX: 12, countLinePx: () => 22, sidebarList: h.list, SidebarModel: h.context.SidebarModel, SidebarMotion: h.context.SidebarMotion },
  }).fitRows();
  assert.equal(px, '30px');
});

test('its height in the style sheet is the one the cards are counted with', () => {
  const read = (file) => require('fs').readFileSync(require('path').join(__dirname, '..', 'public', file), 'utf8');
  const [, px] = /TEXTS_LINE_PX = (\d+)/.exec(read('active-model.js'));
  assert.match(read('card-texts-line.css'), new RegExp(`\\.card-texts-line \\{[^}]*\\bheight: ${px}px`));
});
