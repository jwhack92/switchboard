'use strict';
// Ticking or editing an item of plan-tracker.md or todos.md after a session has
// changed the file: the item is found by what it is, not by its line number
// alone (public/plan-parser.js findLine, projects.js setPlanItem/editPlanItem).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const planParser = require('../public/plan-parser');
const projects = require('../projects');
const { cut, load } = require('../test-support/source-cut');
const { El } = require('../test-support/viewer-page');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-plan-item-'));
test.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
projects.init({ db: { getProject: (id) => (id === 'p' ? { id: 'p', name: 'P', root } : null) }, log: {} });

const FILES = { plan: path.join(root, 'plan-tracker.md'), todos: path.join(root, 'todos.md') };
const write = (kind, text) => fs.writeFileSync(FILES[kind], text);
const read = (kind) => fs.readFileSync(FILES[kind], 'utf8');
/** The items as the page has them, from the file as it was then. */
const seenTodos = () => planParser.parseTodos(read('todos'));
const seenPhases = () => planParser.parsePlan(read('plan')).phases;

test('a line added above: the edit reaches the item the user meant', () => {
  write('todos', '- [ ] ship release\n- [ ] buy milk\n');
  const [ship] = seenTodos();
  write('todos', '- [ ] new\n- [ ] ship release\n- [ ] buy milk\n');
  const result = projects.editPlanItem('p', 'todos', ship.line, 'ship release 2.0', ship.key);
  assert.deepEqual(result, { ok: true, text: 'ship release 2.0', previous: 'ship release', line: 1, key: '- ship release 2.0' });
  assert.equal(read('todos'), '- [ ] new\n- [ ] ship release 2.0\n- [ ] buy milk\n');
  assert.equal(seenTodos()[1].key, result.key, 'the key it answers is the one the item has now');
});

test('a line added above: the tick reaches the item the user meant, ticked or not meanwhile', () => {
  write('todos', '- [ ] a\n- [ ] b\n');
  const [a] = seenTodos();
  write('todos', '- [ ] new\n- [x] a\n- [ ] b\n');
  assert.equal(projects.setPlanItem('p', 'todos', a.line, true, a.key).ok, true);
  assert.equal(read('todos'), '- [ ] new\n- [x] a\n- [ ] b\n');
});

test('a phase and an item with the same words are two things', () => {
  write('plan', '# Tests\n## Tests\n- [ ] Tests\n');
  const [phase] = seenPhases();
  write('plan', '# Tests\nintro\n## Tests\n- [ ] Tests\n');
  // The heading is now where the item was.
  assert.equal(projects.setPlanItem('p', 'plan', phase.items[0].line, true, phase.items[0].key).ok, true);
  assert.equal(read('plan'), '# Tests\nintro\n## Tests\n- [x] Tests\n');
  assert.equal(projects.setPlanItem('p', 'plan', phase.line, true, phase.key).ok, true);
  assert.equal(read('plan'), '# Tests\nintro\n## [x] Tests\n- [x] Tests\n');
});

test('a tracker without headings: its phases are items', () => {
  write('plan', '- [ ] one\n- [ ] two\n');
  const [, two] = seenPhases();
  write('plan', '# Plan\n- [ ] one\n- [ ] two\n');
  assert.equal(projects.setPlanItem('p', 'plan', two.line, true, two.key).ok, true);
  assert.equal(read('plan'), '# Plan\n- [ ] one\n- [x] two\n');
});

test('gone, or there twice, or not named: an error and an untouched file', () => {
  write('todos', '- [ ] a\n- [ ] b\n');
  const [a, b] = seenTodos();
  for (const [text, item, key = item.key] of [
    ['- [ ] b\n', a],
    ['# t\n- [ ] x\n- [ ] b\n- [ ] b\n', b],
    ['- [ ] a\n', a, null],
  ]) {
    write('todos', text);
    assert.match(projects.setPlanItem('p', 'todos', item.line, true, key).error, /^Nothing was changed: todos\.md has other text/);
    assert.match(projects.editPlanItem('p', 'todos', item.line, 'z', key).error, /^Nothing was changed: todos\.md has other text/);
    assert.equal(read('todos'), text);
  }
});

test('the same words twice: the one on its old line is meant', () => {
  write('todos', '- [ ] a\n- [ ] a\n');
  const second = seenTodos()[1];
  projects.setPlanItem('p', 'todos', second.line, true, second.key);
  assert.equal(read('todos'), '- [ ] a\n- [x] a\n');
});

// --- The page ---

test('the page sends the key with every tick and edit', async () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'projects-view.js'), 'utf8');
  const calls = src.match(/window\.api\.(?:set|edit)PlanItem\(.*;/g);
  assert.equal(calls.length, 6);
  for (const call of calls) assert.match(call, /, (?:item|phase|result)\.key\)\)?;$/, call);
});

test('an edit that was refused leaves the typed text in the field', async () => {
  const said = [];
  const parent = new El();
  const textEl = parent.appendChild(new El('span'));
  const made = [];
  let answer = { error: 'todos.md has changed' };
  const sent = [];
  let undo = null;
  const page = load(cut('public/projects-view.js', 'function editItemInline(', 'async function toggleFileLine('), {
    file: 'public/projects-view.js',
    globals: {
      document: { createElement: (tag) => { const el = Object.assign(new El(tag), { select() {} }); made.push(el); return el; } },
      window: { api: { editPlanItem: async (...args) => { sent.push(args); return answer; } } },
      noteChanged: (text, back) => { undo = { text, back }; },
      alertDialog: async (message) => { said.push(message); },
    },
  });
  const item = { line: 0, key: '- a', text: 'a' };
  page.editItemInline({ id: 'p' }, 'todos', item, textEl);
  const [input] = made;
  input.value = 'better';
  const enter = () => input.onkeydown({ key: 'Enter', preventDefault() {} });
  await enter();
  assert.deepEqual(said, ['todos.md has changed\n\nYour text is still in the field.']);
  assert.equal(input.value, 'better');
  assert.equal(input.isConnected || input.parentElement === parent, true);
  assert.equal(item.text, 'a');
  answer = { ok: true, line: 3, key: '- better' };
  await enter();
  assert.deepEqual(item, { line: 3, key: '- better', text: 'better' });
  assert.equal(textEl.parentElement, parent);
  // What stood there is nowhere else.
  assert.equal(undo.text, 'Changed the line “a”');
  await undo.back();
  assert.deepEqual(sent.at(-1), ['p', 'todos', 3, 'a', '- better']);
});
