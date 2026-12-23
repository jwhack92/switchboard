'use strict';
// The rules the random user has for the picture (scripts/random-user/screen.js) and for
// what a terminal shows (terminals.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const { judgeScreen, listMoved } = require('../scripts/random-user/screen');
const { KINDS } = require('../scripts/random-user/steps');
const { SEEDS, STEPS, FOUND, lists } = require('../scripts/random-user/seeds');
const { choose } = require('../scripts/random-user/choose');
const { judgeRests } = require('../scripts/random-user/watch');
const { shownOf, differs } = require('../scripts/random-user/terminals');

const picture = (more) => ({ width: 1280, header: { width: 900, height: 40, room: 40, out: [], over: [] }, under: [], outside: [], lost: '', ...more });
const rules = (more) => judgeScreen(1, picture(more)).map(({ rule }) => rule);

test('a good picture has no fault, and each kind of fault has its rule', () => {
  assert.deepEqual(rules(), []);
  assert.deepEqual(rules({ under: ['button.a under button.b'] }), ['button under another']);
  assert.deepEqual(rules({ outside: ['button.a'] }), ['box out of the window']);
  assert.deepEqual(rules({ lost: 'button.a cannot be seen' }), ['keyboard cannot be seen']);
  assert.deepEqual(rules({ header: { width: 900, height: 61, room: 40, out: ['#x'], over: ['#y'] } }), ['header of two lines', 'header too full', 'header too full']);
});

test('a narrow header may have two lines', () => {
  assert.deepEqual(rules({ header: { width: 560, height: 61, room: 40, out: [], over: [] } }), []);
});

const list = (rows, more) => ({ top: 200, most: 900, room: 600, active: 'a', drawn: '', held: false, rows, ...more });

test('the list has moved when every row in view has, and not when one went to another place', () => {
  const before = list({ a: 0, b: 30, c: 60, d: 90 });
  assert.equal(listMoved(before, list({ a: 0, b: 30, c: 60, d: 90 })), 0);
  assert.equal(listMoved(before, list({ b: 0, a: 40, c: 70, d: 100 })), 0, 'another order');
  assert.equal(listMoved(before, list({ x: 0, a: 30, b: 60, c: 90, d: 90 })), 0, 'd stayed');
  assert.equal(listMoved(before, list({ b: -10, c: 20, d: 50 }, { top: 240 })), -40);
  assert.equal(listMoved(before, list({ x: 0, y: 30 }, { top: 700 })), 500, 'nothing of it is left');
});

test('a line that took the place of a row is no jump, and the same lines elsewhere are', () => {
  const before = list({ a: 0, b: 30 }, { shape: 'x,a,b' });
  assert.equal(listMoved(before, list({ a: -5, b: 25 }, { shape: 'head,a,b' })), 0);
  assert.equal(listMoved(before, list({ a: -5, b: 25 }, { shape: 'x,a,b' })), -5);
  assert.equal(listMoved(before, list({ a: -30, b: 0 }, { shape: 'a,b' })), -30);
});

test('what the user does moves the list as it should', () => {
  const before = list({ a: 0, b: 30 }), after = list({ a: 90, b: 120 });
  assert.equal(listMoved(before, after), 90);
  assert.equal(listMoved({ ...before, held: true }, after), 0, 'it waited for the pointer to leave');
  assert.equal(listMoved(before, { ...after, active: 'b' }), 0, 'another session is on screen');
  assert.equal(listMoved(before, { ...after, drawn: 'boat' }), 0, 'a search');
  assert.equal(listMoved(before, { ...after, room: 300 }), 0, 'another size');
  assert.equal(listMoved(null, after), 0);
});

test('a terminal has to show the end of what was printed, however it breaks the lines', () => {
  assert.equal(differs('one\r\ntwo three\r\n> ', 'one     two th   ree  >   '), '');
  assert.match(differs('one\r\ntwo\r\n', 'one'), /it printed "onetwo"/);
  assert.match(differs('one\r\ntwo\r\n', 'two one'), /it printed/);
});

test('lines that come behind a cursor that was put back stand in the picture, and not at its end', () => {
  const box = '\x1b[2J\x1b[Hrule\r\n> \x1b7\r\nrule\r\n  status\x1b8';
  assert.equal(differs(box, 'rule\n> \nrule\n  status'), '');
  assert.notEqual(differs(box, 'rule\n> \nrule'), '');
  assert.equal(differs(`${box}printed to 200\r\n`, 'rule\n> printed to 200\nrule\n  status'), '');
});

test('colors, titles and what was cleared are no part of it', () => {
  assert.equal(shownOf('\x1b]0;title\x07\x1b[1;31mred\x1b[0m\x1b7 \x1b8'), 'red ');
  assert.equal(shownOf('gone\x1b[2J\x1b[Hhere'), 'here');
  assert.equal(differs('gone\r\n\x1b[?1049h\x1b[2J\x1b[Hfull screen', 'full screen'), '');
});

test('a paused list sends nothing that the user did not ask for', () => {
  const at = (rests, sent) => ({ a: { rests, sent } });
  assert.equal(judgeRests(at(true, 1), at(true, 2), new Set()).length, 1);
  assert.deepEqual(judgeRests(at(true, 1), at(true, 2), new Set(['a'])), []);
  assert.deepEqual(judgeRests(at(false, 1), at(true, 2), new Set()), [], 'it was paused after that');
  assert.deepEqual(judgeRests({}, at(true, 2), new Set()), []);
});

test('the seeds that stay are those that do what no other has done', () => {
  const used = new Map([[1, new Set(['a', 'b'])], [2, new Set(['a', 'b', 'c'])], [3, new Set(['a'])], [4, new Set(['d'])]]);
  assert.deepEqual(choose(used, 2).chosen, [2, 4]);
  assert.equal(choose(used, 9).chosen.length, 4);
});

test('the lasting check has twenty seeds and the ways to the faults found, spread over the copies', () => {
  assert.equal(new Set(SEEDS).size, 20);
  const kinds = new Set(KINDS.map(([, kind]) => kind));
  for (const copies of [2, 4]) {
    const all = lists(copies);
    assert.equal(all.length, copies);
    assert.equal(all.flat().length, SEEDS.length * STEPS + FOUND.flat().length);
    for (const steps of all) assert.deepEqual(steps.map(({ at }) => at), steps.map((_, i) => i + 1));
    assert.ok(all.flat().every(({ kind, from }) => kinds.has(kind) && from));
  }
});

// --- What is kept (scripts/random-user/kept.js) ---

const { judgeArchived, SETTINGS, FIELDS, WAYS, MENUS } = require('../scripts/random-user/kept');
const { SETS, PLACES, makeSteps } = require('../scripts/random-user/steps');

test('"Archive all" takes the sessions of its folder, as many as the question says, and no other', () => {
  const inFolder = ['a', 'b'];
  assert.equal(judgeArchived({ before: ['x'], after: ['x', 'a', 'b'], inFolder, said: 2 }), '');
  assert.match(judgeArchived({ before: [], after: ['a', 'b', 'c'], inFolder, said: 2 }), /c went to the archive and is not in the folder/);
  assert.match(judgeArchived({ before: [], after: ['a'], inFolder, said: 2 }), /b of the folder did not go/);
  assert.match(judgeArchived({ before: [], after: ['a', 'b'], inFolder, said: 3 }), /named 3 sessions, and 2 went/);
  assert.equal(judgeArchived({ before: [], after: ['a'], inFolder, said: 2, unsaid: ['b'] }), '', 'nothing was said in it: it is gone, and there is nothing to archive');
});

test('the steps name only settings, places, ways and menus that there are', () => {
  assert.deepEqual([SETS, PLACES], [Object.keys(SETTINGS), Object.keys(FIELDS)]);
  const { settingsOf } = require('../public/settings-list');
  const ids = settingsOf(false).map(({ id, key }) => `${id} ${key}`);
  for (const [key, { id }] of Object.entries(SETTINGS)) assert.ok(ids.includes(`${id} ${key}`), key);
  const steps = makeSteps(3, 4000);
  for (const { by } of steps.filter(({ kind }) => kind === 'typed')) assert.ok(WAYS.includes(by), by);
  for (const { which } of steps.filter(({ kind }) => kind === 'menu')) assert.ok(which in MENUS, which);
});
