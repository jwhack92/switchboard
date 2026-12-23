// The page of the small window that shows what waits for the user (answer-box.js in
// the root): one session at a time, the oldest first. A question with its choices
// as buttons, or what a finished session said last and a field for the next message.
//
// Nothing pressed for the program before may answer here:
//   - no key counts until none was pressed for QUIET_MS, but Escape. Not "until an
//     arrow or Tab": those may just as well be meant for the other program, and the
//     Enter after them would answer
//   - the same begins anew with every other question that comes to stand here, and
//     when this window gets the keyboard back from another program. A click ends it
//   - the keyboard is on the question, not on an answer. A number brings it to that
//     choice, Enter sends it
//
// A text that is being written stays under the eyes and the keys of its user: when its
// session no longer waits meanwhile, nothing takes its place.
//
// Escape closes when it is let go, and so does Enter on a button that closes: held
// down, it would go on into the window that gets the keyboard then.
//
// Reads when called: makeEl, makeIn (utils.js), QuestionCard (question-card.js),
// ScheduleRunText (schedule-run-text.js), window.api (answer-box-preload.js).

(function () {
  'use strict';

  const QUIET_MS = 500;
  const READ_MS = 100;  // so long the window waits for the question before it comes without
  const OVER_MS = 2000; // so long it says that nothing waits
  const UNREAD_MS = 5000;
  const SETTLE_MS = 600; // SETTLE_MS of question-card.js: a press sooner after a change was meant for what stood there before
  const CHANGED = 'It has just changed: look, and press again.';
  const KEYS = { asks: 'A number, then Enter', done: 'Enter sends · Shift+Enter: new line' };

  const byId = (id) => document.getElementById(id);
  const [countEl, place, says, openButton, seenButton, nextButton, keysEl, closeButton] = ['count', 'card-place', 'says', 'open', 'seen', 'next', 'keys', 'close'].map(byId);

  let isOpen = false;
  let turn = 0;            // counts the openings: what an older one waited for is not for this one
  let items = [];
  let card = null;         // { row, looks, el, busy, sentAt, movedAt, field, status, text, isLeft }: what stands here. isLeft: only for the text in its field
  const handled = new Map(); // id → what was answered or read here, until main says something newer
  const draftOf = (id) => `answer:${id}`; // a text not sent yet (typed-drafts.js)
  let quietFrom = 0;
  let isAwake = false;     // keys count
  let reading = false;
  let isOld = false;
  let overTimer = null;
  let release = null;      // { key, run }: done when that key is let go

  // --- What stands here ---

  /** Whether that was dealt with here, and main only does not know yet. */
  function isHandled(row) {
    const was = handled.get(row.sessionId);
    if (!was) return false;
    // One that cannot be read may be the next one already: it is not kept back for long.
    const isSame = was.kind === row.kind && was.since === row.since && (row.kind === 'done' || (row.question
      ? row.question.answered || row.question.asked === null || row.question.asked === was.asked : Date.now() - was.atMs < UNREAD_MS));
    if (!isSame) handled.delete(row.sessionId);
    return isSame;
  }

  /** What was read of the questions stays until it is read anew. */
  function take(rows) {
    const had = new Map(items.map((row) => [row.sessionId, row]));
    items = rows.filter((row) => !isHandled(row) && !row.question?.answered)
      .map((row) => (row.kind === 'asks' && row.question === undefined ? { ...row, question: had.get(row.sessionId)?.question } : row));
    draw();
  }

  const at = () => items.findIndex((row) => row.sessionId === card?.row.sessionId);

  /** The one here stays while it waits; else the one that took its place, else the first. */
  function draw(wanted = card?.row.sessionId, near = 0) {
    if (card?.busy) return;
    const own = items.find(({ sessionId }) => sessionId === wanted);
    if (card?.field?.value.trim() && wanted === card.row.sessionId && own?.kind !== 'done') { stayFor(own); return; }
    const row = own || items[near] || items[0];
    if (!row) { showNone(); return; }
    clearTimeout(overTimer);
    overTimer = null;
    document.body.classList.remove('ab-none');
    // Not the name: a text that is being written stays as it is when the session gets another one.
    const looks = JSON.stringify([row.sessionId, row.kind, row.since, row.question]);
    if (card?.looks !== looks) { if (card?.field?.value.trim() && card.row.sessionId === row.sessionId) renew(row, looks); else build(row, looks); }
    card.el.querySelector('.ab-name').textContent = row.name;
    countEl.textContent = items.length === 1 ? '1 waits for you' : `${at() + 1} of ${items.length} waiting`;
    nextButton.hidden = items.length < 2;
    measure();
  }

  /** Its session does not wait for a message any more, but one is being written. row: it asks something now. */
  function stayFor(row) {
    card.isLeft = true;
    card.looks = ''; // built anew when it waits again and the text is gone
    card.status.textContent = `${row ? 'It asks you something now: Next leads there.' : 'It works again, or was looked at.'} Your text stays here.`;
    countEl.textContent = items.length ? `${items.length} waiting` : '';
    seenButton.hidden = true;
    nextButton.hidden = !items.length;
    measure();
  }

  /** It has finished another turn while a text is being written. */
  function renew(row, looks) {
    Object.assign(card, { row, looks, isLeft: false, movedAt: Date.now() });
    card.status.textContent = '';
    seenButton.hidden = false;
    readWords();
  }

  function showNone() {
    const isFirst = !document.body.classList.contains('ab-none');
    card = null;
    countEl.textContent = '';
    document.body.classList.add('ab-none');
    if (isFirst) {
      const line = makeEl('div', 'ab-nothing', says.textContent && !says.classList.contains('is-refused') ? `${says.textContent} Nothing else waits for you.` : 'Nothing waits for you.');
      line.tabIndex = -1;
      line.setAttribute('role', 'status');
      place.replaceChildren(line);
      line.focus();
    }
    overTimer ??= setTimeout(() => window.api.close(), OVER_MS);
    measure();
  }

  function build(row, looks) {
    keepDraft();
    const isOther = card?.row.sessionId !== row.sessionId || card.row.kind !== row.kind;
    if (isOther && card) say('');
    const el = makeEl('div', `ab-card ab-${row.kind}`);
    el.tabIndex = -1;
    el.setAttribute('role', 'group');
    makeIn('div', 'ab-name', el, row.name);
    const since = new Date(row.since);
    const time = !row.since ? '' : since.toDateString() === new Date().toDateString() ? ScheduleRunText.clockTime(since) : ScheduleRunText.runTime(row.since, Date.now());
    makeIn('div', 'ab-where', el, [row.project, time && `${row.kind === 'asks' ? 'asks since' : 'finished'} ${time}`].filter(Boolean).join(' · '));
    const text = makeIn('div', 'ab-text', el);
    card = { row, looks, el, busy: false, sentAt: 0, movedAt: Date.now(), field: null, status: makeEl('div', 'ab-hint'), text, isLeft: false };
    if (row.kind === 'asks') buildQuestion(row, el, text);
    else buildField(row, el, text);
    el.append(card.status);
    seenButton.hidden = row.kind !== 'done';
    keysEl.textContent = row.kind === 'done' || row.question?.choices ? KEYS[row.kind] : '';
    place.replaceChildren(el);
    place.parentElement.scrollTop = 0;
    // The keys begin anew: they were meant for what stood here before.
    isAwake = false;
    quietFrom = Date.now();
    label(text.textContent);
    // On a card anew the keyboard is on the question, never on one of its answers.
    (card.field || el).focus({ preventScroll: true });
  }

  /** What a screen reader says when the card gets the keyboard. */
  function label(text) {
    const { row, el, field } = card;
    const words = [row.name, row.project, text, card.status.textContent].filter(Boolean).join('. ');
    el.setAttribute('aria-label', words);
    field?.setAttribute('aria-label', `Next message to ${row.name}`);
  }

  function buildQuestion(row, el, text) {
    const { question } = row;
    text.textContent = question ? question.text : question === undefined ? 'Reading the question…' : '';
    text.hidden = !text.textContent;
    if (question === undefined) return;
    if (question?.more) makeIn('div', 'ab-hint', el, `${question.more} more line${question.more === 1 ? '' : 's'}`);
    if (question?.choices) {
      el.append(window.QuestionCard.choicesOf(question, answer));
      card.status.textContent = question.rest ? 'Another answer has to be typed: open the session.' : '';
    } else card.status.textContent = question ? window.QuestionCard.whyNoChoices(question) : 'Its question cannot be read now: open the session.';
  }

  function buildField(row, el, text) {
    text.textContent = 'Reading what it said…';
    readWords();
    const write = makeIn('div', 'ab-write', el);
    const field = card.field = makeIn('textarea', 'ab-field', write);
    field.rows = 1;
    field.maxLength = 20000; // MAX_TEXT of next-messages.js
    field.placeholder = 'Next message';
    field.value = window.TypedDrafts?.take(draftOf(row.sessionId)) || '';
    window.KeptText?.mark(field, { after: write });
    field.addEventListener('input', () => { keepDraft(); measure(); });
    makeIn('button', 'ab-btn', write, 'Send').addEventListener('click', send);
  }

  function readWords() {
    const mine = card;
    const { looks } = mine;
    window.api.words(mine.row.sessionId).catch(() => null).then((words) => {
      if (card !== mine || mine.looks !== looks) return;
      mine.text.textContent = words || (words === null ? 'What it said cannot be read.' : 'It finished without a word.');
      label(mine.text.textContent);
      measure();
    });
  }

  function keepDraft() {
    if (!card?.field) return;
    window.TypedDrafts?.keep(draftOf(card.row.sessionId), card.field.value);
  }

  function say(text, isRefused = false) {
    says.textContent = text;
    says.classList.toggle('is-refused', isRefused);
    measure();
  }

  /** How high all of it is: main makes the window so high, as far as the screen goes. */
  function measure() {
    if (!isOpen || !canShow) return;
    // Not offsetHeight: that is rounded, and a part of a pixel too little brings a scrollbar.
    const parts = [byId('card-place'), document.querySelector('.ab-head'), document.querySelector('.ab-foot')];
    window.api.height(Math.ceil(parts.reduce((sum, el) => sum + el.getBoundingClientRect().height, 2))); // 2: the border
  }
  let canShow = false; // the window comes with the first height

  // --- What the user does ---

  const noteHandled = (row) => handled.set(row.sessionId, { kind: row.kind, since: row.since, asked: row.question?.asked, atMs: Date.now() });

  /** This one is dealt with: the next one, which now stands at its place. */
  function goOn({ row }, what) {
    const near = Math.max(0, at());
    noteHandled(row);
    items = items.filter(({ sessionId }) => sessionId !== row.sessionId);
    card = null;
    say(what);
    draw(null, near < items.length ? near : 0);
    refresh();
  }

  async function answer(choice) {
    const mine = card;
    const result = await window.QuestionCard.sendChoice(mine, { ...mine.row.question, sessionId: mine.row.sessionId }, choice);
    if (result?.ok) noteHandled(mine.row);
    if (!result || card !== mine) { refresh(); return; } // closed meanwhile
    if (result.ok) { goOn(mine, `${mine.row.name}: ${result.what.replace(/\.?$/, '.')}`); return; }
    refuse(result);
    if (!result.early) refresh();
  }

  async function send() {
    const mine = card;
    const text = mine?.field?.value ?? '';
    if (!text.trim() || mine.busy) return;
    if (Date.now() - mine.movedAt < SETTLE_MS) { refuse({ why: CHANGED }); return; }
    mine.busy = true;
    mine.el.setAttribute('aria-busy', 'true');
    mine.field.readOnly = true;
    say('Sending…');
    const { sent, ...no } = await window.api.send(mine.row.sessionId, text, mine.row.since).catch(() => ({ sent: false, unsure: true, why: 'Whether it was sent is not known. Open the session.' }));
    mine.busy = false;
    mine.el.removeAttribute('aria-busy');
    mine.field.readOnly = false;
    const id = mine.row.sessionId;
    if (sent || no.kept) {
      window.TypedDrafts?.drop(draftOf(id));
      mine.field.value = '';
      // Closed and opened again meanwhile: the same text stands in its field once more.
      if (card?.field && card.row.sessionId === id && card.field.value === text) card.field.value = '';
    }
    if (card !== mine) { if (sent) noteHandled(mine.row); refresh(); return; }
    if (sent) goOn(mine, `Sent to ${mine.row.name}.`);
    else {
      refuse(no);
      refresh();
    }
  }

  /**
   * Nothing was sent: why, and the way to the session is the next thing to press. unsure: it may
   * have been. kept: it is in the list of the session now, and gone here, or it would go twice.
   */
  function refuse({ why, unsure = false, kept = false }) {
    say(`${unsure ? '' : 'Not sent. '}${why}${kept ? ' The text is in the next messages of the session.' : ''}`, true);
    if (card.field && !kept) card.field.focus(); else openButton.focus();
  }

  function step(by) {
    if (card?.busy) return;
    if (card?.isLeft && items.length) {
      const { sessionId } = card.row;
      keepDraft();
      card = null;
      say('');
      draw(sessionId); // its own question first
      return;
    }
    if (items.length < 2) return;
    draw(items[(at() + by + items.length) % items.length].sessionId);
  }

  openButton.addEventListener('click', () => { if (card) window.api.show(card.row.sessionId); });
  nextButton.addEventListener('click', () => step(1));
  seenButton.addEventListener('click', () => {
    if (!card || card.busy) return;
    if (Date.now() - card.movedAt < SETTLE_MS) { say(CHANGED, true); return; }
    window.api.seen(card.row.sessionId, card.row.since);
    goOn(card, '');
  });
  closeButton.addEventListener('click', () => window.api.close());

  // --- The keys ---

  /** Whether the key is one for this window. It is not while keys come one after the other since it opened. */
  function counts() {
    if (isAwake) return true;
    const now = Date.now();
    if (now - quietFrom >= QUIET_MS) { isAwake = true; return true; }
    quietFrom = now;
    return false;
  }

  /** Nothing is sent: Enter does that. */
  function toChoice({ key }) { [...(card?.el.querySelectorAll('.ao-choice') || [])].find((el) => String(el.dataset.n) === key)?.focus(); }

  /** Up and Down go through the choices and the buttons below them. */
  function move(by) {
    const all = [...document.querySelectorAll('.ao-choice, .ab-field, .ab-write button, .ab-acts button')].filter((el) => el.offsetParent);
    if (!all.length) return;
    const from = all.indexOf(document.activeElement);
    all[from < 0 ? (by > 0 ? 0 : all.length - 1) : Math.max(0, Math.min(all.length - 1, from + by))].focus();
  }

  window.addEventListener('keydown', (e) => {
    const stop = () => { e.preventDefault(); e.stopPropagation(); };
    if (e.key === 'Escape' && !e.isComposing) {
      stop();
      if (!e.repeat) release = { key: 'Escape', run: () => window.api.close() };
      return;
    }
    if (['Shift', 'Control', 'Alt', 'Meta', 'AltGraph'].includes(e.key)) return; // held for the key that opened it
    if (!counts()) { stop(); return; }
    if (e.isComposing) return;
    const inField = e.target === card?.field;
    const isPlain = !e.ctrlKey && !e.altKey && !e.metaKey;
    if (e.repeat && (e.key === 'Enter' || e.key === ' ') && !inField) { stop(); return; } // held: one press is one answer
    if (e.key === 'PageDown' || e.key === 'PageUp') { stop(); step(e.key === 'PageDown' ? 1 : -1); return; }
    if (inField) {
      if (e.key === 'Enter' && !e.shiftKey && isPlain) { stop(); if (!e.repeat) send(); }
      return;
    }
    if (!isPlain) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { stop(); move(e.key === 'ArrowDown' ? 1 : -1); }
    else if (['1', '2', '3', '4', '5', '6', '7', '8', '9'].includes(e.key)) { stop(); toChoice(e); }
    else if (e.key === 'Enter' && (e.target === openButton || e.target === closeButton)) { stop(); const { target } = e; release = { key: 'Enter', run: () => target.click() }; }
  }, true);
  window.addEventListener('keyup', (e) => {
    const now = release;
    if (!now || now.key !== e.key) return;
    release = null;
    now.run();
  }, true);
  // What an input method or a paste by the mouse brings while keys do not count.
  window.addEventListener('beforeinput', (e) => { if (!isAwake && Date.now() - quietFrom < QUIET_MS) e.preventDefault(); }, true);
  window.addEventListener('blur', () => { release = null; });
  // It stood there while the user typed in another program: the next keys can be meant for that one still.
  window.addEventListener('focus', () => { isAwake = false; quietFrom = Date.now(); });
  window.addEventListener('mousedown', () => { isAwake = true; }, true);

  // --- Main ---

  /** One reading at a time. */
  async function refresh() {
    if (!isOpen) return;
    if (reading) { isOld = true; return; }
    reading = true;
    try {
      do {
        isOld = false;
        const mine = turn;
        const rows = await window.api.rows();
        if (turn === mine) take(rows); else isOld = true; // closed meanwhile, perhaps opened again
      } while (isOld && isOpen);
    } catch (err) {
      console.warn('[answer-box]', err);
    } finally {
      reading = false;
    }
  }

  async function open(rows) {
    turn += 1;
    isOpen = true;
    canShow = false;
    const mine = turn;
    say('');
    take(rows);
    // The window comes with the question, when that is quick.
    await Promise.race([refresh(), new Promise((resolve) => setTimeout(resolve, READ_MS))]);
    if (turn !== mine || !isOpen) return;
    canShow = true;
    quietFrom = Date.now(); // nobody could press a key for it before
    isAwake = false;
    measure();
  }

  function closed() {
    keepDraft();
    isOpen = false;
    turn += 1;
    clearTimeout(overTimer);
    overTimer = null;
    release = null;
    items = [];
    card = null;
    says.textContent = '';
    document.body.classList.remove('ab-none');
    place.replaceChildren(); // nothing old is seen when it comes again
  }

  window.api.onAnswerBox((what, rows) => {
    if (what === 'open') open(rows);
    else if (what === 'changed') refresh();
    else if (what === 'closed') closed();
  });
  window.api.ready();
})();
