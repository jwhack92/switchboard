'use strict';
// public/search-rank.js: the rules of the order, and what is meant by a word.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { execFileSync } = require('child_process');
const { plain, tellingWords, stem, fits, titlePoints, textPoints, WHOLE_TITLE, isNear, nearestWord, daysIn, folderNames, dayFact, folderFact } = require('../public/search-rank');

test('an accent may be left out, and the places in the text stay', () => {
  assert.equal(plain('R\u00e9sum\u00e9 E\u0301tude \u00d1and\u00fa'), 'resume etude nandu');
  for (const text of ['\u0439', '\u304c', '\uac01', '\u4e2d\u6587', '\ud83e\udd8a']) assert.equal(plain(text), text, 'another letter, not a mark');
});

test('words that only join others are left out, unless there are no others', () => {
  assert.deepEqual(tellingWords(['that', 'session', 'where', 'we', 'fixed', 'login?']), ['fixed', 'login']);
  assert.deepEqual(tellingWords(['to', 'be']), ['to', 'be']);
  assert.deepEqual(tellingWords(['??', 'c[0]']), ['??', 'c[0]']);
});

test('one word in its forms', () => {
  for (const [a, b] of [['fixed', 'fix'], ['rotates', 'rotate'], ['running', 'run'], ['settings', 'setting'], ['missing', 'miss']]) assert.equal(stem(a), stem(b), a);
  assert.notEqual(stem('string'), stem('strong'));
  assert.ok(fits('fix login', 'fixed') > 0);
  assert.deepEqual([fits('a log of it', 'log'), fits('logs of it', 'log'), fits('the dialog', 'log'), fits('nothing', 'log')], [1, 0.8, 0.5, 0]);
});

test('a title with all words is worth more than any text, one with some of them less than a message of the user with all', () => {
  const points = (title, words) => titlePoints(title, words).points;
  const own = textPoints({ all: true, own: true, inARow: false }), claude = textPoints({ all: true, own: false, inARow: true });
  assert.ok(points('fix login timeout', ['login', 'timeout']) > points('timeout of the login', ['login', 'timeout']));
  assert.ok(points('a timeout of the login', ['login', 'timeout']) >= WHOLE_TITLE);
  assert.ok(points('the login', ['login', 'timeout']) + textPoints({}) < own);
  assert.ok(own > claude && claude > textPoints({}));
});

test('a typing error: one letter, never another word that is there', () => {
  for (const [a, b] of [['timeuot', 'timeout'], ['conection', 'connection'], ['databse', 'database'], ['loginn', 'login'], ['lugin', 'login']]) assert.ok(isNear(a, b), a);
  for (const [a, b] of [['login', 'login'], ['tiemuot', 'timeout'], ['log', 'login']]) assert.ok(!isNear(a, b), a);
  assert.equal(nearestWord('kubernets', ['move to kubernetes', 'cubes']), 'kubernetes');
  assert.equal(nearestWord('databs', ['the database']), 'database', 'half typed');
  for (const word of ['abc', '94641', 'a_b.js']) assert.equal(nearestWord(word, ['abd', '94642', 'a_c.js']), null);
});

test('a day in many ways, the last one there was without a year', () => {
  const now = new Date(2026, 11, 20, 12).getTime();
  const day = (y, m, d) => [new Date(y, m - 1, d).getTime(), new Date(y, m - 1, d + 1).getTime()];
  const of = (query) => [...daysIn(query, now).days];
  assert.deepEqual(of('2026-03-14'), [['2026-03-14', day(2026, 3, 14)]]);
  assert.deepEqual(of('the 7 October backup'), [['7 october', day(2026, 10, 7)]]);
  assert.deepEqual(of('Dec 24th'), [['dec 24th', day(2025, 12, 24)]]);
  assert.deepEqual(of('yesterday'), [['yesterday', day(2026, 12, 19)]]);
  assert.deepEqual(of('2026-02'), [['2026-02', [day(2026, 2, 1)[0], day(2026, 3, 1)[0]]]]);
  for (const query of ['31 June', '2026-13-01', '"7 October"', 'march', 'src/2026-03-14.md', 'may be', '1.2.3']) assert.deepEqual(of(query), [], query);
  assert.equal(daysIn('october 7 backup', now).query, '"october 7" backup');
});

test('a day in a sentence is one, in the name of a file or in another word it is not', () => {
  const now = new Date(2026, 11, 23, 12).getTime();
  for (const query of ['on Tuesday?', 'tuesday, gate', 'Yesterday.', '14 March: gate']) {
    const { query: changed, days } = daysIn(query, now);
    assert.equal(days.size, 1, query);
    assert.doesNotMatch(changed, /[?,.:]/, query);
  }
  for (const query of ['monday.js', 'friday\\x', 'C:\\w\\friday', "friday's", 'fridayé', '2026-12-22.log']) assert.deepEqual(daysIn(query, now), { query, days: new Map() }, query);
});

test('a day of the week is 23 or 25 hours long when the clocks change, and right after midnight', () => {
  const run = (code) => execFileSync(process.execPath, ['-e', `const { daysIn } = require('./public/search-rank'); ${code}`], { cwd: path.join(__dirname, '..'), env: { ...process.env, TZ: 'Europe/Berlin', LANG: 'de_DE.UTF-8' }, encoding: 'utf8' });
  assert.equal(run(`for (const [m, d] of [[2, 31], [9, 27]]) { const [from, to, said] = daysIn('sunday', new Date(2026, m, d, 0, 1).getTime()).days.get('sunday'); console.log((to - from) / 36e5, said); }`),
    '23 Sunday, 29 March\n25 Sunday, 25 October\n');
  assert.equal(run(`console.log(daysIn('tuesday', new Date(2026, 11, 23, 0, 1).getTime()).days.get('tuesday')[2])`), 'Tuesday, 22 December\n');
});

test('a day of the week is the last one before today, and its date is said', () => {
  const now = new Date(2026, 11, 23, 12).getTime(); // a Wednesday
  const day = (d, month = 12) => [new Date(2026, month - 1, d).getTime(), new Date(2026, month - 1, d + 1).getTime()];
  const of = (query, at = now) => [...daysIn(query, at).days];
  assert.deepEqual(of('what I did on Tuesday'), [['tuesday', [...day(22), 'Tuesday, 22 December']]]);
  assert.deepEqual(of('last thursday'), [['last thursday', [...day(17), 'Thursday, 17 December']]]);
  assert.deepEqual(of('wednesday'), [['wednesday', [...day(16), 'Wednesday, 16 December']]], 'whoever means today says so');
  assert.deepEqual(of('friday', new Date(2026, 11, 2).getTime()), [['friday', [...day(27, 11), 'Friday, 27 November']]]);
  assert.equal(daysIn('gate last Tuesday', now).query, 'gate "last Tuesday"');
  for (const query of ['"tuesday"', 'tue', 'tuesdays', 'monday-app', 'src/friday.js', 'tuesday/x', 'sun']) assert.deepEqual(of(query), [], query);
  const session = { created: new Date(2026, 11, 22, 9).toISOString(), modified: new Date(2026, 11, 23, 9).toISOString() };
  assert.equal(dayFact('tuesday', of('tuesday')[0][1], session).note, 'Started Tuesday, 22 December');
});

test('the folder and the day of a session, with the reason to show', () => {
  const place = folderNames('C:\\Work\\Harbor\\.claude\\worktrees\\tide');
  assert.deepEqual(place.names, ['tide', 'harbor']);
  assert.equal(folderFact('harbor', place).note, 'In folder harbor');
  assert.equal(folderFact('c:\\work\\harbor', place).note, 'In folder c:/work/harbor/.claude/worktrees/tide');
  for (const word of ['work', 'arbor', 'ha', '/', '/c']) assert.equal(folderFact(word, place), null, word);
  const from = Date.UTC(2026, 2, 14), session = (a, b) => ({ created: new Date(from + a).toISOString(), modified: new Date(from + b).toISOString() });
  const fact = (a, b) => dayFact('14 march', [from, from + 100], session(a, b));
  assert.deepEqual([fact(0, 500)?.note, fact(-5, 50)?.note, fact(-5, 500)?.note, fact(100, 200)], ['Started 14 march', 'Last used 14 march', 'In use 14 march', null]);
  assert.ok(fact(0, 500).points > fact(-5, 500).points);
});

test('how well a word fits is the same as with a look at the stem of every word of the text', () => {
  const { createRandom } = require('../scripts/random-user/steps');
  const { stem, stemsOf, fits } = require('../public/search-rank');
  const LETTER = /[\p{L}\p{N}]/u;
  const slow = (text, word) => {
    let best = 0;
    for (let at = text.indexOf(word); at !== -1; at = text.indexOf(word, at + 1)) {
      const begins = !at || !LETTER.test(text[at - 1]) || !LETTER.test(word[0]);
      const ends = !LETTER.test(text[at + word.length] || '') || !LETTER.test(word.at(-1));
      best = Math.max(best, begins ? (ends ? 1 : 0.8) : 0.5);
    }
    return best >= 0.8 ? best : Math.max(best, (text.match(/[\p{L}\p{N}]+/gu) || []).some((part) => stem(part) === stem(word)) ? 0.9 : 0);
  };
  const random = createRandom(11);
  const pick = (list) => list[Math.floor(random() * list.length)];
  const roots = ['add', 'fix', 'run', 'pass', 'edge', 'edg', 'tide', 'boat', 'plan', 'stopp', 'a', 'ab', 'fée', 'x1', 'call', 'hous'];
  const ends = ['', '', 's', 'es', 'ed', 'ing', 'ings', 'ning', 'ping', 'e'];
  const word = () => pick(roots) + pick(ends);
  let stemmed = 0;
  for (let i = 0; i < 20000; i++) {
    const text = Array.from({ length: 1 + Math.floor(random() * 4) }, () => pick(['', '', '', 're', '(']) + word()).join(pick([' ', '-', '_', '. ']));
    const wanted = pick([word(), word().slice(0, 1 + Math.floor(random() * 5)), '-' + word()]);
    const was = slow(text, wanted);
    if (was === 0.9) stemmed++;
    assert.equal(fits(text, wanted), was, `${wanted} in ${text}`);
    assert.equal(fits(text, wanted, stemsOf(text)), was, `${wanted} in ${text}, with its stems`);
  }
  assert.ok(stemmed > 100, 'the stems were asked for too');
});
