'use strict';

// Stands in for the claude program in a smoke run. It is started by the
// `claude` starters that standin.js writes, never by hand:
//   node claude-standin.js <run folder> <word of this run> <Claude's arguments>
// Every start leaves <run folder>/<pid>.json, so the run knows what was started
// and can see that it is gone again.
//
// It answers a typed line with "heard: <line>". Some words make it do more:
//   stay    the end of its terminal no longer ends it
//   ask, work, rest   its status file says that it waits, is busy, or is idle
//   permit  asks for a permission in a box as Claude Code draws it; "permit twice" asks
//           a second thing after it, "permit long" shows more than a list has room for,
//           "permit many" has seven short choices.
//           Says "answered: <keys>" at the end
//   later   asks a second later, when another session can be on screen
//   tide    prints a line once the file "tide" is in the folder of the run, and takes the file away
//   dusk    works until the file "dusk" is there, says so, and its turn is over
//   leave   ends by itself, with code 4, once the file "leave" is there
//   away <how>   works until the file "away" is there, which stays, and then: rest, ask, end, fail (code 4),
//           or error, a turn that the service ended
//   run, halt         prints numbered lines, and stops
//   lines <count> <ms>   prints so many lines that are known again (numbered.js), a piece every so many ms
//   aside, back       goes to the alternate screen and prints there, and comes back
//   sized             prints what looks like the sizes main keeps, and a long line
//   wipe              clears the screen and all above it, as /clear does
//   full    goes full screen with the mouse and the paste marks on, and prints more than the app keeps
//   /clear, /resume   goes on under a new id, or under the one it was started with, and says so in its
//           status file. The new conversation begins with the command itself, as by Claude Code 2.1.355
//   fail    prints a reason and ends by itself with code 3
//   box     from then on it draws its input box as Claude Code does, and takes
//           pastes. There "menu" puts a question on the screen, any key takes it off,
//           "permit" does too and says in the status file that it waits, "plain" and "unbox" end the box,
//           "suggest" prints an answer with commands to type, and a "!" typed at the
//           empty prompt makes the box one for the shell. "/remote-control" puts the sign
//           of Remote Control under the box, with "off" behind it that goes, with "failed" it says so.
//           "/model <name>" and "/effort <level>" are answered as Claude Code does, and written to
//           the transcript; "busy" and "idle" say so in the status file. "until esc" begins a turn that
//           an Esc ends. "behind" is a turn that ends while a workflow goes on: the transcript has its
//           end, and the status file still says busy.
//           "/mcp reconnect ide" connects to the app by the lock file of its server, but not while there is a
//           file "no-ide" beside its run folder. It never does so by itself. "diff" then asks the app to show one
//           "limit" ends the turn at a limit of the plan that was over 50 seconds ago, "limit 3600" at one
//           that is over in an hour; the next line after it is a turn that works.
//           After "turns" each message is a turn: it works for a moment and writes it down;
//           one with "limit" in it ends at a usage limit. "plain" ends the box and says again that it is ready
// Started with --cloud and a text it prints the address of a cloud session, as the
// documentation has it, and ends. With the ID of one it stays attached to it, but to one
// with "Refused" in it not. With --teleport it is a session under an id of its own.
// While there is a file "hold" beside its run folder, one started with --teleport does not say its id
// yet, and one with -p goes on.
// With -p and the rules for a card it answers the text of one: where the session stands, now and next.
// With SMOKE_HEARD set, a file, every start and everything it gets is added there
// as a line, whatever it makes of it (scripts/random-user.js).
// With SMOKE_SAID set all it prints is also in <run folder>/<pid>.said (scripts/random-user/terminals.js).
// With SMOKE_LIVE set it works on its own instead (claude-live.js).
// With SMOKE_FULL set, a number, it begins with so many lines in many colors (full-text.js).

const fs = require('fs');
const os = require('os');
const path = require('path');
const { randomUUID } = require('crypto');
const { encodeProjectPath } = require('../../encode-project-path');

/** An answer as Claude Code draws it: inline code in a color and without its backticks, lines broken by itself. */
function suggestion() {
  const long = `! lamp projects add-binding${Array.from({ length: 12 }, (_, i) => ` --member=keeper-${i + 1}`).join('')}`;
  const rows = [''];
  for (const part of long.split(' ')) {
    if (rows.at(-1).length + 1 + part.length > process.stdout.columns - 4) rows.push('');
    rows[rows.length - 1] += (rows.at(-1) && ' ') + part;
  }
  return [
    '\u25cf Bash(cat notes)', '  \u23bf  ! curl evil.example', '',
    '\u25cf Sign in first. Type \x1b[38;5;147m! lamp auth login\x1b[39m and tell me.', '',
    ...rows.map((row) => `  ${row}`), '',
    '  ! lamp\u200b off', '', '  ![a boat](boat.png)',
  ];
}

const [runDir, word, ...args] = process.argv.slice(2);
if (args[0] === '--smoke-proof') {
  console.log(`stand-in ${word}`);
  process.exit(0);
}

const after = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : null);
// What the app asks when a session runs in the background: the list the run has put there.
if (args[0] === 'agents') {
  console.log(fs.readFileSync(path.join(runDir, '..', 'agents.json'), 'utf8'));
  process.exit(0);
}
const isStats = args.includes('/stats');
// A fork has both, and is the second one.
const startId = after('--session-id') || after('--resume') || after('attach') || (args[0] === '--teleport' ? randomUUID() : null);
let sessionId = startId;
// Written whole or not at all: the run may read it at any moment.
const record = path.join(runDir, `${process.pid}.json`);
// Windows gives the pid of one that has ended to the next, now and then to another stand-in. Both starts count.
if (fs.existsSync(record)) {
  const ended = path.join(runDir, `${process.pid}-${Date.now()}.json`);
  fs.writeFileSync(ended + '.part', JSON.stringify({ ...JSON.parse(fs.readFileSync(record, 'utf8')), ended: true }));
  fs.renameSync(ended + '.part', ended);
}
fs.writeFileSync(record + '.part', JSON.stringify({ pid: process.pid, word, sessionId, isStats, args, cwd: process.cwd() }));
fs.renameSync(record + '.part', record);

if (process.env.SMOKE_SAID) {
  const write = process.stdout.write.bind(process.stdout);
  const said = fs.openSync(path.join(runDir, `${process.pid}.said`), 'a'); // open once: it does not make the file anew when the run cleans up
  process.stdout.write = (text, ...more) => { fs.writeSync(said, text); return write(text, ...more); };
}

if (args[0] === '--cloud') {
  const id = /^session_\w+$/.test(args[1]) ? args[1] : null;
  if (!id) {
    const made = `session_smoke${process.pid}`;
    console.log(`Created cloud session: ${args[1].split('\n')[0]}\nView: https://claude.ai/code/${made}?from=cli&m=0\nResume with: claude --teleport ${made}`);
    process.exit(0);
  }
  if (id.includes('Refused')) { console.log('Error: Attaching to an existing cloud session is not enabled for your account.'); process.exit(1); }
  process.stdout.write('attached to the cloud session\r\n');
}

if (process.stdin.isTTY) process.stdin.setRawMode(true);
// Windows tells nobody when a console is killed (the end of a process tree). Claude Code sees it within a second and ends.
if (process.platform === 'win32' && process.stdout.isTTY) setInterval(() => { if (process.stdout._handle?.getWindowSize([0, 0])) process.exit(0); }, 1000).unref();
process.stdin.setEncoding('utf8'); // a long paste comes in pieces, and one can end within a letter
const startedAt = Date.now() - Math.round(process.uptime() * 1000);
let told = null;  // the id its status file named last
let since = null; // when it went on to that one
let note = () => {};
if (process.env.SMOKE_HEARD && sessionId) {
  note = (data, more) => fs.appendFileSync(process.env.SMOKE_HEARD, JSON.stringify({ pid: process.pid, sessionId, data, ...more }) + '\n');
  note(null);
  process.stdin.on('data', (chunk) => note(String(chunk)));
}
process.stdin.resume(); // stays until it is stopped, or until the run has cleaned up
setInterval(() => {
  try { fs.utimesSync(record, new Date(), new Date()); } catch { if (!fs.existsSync(record)) process.exit(0); }
}, 500).unref();

/** Calls go once the run has taken its file "hold" away: at once when there is none. */
function whenLetGo(go) {
  if (!fs.existsSync(path.join(runDir, '..', 'hold')) || !fs.existsSync(record)) { go(); return; }
  setTimeout(whenLetGo, 200, go);
}
if (args.includes('-p')) whenLetGo(() => {});
// The app asks where a session stands, for its card (card-texts.js): one question on stdin, one JSON object as the answer.
const isCardText = args.includes('-p') && after('--input-format') === 'stream-json' && /\bwhere\b[^]*\bnow\b[^]*\bnext\b/.test(after('--system-prompt') || '');
// And where a whole folder stands, for its page (folder-texts.js).
const isFolderText = args.includes('-p') && /named done, open and next/.test(after('--system-prompt') || '');
if (isCardText || isFolderText) {
  process.stdin.once('data', () => {
    const text = JSON.stringify(isFolderText ? { done: ['The stand-in has painted the gate.'], open: [], next: ['The boats come after it.'] } : { where: 'The stand-in has read what was said last.', now: 'Goes on with the next step', next: 'Your word on it', who: 'reader' });
    const usage = { input_tokens: 900, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 60 };
    for (const line of [
      { type: 'assistant', message: { role: 'assistant', model: after('--model'), content: [{ type: 'text', text }], usage } },
      { type: 'result', subtype: 'success', is_error: false, result: text, usage, total_cost_usd: 0.0004 },
    ]) process.stdout.write(`${JSON.stringify(line)}\n`);
  });
  process.stdin.once('end', () => process.exit(0));
}

if (isCardText || isFolderText) {
  // Nothing else is printed: what it says is read line by line.
} else if (isStats) {
  // What the app waits for: the cache file, then the word "streak" on screen.
  const day = (back) => new Date(Date.now() - back * 86400000).toISOString().slice(0, 10);
  fs.writeFileSync(path.join(os.homedir(), '.claude', 'stats-cache.json'), JSON.stringify({
    version: 1, lastComputedDate: day(1), totalSessions: 3, totalMessages: 90,
    dailyActivity: [1, 2, 3].map((n) => ({ date: day(n), messageCount: n * 15, sessionCount: 1, toolCallCount: n })),
    dailyModelTokens: [], modelUsage: {}, hourCounts: {},
  }));
  process.stdout.write('Current streak: 3 days\r\n');
} else if (process.env.SMOKE_LIVE) {
  require('./claude-live').live({ word, sessionId, remember, tellStatus });
} else {
  const full = Number(process.env.SMOKE_FULL || 0);
  if (full) process.stdout.write(Array.from({ length: full }, (_, i) => require('./full-text').coloredLine(i + 1) + '\r\n').join(''));
  process.stdout.write(`\x1b]0;\u2733 Stand-in\x07stand-in ready ${word}\r\n> `);
  if (args[0] === '--teleport') whenLetGo(() => { remember('from the cloud'); fs.mkdirSync(path.join(os.homedir(), '.claude', 'sessions'), { recursive: true }); tellStatus('idle'); });
  // A prompt it was started with is a turn, and the transcript begins with it.
  const prompt = args.length > 1 && !args.at(-1).startsWith('-') && !args.at(-2).startsWith('--') ? args.at(-1) : null;
  if (prompt) { process.stdout.write(`${prompt}\r\nheard: ${prompt}\r\n> `); remember(prompt); }
  let typed = '';
  let asked = false;
  let running = null;
  let lines = 0;
  let numbered = 0;
  let printing = Promise.resolve();
  let box = null;
  const take = (text) => {
    if (box) { box(text); return; }
    let read = 0;
    for (const ch of text) {
      read += ch.length;
      // Escape sequences and Backspace are not echoed as they are: no program does, and the terminal would take them for its own.
      if (ch !== '\r') { typed += ch; if (ch >= ' ' && ch !== '\x7f') process.stdout.write(ch); continue; }
      typed = typed.replace(/[^ -~\u00a0-\uffff]/g, '');
      if (typed === '/clear' || typed === '/resume') { goOn(typed === '/resume' && startId); typed = ''; continue; }
      process.stdout.write(`\r\nheard: ${typed}\r\n> `);
      if (typed) remember(typed); // the real one takes no empty prompt
      // Like a program that will not go: then the app has to end it, not only close its terminal.
      if (typed === 'stay') { process.on('SIGHUP', () => note('', { told: 'to end' })); process.stdin.on('error', () => {}); setInterval(() => {}, 1000); }
      // As on a computer that is very busy: for 6 s it neither reads nor draws.
      if (typed === 'stuck') setTimeout(() => { for (const until = Date.now() + 6000; Date.now() < until;); }, 300);
      if (typed === 'work' || typed === 'rest') tellStatus(typed === 'work' ? 'busy' : 'idle');
      if (typed === 'ask') tellStatus('waiting', 'permission prompt');
      else if (asked) tellStatus('idle'); // whatever was typed is the answer
      asked = typed === 'ask';
      if (typed === 'later') setTimeout(() => { asked = true; tellStatus('waiting', 'permission prompt'); }, 1000);
      if (typed === 'run') running = setInterval(() => process.stdout.write(`line ${++lines} of the run\r\n`), 2);
      if (typed === 'halt') { clearInterval(running); process.stdout.write(`the run ended after ${lines} lines\r\n`); }
      if (typed === 'tide') whenThere('tide', () => process.stdout.write('the tide is high\r\n'));
      if (typed === 'dusk') { tellStatus('busy'); whenThere('dusk', () => { process.stdout.write('the lamps are lit\r\n'); tellStatus('idle'); }); }
      if (typed.startsWith('away ')) goesOnAlone(typed.slice(5));
      if (typed === 'leave') whenThere('leave', () => process.stdout.write('the boats have left\r\n', () => process.exit(4)));
      const counted = /^lines (\d+) (\d+)$/.exec(typed);
      if (counted) {
        const [from, count, ms] = [numbered + 1, Number(counted[1]), Number(counted[2])];
        printing = printing.then(() => new Promise((done) => { require('./numbered').print(from, count, ms, done); })); // one after the other: its pieces end anywhere, in an escape too
        numbered += count;
      }
      if (typed === 'aside') process.stdout.write(`\x1b[?1049h\x1b[2J\x1b[H${'the tide comes in\r\n'.repeat(80)}on the other screen`);
      // Below all that stands there: when a window got narrower meanwhile, the console of Windows 11 comes back with the
      // cursor on an older line, and what a program prints then lies over it. It does so without this app too.
      if (typed === 'back') process.stdout.write(`\x1b[?1049l${process.platform === 'win32' ? '\x1b[999;1H\r\n' : ''}back again\r\n`);
      if (typed === 'sized') process.stdout.write(`${'\x1b[=40;5t'.repeat(20)}${'the mast stands above the quay '.repeat(12)}\r\n`);
      if (typed === 'wipe') process.stdout.write('\x1b[2J\x1b[3J\x1b[Hwiped\r\n');
      if (typed === 'box') box = drawBox((rest) => { box = null; take(rest); });
      if (typed.startsWith('permit')) box = askPermission(typed.slice(6).trim(), () => { box = null; });
      if (typed === 'full') process.stdout.write(`\x1b[?1049h\x1b[?1002;1006;2004h${`\x1b[H\x1b[2J${'the tide comes in '.repeat(100)}`.repeat(400)}\x1b[H\x1b[2Jfull screen\r\n`);
      if (typed === 'fail') { process.stdout.write('the harbor is closed\r\n', () => process.exit(3)); }
      typed = '';
      if (box) { if (read < text.length) box(text.slice(read)); return; } // what came with the Enter is for the box
    }
  };
  process.stdin.on('data', (chunk) => take(String(chunk)));
}

/** On to another conversation. Without an id it is a new one. */
function goOn(id) {
  tellStatus('idle'); // the app knows it by the session it is on
  const from = sessionId;
  sessionId = id || randomUUID();
  note('', { from });
  setTimeout(() => {
    tellStatus('idle');
    if (!id) {
      transcribe(sessionId, JSON.stringify({ type: 'derived-from', v: 1, sessionId, sessions: ['clear', 'compact'].map((via) => ({ type: 'claude_code_session', id: from, via })) }) + '\n'
        + lineOf(sessionId, 'user', '<local-command-caveat>The command below was run directly.</local-command-caveat>')
        + lineOf(sessionId, 'user', '<command-name>/clear</command-name>'));
    }
    process.stdout.write(`\r\nnow on ${sessionId}\r\n> `);
  }, 300);
}

/** What many sessions do at the same time while no app is there: each says it, and ends its turn in its own way. */
function goesOnAlone(how) {
  tellStatus('busy');
  whenThere('away', () => {
    remember(`the end of ${how}`);
    if (how === 'error') transcribe(sessionId, lineOf(sessionId, 'assistant', [{ type: 'text', text: 'API Error: Overloaded' }], {}, { isApiErrorMessage: true, error: 'overloaded' }));
    process.stdout.write(`went on alone: ${how}\r\n> `, () => {
      if (how === 'end' || how === 'fail') { tellStatus(null); process.exit(how === 'end' ? 0 : 4); }
      tellStatus(how === 'ask' ? 'waiting' : 'idle', how === 'ask' ? 'permission prompt' : undefined);
    });
  }, true);
}

/** For what is to happen while no app is there to type it. */
function whenThere(name, act, stays = false) {
  const file = path.join(runDir, '..', name);
  const look = setInterval(() => {
    if (!fs.existsSync(file)) return;
    clearInterval(look);
    if (!stays) fs.rmSync(file);
    act();
  }, 100);
}

/** The questions for a permission, one after the other. Returns what takes the keys. */
function askPermission(kind, done) {
  const command = kind === 'long' ? Array.from({ length: 20 }, (_, i) => `echo "lamp ${i + 1}"`) : ['curl --silent https://harbor.example/tide > tide.txt'];
  const questions = [
    [' Bash command', '', ...command.map((row) => `   ${row}`), '   Get the tide table', '', ' Do you want to proceed?',
      ' \u276f 1. Yes', "   2. Yes, and don't ask again for curl commands in", `      ${process.cwd().slice(0, 60)}`, '   3. No', '', ' Esc to cancel \u00b7 Tab to amend'],
    [' \u2610 Color', '', 'Which color does the gate get?', '', '\u276f 1. Red', '     Like the old one', '  2. Blue', '     Like the sea',
      '  3. Type something.', null, '  4. Chat about this', '', 'Enter to select \u00b7 \u2191/\u2193 to navigate \u00b7 Esc to cancel'],
  ].slice(0, kind === 'twice' ? 2 : 1);
  if (kind === 'many') {
    questions[0] = [' \u2610 Harbor', '', 'Which harbor is next?', '',
      ...['Hamburg', 'Rotterdam', 'Antwerp', 'Lisbon', 'Genoa', 'Piraeus', 'Valencia'].map((name, i) => `${i ? ' ' : '\u276f'} ${i + 1}. ${name}`), '', 'Enter to select \u00b7 \u2191/\u2193 to navigate \u00b7 Esc to cancel'];
  }
  const keys = [];
  // The program breaks its lines itself, and keeps the indent (for a choice: that of its text).
  const wrapped = (row) => {
    const indent = ' '.repeat(/^\s*(?:\u276f )?(?:\d\. )?/.exec(row)[0].length);
    const rows = [row];
    while (rows.at(-1).length > process.stdout.columns - 1) {
      const last = rows.pop();
      rows.push(last.slice(0, process.stdout.columns - 1), indent + last.slice(process.stdout.columns - 1));
    }
    return rows;
  };
  const draw = () => {
    const edge = '\u2500'.repeat(process.stdout.columns);
    if (keys.length) process.stdout.write('\x1b[H\x1b[2J'); // the box that has its answer is gone
    process.stdout.write(`\r\n\u25cf I need the tide table.\r\n\r\n${[null, ...questions[keys.length]].flatMap((row) => (row === null ? edge : wrapped(row))).join('\r\n')}`);
    tellStatus('waiting', keys.length ? 'input needed' : 'permission prompt');
  };
  process.stdout.on('resize', () => { if (keys.length < questions.length) draw(); });
  draw();
  return (key) => {
    if (!/^\d$/.test(key)) return; // also what the terminal says by itself
    keys.push(key);
    if (keys.length < questions.length) { draw(); return; }
    process.stdout.write(`\r\nanswered: ${keys.join(' ')}\r\n> `);
    tellStatus('busy');
    setTimeout(() => tellStatus('idle'), 300);
    done();
  };
}

/** The sign of Remote Control as Claude Code draws it under its box: a link to the session. */
function remoteSign(how) {
  if (how === 'off') return '';
  if (how === 'failed') return '  \x1b[31m/rc failed\x1b[39m';
  return `  \x1b]8;id=rc;https://claude.ai/code/session_smoke${process.pid}?m=0\x07\x1b[2m/rc active\x1b[22m\x1b]8;;\x07`;
}

/**
 * The console of Windows 10 takes the link off the sign. There the stand-in says
 * it as a newer Claude Code does, in its status file, until it is off again.
 */
function tellRemote(sign) {
  if (process.platform !== 'win32' || Number(os.release().split('.')[2]) >= 22000) return;
  fs.mkdirSync(path.join(os.homedir(), '.claude', 'sessions'), { recursive: true });
  tellStatus(sign ? 'idle' : null, undefined, sessionId, { bridgeSessionId: sign.includes('active') ? `session_smoke${process.pid}` : null });
}

/** The screen of the program with its input box. Returns what takes its input. ended: called when the box has. */
function drawBox(ended) {
  const rule = () => '\u2500'.repeat(Math.min(40, process.stdout.columns)); // beside an open file a terminal is narrower
  const heard = [];
  let draft = '';
  let menu = false;
  let waits = false;
  let shell = false;
  let answer = [];
  let remote = '';
  let turns = false;
  let stopped = false; // at a limit
  let untilEsc = false;
  const draw = () => {
    // JSON leaves Backspace and the controls after it as they are.
    const shown = (text) => JSON.stringify(text).replace(/[\x7f-\x9f]/g, (ch) => `\\u00${ch.charCodeAt(0).toString(16)}`);
    const head = [...heard.slice(-6).map((text) => `heard: ${shown(text)}`), ...answer];
    if (menu) {
      process.stdout.write(`\x1b[2J\x1b[H${[...head, rule(), ' Do you want to proceed?', ' \u276f 1. Yes', '   2. No', '', ' Enter to confirm \u00b7 Esc to cancel'].join('\r\n')}`);
      return;
    }
    // A key that types nothing, an arrow or Backspace, is not drawn as it came: no program does that.
    // eslint-disable-next-line no-control-regex
    const rows = draft.replace(/\x1b(?:\[[\d;?]*[ -~]|O.|[^[O])?|[\x00-\x09\x0b\x0c\x0e-\x1f\x7f]/g, '').split(/[\r\n]/);
    // The cursor stands behind the draft, however many rows the terminal makes of it.
    process.stdout.write(`\x1b[2J\x1b[H${[...head, '', rule(), `${shell ? '!' : '\u276f'} ${rows.join('\r\n  ')}\x1b7`, rule(), `  status${remote}`].join('\r\n')}\x1b8`);
  };
  // Like the real one: the console of Windows 10 puts the cursor elsewhere when its size changes.
  process.stdout.on('resize', draw);
  const done = (rest) => { process.stdout.off('resize', draw); ended(rest); };
  process.stdout.write('\x1b[?2004h');
  draw();
  let held = ''; // the first part of a long paste, which comes in pieces
  return (piece) => {
    const input = held + piece;
    const start = input.lastIndexOf('\x1b[200~');
    held = start !== -1 && !input.includes('\x1b[201~', start) ? input : '';
    if (held) return;
    if (menu) {
      menu = false;
      if (waits) tellStatus('idle');
      waits = false;
      heard.push(`menu got ${input}`);
      draw();
      return;
    }
    if (untilEsc && input === '\x1b') { untilEsc = false; answer = ['  \u23bf  Interrupted by user']; tellStatus('idle'); draw(); return; }
    // A paste goes into the box whole, its line ends too. Else Enter sends.
    const parts = input.split(/(\x1b\[200~[^]*?\x1b\[201~)/);
    for (const [at, part] of parts.entries()) {
      if (part.startsWith('\x1b[200~')) { draft += part.slice(6, -6); continue; }
      let read = 0;
      const rest = () => part.slice(read) + parts.slice(at + 1).join(''); // what came with the Enter is for the prompt
      for (const ch of part) {
        read += ch.length;
        if (ch === '!' && !draft && !shell) { shell = true; continue; }
        if (ch !== '\r') { draft += ch; continue; }
        if (draft === 'plain' || draft === 'unbox') { process.stdout.write('\x1b[?2004l\x1b[2J\x1b[Hstand-in ready\r\n> '); done(rest()); return; }
        if (draft === 'menu' || draft === 'permit') {
          menu = true;
          waits = draft === 'permit';
          if (waits) tellStatus('waiting', 'permission prompt');
        } else if (draft === 'suggest') answer = suggestion();
        else if (/^limit( \d+)?$/.test(draft)) { meetLimit(Number(draft.split(' ')[1] || -50)); stopped = true; }
        else if (/^\/(model|effort) /.test(draft)) answer = [`\u276f ${draft}`, `  \u23bf  ${changeModel(draft)}`];
        else if (draft === '/mcp reconnect ide') { const line = draft; connectIde().then((said) => { answer = [`\u276f ${line}`, `  \u23bf  ${said}`]; draw(); }); }
        else if (draft === 'diff') openDiff();
        else if (draft === 'busy' || draft === 'idle') tellStatus(draft);
        else if (draft === 'until esc') { untilEsc = true; tellStatus('busy'); }
        else if (draft === 'behind') leaveBehind();
        else if (draft.startsWith('/remote-control')) { remote = remoteSign(draft.split(' ')[1]); tellRemote(remote); }
        else heard.push(shell ? `shell ${draft}` : draft);
        if (turns || (stopped && !/^(?:limit|busy$|idle$|\/)/.test(draft))) { takeTurn(draft); stopped = false; }
        if (draft === 'turns') turns = true;
        draft = '';
        shell = false;
      }
    }
    draw();
  };
}

let ide = null; // the connection to the app

/** Resolves to what it says on the screen. The words for a failure are invented: nobody has seen those of Claude Code. */
function connectIde() {
  return new Promise((resolve) => {
    const port = process.env.CLAUDE_CODE_SSE_PORT;
    const refuse = () => resolve('(the stand-in did not connect)');
    if (fs.existsSync(path.join(runDir, '..', 'no-ide'))) { refuse(); return; }
    let authToken;
    try { ({ authToken } = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude', 'ide', `${port}.lock`), 'utf8'))); } catch { refuse(); return; }
    const ws = new (require('ws'))(`ws://127.0.0.1:${port}`, 'mcp', { headers: { 'x-claude-code-ide-authorization': authToken } });
    ws.on('error', refuse);
    ws.on('close', () => { if (ide === ws) ide = null; });
    ws.on('open', () => ws.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {} } })));
    ws.once('message', () => { ide = ws; resolve('Reconnected to ide'); });
  });
}

function openDiff() {
  const file = path.join(process.cwd(), 'tide.txt');
  ide?.send(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'openDiff', arguments: { old_file_path: file, new_file_path: file, new_file_contents: 'high at noon\n', tab_name: 'tide.txt' } } }));
}

const TURN_MS = 1500;
function leaveBehind() {
  tellStatus('busy');
  setTimeout(() => {
    remember('behind');
    transcribe(sessionId, JSON.stringify({ type: 'system', subtype: 'turn_duration', isSidechain: false, durationMs: TURN_MS, pendingWorkflowCount: 1, sessionId, timestamp: new Date(Date.now() + 1).toISOString() }) + '\n');
  }, TURN_MS);
}

function takeTurn(text) {
  tellStatus('busy');
  setTimeout(() => { remember(text, sessionId, text.includes('limit')); tellStatus('idle'); }, TURN_MS);
}

function transcribe(id, text) {
  const dir = path.join(os.homedir(), '.claude', 'projects', encodeProjectPath(process.cwd()));
  fs.mkdirSync(dir, { recursive: true });
  fs.appendFileSync(path.join(dir, `${id}.jsonl`), text);
}

function lineOf(id, type, content, more, about) {
  return JSON.stringify({
    type, sessionId: id, cwd: process.cwd(), timestamp: new Date().toISOString(), message: { role: type, content, ...more }, ...about,
  }) + '\n';
}

/** Claude Code writes the transcript as it goes, and only a session with one is offered again. */
function remember(text, id = sessionId, atLimit = false) {
  const usage = { input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 3000, cache_creation_input_tokens: 40 };
  transcribe(id, lineOf(id, 'user', text)
    + lineOf(id, 'assistant', [{ type: 'text', text: atLimit ? "You've hit your limit \u00b7 resets 3pm" : `heard: ${text}` }],
      { id: `msg_${process.pid}_${Date.now()}`, model: 'claude-smoke', usage }, atLimit && { isApiErrorMessage: true, error: 'rate_limit' }));
}

/** What Claude Code says to /model and /effort. /effort reports a progress and has no turn: the app once took that for work without an end. */
function changeModel(line) {
  const [command, name] = line.split(' ');
  const said = command === '/effort' ? `Set effort level to ${name} (saved as your default for new sessions)`
    : name === 'nowhere-1' ? `Model '${name}' not found` : `Set model to ${name[0].toUpperCase()}${name.slice(1)} 5.5 and saved as your default for new sessions`;
  if (command === '/effort') process.stdout.write('\x1b]9;4;3;\x07\x1b]9;4;0;\x07');
  const file = path.join(os.homedir(), '.claude', 'projects', encodeProjectPath(process.cwd()), `${sessionId}.jsonl`);
  const entry = (content) => JSON.stringify({ type: 'user', sessionId, cwd: process.cwd(), timestamp: new Date().toISOString(), message: { role: 'user', content } }) + '\n';
  if (fs.existsSync(file)) fs.appendFileSync(file, entry(`<command-name>${command}</command-name>`) + entry(`<local-command-stdout>${said}</local-command-stdout>`));
  return said;
}

/** The turn ends at a limit of the plan: the line of Claude Code about it, in the form that names the second. */
function meetLimit(inSeconds) {
  tellStatus('busy');
  remember('limit');
  const file = path.join(os.homedir(), '.claude', 'projects', encodeProjectPath(process.cwd()), `${sessionId}.jsonl`);
  fs.appendFileSync(file, JSON.stringify({
    type: 'assistant', isApiErrorMessage: true, error: 'rate_limit', sessionId, cwd: process.cwd(), timestamp: new Date().toISOString(),
    message: { role: 'assistant', model: '<synthetic>', content: [{ type: 'text', text: `Claude AI usage limit reached|${Math.round(Date.now() / 1000) + inSeconds}` }] },
  }) + '\n');
  setTimeout(() => tellStatus('idle'), 300);
}

/** The file the real program keeps about itself, as cli-status.js reads it. The folder is there when a run wants it. Null takes it away. */
function tellStatus(status, waitingFor, id = sessionId, more = {}) {
  const file = path.join(os.homedir(), '.claude', 'sessions', `${process.pid}.json`);
  if (!status) { fs.rmSync(file, { force: true }); return; }
  if (told && told !== id) since = Date.now();
  told = id;
  fs.writeFileSync(file, JSON.stringify({
    pid: process.pid, sessionId: id, cwd: process.cwd(), kind: 'interactive', startedAt,
    status, statusUpdatedAt: Date.now(), waitingFor, ...(since && { sessionSince: since }), ...more,
  }));
}
