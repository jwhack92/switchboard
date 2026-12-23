// search-also.js: the search box finds notes and conversations together.
//
// The Sessions tab lists sessions and the Memory tab lists notes. What a search
// finds of the other kind stands above the list: how many, which leads to that
// tab with the same words, and the first few, which open at once.
//
// Each kind is asked for by itself and shown when it is there. Conversations are
// searched in a worker (search-store.js), notes in the database of main
// (knowledge-ipc.js), so neither waits for the other.
//
// Depends on: note-list.js (plural), session-chains.js (SessionChains)
// Depends on globals, when called: searchInput, searchBar, sessionMap, runSearch
//   (app.js), clickTab (view-history.js), openNote (note-view.js),
//   showJsonlViewer (jsonl-viewer.js)

const ALSO_SHOWN = 3;

let alsoAsked = 0;

/** The same words in another tab. A tab switch empties the box. */
function searchInTab(name) {
  const text = searchInput.value;
  window.SearchIn?.clear(); // the sessions that were counted are those of every folder
  clickTab(name);
  searchInput.value = text;
  searchBar.classList.add('has-query');
  searchInput.focus();
  runSearch();
}

function hideSearchAlso() {
  alsoAsked++;
  const box = document.getElementById('search-also');
  box.hidden = true;
  box.replaceChildren();
}

/** rows: [{ title, where, open }]; mayBeMore: not everything was read yet. */
function drawSearchAlso({ count, noun, tab, tabName, rows, mayBeMore }) {
  const box = document.getElementById('search-also');
  const button = (className, text, run) => {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = className;
    el.textContent = text;
    el.addEventListener('click', run);
    return el;
  };
  const all = button('search-also-all', `${window.NoteList.plural(count, `${noun} matches`, `${noun}s match`)} too${mayBeMore ? ', more may be found' : ''}`, () => searchInTab(tab));
  all.title = `Show in the ${tabName} tab`;
  box.replaceChildren(all, ...rows.map(({ title, where, open }) => {
    const row = button('search-also-row', title, open);
    row.title = where ? `${title} (${where})` : title;
    if (where) {
      const el = document.createElement('span');
      el.className = 'search-also-where';
      el.textContent = where;
      row.append(el);
    }
    return row;
  }));
  box.hidden = !count;
}

async function findNotesToo(query, titlesOnly) {
  const { count, top, reading, words, instead } = await window.api.searchNotes(query, titlesOnly);
  if (instead) return null; // other words than those in the box: "match too" would not be true
  return {
    count, noun: 'note', tab: 'memory', tabName: 'Agent files', mayBeMore: reading,
    rows: top.slice(0, ALSO_SHOWN).map((note) => ({ title: note.title, where: note.where, open: () => openNote(note, { find: titlesOnly ? [] : words }) })),
  };
}

async function findSessionsToo(query, titlesOnly) {
  const { ids, passages = {}, coverage, instead, some } = await window.api.search('session', query, titlesOnly);
  if (instead || some) return null;
  const known = ids.slice(0, ALSO_SHOWN).map((id) => sessionMap.get(id)).filter(Boolean);
  return {
    count: ids.length, noun: 'session', tab: 'sessions', tabName: 'Sessions', mayBeMore: coverage === 'reading',
    rows: known.map((session) => ({
      title: (SessionChains.nameOf(session) || session.sessionId) + SessionChains.partText(session),
      where: '',
      // Its messages: a click on what was found must not start a session.
      open: () => showJsonlViewer(session, passages[session.sessionId]),
    })),
  };
}

/** Asks for what the list of this tab does not show. Never rejects. */
async function searchAlso(tab, query, titlesOnly) {
  const own = ++alsoAsked;
  const find = { sessions: findNotesToo, memory: findSessionsToo }[tab];
  if (!find) return;
  let found = null;
  try { found = await find(query, titlesOnly); } catch (err) { console.warn('[search] the other kind could not be searched:', err.message); }
  if (own !== alsoAsked) return;
  if (found) drawSearchAlso(found); else hideSearchAlso();
}

if (typeof module !== 'undefined' && module.exports) module.exports = { searchAlso, hideSearchAlso, searchInTab };
