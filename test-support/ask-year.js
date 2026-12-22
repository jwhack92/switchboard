'use strict';
// Asks the questions of search-year.js in every way there is to search, over the real index and the
// real database, and says at which place each answer comes. For test/search-questions.test.js and
// scripts/bench/search-questions.js.

const path = require('path');
const { inSearchIndex } = require('./in-search-index');

const ROOT = path.join(__dirname, '..');

/**
 * messages: so many in each session, for a measurement: the conversation is filled up in front.
 * times: ask each question so often; ms is the median.
 * Answers { messages, ways: { name: [{ q, place, found, ms }] } }. place 0: it comes first; -1: it is not found.
 */
function askYear({ messages = 0, times = 1 } = {}) {
  return inSearchIndex(`
    const { NOW, makeYear, MEMORY, FILES, QUESTIONS } = require('./test-support/search-year');
    const { createConversationSearch } = require('./conversation-search');
    const { searchSmall } = require('./search-small');
    const { rankNames } = require('./find-in-files-match');
    const { findQuickSwitchItems, asksConversations } = require('./public/quick-switcher');
    const db = require('./db.js');
    const all = makeYear();
    const FILL = 'The answer goes on about crates, boats and tides of every kind, with numbers like 1234 and names of files such as src/parts/header.ts. '.repeat(6);
    for (const s of all) {
      const lines = s.says.map(([role, text], i) => say(role, text, s.key + i));
      while (lines.length < ${Number(messages)}) lines.unshift(lines.length % 2 ? say('user', 'go on with ' + lines.length) : say('assistant', FILL + lines.length));
      put('f/' + s.id, lines.join(''));
    }
    readAll(index);
    const titles = all.map((s) => ({ id: s.id, title: s.name + ' ' + s.summary }));
    db.syncSearchType('memory', Object.entries(MEMORY).map(([id, [title, body]]) => ({ id, type: 'memory', folder: null, title, body })));
    const iso = (ms) => new Date(ms).toISOString();
    const sessions = all.map((s) => ({ sessionId: s.id, folder: 'f', projectPath: s.projectPath, created: iso(s.created), modified: iso(s.modified), listed: true }));
    const { search } = createConversationSearch({ now: () => NOW, sessions: () => [...sessions], titles: () => [...titles], searchStart: () => [],
      index: { query: async (request) => run(index.search(request)), state: () => ({ ready: true, behind: false }) } });
    const items = all.map((s) => ({ session: { sessionId: s.id }, name: s.name, ownName: s.name, folder: s.projectPath.split('/').slice(-2).join('/'), project: '', status: '', time: s.modified }));
    const ways = {
      everything: ['session', async (q) => (await search(q)).ids],
      titles: ['session', async (q) => (await search(q, true)).ids],
      // Where no name has the words it asks for the conversations (askConversations in quick-switcher.js).
      switcher: ['session', async (q) => { const named = findQuickSwitchItems(items, q).map((item) => item.session.sessionId); return named.length || !asksConversations(q) ? named : (await search(q)).ids; }],
      memory: ['memory', async (q) => searchSmall({ byType: db.searchByType, texts: db.getSearchTexts }, 'memory', q).ids],
      files: ['file', async (q) => rankNames(FILES, q).map((one) => one.path)],
    };
    const idOf = new Map(all.map((s) => [s.key, s.id]));
    const out = { messages: index.counts().messages, ways: {} };
    for (const [name, [kind, ask]] of Object.entries(ways)) {
      out.ways[name] = [];
      for (const question of QUESTIONS) {
        if (!question[kind]) continue;
        const wanted = kind === 'session' ? idOf.get(question.session) : question[kind];
        const took = [];
        let ids;
        for (let i = 0; i < ${Number(times)}; i++) { const from = performance.now(); ids = await ask(question.q); took.push(performance.now() - from); }
        out.ways[name].push({ q: question.q, place: ids.indexOf(wanted), found: ids.length, ms: took.sort((a, b) => a - b)[took.length >> 1] });
      }
    }
    db.closeDb();
    return out;`.replaceAll("require('./", `require(${JSON.stringify(ROOT.replace(/\\/g, '/') + '/')} + '`));
}

module.exports = { askYear };
