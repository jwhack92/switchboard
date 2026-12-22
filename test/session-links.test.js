'use strict';
// Which session goes on from which (session-links.js), from transcripts of all shapes,
// the notes of the hook and what the app says itself.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createSessionLinks, nearestParts, requestedFile, tokensOfParts } = require('../session-links');

const id = (n) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`;
const [A, B, C, D, E] = [1, 2, 3, 4, 5].map(id);
const at = (n) => new Date(Date.UTC(2026, 11, 1, n)).toISOString();
const asks = (file) => `Main session only; workflow agents and subagents skip this and do only the task in their prompt: read ${file} in full before doing anything else, then continue`;
const says = (type, content, hour, more) => ({ type, timestamp: at(hour), message: { role: type, content }, ...more });
const writes = (file, hour, name = 'Write') => says('assistant', [{ type: 'tool_use', id: 't1', name, input: { file_path: file, content: 'x' } }], hour);

function boot(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-links-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const [projectsDir, notes, handoffsDir] = ['projects', 'notes', 'handoffs'].map((name) => path.join(root, name));
  fs.mkdirSync(path.join(projectsDir, 'p'), { recursive: true });
  fs.mkdirSync(notes);
  fs.mkdirSync(path.join(handoffsDir, 'latest'), { recursive: true });
  const pinned = [];
  const rows = [], gone = [], links = new Map(), meta = new Map(), running = new Set();
  let found = 0;
  const of = (one) => meta.get(one) || meta.set(one, { starred: 0, archived: 0 }).get(one);
  const db = {
    listSessionLinks: () => [...links].map(([sessionId, link]) => ({ sessionId, ...link })),
    putSessionLink: (sessionId, continues, kind) => links.set(sessionId, { continues, kind }),
    copyStar: (from, to) => { if (!of(from).starred || of(to).starred) return false; of(to).starred = 1; return true; },
    copyLabels: (from, to) => { if (of(from).labels && !of(to).labels) of(to).labels = of(from).labels; },
    copyKeepCopy: (from, to) => { if (of(from).keepCopy) of(to).keepCopy = 1; return !!of(from).keepCopy; },
    getAllMeta: () => meta,
  };
  const note = (name, value) => fs.writeFileSync(path.join(notes, name), typeof value === 'string' ? value : JSON.stringify(value));
  const readNote = (one) => { try { return JSON.parse(fs.readFileSync(path.join(notes, one + '.origin.json'), 'utf8')); } catch { return null; } };
  const made = createSessionLinks({
    projectsDir, notesDir: () => notes, handoffsDir, db, sessions: () => rows, gone: () => gone, readNote, isRunning: (one) => running.has(one),
    log: { info() {}, warn: (text) => assert.fail(text) }, found: () => { found++; }, pinned: (one) => pinned.push(one),
  });
  return {
    links: made, pinned, rows, gone, meta, of, running, note, handoffsDir, db,
    /** A transcript, and its row in the index: from hour to hour. */
    session(one, hours, first, entries = [], row = {}) {
      const lines = [says('user', first, hours[0]), ...entries];
      fs.writeFileSync(path.join(projectsDir, 'p', one + '.jsonl'), lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n') + '\n');
      rows.push({ sessionId: one, folder: 'p', projectPath: '/p', created: at(hours[0]), modified: at(hours[1]), firstPrompt: (typeof first === 'string' ? first : first[0].text).slice(0, 120), ...row });
    },
    cleared: (one, from, more) => note(one + '.origin.json', { v: 1, session_id: one, source: 'clear', host_token: id('f'), cleared_from: from, prior: [], ts: 1, ...more }),
    known: () => Object.fromEntries([...links].map(([one, { continues, kind }]) => [one, `${kind} ${continues}`])),
    found: () => found,
  };
}

test('the request to read a handoff is known as it is written now and as it once was, and nothing like it', () => {
  assert.equal(requestedFile(asks('C:/h/one day.md')), 'C:/h/one day.md');
  assert.equal(requestedFile('Read C:/h/one.md in full before doing anything else, then continue'), 'C:/h/one.md');
  for (const text of ['', null, 'read a.md', `${asks('a.md')}, and more`, `Please ${asks('a.md')}`, `x\n${asks('a.md')}`]) assert.equal(requestedFile(text), null, String(text));
});

test('a part that takes the pin over is said to be pinned, so that a copy of it is kept, and no other part is', (t) => {
  const h = boot(t);
  h.links.started(B, { goesOnFrom: A });
  assert.deepEqual(h.pinned, [], 'the one before it has no pin');
  h.of(B).starred = 1;
  h.links.started(C, { goesOnFrom: B });
  h.links.moved(C, D, 'plan');
  assert.deepEqual([h.of(C).starred, h.of(D).starred], [1, 1]);
  assert.deepEqual(h.pinned, [C, D]);
});

test('"Continue in new session" takes the labels and "Keep a copy" along; a fork gets none from here', (t) => {
  const h = boot(t);
  Object.assign(h.of(A), { labels: '["lamp"]', keepCopy: 1 });
  h.links.started(B, { goesOnFrom: A });
  assert.deepEqual([h.of(B).labels, h.of(B).keepCopy], ['["lamp"]', 1]);
  assert.deepEqual(h.pinned, [B], 'and its copy is made');
  h.links.started(C, { forkFrom: B, goesOnFrom: B });
  assert.deepEqual([h.of(C).labels, h.of(C).keepCopy], [undefined, undefined]);
});

test('past sessions: /clear by the note of the hook, a handoff by the note of who wrote it', async (t) => {
  const h = boot(t);
  h.session(A, [1, 2], 'Mend the lamp');
  h.session(B, [3, 4], 'Go on');
  h.session(C, [5, 6], [{ type: 'text', text: asks('C:/h/b.md') }]);
  h.session(D, [7, 8], asks('C:/h/c.md'));
  h.cleared(B, A);
  h.note(B + '.state.json', { handoff_path: 'C:\\h\\b.md', written_at: 5 });
  fs.writeFileSync(path.join(h.handoffsDir, 'latest', 'p.json'), JSON.stringify({ entries: [null, { session_id: C, path: 'C:/h/c.md', written_at: 6 }] }));
  await h.links.look();
  assert.deepEqual(h.known(), { [B]: `clear ${A}`, [C]: `handoff ${B}`, [D]: `handoff ${C}` });
  assert.equal(h.found(), 1, 'the windows are told once');
  await h.links.look();
  assert.equal(h.found(), 1, 'nothing new');
});

test('a handoff that no note names: the transcript with the call that wrote the file, before the new session began', async (t) => {
  const h = boot(t);
  h.session(A, [1, 9], 'Mend the lamp', ['not JSON', 'null', writes('/h/a.md', 2), says('user', [{ type: 'tool_result', content: 'ok' }], 2)]);
  h.session(B, [2, 8], 'Something else', [says('assistant', [{ type: 'text', text: 'I read "Write" and /h/a.md' }], 3), writes('/h/a.md', 7, 'Read')]);
  h.session(C, [4, 5], asks('/h/a.md'));
  h.session(D, [5, 6], asks('/h/never.md'));
  h.session(E, [1, 6], 'Later', [writes('/h/never.md', 6)]);
  await h.links.look();
  assert.deepEqual(h.known(), { [C]: `handoff ${A}`, [D]: 'none null' });
  // It is not looked for again.
  h.note(E + '.state.json', { handoff_path: '/h/never.md' });
  await h.links.look();
  assert.equal(h.known()[D], 'none null');
});

test('one handoff file that is written again and again: the session goes on from the one that wrote it last before', async (t) => {
  const h = boot(t);
  h.session(A, [1, 9], 'First', [writes('/h/HANDOFF.md', 2), says('user', 'more', 9)]); // used longest, and written first
  h.session(B, [1, 5], 'Second', [writes('/h/HANDOFF.md', 4)]);
  h.session(C, [6, 7], asks('/h/HANDOFF.md'));
  h.session(D, [3, 4], asks('/h/HANDOFF.md'));
  await h.links.look();
  assert.deepEqual(h.known(), { [C]: `handoff ${B}`, [D]: `handoff ${A}` });
});

test('a note of a handoff that was written after the session began says nothing about it', async (t) => {
  const h = boot(t);
  const seconds = (hour) => Date.parse(at(hour)) / 1000;
  h.session(A, [1, 3], 'First', [writes('/h/HANDOFF.md', 2)]);
  h.session(B, [1, 8], 'Second', [writes('/h/HANDOFF.md', 7)]);
  h.note(B + '.state.json', { handoff_path: '/h/HANDOFF.md', written_at: seconds(7) });
  h.session(C, [4, 5], asks('/h/HANDOFF.md'));
  h.session(D, [8, 9], asks('/h/HANDOFF.md'));
  await h.links.look();
  assert.deepEqual(h.known(), { [C]: `handoff ${A}`, [D]: `handoff ${B}` });
});

test('with more sessions than are read, one that may have written later leaves it open', async (t) => {
  const h = boot(t);
  h.session(A, [1, 20], 'First', [writes('/h/HANDOFF.md', 2)]);
  for (let n = 10; n < 41; n++) h.session(id(n), [1, 19], 'Other');
  h.session(C, [21, 22], asks('/h/HANDOFF.md'));
  await h.links.look();
  assert.deepEqual(h.known(), { [C]: 'none null' });
});

test('not sure is no link: two that wrote the file, a name alone, a fork, and a copy that does not say it is one', async (t) => {
  const h = boot(t);
  h.session(A, [1, 2], 'Mend the lamp');
  h.session(B, [1, 2], 'Mend the lamp 2');
  for (const one of [A, B]) h.note(one + '.state.json', { handoff_path: '/h/both.md' });
  h.session(C, [3, 4], asks('/h/both.md'));
  h.note(id(9) + '.state.json', { handoff_path: '/h/nine.md' });
  // D was begun with a handoff, and E is a copy of it: the same first message at the same moment.
  h.session(D, [5, 6], asks('/h/nine.md'));
  h.session(E, [5, 7], asks('/h/nine.md'));
  h.session(id(6), [8, 9], asks('/h/nine.md'), [], {});
  fs.writeFileSync(path.join(path.dirname(h.handoffsDir), 'projects', 'p', id(6) + '.jsonl'),
    JSON.stringify(says('user', asks('/h/nine.md'), 8, { forkedFrom: { sessionId: D } })) + '\n');
  await h.links.look();
  assert.deepEqual(h.known(), { [C]: 'none null', [D]: 'none null', [E]: 'none null', [id(6)]: 'none null' });
  assert.equal(h.found(), 0);
});

test('notes that say nothing, or are damaged, are passed over', async (t) => {
  const h = boot(t);
  for (const n of [1, 2, 3, 4, 5]) h.session(id(n), [n, n + 1], 'Words');
  h.note(A + '.origin.json', '{"half');
  h.cleared(B, null);
  h.cleared(C, C);
  h.cleared(D, '../../x');
  h.cleared(E, A, { session_id: B });
  h.note('x.origin.json', {});
  h.note(B + '.state.json', '[]');
  await h.links.look();
  assert.deepEqual(h.known(), {});
});

test('the terminal moves on: /clear, two of them right after each other, a plan, and a fork, which is a branch', (t) => {
  const h = boot(t);
  h.of(A).starred = 1;
  h.links.moved(A, B, 'clear');
  assert.deepEqual(h.known(), { [B]: `clear ${A}` });
  assert.equal(h.of(B).starred, 1, 'the pin is taken over');
  // The app saw only the second: D was cleared from C, and C from B.
  h.cleared(D, C);
  h.cleared(C, B);
  h.links.moved(B, D, 'clear');
  h.links.moved(D, E, 'plan-accept');
  h.links.moved(E, id(6), 'fork');
  assert.deepEqual(h.known(), { [B]: `clear ${A}`, [D]: `clear ${C}`, [C]: `clear ${B}`, [E]: `plan ${D}`, [id(6)]: 'fork null' });
  // Two notes that name each other end it.
  h.cleared(id(7), id(8));
  h.cleared(id(8), id(7));
  h.links.moved(E, id(7), 'clear');
  assert.equal(h.known()[id(7)], `clear ${id(8)}`);
});

test('the app starts one: Continue is a link, a fork is told apart for good, any other start says nothing', async (t) => {
  const h = boot(t);
  h.links.started(B, { goesOnFrom: A });
  h.links.started(C, { forkFrom: B, goesOnFrom: A });
  h.links.started(D, { model: 'm' });
  h.links.started(E, null);
  h.links.started(E, { goesOnFrom: 'C:/x' });
  assert.deepEqual(h.known(), { [B]: `handoff ${A}`, [C]: 'fork null' });
  // The first message of the fork is that of B.
  h.session(C, [1, 2], asks('/h/a.md'));
  h.note(A + '.state.json', { handoff_path: '/h/a.md' });
  await h.links.look();
  assert.equal(h.known()[C], 'fork null');
});

test('a handoff that was pasted into a new session is found when its transcript comes', async (t) => {
  const h = boot(t);
  const rowOf = (one) => h.rows.find((row) => row.sessionId === one) || null;
  h.links.listsRead(true); // no sessions yet: not the look of this start
  h.session(A, [1, 2], 'Words');
  h.note(A + '.state.json', { handoff_path: '/h/a.md' });
  h.links.listsRead(true);
  await h.links.look();
  h.links.changed(new Set([B]), rowOf); // there is a file, and no conversation in it
  h.session(B, [3, 4], asks('/h/a.md'));
  h.links.changed(new Set([A, B]), rowOf);
  await h.links.look();
  assert.deepEqual(h.known(), { [B]: `handoff ${A}` });
});

test('the nearest part that is there: over a gap, past one that is hidden, and out of a loop', () => {
  const link = (sessionId, continues, kind = 'clear') => ({ sessionId, continues, kind });
  const near = (links, there) => Object.fromEntries(nearestParts(links, (one) => there.includes(one)));
  assert.deepEqual(near([link('b', 'a'), link('c', 'b', 'handoff'), link('f', null, 'fork')], ['a', 'c', 'f']), { c: { id: 'a', kind: 'handoff', gap: true } });
  assert.deepEqual(near([link('b', 'a')], ['a', 'b']), { b: { id: 'a', kind: 'clear', gap: false } });
  assert.deepEqual(near([link('b', 'gone')], ['b']), {});
  assert.deepEqual(near([link('c', 'x'), link('x', 'y'), link('y', 'x')], ['c']), {}, 'a loop of parts that are gone');
  assert.deepEqual(near([link('c', 'x'), link('x', 'c')], ['c']), {}, 'back to itself');
});

test('archive and pin: of the newest part they are for all before it, and a part that runs stays', (t) => {
  const h = boot(t);
  for (const n of [1, 2, 3, 4]) h.session(id(n), [n, n + 1], 'Words');
  h.links.moved(A, B, 'clear');
  h.links.moved(B, C, 'clear');
  h.of(A).archived = 1; // put away before
  h.running.add(D);
  assert.deepEqual(h.links.archiveWith(C, true), [B]);
  for (const one of [B, C]) h.of(one).archived = 1;
  assert.deepEqual(h.links.archiveWith(C, false), [B], 'Undo brings back what went with it, and not A');
  for (const one of [B, C]) h.of(one).archived = 0;
  assert.deepEqual(h.links.archiveWith(B, true), [], 'an earlier part is only itself');
  h.running.add(B);
  assert.deepEqual(h.links.archiveWith(C, true), []);
  h.of(A).starred = 1;
  assert.deepEqual(h.links.pinnedBehind(C), [A]);
  assert.deepEqual(h.links.pinnedBehind(D), []);
});

test('a part of which only the copy is left is archived, and loses its pin, with the work it is part of', (t) => {
  const h = boot(t);
  for (const n of [1, 2]) h.session(id(n), [n, n + 1], 'Words');
  h.links.moved(A, B, 'clear');
  h.of(A).starred = 1;
  h.gone.push({ ...h.rows.shift(), onlyCopy: true });
  assert.deepEqual(h.links.pinnedBehind(B), [A]);
  assert.deepEqual(h.links.archiveWith(B, true), [A]);
  for (const one of [A, B]) h.of(one).archived = 1;
  assert.deepEqual(h.links.archiveWith(B, false), [A]);
});

test('what stands behind a row is all before it, and nothing for an earlier part', (t) => {
  const h = boot(t);
  for (const n of [1, 2, 3]) h.session(id(n), [n, n + 1], 'Words');
  h.links.moved(A, B, 'clear');
  h.links.moved(B, C, 'clear');
  assert.deepEqual([C, B, A].map((one) => h.links.partsBehind(one)), [[A, B], [], []]);
});

test('of a deleted session nothing is kept: what was archived with it is worked out anew when it comes back', (t) => {
  const h = boot(t);
  for (const n of [1, 2]) h.session(id(n), [n, n + 1], 'Words');
  h.links.moved(A, B, 'clear');
  h.of(A).archived = 1; // put away before
  assert.deepEqual(h.links.archiveWith(B, true), []);
  h.links.changed(new Set([B]), () => null); // its transcript went
  assert.deepEqual(h.links.archiveWith(B, false), [A]);
});

test('archive leaves alone what has a row of its own in the list, and Undo brings back only what went', (t) => {
  const h = boot(t);
  for (const n of [1, 2, 3]) h.session(id(n), [n, n + 1], 'Words');
  h.links.moved(A, B, 'clear');
  h.links.moved(B, C, 'clear');
  assert.deepEqual(h.links.archiveWith(C, true, [A, 'x']), [B]);
  for (const one of [B, C]) h.of(one).archived = 1;
  assert.deepEqual(h.links.archiveWith(C, false), [B]);
  for (const one of [B, C]) h.of(one).archived = 0;
  assert.deepEqual(h.links.archiveWith(C, true, 'no list'), [A, B]);
});

test('the tokens of 250 parts are asked for in pieces, and all of them counted; without one piece there is no sum', async () => {
  const ids = Array.from({ length: 250 }, (_, n) => id(n));
  const asked = [];
  const ask = async ({ sessionIds }) => { const some = sessionIds.split(','); asked.push(some.length); return { weighted: Object.fromEntries(some.map((one) => [one, 2])) }; };
  assert.equal(Object.keys(await tokensOfParts(ids, ask)).length, 250);
  assert.deepEqual(asked, [100, 100, 50]);
  assert.equal(await tokensOfParts(ids, async ({ sessionIds }) => (sessionIds.includes(id(249)) ? { error: 'busy' } : { weighted: {} })), null);
  assert.equal(await tokensOfParts('x', ask), null);
});

test('after close() nothing is written any more', async (t) => {
  const h = boot(t);
  h.session(A, [1, 2], 'Words');
  h.session(B, [3, 4], 'Words');
  h.cleared(B, A);
  const look = h.links.look();
  h.links.close();
  await look;
  await h.links.look();
  assert.deepEqual([h.known(), h.found()], [{}, 0]);
});
