// pin-colors.js: one of eight quiet colors for a pinned session, and for a folder.
// "Color" in the menu of either sets it. A thin mark shows it: at the row and at the
// header of the folder, on the card of the grid, in the terminal header, in the quick
// switcher, and as a sign in front of the window title. Its name stands beside it for
// whoever does not see it or cannot tell it.
//
// The color of a session belongs to its pin: it goes where the pin goes (copyStar in
// db.js), and shows only while there is one. Unpinned, it is kept for the next pin.
//
// The first part has no page: main checks with it (pin-colors.js in the root).
//
// Reads when called: sessionMap, terminalHeader, refreshSidebar, projectsLoadedOnce (app.js),
// gridCards (grid-view.js), samePathKey (worktree-groups.js), alertDialog (dialogs.js).

(function () {
  'use strict';

  // The sign is for the title of the window, which is plain text: only these eight circles are made.
  const COLORS = [
    { id: 'red', name: 'Red', sign: '\u{1F534}' },
    { id: 'orange', name: 'Orange', sign: '\u{1F7E0}' },
    { id: 'yellow', name: 'Yellow', sign: '\u{1F7E1}' },
    { id: 'green', name: 'Green', sign: '\u{1F7E2}' },
    { id: 'blue', name: 'Blue', sign: '\u{1F535}' },
    { id: 'purple', name: 'Purple', sign: '\u{1F7E3}' },
    { id: 'brown', name: 'Brown', sign: '\u{1F7E4}' },
    { id: 'gray', name: 'Gray', sign: '\u26AA' },
  ];
  const find = (id) => COLORS.find((color) => color.id === id) || null;
  /** What is stored, or null for anything else. */
  const cleanColor = (id) => find(id)?.id || null;

  /** The color a session shows, or null. */
  const ofSession = (session) => (session?.starred ? cleanColor(session.color) : null);
  /** 'Pinned', or 'Pinned, blue'. */
  const pinText = (session) => (ofSession(session) ? `Pinned, ${find(session.color).name.toLowerCase()}` : 'Pinned');
  /** In front of a window title. */
  const signOf = (session) => { const id = ofSession(session); return id ? `${find(id).sign} ` : ''; };

  // The ring says which one it is without the color.
  const swatch = (id, on) => `<span class="pin-swatch${on ? ' on' : ''}" ${id ? `data-pin-color="${id}"` : ''}></span>`;
  /** The entry of a menu. now: the color it has; pick(id or null) sets another. */
  function menuItem(now, pick) {
    const has = find(now);
    const item = (id, label) => ({ label, icon: swatch(id, id === (has?.id || null)), role: 'menuitemradio', checked: id === (has?.id || null), onClick: () => pick(id) });
    return {
      label: 'Color', hint: has ? has.name : '', icon: swatch(has?.id, false),
      submenu: [item(null, 'None'), ...COLORS.map(({ id, name }) => item(id, name))],
    };
  }

  const api = { COLORS, cleanColor, ofSession, pinText, signOf, menuItem };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window === 'undefined') return;

  // --- The page ---

  let folders = new Map(); // samePathKey(folder) -> color

  async function save(what, question) {
    const answer = await question.catch((err) => ({ ok: false, error: err.message }));
    if (!answer?.ok) await alertDialog(answer?.error || 'Try it again.', { title: `The color of the ${what} was not saved` });
    return !!answer?.ok;
  }

  /** The entry in the menu of a session, or null for one without a pin. */
  const sessionItem = (session) => (session.starred ? menuItem(session.color, async (color) => {
    if (!await save('session', window.api.setSessionColor(session.sessionId, color))) return;
    const now = sessionMap.get(session.sessionId);
    if (!now) return;
    now.color = color; // the lists of all windows come a moment later
    refreshSidebar({ reason: 'sessions' });
  }) : null);

  /** The entry in the menu of a folder. */
  const folderItem = (folder) => menuItem(folders.get(samePathKey(folder)), (color) => save('folder', window.api.setFolderColor(folder, color)));

  function takeFolders(list) {
    if (!Array.isArray(list)) return;
    folders = new Map(list.map(({ folder, color }) => [samePathKey(folder), color]));
    // The first answer can be here before app.js is. The first list is drawn with them.
    if (typeof projectsLoadedOnce === 'undefined' || !projectsLoadedOnce) return;
    refreshSidebar({ reason: 'sessions' });
  }

  /** A row, or the header of a folder: the stylesheet draws the mark. */
  const paint = (el, color) => { if (color) el.dataset.pinColor = color; else delete el.dataset.pinColor; };
  const dressRow = (row, session) => paint(row, ofSession(session));
  function dressFolder(header, folder) {
    const color = folders.get(samePathKey(folder));
    if (!color) return;
    paint(header, color);
    header.title = [header.title, `Color: ${find(color).name}`].filter(Boolean).join('\n');
  }

  /** The mark as an element with a name, for where nothing else says it. null without a color. */
  function buildMark(session) {
    const color = find(ofSession(session));
    if (!color) return null;
    const mark = document.createElement('span');
    mark.className = 'pin-color';
    mark.dataset.pinColor = color.id;
    mark.title = `Color: ${color.name}`;
    mark.setAttribute('role', 'img');
    mark.setAttribute('aria-label', mark.title);
    return mark;
  }

  /** Puts the mark first in what stays on the page while the color changes. */
  function dress(box, session) {
    const old = box.querySelector(':scope > .pin-color');
    if ((old?.dataset.pinColor || null) === ofSession(session)) return;
    old?.remove();
    const mark = buildMark(session);
    if (mark) box.prepend(mark);
  }

  /** The header over the terminal, whenever the window has another title (window-title.js). */
  const dressHeader = (session) => dress(terminalHeader, session);
  /** After a render of the list: the cards say what it says. */
  function refresh() {
    for (const [id, card] of gridCards) dress(card.querySelector('.grid-card-header'), sessionMap.get(id));
  }

  window.PinColors = { ...api, sessionItem, folderItem, dressRow, dressFolder, dressCard: dress, dressHeader, buildMark, refresh };
  window.api.onFolderColors?.(takeFolders);
  window.api.getFolderColors?.().then(takeFolders, (err) => console.error('[colors] not read:', err));
})();
