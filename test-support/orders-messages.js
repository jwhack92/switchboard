'use strict';
// test-support/orders-messages.js: messages that wait. Next messages, a message to all, one that is put at the
// prompt of another session ("Have it reviewed by", "Take my last message to") and one that is typed and sent
// with a button, while Claude asks, ends a turn, is stopped or goes on after a /clear, the user types, and pages
// load again. See test/orders-messages.test.js.

const { planOf, run, sessionFault, at, STEPS, short } = require('./orders-plans');

const win = (pick, windows) => 1 + pick(windows);
const no = (pick) => 1 + (pick(4) ? 0 : 1);
const both = (pick, windows) => [win(pick, windows), no(pick)];
const KINDS = {
  next: { often: 7, always: true, make: both },
  first: { often: 1, make: both },
  sendNow: { often: 2, make: both },
  remove: { often: 1, make: (pick, windows) => [...both(pick, windows), pick(2)] },
  pause: { often: 1, make: both },
  goOn: { often: 2, make: both },
  all: { often: 3, make: win },
  cancel: { often: 1, make: win },
  put: { often: 2, make: both },
  prompt: { often: 2, make: both },
  begins: { often: 3, make: no },
  endsTurn: { often: 7, always: true, make: (pick) => [no(pick), pick(5) ? 'done' : 'error'] },
  asks: { often: 3, make: no },
  answers: { often: 2, make: both },
  esc: { often: 1, make: both },
  types: { often: 1, make: both },
  enter: { often: 1, make: both },
  move: { often: 2, make: (pick, windows) => [win(pick, windows), no(pick), win(pick, windows)] },
  open: { often: 2, make: both },
  stop: { often: 1, make: both },
  clears: { often: 1, make: both },
  fork: { often: 1, make: no },
  reload: { often: 1, make: win },
  crash: { often: 1, make: win },
  close: { often: 1, make: win },
};

/** What the list says of a message that can have reached Claude. */
const MAY_BE_SENT = /look at the (?:terminal|session)/i;

/** A text of its own for each message, so that each can be found again. */
function text(world, kind) {
  world.texts ||= [];
  const one = { kind, text: `${kind} number ${world.texts.length + 1} please`, isRemoved: false };
  world.texts.push(one);
  return one;
}

const listOf = (world, id) => {
  const { main } = world;
  const live = main.resolveLiveSession(id).id;
  const saved = main.outside.getSetting(`nextMessages:${live}`);
  return { id: live, items: saved?.items || [], sent: saved?.sent || [], paused: !!saved?.paused, why: saved?.why || '' };
};
const call = async (page, ...args) => { const answer = await page.api.nextMessages(...args); if (answer?.error) page.failures.push(['next', answer.error]); return answer; };
async function remove(world, page, id, item) {
  const one = world.texts.find((other) => other.text === item.text);
  one.isRemoved = true;
  one.asked = (one.asked || 0) + 1; // another window can delete it at the same time, and only one of them is told that it did
  const answer = await call(page, 'remove', id, item.id);
  one.asked--;
  if (!answer.error) one.isGone = true;
  one.isRemoved = one.asked > 0 || !!one.isGone;
  return answer.error ? null : answer;
}
/** A key of the user. After an Enter of theirs, what the app had at the prompt can be sent, though it says that it did not do it. */
const typed = (...keys) => (world, [window, n]) => at(world, window, (scope, page, id) => {
  const entry = scope.openSessions.get(id(n));
  if (!entry || entry.closed) return;
  for (const data of keys) {
    if (data === '\r') world.hasEnter = true;
    page.names.PromptTyping.noteKey(entry, data);
    page.api.sendInput(entry.session.sessionId, data);
  }
});

const DOES = {
  ...STEPS,
  next: (world, [window, n]) => at(world, window, async (_scope, page, id) => { const one = text(world, 'next'); const answer = await call(page, 'add', id(n), one.text); one.isAdded = !answer?.error; }),
  first: (world, [window, n]) => at(world, window, async (_scope, page, id) => { const one = text(world, 'next'); const answer = await call(page, 'add', id(n), one.text, 0); one.isAdded = !answer?.error; }),
  sendNow: (world, [window, n]) => at(world, window, async (_scope, page, id) => { const [item] = listOf(world, id(n)).items; if (item && !MAY_BE_SENT.test(page.whys.get(id(n)))) await call(page, 'sendNow', id(n), item.id, page.whys.get(id(n)) || ''); }),
  /** isUndone: and back again at once, with the button that comes then. */
  remove: (world, [window, n, isUndone]) => at(world, window, async (_scope, page, id) => {
    const [item] = listOf(world, id(n)).items;
    const answer = item && await remove(world, page, id(n), item);
    if (answer && isUndone && !(await call(page, 'add', id(n), item.text, answer.at)).error) {
      const one = world.texts.find((other) => other.text === item.text);
      one.isRemoved = one.isGone = !listOf(world, id(n)).items.some((other) => other.text === item.text); // gone again by now
      one.isBack = world.hasEnter; // it can have been sent by hand while it was not in the list
    }
  }),
  pause: (world, [window, n]) => at(world, window, (_scope, page, id) => call(page, 'pause', id(n))),
  /** Where the window says that one may have been sent, the user looks, and deletes that first. */
  goOn: (world, [window, n]) => at(world, window, async (_scope, page, id) => {
    const why = page.whys.get(id(n)) || '';
    const sent = MAY_BE_SENT.test(why) && listOf(world, id(n)).items.find((item) => world.programs.some((one) => one.received.some((got) => got.text.includes(item.text))));
    if (sent) await remove(world, page, id(n), sent);
    await call(page, 'goOn', id(n), why);
  }),
  all: (world, window) => at(world, window, (scope, page) => page.api.messageAllCreate(text(world, 'all').text, [...scope.activePtyIds])),
  cancel: (world, window) => at(world, window, (scope, page) => { const message = scope.messageAllList.at(-1); return message && page.api.messageAllCancel(message.id, null); }),
  put: (world, [window, n]) => at(world, window, async (scope, page, id) => {
    const one = text(world, 'put');
    if (!scope.activePtyIds.has(id(n))) { one.isRemoved = true; return; }
    one.said = await page.names.TakeBack.deliver(id(n), one.text);
  }),
  /** A saved prompt that is sent at once (saved-prompts.js). */
  prompt: (world, [window, n]) => at(world, window, async (scope, page, id) => {
    const one = text(world, 'prompt');
    const entry = scope.openSessions.get(id(n));
    if (!entry) { one.isRemoved = true; return; }
    Object.assign(one, { id: id(n), page });
    const target = { id: id(n), entry };
    const { PromptTyping } = page.names;
    const answer = await PromptTyping.typeText(target, one.text, { onScreen: false, keep: true });
    one.said = answer.typed ? { ok: true, isSent: await PromptTyping.send(target, one.text, answer) } : { ok: false, said: answer.why };
  }),
  begins: async (world, n) => world.programs[n - 1].works(),
  endsTurn: async (world, [n, end]) => world.programs[n - 1].endTurn(end),
  asks: async (world, n) => world.programs[n - 1].ask(),
  answers: typed('1'), esc: typed('\x1b'), types: typed('mine '), enter: typed('\r'), clears: typed('/clear', '\r'),
};

// --- What has to hold ---

/** What came of the messages: nothing twice, nothing gone without a word, and what is said of it is true. */
function messageFault(world) {
  const { main } = world;
  const received = world.programs.flatMap((program) => program.received.map((one) => ({ ...one, no: program.no })));
  const ids = new Set(world.programs.flatMap((program) => program.ids));
  const lists = [...ids].map((id) => listOf(world, id)).filter((list, i, all) => all.findIndex((other) => other.id === list.id) === i);
  const isIn = (one) => lists.filter((list) => list.items.some((item) => item.text === one.text));
  const wrong = world.intoKnownQuestion.find((data) => world.texts?.some((one) => ['next', 'all'].includes(one.kind) && data.includes(one.text)));
  if (wrong) return { kind: 'typed into a question', data: wrong };
  for (const one of world.texts || []) {
    const exact = received.filter((got) => got.text === one.text);
    const any = received.filter((got) => got.text.includes(one.text));
    if (one.kind === 'all') continue;
    // Sent by hand while it was not in the list, and then brought back: that is what was asked for.
    if (any.length > (one.isBack ? 2 : 1)) return { kind: `${one.kind}: sent twice`, text: one.text, got: any };
    const places = isIn(one);
    if (one.kind === 'next') {
      if (places.length > 1) return { kind: 'next: in two lists', text: one.text };
      const wasSaid = lists.some((list) => list.sent.some((sent) => sent.text === one.text));
      if (wasSaid && !any.length && world.programs.every((program) => !program.isOver)) return { kind: 'next: said to be sent, and was not', text: one.text };
      if (any.length && places.length && !one.isBack && !(places[0].paused && MAY_BE_SENT.test(places[0].why))) return { kind: 'next: sent, and still in the list', text: one.text, why: places[0].why };
      if (!any.length && !places.length && one.isAdded && !one.isRemoved && !wasSaid) return { kind: 'next: gone without a word', text: one.text };
      if (exact.length !== any.length && !world.hasEnter) return { kind: 'next: sent with something else', text: one.text, got: any };
    }
    // Enter was pressed for it. Of a program, or a page, that has ended in that moment nobody can say more.
    const isOver = world.programs.some((program) => program.isOver && program.ids.includes(one.id)) || !world.windows.some(({ page }) => page === one.page);
    if (one.kind === 'prompt' && one.said?.isSent && !any.length && !isOver) return { kind: 'prompt: said to be sent, and was not', text: one.text };
  }
  for (const message of main.messageAll.snapshot()) {
    for (const copy of message.copies) {
      // A program that went on under another id has the copy of that one, and not of whoever runs under its first id by now.
      const isOfAnother = (other) => message.copies.some(({ sessionId }) => sessionId !== copy.sessionId && sessionId === other.ids.at(-1));
      const program = world.programs.find((other) => other.ids.includes(copy.sessionId) && !isOfAnother(other) && other.received.some((got) => got.text.includes(message.text)));
      const count = program ? program.received.filter((got) => got.text.includes(message.text)).length : 0;
      if (count > 1) return { kind: 'all: sent twice', text: message.text, got: program.received };
      const isUnsure = copy.state === 'dropped' && ['lost', 'stuck', 'asks'].includes(copy.reason);
      if (count && copy.state !== 'sent' && !isUnsure && !world.hasEnter) return { kind: 'all: sent, and said not to be', text: message.text, state: copy.state, reason: copy.reason };
      if (!count && copy.state === 'sent') return { kind: 'all: said to be sent, and was not', text: message.text, session: short(copy.sessionId) };
      if (copy.state === 'sending') return { kind: 'all: never ends', text: message.text };
      if (copy.state === 'waiting' && copy.reason === null) return { kind: 'all: waits without a reason', text: message.text, session: short(copy.sessionId) };
    }
  }
  for (const list of lists) {
    const { session } = main.resolveLiveSession(list.id);
    const isRunning = !!session && !session.exited;
    if (!list.items.length || list.paused) continue;
    if (!isRunning) return { kind: 'next: goes on in a session that has ended', id: short(list.id) };
    const program = world.programs.find((one) => one.pty === session.pty);
    if (main.registry.ownerId(list.id) !== null && program.state === 'idle' && !program.box) return { kind: 'next: stands still', id: short(list.id), items: list.items.map((one) => one.text) };
  }
  // Both windows say the same.
  const messages = JSON.stringify(main.messageAll.snapshot());
  for (const { id, win: { isGone }, page } of world.windows) {
    if (isGone) continue;
    if (JSON.stringify(page.scope.messageAllList) !== messages) return { kind: 'all: another list', window: id };
    for (const list of lists) {
      const [{ hint }] = page.names.NextMessages.menuItems({ sessionId: list.id });
      const is = list.items.length ? `${list.items.length}${list.paused ? ', paused' : ''}` : '';
      if (hint !== is) return { kind: 'next: another number', window: id, id: short(list.id), says: hint, is };
    }
  }
  return sessionFault(world);
}

/** Claude ends its turns, and gets its answers, until nothing new comes of it. */
async function end(world) {
  let before = null;
  for (let i = 0; i < 14; i++) {
    await world.rest(i ? 13000 : 130000);
    const now = JSON.stringify([world.programs.map((one) => [one.received.length, one.state]), world.settings.size]);
    if (now === before) break;
    before = now;
    for (const program of world.programs) { program.answer(); }
    await world.rest(2000);
    for (const program of world.programs) program.endTurn();
  }
  await world.rest(45000);
}

module.exports = { planOf: (seed, options) => planOf(seed, KINDS, options), faultOf: (plan, options) => run(plan, DOES, messageFault, { ...options, end }) };
