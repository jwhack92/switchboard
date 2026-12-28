// What a session row shows of its state (symbol and pill), and the count line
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

/** Counts every session main knows of, not the rows: filters and folds hide rows. */
function buildCountLine() {
  const { parts, text, all } = SessionState.countLine(countedStates().map(({ id, st }) => (window.ActiveTop?.isYours(id, st) ? { ...st, state: 'yours' } : st)));
  const line = document.createElement('div');
  line.id = 'sidebar-countline';
  line.title = [all, totalsText()].filter(Boolean).join('\n');
  if (!parts.length) line.append(document.createTextNode(text));
  parts.forEach((part, i) => {
    if (i > 0) line.append(document.createTextNode(' · '));
    // An alarm is a button that goes to the next session in it (sidebar-layout.js).
    const alarm = SessionState.isAlarm(part.key) || part.key === 'yours';
    const el = document.createElement(alarm ? 'button' : 'span');
    el.dataset.part = part.key;
    el.textContent = part.text;
    if (alarm) el.title = 'Show the next one in the list' + (part.key === 'attention' && AppKeys.label('next-waiting') ? `. ${AppKeys.label('next-waiting')} opens it` : '');
    line.append(el);
  });
  const shared = window.SharedFiles?.buildCount();
  if (shared) line.append(' · ', shared);
  return line;
}
