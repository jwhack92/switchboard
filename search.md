# Build plan: search whole conversations

Written 2026-12-21. Code read at three places, because the merge this plan builds on does not exist yet:

- **R** = `switchboard-read` at 0448630 (the merged batch)
- **I** = `perf/indexing` at b46623c (worktree `switchboard-index`)
- **H** = `origin/feat/history-view` at a3f9ec4 (read with `git show`)

The branch I is at 174defd by now: three small fixes, nothing this plan names. The integration branch `integ/2026-12-21` (a431c1d) already holds H, not yet I; every text this plan uses as an anchor in `public/` is in it, once where it has to be.

Line numbers are of those commits and will have moved. Every edit below is anchored by a function name or a text that is in the file once. Code blocks marked *whole file* or *replace* are meant to be taken as they stand. What was run, and what was not, is listed at the end of section 2. What a check of this plan changed is listed at its end.

**Goal.** Search the whole text of every conversation. All words must match, in any order. Show the total and say when the list is cut. Open the message history at the match. Indexing runs in a worker, only reads what is new, survives a crash and a damaged file.

---

## 0. Before you start

Work on a branch made from the merged batch, in a worktree of its own. Check these five things first. If one fails, stop and report it; do not work around it.

| Check | Command | Must show |
|---|---|---|
| Index work is merged | `grep -c "createProjectLists" main.js` and `ls projects-watcher.js memory-index.js transcript-tail.js` | 1 or more, all three files |
| History view is merged (tasks 6 and 7 only) | `ls public/history-find.js public/history-page.js` and `grep -c "createHistoryPage" public/jsonl-viewer.js` | both files, 1 or more |
| The search block is where it was | `grep -c "// --- Search (debounced, per-tab FTS) ---" public/app.js` and the same for `// --- Stop session helper ---` | 1 and 1 |
| The IPC block is where it was | `grep -c "// --- IPC: search ---" main.js` and `// --- IPC: settings ---` | 1 and 1 |
| SQLite is new enough | `grep '#define SQLITE_VERSION ' node_modules/better-sqlite3/deps/sqlite3/sqlite3.h` | 3.43 or higher (it was 3.51.3) |

Rules for every task:

- Write the tests first and see them fail for the right reason. Then the code. Then make each listed breakage by hand, see the named test fail, and put the code back.
- `db.js` and `search-index.js` need better-sqlite3, which is built for Electron. Their tests run the code in the Electron binary as Node, never the app (pattern: I `test/db-search-index.test.js:19-37`).
- Never open the real `~/.switchboard` or write in `~/.claude`. Tests make their own temporary folders.
- New main-process modules are required below the `electron-reloader` line of `main.js` (the blocks named here are).
- No new package.

**Order and what can run at the same time**

```
lane A   1 words, total, status line ──────────────► 5 wiring in main ──► 7 passages in the sidebar
lane B   2 index file ──► 3 query ──► 4 worker and store ──► (5)             ▲
lane C   6 history opens at a match ─────────────────────────────────────────┘
```

Lanes A, B and C can start together. Both task 1 and task 2 need `search-text.js`: it is given whole in section 3, both lanes add the identical file, and git merges identical files without a conflict.

---

## 1. Facts

**What the search covers today**

1. It covers much less than "the first 8,000 characters": the parser takes only the first text block of a record, cuts it to 500 characters, and stops once 8,000 are collected (I `harnesses/claude.js:91-92, 149-165`).
2. The whole query is one quoted phrase and the answer is cut at 50 without saying so (I `db.js:850-861`, `main.js:1711-1713`). As one phrase a search of two words finds only a small part of the sessions that hold both.
3. One or two characters find nothing: the trigram tokenizer returns no token for a text under three characters (`node_modules/better-sqlite3/deps/sqlite3/sqlite3.c:263541`, first loop).
4. A snippet is computed and thrown away: the window uses only the ids (I `db.js:606-613`, `public/app.js:994-995`).
5. A late answer can overwrite a newer one: the handler awaits the answer and never checks that the box still says the same (I `public/app.js:982-1026`). That hardly shows while main answers at once; it will with a worker.
6. A failed search silently shows the unfiltered list (I `public/app.js:1018-1024`).
7. Leaving the tab empties the box but does not draw the list again, so it stays filtered with an empty box (R `public/app.js:1808-1812` against `1823-1845`).
8. While a search is on, the sidebar lays out every row it gets; otherwise it hides older ones (R `public/sidebar.js:232-246`).
   The buttons Pinned, Running and Today choose out of what the search left (R `public/sidebar.js:158-170`): a list cut before them would hide a pinned session that matches.
9. The project page has its own search, over given session ids, with the same one-phrase rule (R `public/projects-view.js`, `updateProjectSessionSearch`; I `db.js:918-926`).

**What the index work leaves in place (branch I)**

10. The watcher reports changed transcripts per folder, 0.5 s after the last event and at the latest after 2 s, as `refresh(folder, ids)`; `ids` is a Set or null for the whole folder (I `projects-watcher.js:12, 57-72, 95-100, 117`; wired in `main.js:2736-2739`). After missed events it calls `recover()` (I `main.js:2742-2748`).
11. Sessions are still parsed and written to the old index on the main thread, now without rewriting unchanged rows (I `session-cache.js:199-221`, `db.js:788-793, 804`).
12. `scanLines` reads a file line by line from a byte, can be stopped by its callback, and answers the byte after the last whole line (I `jsonl-scan.js:14-22, 55-57, 68`). That is a resume point in the middle of a file.
13. A transcript counts as appended to when the hash of its first 4 KB, its device and its inode are unchanged (I `harnesses/claude.js:94-105, 183-187`).

**The message history (branch H)**

14. `historyFind` offers `open`, `close` and `reset` (H `public/history-find.js:317`). A search first waits for `historyPage.whenDone`, then starts from the current match, else the selection, else what is in view (`:197-214`).
15. Rendered messages carry nothing that says which transcript line they came from (H `public/jsonl-viewer.js:563`).
16. **The two branches do not fit together as they are.** H reads the history with one call and takes `entries` for the whole transcript (H `public/jsonl-viewer.js:642-660`). On I that call answers only the last page of about 1 MB (I `transcript-tail.js:11, 58-70`, `main.js:1999-2000`). A plain merge would show the end of a long history as if it were all of it, and Ctrl+F would give a total for that part. Task 6 closes this for good, whatever the merge did.

**Sizes to plan for:** about 1,000 conversations of 4 MB on average, the largest near 100 MB, 5 GB together, of which about 80 MB is the text of messages; tens of thousands of agents' transcripts beside them.

**What an index of that text costs.** Measured in memory on 4.4 MB of public documentation in 7,402 pieces of 588 characters on average:

| FTS5 index, without the text | Size against the text | Finds inside words |
|---|---|---|
| trigram, full detail (today's kind) | 2.80 | yes |
| trigram, `detail=none` | 0.74 | yes, after a check of the text |
| words (`unicode61`) | 0.43 | no |

The text itself, compressed per message: 0.49. Of 1,002 messages the `detail=none` index named for "function", 998 really held it; for "install" 484 of 510. Writing took 1.8 s for the 4.4 MB.

---

## 2. Choices

1. **A database file of its own, `search.db`, next to `switchboard.db`, opened only by the worker.** Everything in it can be read again from the transcripts, so a damaged file is deleted and made again; `switchboard.db` holds names, stars and projects and must never be treated like that. One thread and one connection for reading and writing means no locking and nothing to coordinate when the file is deleted. The cost: a search waits for the slice of reading in front of it, at most about a quarter of a second.
2. **Trigram index with `detail=none`, the text beside it compressed.** About 1.23 times the text: roughly **100 MB** for today's 79 MB. The full-detail index would need about 260 MB. A word index would be 73 MB but would no longer find "board" in "switchboard" or "code" in "barcode", which works today. The price of `detail=none` is that a hit has to be checked against the text; that is one line of code and, on the numbers above, hardly ever in vain.
3. **What counts as conversation: the text of user and assistant messages.** Not tool calls, their output, or thinking. They are 98% of the 5.4 GB, and a search for a common word would match every session that ever printed it. Ctrl+F in one history still finds them.
4. **Agents' own transcripts are not searched.** 34 GB in 36,000 files, and the sidebar has no row to show for one.
5. **All words in one session, not in one message.** Each word may be in the title or in any message. The passage shown is the newest message that holds all of them, else the newest that holds the longest one.
6. **Quotes keep a phrase together** (`"context handoff" meter`). Without it the change would take away the only thing today's search can do.
7. **Newest first, no ranking.** The sidebar sorts by time anyway (R `public/sidebar.js:175-182`), so today's rank only decided which 50 survived. The total is always the full number, 200 rows are shown, and the line under the box says so. While Pinned, Running or Today is on, nothing is cut: those buttons choose out of all matches, and few are left.
8. **The old index stays as it is.** It answers searches in titles, plans and agent files, stands in while the first reading runs and when the worker cannot run. Nothing that is found today is lost at any moment.
9. **The match is named by the `uuid` of its transcript line,** not by a byte position: it fits both ways a history can be loaded.
10. **No check of the whole file at start.** SQLite's journal makes a crash harmless; damage shows as an error when the file is used, and is handled there. The token store made the same choice (I `token-usage.js:612`).

**Tried and not tried.** The index sizes, the statements with `detail=none`, `contentless_delete=1`, large row numbers, range deletes, the word splitting and the statement of `searchByType` were each run once in memory (Python's and Node's own SQLite, 3.50 and 3.51). Of the code blocks below, all were checked for syntax; `search-text.js`, `searchStatusText`, `searchMarks` and the loop of `workers/search.js` (with a fake index) also ran once in memory and gave what the tests expect. the check of this plan then ran `search-index.js` with `query`, `workers/search.js` and `search-store.js` on small transcripts of its own, in plain Node over Node's SQLite 3.51 behind a stand-in for better-sqlite3 (tasks 2 and 3 except tests 1, 7 and 10 and the 300 messages of 4; task 4 test 13), and the block for `app.js` with fakes (task 1 tests 9 to 12). They passed. **Not** run: better-sqlite3 itself with this code, Electron, the wiring in main, the changes to the history, and anything on a real page.

---

## 3. Shared by all tasks

### `search-text.js` (whole file; created by task 1, or by task 2 if it starts first)

```js
'use strict';

/**
 * What a search box means, for the main process (db.js, conversation-search.js) and the search
 * worker (search-index.js): words in any order, each of them anywhere, also inside a longer word.
 * main.js loads this file after its reloader line: a change here needs an app restart.
 */

const MOST_WORDS = 50;       // a pasted page is not a search; what is left out here is not looked for
const SNIPPET_BEFORE = 40;
const SNIPPET_LENGTH = 120;  // about two lines of the sidebar

/** Text as it is compared: one way to write an accent, no capitals. */
const fold = (text) => String(text).normalize('NFC').replace(/\0/g, ' ').toLowerCase();

/** The words of a query, folded, each once. What stands "in quotes" is one word, spaces included. */
function wordsOf(query) {
  const words = [...fold(query).matchAll(/"([^"]+)"|(\S+)/g)]
    .map((m) => (m[1] ?? m[2]).replace(/"/g, '').trim().replace(/\s+/g, ' '))
    .filter(Boolean);
  return [...new Set(words)].slice(0, MOST_WORDS);
}

/** A trigram index finds nothing for one or two characters: such a word is looked for in the text. */
const isShort = (word) => [...word].length < 3;

/** A text as an FTS5 string. */
const quoted = (text) => '"' + text.replace(/"/g, '""') + '"';

/**
 * Where the words stand in a text, and what to look for there: all of them in a row if they are,
 * else the longest that is in it. Null: none of them is.
 */
function bestMatch(text, words) {
  if (words.length > 1) {
    const inARow = words.map((w) => w.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')).join('\\s+');
    const m = new RegExp(inARow, 'iu').exec(text);
    if (m) return { find: words.join(' '), at: m.index };
  }
  const folded = fold(text);
  for (const word of [...words].sort((a, b) => b.length - a.length)) {
    const at = folded.indexOf(word);
    if (at !== -1) return { find: word, at };
  }
  return null;
}

/** One line around a place in a text. */
function snippetAt(text, at) {
  const from = Math.max(0, at - SNIPPET_BEFORE);
  const to = Math.min(text.length, from + SNIPPET_LENGTH);
  // A cut can leave half an emoji: toWellFormed makes it U+FFFD.
  const line = text.slice(from, to).toWellFormed().replace(/\uFFFD/g, '').replace(/\s+/g, ' ').trim();
  return (from > 0 ? '\u2026' : '') + line + (to < text.length ? '\u2026' : '');
}

module.exports = { fold, wordsOf, isShort, quoted, bestMatch, snippetAt };
```

### The answer a window gets from `window.api.search(type, query, titleOnly)`

```
{ ids:      every match, sessions the newest first, plans and files the best first
  shown:    how many of ids to show (200 for sessions, all for the others)
  words:    the words that were looked for
  passages: { [session id]: { uuid | null, find, snippet } }   from task 5, sessions only
  coverage: 'whole' | 'reading' | 'start'                       from task 5, sessions only
  done, files }                                                 with coverage 'reading'
```

`window.api.searchSessionIds(query, ids)` keeps its answer: an array of ids.

---

## Task 1: all words, the real total, and a line that says so

*Lane A. No dependency. Useful by itself: still the old index, but every tab gets the new rules.*

**Goal.** Words match in any order, one or two characters work, the total is shown, a cut list says it is cut, late answers are dropped, a failed search says so.

**Files.** New: `search-text.js` (section 3), `conversation-search.js`, `public/search-view.js`, `test/search-text.test.js`, `test/conversation-search.test.js`, `test/search-view.test.js`. Changed: `db.js`, `main.js`, `preload.js`, `public/app.js`, `public/index.html`, `public/style.css`, `test/db-search-index.test.js`.

### Code

**`db.js`.** Import `const { isShort, quoted } = require('./search-text');` at the top. Remove the prepared statements `searchQuery` and `searchSessionIds`, the function `searchSessionIds` with its comment, and its name in `module.exports`. Replace `searchByType`:

```js
/**
 * The entries of a type that hold every one of the words (wordsOf in search-text.js), each word in
 * the title or the body: their ids, the best match first. A word may be part of a longer one.
 */
function searchByType(type, words, { titleOnly = false } = {}) {
  if (!words.length) return [];
  const long = words.filter((w) => !isShort(w));
  const short = words.filter(isShort);
  const match = long.map(quoted).join(' AND ');
  const text = titleOnly ? 'search_fts.title' : "search_fts.title || ' ' || search_fts.body";
  const where = [
    'search_map.type = ?',
    ...(match ? ['search_fts MATCH ?'] : []),
    ...short.map(() => `instr(lower(${text}), ?) > 0`),
  ];
  return db.prepare(`
    SELECT search_map.id FROM search_fts JOIN search_map ON search_fts.rowid = search_map.rowid
    WHERE ${where.join(' AND ')}
    ORDER BY ${match ? 'rank' : 'search_map.rowid DESC'}
  `).pluck().all(type, ...(match ? [titleOnly ? `title : (${match})` : match] : []), ...short);
}
```

There is no `try` in it any more: every word is quoted, so a failure is a real one, and the window says so.

**`conversation-search.js`** (whole file; task 5 replaces `find`):

```js
'use strict';
const { wordsOf } = require('./search-text');

/**
 * The search over sessions, for the sidebar and for the page of a project.
 * main.js loads this file after its reloader line: a change here needs an app restart.
 */

// The sidebar lays out every row it gets while a search is on. More than this are counted, not drawn.
const SHOWN = 200;

const timeOf = (s) => new Date(s.modified || 0).getTime() || 0;

/**
 * sessions()                         every session: [{ sessionId, folder, modified, listed }];
 *                                    listed: the sidebar can show it
 * searchStart(words, { titleOnly })  the session ids db.js finds: title and the start of the text
 */
function createConversationSearch({ sessions, searchStart }) {
  async function find(list, words) {
    const found = new Set(searchStart(words));
    return { ids: list.map((s) => s.sessionId).filter((id) => found.has(id)) };
  }

  return {
    /** The answer for the search box: { ids, shown, words, ... }, the newest session first. */
    async search(query, titleOnly = false) {
      const words = wordsOf(query);
      if (!words.length) return { ids: [], shown: SHOWN, words };
      const list = sessions().filter((s) => s.listed).sort((a, b) => timeOf(b) - timeOf(a));
      if (titleOnly) {
        const found = new Set(searchStart(words, { titleOnly: true }));
        return { ids: list.map((s) => s.sessionId).filter((id) => found.has(id)), shown: SHOWN, words };
      }
      return { ...(await find(list, words)), shown: SHOWN, words };
    },
    /** Which of these sessions match. */
    async within(query, sessionIds) {
      const words = wordsOf(query);
      if (!words.length) return [];
      const wanted = new Set(sessionIds);
      return (await find(sessions().filter((s) => wanted.has(s.sessionId)), words)).ids;
    },
  };
}

module.exports = { createConversationSearch };
```

**`main.js`.** Drop `searchSessionIds` from the names taken out of `dbModule`. Replace everything from `// --- IPC: search ---` up to (not including) `// --- IPC: settings ---`:

```js
// --- IPC: search ---
const { wordsOf } = require('./search-text');
const conversationSearch = require('./conversation-search').createConversationSearch({
  sessions: () => {
    const hidden = new Set((getSetting('global') || {}).hiddenProjects || []);
    return getAllCached().map(({ sessionId, folder, modified, projectPath }) => (
      { sessionId, folder, modified, listed: !!projectPath && !hidden.has(projectPath) }));
  },
  searchStart: (words, options) => searchByType('session', words, options),
});

ipcMain.handle('search', (_event, type, query, titleOnly) => {
  if (typeof query !== 'string') return { ids: [], shown: 0, words: [] };
  if (type === 'session') return conversationSearch.search(query, !!titleOnly);
  const words = wordsOf(query);
  const ids = searchByType(type, words, { titleOnly: !!titleOnly });
  return { ids, shown: ids.length, words };
});

// Which of these sessions match, for the page of a project.
ipcMain.handle('search-session-ids', (_event, query, sessionIds) => {
  if (typeof query !== 'string' || !Array.isArray(sessionIds) || sessionIds.some(id => typeof id !== 'string')) return [];
  return conversationSearch.within(query, sessionIds);
});

```

**`preload.js`.** Only the comment above `search`: `// { ids, shown, words, ... }: every match, and how many of them to show (conversation-search.js).`

**`public/search-view.js`** (whole file; task 7 adds to it):

```js
// search-view.js: what the search box says about its result. app.js owns the box and the filter.

const searchCount = (n) => n.toLocaleString('en-US');

/**
 * "829 sessions found, the 200 newest are shown." noun: 'session', 'plan' or 'file'.
 * filtered: Pinned, Running or Today is on. They choose out of all that was found.
 */
function searchStatusText({ found, shown = found, noun, folders = 0, filtered = false }) {
  let text;
  if (!found) text = `No ${noun} matches.`;
  else {
    text = `${searchCount(found)} ${noun}${found === 1 ? '' : 's'} found`;
    if (filtered) text += '. Only those that fit the filter are shown.';
    else text += shown < found ? `, the ${searchCount(shown)} newest are shown.` : '.';
  }
  if (folders) text += ` ${folders} folder${folders === 1 ? ' matches' : 's match'} by name.`;
  return text;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { searchStatusText };
}
```

**`public/index.html`.** After the closing `</div>` of `#search-bar`: `<div id="search-status" role="status" hidden></div>`. Before `<script src="sidebar.js"></script>`: `<script src="search-view.js"></script>`.

**`public/style.css`.** After the rule `#search-titles-toggle.active`:

```css
#search-status {
  margin-top: -6px;
  padding: 0 16px 10px;
  font-size: 11px;
  color: #babac6;
}
```

**`public/app.js`**, three places. Below `let searchMatchProjectPaths = null;`:

```js
let searchCutIds = null; // the newest of searchMatchIds, when there are more than the sidebar draws at once
let searchShown = null;  // what the line under the box says about the sessions (searchStatusText), or null
```

In `refreshSidebar`, as the first line inside its `if (searchMatchIds !== null) {`:

```js
    // Pinned, Running and Today choose out of everything that was found.
    const found = searchCutIds && !sidebarFiltered() ? searchCutIds : searchMatchIds;
```

In the same block the two `searchMatchIds.has(` become `found.has(`. After `renderProjects(projects, resort);` add `showSessionsFound();`: a filter button draws the list again and changes what the line has to say.

Replace everything from `// --- Search (debounced, per-tab FTS) ---` up to (not including) `// --- Stop session helper ---`:

```js
// --- Search (debounced, per-tab FTS) ---
let searchDebounceTimer = null;
let searchVersion = 0;   // an answer that comes after the box changed, or was left, is dropped
const searchClear = document.getElementById('search-clear');
const searchTitlesToggle = document.getElementById('search-titles-toggle');
const searchStatus = document.getElementById('search-status');
let searchTitlesOnly = false;

// Load persisted preference
(async () => {
  const saved = await window.api.getSetting('searchTitlesOnly');
  if (saved) {
    searchTitlesOnly = true;
    searchTitlesToggle.classList.add('active');
  }
})();

searchTitlesToggle.addEventListener('click', async () => {
  searchTitlesOnly = !searchTitlesOnly;
  searchTitlesToggle.classList.toggle('active', searchTitlesOnly);
  await window.api.setSetting('searchTitlesOnly', searchTitlesOnly);
  if (searchInput.value.trim()) runSearch();
});

function showSearchStatus(text) {
  searchStatus.textContent = text;
  searchStatus.hidden = !text;
}

function sidebarFiltered() {
  return showStarredOnly || showRunningOnly || showTodayOnly;
}

/** The line for a search over sessions, after every draw of the list. */
function showSessionsFound() {
  if (searchShown) showSearchStatus(searchStatusText({ ...searchShown, filtered: sidebarFiltered() }));
}

/** Empties the box. Nothing is filtered then, and an answer on its way filters nothing either. */
function forgetSearch() {
  searchVersion++;
  clearTimeout(searchDebounceTimer);
  searchDebounceTimer = null;
  searchInput.value = '';
  searchBar.classList.remove('has-query');
  searchMatchIds = searchCutIds = searchMatchProjectPaths = searchShown = null;
  showSearchStatus('');
}

function clearSearch() {
  forgetSearch();
  // Both tabs are driven by searchMatchIds: the Sessions tab filters its
  // folder groups, the Projects tab its project rows (renderProjectList).
  if (activeTab === 'sessions' || activeTab === 'projects') refreshSidebar({ resort: true });
  else if (activeTab === 'plans') renderPlans(cachedPlans);
  else if (activeTab === 'memory') renderMemories();
}

searchClear.addEventListener('click', () => {
  clearSearch();
  searchInput.focus();
});

searchInput.addEventListener('input', () => {
  // Toggle clear button visibility
  searchBar.classList.toggle('has-query', searchInput.value.length > 0);
  clearTimeout(searchDebounceTimer);
  searchDebounceTimer = setTimeout(runSearch, 200);
});

const SEARCH_TYPES = { sessions: 'session', projects: 'session', plans: 'plan', memory: 'memory' };

async function runSearch() {
  searchDebounceTimer = null;
  const tab = activeTab;
  const type = SEARCH_TYPES[tab];
  const query = searchInput.value.trim();
  if (!type) return;
  if (!query) { clearSearch(); return; }

  const mine = ++searchVersion;
  const slow = setTimeout(() => { if (mine === searchVersion) showSearchStatus('Searching\u2026'); }, 400);
  let answer;
  try {
    answer = await window.api.search(type, query, searchTitlesOnly);
  } catch (err) {
    console.error('[search] failed', err);
    if (mine !== searchVersion) return;
    searchShown = null;   // or the next draw puts the line of the last search back
    showSearchStatus('The search failed. Try again.');
    return;
  } finally {
    clearTimeout(slow);
  }
  if (mine !== searchVersion) return;
  showSearchAnswer(tab, query, answer);
}

function showSearchAnswer(tab, query, { ids, shown }) {
  if (tab === 'plans') {
    const found = new Set(ids);
    renderPlans(cachedPlans.filter(p => found.has(p.filename)));
    showSearchStatus(searchStatusText({ found: ids.length, noun: 'plan' }));
    return;
  }
  if (tab === 'memory') {
    renderMemories(new Set(ids));
    showSearchStatus(searchStatusText({ found: ids.length, noun: 'file' }));
    return;
  }
  // The Projects tab shows projects, not sessions: it needs all of them, and has its own "No project matches."
  searchMatchIds = new Set(ids);
  searchCutIds = tab === 'sessions' && ids.length > shown ? new Set(ids.slice(0, shown)) : null;
  // When title-only, also match project names
  searchMatchProjectPaths = null;
  if (searchTitlesOnly) {
    const words = query.toLowerCase().split(/\s+/);
    const named = cachedAllProjects.filter(p => {
      const name = shortProjectPath(p.projectPath).toLowerCase();
      return words.every(w => name.includes(w));
    });
    if (named.length) searchMatchProjectPaths = new Set(named.map(p => p.projectPath));
  }
  searchShown = tab === 'projects' ? null : {
    found: ids.length, shown: Math.min(shown, ids.length), noun: 'session', folders: searchMatchProjectPaths?.size || 0,
  };
  if (!searchShown) showSearchStatus('');
  refreshSidebar({ resort: true });   // it writes the line too
}

```

In the tab click handler replace the five lines from `// Clear search on tab switch` to `searchMatchProjectPaths = null;` with:

```js
    // Clear search on tab switch
    const wasFiltered = searchMatchIds !== null;
    forgetSearch();
    if (wasFiltered) refreshSidebar({ resort: true });
```

(`activeTab` is the new tab by then and the project views are left already, so this draws the two lists and nothing else.)

### Behavior in every state

| State | What the user sees |
|---|---|
| Empty or blank box | Full list, no line |
| Nothing found | "No session matches.", empty list. Agent files and plans the same with their noun |
| 1 / 12 found | "1 session found." / "12 sessions found." |
| 829 found | "829 sessions found, the 200 newest are shown." |
| 829 found, Pinned, Running or Today on, also when pressed later | All that fit the button, also older ones; "829 sessions found. Only those that fit the filter are shown." |
| Titles only, folder name matches | also "2 folders match by name." |
| Projects tab | no line; the list keeps its own text |
| The search fails | the last list stays, "The search failed. Try again.", also after the next draw |
| The answer takes longer than 0.4 s | "Searching…", the list stays until the answer comes |
| The box changed while main was busy | only the newest answer counts |
| Another tab is opened | box, line and filter are gone, and the list is whole again |

### Tests first

`test/search-text.test.js` (plain Node):

1. *words: in any order, each once, quotes keep a phrase together.* `wordsOf('  Handoff "Context  Meter" spec.md a "open po')` is `['handoff','context meter','spec.md','a','open','po']`; `wordsOf('xxx XXX')` is `['xxx']`; `wordsOf('"" "')` is `[]`; 51 different words give 50.
2. *bestMatch: the words in a row, else the longest that is there.* `('The Context\n handoff', ['context','handoff'])` gives `{ find: 'context handoff', at: 4 }`; `('a handoff', ['context','handoff'])` gives `{ find: 'handoff', at: 2 }`; `('a+b (c)', ['a+b','(c)'])` gives `find: 'a+b (c)'`; no word: null.
3. *snippetAt: one line, marked where it was cut.* 100 × `a`, a space, `needle`, a space, 200 × `b`, asked at 101: starts and ends with `…`, holds `needle`, at most 122 characters; `'one\n  two'` at 0 is `'one two'`; a text cut in the middle of `😀` holds no `\uFFFD`.

`test/db-search-index.test.js`: change the two calls in the first test to `db.searchByType('session', ['apple'])` and `['pear']`, and add

4. *searchByType: every word, anywhere, in any order.* Rows of type `plan`: a = `Context plan` / `the handoff goes in PO 12`; b = `Handoff` / `no such thing`; c = `handoff context` / `x`; and a `memory` row `context handoff`. Expect `['handoff','context']` → a and c, not b, not the memory row; `['po']` → a; `['handoff','po']` → a; title only: `['context','handoff']` → c, `['po']` → none; `['ntex']` → a and c; `[]` → none; `['he"x']` → none and no error.

`test/conversation-search.test.js`:

5. *newest first, the whole list, only what the sidebar can show.* 250 sessions with rising times, one `listed: false`, `searchStart` answers all ids shuffled. `search('x')` gives 249 ids, newest first, `shown` 200.
6. *an empty query asks nobody.* `searchStart` throws; `search('  ')` answers `ids: []`, `within('', ['a'])` answers `[]`.
7. *within answers only from the ids it was given, also hidden ones.*

`test/search-view.test.js`:

8. *searchStatusText* for 0, 1, 12, 829 of 200, 829 of 200 filtered, 1 folder, 2 folders.
9. *a late answer is dropped.* Load the block with `cut('public/app.js', '// --- Search (debounced, per-tab FTS) ---', '// --- Stop session helper ---')` and `load` from `test-support/source-cut.js`. Fakes: `document.getElementById` returning small elements with `value`, `hidden`, `textContent`, `classList` and `addEventListener` that keeps its handlers; `searchInput`, `searchBar`; a `setTimeout` that keeps the function and its delay, and the matching `clearTimeout` ("run the timer" below is the one of 200 ms; the one of 400 ms says `Searching…`, and is gone once the answer is there); `window.api.search` returning promises the test resolves by hand; `refreshSidebar` that counts and calls the block's own `showSessionsFound` (the context `load` returns has it); `searchStatusText` the real one; `searchMatchIds`, `searchCutIds`, `searchShown`, `searchMatchProjectPaths`, `showStarredOnly`, `showRunningOnly`, `showTodayOnly`, `activeTab`, `cachedAllProjects` as globals. Type `a`, run the timer, type `ab`, run the timer, resolve the second with `['2']`, then the first with `['1']`: `searchMatchIds` holds only `2`.
10. *an answer after clearing filters nothing.* Type, run the timer, call `clearSearch()`, then resolve: `searchMatchIds` is null and the line hidden.
11. *a failed search keeps the list and says so.* A search that finds 1, then one that rejects: `searchMatchIds` unchanged, the line is `The search failed. Try again.`, and still is after `refreshSidebar()`.
12. *the Projects tab gets every id, the Sessions tab the first 200.* An answer of 250 ids with `shown` 200: `searchMatchIds` has 250 both times; `searchCutIds` is null with `activeTab` `projects` and has the first 200 with `sessions`.
13. *a filter button chooses out of all matches.* `cut('public/app.js', 'function refreshSidebar(', '// --- Archive toggle ---')` with a `renderProjects` that keeps what it gets, one project with sessions 1 to 3, `searchMatchIds` of all three, `searchCutIds` of 1 and 2: two sessions are drawn, with `sidebarFiltered` answering true all three. `showSessionsFound` is called each time.

**Breakages the tests must catch.** (a) Join the words with ` OR ` in `searchByType` → 4. (b) Remove the `if (mine !== searchVersion) return;` in front of `showSearchAnswer` → 9 and 10. (c) `const found = searchMatchIds;` in `refreshSidebar` → 13.

**Must not change.** The answer of `searchSessionIds`; the setting `searchTitlesOnly`; that a search looks at archived sessions too (R `public/app.js:948-951`); the rows of `search_fts` and `search_map`; everything outside the named blocks.

**Commit:** `feat(search): all words in any order, the real total, and a line that says when the list is cut`

---

## Task 2: the index file

*Lane B. Needs only `search-text.js`.*

**Goal.** `search-index.js`: opens or makes `search.db`, finds out which transcripts changed, reads them on in small steps, drops what is gone. No thread yet, no query yet.

**Files.** New: `search-index.js`, `test-support/in-search-index.js`, `test/search-index.test.js`. Changed: `harnesses/claude.js`, `test/harness-claude.test.js`.

### Code

**`harnesses/claude.js`.** Above `readSessionFile` add, and put `messageText` and `hashHead` in `module.exports`:

```js
/**
 * What a message says, as the message history shows it: its text blocks. '' for anything else, that
 * is tool calls and their results, thinking, and records that are no message.
 */
function messageText(entry) {
  const role = entry?.type === 'message' ? entry.role : entry?.type;
  if (role !== 'user' && role !== 'assistant') return '';
  const content = entry.message?.content || entry.content;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n');
}
```

**`search-index.js`** (whole file for this task; task 3 adds `query`):

```js
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { scanLines } = require('./jsonl-scan');
const { getHarness, DEFAULT_HARNESS } = require('./harnesses');
const { fold } = require('./search-text');
const { messageText, hashHead } = getHarness(DEFAULT_HARNESS);

/**
 * search.db: the text of every conversation, one row per message. Only the search worker
 * (workers/search.js) opens it. All of it can be read again from the transcripts, so a file that is
 * damaged or of another version is deleted and made anew.
 *
 * The index is a trigram index that only knows which three characters are in a message, not where
 * (detail=none): a quarter of the size of the usual kind. A hit is therefore checked in the text,
 * which is kept compressed beside it.
 *
 * messages.id = files.id * PER_FILE + the message's number in its file. So the ids of a file follow
 * one another in the order of the conversation, and an id says which file it belongs to.
 */

const VERSION = 1;          // another number: the file is deleted and everything read again
const PER_FILE = 2 ** 20;

const SCHEMA = `
  CREATE TABLE info (version INTEGER NOT NULL, complete INTEGER NOT NULL);
  INSERT INTO info VALUES (${VERSION}, 0);
  CREATE TABLE files (
    id INTEGER PRIMARY KEY,
    path TEXT NOT NULL UNIQUE,     -- <folder>/<session id>
    size INTEGER NOT NULL,         -- of the file when it was read to its end; -1: it was not yet
    mtimeMs REAL NOT NULL,
    head TEXT NOT NULL,            -- hashHead: another value, another file
    readTo INTEGER NOT NULL,       -- the byte after the last whole line that is in the index
    messages INTEGER NOT NULL
  );
  CREATE TABLE messages (id INTEGER PRIMARY KEY, uuid TEXT, text BLOB NOT NULL);
  CREATE VIRTUAL TABLE words USING fts5(text, tokenize='trigram', detail=none, content='', contentless_delete=1);
`;

/** The file cannot be trusted any more. A full disk is not that, nor is a wrong request. */
function isDamage(err) {
  return typeof err?.code === 'string' && /^(SQLITE_CORRUPT|SQLITE_NOTADB|SQLITE_IOERR|Z_)/.test(err.code);
}

function createSearchIndex({ dbPath, projectsDir, Database = require('better-sqlite3'), now = Date.now }) {
  let db = null;
  let stmts = null;
  let isComplete = false;

  // --- The file ---

  function open() {
    db = new Database(dbPath);
    // Counts only before the first table is made: the room of a dropped session can then be given back.
    db.pragma('auto_vacuum = INCREMENTAL');
    db.pragma('journal_mode = WAL');
    db.pragma('journal_size_limit = 16777216');
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all();
    if (tables.length && (!tables.includes('info') || db.prepare('SELECT version FROM info').pluck().get() !== VERSION)) {
      remove();
      open();
      return;
    }
    if (!tables.length) db.transaction(() => db.exec(SCHEMA))();
    stmts = {
      files: db.prepare('SELECT id, path, size, mtimeMs, messages FROM files'),
      // '0' is the character after '/': every path that starts with "folder/".
      filesOf: db.prepare("SELECT path, size, mtimeMs FROM files WHERE path >= ? || '/' AND path < ? || '0'"),
      file: db.prepare('SELECT * FROM files WHERE path = ?'),
      newFile: db.prepare('INSERT INTO files (path, size, mtimeMs, head, readTo, messages) VALUES (?, -1, 0, ?, 0, 0)'),
      saveFile: db.prepare('UPDATE files SET size = ?, mtimeMs = ?, readTo = ?, messages = ? WHERE id = ?'),
      dropFile: db.prepare('DELETE FROM files WHERE id = ?'),
      addMessage: db.prepare('INSERT INTO messages (id, uuid, text) VALUES (?, ?, ?)'),
      addWords: db.prepare('INSERT INTO words (rowid, text) VALUES (?, ?)'),
      dropMessages: db.prepare('DELETE FROM messages WHERE id BETWEEN ? AND ?'),
      dropWords: db.prepare('DELETE FROM words WHERE rowid BETWEEN ? AND ?'),
      setComplete: db.prepare('UPDATE info SET complete = 1'),
    };
    isComplete = db.prepare('SELECT complete FROM info').pluck().get() === 1;
  }

  function close() {
    const old = db;
    db = stmts = null;
    if (old) old.close();
  }

  function remove() {
    try { close(); } catch {}
    for (const end of ['', '-wal', '-shm']) fs.rmSync(dbPath + end, { force: true, maxRetries: 5, retryDelay: 100 });
    isComplete = false;
  }

  // --- What changed ---

  /** Takes a session out. */
  function drop(name) {
    db.transaction(() => {
      const row = stmts.file.get(name);
      if (!row) return;
      const from = row.id * PER_FILE, to = from + PER_FILE - 1;
      // As BigInt: better-sqlite3 binds a number as REAL, and FTS5 then ignores both bounds and
      // walks the whole table for every session that is dropped.
      stmts.dropWords.run(BigInt(from), BigInt(to));
      stmts.dropMessages.run(from, to);
      stmts.dropFile.run(row.id);
    })();
  }

  /**
   * The transcripts of one folder that have to be read: [{ path, mtimeMs }]. ids: look only at
   * these. What is gone is dropped; a folder that cannot be read is not taken for an empty one.
   */
  function changedIn(folder, ids = null) {
    const known = new Map(stmts.filesOf.all(folder, folder).map((f) => [f.path, f]));
    let names = ids;
    if (!names) {
      try {
        names = fs.readdirSync(path.join(projectsDir, folder)).filter((f) => f.endsWith('.jsonl')).map((f) => f.slice(0, -'.jsonl'.length));
      } catch (err) {
        if (err.code !== 'ENOENT') return [];
        names = [];
      }
      const here = new Set(names);
      for (const name of known.keys()) if (!here.has(name.slice(folder.length + 1))) drop(name);
    }
    const changed = [];
    for (const id of names) {
      const name = folder + '/' + id;
      try {
        const st = fs.statSync(path.join(projectsDir, name + '.jsonl'));
        const was = known.get(name);
        if (st.isFile() && (!was || was.size !== st.size || was.mtimeMs !== st.mtimeMs)) changed.push({ path: name, mtimeMs: st.mtimeMs });
      } catch (err) {
        if (err.code === 'ENOENT') drop(name);
      }
    }
    return changed;
  }

  /** Looks at every folder: { files, changed }, the newest first. No projects folder: nothing is known, nothing is dropped. */
  function changed() {
    let folders;
    try {
      folders = fs.readdirSync(projectsDir, { withFileTypes: true }).filter((d) => d.isDirectory() && d.name !== '.git').map((d) => d.name);
    } catch {
      return { files: 0, changed: [] };
    }
    const here = new Set(folders);
    for (const { path: name } of stmts.files.all()) if (!here.has(name.slice(0, name.indexOf('/')))) drop(name);
    const all = folders.flatMap((folder) => changedIn(folder));
    const known = new Set(stmts.files.all().map((f) => f.path));
    return { files: known.size + all.filter((f) => !known.has(f.path)).length, changed: all.sort((a, b) => b.mtimeMs - a.mtimeMs) };
  }

  // --- Reading ---

  /** The next part of a transcript. Writes nothing. */
  function readFrom(file, row, until) {
    const fd = fs.openSync(file, 'r');
    try {
      const st = fs.fstatSync(fd);
      const head = hashHead(fd, st);
      // The rule of readSessionFile (harnesses/claude.js): the same beginning, and it only grew.
      const goesOn = !!row && row.head === head && row.readTo <= st.size && (row.size !== st.size || row.mtimeMs === st.mtimeMs);
      const found = [];
      const { consumed, stopped } = scanLines(fd, goesOn ? row.readTo : 0, (line) => {
        let entry = null;
        try { entry = JSON.parse(line); } catch {}
        const text = messageText(entry).normalize('NFC');
        if (text.trim()) found.push({ uuid: typeof entry.uuid === 'string' ? entry.uuid : null, text });
        return now() < until;
      }, st.size);
      return { goesOn, head, found, readTo: consumed, atEnd: !stopped, size: st.size, mtimeMs: st.mtimeMs };
    } finally {
      fs.closeSync(fd);
    }
  }

  /**
   * Reads on in one transcript until its end or until the clock says `until`, one line at the least.
   * True: it is at its end. The rows and the place where they end are written together, so whatever
   * interrupts this, the next call goes on where the index ends.
   */
  function readSome(name, until) {
    const row = stmts.file.get(name);
    let part;
    try {
      part = readFrom(path.join(projectsDir, name + '.jsonl'), row, until);
    } catch (err) {
      if (err.code === 'ENOENT') drop(name);
      return true;   // cannot be read now: its next change, or the next look at every folder, comes back to it
    }
    db.transaction(() => {
      let id = row?.id, n = row?.messages;
      if (!part.goesOn) {
        drop(name);
        id = Number(stmts.newFile.run(name, part.head).lastInsertRowid);
        n = 0;
      }
      for (const { uuid, text } of part.found) {
        if (n >= PER_FILE) break;
        const at = id * PER_FILE + n++;
        stmts.addMessage.run(at, uuid, zlib.deflateRawSync(text));
        stmts.addWords.run(at, fold(text));
      }
      stmts.saveFile.run(part.atEnd ? part.size : -1, part.mtimeMs, part.readTo, n, id);
    })();
    return part.atEnd;
  }

  /** Every transcript there is was read to its end. */
  function finish() {
    if (!isComplete) { stmts.setComplete.run(); isComplete = true; }
    db.pragma('incremental_vacuum(2000)');
  }

  function counts() {
    return {
      files: db.prepare('SELECT count(*) FROM files').pluck().get(),
      messages: db.prepare('SELECT count(*) FROM messages').pluck().get(),
      bytes: fs.statSync(dbPath).size,
    };
  }

  return { open, close, remove, changed, changedIn, readSome, finish, counts, complete: () => isComplete };
}

module.exports = { createSearchIndex, isDamage };
```

**`test-support/in-search-index.js`** (whole file):

```js
'use strict';
// Runs code against the real search-index.js, on folders of its own. better-sqlite3 is built for
// Electron, so it runs in the Electron binary as Node; the app is not started. Throws when the code
// throws; the tests assert.

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const own = (file) => JSON.stringify(path.join(ROOT, file));

/**
 * What `body` returns. It may await, and it sees:
 *   index                       open, on an empty file; make() opens another one on the same file
 *   put(name, ...lines)         appends to the transcript "folder/id"; fileOf(name) is its path
 *   say(role, text, uuid)       one line of a transcript
 *   readAll(index)              brings it up to date, answers the paths that were read
 *   find(index, query, paths, more)   from task 3: query() with no title matching
 *   projects, dbPath, fs, path, zlib, isDamage, wordsOf
 */
function inSearchIndex(body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-search-'));
  try {
    const code = `
      const fs = require('fs'), path = require('path'), zlib = require('zlib');
      const { createSearchIndex, isDamage } = require(${own('search-index.js')});
      const { wordsOf } = require(${own('search-text.js')});
      const projects = ${JSON.stringify(path.join(dir, 'projects'))}, dbPath = ${JSON.stringify(path.join(dir, 'search.db'))};
      fs.mkdirSync(projects);
      const make = () => { const i = createSearchIndex({ dbPath, projectsDir: projects }); i.open(); return i; };
      const fileOf = (name) => path.join(projects, name + '.jsonl');
      const put = (name, ...lines) => { fs.mkdirSync(path.dirname(fileOf(name)), { recursive: true }); fs.appendFileSync(fileOf(name), lines.join('')); };
      const say = (role, text, uuid) => JSON.stringify({ type: role, uuid, message: { role, content: role === 'user' ? text : [{ type: 'text', text }] } }) + '\\n';
      const readAll = (i) => { const { changed } = i.changed(); for (const { path: p } of changed) while (!i.readSome(p, Infinity)); i.finish(); return changed.map((c) => c.path); };
      const find = (i, q, paths, more) => { const words = wordsOf(q); return i.query({ words, paths, inTitle: words.map(() => []), ...more }); };
      const index = make();
      (async () => { ${body} })().then(
        (out) => { fs.writeSync(1, '\\nRESULT ' + JSON.stringify(out)); process.exit(0); },
        (err) => { fs.writeSync(2, String(err && err.stack)); process.exit(1); });`;
    const r = spawnSync(require('electron'), ['-e', code], {
      cwd: ROOT, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', SWITCHBOARD_DATA_DIR: dir }, encoding: 'utf8', timeout: 60000,
    });
    if (r.status !== 0) throw new Error('in-search-index: ' + (r.stderr || r.error || 'ended without a result'));
    return JSON.parse(r.stdout.slice(r.stdout.lastIndexOf('RESULT ') + 'RESULT '.length));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

module.exports = { inSearchIndex };
```

### Behavior in every state

| State | What happens |
|---|---|
| No `search.db` | It is made; `complete()` is false until `finish()` |
| Transcript grew | Only the new bytes are read. While it is under 4 KB: read again whole, because `hashHead` covers all of it |
| Last line not finished | It is not read; the next pass starts at its beginning |
| Transcript replaced, shortened, or changed without growing | Dropped and read from the start |
| Transcript or folder gone | Dropped |
| Folder or projects folder cannot be read | Nothing is dropped |
| A transcript cannot be opened right now | Skipped; its next change or the next start comes back to it |
| The app ends between two steps, or inside one | The rows of finished steps are there, `readTo` fits them, nothing is there twice |
| Another `VERSION` in the file | Deleted and made anew |
| Not a database, or damaged | `open()` or the call throws an error for which `isDamage` is true; task 4 handles it |

### Tests first

`test/harness-claude.test.js`:

1. *messageText: what the message history shows as text.* String content; two text blocks joined with a line break; `''` for a tool_use block, a tool_result block, a thinking block, `{ type: 'system', content: 'x' }`, `null`, `{}`; `{ type: 'message', role: 'user', content: 'x' }` gives `'x'`.

`test/search-index.test.js`, each body through `inSearchIndex`:

2. *the whole conversation is stored, message by message.* One transcript: a user line of 20,000 characters ending in `tail-word`, 100 assistant lines, a tool_result line, a line that is not JSON. `counts().messages` is 101; the `messages` row of the last one inflates to its text and carries its uuid.
3. *only what is new is read.* `readAll`, append one line, `readAll`: the second answers this one path, `messages` grew by one, and a third answers `[]`. Count the bytes with a replaced `fs.readSync` that adds up its answers: under 10,000 in the second pass for a transcript of 1 MB.
4. *it stops and goes on in the middle of a file.* 50 lines; `readSome(name, 0)` answers false and leaves 1 message; open a second index with `make()` on the same file without closing the first (a crash), read to the end with it: 50 messages, 50 different texts.
5. *a step is written whole or not at all.* Replace `zlib.deflateRawSync` with one that throws for the text `boom`; 3 lines, the third is `boom`; `readSome(name, Infinity)` throws; `counts().messages` is 0. Put the function back: `readAll` gives 3.
6. *a line that is still being written waits.* Append half a line, `readAll`, append the other half and a line break, `readAll`: the message is there once.
7. *a rewritten transcript is read again.* It is 6,000 bytes long, so that its end is not covered by `hashHead`. (a) other text at the beginning; (b) the beginning and the size stay, other text in the last line, written with `fs.writeFileSync`, `fs.utimesSync` with another time; (c) the last line is cut off with `fs.truncateSync`. Each time only the text that is there now is stored. With a short file (b) and (c) would pass without the rule they are for: the hash already differs.
8. *what is gone is dropped, what cannot be read is not.* Delete one of two transcripts of a folder and a whole second folder, `changed()`: one file left, and no `messages` row of the others. Then `createSearchIndex` with a `projectsDir` that does not exist, on the same file: `changed()` answers `{ files: 0, changed: [] }` and the rows are still there.
9. *a file of another version, or that is no database.* Set `UPDATE info SET version = 99` with better-sqlite3 directly: `make()` opens an empty index. Write `not a database` over a closed file: `open()` throws, `isDamage` is true, and `remove()` followed by `open()` works.
10. *complete stays false until every file was read once, and is kept.*

**Breakages the tests must catch.** (a) Run the function in `readSome` without `db.transaction` around it → 5. (b) Take `(row.size !== st.size || row.mtimeMs === st.mtimeMs)` out of `goesOn` → 7b.

**Must not change.** `readSessionFile` and what it answers; the text `v1:` in `hashHead` (it would force every session to be read again, see the comment there); `jsonl-scan.js`.

**Commit:** `feat(search): an index of whole conversations that reads on where it stopped`

---

## Task 3: the query

*Lane B, after task 2.*

**Goal.** `index.query()` answers which sessions hold all words, in the title or in any message, and where.

**Files.** Changed: `search-index.js`, `test/search-index.test.js`.

### Code

Extend the import to `const { fold, isShort, quoted, bestMatch, snippetAt } = require('./search-text');`. Add two statements in `open()`:

```js
      message: db.prepare('SELECT uuid, text FROM messages WHERE id = ?'),
      holding: db.prepare('SELECT rowid FROM words WHERE words MATCH ? ORDER BY rowid DESC').pluck(),
```

Above `createSearchIndex`:

```js
const MOST_TRIGRAMS = 64;   // of a very long word; the check in the text sees the rest

const trigrams = (word) => {
  const chars = [...word];
  return chars.slice(2, 2 + MOST_TRIGRAMS).map((_, i) => chars.slice(i, i + 3).join(''));
};
/** The FTS5 query for messages that hold every three characters in a row of these words. The words themselves may still be missing. */
const mayHold = (words) => [...new Set(words.flatMap(trigrams))].map(quoted).join(' AND ');
```

Inside `createSearchIndex`, before its `return`, and add `query` to what it returns:

```js
  // --- Searching ---

  function messageAt(id) {
    const row = stmts.message.get(id);
    if (!row) throw Object.assign(new Error('the index names a message that is not there'), { code: 'SQLITE_CORRUPT' });
    return { uuid: row.uuid, text: zlib.inflateRawSync(row.text).toString('utf8') };
  }

  /** Every message of these sessions, the newest first. */
  function* everyMessage(places, fileAt) {
    for (const place of places) {
      const file = fileAt.get(place);
      for (let n = (file ? file.messages : 0) - 1; n >= 0; n--) yield file.id * PER_FILE + n;
    }
  }

  /**
   *   words     from wordsOf(), one at the least
   *   paths     the sessions to look at, "folder/id"; a place is a position in this list
   *   inTitle   for each word the places whose title holds it
   *   passages  for how many of the matches, from the front, to say where the match is
   * Answers { places, passages }. places: every session that holds all the words, each word in the
   * title or in any message, in the order of `paths`. passages: for the first of them { uuid, find,
   * snippet }: a message, what to look for in it, a line of it. Null when only the title matches.
   */
  function query({ words, paths, inTitle, passages = 0 }) {
    const placeOf = new Map(paths.map((name, place) => [name, place]));
    const placeAt = new Map();   // files.id → place
    const fileAt = new Map();    // place → its row of files
    for (const file of stmts.files.all()) {
      const place = placeOf.get(file.path);
      if (place === undefined) continue;
      placeAt.set(file.id, place);
      fileAt.set(place, file);
    }
    // A session's newest message comes first in both.
    const candidates = (some, places) => {
      const long = some.filter((w) => !isShort(w));
      return long.length ? stmts.holding.all(mayHold(long)) : everyMessage(places, fileAt);
    };

    let left = new Set(paths.keys());
    const hit = new Map();       // place → the newest message with the longest word that is in the text
    const longestFirst = words.map((_, i) => i).sort((a, b) => words[b].length - words[a].length);
    for (const i of longestFirst) {
      const inText = new Set();
      for (const id of candidates([words[i]], left)) {
        const place = placeAt.get(Math.floor(id / PER_FILE));
        if (place === undefined || inText.has(place) || !left.has(place)) continue;
        if (!fold(messageAt(id).text).includes(words[i])) continue;
        inText.add(place);
        if (!hit.has(place)) hit.set(place, id);
      }
      const titled = new Set(inTitle[i]);
      left = new Set([...left].filter((place) => inText.has(place) || titled.has(place)));
    }

    const places = [...left].sort((a, b) => a - b);
    const shown = new Set(places.slice(0, passages));
    const together = new Map();  // place → the newest message that holds every word
    if (words.length > 1 && shown.size) {
      for (const id of candidates(words, shown)) {
        const place = placeAt.get(Math.floor(id / PER_FILE));
        if (place === undefined || together.has(place) || !shown.has(place)) continue;
        const text = fold(messageAt(id).text);
        if (words.every((w) => text.includes(w))) together.set(place, id);
      }
    }
    const passageOf = (place) => {
      const id = together.get(place) ?? hit.get(place);
      if (id === undefined) return null;
      const { uuid, text } = messageAt(id);
      const { find, at } = bestMatch(text, words);
      return { uuid, find, snippet: snippetAt(text, at) };
    };
    return { places, passages: [...shown].map(passageOf) };
  }
```

### Behavior in every state

| State | Answer |
|---|---|
| A word of 3 or more characters | From the index, each hit checked in the text |
| A word of 1 or 2 characters | Looked for in the texts of the sessions the longer words left over; alone, in all of them. A common one is found in the newest messages at once; one that is nowhere costs the reading of every message, about 4 s for 135,000 (27 µs each, measured on a busy computer; the number is 79 MB divided by 588 characters, an estimate), and the next search waits for it |
| Session in `paths` but not in the index | Counts only if its title holds every word |
| Session in the index but not in `paths` | Never in the answer |
| Row missing or not readable | Throws an error for which `isDamage` is true |

### Tests first (in `test/search-index.test.js`, through `inSearchIndex`)

1. *every word, in any order, over several messages.* s1: `the context` … `a handoff`; s2: `context` only; s3: `handoff for the context`. `handoff context` finds s1 and s3.
2. *a word may be in the title only.* s2 with `inTitle` for `handoff`: found, and its passage is the message with `context`. A session whose title holds both words and whose file is not indexed: found, passage null.
3. *three characters in a row are not yet the word.* A message `abc xbcd` is not found for `abcd`; one with `xabcdx` is.
4. *also at the end of a long conversation.* 300 messages, the word in the last one and in none of the first 100.
5. *one and two characters, accents, capitals, quotes, signs.* `po` finds `PO 12`; `café` finds `CAFE\u0301` and `CAFÉ`; `"context handoff"` does not find `handoff context`; `a+b`, `100%`, `c:\\x`, `日本語` are found as they stand; `he"x` throws nothing.
6. *the passage is the newest message with all words, else the newest with the longest.* Messages m1 `context handoff meter`, m2 `context handoff`, m3 `context`: `context handoff` gives the uuid of m2 and `find: 'context handoff'`; `context meter` gives m1 and `find: 'context'` (they do not stand in a row there). In a second session with m4 `context` and m5 `zebra`, `context zebra` gives m4: no message holds both, and `context` is the longer word.
7. *order and number.* Four matching sessions given as `['f/d','f/b','f/a','f/c']` with `passages: 2`: `places` is `[0,1,2,3]`, `passages` has 2.
8. *a dropped session is not found any more, and its number is used again safely.* Index a and b, delete b's transcript, `readAll`, add c, `readAll`: b's word finds nothing, c's word finds c only.
9. *an index that names a missing message is damaged.* Delete one row from `messages` with better-sqlite3 directly, search its word: the error passes `isDamage`.

**Breakages the tests must catch.** (a) Remove the check `if (!fold(messageAt(id).text).includes(words[i])) continue;` → 3. (b) Ask for all words in one message, by `candidates(words, left)` in the first loop → 1.

**Must not change.** The functions of task 2.

**Commit:** `feat(search): find sessions that hold every word, and the message where they do`

---

## Task 4: the worker and its side in main

*Lane B, after task 3 (its fakes only need the names above, so it can be started beside task 3).*

**Goal.** `workers/search.js` runs the index on a thread of its own, answers searches between small steps of reading, and repairs a damaged file once. `search-store.js` starts it, starts it again when it dies, and answers null when it cannot help.

**Files.** New: `workers/search.js`, `search-store.js`, `test/search-worker.test.js`, `test/search-store.test.js`.

### Code

**`workers/search.js`** (whole file):

```js
'use strict';
const { parentPort, workerData, isMainThread } = require('worker_threads');
const { createSearchIndex, isDamage } = require('../search-index');

/**
 * The search worker: the only place that opens search.db. It reads the transcripts itself; main only
 * says which ones changed (search-store.js).
 *
 *   main → worker   { type: 'changed', folder, ids }   ids null: look at the whole folder
 *                   { type: 'check' }                  look at every folder
 *                   { type: 'query', id, request }     request: see query() in search-index.js
 *   worker → main   { type: 'state', ready, done, files }
 *                   { type: 'answer', id, places, passages } or { type: 'answer', id, error }
 *                   { type: 'log', level, text }
 *                   { type: 'failed', error }          nothing works any more
 */

const STEP_MS = 100;   // of reading at a time: a search waits for the step in front of it
const TELL_MS = 500;

function createSearchWorker({ index, post, pause = () => new Promise(setImmediate), now = Date.now }) {
  let queue = [];          // paths to read, the next one first
  let notes = [];          // { folder, ids } main reported
  let toCheck = false;     // look at every folder before anything else
  let checking = false;    // what is in the queue comes from such a look
  let working = false;
  let ended = false;
  let repaired = false;
  let files = 0;
  let toldAt = -Infinity;
  let startedAt = 0;

  function tell(always) {
    if (!always && now() - toldAt < TELL_MS) return;
    toldAt = now();
    post({ type: 'state', ready: index.complete(), done: Math.max(0, files - queue.length), files });
  }

  /** Runs one piece of work. A damaged file is thrown away once and made anew; anything else ends the worker. */
  function attempt(fn) {
    try {
      return fn();
    } catch (err) {
      if (isDamage(err) && !repaired) {
        repaired = true;
        post({ type: 'log', level: 'warn', text: `the index is damaged (${err.code}), making a new one` });
        return attempt(() => {
          index.remove();
          index.open();
          queue = [];
          notes = [];
          checking = false;
          toCheck = true;
          tell(true);
          return true;
        });
      }
      ended = true;
      try { index.close(); } catch {}
      post({ type: 'failed', error: err.message });
      return false;
    }
  }

  /** One step of work. False: there is nothing left to do. */
  function step() {
    if (toCheck) {
      toCheck = false;
      notes = [];
      startedAt = now();
      const found = index.changed();
      files = found.files;
      queue = found.changed.map((f) => f.path);
      checking = true;
      tell(true);
      return true;
    }
    if (notes.length) {
      const { folder, ids } = notes.shift();
      queue.unshift(...index.changedIn(folder, ids).map((f) => f.path));
      return true;
    }
    if (queue.length) {
      if (index.readSome(queue[0], now() + STEP_MS)) queue.shift();
      tell(false);
      return true;
    }
    if (checking) {
      checking = false;
      const first = !index.complete();
      index.finish();
      tell(true);
      if (first) {
        const { files: read, messages, bytes } = index.counts();
        post({ type: 'log', level: 'info', text: `read ${read} conversations in ${Math.round((now() - startedAt) / 1000)} s: ${messages} messages, ${Math.round(bytes / 1e6)} MB` });
      }
    }
    return false;
  }

  async function work() {
    if (working) return;
    working = true;
    while (!ended && attempt(step)) await pause();   // searches and notes come in here
    working = false;
  }

  function answer({ id, request }) {
    try {
      post({ type: 'answer', id, ...index.query(request) });
    } catch (err) {
      post({ type: 'answer', id, error: err.message });
      if (isDamage(err)) attempt(() => { throw err; });
    }
  }

  return {
    start() {
      if (!attempt(() => { index.open(); return true; })) return Promise.resolve();
      tell(true);
      toCheck = true;
      return work();
    },
    /** Resolves when the work it caused is done. */
    handle(msg) {
      if (ended) return Promise.resolve();
      if (msg.type === 'query') answer(msg);
      else if (msg.type === 'check') toCheck = true;
      else if (msg.type === 'changed') notes.push(msg);
      return work();
    },
  };
}

if (!isMainThread && parentPort) {
  const worker = createSearchWorker({ index: createSearchIndex(workerData), post: (msg) => parentPort.postMessage(msg) });
  parentPort.on('message', worker.handle);
  worker.start();
}

module.exports = { createSearchWorker };
```

**`search-store.js`** (whole file):

```js
'use strict';
const { Worker } = require('worker_threads');

/**
 * Main's side of the search worker (workers/search.js): starts it, starts it again when it ends by
 * itself, and passes changes and searches on. Nothing here reads a file or a database.
 * main.js loads this file after its reloader line: a change here needs an app restart.
 */

const RESTART_AFTER_MS = [1000, 10000, 60000];   // more ends than this within an hour: it is left alone
const RESTARTS_WITHIN_MS = 60 * 60 * 1000;
const ANSWER_WITHIN_MS = 10000;

/** workerData: { dbPath, projectsDir }. onState(state): what state() answers has changed. */
function createSearchStore({
  workerPath, workerData, log, onState = () => {},
  spawn = (file, options) => new Worker(file, options), setTimer = setTimeout, clearTimer = clearTimeout, now = Date.now,
}) {
  let worker = null;
  let restart = null;
  let closed = false;
  let state = { ready: false, failed: false, done: 0, files: 0 };
  let ends = [];
  let nextId = 1;
  const waiting = new Map();   // id → { resolve, timer }

  function settle(id, answer) {
    const asked = waiting.get(id);
    if (!asked) return;
    waiting.delete(id);
    clearTimer(asked.timer);
    asked.resolve(answer);
  }
  const settleAll = () => { for (const id of [...waiting.keys()]) settle(id, null); };

  function setState(next) {
    state = { ...state, ...next };
    onState(state);
  }

  function letGo() {
    const old = worker;
    worker = null;
    if (old) Promise.resolve(old.terminate()).catch(() => {});
    settleAll();
  }

  function giveUp(why) {
    log.error(`[search] only the start of each conversation is searched until the next app start: ${why}`);
    letGo();
    setState({ ready: false, failed: true });
  }

  function ended(why) {
    worker = null;
    settleAll();
    ends = ends.filter((at) => now() - at < RESTARTS_WITHIN_MS);
    if (ends.length >= RESTART_AFTER_MS.length) { giveUp(why); return; }
    const delay = RESTART_AFTER_MS[ends.length];
    ends.push(now());
    log.warn(`[search] the worker ended (${why}), starting it again in ${delay / 1000} s`);
    restart = setTimer(() => { restart = null; start(); }, delay);
  }

  function onMessage(msg) {
    if (msg.type === 'state') setState({ ready: msg.ready, done: msg.done, files: msg.files });
    else if (msg.type === 'log') log[msg.level === 'warn' ? 'warn' : 'info']('[search] ' + msg.text);
    else if (msg.type === 'failed') giveUp(msg.error);
    else if (msg.type === 'answer') {
      if (msg.error) log.warn('[search] a search failed: ' + msg.error);
      settle(msg.id, msg.error ? null : { places: msg.places, passages: msg.passages });
    }
  }

  function start() {
    if (worker || restart || closed || state.failed) return;
    let made;
    try { made = spawn(workerPath, { workerData }); } catch (err) { ended(err.message); return; }
    worker = made;
    made.on('message', (msg) => { if (made === worker) onMessage(msg); });
    made.on('error', (err) => { if (made === worker) ended(err.message); });
    made.on('exit', (code) => { if (made === worker) ended('exit code ' + code); });
  }

  return {
    start,
    state: () => state,
    /** ids: a Set of session ids, or null for the whole folder. Without a worker there is nothing to tell: it looks at every folder when it starts. */
    changed(folder, ids) { worker?.postMessage({ type: 'changed', folder, ids: ids && [...ids] }); },
    check() { worker?.postMessage({ type: 'check' }); },
    /** { places, passages } as query() in search-index.js answers, or null: ask elsewhere. Never rejects. */
    query(request) {
      start();
      if (!worker) return Promise.resolve(null);
      return new Promise((resolve) => {
        const id = nextId++;
        waiting.set(id, { resolve, timer: setTimer(() => {
          log.warn('[search] no answer within ' + ANSWER_WITHIN_MS / 1000 + ' s');
          settle(id, null);
        }, ANSWER_WITHIN_MS) });
        worker.postMessage({ type: 'query', id, request });
      });
    },
    /** At quit. What was being written is taken back by SQLite at the next start. */
    close() {
      closed = true;
      if (restart) { clearTimer(restart); restart = null; }
      letGo();
    },
  };
}

module.exports = { createSearchStore };
```

### Behavior in every state

| State | What happens |
|---|---|
| First start | `ready: false`, reads the newest conversations first, reports at most twice a second, then `ready: true` and one log line with time and size |
| Later starts | `ready: true` at once, then only what changed while the app was closed |
| Search during reading | Answered after the current step, from what is there so far |
| Damaged file | Deleted and made anew, once per start; `ready` is false again until it is read |
| Damaged a second time, disk full, any other error in its work | `failed`: the old index answers until the next app start |
| Worker ends by itself | Open searches answer null; started again after 1, 10 and 60 s; the fourth time within an hour: `failed` |
| No answer in 10 s | null |
| Quit | The thread is ended, nothing is started again |

### Tests first

`test/search-worker.test.js`, plain Node, with a fake index `{ open, close, remove, changed, changedIn, readSome, finish, counts, complete, query }` that writes down its calls, and `post` into a list:

1. *a search is answered between two steps.* `changed()` answers one path, `readSome` answers false four times, then true. `pause` calls `handle({ type: 'query', id: 7, request })` in its second call. The answer 7 is posted before the last `readSome`.
2. *the newest first, and a reported change before the rest.* Queue a, b, c from `changed()`; after the first step `handle({ type: 'changed', folder: 'f', ids: ['x'] })` with `changedIn` answering `f/x`: `readSome` is asked for a, `f/x`, b, c.
3. *finish only after a look at every folder that was read to the end.* After `start()` it was called once; a `changed` note that is read to its end calls it no second time, a `check` does.
4. *a damaged index is made anew once.* `readSome` throws `{ code: 'SQLITE_CORRUPT' }` once: `remove`, `open`, `changed` again, one `log` with level warn, no `failed`. Throws it again: `failed`, `close`, and a later message does nothing.
5. *a wrong request ends nothing.* `query` throws a plain error: `{ type: 'answer', id, error }`, and the next query is answered.
6. *a damage found by a search is repaired too.*

`test/search-store.test.js`, plain Node, with a fake worker (an `EventEmitter` with `postMessage` into a list and `terminate`) and fake timers:

7. *answers go to the search that asked.* Two queries answered in reverse order.
8. *a worker that ends answers null and is started again.* Emit `exit` with a query open: null; after 1 s a second worker; the third after 10 s, the fourth after 60 s; the fourth end: `state().failed`, no more timers, `query` answers null at once.
9. *error and exit of one worker count once.*
10. *a Set of ids arrives as an array, null as null.*
11. *no answer in 10 s is null, and a late one does nothing.*
12. *after close nothing starts.* Also not from a restart timer that was already set.

And one real run through `inSearchIndex` (in `test/search-worker.test.js`):

13. *the thread, the file and the store together.* In the body (`require('./search-store')` works there: the code runs with the repository as its folder): `index.close()`; two transcripts; `createSearchStore` with the real `workers/search.js`, `workerData: { dbPath, projectsDir: projects }`; wait until `state().ready`; a query for a word of each; append a line, `changed('f', new Set(['a']))`, ask every 50 ms for at most 10 s until the new word is found; `close()`, wait 200 ms, write 4,096 bytes of `x` over the start of `search.db` and delete its `-wal` and `-shm`; a new store: `ready` again and the words are found. Return the list of what was found and the warnings logged: exactly one, with `damaged`.

**Breakages the tests must catch.** (a) Replace `await pause()` with nothing → 1. (b) Drop `&& !repaired` → 4 (it would go round for ever: the test fails by its own limit of 20 calls).

**Must not change.** Any file outside the four.

**Commit:** `feat(search): the index runs in a worker that repairs itself`

---

## Task 5: main uses it

*Joins lanes A and B: after tasks 1 and 4.*

**Goal.** The app reads conversations in the background, keeps up with changes, and answers from whole conversations; until everything was read once, or when the worker cannot run, the old index counts too.

**Files.** Changed: `conversation-search.js`, `db.js`, `main.js`, `preload.js`, `test/conversation-search.test.js`, `test/db-search-index.test.js`, `test/main-pty-wiring.test.js`, `test/projects-watcher.test.js`. New: `test/main-search-wiring.test.js`.

### Code

**`db.js`.** Below `searchByType`, and in `module.exports`:

```js
/** The titles of the entries of a type, as they are searched: [{ id, title }]. */
function getSearchTitles(type) {
  return stmts.searchTitles.all(type);
}
```

with the statement `searchTitles: db.prepare('SELECT search_map.id, search_fts.title FROM search_map JOIN search_fts ON search_fts.rowid = search_map.rowid WHERE search_map.type = ?')`.

**`conversation-search.js`.** Import `fold` too. The function takes `{ index, sessions, titles, searchStart }`; add to its comment:

```
 * index                              search-store.js: query() and state()
 * titles()                           [{ id, title }] of every session, as db.js keeps them
```

Replace `find`:

```js
  /** Whole conversations. What the start of each one gives is added until all were read once. */
  async function find(list, words, passages = 0) {
    const titleOf = new Map(titles().map(({ id, title }) => [id, fold(title)]));
    const inTitle = words.map((w) => list.flatMap((s, place) => (titleOf.get(s.sessionId)?.includes(w) ? [place] : [])));
    const answer = await index.query({ words, paths: list.map((s) => s.folder + '/' + s.sessionId), inTitle, passages });
    const { ready, failed, done, files } = index.state();
    const whole = !!answer && ready;
    const start = new Set(whole ? [] : searchStart(words));
    const found = new Set(answer ? answer.places : []);
    const passageAt = new Map(answer ? answer.passages.map((p, i) => [answer.places[i], p]) : []);

    const ids = [], passagesOf = {};
    list.forEach(({ sessionId }, place) => {
      if (!found.has(place) && !start.has(sessionId)) return;
      ids.push(sessionId);
      if (passageAt.get(place)) passagesOf[sessionId] = passageAt.get(place);
    });
    if (whole) return { ids, passages: passagesOf, coverage: 'whole' };
    return { ids, passages: passagesOf, coverage: answer && !failed ? 'reading' : 'start', done, files };
  }
```

In `search()` call `find(list, words, SHOWN)`. `within()` stays as it is: it asks for no passages.

**`main.js`.** In the block of task 1, above `const conversationSearch`:

```js
// Whole conversations are read and searched in a worker (search-store.js), in a file beside the database.
const searchStore = require('./search-store').createSearchStore({
  workerPath: path.join(__dirname, 'workers', 'search.js'),
  workerData: {
    dbPath: path.join(process.env.SWITCHBOARD_DATA_DIR ? path.resolve(process.env.SWITCHBOARD_DATA_DIR) : path.join(os.homedir(), '.switchboard'), 'search.db'),
    projectsDir: PROJECTS_DIR,
  },
  log,
  onState: (state) => registry.broadcast('search-state', state),
});
```

and in the object given to `createConversationSearch`: `index: searchStore,` and `titles: () => dbModule.getSearchTitles('session'),`.

In `startProjectsWatcher`: first line of `refresh`: `searchStore.changed(folder, sessionIds);` and first line of `recover`: `searchStore.check();`.

In the ready block, right after the statement `firstWindow.webContents.once('did-finish-load', memoryIndex.refresh);`:

```js
    // The first time it reads every conversation, some gigabytes: after the windows, the resumed
    // sessions and the token store have started.
    setTimeout(searchStore.start, 15000);
```

In `before-quit`, right after `memoryIndex.close();`: `searchStore.close();`

**`preload.js`.** Below `searchSessionIds`:

```js
  // { ready, failed, done, files }: how far the conversations are read for the search.
  onSearchState: (cb) => ipcRenderer.on('search-state', (_e, state) => cb(state)),
```

### Behavior in every state

| State | Answer |
|---|---|
| Everything was read once | Whole conversations and titles; the old index is not asked |
| First reading runs, or the app just started | Worker and old index together, `coverage: 'reading'` |
| Worker failed or does not answer | Old index, `coverage: 'start'` |
| Titles only | Old index, no worker, no `coverage` |
| Project page | The same rules, ids only |
| Session renamed | The new name is found at once (`rename-session` updates the title in `search_fts`) |
| Session or folder hidden, or gone | Not in the answer: only sessions from `sessions()` are asked for |

### Tests first

`test/conversation-search.test.js` (extend its fake with `index` and `titles`; the tests of task 1 run with an index that answers null):

1. *whole: the old index is not asked.* `searchStart` throws, the index answers places `[0, 2]` with one passage: ids of 0 and 2, the passage under the id of 0, `coverage: 'whole'`.
2. *while reading, both count, in time order.* Index `[2]`, `searchStart` gives the id of 0: ids 0 then 2, `coverage: 'reading'`, `done` and `files` from the state.
3. *no worker: the old index alone.* `query` answers null: `coverage: 'start'`.
4. *the index is asked with paths and titles.* Sessions `{ folder: 'F', sessionId: 'a' }`; the request has `paths: ['F/a', …]`, `inTitle` as places per word, folded, and `passages: 200`; from `within` no passages.

`test/db-search-index.test.js`:

5. *getSearchTitles: the titles of one type, a rename included* (`updateSearchTitle`).

`test/main-search-wiring.test.js` (load `cut('main.js', '// --- IPC: search ---', '// --- IPC: settings ---')` with `ipcMain`, `path`, `os`, `process`, `__dirname`, `PROJECTS_DIR`, `log`, `registry`, `getSetting`, `getAllCached`, `searchByType`, `dbModule` as fakes; give a `require` in `globals` that records what `createSearchStore` gets and otherwise passes to the real files):

6. *the search file follows the data folder.* With `SWITCHBOARD_DATA_DIR` in `process.env`: `dbPath` lies in it; without: in `<home>/.switchboard`.
7. *a bad request answers empty, and hidden folders are not searched.*
8. *the lines in main that nothing runs in a test.* On the text of `main.js`, as I `test/main-token-wiring.test.js:477-500` does: `searchStore.start` in the ready block, and `require('./search-store')` once and after the reloader line.

`test/projects-watcher.test.js`, its last test (`main.js: transitions are looked for before the folder is refreshed, ...`) runs `startProjectsWatcher` with fakes for every name in it, so it breaks without this:

9. Give it `searchStore: { changed: note('searchChanged'), check: note('searchCheck') }` and add to the expected calls `['searchChanged', 'F', {}]` in front of `['detect', 'F']` and `['searchCheck']` in front of `['catchUp']`; its last line then looks at `calls[2][2]`.

`test/main-pty-wiring.test.js`: add `'searchStore.close'` after `'memoryIndex.close'` in `BEFORE_THE_KILLS` and `searchStore: { close: step('searchStore.close') }` in the fakes.

**Breakages the tests must catch.** (a) `const start = new Set();` always → 2 and 3. (b) Leave out `searchStore.close();` → the existing quit test. (c) Leave out `searchStore.changed(...)` or `searchStore.check()` → 9.

**Must not change.** `session-cache.js` and what it writes to `search_fts`; `switchboard.db`'s tables; the order of the other steps in `before-quit`; `search-session-ids` answers an array of ids.

**Commit:** `feat(search): search whole conversations, with the old index until they are read`

---

## Task 6: the message history opens at a match

*Lane C. Needs the merged history view and index work, nothing from tasks 1 to 5.*

**Goal.** `showJsonlViewer(session, { uuid, find })` shows the history, scrolled to that message, with the find bar open and its count. And the history is always the whole transcript (fact 16).

**Files.** Changed: `public/jsonl-viewer.js`, `public/history-find.js`, `test/history-find.test.js`. New: `test/history-open-at.test.js`.

First look at what the merge made of `showJsonlViewer`. If the function already loads every page before it calls `writeHistory`, keep that and skip `readWholeHistory`; tests 3 and 4 below then have to pass with what is there. If the file has `loadEarlierJsonl` but no `createHistoryPage`, the history view is not merged: stop, see section 0. If it has both, that is, it opens with the last page and gets the others as the reader scrolls, leave that as it is when there is no `at`, and with `at` use `readWholeHistory` before `writeHistory`; say in your report that Ctrl+F there still covers only what was loaded. `test/jsonl-viewer-pages.test.js` (from I) tests that scrolling: it stays as long as `loadEarlierJsonl` does, and goes with it.

### Code

**`public/history-find.js`.** Above `historyNodesOf`:

```js
/** The part of the index's text that belongs to the nodes for which isIn is true: { from, to }, or null. They follow one another. */
function historySpan(index, isIn) {
  const a = index.nodes.findIndex(isIn);
  if (a < 0) return null;
  let b = a + 1;
  while (b < index.nodes.length && isIn(index.nodes[b])) b++;
  return { from: index.starts[a], to: b < index.nodes.length ? index.starts[b] : index.text.length };
}
```

In `historyFind`: a variable `let askedFor = null; // the uuid of the message a search from elsewhere was about`. In `forget()` add `askedFor = null;`. Below `open()`:

```js
  /** Opens the bar on something that was found elsewhere: `find`, first of all in the message with this uuid. */
  function openAt({ find, uuid = null }) {
    if (!bar) build();
    bar.hidden = false;
    input.value = find;
    askedFor = uuid;
    input.focus();
    input.select();
    search();
  }
```

In `search()` replace the three lines from `const from = now >= 0` to `go(historyMatchAt(matches, from));` (H `public/history-find.js:211-213`) with:

```js
    const asked = askedFor && jsonlViewerBody.querySelector(`[data-uuid="${CSS.escape(askedFor)}"]`);
    const span = asked && historySpan(index, (node) => asked.contains(node));
    askedFor = null;
    const from = span ? span.from : now >= 0 ? matches.starts[now] : offsetPicked() ?? offsetInView();
    matches = historyMatches(index, input.value);
    go(historyMatchAt(matches, from));
    // The page shows a message without its Markdown signs, so what was found may not stand there in one
    // piece. The message is what was asked for: it is shown in any case.
    if (span && !(now >= 0 && matches.starts[now] >= span.from && matches.starts[now] < span.to)) historyGoTo({ entry: asked, from: 48 });
```

Keep the comment above (`While the word grows, stay at the match it was found at.`). Return `{ open, openAt, close, reset }`, export `historySpan`, and add `historyGoTo` to the list of globals in the head comment. `askedFor` survives the wait for the page, because the early return for `historyPage.loading` comes before it is read.

**`public/jsonl-viewer.js`.** In `renderJsonlEntry`, right after the line `div.className = 'jsonl-entry ' + (visualRole === 'user' ? 'jsonl-user' : 'jsonl-assistant');`:

```js
  if (entry.uuid) div.dataset.uuid = entry.uuid; // a search result names its message by it
```

Above `showJsonlViewer`:

```js
/** The whole transcript: { entries } or { error }. Main sends it in pages, the last one first; `start` is where a page begins. */
async function readWholeHistory(sessionId) {
  const pages = [];
  let before;
  do {
    const page = await window.api.readSessionJsonl(sessionId, before);
    if (page.error) return page;
    pages.unshift(page.entries || []);
    before = page.start;
  } while (before > 0);
  return { entries: pages.flat() };
}
```

In `showJsonlViewer`: the signature becomes `async function showJsonlViewer(session, at = null)` with the comment `/** at: { uuid, find } of a search result, to open the history there. */`; `window.api.readSessionJsonl(session.sessionId)` becomes `readWholeHistory(session.sessionId)`; after its last line `writeHistory(result, agents);` add `if (at && historyPage) historyFind.openAt(at);`

### Behavior in every state

| State | What the user sees |
|---|---|
| Match in the message | The message in view, the match highlighted, "3 of 12" |
| Long history | Once its pages have come from main: the newest messages, "Loading…" in the bar while the others are written, then the jump |
| The words are not in one piece on the page | The message in view; the count is that of the page, maybe "No results" |
| The message is not on the page (part of a merged local command) or has no uuid | The nearest match from the end of the history |
| The transcript cannot be read | The error text of today, no bar |
| Another session is opened while this one loads | This one is dropped, as today |
| Opened without `at` | As today: at the end, no bar |

### Tests first

`test/history-find.test.js`:

1. *historySpan: the text of one message.* With the file's `index(...)` helper: `index('one ', 'two', '|three', '|four')`, `isIn` true for the nodes `one ` and `two` gives `{ from: 0, to: 8 }` (up to the start of `three`); true for `four` only: its start to the end of the text; true for none: null.
2. *a match before the message is not taken.* `historyMatchAt(historyMatches(ix, 'x'), span.from)` with an `x` in the first and in the third block, span of the third: the second match.

`test/history-open-at.test.js` (run `public/jsonl-viewer.js` in a `vm` context with fakes: `document` with `createElement`, `getElementById` → `{ className: '' }`, `querySelectorAll` → `[]`; `hideAllViewers`, `placeholder`, `terminalArea`, `jsonlViewer`, `jsonlViewerTitle`, `jsonlViewerSessionId`, `jsonlViewerBody` with `style` and `replaceChildren`; `activeSessionId`; `escapeHtml`; `window.api`; `historyResults: () => ({})`; `createHistoryPage` that notes `total` and answers `{ el: {}, count: 0, start() {}, whenDone() {} }`; `historyFind` and `historyAgents` that note their calls):

3. *every page is read, in order.* `readSessionJsonl` answers `{ entries: [e3], start: 200 }`, then for 200 `{ entries: [e2], start: 100 }`, then for 100 `{ entries: [e1], start: 0 }`: `total` is 3, asked with `undefined, 200, 100`. An answer without `start` is asked for once.
4. *an error in a later page is shown, not half a history.*
5. *with a match the bar is opened after the page is written; without one it is not.* The order of the calls is reset, start, createHistoryPage, openAt; `openAt` gets the object given.
6. *an unreadable transcript opens no bar.*
7. *a message carries its uuid.* `renderJsonlEntry({ type: 'user', uuid: 'u1', message: { content: 'hi' } }, results)` has `dataset.uuid === 'u1'`; without uuid the field is missing.

Then once by eye in a test copy: a match in the middle of a history of at least 5,000 messages, one inside bold text, one while another history is open.

**Breakages the tests must catch.** (a) `while (before > 0)` → `while (false)` → 3. (b) `span ? span.from : …` replaced by the old line: 2 does not see that, the check by eye does; so also break `historySpan` by returning `to: index.text.length` always → 1.

**Must not change.** Ctrl+F, its keys, and where a search starts when the user opens the bar; the pages of agents (`readSessionAgent`) and Back; `readTranscriptPage` in main.

**Commit:** `feat(history): open the message history at a search result, always whole`

---

## Task 7: the passage in the sidebar

*After tasks 5 and 6.*

**Goal.** Under each session the search found, a line shows where; a click on it opens the history there. The status line says when not everything was searched yet.

**Files.** Changed: `public/search-view.js`, `public/app.js`, `public/sidebar.js`, `public/style.css`, `test/search-view.test.js`.

### Code

**`public/search-view.js`.** In `searchStatusText` take `coverage`, `done`, `files` too, and before `return text`:

```js
  if (coverage === 'reading') {
    text += files ? ` Still reading: ${searchCount(done)} of ${searchCount(files)} conversations, more may be found.` : ' Still reading the conversations, more may be found.';
  } else if (coverage === 'start') {
    text += ' Only titles and the start of each conversation were searched.';
  }
```

Then, and export `searchMarks`:

```js
// --- Where a session matches ---

let searchPassages = {};   // session id → { uuid, find, snippet }, of the search that is shown
let searchPassageWords = [];

function setSearchPassages(passages = {}, words = []) {
  searchPassages = passages;
  searchPassageWords = words;
}

/** A text in pieces: [{ text, hit }]. */
function searchMarks(text, words) {
  if (!words.length) return [{ text, hit: false }];
  const any = [...words].sort((a, b) => b.length - a.length).map((w) => w.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')).join('|');
  return text.split(new RegExp(`(${any})`, 'giu')).map((piece, i) => ({ text: piece, hit: i % 2 === 1 })).filter((p) => p.text);
}

/** The line under a session the search found, or null. */
function buildSearchPassage(sessionId) {
  const passage = Object.hasOwn(searchPassages, sessionId) ? searchPassages[sessionId] : null;
  if (!passage) return null;
  const line = document.createElement('button');   // no div: Tab and Enter reach it
  line.type = 'button';
  line.className = 'session-passage';
  line.title = 'Open the message history here';
  for (const { text, hit } of searchMarks(passage.snippet, searchPassageWords)) {
    const piece = document.createElement(hit ? 'mark' : 'span');
    piece.textContent = text;
    line.appendChild(piece);
  }
  return line;
}

/** Set after every render: morphdom keeps the elements of the last one (rebindSidebarEvents). */
function bindSearchPassage(item, session) {
  const line = item.querySelector('.session-passage');
  if (!line) return;
  line.onclick = (e) => {
    e.stopPropagation();   // the row's own click opens the session
    showJsonlViewer(session, searchPassages[session.sessionId]);
  };
}
```

**`public/sidebar.js`.** In `buildSessionItem`, right after `info.appendChild(metaEl);`:

```js
  const passage = typeof buildSearchPassage === 'function' ? buildSearchPassage(session.sessionId) : null;
  if (passage) info.appendChild(passage);
```

In `rebindSidebarEvents`, right after the block of `const jsonlBtn = item.querySelector('.session-jsonl-btn');`: `if (typeof bindSearchPassage === 'function') bindSearchPassage(item, session);`

**`public/app.js`.** In `forgetSearch()`: `setSearchPassages();`. `showSearchAnswer` takes `{ ids, shown, words, passages, coverage, done, files }`; before `refreshSidebar({ resort: true });`: `setSearchPassages(tab === 'sessions' ? passages : {}, words);`. The object `searchShown` gets `coverage, done, files` too.

At the end of the block:

```js
// While the conversations are read for the first time: count on, and search again when all are there.
window.api.onSearchState(({ ready, failed, done, files }) => {
  if (searchShown?.coverage !== 'reading') return;
  if (ready || failed) runSearch();
  else {
    Object.assign(searchShown, { done, files });
    showSessionsFound();
  }
});
```

**`public/style.css`.** Below `#search-status`:

```css
/* Where a session matches, under its row. */
.session-passage {
  display: block;
  width: 100%;
  overflow-wrap: anywhere;
  margin-top: 3px;
  padding: 0;
  border: 0;
  background: none;
  font: inherit;
  font-size: 11px;
  line-height: 1.4;
  text-align: left;
  color: #a9a9b8;
  cursor: pointer;
}
.session-passage:hover { color: #d0d0e8; }
.session-passage mark { background: rgba(234,165,73,0.3); color: inherit; border-radius: 2px; }
```

### Behavior in every state

| State | What the user sees |
|---|---|
| Match in a message | About two lines of text at the usual width, the words marked |
| Pinned, Running or Today shows a match older than the 200 newest | The row without a passage |
| Match in the title only, or found by the old index | No passage; the row as today |
| Click on the passage | The history at the match. Click elsewhere in the row: the session opens, as today |
| Box emptied, tab changed | The passages are gone |
| First reading runs | "12 sessions found. Still reading: 340 of 1,122 conversations, more may be found." It counts on, then the search runs again by itself |
| Worker failed | "… Only titles and the start of each conversation were searched." |

### Tests first (in `test/search-view.test.js`)

1. *the line says what was not searched*: `reading` with and without numbers, `start`, `whole`, none.
2. *searchMarks: the words, whatever the case, as plain text.* `('The Context of a+b', ['a+b','context'])` gives 5 pieces with hits `Context` and `a+b`; joined they are the text.
3. *a passage holds text, never markup.* With a fake `document`: a snippet `<img src=x onerror=1> needle` gives elements whose `textContent` joined is the snippet; the fake's `innerHTML` setter throws. An id that is not in the list gives null, `constructor` too.
4. *a click on it opens the history there and not the session.* A fake item; `onclick` stops the event and calls `showJsonlViewer` with the session and its passage.
5. *when all is read the search runs again.* The block of `app.js` as in task 1, with a fake `onSearchState`: after an answer with `coverage: 'reading'` a state of 5 of 10 changes only the line; `ready: true` asks `window.api.search` again. After `clearSearch()` neither happens.
6. *the sidebar uses both.* On its text: `buildSearchPassage(session.sessionId)` inside `buildSessionItem`, `bindSearchPassage(item, session)` inside `rebindSidebarEvents`.

**Breakages the tests must catch.** (a) Remove `e.stopPropagation();` → 4. (b) Write the snippet with `line.innerHTML = …` → 3.

**Must not change.** The rows without a search; the click, double click, right click and drag of a row; the project page's own search and its rows.

**Commit:** `feat(search): show where a session matches and open its history there`

---

## 4. Acceptance, after task 7

By the main session or the second computer, in a test copy: `SWITCHBOARD_DATA_DIR` on a new folder, real `~/.claude/projects`, which is only read. Whole suite first, on a computer with nothing else running.

| What | How | Good when |
|---|---|---|
| Size | The log line `[search] read … conversations in … s: … messages, … MB` | Under 200 MB. Expected about 100 MB. Over 300 MB: do not merge, the text is not what was estimated |
| First reading | The same line | Minutes, not tens of minutes. 5.4 GB are read once; no time was measured |
| Main thread during it | Type in a terminal, scroll the sidebar | No stall that is new |
| A search | `config`, `context handoff`, `po`, a long word that exists nowhere | Under 0.5 s each once all is read; the total stays the same when asked twice |
| The slowest search | Two letters that exist nowhere | "Searching…", then an answer in under 6 s. Over 10 s main gives up and answers from the old index: report it |
| Second start | Close, open, search at once | No "Still reading" |
| Crash | End the test copy's process while it reads, start it | It goes on; no session twice, no warning |
| Damage | Close it, write some bytes over `search.db`, start it | One warning in the log, it reads again |
| Quit while it reads | Start with a new folder, quit after 30 s, then look for `electron.exe` | No process of the test copy is left after 5 s. A leftover process after a quit has happened before in this app, cause unknown |
| Filter | A search with more than 200 matches, then Pinned | Older pinned sessions that match are there |
| Jump | Click five passages, one in a history over 20 MB | The message is in view with the word marked |

**Undo.** Revert the commits and delete `search.db`, `search.db-wal` and `search.db-shm`. `switchboard.db` is not changed by any task.

## 5. Left out on purpose

- Agents' own conversations, tool calls and their output (choices 3 and 4).
- Passages on the project page; its search does use whole conversations.
- Opening a collapsed group of related sessions while a search is on: the match counts and its row is inside the group, as today.
- Making `switchboard.db` smaller (it has about 177 MB of free pages; compaction was set aside in the choices ledger) and taking the 8,000 characters out of it.

---

## Corrections

Made on 2026-12-21, after reading the plan against R, I (174defd), H and `integ/2026-12-21` (a431c1d).

1. **Dropping a session walked the whole index.** better-sqlite3 binds every number as REAL (`node_modules/better-sqlite3/src/util/data.cpp:2-6`) and FTS5 takes a row number bound only as an integer (`sqlite3.c:258057-258065`). Measured in memory with 200,000 rows: 69 ms per session, 0.04 ms with integers. `drop` now passes BigInt (task 2).
2. **Pinned, Running and Today chose out of the 200 newest only,** so a pinned match that is older was missing and the line was wrong. All matches are kept, the cut is made when the list is drawn and only without such a filter, and the line follows the buttons (task 1; new test 13 and breakage c).
3. **A failed search did not keep its message:** with the line written at every draw it would be replaced by the last result. `searchShown` is dropped on failure (task 1, test 11).
4. **A test of the index work would have broken.** I `test/projects-watcher.test.js`, last test, runs `startProjectsWatcher` with a fake for every name. It now gets `searchStore`, and proves the two calls by running them; the check on the text of `main.js` is cut to what nothing runs (task 5, tests 8 and 9).
5. **Tests that would have passed without the code.** Task 2 test 7 used short files, whose hash differs anyway: now 6,000 bytes, with the truncated case added. Task 2 breakage (a) could not be made as described: a new file has no row before the transaction.
6. **Twelve words was a silent limit** in a search that promises all words. It is 50 (section 3).
7. **A search for two rare letters takes seconds.** The plan did not say so. The line says "Searching…" after 0.4 s, and acceptance has a limit for it.
8. **Task 6 did not say what to do if the merge keeps both ways of loading a history,** nor what becomes of `test/jsonl-viewer-pages.test.js`. It does now.
9. **Cut:** the line clamp of the passage. The snippet is 120 characters instead of 160, which is about two lines.
10. **Added to acceptance:** quit while reading (this app has left a process behind before), and the filter buttons. Undo also names `search.db-wal` and `search.db-shm`.
11. Smaller: a transcript under 4 KB is read again whole when it grows; task 3 test 6 and task 4 test 3 are spelled out.

Checked and left as it was: the cited lines of `db.js`, `main.js`, `harnesses/claude.js`, `jsonl-scan.js`, `projects-watcher.js`, `transcript-tail.js`, `history-find.js` and `public/app.js`; the file sizes; the anchors in `public/`, also after the sidebar work on `integ/2026-12-21`; the order of the settings of `search.db`; the use of row numbers above 2^31; reuse of a dropped session's number; damage in the middle of a run and at the start.
