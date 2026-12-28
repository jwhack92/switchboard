'use strict';

// What must hold of the picture itself, whatever was done: the header is one line,
// no button lies under another, a box can be reached, and the list stays where it is.
//
// SCREEN is read in the page together with LOOK (rules.js) and changes nothing; the rest is pure.

/** An expression for the page: { width, header, under, outside, focusAt, list }. */
const SCREEN = `(() => {
  const nameOf = (el) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + [...el.classList].map((c) => '.' + c).join('');
  const isSeen = (el) => el.getClientRects().length > 0 && el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const CONTROLS = 'button, a[href], input:not([type="hidden"]), select, textarea, summary';
  const top = topLayer();
  const layer = top && !top.matches('.task-popover, #sidebar-details-card') ? top : null;

  /** Whether what scrolls or cuts leaves this point of the element on screen. */
  const isCut = (el, x, y) => {
    for (let up = el.parentElement; up && up !== document.body; up = up.parentElement) {
      if (getComputedStyle(up).overflow === 'visible') continue;
      const box = up.getBoundingClientRect();
      if (x < box.left || x > box.right || y < box.top || y > box.bottom) return true;
    }
    return false;
  };
  const isSticky = (el) => { for (let up = el; up && up !== document.body; up = up.parentElement) if (getComputedStyle(up).position === 'sticky') return true; return false; };
  const canScroll = (el) => { for (let up = el.parentElement; up && up !== document.body; up = up.parentElement) if (/auto|scroll/.test(getComputedStyle(up).overflow) && (up.scrollHeight > up.clientHeight || up.scrollWidth > up.clientWidth)) return true; return false; };

  // Two controls at one place: the click goes to the one on top, and the other one looks as if it could be pressed.
  const under = [], outside = [];
  for (const el of (layer || document).querySelectorAll(CONTROLS)) {
    if (!isSeen(el) || el.closest('[inert], .xterm, .cm-editor, #sidebar-countline') /* what has no room there is in a line that is not seen */ || getComputedStyle(el).pointerEvents === 'none') continue;
    const box = el.getBoundingClientRect();
    if (box.width < 4 || box.height < 4) continue;
    const x = box.left + box.width / 2, y = box.top + box.height / 2;
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) { if (layer && !canScroll(el) && !isCut(el, x, y)) outside.push(nameOf(el)); continue; }
    if (isCut(el, x, y)) continue;
    const hit = document.elementFromPoint(x, y)?.closest(CONTROLS);
    if (!hit || hit === el || hit.contains(el) || el.contains(hit) || isSticky(hit) || el.closest('label')?.contains(hit)) continue;
    // What floats over the edge of something that scrolls: the button is scrolled away from under it.
    if (canScroll(el) && !layer) continue;
    // Settings lie over the page of a project, which stays as it is (view-return.js).
    // The report of the terminal lies over everything on purpose, but for the status bar, and goes by itself.
    if (hit.closest('.diag-toast') && !el.closest('#status-bar')) continue;
    if (hit.closest('#settings-viewer') && !el.closest('#settings-viewer')) continue;
    if (!layer && hit.closest(KEY_LAYERS + ', .task-popover')) continue;
    under.push(nameOf(el) + ' under ' + nameOf(hit));
  }

  // The header: its parts beside each other, and all of them in it.
  let header = null;
  if (terminalHeader.getClientRects().length) {
    const box = terminalHeader.getBoundingClientRect(), info = document.getElementById('terminal-header-info').getBoundingClientRect();
    const parts = [...document.querySelectorAll('#terminal-header-controls > *')].filter((el) => el.checkVisibility() && el.getBoundingClientRect().width > 0).map((el) => ({ name: nameOf(el), at: el.getBoundingClientRect() }));
    const style = getComputedStyle(terminalHeader);
    header = {
      width: Math.round(box.width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)), height: Math.round(box.height),
      room: Math.round(Math.max(info.height, ...parts.map(({ at }) => at.height)) + parseFloat(style.paddingTop) + parseFloat(style.paddingBottom) + parseFloat(style.borderBottomWidth) + parseFloat(style.borderTopWidth)),
      out: parts.filter(({ at }) => at.right > box.right + 1 || at.left < box.left - 1 || at.bottom > box.bottom + 1).map(({ name }) => name),
      over: parts.filter(({ at }) => at.left < info.right - 1 && at.top < info.bottom - 1 && at.bottom > info.top + 1).map(({ name }) => name),
    };
  }

  // Where the keyboard is, when that is a place the eye can find.
  const at = document.activeElement;
  let lost = '';
  if (at && at !== document.body && !at.closest('.xterm, .cm-editor')) {
    const box = at.getBoundingClientRect();
    // A switch is drawn by what stands beside its box, which itself has no look.
    const drawn = at.matches('input[type="checkbox"]') && at.nextElementSibling?.closest('label')?.contains(at) ? at.nextElementSibling : at;
    if (!drawn.checkVisibility({ opacityProperty: true, visibilityProperty: true })) lost = nameOf(at) + ' cannot be seen';
    else if ((box.right <= 0 || box.left >= innerWidth || box.bottom <= 0 || box.top >= innerHeight) && !canScroll(at)) lost = nameOf(at) + ' is out of the window';
  }

  // The rows in view, and how far below the top of the list each stands.
  let list = null;
  if (activeTab === 'sessions' && sidebarContent.clientHeight) {
    const { top: from, bottom: to } = sidebarContent.getBoundingClientRect();
    const rows = {};
    for (const row of sidebarContent.querySelectorAll('.session-item[id]')) {
      const box = row.getBoundingClientRect();
      if (box.height && box.bottom > from && box.top < to) rows[row.dataset.sessionId] = Math.round(box.top - from);
    }
    const shape = [...sidebarContent.querySelectorAll('.session-item[id], .project-header, .sessions-more-toggle')].map((el) => el.id).join();
    list = { shape, top: Math.round(sidebarContent.scrollTop), most: sidebarContent.scrollHeight - sidebarContent.clientHeight, rows, room: sidebarContent.clientHeight, active: activeSessionId,
      moves: sidebarContent.getAnimations({ subtree: true }).some(({ effect }) => effect.getKeyframes().some((one) => 'transform' in one && one.transform !== 'none' && /translateY/.test(one.transform))),
      held: SidebarMotion.isHeld(), drawn: [showStarredOnly, showRunningOnly, showTodayOnly, showArchived, searchInput.value, sidebarContent.style.getPropertyValue('--row-h')].join() };
  }
  return { width: innerWidth, header, under: [...new Set(under)], outside: [...new Set(outside)], lost, list };
})()`;

const ONE_LINE_PX = 660;

/** What is wrong with the picture of one window. */
function judgeScreen(window, { width, header, under, outside, lost }) {
  const found = [];
  const bad = (rule, text) => found.push({ rule, text: `window ${window}, ${width} wide: ${text}` });
  if (under.length) bad('button under another', under.slice(0, 3).join('; '));
  if (outside.length) bad('box out of the window', `${outside.slice(0, 3).join(', ')} cannot be reached`);
  if (lost) bad('keyboard cannot be seen', lost);
  if (header) {
    // A narrow one has two, by its design (@container terminal-header in style.css).
    if (header.width > ONE_LINE_PX && header.height > header.room + 2) bad('header of two lines', `it is ${header.height} high, and one line needs ${header.room}`);
    if (header.out.length) bad('header too full', `${header.out.join(', ')} stands out of it`);
    if (header.over.length) bad('header too full', `${header.over.join(', ')} lies over the name`);
  }
  return found;
}

const MOVE_PX = 4;
const HALF_A_ROW_PX = 16;

/**
 * How far the list went without anybody asking: the least that any row in view did. A row that goes to
 * another place takes those under it along, and the others stay; when all of them went, the list has.
 */
function listMoved(before, after) {
  // held: a move that the user made is still to come, when the pointer leaves the list (sidebar-motion.js).
  // moves: its rows still slid to their places when it was looked at.
  if (!before || !after || before.held || before.moves || after.moves || before.active !== after.active || before.drawn !== after.drawn || before.room !== after.room) return 0;
  // At its end a list that got shorter has nowhere to stay.
  if (after.top >= after.most - 1 || !before.top) return 0;
  const both = Object.keys(before.rows).filter((id) => id in after.rows);
  // Another order: a folder that was used went above the others.
  const inOrder = ({ rows }) => [...both].sort((a, b) => rows[a] - rows[b]).join();
  if (inOrder(before) !== inOrder(after)) return 0;
  const by = both.map((id) => after.rows[id] - before.rows[id]).sort((a, b) => Math.abs(a) - Math.abs(b));
  if (!by.length) return Object.keys(before.rows).length ? after.top - before.top : 0;
  // A session that has just started is one row less above, and the head of its project one line more: not as high.
  return Math.abs(by[0]) > (before.shape === after.shape ? MOVE_PX : HALF_A_ROW_PX) ? by[0] : 0;
}

module.exports = { SCREEN, judgeScreen, listMoved };
