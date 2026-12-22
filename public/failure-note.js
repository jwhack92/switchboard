// failure-note.js: something the user asked for did not work: a stop, a
// delete, a move, an attach. Said in a box that stays until it is closed, with
// the reason and what to do next. A line that goes by itself is missed when the
// user has looked away, and then the session is believed to have stopped.
//
// Depends on globals: alertDialog (dialogs.js), plainWords (plain-words.js)

/** The reason as a sentence, without what Electron puts before it. */
function failureReason(error) {
  const text = String((error && error.message) || error || '').replace(/^Error invoking remote method '[^']*': (?:Error: )?/, '').trim();
  return text && !/[.!?:]$/.test(text) ? `${text}.` : text;
}

/** what: a sentence without its point. next: whole sentences. */
async function sayFailure(what, error, next) {
  const { text, raw } = globalThis.plainWords?.(failureReason(error)) || { text: failureReason(error), raw: '' };
  await alertDialog([`${what}.${text ? ` ${text[0].toUpperCase()}${text.slice(1)}` : ''}`, next].filter(Boolean).join('\n\n'), { title: 'This did not work', ...(raw && { raw }) });
}

const TRY_AGAIN = 'Try it again. If it fails again, restart Switchboard.';

/** What helps after a folder was not attached, by the reason main gave (projects.js). */
function attachNext(error) {
  const reason = String(error || '');
  if (/could not make the worktree/.test(reason)) return 'Correct in the repository what Git says, then attach the folder again. Or attach it "As it is": that needs no worktree.';
  if (/not in a Git repository/.test(reason)) return '';
  if (/attached already/.test(reason)) return 'It is in the list of folders in the settings of the project. Detach it there first to attach it in another way.';
  if (/already exists/.test(reason)) return 'Move or rename that folder, then attach this one again.';
  if (/the name of a branch/.test(reason)) return 'Attach it again with another name for the branch.';
  if (/not the root/.test(reason)) return 'Attach the folder at the root of the repository, or this one "As it is".';
  return 'Look whether the folder is still there, then attach it again.';
}

if (typeof module !== 'undefined' && module.exports) module.exports = { failureReason, attachNext };
