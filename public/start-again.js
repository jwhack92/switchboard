// start-again.js: "New session with its first message…", under More in the menu of a session. What
// was done last week is to be done again: before, one opened the message history, went up to its
// beginning, copied the message, opened the field for a new session, pasted it and chose the folder.
//
// It opens that field (start-box.js) with the message and the folder in it. The user reads and
// changes it, and Enter starts it: nothing starts from here. It takes the settings of the +, as
// everything from that field does.
//
// The row of work that went on in new sessions stands for all of them, and has the name of the whole. Its first
// message is that of the first part: a later one begins with "read the handoff", or with nothing typed.
//
// Reads when called: StartBox, takeViewTurn (view-turn.js), showCopyNote (copy-text.js),
// SessionChains (session-chains.js).

(function () {
  'use strict';

  const NAME_MAX = 40;

  async function open(session) {
    const stillWanted = takeViewTurn();
    const [first] = SessionChains.isOn() ? SessionChains.partsOf(session) : [session];
    const got = await window.api.sessionFirstAsked(first.sessionId).catch((err) => ({ error: err.message }));
    if (!stillWanted()) return;    // the user has gone on
    if (!got || got.error || got.isTooLong) {
      showCopyNote(got?.isTooLong ? 'Its first message is too long for the field. It is in the message history.'
        : got ? `Its first message cannot be read. ${got.error}` : 'No first message that somebody typed was found.');
      return;
    }
    const full = SessionChains.nameOf(session) || '';    // without a name it is the message itself, which stands above
    const name = full.length > NAME_MAX ? `${full.slice(0, NAME_MAX).trimEnd()}…` : full;
    window.StartBox.openWith({
      text: got.text, projectPath: session.projectPath,
      says: `The first message${name ? ` of \u201c${name}\u201d` : ''}. ${got.hasPicture ? 'Its picture is not in it. ' : ''}Nothing is sent yet.`,
    });
  }

  window.StartAgain = { open };
})();
