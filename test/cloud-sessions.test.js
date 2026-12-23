'use strict';
// Cloud sessions of Claude Code: which text is the id of one (public/cloud-link.js), what is
// kept and started for one (cloud-sessions.js), and what the index takes out of a transcript.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const CloudLink = require('../public/cloud-link');
const { planCloud, createCloudSessions } = require('../cloud-sessions');
const transitions = require('../session-transitions');
const claude = require('../harnesses/claude');

const ID = 'session_01HJKLMNOPQRSTUVWXYZ';
const OTHER = 'session_01ZZZZZZZZZZZZZZZZZZ';
const at = (id) => `https://claude.ai/code/${id}`;
const UUID = '11111111-1111-4111-8111-111111111111';
const REAL = '22222222-2222-4222-8222-222222222222';
const NEXT = '33333333-3333-4333-8333-333333333333';

test('a link is taken with or without https and what is behind "?", or as the bare id', () => {
  for (const typed of [ID, at(ID), `  ${at(ID)}?from=cli&m=0 `, `claude.ai/code/${ID}`]) assert.equal(CloudLink.idTyped(typed), ID, typed);
  for (const typed of ['', null, 7, 'session_', 'session_a/../../b', `${ID} --resume`, `${ID}\n--x`, 'cse_01HJKLMNOPQRSTUV', '--help', `http://claude.ai/code/${ID}`,
    `https://claude.ai.evil.example/code/${ID}`, `https://claude.ai@evil.example/code/${ID}`, `https://claude.ai/code/../${ID}`, `https://claude.ai/code/${ID}/x`, `javascript:${ID}`, `session_${'a'.repeat(101)}`]) assert.equal(CloudLink.idTyped(typed), null, String(typed));
  assert.equal(CloudLink.addressFor(ID), at(ID));
  assert.equal(CloudLink.addressFor('x'), null);
});

test('the address is found in what the program prints, whole and through its colors, but not in the text it was given', () => {
  for (const printed of [`Session ID: ${ID}\r\n`, `View: ${at(ID)}?from=cli&m=0\r\n`, `Resume with: claude --teleport ${ID}\r\n`,
    `\x1b[2mSession ID:\x1b[1C\x1b[36m${ID}\x1b[39m\r\n`, `\x1b]8;;${at(ID)}\x07open\x1b]8;;\x07`]) assert.equal(CloudLink.idPrinted(printed), ID, JSON.stringify(printed));
  assert.equal(CloudLink.idPrinted(`View: ${at(ID)}`), null, 'it may go on');
  assert.equal(CloudLink.idPrinted(`the word ${ID} in a sentence\n`), null);
  assert.equal(CloudLink.idPrinted(`> look at ${at(OTHER)}\nView: ${at(ID)}\n`, `look at ${at(OTHER)}`), ID);
});

const result = (toolUseResult, more) => ({ type: 'user', sessionId: UUID, toolUseResult, ...more });

test('a transcript reports one by a tool or by the command, never by a text that holds a link', () => {
  const reports = [
    { status: 'remote_launched', sessionUrl: at(ID) },
    { stdout: `Created cloud session: Fix it\nView: ${at(ID)}?from=cli\nResume with: claude --teleport ${ID}` },
    { stdout: `Sent to cloud session.\nSession ID: ${ID}\nView: ${at(ID)}?from=cli&m=0` },
    { stdout: JSON.stringify({ ok: true, session_id: ID, url: at(ID) }) },
  ];
  for (const one of reports) assert.equal(CloudLink.idReported(result(one)), ID, JSON.stringify(one));
  for (const one of [
    { type: 'user', message: { content: `see ${at(ID)}` } },
    { type: 'assistant', message: { content: [{ type: 'text', text: `View: ${at(ID)}` }] }, toolUseResult: reports[0] },
    { type: 'system', subtype: 'bridge_status', url: at(ID) }, // Remote Control: a session of this computer
    result({ stdout: `notes.md: View: ${at(ID)}\n` }), result({ file: { content: at(ID) } }), result(`View: ${at(ID)}`), result(null),
    result({ sessionUrl: `https://evil.example/code/${ID}` }), result({ stdout: JSON.stringify({ ok: false, session_id: ID, error: 'x' }) }),
    result({ stdout: JSON.stringify({ ok: true, session_id: ID, url: at(OTHER) }) }), null,
  ]) assert.equal(CloudLink.idReported(one), null, JSON.stringify(one));
  assert.equal(CloudLink.withLine(null, result(reports[0], { sessionId: REAL }), UUID), null, 'a line copied by a fork');
  let kept = null;
  for (const id of [ID, OTHER, ID]) kept = CloudLink.withLine(kept, result({ sessionUrl: at(id) }), UUID);
  assert.deepEqual(CloudLink.idsOf(kept), [OTHER, ID]);
  assert.deepEqual([CloudLink.idsOf('{'), CloudLink.idsOf('["x", 1]'), CloudLink.idsOf(null)], [[], [], []]);
});

test('the index keeps them, also when it goes on reading where it was', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cloud-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const file = path.join(dir, `${UUID}.jsonl`);
  const lines = (...entries) => entries.map((entry) => `${JSON.stringify(entry)}\n`).join('');
  fs.writeFileSync(file, lines({ type: 'user', sessionId: UUID, message: { content: 'start' }, timestamp: '2026-12-22T10:00:00Z' }, result({ sessionUrl: at(ID) }, { message: { content: [] } })));
  const first = claude.readSessionFile(file, 'f', '/p');
  assert.deepEqual(CloudLink.idsOf(first.cloud), [ID]);
  fs.appendFileSync(file, lines(result({ sessionUrl: at(OTHER) }, { message: { content: [] } })));
  const next = claude.readSessionFile(file, 'f', '/p', first);
  assert.ok(next.bytesRead < fs.statSync(file).size + 4096 && next.indexedBytes > first.indexedBytes);
  assert.deepEqual(CloudLink.idsOf(next.cloud), [ID, OTHER]);
});

test('what is started: a text, an id, a copy; and nothing for any other word', () => {
  assert.deepEqual(planCloud({ start: ' Fix the lamp\nand the door ' }).args, ['--cloud', 'Fix the lamp\nand the door']);
  assert.deepEqual(planCloud({ start: '--help' }).args, ['--cloud', ' --help'], 'no option of the program');
  assert.deepEqual([planCloud({ attach: ID }).args, planCloud({ attach: ID }).plain], [['--cloud', ID], true]);
  assert.deepEqual([planCloud({ takeOver: ID }).args, planCloud({ takeOver: ID }).plain], [['--teleport', ID], false]);
  for (const cloud of [{ start: '  ' }, { start: 5 }, { start: ID }, { start: at(ID) }, { start: 'cse_1' }, { start: 'x'.repeat(20001) }, { attach: '--help' }, { attach: `${ID} x` }, { takeOver: at(ID) }, {}, true, null]) {
    const plan = planCloud(cloud);
    assert.ok(plan.error && !plan.args, JSON.stringify(cloud)?.slice(0, 60));
    assert.ok(!plan.error.includes(ID));
  }
});

function store({ reports = [], stored = null, names = {}, terminals = {} } = {}) {
  const h = { stored, reports, opened: [], changes: 0, clock: 1000, followed: [], there: new Set() };
  h.cloud = createCloudSessions({
    db: { getSetting: () => (h.stored ? structuredClone(h.stored) : null), setSetting: (_key, value) => { h.stored = structuredClone(value); }, listCloudReports: () => h.reports, getMeta: (id) => names[id] },
    openExternal: async (address) => { if (h.broken) throw new Error(address); await h.slow; h.opened.push(address); },
    changed: () => { h.changes++; }, now: () => ++h.clock, terminalOf: (id) => terminals[id] || null,
    hasTranscript: (id) => h.there.has(id), follow: (_session, from, to) => h.followed.push([from, to]),
  });
  h.ids = () => h.cloud.list().map((one) => one.id);
  return h;
}

test('the list has the added ones and those of the transcripts; a removed one stays away until it is wanted again', () => {
  const h = store({ reports: [{ sessionId: UUID, projectPath: '/p', modified: '1970-01-01T00:00:00.500Z', summary: 'First words', cloud: JSON.stringify([ID]) }], names: { [UUID]: { name: 'Typed\u0007 name' } } });
  assert.deepEqual(h.cloud.list(), [{ id: ID, name: 'Typed name', folder: '/p', from: 'linked', addedAt: 500, lookedAt: null, address: at(ID) }]);
  assert.match(h.cloud.add('https://evil.example/x', '', null).error, /not the link/);
  assert.deepEqual(h.cloud.add(at(OTHER), 'Door\nsecond line', '/q'), { ok: true, id: OTHER, there: false });
  assert.deepEqual(h.cloud.list().map(({ id, name, folder }) => [id, name, folder]), [[OTHER, 'Door', '/q'], [ID, 'Typed name', '/p']]);
  for (const id of [ID, OTHER]) assert.equal(h.cloud.remove(id), true);
  assert.deepEqual(h.ids(), []);
  assert.equal(h.cloud.remove(ID), false);
  assert.equal(h.cloud.putBack(OTHER), true);
  assert.equal(h.cloud.putBack(ID), true);
  assert.equal(h.cloud.putBack(ID), false);
  assert.deepEqual(h.cloud.list().map((one) => [one.id, one.from, one.name]), [[OTHER, 'added', 'Door'], [ID, 'linked', 'Typed name']]);
  h.cloud.remove(ID);
  h.cloud.add(ID, '', null);
  assert.deepEqual(h.ids().sort(), [ID, OTHER].sort());
  assert.ok(h.changes >= 6);
});

test('the list says which terminal is attached to one', () => {
  const h = store({ terminals: { [ID]: UUID } });
  for (const id of [ID, OTHER]) h.cloud.add(id, '', null);
  assert.deepEqual(h.cloud.list().map((one) => [one.id, one.terminal]), [[OTHER, undefined], [ID, UUID]]);
});

test('only one of the list is opened, and a failure tells nobody the address', async () => {
  const h = store();
  assert.equal(await h.cloud.open(ID), false);
  h.cloud.add(ID, '', null);
  h.broken = true;
  assert.equal(await h.cloud.open(ID), false);
  assert.equal(h.cloud.list()[0].lookedAt, null);
  h.broken = false;
  assert.equal(await h.cloud.open(ID), true);
  assert.deepEqual(h.opened, [at(ID)]);
  assert.ok(h.cloud.list()[0].lookedAt);
});

test('one removed while the browser opens stays removed', async () => {
  const h = store();
  h.cloud.add(ID, '', null);
  h.slow = new Promise((resolve) => { h.browserOpens = resolve; });
  const opening = h.cloud.open(ID);
  h.cloud.remove(ID);
  h.browserOpens();
  assert.equal(await opening, true);
  assert.deepEqual(h.ids(), []);
});

test('one that was added again is not overwritten by the Undo of another window', () => {
  const h = store();
  h.cloud.add(ID, 'Old', '/old');
  h.cloud.remove(ID);
  h.cloud.add(ID, 'New', '/new');
  assert.equal(h.cloud.putBack(ID), false);
  assert.deepEqual(h.cloud.list().map((one) => [one.name, one.folder]), [['New', '/new']]);
});

test('a name cannot turn the text around it, and is not cut in the middle of a character', () => {
  const h = store();
  h.cloud.add(ID, `\u202egpj.exe\u2066 \u200fdoor ${'\u{1f600}'.repeat(200)}`, null);
  const [{ name }] = h.cloud.list();
  assert.match(name, /^gpj\.exe door \u{1f600}+$/u);
  assert.ok(name.isWellFormed() && name.length <= 120);
  h.cloud.add(OTHER, 'x'.repeat(10000), null);
  assert.equal(h.cloud.list()[0].name.length, 120);
  const title = CloudLink.titleOf({ start: `\u202eab\u0007c ${'\u{1f600}'.repeat(200)}\nmore` });
  assert.match(title, /^Cloud: ab c \u{1f600}+$/u);
  assert.ok(title.isWellFormed());
  assert.equal(CloudLink.titleOf({ start: '\u202e' }), 'Cloud session');
});

test('what is stored is read whatever it is', () => {
  for (const stored of [undefined, 'x', { v: 2, list: [{ id: ID }] }, { v: 1, list: 'x' }, { v: 1, list: [null, { id: '../x' }] }]) assert.deepEqual(store({ stored }).cloud.list(), []);
  const [one, other] = store({ stored: { v: 1, list: [{ id: ID, name: 7, folder: 7, from: 'x', lookedAt: 'x' }, { id: ID }, { id: OTHER, lookedAt: 9e15 }] } }).cloud.list();
  assert.equal(other.lookedAt, null, 'no date: the page could not show it, nor any of the others');
  assert.deepEqual(one, { id: ID, name: '', folder: null, from: 'added', addedAt: null, lookedAt: null, address: at(ID) });
});

test('a new one is kept once its address is printed, in pieces or at the end, and what comes later is the conversation', () => {
  const h = store();
  const session = { cloud: planCloud({ start: `Mend the net\nlike ${at(OTHER)}` }).cloud, projectPath: '/p' };
  h.cloud.began(session, UUID);
  assert.deepEqual(h.ids(), []);
  for (const piece of [`> like ${at(OTHER)}\r\nCreated cloud session: Net\r\nSession ID: session_01HJKL`, 'MNOPQRSTUVWXYZ', '\r\n', `View: ${at('session_01YYYYYYYYYYYYYYYY')}\r\n`]) h.cloud.printed(session, piece);
  assert.deepEqual(h.cloud.list().map(({ id, name, folder, from }) => [id, name, folder, from]), [[ID, 'Mend the net', '/p', 'started']]);
  const short = { cloud: { start: 'x' }, projectPath: '/p' };
  h.cloud.began(short, UUID);
  h.cloud.printed(short, `View: ${at(OTHER)}`);
  assert.equal(h.ids().length, 1);
  h.cloud.ended(short);
  assert.equal(h.ids().length, 2);
  const failed = { cloud: { start: 'x' }, projectPath: '/p' };
  h.cloud.began(failed, UUID);
  h.cloud.printed(failed, 'x'.repeat(70000));
  h.cloud.printed(failed, `\nView: ${at('session_01YYYYYYYYYYYYYYYY')}\n`);
  h.cloud.ended(failed);
  assert.equal(h.ids().length, 2);
});

test('attaching notes when it was looked at and keeps what was known', () => {
  const h = store();
  h.cloud.add(ID, 'Net', null);
  const session = { cloud: { attach: ID }, projectPath: '/p' };
  h.cloud.began(session, UUID);
  assert.equal(session.cloud.name, 'Net');
  const [one] = h.cloud.list();
  assert.deepEqual([one.name, one.folder, one.from], ['Net', '/p', 'added']);
  assert.ok(one.lookedAt);
});

test('a database that refuses does not reach the terminal', () => {
  const h = store();
  const refuses = () => { throw new Error('disk full'); };
  const cloud = createCloudSessions({ db: { getSetting: refuses, setSetting: refuses, listCloudReports: refuses, getMeta: refuses }, openExternal() {}, changed() {} });
  const attached = { cloud: { attach: ID }, projectPath: '/p' }, started = { cloud: { start: 'x' }, projectPath: '/p' };
  cloud.began(attached, UUID);
  cloud.began(started, UUID);
  cloud.printed(started, `View: ${at(ID)}\n`);
  assert.equal(started.cloudPrinted, null);
  assert.deepEqual(h.ids(), []);
});

test('a session taken over gets the id its program says, until it has a conversation', () => {
  const h = store();
  const session = { cloud: { takeOver: ID }, projectPath: '/p' };
  h.cloud.began(session, UUID);
  h.cloud.idSaid(UUID, session, UUID);
  h.cloud.idSaid(UUID, session, '../../x');
  assert.deepEqual(h.followed, []);
  h.cloud.idSaid(UUID, session, REAL);
  h.cloud.idSaid(REAL, session, NEXT); // teleport may take a second one
  assert.deepEqual(h.followed, [[UUID, REAL], [REAL, NEXT]]);
  h.there.add(NEXT);
  h.cloud.idSaid(NEXT, session, REAL); // a /clear: not ours to follow
  h.there.clear();
  h.cloud.idSaid(NEXT, session, REAL);
  assert.equal(h.followed.length, 2);
  h.cloud.idSaid(UUID, {}, REAL); // any other session
  assert.equal(h.followed.length, 2);
});

test('the terminal of a session taken over moves to that id, and goes on from no other session', () => {
  const session = { projectFolder: 'f', knownJsonlFiles: new Set() };
  const activeSessions = new Map([[UUID, session]]);
  const linked = [], sent = [], along = [];
  const copies = Object.fromEntries(['copyStar', 'copyKeepCopy', 'copyLabels', 'rekeySets'].map((name) => [name, (...ids) => along.push([name, ...ids])]));
  const log = { info() {}, warn() {}, debug() {}, error() {} };
  transitions.init({ PROJECTS_DIR: path.join(os.tmpdir(), 'none-here'), activeSessions, log, rekeyMcpServer() {}, ...copies, linkParts: (...args) => linked.push(args), sendToOwner: (...args) => sent.push(args) });
  assert.equal(transitions.followTeleport(session, UUID, REAL), true);
  assert.deepEqual([...activeSessions.keys()], [REAL]);
  assert.deepEqual(sent, [[REAL, 'session-forked', UUID, REAL]]);
  assert.deepEqual(linked, []);
  assert.deepEqual(along.map(([name]) => name).sort(), ['copyKeepCopy', 'copyLabels', 'copyStar', 'rekeySets'], 'what the user gave its row while it was taken over');
  assert.ok(along.every(([, from, to]) => from === UUID && to === REAL));
  activeSessions.set(NEXT, {});
  assert.equal(transitions.followTeleport(session, REAL, NEXT), false, 'another terminal has it');
  assert.equal(transitions.followTeleport({}, REAL, UUID), false);
});
