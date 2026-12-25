'use strict';
// session-model.js: the model and the effort in use, from a transcript on the disk.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { cut, load } = require('../test-support/source-cut');
const { createSessionModel, readUse, readAnswerSince, MAX_BYTES } = require('../session-model');

const at = (s) => new Date(1e12 + s * 1000).toISOString();
const answer = (s, model, more) => JSON.stringify({ type: 'assistant', timestamp: at(s), message: { role: 'assistant', model, content: [] }, ...more });
const said = (s, text) => JSON.stringify({ type: 'user', timestamp: at(s), message: { role: 'user', content: `<local-command-stdout>${text}</local-command-stdout>` } });
const HIGH = 'Set effort level to high (saved)';

function place(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'session-model-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'p'));
  const file = path.join(dir, 'p', 'a.jsonl');
  return { dir, file, write: (...lines) => fs.writeFileSync(file, lines.join('\n') + '\n'), add: (...lines) => fs.appendFileSync(file, lines.join('\n') + '\n') };
}
const use = async (...args) => { const { upTo, modelAt, effortAt, ...rest } = await readUse(...args); return rest; };

test('the last answer names the model, not an agent and not a made up one', async (t) => {
  const p = place(t);
  p.write(answer(1, 'claude-sonnet-5'), answer(2, 'claude-opus-5-5'), answer(3, '<synthetic>'), answer(4, 'claude-haiku-4-5', { isSidechain: true }), '{"type":"assistant", cut');
  assert.deepEqual(await use(p.file, 0), { model: 'claude-opus-5-5', set: '', effort: '' });
});

test('/model counts until the next answer, /effort only since the program was started', async (t) => {
  const p = place(t);
  p.write(answer(1, 'claude-sonnet-5'), said(1, 'Set model to Opus 5.5'), said(2, HIGH));
  assert.deepEqual(await use(p.file, 0), { model: 'claude-sonnet-5', set: 'Opus 5.5', effort: 'high' });
  assert.deepEqual(await use(p.file, 1e12 + 2500), { model: 'claude-sonnet-5', set: 'Opus 5.5', effort: '' });
  p.add(answer(4, 'claude-opus-5-5'));
  assert.equal((await use(p.file, 0)).set, '');
});

test('each model has an effort of its own: after /model only the one it names is known', async (t) => {
  const p = place(t);
  p.write(said(1, HIGH), said(2, 'Set model to Opus 5.5 with max effort'));
  assert.deepEqual(await use(p.file, 0), { model: null, set: 'Opus 5.5', effort: 'max' });
  p.add(said(3, 'Kept model as Opus 5.5'));
  assert.equal((await use(p.file, 0)).effort, 'max');
  p.add(said(4, 'Set model to Haiku 5.5 and saved as your default for new sessions'));
  assert.deepEqual(await use(p.file, 0), { model: null, set: 'Haiku 5.5', effort: null });
});

test('a model whose name cannot be typed is shown, not the one before it', async (t) => {
  const p = place(t);
  p.write(answer(1, 'claude-sonnet-5'), answer(2, 'anthropic/claude-opus-5:0'));
  assert.equal((await use(p.file, 0)).model, 'anthropic/claude-opus-5:0');
});

test('what a user writes about it is no answer', async (t) => {
  const p = place(t);
  p.write(answer(1, 'claude-sonnet-5'), JSON.stringify({ type: 'user', timestamp: at(2), message: { content: 'see <local-command-stdout>Set model to Evil</local-command-stdout>' } }));
  assert.equal((await use(p.file, 0)).set, '');
});

test('only what is new is read the next time', async (t) => {
  const p = place(t);
  p.write(said(1, HIGH), answer(2, 'claude-sonnet-5'));
  const first = await readUse(p.file, 0);
  // What was read is spoiled on the disk: whoever reads it again sees no effort.
  const old = fs.readFileSync(p.file, 'utf8');
  fs.writeFileSync(p.file, 'x'.repeat(old.length - 1) + '\n');
  p.add(said(3, 'Set model to Opus 5.5'));
  assert.deepEqual(await use(p.file, 0, first), { model: 'claude-sonnet-5', set: 'Opus 5.5', effort: null });
  p.write('x'.repeat(old.length - 1), answer(4, 'claude-opus-5-5'));
  assert.deepEqual(await use(p.file, 0, first), { model: 'claude-opus-5-5', set: '', effort: 'high' });
});

test('a long transcript is not read whole, and then the effort is not known', async (t) => {
  const p = place(t);
  const filler = JSON.stringify({ type: 'user', timestamp: at(2), message: { content: 'x'.repeat(100000) } });
  p.write(said(1, HIGH), ...Array.from({ length: Math.ceil(MAX_BYTES / 100000) + 2 }, () => filler), answer(3, 'claude-opus-5-5'));
  assert.deepEqual(await use(p.file, 0), { model: 'claude-opus-5-5', set: '', effort: null });
});

function rig(t, more) {
  const p = place(t);
  const handlers = {};
  const session = { projectFolder: 'p', _openedAt: 1e12, startedWith: { model: 'opus', effort: 'max' } };
  const chosen = [];
  const told = [];
  let asked = 0;
  const model = createSessionModel({
    ipcMain: { handle: (channel, fn) => { handlers[channel] = fn; } }, projectsDir: p.dir, log: { warn() {} },
    findSession: (id) => ({ id, session: id === 'a' ? session : null }), idOf: () => session.id || 'a',
    usedModels: async () => { asked++; return ['claude-opus-5-5', 'unknown name', '<synthetic>']; },
    choose: (...args) => { chosen.push(args); return { ok: true }; }, wait: async () => {}, tell: (id) => told.push(id), ...more,
  });
  return { ...p, session, model, chosen, told, asked: () => asked, call: (channel, ...args) => handlers[channel]({}, ...args) };
}

test('a window asks: the transcript first, else the start options', async (t) => {
  const h = rig(t);
  const startedWith = { model: 'opus', effort: 'max' };
  assert.deepEqual(await h.call('session-model-use', 'a'), { model: 'opus', set: '', effort: 'max', startedWith });
  h.write(answer(1, 'claude-opus-5-5'), said(2, 'Set effort level to low'));
  assert.deepEqual(await h.call('session-model-use', 'a'), { model: 'claude-opus-5-5', set: '', effort: 'low', startedWith });
  h.session.startedWith = { model: 'a b', effort: 'x' };
  assert.deepEqual((await h.call('session-model-use', 'a')).startedWith, { model: '', effort: '' });
  assert.equal(await h.call('session-model-use', 'gone'), null);
  h.session.exited = true;
  assert.equal(await h.call('session-model-use', 'a'), null);
});

test('names are asked once for a while, and only those that can be typed', async (t) => {
  const h = rig(t);
  assert.deepEqual(await h.call('session-model-names'), ['claude-opus-5-5']);
  await h.call('session-model-names');
  assert.equal(h.asked(), 1);
  h.call('session-model-choose', { what: 'model', value: 'opus' }, ['a']);
  assert.deepEqual(h.chosen, [[{ what: 'model', value: 'opus' }, ['a']]]);
});

test('an answer in the transcript is one after the line was sent, and of its kind', async (t) => {
  const h = rig(t);
  h.write(said(1, 'Set model to Opus 5.5'), said(20, HIGH));
  assert.equal(await readAnswerSince(h.file, 'model', 1e12 + 10000), '');
  assert.equal(await h.model.answerTo(h.session, 'model', 1e12 + 10000), '');
  h.add(said(21, "Model 'x' not found"));
  assert.equal(await h.model.answerTo(h.session, 'model', 1e12 + 20500), "Model 'x' not found");
});

const shown = async (h) => { const { model, set, effort } = await h.call('session-model-use', 'a'); return [set || model, effort]; };

test('resumed with a model of the start options: that one, not the one of the transcript', async (t) => {
  const h = rig(t);
  h.write(answer(-9, 'claude-sonnet-5'), said(-8, 'Set model to Haiku 5.5'));
  assert.deepEqual(await shown(h), ['opus', 'max']);
  h.add(answer(5, 'claude-opus-5-5'));
  assert.deepEqual(await shown(h), ['claude-opus-5-5', 'max']);
});

test('resumed without one: as the transcript was left', async (t) => {
  const h = rig(t);
  h.session.startedWith = {};
  h.write(answer(-9, 'claude-sonnet-5'));
  assert.deepEqual(await shown(h), ['claude-sonnet-5', '']);
});

test('after /clear what was set before it still holds, whether it was read before or not', async (t) => {
  for (const readBefore of [true, false]) {
    const h = rig(t);
    h.write(said(2, 'Set model to Haiku 5.5'), said(3, 'Set effort level to low'));
    if (readBefore) await shown(h);
    Object.assign(h.session, { id: 'b', priorIds: ['a'] });
    assert.deepEqual(await shown(h), ['Haiku 5.5', 'low']);
    fs.writeFileSync(path.join(h.dir, 'p', 'b.jsonl'), answer(9, 'claude-haiku-5-5') + '\n');
    assert.deepEqual(await shown(h), ['claude-haiku-5-5', 'low']);
  }
});

test('an answer on the screen counts before the transcript has it, until something newer is written', async (t) => {
  const h = rig(t);
  h.model.answered(h.session, 'model', 'Set model to Haiku 5.5', 1e12 + 5000);
  assert.deepEqual(await shown(h), ['Haiku 5.5', '']);
  h.model.answered(h.session, 'effort', 'Set effort level to low', 1e12 + 6000);
  h.model.answered(h.session, 'model', "Model 'x' not found", 1e12 + 7000);
  h.write(answer(1, 'claude-opus-5-5'));
  assert.deepEqual(await shown(h), ['Haiku 5.5', 'low']);
  h.add(said(8, 'Set model to Sonnet 5.6 with high effort'));
  assert.deepEqual(await shown(h), ['Sonnet 5.6', 'high']);
});

test('/model typed by hand: the window is told, once, and only of what it shows', async (t) => {
  const h = rig(t);
  const file = path.join('p', 'a.jsonl');
  h.write(answer(1, 'claude-opus-5-5'));
  await h.model.noteTranscript(file);
  assert.deepEqual(h.told, [], 'no window has asked');
  await shown(h);
  h.add(said(2, 'Set model to Haiku 5.5'));
  h.session._cliBusy = true;
  await h.model.noteTranscript(file);
  assert.deepEqual(h.told, [], 'at work: it is read when the turn ends');
  h.session._cliBusy = false;
  await Promise.all([h.model.noteTranscript(file), h.model.noteTranscript(file)]);
  await h.model.noteTranscript(file);
  await h.model.noteTranscript(path.join('p', 'other.jsonl'));
  await h.model.noteTranscript(null);
  assert.deepEqual(h.told, ['a']);
});

test('/model typed by hand while a workflow runs: the window is told when the turn is known to be over', async (t) => {
  const h = rig(t, { inTurn: () => h.runs });
  h.session._cliBusy = true;
  h.runs = true;
  h.write(answer(1, 'claude-opus-5-5'));
  await shown(h);
  h.add(said(2, 'Set model to Haiku 5.5'));
  await h.model.noteTranscript(path.join('p', 'a.jsonl'));
  assert.deepEqual(h.told, [], 'after an Enter that is in doubt until the line is read');
  h.runs = false;
  await h.model.noteTranscript('a'); // main has read it (session-work.js)
  assert.deepEqual(h.told, ['a']);
});

test('main tells it when the transcript of a session says something else about its turn', () => {
  const calls = [];
  let given;
  load(cut('main.js', '// The agents and background shells of the running sessions, told of', '// "Message all sessions" (message-all.js).'), {
    file: 'main.js',
    globals: {
      PROJECTS_DIR: '', activeSessions: new Map(), log: {}, sessionWork: null,
      require: () => ({ createSessionWork: (parts) => { given = parts; } }),
      sessionSignals: { noteWork: (key) => calls.push(['signals', key]) }, sessionModel: { noteTranscript: (key) => calls.push(['model', key]) },
    },
  });
  given.onChange('a');
  assert.deepEqual(calls, [['signals', 'a'], ['model', 'a']], 'the signals first: they say whether a turn runs');
});

test('the names: those used first, then those of the price list of Claude Code, of the known families only', async (t) => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'names-')), '.claude.json');
  t.after(() => fs.rmSync(path.dirname(file), { recursive: true, force: true }));
  fs.writeFileSync(file, JSON.stringify({ additionalModelCostsCache: { 'claude-opus-5-6': {}, 'claude-opus-5-5': {}, 'claude-other-1': {}, 'claude-haiku-5 5': {} } }));
  assert.deepEqual(await rig(t, { claudeFile: file }).call('session-model-names'), ['claude-opus-5-5', 'claude-opus-5-6']);
  fs.writeFileSync(file, '{ half');
  assert.deepEqual(await rig(t, { claudeFile: file }).call('session-model-names'), ['claude-opus-5-5']);
  assert.deepEqual(await rig(t).call('session-model-names'), ['claude-opus-5-5']);
});
