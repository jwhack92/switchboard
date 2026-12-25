// ask-page.js: "Ask the knowledge base": a question, the notes that match it, and a short answer from
// them with its sources. A page of its own in the place of the terminal, as a message history is.
//
//   AskPage.open({ question, fromSession })   on screen, with the keyboard in the field. question: put
//                       into the field when nothing is typed there. fromSession: the id of the session
//                       the answer can be put into; without it the one on screen, else the last one
//   AskPage.toggle()    the key: opens it, and leads back
//   AskPage.show()      as it was left: Back from a note (view-history.js)
//   AskPage.hide()      another page comes; what stands here stays, also an answer that is on its way
//   AskPage.refresh()   the folders or the settings have changed
//   AskPage.isOpen()
//   AskPage.isBesideList()   it lies over the terminals while the lit tab lists notes or plans: the way back to a
//                       session leaves that list, and what is searched in it (view-history.js)
//
// Main searches the notes and asks the model (ask-notes.js in the root): window.api.askNotes(verb, data)
// and onAskNotes. What the page says of each state is in ask-page-model.js.
//
// The question, the notes and the answer are kept in this window until "New question", nowhere else.
//
// Nothing moves what is read: the answer stands below the notes, or beside them in a wide page, and
// grows at its end. The page is scrolled only for a press of the user.
//
// Notes and answers are text from anywhere. They are set as text, and the answer is made HTML by
// markdown-sanitize.js alone. A link in it leads to the web or nowhere, and it shows no picture.
//
// Reads when called: makeEl (utils.js), viewHistory, goInViewHistory, closeMessages (view-history.js), hideAllViewers
// (plans-memory-view.js), hideProjectChrome (projects-view.js), closeCoveringViews, ignoreHeldKey, sessionOnScreen
// (quick-switcher.js), activeSessionId, activeTab, openSessions, placeholder, terminalArea, launchNewSession (app.js),
// openNote (note-view.js), SettingsFind (settings-find.js), TakeBack (take-back.js), sessionFilesName (session-files.js),
// SavedPrompts (saved-prompts.js), resolveDefaultSessionOptions (dialogs.js), launchInView (switcher-actions.js),
// showCopyNote, copyText, openWebPage (copy-text.js), closeNoteGraph (note-graph-view.js), takeViewTurn (view-turn.js), renderMarkdownSafe, morphdom.
(function () {
  'use strict';

  if (typeof document === 'undefined') return;
  const viewer = document.getElementById('ask-viewer');
  if (!viewer) return;
  const Model = window.AskPageModel;

  let state = null;       // main's 'state', or { error }
  let turns = [];         // of ask-page-model.js, the last one is that of now
  let shown = new Map();  // id of a turn -> its elements
  let ids = 0;
  let from = null;        // the entry of openSessions one came from: /clear gives it another id
  let before = [];        // events that came ahead of the answer that names their askId
  let isStarting = false; // a full session is on its way
  let had = null;         // what had the keyboard when the page was left
  let top = 0;            // and where it stood
  let beside = null;      // the tab with a list of notes or plans that was lit beside the terminals it covers
  let reads = 0;          // of the state, and the newest that has answered
  let readLast = 0;
  let saidLong = 0;       // so many characters too long, as the line under the field says it
  let drawing = 0;

  // --- What it is made of ---

  const button = (className, text, run) => {
    const el = makeEl('button', className, text);
    el.addEventListener('click', run);
    return el;
  };
  const head = makeEl('div', 'ask-head');
  const again = button('ask-btn', 'New question', () => startAnew());
  const close = button('ask-btn', 'Close', () => closePage());
  close.title = 'Close (Esc). What stands here stays until New question';
  close.id = 'ask-close-btn';
  head.append(makeEl('h1', 'ask-title', 'Ask the knowledge base'), again, close);

  const body = makeEl('div', 'ask-body');
  const column = makeEl('div', 'ask-column');
  const list = makeEl('div', 'ask-turns');

  const composer = makeEl('div', 'ask-composer');
  const field = makeEl('textarea', 'ask-field');
  field.rows = 2;
  field.id = 'ask-field';
  const send = button('ask-btn ask-btn-main', 'Ask', () => ask());
  const row = makeEl('div', 'ask-row');
  row.append(field, send);
  // One line under the field: where it looks, or why it cannot.
  const place = makeEl('div', 'ask-place');
  place.setAttribute('role', 'status');
  composer.append(row, place);
  column.append(list, composer);
  body.append(column);
  viewer.append(head, body);
  viewer.setAttribute('role', 'region');
  viewer.setAttribute('aria-label', 'Ask the knowledge base');

  const last = () => turns.at(-1) || null;
  const isOpen = () => viewer.style.display !== 'none';

  /** Never rejects: a call that fails is an answer like any other. */
  async function call(verb, data = {}) {
    try { return (await window.api.askNotes(verb, data)) || { ok: false, error: 'There was no answer.' }; } catch (err) { return { ok: false, error: err.message }; }
  }

  // --- Where it looks ---

  /** Also while an answer comes: the next question goes by it. */
  async function readState() {
    const mine = ++reads;
    const got = await call('state');
    if (mine < readLast) return; // a newer one was faster
    readLast = mine;
    state = got.ok ? got : { folders: [], folder: null, canAnswer: false, isAuto: true, models: [], error: got.error };
    drawPlace();
  }

  const toSettings = (id) => () => window.SettingsFind.show(id);
  const modelName = () => state?.models?.find((one) => one.id === state.model)?.name || '';

  /** A long paste stays whole: cut without a word, the question at its end would be gone. */
  const tooLong = () => Math.max(0, field.value.trim().length - Model.QUESTION_MAX);

  function drawPlace() {
    const atIt = place.contains(document.activeElement);
    saidLong = tooLong();
    place.classList.toggle('is-missing', !saidLong && !!state && !state.folder);
    place.classList.toggle('is-long', !!saidLong);
    if (saidLong) place.textContent = `The question is too long, by ${saidLong} ${saidLong === 1 ? 'character' : 'characters'}. ${Model.QUESTION_MAX} at most.`;
    else if (!state) place.replaceChildren();
    else if (state.error) place.textContent = `The knowledge folders cannot be read: ${state.error}`;
    else if (!state.folder) place.replaceChildren(makeEl('span', '', 'No knowledge folder was chosen yet. '), button('ask-btn', 'Choose folders in Settings', toSettings('sv-knowledge')));
    else {
      const name = state.folders.find((one) => one.path === state.folder)?.name || Model.nameOfPath(state.folder);
      const folder = button('ask-link', name, toSettings('sv-ask'));
      folder.title = `${state.folder}\nChoose the folder and the model in Settings`;
      place.replaceChildren(makeEl('span', '', 'Looks in '), folder, makeEl('span', 'ask-keys', 'Enter asks, Shift+Enter makes a new line'));
    }
    if (atIt) (place.querySelector('button') || field).focus({ preventScroll: true });
  }

  // --- A turn on the page ---

  function makeTurn(turn) {
    const el = makeEl('section', 'ask-turn');
    const question = makeEl('h2', 'ask-question', turn.question);
    question.tabIndex = -1; // the keyboard stays there while the answer comes
    const parts = makeEl('div', 'ask-parts');

    const notes = makeEl('div', 'ask-notes');
    const notesTitle = makeEl('h3', 'ask-label', 'Notes');
    const rows = makeEl('ul', 'ask-note-rows');
    const more = button('ask-link ask-more', '', () => {
      notes.classList.add('shows-all');
      (rows.children[Model.FIRST_NOTES] || rows.children[0]).querySelector('button').focus({ preventScroll: true });
    });
    const instead = makeEl('p', 'ask-hint');
    notes.append(notesTitle, rows, more, instead);
    notes.hidden = true;

    const answer = makeEl('div', 'ask-answer');
    const line = makeEl('div', 'ask-status');
    const status = makeEl('span', 'ask-status-text');
    status.setAttribute('role', 'status');
    const stop = button('ask-link ask-stop', 'Stop', () => stopTurn());
    line.append(status, stop);
    const text = makeEl('div', 'jsonl-text ask-text');
    const sources = makeEl('div', 'ask-sources');
    const actions = makeEl('div', 'ask-actions');
    answer.append(line, text, sources, actions);

    parts.append(notes, answer);
    el.append(question, parts);
    return { el, question, notes, rows, more, instead, status, stop, text, sources, actions, drawn: {} };
  }

  function noteRow(note) {
    const item = makeEl('li', 'ask-note');
    const open = button('ask-note-open', '', () => openAt(note, Model.lineOf(note)));
    open.append(makeEl('span', 'ask-note-title', note.title || Model.nameOfPath(note.path)));
    open.title = note.path;
    item.append(open);
    if (note.about) item.append(makeEl('div', 'ask-note-about', note.about));
    for (const { n, text } of (note.lines || []).slice(0, 2)) {
      const line = button('ask-note-line', '', () => openAt(note, n));
      line.append(makeEl('span', 'ask-note-n', String(n)), makeEl('span', 'ask-note-text', text));
      line.setAttribute('aria-label', `Line ${n}: ${text}`);
      item.append(line);
    }
    return item;
  }

  function openAt({ path, title }, line) {
    openNote({ kind: 'kb', path, title: title || Model.nameOfPath(path) }, { focus: true, line });
  }

  /** A link leads to the web, else its words are all that is left of it. A picture is its description: its address would be read against the folder of the app. */
  function answerHtml(text) {
    const made = makeEl('div');
    made.innerHTML = renderMarkdownSafe(text);
    for (const image of made.querySelectorAll('img')) image.replaceWith(makeEl('span', '', image.alt || 'Picture'));
    for (const link of made.querySelectorAll('a')) if (!/^https?:/i.test(link.getAttribute('href') || '')) link.replaceWith(...link.childNodes);
    return made;
  }

  viewer.addEventListener('click', (e) => {
    const link = e.target.closest?.('.ask-text a[href]');
    if (!link) return;
    e.preventDefault();
    openWebPage(link.getAttribute('href'));
  });

  const OFFERS = {
    again: ['Try again', () => tryAgain()],
    put: ['', () => putIntoSession()],
    full: ['Continue as a full session', () => startFull()],
  };
  const sessionThere = () => (from && !from.closed && from.session.type !== 'terminal' ? from.session.sessionId : null);

  function drawActions(at, turn) {
    const names = turn !== last() ? [] : turn.phase === 'ready' && !turn.why ? ['answer'] : turn.phase === 'ready' ? ['again'] : Model.offers(turn);
    const wanted = names.filter((name) => name !== 'put' || sessionThere());
    const key = JSON.stringify([wanted, isStarting, wanted.includes('put') && sessionFilesName(sessionThere())]);
    if (at.drawn.actions === key) return;
    at.drawn.actions = key;
    const had = at.actions.contains(document.activeElement) ? document.activeElement.dataset.offer : null;
    at.actions.replaceChildren(...wanted.map((name, i) => {
      const [label, run] = name === 'answer' ? ['Answer from these notes', () => answerIt()] : OFFERS[name];
      const el = button(`ask-btn${i ? '' : ' ask-btn-main'}`, name === 'put' ? `Put in \u201c${sessionFilesName(sessionThere())}\u201d` : label, run);
      el.dataset.offer = name;
      if (name === 'put') el.title = 'Types the question, the answer and its sources at the prompt of this session. You send it';
      if (name === 'full') {
        el.title = 'Starts a session that looks into everything, has it checked, and writes what is new into the knowledge base';
        el.disabled = isStarting;
      }
      return el;
    }));
    if (had) ([...at.actions.children].find((el) => el.dataset.offer === had && !el.disabled) || at.question).focus({ preventScroll: true });
  }

  /** What has not changed is left alone, so a selection in it stays. */
  function drawTurn(turn) {
    const at = shown.get(turn.id);
    const { drawn } = at;
    if (drawn.notes !== turn.notes) {
      drawn.notes = turn.notes;
      at.rows.replaceChildren(...turn.notes.map(noteRow));
      // A narrow page shows the titles alone at first (ask-page.css), so there it is also the way to the lines.
      const rest = Math.max(0, turn.notes.length - Model.FIRST_NOTES);
      const hasLines = turn.notes.some((note) => note.about || note.lines?.length);
      at.more.hidden = !rest && !hasLines;
      at.more.classList.toggle('has-rest', rest > 0);
      at.more.replaceChildren(
        makeEl('span', 'ask-more-wide', `Show ${rest} more`),
        makeEl('span', 'ask-more-narrow', !hasLines ? `Show ${rest} more` : rest ? `Show ${rest} more, and the lines that match` : 'Show the lines that match'));
    }
    // Where no note matches at all, the status says it (statusText).
    const hint = turn.phase === 'none' ? '' : turn.searchWhy;
    if (at.instead.textContent !== hint) at.instead.textContent = hint;
    at.instead.hidden = !hint;
    at.notes.hidden = !turn.notes.length && !hint;
    const said = Model.statusText(turn, { model: turn.model });
    if (at.status.textContent !== said) at.status.textContent = said;
    at.el.dataset.phase = turn.phase;
    const hadStop = document.activeElement === at.stop;
    at.stop.hidden = !Model.isBusy(turn);
    if (hadStop && at.stop.hidden) at.question.focus({ preventScroll: true });
    if (drawn.text !== turn.text) {
      drawn.text = turn.text;
      const made = answerHtml(turn.text);
      // The words that stand there already are kept, and with them what the user has selected.
      if (globalThis.morphdom) morphdom(at.text, made, { childrenOnly: true }); else at.text.replaceChildren(...made.childNodes);
    }
    if (drawn.sources !== turn.sources) {
      drawn.sources = turn.sources;
      at.sources.hidden = !turn.sources.length;
      at.sources.replaceChildren(makeEl('span', 'ask-label', 'Sources'), ...turn.sources.map((source) => {
        const known = turn.notes.find((note) => note.path === source.path);
        const el = button('ask-source', Model.sourceLabel(source), () => openAt({ path: source.path, title: known?.title }, source.n));
        el.title = source.path;
        return el;
      }));
    }
    drawActions(at, turn);
  }

  function draw() {
    cancelAnimationFrame(drawing);
    drawing = 0;
    for (const turn of turns) {
      if (!shown.has(turn.id)) {
        const at = makeTurn(turn);
        shown.set(turn.id, at);
        list.append(at.el);
      }
      drawTurn(turn);
    }
    const now = last();
    viewer.classList.toggle('has-turns', !!now);
    again.hidden = !now;
    // Below an answer that still grows it would run away from the pointer.
    const wasIn = composer.contains(document.activeElement);
    composer.hidden = Model.isBusy(now);
    if (wasIn && composer.hidden) shown.get(now.id).question.focus({ preventScroll: true });
    const words = !now ? 'What do you want to know?' : ['done', 'unanswered'].includes(now.phase) || Model.answeredBefore(turns).length ? 'Ask a follow-up' : 'Ask something else';
    field.placeholder = words;
    field.setAttribute('aria-label', words);
    grow();
  }
  /** The text comes in many small pieces: once for a picture is enough. */
  const drawSoon = () => { drawing ||= requestAnimationFrame(draw); };

  /** The field is as high as its text, up to a third of the page. */
  function grow() {
    if (composer.hidden || !isOpen()) return;
    field.style.height = 'auto';
    field.style.height = `${field.scrollHeight + 2}px`;
  }

  // --- A question ---

  /** Changes a turn that is still there. False: it is not, or it is not the one of now. */
  function change(id, more) {
    const at = turns.findIndex((turn) => turn.id === id);
    if (at < 0) return false;
    turns[at] = { ...turns[at], ...more };
    return at === turns.length - 1;
  }

  async function ask() {
    const question = field.value.trim();
    if (!question || tooLong() || Model.isBusy(last())) { field.focus(); return; }
    if (!state?.folder) {
      await readState(); // it may have been chosen meanwhile
      if (!state.folder) { (place.querySelector('button') || field).focus(); return; }
      if (field.value.trim() !== question || Model.isBusy(last())) return;
    }
    const turn = Model.newTurn(++ids, question);
    turns.push(turn);
    field.value = '';
    ignoreHeldKey(); // a held Enter would press what gets the keyboard now
    draw();
    const at = shown.get(turn.id);
    at.question.focus({ preventScroll: true });
    if (turns.length > 1) body.scrollTop += at.el.getBoundingClientRect().top - body.getBoundingClientRect().top;
    await lookFor(turn.id);
  }

  async function lookFor(id) {
    const { question } = turns.find((turn) => turn.id === id);
    // Another window can have changed the settings: whether an answer comes by itself is asked anew each time.
    const [got] = await Promise.all([call('find', { question }), readState()]);
    if (turns.find((turn) => turn.id === id)?.phase !== 'looking') return; // stopped, or a new question
    const isFollowUp = Model.answeredBefore(turns).length > 0; // its words alone may match nothing: the notes from before go along
    if (!got.ok) change(id, { phase: 'failed', error: `The notes cannot be searched: ${got.error}` });
    else {
      const notes = Array.isArray(got.notes) ? got.notes : [];
      change(id, { notes, searchWhy: got.why || '', phase: notes.length || isFollowUp ? 'ready' : 'none' });
    }
    if (last()?.id === id && last().phase === 'ready' && state.isAuto !== false) await answerIt({ isFresh: true });
    else { draw(); toField(); }
  }

  /** After a failure, or when it was stopped. Without notes the search is what failed, was stopped or came too early. */
  async function tryAgain() {
    const turn = last();
    if (!turn || Model.isBusy(turn)) return;
    if (turn.notes.length) { await answerIt(); return; }
    change(turn.id, { ...Model.UNANSWERED, phase: 'looking', searchWhy: '' });
    draw();
    await lookFor(turn.id);
  }

  /** The answer from the notes that were found, and for a follow-up also from those before. isFresh: the state was read just now. */
  async function answerIt({ isFresh = false } = {}) {
    const turn = last();
    if (!turn || Model.isBusy(turn)) return;
    const earlier = Model.answeredBefore(turns).at(-1) || null;
    change(turn.id, { ...Model.UNANSWERED, phase: 'starting' });
    draw();
    if (!isFresh) await readState();
    if (last()?.id !== turn.id || last().phase !== 'starting') return;
    if (!state.canAnswer) {
      change(turn.id, { phase: 'ready', why: state.why || state.error || 'There can be no answer now.' });
      draw();
      toField();
      return;
    }
    before = [];
    change(turn.id, { model: modelName() });
    const got = await call('ask', { question: turn.question, notes: Model.notesFor(turn, earlier), isFollowUp: !!earlier });
    const now = turns.find((one) => one.id === turn.id);
    if (now?.phase !== 'starting' || now !== last()) { // stopped meanwhile: main has to hear it too
      if (got.ok) call('stop', { askId: got.askId });
      return;
    }
    if (!got.ok) { change(turn.id, { phase: 'failed', error: got.error || 'There was no answer.' }); draw(); toField(); return; }
    change(turn.id, { askId: got.askId });
    const early = before;
    before = [];
    for (const event of early) onEvent(event);
  }

  function onEvent(event) {
    const turn = last();
    if (!turn || !event) return;
    // The first ones can be here before the answer to 'ask' has said which question they are of.
    if (turn.phase === 'starting' && turn.askId === null) { before.push(event); return; }
    if (event.askId !== turn.askId) return;
    const next = Model.heard(turn, event);
    if (next === turn) return;
    turns[turns.length - 1] = next;
    if (!Model.isOver(next)) { drawSoon(); return; }
    draw();
    toField();
  }

  function stopTurn() {
    const turn = last();
    if (!Model.isBusy(turn)) return;
    if (turn.askId !== null) call('stop', { askId: turn.askId });
    change(turn.id, { phase: 'stopped' });
    draw();
    toField();
  }

  /** The next question can be typed at once, unless the user has gone to something else on the page. The page does not move for it. */
  function toField() {
    const at = shown.get(last()?.id);
    if (!isOpen() || composer.hidden || document.activeElement !== at?.question) return;
    (at.actions.querySelector('[data-offer="answer"]') || field).focus({ preventScroll: true });
  }

  /** What is typed for a follow-up stays: it can be the new question. */
  function startAnew() {
    const turn = last();
    if (turn && Model.isBusy(turn) && turn.askId !== null) call('stop', { askId: turn.askId });
    turns = [];
    before = [];
    shown = new Map();
    list.replaceChildren();
    call('end');
    draw();
    body.scrollTop = 0;
    field.focus();
  }

  // --- On with it ---

  async function putIntoSession() {
    const turn = last();
    const id = sessionThere();
    if (!turn) return;
    if (!id) { // it ended while the answer was read; the button stays until it is pressed, so that nothing jumps
      draw();
      if (await copyText(Model.promptText(turn))) showCopyNote('That session has ended. The answer is in the clipboard instead.', { isKept: true });
      return;
    }
    ignoreHeldKey(); // the Enter that pressed it may still be down, and the prompt is next
    const { ok, said, isFar } = await window.TakeBack.deliver(id, Model.promptText(turn)).catch((err) => {
      console.warn('[ask] the answer was not put into the session', err);
      return { ok: false, said: 'Something went wrong. Nothing was typed.' };
    });
    if (!isFar || !await window.api.passNote(id, said).catch(() => false)) showCopyNote(said, { isKept: ok });
  }

  async function startFull() {
    const turn = last();
    if (!turn || isStarting) return;
    isStarting = true;
    draw();
    try {
      const got = await call('full', { question: Model.wholeQuestion(turns), answer: turn.text, sources: turn.sources.map(({ path, n }) => ({ path, n })) });
      if (!got.ok) { showCopyNote(`No session was started. ${got.error}`); return; }
      const project = { projectPath: got.folder };
      const options = await resolveDefaultSessionOptions(project);
      const problem = window.SavedPrompts.putFirstMessage(options, got.prompt);
      if (problem) { showCopyNote(`No session was started. ${problem}`); return; }
      await launchInView(() => launchNewSession(project, options));
    } catch (err) {
      console.error('[ask] the session was not started', err);
      showCopyNote(`No session was started. ${err.message}`);
    } finally {
      isStarting = false;
      draw();
    }
  }

  // --- Open and close ---

  /** The session the answer can be put into, unless there is none here. */
  const cameFrom = (id) => { from = openSessions.get(id) || from; };

  function show() {
    globalThis.takeViewTurn?.(); // a session that opens late stays behind this
    closeCoveringViews({ focus: false });
    closeNoteGraph({ focus: false }); // it can lie over this page too, and then no key gets here
    const was = isOpen();
    if (!was) {
      const wasAt = top; // another page can scroll this one while it goes
      cameFrom(sessionOnScreen());
      // From a note or the settings: as it was when it came over the terminals.
      if (terminalArea.style.display !== 'none') beside = ['plans', 'memory'].includes(activeTab) ? activeTab : null;
      hideAllViewers();
      if (activeTab === 'projects') hideProjectChrome();
      placeholder.style.display = 'none';
      terminalArea.style.display = 'none';
      viewer.style.display = 'flex';
      draw();
      body.scrollTop = wasAt;
    }
    const to = had?.isConnected && had.getClientRects().length ? had : composer.hidden ? shown.get(last().id).question : field;
    if (!was || !viewer.contains(document.activeElement)) to.focus({ preventScroll: true });
    // The folder can have been chosen in the settings meanwhile.
    readState();
  }

  function hide() {
    if (!isOpen()) return;
    had = viewer.contains(document.activeElement) ? document.activeElement : null;
    viewer.style.display = 'none';
  }

  function open({ question = '', fromSession = null } = {}) {
    // A session whose program has ended takes nothing, and then the button is not there.
    const id = fromSession || sessionOnScreen() || (isOpen() ? null : activeSessionId);
    if (question.trim() && !field.value.trim()) field.value = question.trim();
    if (!isOpen()) had = null; // for the next question, not where the last look ended
    show();
    cameFrom(id);
    draw();
  }

  const closePage = () => closeMessages(new Set(['ask'])).catch((err) => console.error('[ask] the page could not be closed', err));
  /** One step back; opened first of all in this window there is none. */
  const leave = () => { if (viewHistory.can(-1)) goInViewHistory(-1); else closePage(); };
  function toggle() { if (isOpen()) leave(); else open(); }

  /** Folders were chosen or taken away, or the settings of this page changed. Before the first look nothing is known that could be old. */
  function refresh() { if (state) readState(); }

  body.addEventListener('scroll', () => { if (isOpen()) ({ scrollTop: top } = body); }, { passive: true });
  field.addEventListener('input', () => {
    grow();
    if (tooLong() !== saidLong) drawPlace();
  });
  field.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    if (!e.repeat) ask();
  });

  // Escape leaves the page and takes nothing away: neither what is typed nor an answer that comes.
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    if (!isOpen() || !(viewer.contains(e.target) || e.target === document.body)) return;
    e.preventDefault();
    if (e.repeat) return;
    ignoreHeldKey(); // held, it would go on into the terminal and interrupt the session
    leave();
  });

  window.api.onAskNotes?.(onEvent);
  window.api.onNotesChanged?.(refresh);
  // Beside the search of the Agent files: what is typed there is the beginning of a question.
  document.getElementById('ask-notes-btn')?.addEventListener('click', () => open({ question: document.getElementById('search-input')?.value || '' }));

  window.AskPage = { open, show, hide, toggle, refresh, isOpen, isBesideList: () => isOpen() && beside === activeTab };
})();
