'use strict';
// test-support/orders-claude.js: the claude of test-support/orders-world.js, in its terminal. It has a prompt
// that shows what is typed, turns that begin and end, questions, a list of what was typed during a turn, and
// /clear. Each piece it prints has a number, so a text that is lost or doubled is seen. It never runs anything.
//
//   program.pty          what main gets of node-pty
//   program.received     { id, text }: each message it was sent, with the conversation it went to
//   program.answers      how often something went into an open question
//   screenIn(text)       the screen, as rows, that the text of its terminal ends with

const RULE = '─'.repeat(60);
const FOLDER = '-orders-proj';
const PASTE = /^\x1b\[200~([^]*)\x1b\[201~$/;
const MARK = /\x1b\]777;([^\x07]*)\x07/g;

const SCREENS = {
  idle: (box) => ({ rows: ['● done', '', RULE, `❯ ${box}`, RULE, '  status'], cursorY: 3 }),
  working: (box) => ({ rows: ['✻ Brewing… (4s · esc to interrupt)', '', RULE, `❯ ${box}`, RULE, '  status'], cursorY: 3 }),
  question: () => ({ rows: ['● Bash', RULE, ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No', '', ' Enter to confirm · Esc to cancel'], cursorY: 3 }),
  ended: () => ({ rows: [''], cursorY: 0 }),
};

function screenIn(text) {
  const at = text.lastIndexOf('\x1b]777;');
  if (at < 0) return SCREENS.ended();
  const { state, box } = JSON.parse(decodeURIComponent(text.slice(at + 6, text.indexOf('\x07', at))));
  return SCREENS[state](box);
}

/** The numbers of the pieces in a text, in their order. */
const piecesIn = (text) => [...text.matchAll(/#(\d+);/g)].map(([, n]) => Number(n));

function createProgram({ world, no, post }) {
  const onData = [];
  const onExit = [];
  const unwritten = new Set(); // transcripts that it is still to write
  const ends = new Map(); // conversation -> how its last turn ended
  const program = { no, ids: [], received: [], answers: 0, stopped: 0, state: 'idle', box: '', queue: [], printed: 0, isOver: false };

  const say = (text) => post(`o${no}`, ['prints', text], () => { for (const fn of onData) fn(text); });
  const draw = (before = '') => say(`${before}#${++program.printed};\x1b]777;${encodeURIComponent(JSON.stringify({ state: program.state, box: program.box }))}\x07`);
  const title = (isBusy) => `\x1b]0;${isBusy ? '⠐' : '✳'} work\x07`;
  const idNow = () => program.ids.at(-1);

  function begin() { program.state = 'working'; draw(title(true)); }
  program.endTurn = (end = 'done') => {
    if (program.isOver || program.state !== 'working') return;
    ends.set(idNow(), { end, text: '', atMs: world.now() });
    program.state = 'idle';
    if (program.queue.length) { program.queue.shift(); begin(); } else draw(title(false));
  };
  /** The user typed something that the app has no part in, or a timer of its own woke it. */
  program.works = () => { if (!program.isOver && program.state === 'idle' && !program.box) begin(); };
  program.ask = () => {
    if (program.isOver || program.state !== 'working') return;
    program.state = 'question';
    draw(title(false));
    say('\x1b]9;Claude needs your permission to use Bash\x07');
  };
  /** The user says yes to what it asks. */
  program.answer = () => { if (!program.isOver && program.state === 'question') begin(); };
  program.print = () => { if (!program.isOver) draw(); };
  program.lastTurn = (id) => ends.get(id) || null;

  /** Another conversation in this terminal. The status file and the new transcript are told of by watches, each in its own time. */
  function goesTo(id, head) {
    const from = idNow();
    program.ids.push(id);
    const at = world.now();
    const session = () => [...world.main.activeSessions.values()].find((one) => one.pty === program.pty);
    post(`f${no}`, ['the status file says', id], () => { if (session()) world.main.sessionTransitions.followProgram(session(), id, at); });
    if (head) {
      const writes = () => { if (unwritten.delete(writes)) world.writes(id, head(from), at); };
      unwritten.add(writes);
      post(`f${no}`, ['a transcript is written', id], writes);
    }
    post(`f${no}`, ['the watch reports'], () => { world.main.sessionTransitions.detectSessionTransitions(FOLDER); world.main.changed('sessions'); });
  }
  program.clear = () => { if (!program.isOver && program.state === 'idle') { program.box = ''; goesTo(world.newId(), () => ({})); draw(); } };
  program.fork = () => { if (!program.isOver && program.state === 'idle') { goesTo(world.newId(), (from) => ({ forkedFrom: { sessionId: from } })); draw(); } };
  program.resume = (id) => { if (!program.isOver && program.state === 'idle' && id !== idNow()) { program.hasResumed = true; goesTo(id, null); draw(); } };

  function submit() {
    const text = program.box;
    program.box = '';
    if (!text.trim()) { draw(); return; }
    program.received.push({ id: idNow(), text });
    if (text === '/clear' && program.state === 'idle') { program.clear(); return; }
    if (program.state === 'working') { program.queue.push(text); draw(); } else begin();
  }

  function takes(data) {
    if (program.isOver) return;
    if (program.state === 'question') {
      const isEsc = data === '\x1b';
      if (!isEsc && data !== '\r' && data !== '1') { program.answers++; return; }
      if (isEsc) { program.stopped++; ends.set(idNow(), { end: 'stopped', text: '', atMs: world.now() }); program.state = 'idle'; draw(title(false)); } else begin();
      return;
    }
    if (data === '\r') { submit(); return; }
    if (data === '\x1b') {
      if (program.state !== 'working') return;
      program.stopped++;
      ends.set(idNow(), { end: 'stopped', text: '', atMs: world.now() });
      program.state = 'idle';
      draw(title(false));
      return;
    }
    if (data === '\x15') { program.box = ''; draw(); return; }
    program.box += PASTE.exec(data)?.[1] ?? data;
    draw();
  }

  program.end = (exitCode = 0, signal = 0) => {
    if (program.isOver) return;
    for (const writes of [...unwritten]) writes(); // it does that itself: nothing is written once it has ended
    program.isOver = true;
    program.state = 'ended';
    post(`o${no}`, ['ends', exitCode], () => { for (const fn of onExit) fn({ exitCode, signal }); });
  };
  program.pty = {
    pid: 4000 + no, cols: 80, rows: 24, onData: (fn) => { onData.push(fn); }, onExit: (fn) => { onExit.push(fn); }, on() {},
    write(data) {
      const isAsked = [...world.main.activeSessions.values()].find((one) => one.pty === program.pty)?.sig?.needsYou;
      if (isAsked) world.intoKnownQuestion.push(data);
      post(`i${no}`, ['types', data], () => takes(data));
    },
    resize(cols, rows) { Object.assign(program.pty, { cols, rows }); },
    kill: () => post(`i${no}`, ['is killed'], () => program.end(0, 1)),
  };
  program.start = (id) => { program.ids.push(id); draw(title(false)); };
  return program;
}

module.exports = { createProgram, screenIn, piecesIn };
