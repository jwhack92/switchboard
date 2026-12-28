// What a session row shows of its state (symbol and pill), and how many call for the user
// above the list. The Projects tab's rows take the pill from here too. The state
// itself is session-state.js's answer, asked through signals-client.js, so no
// row decides anything here.
//
// The elements are always in the row and empty or hidden when they do not
// apply, so a row can be repainted in place between two renders of the list.

const PILL_TITLES = {
  attention: 'Asked you something and has no answer yet',
  long: 'How long it has been working on one request',
  aside: 'Set aside: it calls for you again then',
  limit: 'Stopped at a limit of your plan. Plan usage has more: click the usage in the status bar',
  goesOn: 'Goes on by itself when the limit is over. Click to take that back',
  agents: 'Agents that work in the background',
  unsent: 'Text stands at its prompt and was not sent',
  workflow: 'How many of the agents its workflow started have finished',
};

function buildStateSymbol() {
  const symbol = document.createElement('span');
  symbol.className = 'session-state';
  symbol.setAttribute('role', 'img');
  return symbol;
}

function buildSessionPill() {
  const pill = document.createElement('span');
  const sym = document.createElement('span');
  const text = document.createElement('span');
  pill.className = 'session-pill';
  sym.className = 'pill-sym';
  text.className = 'pill-text';
  pill.hidden = true;
  pill.append(sym, text);
  return pill;
}

function fillSessionPill(pill, st) {
  const shown = SessionState.pillFor(st);
  if (!shown && pill.hidden) return;    // most have none
  pill.className = 'session-pill' + (shown ? ' ' + shown.kind : '') + (shown?.goesOn ? ' goes-on' : '');
  pill.hidden = !shown;
  pill.title = !shown ? '' : shown.kind === 'error' ? SessionState.stateText(st) : shown.goesOn ? PILL_TITLES.goesOn : PILL_TITLES[shown.kind] || '';
  stampHtml(pill.querySelector('.pill-sym'), shown ? SidebarModel.pillSymbol(shown.kind) : '');
  const text = pill.querySelector('.pill-text');
  text.textContent = shown ? shown.text : '';
  // The word is dropped where the sidebar is narrow.
  const [, before, count, behind] = ['long', 'agents', 'workflow'].includes(shown?.kind) ? /^(\D*)(\d.*?)( agents?(?: done| running)?)?$/.exec(shown.text) : [];
  if (count) {
    const word = document.createElement('span');
    word.className = 'pill-word';
    word.textContent = before || behind;
    text.replaceChildren(...(before ? [word, count] : [count, word]));
  }
}

/** For the Projects tab's rows, which say in other ways what is no alarm. */
function fillAlarmPill(pill, st) {
  fillSessionPill(pill, st.alarm || st.state === 'aside' ? st : { state: '' });
}

/** Writes a state into a row of the sidebar. */
function showSessionState(item, st) {
  const symbol = item.querySelector('.session-state');
  const word = SessionState.stateText(st);
  const state = SessionState.shownState(st);
  if (item.dataset.state !== state || symbol.title !== word) {
    item.dataset.state = state;
    stampHtml(symbol, SidebarModel.stateSymbol(state));
    symbol.title = word;
    symbol.setAttribute('aria-label', word);
  }
  fillSessionPill(item.querySelector('.session-pill'), st);
  window.ActiveTop?.paintState(item, st);
}

/** For a change that is this window's own (read, unread), which no signal from main reports. */
function paintSessionRow(sessionId) {
  const item = document.getElementById('si-' + sessionId);
  if (item) showSessionState(item, stateForId(sessionId));
  window.SidebarStrip?.draw();
  window.GridCards?.paint(sessionId);
}

/**
 * Beside the gear stands how many call for the user: the rest is said by the cards and the rows, and all
 * of it in the title of the Sessions tab. Counts every session main knows of, not the rows: filters and folds hide rows.
 */
function paintCountLine() {
  const line = document.getElementById('sidebar-countline');
  if (!line) return;
  const { parts, all } = SessionState.countLine(countedStates().map(({ id, st }) => (window.ActiveTop?.isYours(id, st) ? { ...st, state: 'yours' } : st)));
  const totals = ['Sessions', all, totalsText()].join('\n');
  const tab = document.querySelector('.sidebar-tab[data-tab="sessions"]');
  if (tab && tab.title !== totals) tab.title = totals;
  // Each is a button that goes to the next session in it (sidebar-layout.js).
  const buttons = parts.filter(({ key }) => SessionState.isAlarm(key) || key === 'yours').map(({ key, text }) => {
    const el = document.createElement('button');
    el.type = 'button';
    el.dataset.part = key;
    el.title = `${text}. Show the next one in the list` + (key === 'attention' && AppKeys.label('next-waiting') ? `. ${AppKeys.label('next-waiting')} opens it` : '');
    // Where there is no room for the words the number stands alone (active-top.css).
    const [, n, words] = /^(\d+)(.*)$/.exec(text);
    const rest = document.createElement('span');
    rest.className = 'count-words';
    rest.textContent = words;
    el.append(n, rest);
    return el;
  });
  const shared = window.SharedFiles?.buildCount();
  if (shared) buttons.push(shared);
  const say = (some) => some.map((el) => el.textContent).join(' · ');
  // Left alone when nothing changed, so that none is replaced under a click.
  if (say([...line.children]) === say(buttons)) return;
  const held = line.contains(document.activeElement) ? document.activeElement.dataset.part : null;
  line.replaceChildren(...buttons);
  if (held) line.querySelector(`button[data-part="${held}"]`)?.focus();
}
