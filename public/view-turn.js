// view-turn.js: what the user asked to see last.
//
// A session can take a while to open: a slow disk, a start command, twenty of
// them at once. Until then the user may have gone on to another one, or to the
// settings. The late one then took the screen and the keyboard, and the rest of
// the sentence went into the wrong session.
//
//   const stillWanted = takeViewTurn();   the user asks to see something
//   if (stillWanted()) ...                and has asked for nothing else since
//
// openSession and the launches take a turn (app.js, dialogs.js), and so do the
// keys that go from session to session (grid-view.js) and the pages that a menu
// or the quick switcher opens too: Settings, the message history, the agents of
// a session, a project, a plan and a memory file, each in the function that opens
// it. The other ways to go somewhere are clicks, which are heard here.

let viewTurn = 0;

function takeViewTurn() {
  const mine = ++viewTurn;
  return () => mine === viewTurn;
}

// Before the click does what it does: a tab that the switcher presses comes
// ahead of the session it then opens.
const goesElsewhere = (selector) => (e) => { if (e.target.closest?.(selector)) takeViewTurn(); };
document.addEventListener('click', goesElsewhere('.sidebar-tab:not(.active), #terminal-history-btn'), true);
document.addEventListener('mousedown', goesElsewhere('.grid-card'), true);
