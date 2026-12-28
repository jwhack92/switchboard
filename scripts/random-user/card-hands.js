'use strict';

// The active sessions on top of the Sessions list (public/active-top.js), as the random user
// has them with --cards: what is done with them, and what must hold of them after each step.
//
// CARDS is read in each window and changes nothing. The judges are pure.

const fs = require('fs');
const path = require('path');
const { encodeProjectPath } = require('../../encode-project-path');
const { sleep } = require('../smoke/app');
const { groupsOf } = require('../../public/active-model');
const { word, SESSIONS } = require('./steps');

const FLOWS = ['paint-the-gate', 'read-the-tides', 'check-the-lamps'];

/** What a card says without its times, which go on by themselves: "Working 8m" and "Finished 3m ago". */
const timeless = (text) => text.replace(/\s*\d+\s*(?:s|m|h|d|mo|y|min)\b(?: ago)?/g, '').replace('Just finished', 'Finished').trim();

/** A promise, for the page: null while the list is not on screen, else what is on top, what is below, and what each card says and should say. */
const CARDS = `(async () => {
  if (activeTab !== 'sessions' || !sidebarContent.clientHeight || !projectReload.isOnScreen()) return null;
  const idsOf = (selector) => [...document.querySelectorAll(selector)].map((el) => el.dataset.sessionId);
  const drawn = document.querySelector('#active-top > .active-cards');
  const isLarge = ['large', 'two'].includes(drawn?.dataset.size);
  const questions = isLarge ? await window.api.getWaitingQuestions().catch(() => []) : [];
  const cards = await Promise.all([...drawn?.querySelectorAll('.session-item') || []].map(async (el) => {
    const id = el.dataset.sessionId, session = sessionMap.get(id);
    // One of a single line has only the number.
    if (session && !el.classList.contains('card')) return { id, says: { context: el.querySelector('.handoff-chip')?.textContent || '' }, should: { context: handoffChipState(id)?.text || '' } };
    if (!session) return { id };
    const text = (part) => el.querySelector(part).textContent;
    const question = questions.find((row) => row.sessionId === id)?.text.replace(/\\s+/g, ' ').trim() || '';
    // A question can only be read in the window that has its terminal. When that was closed, the card has the words from before.
    // And of one that prints on while it asks ('…', the end of a full screen) it is another one at each look.
    const now = isLarge && ((question && !question.startsWith('…')) || stateForSession(session).state !== 'attention') && session.type !== 'terminal' ? await window.api.sessionNow(id).catch(() => null) : null;
    // It can have been drawn anew while main read.
    if (!el.isConnected || el.dataset.sessionId !== id) return { id };
    const st = stateForSession(session), context = handoffContextFill(id), flows = ActiveModel.flowsText(st.workflows);
    const bars = [...el.querySelectorAll('.card-flow:not(.is-more) .flow-name')].map((name) => name.textContent);
    const written = ActiveModel.textInTime(CardTexts.of(id), SidebarModel.usedMs(session));
    return { id,
      says: { state: text('.card-state'), context: el.querySelector('.card-context').hidden ? '' : text('.card-tokens'), agents: text('.card-agents'), workflows: text('.card-flows'), bars: bars.join(), ...(now && { words: text('.card-says') }) },
      should: {
        state: ActiveModel.stateWords(st, { pill: SessionState.pillFor(st), sinceMs: SessionState.turnOf(sessionSignals.get(id)).sinceMs, usedMs: SidebarModel.usedMs(session), nowMs: Date.now(), ago: SidebarModel.ageText }),
        context: context?.text || '', agents: ActiveModel.agentsText(st), workflows: flows.join(' \u00b7 '),
        // How many have a bar is a matter of the room. A place without a workflow is empty.
        bars: bars.map((_, i) => { const flow = st.workflows?.list?.[i]; return flow ? flow.name || flow.id : ''; }).join(),
        ...(now && { words: ActiveModel.saysOf(st, { text: written, now, question }) }),
      } };
  }));
  // All that follows is read at one moment, and not while main reads.
  const isOn = ActiveTop.isOn();
  const head = document.getElementById('others-head');
  const box = document.querySelector('#active-top > .active-cards');
  const rows = [...sidebarContent.querySelectorAll('.session-item[data-session-id]')];
  const filtered = sidebarFiltered() || searchMatchIds !== null;
  const listed = (showArchived || searchMatchIds !== null ? cachedAllProjects : cachedProjects).flatMap((project) => project.sessions.map((session) => ({ session, path: project.projectPath })));
  // An earlier part of work that went on has no row of its own (session-chains.js).
  const isBehind = (session) => {
    const parts = SessionChains.isOn() ? SessionChains.partsOf(session) : [session];
    return parts.at(-1).sessionId !== session.sessionId && !SessionChains.ownRows(parts.at(-1).sessionId).includes(session.sessionId);
  };
  const top = new Set(idsOf('#active-top .session-item, #pinned-top .session-item'));
  const below = listed.filter(({ session }) => !top.has(session.sessionId) && !Attempts.holds(session) && !isBehind(session));
  // As it is laid out: while it slides to its place it is elsewhere on the screen.
  const placeOf = (el) => { let px = 0; for (let at = el; at; at = at.offsetParent) px += at.offsetTop; return px; };
  // The boxes on top: each of a project, with what its header counts and the cards under it.
  const keyOf = (path) => samePathKey(repositoryOf(path));
  const groups = [...document.querySelectorAll('#active-top .card-group')].map((el) => ({
    key: keyOf(el.dataset.projectPath), count: el.querySelector('.top-count').textContent, ids: [...el.querySelectorAll('.session-item')].map((item) => item.dataset.sessionId),
  }));
  const placed = [...document.querySelectorAll('#active-top .group-cards > .session-item')].map((el) => ({
    id: el.dataset.sessionId, grows: !!el.querySelector('.session-passage'),
    // What makes it higher or lower rightly: a workflow, a new text about the session, and what is known of it for the first time.
    flows: [...(stateForId(el.dataset.sessionId).workflows?.list || []).map(({ id }) => id), CardTexts.of(el.dataset.sessionId)?.atMs, ...['.card-says', '.card-tokens', '.session-summary'].map((part) => (part === '.session-summary' ? el.querySelector(part)?.textContent : !!el.querySelector(part)?.textContent))].join(),
    top: placeOf(el) - placeOf(sidebarContent) - sidebarContent.scrollTop, height: el.offsetHeight, ...cards.find(({ id }) => id === el.dataset.sessionId),
  }));
  const label = head?.querySelector('.fold-label').textContent || '';
  return {
    window: myWindowId, isOn, isHeld: SidebarMotion.isHeld(), filtered, active: activeSessionId, size: box?.dataset.size || '', cards: placed, groups,
    // The project of each session, as the list has it.
    of: Object.fromEntries(listed.map(({ session, path }) => [session.sessionId, keyOf(path)])),
    scrolled: Math.round(sidebarContent.scrollTop), room: sidebarContent.clientHeight,
    // What has the keyboard. Not what a mouse has left the focus on: that goes back to the terminal (sidebar-keys.js).
    keyboard: sidebarContent.contains(document.activeElement) && document.activeElement.matches(':focus-visible') ? document.activeElement.closest('[id]')?.id || '' : '',
    order: JSON.parse(localStorage.getItem('activeOrder') || '[]'),
    drawn: rows.map((el) => el.dataset.sessionId), onTop: idsOf('#active-top .session-item'), pinnedOnTop: idsOf('#pinned-top .session-item'),
    // Of a folder that shows its newest alone the others have no row.
    isWhole: (!head || !!document.getElementById('others-list')) && !document.querySelector('.older-fold-head.collapsed, [data-unfilled], .here-more'),
    // Alarms of sessions that this window does not list, or not yet: they stand above the cards (sidebar-layout.js).
    unlisted: idsOf('#rowless-alarms .session-item'),
    label,
    shouldSay: head && !filtered ? { n: below.length, folders: new Set(below.map(({ path }) => path)).size } : null,
    all: listed.filter(({ session }) => !isBehind(session)).map(({ session }) => session.sessionId),
    // What is worked with. One with neither a transcript nor a record is in no list (runs unseen, in watch.js).
    actives: listed.filter(({ session }) => !session.archived && !Attempts.holds(session) && (activePtyIds.has(session.sessionId) || isSessionSetAside(session.sessionId) || responseReadySessions.has(session.sessionId))).map(({ session }) => session.sessionId),
    pinned: listed.filter(({ session }) => session.starred && (!session.archived || showArchived) && !Attempts.holds(session) && !isBehind(session)).map(({ session }) => session.sessionId),
    belongs: listed.filter(({ session }) => isListedAbove({ ...session, starred: 0 })).map(({ session }) => session.sessionId),
    isAll: filtered || ActiveTop.isOthersOpen(), pressed: document.querySelector('.list-switch:not(#note-kinds) [aria-pressed="true"]')?.dataset.view || '',
    size2: !box ? '' : filtered || ActiveTop.isOthersOpen() ? 'line' : ActiveModel.planOf({ availablePx: sidebarContent.clientHeight, pinned: document.getElementById('pinned-top')?.firstElementChild.children.length, linePx: sidebarContent.clientWidth <= 300 ? 40 : 28,
      // The least that each takes: its name, two lines, and its context.
      cards: [...box.querySelectorAll('.session-item')].map((el) => { const px = (name) => Number(el.style.getPropertyValue(name)) || 1;
        return { id: el.dataset.sessionId, group: el.closest('.card-group').id, title: px('--title'), lines: Math.min(2, px('--lines')), context: el.querySelector('.card-foot')?.hidden === false, flows: (stateForId(el.dataset.sessionId).workflows?.list || []).map(() => 0) }; }) }).size,
  };
})()`;

const nameOf = (id) => (/^f0000000/.test(id) ? `session ${Number(id.slice(-2))}` : `session ${id.slice(0, 8)}`);
const names = (ids) => ids.slice(0, 4).map(nameOf).join(', ') + (ids.length > 4 ? ` and ${ids.length - 4} more` : '');

/** What is wrong in one window: [{ rule, text }]. look: what CARDS answered. */
function judgeCards(look) {
  if (!look) return [];
  const found = [];
  const bad = (rule, text) => found.push({ rule, text: `window ${look.window}: ${text}` });
  const { drawn, onTop, pinnedOnTop, isOn, label, active } = look;
  const twice = [...new Set(drawn.filter((id, i) => drawn.indexOf(id) !== i))];
  if (twice.length) bad('a session twice in the list', names(twice));
  const there = new Set(drawn);
  // While the pointer or a name being typed holds the list, what is new waits.
  if (look.isHeld) return found;
  if (isOn || !look.filtered) {
    const lost = look.actives.filter((id) => !there.has(id));
    if (lost.length) bad('an active session is not in the list', names(lost));
  }
  if (isOn) {
    const low = look.actives.filter((id) => there.has(id) && !onTop.includes(id));
    if (low.length) bad('an active session is not on top', names(low));
    const over = onTop.filter((id) => !look.belongs.includes(id) && id !== active);
    if (over.length) bad('a card of one that is not active', names(over));
    if (!look.filtered) {
      const unpinned = look.pinned.filter((id) => !onTop.includes(id) && !pinnedOnTop.includes(id));
      if (unpinned.length) bad('a pinned one is not on top', names(unpinned));
    }
    const wrong = pinnedOnTop.filter((id) => !look.pinned.includes(id));
    if (wrong.length) bad('a pinned line of one that is not', names(wrong));
  } else if (onTop.length || pinnedOnTop.length || label) bad('cards that are turned off', names([...onTop, ...pinnedOnTop]) || label);
  if (look.isWhole && !look.filtered) {
    const lost = look.all.filter((id) => !there.has(id));
    if (lost.length) bad('a session is nowhere in the list', names(lost));
  }
  if (look.shouldSay) {
    const said = /· (none|\d+) in (\d+) folder/.exec(label);
    const { n, folders } = look.shouldSay;
    if (!said || Number(said[1] === 'none' ? 0 : said[1]) !== n || Number(said[2]) !== folders) bad('the line counts wrong', `it says "${label}", and there are ${n} in ${folders} folders`);
  }
  if (isOn && !look.filtered && look.unlisted.length) bad('an active session has no card', names(look.unlisted));
  if (isOn) {
    const keys = look.groups.map(({ key }) => key);
    const doubled = look.groups.filter(({ key }, i) => keys.indexOf(key) !== i);
    if (doubled.length) bad('a project has two headers on top', names(doubled.flatMap(({ ids }) => ids)));
    for (const { key, count, ids } of look.groups) {
      if (!ids.length) bad('a header on top with no card', key);
      else if (count !== (ids.length > 1 ? String(ids.length) : '')) bad('a header counts its cards wrong', `"${count}" over ${names(ids)}`);
      const strangers = ids.filter((id) => look.of[id] && look.of[id] !== key);
      if (strangers.length) bad('a card under the header of another project', names(strangers));
    }
    // The kept order is one of sessions. On top a project stands where its first one does, with all of its own.
    const kept = byProject(inOrderOf(look.order, onTop), look.groups);
    if (inOrderOf(onTop, look.order).join() !== kept.join()) bad('the cards are not in the order that was kept', `${names(onTop)}, and kept is ${names(kept)}`);
  }
  if (isOn && look.pressed !== (look.isAll ? 'all' : 'active')) bad('the switch shows another view', `"${look.pressed}" is pressed`);
  if (look.size !== look.size2) bad('the cards have another size', `they are "${look.size}" and not "${look.size2}"`);
  for (const { id, says, should } of look.cards) {
    for (const part of Object.keys(says || {})) {
      const [is, wanted] = part === 'state' ? [timeless(says.state), timeless(should.state)] : [says[part], should[part]];
      if (is !== wanted) bad(`a card says something else (${part})`, `that of ${nameOf(id)} says ${JSON.stringify(is)}, and it is ${JSON.stringify(wanted)}`);
    }
  }
  return found;
}

const inOrderOf = (ids, order) => ids.filter((id) => order.includes(id));
const differs = (a, b) => inOrderOf(a, b).join() !== inOrderOf(b, a).join();
/** The ids of the boxes, box after box, in the order they would have for a list of ids. */
const byProject = (ids, groups) => groupsOf(ids, (id) => groups.find((group) => group.ids.includes(id))?.key).flatMap((group) => group.ids);

/**
 * Between the windows: those that have the same cards have them in the same order. With other cards the projects can
 * stand in another order, for each stands where its first card does, but not the cards of one project.
 */
function judgeOrders(looks) {
  const free = looks.filter((look) => look?.isOn && !look.isHeld);
  const isOther = (a, b) => ([...a.onTop].sort().join() === [...b.onTop].sort().join() ? differs(a.onTop, b.onTop)
    : a.groups.some(({ key, ids }) => differs(ids, b.groups.find((group) => group.key === key)?.ids || [])));
  return free.slice(1).filter((look) => isOther(free[0], look))
    .map((look) => ({ rule: 'the cards have another order in another window', text: `window ${free[0].window}: ${names(free[0].onTop)}; window ${look.window}: ${names(look.onTop)}` }));
}

/**
 * What of the cards went elsewhere between two looks at a window: a card keeps its place, whatever its session does.
 * A new one comes last in its project, and a new project last of all.
 * isNew(id): it was started since, and stands last rightly when its card was gone for a moment.
 * goesOn(id): after a /clear it has the place of the one before.
 * still: nobody has touched the list in between, so nothing else has moved either.
 */
function judgePlaces(was, look, { still = false, isNew = () => false, goesOn = () => false } = {}) {
  if (!was?.isOn || !look?.isOn || was.isHeld || look.isHeld) return [];
  const found = [];
  const bad = (rule, text) => found.push({ rule, text: `window ${look.window}: ${text}` });
  // A card that comes back to its place in the kept order can take its project there.
  const comesBack = (id) => !was.onTop.includes(id) && was.order.includes(id);
  const moving = new Set(look.groups.filter(({ ids }) => ids.some(comesBack)).flatMap(({ ids }) => ids));
  const [a, b] = [was.onTop, look.onTop].map((ids) => ids.filter((id) => !isNew(id) && !moving.has(id)));
  if (differs(a, b)) bad('a card left its place', `the order was ${inOrderOf(a, b).map(nameOf).join(', ')}, and is ${inOrderOf(b, a).map(nameOf).join(', ')}`);
  const known = new Set([...was.onTop, ...was.order]);
  const isOld = (id) => was.onTop.includes(id) && !isNew(id);
  look.groups.some(({ key, ids }, i) => {
    const oldest = ids.findIndex((id) => !known.has(id) && !goesOn(id));
    if (oldest < 0) return false;
    const behind = ids.slice(oldest).filter(isOld);
    const isNewProject = !was.groups.some((group) => group.key === key) && !ids.some((id) => known.has(id) || goesOn(id));
    if (isNewProject) behind.push(...look.groups.slice(i + 1).flatMap((group) => group.ids).filter(isOld));
    if (behind.length) bad('a new card is not the last', `${nameOf(ids[oldest])} stands before ${names(behind)}`);
    return behind.length > 0;
  });
  if (!still) return found;
  if (was.keyboard && !look.keyboard) bad('the list lost the keyboard by itself', `it was on ${was.keyboard}`);
  // Others came or went, or the room changed: then they get another size. A workflow makes its card higher, and so does a line that a search found.
  if (was.onTop.join() !== look.onTop.join() || was.size !== look.size || was.room !== look.room || was.scrolled !== look.scrolled || was.unlisted.join() !== look.unlisted.join() || [...was.cards, ...look.cards].some((card) => card.grows) || was.cards.map(({ flows }) => flows).join('|') !== look.cards.map(({ flows }) => flows).join('|')) return found;
  const moved = look.cards.find((card, i) => card.top !== was.cards[i].top || card.height !== was.cards[i].height);
  if (moved) {
    const from = was.cards.find(({ id }) => id === moved.id);
    bad('a card moved by itself', `that of ${nameOf(moved.id)} went from ${from.top} to ${moved.top}, and from ${from.height} to ${moved.height} high`);
  }
  return found;
}

// --- The hands ---

function createCardHands({ run, tools, steps }) {
  const { click, choose, press, inRowMenu, mouse, isThere, comes, isStarted, noteStopped, isAlive, rowOf, VIEW_MENU } = tools;
  const say = JSON.stringify;
  const PARTS = { card: '#active-top .session-item', pinned: '#pinned-top .session-item', other: '#others-list .session-item' };
  /** The id of number n in this part of the list, counted round. */
  const nth = (page, n, part = 'card') => page.value(`(() => { const all = [...document.querySelectorAll(${say(PARTS[part])})].filter((el) => el.getClientRects().length); return all.length ? all[${n} % all.length].dataset.sessionId : null; })()`);
  const fileOf = (id, ending = '.jsonl') => {
    const session = SESSIONS.find((one) => one.id === id);
    return session ? path.join(run.home, '.claude', 'projects', encodeProjectPath(run[session.project]), id + ending) : null;
  };
  const stopped = []; // those that can be started again
  const at = async (page, selector, part) => page.value(`(() => { const el = document.querySelector(${say(selector)}); if (!el?.getClientRects().length) return null; el.scrollIntoView({ block: 'nearest' }); const box = el.getBoundingClientRect(); return { x: box.left + box.width / 2, y: box.top + box.height * ${part} }; })()`);

  const onSessions = async (page) => { await click(page, '#sidebar-expand-btn'); if (await page.value('activeTab !== "sessions"')) await click(page, '.sidebar-tab[data-tab="sessions"]'); };
  const isInList = (page) => page.value('sidebarContent.contains(document.activeElement)');
  /** With F6 and the arrows, as a user gets there. id: that of the element, a row or a header. */
  async function walkTo(page, id) {
    if (await page.value('!!document.querySelector(KEY_LAYERS)')) return false;
    if (!await isInList(page)) await page.key('F6', { keyCode: 117 });
    if (!await isInList(page)) return false;
    await page.key('Home', { keyCode: 36 });
    for (let i = 0; i < 70 && await isInList(page); i++) {
      if (await page.value('document.activeElement.id') === id) return true;
      await page.key('ArrowDown', { keyCode: 40 });
    }
    return false;
  }
  /** Who wants something of a card goes there first, and mostly turns them on again. */
  async function toCards(page, n) {
    await onSessions(page);
    if (n % 3 && !await page.value('ActiveTop.isOn()')) await hands.onTop(page, { on: true });
  }

  const hands = {
    /** The two buttons over the list, or the key. */
    async listView(page, { view, how }) {
      if (how === 'key') return press(page, 'Ctrl+Shift+F');
      await onSessions(page);
      return click(page, `#list-switch-${view}`);
    },

    others: async (page) => { await onSessions(page); return click(page, '#others-head:not(.is-found)'); },

    async onTop(page, { on }) {
      if (await page.value('ActiveTop.isOn()') === on || !await choose(page, VIEW_MENU, 'Active sessions on top')) return false;
      for (let i = 0; i < 3 && await isThere(page, '.ctx-menu'); i++) await press(page, 'Esc');
      return true;
    },

    async listAs(page, { line }) {
      if (!await choose(page, VIEW_MENU, line)) return false;
      for (let i = 0; i < 3 && await isThere(page, '.ctx-menu'); i++) await press(page, 'Esc');
      return true;
    },

    /** What is done with a session in the list, on a card, a pinned line or a row behind "All other sessions". */
    async onCard(page, { act, n, part, end, undo, at: number }) {
      if (act === 'again' && stopped.length) {
        const again = stopped.splice(n % stopped.length, 1)[0];
        return steps.open(page, { s: SESSIONS.findIndex(({ id }) => id === again), how: 'click' });
      }
      await toCards(page, n);
      const id = await nth(page, n, part) || await nth(page, n);
      if (!id) return false;
      const s = SESSIONS.findIndex((one) => one.id === id);
      if (act === 'open' || act === 'again') return s < 0 ? click(page, `${rowOf(id)} .session-summary`) : steps.open(page, { s, how: 'click' });
      if (s < 0) return false;
      if (act === 'rename') return steps.rename(page, { s, end, at: number });
      if (act === 'pin') return steps.pin(page, { s });
      if (act === 'unread') return steps.unread(page, { s });
      if (act === 'archive') { if (isStarted(id)) { stopped.push(id); noteStopped(id, false); } return steps.archive(page, { s, undo }); }
      if (act === 'back') return inRowMenu(page, id, 'Bring back');
      if (!isStarted(id)) return false;
      if (act === 'aside') {
        if (!await inRowMenu(page, id, 'Set aside') || !await comes(page, '.sa-box')) return false;
        if (end === 'Escape') await page.escape(); else await page.enter();
        return true;
      }
      if (act === 'clear') return steps.clearIt(page, { s });
      if (act === 'move') { // to another window, where its card is the same one
        if (!await steps.open(page, { s, how: 'click' })) return false;
        for (let i = 0; i < 20 && await page.value('activeSessionId') !== id; i++) await sleep(50);
        await sleep(150);
        return steps.move(page, { to: undo ? 'other' : 'new' });
      }
      // Its own button, whatever is on screen.
      if (!await click(page, `${rowOf(id)} .session-stop-btn`)) return false;
      stopped.push(id);
      noteStopped(id, false);
      // Main can find something to lose, and it is asked about later than at once.
      for (let i = 0; i < 60 && isAlive(id) && !await isThere(page, '.app-dialog'); i++) await sleep(50);
      if (!await isThere(page, '.app-dialog')) return true;
      if (end === 'Escape') { await sleep(650); await page.escape(); return true; }
      // It is asked once more when it began something meanwhile (askAndStop in app.js).
      for (let asked = 0; asked < 3 && await isThere(page, '.app-dialog'); asked++) {
        await sleep(650);
        await page.sayYes();
        for (let i = 0; i < 20 && isAlive(id) && (i < 4 || !await isThere(page, '.app-dialog')); i++) await sleep(50);
      }
      if (!await isThere(page, '.app-dialog')) noteStopped(id);
      return true;
    },

    /** By its handle or with the keys, and with the keys its whole project too, from the header. Undo of a drag is in the status bar. */
    async moveCard(page, { n, to, how, undo }) {
      await toCards(page, n);
      const [id, over] = [await nth(page, n), await nth(page, to)];
      if (!id || !over) return false;
      if (how !== 'drag') {
        // Every third time the header over it. Told by a number that the step has, so that a seed makes the same steps as before.
        const target = to % 3 ? `si-${id}` : await page.value(`document.getElementById(${say(`si-${id}`)})?.closest('.card-group')?.firstElementChild.id || ''`);
        if (!target || !await walkTo(page, target)) return false;
        await page.key(how === 'Alt+Up' ? 'ArrowUp' : 'ArrowDown', { keyCode: how === 'Alt+Up' ? 38 : 40, modifiers: 1 });
        return true;
      }
      if (id === over) return false;
      await mouse(page, 'mouseMoved', await at(page, rowOf(id), 0.5));
      const from = await at(page, `${rowOf(id)} .session-drag-handle`, 0.5), end = await at(page, rowOf(over), to % 2 ? 0.2 : 0.8);
      if (!from || !end) return false;
      await mouse(page, 'mouseMoved', from);
      await mouse(page, 'mousePressed', from, { button: 'left', clickCount: 1 });
      for (let i = 1; i <= 5; i++) { await mouse(page, 'mouseMoved', { x: from.x + 3, y: from.y + (end.y - from.y) * i / 5 }, { button: 'left', buttons: 1 }); await sleep(20); }
      await mouse(page, 'mouseReleased', { x: from.x + 3, y: end.y }, { button: 'left', clickCount: 1 });
      if (undo) { await sleep(100); await click(page, '#status-bar-note button'); }
      return true;
    },

    /** Workflows of a session as Claude Code writes them, and their bar on the card. */
    async flows(page, { n, act, at: number }) {
      await toCards(page, n);
      // For all but the first there has to be one. Main sees new workflows some seconds later.
      const withLine = act === 'begin' ? null : await page.value(`(() => { const all = [...document.querySelectorAll('#active-top .card-flows')].filter((el) => el.textContent); return all.length ? all[${n} % all.length].closest('.session-item').dataset.sessionId : null; })()`);
      const id = withLine || await nth(page, n);
      if (!id) return false;
      const dir = fileOf(id, '');
      if (!dir || !isStarted(id)) return false;
      const name = FLOWS[number % FLOWS.length], flow = `wf_${String(number % FLOWS.length).padStart(8, '0')}-abc`;
      const journal = path.join(dir, 'subagents', 'workflows', flow, 'journal.jsonl');
      fs.mkdirSync(path.dirname(journal), { recursive: true });
      fs.mkdirSync(path.join(dir, 'workflows', 'scripts'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'workflows', 'scripts', `${name}-${flow}.js`), '');
      const begun = fs.existsSync(journal) ? fs.readFileSync(journal, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
      const done = new Set(begun.filter(({ type }) => type === 'result').map(({ key }) => key));
      const open = begun.filter(({ type, key }) => type === 'started' && !done.has(key)).map(({ key }) => ({ type: 'result', key }));
      // More agents, one that is done, or all.
      const lines = act === 'begin' || act === 'more' ? ['k', 'm'].map((letter) => ({ type: 'started', key: `${letter}${number}`, agentId: `a${letter}${number}`, label: `look at boat ${word(number)}` })) : act === 'done' ? open.slice(0, 1) : open;
      if (!lines.length) return false;
      fs.appendFileSync(journal, lines.map((line) => `${say(line)}\n`).join(''));
      return true;
    },

    /** Claude writes something, or the user asked: what the card is about. */
    async cardSays(page, { n, who, at: number }) {
      const file = fileOf(await nth(page, n) || '');
      if (!file || !fs.existsSync(file)) return false;
      const id = path.basename(file, '.jsonl');
      const text = { claude: `I looked at boat ${word(number)}. Its rope is new now.`, asks: `The boat ${word(number)} is ready. Shall I paint it red?`, user: `Look at boat ${word(number)}` }[who];
      const role = who === 'user' ? 'user' : 'assistant';
      fs.appendFileSync(file, `${say({ parentUuid: null, isSidechain: false, type: role, uuid: `u-${number}-${Date.now()}`, sessionId: id, cwd: run[SESSIONS.find((one) => one.id === id).project], version: '2.1.0', timestamp: new Date().toISOString(), message: { role, content: role === 'user' ? text : [{ type: 'text', text }] } })}\n`);
      return true;
    },

    /** The hook writes how full a session is that need not be on screen. */
    async cardContext(page, { n, part }) {
      const id = await nth(page, n);
      if (!id || !isStarted(id)) return false;
      fs.mkdirSync(run.hook, { recursive: true });
      fs.writeFileSync(path.join(run.hook, `${id}.json`), say({ total_input_tokens: part * 10000, context_window_size: 1000000, used_percentage: part, ts: Date.now() / 1000 }));
      return page.value(`(handoffRefresh(${say(id)}), true)`);
    },

    /** With F6 into the list, some rows down, and on. */
    async walk(page, { down, end }) {
      if (await page.value('!!document.querySelector(KEY_LAYERS)')) return false;
      if (!await isInList(page)) await page.key('F6', { keyCode: 117 }); // there it would lead away
      if (!await isInList(page)) return false;
      for (let i = 0; i < down; i++) await page.key('ArrowDown', { keyCode: 40 });
      if (!await isInList(page)) return { found: [{ rule: 'the list lost the keyboard', text: `after F6 and ${down} times Down` }] };
      if (end === 'Enter') await page.enter(); else if (end === 'Escape') await page.escape();
      return true;
    },
  };
  return hands;
}

module.exports = { CARDS, judgeCards, judgeOrders, judgePlaces, createCardHands, timeless };
