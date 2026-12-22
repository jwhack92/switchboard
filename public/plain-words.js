// plain-words.js: what Node, SQLite, Git and Electron say about a failure, as a
// sentence that says what happened and what to do. The message a function gives
// can have such a text in the middle ("The color was not saved. EACCES: ..."),
// so only that part is replaced. What was there before is kept as `raw`: the
// boxes and lines of the app show it behind "Details".
//
// A new raw text that a user can meet gets a line here, not in the place where
// it was seen.
//
// Depends on globals: alertDialog (dialogs.js), only when "Details" is pressed.
(function (root) {
  const GONE = 'It may have been moved, renamed or deleted.';
  const nameOf = (file) => (file ? `“${String(file).replace(/[\\/]+$/, '').split(/[\\/]/).pop() || file}”` : 'The file or folder');

  // By Node's code of the error. it: the name of the file, quoted.
  const FILE_ERRORS = {
    ENOENT: (it) => `${it} was not found. ${GONE}`,
    EACCES: (it) => `The system does not allow this for ${it.replace(/^The/, 'the')}. It may be read-only, belong to another user, or be open in another program.`,
    EBUSY: (it) => `${it} is in use by another program. Close it there, then try again.`,
    ENOSPC: () => 'The disk is full. Free some space, then try again.',
    EROFS: (it) => `${it} is on a disk that can only be read.`,
    EEXIST: (it) => `${it} is there already.`,
    ENOTEMPTY: (it) => `The folder ${it.replace(/^The/, 'the')} is not empty.`,
    ENOTDIR: (it) => `${it} is not a folder.`,
    EISDIR: (it) => `${it} is a folder, not a file.`,
    ENAMETOOLONG: () => 'The name or its path is too long. Use a shorter one.',
    EMFILE: () => 'Too many files are open at once. Close some sessions, then try again.',
    EIO: (it) => `The disk or network drive did not answer for ${it.replace(/^The/, 'the')}. Check that it is connected, then try again.`,
  };
  for (const [same, code] of Object.entries({ EPERM: 'EACCES', ETXTBSY: 'EBUSY', EDQUOT: 'ENOSPC', ENFILE: 'EMFILE', UNKNOWN: 'EIO', ETIMEDOUT: 'EIO', EHOSTUNREACH: 'EIO', ENETUNREACH: 'EIO', ENOTCONN: 'EIO', ESTALE: 'EIO' })) FILE_ERRORS[same] = FILE_ERRORS[code];

  const BROKEN = 'Something went wrong in Switchboard itself. Try again. If it happens again, restart Switchboard.';
  const PART = '(?:^|(?<=[\\s(]))'; // not in the middle of a word

  // [what it looks like, the sentence]. The first that fits a place counts.
  const RAW = [
    // "EACCES: permission denied, open 'C:\work\a.txt'", also with "-> 'b'" and, for a copy, two names. A name can have a ' in it.
    [new RegExp(`${PART}(?:Error: )?(${Object.keys(FILE_ERRORS).join('|')}): [a-z][^,'"\\n]*, [a-z]+(?: '([^\\n]*?)'(?: -> '[^\\n]*?')?(?=[.)]?(?:\\s|$)))?\\.?`, 'g'), (_, code, file) => FILE_ERRORS[code](nameOf(file))],
    [new RegExp(`${PART}(?:SqliteError: )?database is locked\\.?`, 'g'), () => 'The data of Switchboard is in use by another program, such as a backup. Try again in a moment.'],
    [new RegExp(`${PART}(?:SqliteError: )?database or disk is full\\.?`, 'g'), () => FILE_ERRORS.ENOSPC()],
    [new RegExp(`${PART}(?:SqliteError: )?attempt to write a readonly database\\.?`, 'g'), () => 'The data of Switchboard can be read but not changed. Its folder may be read-only.'],
    [new RegExp(`${PART}(?:SqliteError: )?(?:database disk image is malformed|disk I/O error)\\.?`, 'g'), () => 'The data of Switchboard cannot be read here. Restart Switchboard: it checks its data at the start.'],
    [/SqliteError: [^\n]+/g, () => BROKEN],
    [/spawn git ENOENT\.?/g, () => 'Git was not found on this computer. Install it, then restart Switchboard.'],
    [/git ([a-z-]+) timed out after (\d+) ?ms\.?/g, (_, verb, ms) => `Git took longer than ${Math.round(ms / 1000)} seconds for “git ${verb}”, so it was stopped. Try again.`],
    [/git ([a-z-]+) produced more than \d+ bytes of output\.?/g, (_, verb) => `“git ${verb}” has more to say than Switchboard can show. Run it in a terminal.`],
    [/(?:fatal|error): Unable to create '[^\n]*\.lock': File exists\.(?:\s+Another git process[^]*?(?:to continue\.|$))?/g, () => 'Another Git command is changing this repository. Wait until it is done, then try again.'],
    [/fatal: detected dubious ownership in repository at[^]*?(?:--add safe\.directory [^\n]*|$)/g, () => 'This repository belongs to another user, so Git does not open it. Details has the command that allows it.'],
    [/fatal: not a git repository[^\n]*/g, () => 'This folder is not in a Git repository.'],
    [/(?:Preparing worktree[^\n]*\n)?fatal: '([^'\n]+)' is already (?:checked out|used by worktree) at '([^\n]+)'\.?/g, (_, branch, folder) => `The branch “${branch}” is checked out already, in ${folder}. Choose another branch.`],
    [/(?:^|(?<=\s))fatal: ([^\n]+)/g, (_, said) => `Git says: ${said}`],
    [/(?:(?:Uncaught )?(?:Type|Reference|Range)Error: [^\n]+|Cannot (?:read|set) properties of (?:undefined|null)[^\n]*|[\w$.]+ is not (?:a function|defined|iterable)(?=\.?(?:\s|$))\.?|An object could not be cloned\.?|No handler registered for '[^']*'\.?|reply was never sent\.?)/g, () => BROKEN],
  ];

  /** { text, raw }: the message with what a program said put in plain words, and the message as it was, or '' when nothing was replaced. */
  function plainWords(message) {
    const was = String((message && message.message) ?? message ?? '');
    const own = was.replace(/Error invoking remote method '[^']*': (?:Error: )?/g, '');
    let text = own;
    for (const [look, say] of RAW) text = text.replace(look, say);
    return { text, raw: text === own ? '' : own };
  }

  /** Writes a message into a line of the page. When it had to be put in plain words, a button beside it shows what it was. */
  function tellIn(el, message) {
    const { text, raw } = plainWords(message);
    el.textContent = text;
    if (!raw) return;
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'plain-words-details';
    more.textContent = 'Details';
    more.addEventListener('click', (e) => { e.stopPropagation(); showRaw(raw); });
    el.append(' ', more);
  }

  /** What the program said, word for word, to be read or copied. said: the whole line before it, when it may have been cut short. */
  async function showRaw(raw, said = '') { await alertDialog([said, raw].filter(Boolean).join('\n\n'), { title: 'Details', asIs: true }); }

  const api = { plainWords, tellIn, showRaw };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else Object.assign(root, api);
})(typeof window !== 'undefined' ? window : globalThis);
