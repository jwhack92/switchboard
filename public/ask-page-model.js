// ask-page-model.js: what the page "Ask the knowledge base" (ask-page.js) says and does next, as data.
//
// A turn is one question with its notes and its answer:
//   { id, question, phase, notes, searchWhy, why, askId, count, text, sources, error, isLimit, isLogin }
// searchWhy: why the search tool did not answer and that of the app did, or why there is no note yet. Its phases:
//   looking     main searches the notes
//   ready       the notes are there, and the answer waits for a press or cannot be had (why)
//   none        no note matches
//   starting    asked, nothing heard yet
//   reading     the notes are opened
//   writing     the answer comes
//   done, unanswered (the notes do not answer it), failed, stopped
// Pure: no DOM, and nothing here asks main.

(function (root) {
  'use strict';

  const QUESTION_MAX = 4000; // characters, as in main
  const NOTES_MAX = 8;       // so many main takes for one answer
  const NOTES_BEFORE = 3;    // of them, for a follow-up: those the last answer is from
  const FULL_MAX = 3000;     // characters of a question in the first message of a full session: main cuts its end off
  const FIRST_NOTES = 3;     // so many are seen until the user asks for the rest: else the field for the next question is far below a short answer

  const COMES = new Set(['starting', 'reading', 'writing']);
  const OVER = new Set(['done', 'unanswered', 'failed', 'stopped']);

  const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const nameOfPath = (path) => String(path).split(/[\\/]/).pop();

  /** What an answer brings, before it comes. */
  const UNANSWERED = { why: '', askId: null, count: 0, text: '', sources: [], error: '', isLimit: false, isLogin: false };
  const newTurn = (id, question) => ({ id, question, phase: 'looking', notes: [], searchWhy: '', ...UNANSWERED });

  /** Something is on its way that Stop can end. */
  const isBusy = (turn) => !!turn && (turn.phase === 'looking' || COMES.has(turn.phase));
  const isOver = (turn) => !!turn && OVER.has(turn.phase);

  /** The turn after an event of main. One that comes after the end changes nothing. */
  function heard(turn, event) {
    if (!COMES.has(turn.phase)) return turn;
    switch (event.kind) {
      case 'reading': return turn.phase === 'writing' ? turn : { ...turn, phase: 'reading', count: Number(event.count) || 0 };
      case 'text': return { ...turn, phase: 'writing', text: String(event.text || '') };
      case 'done': return { ...turn, phase: event.found === false ? 'unanswered' : 'done', text: String(event.text || ''), sources: Array.isArray(event.sources) ? event.sources : [] };
      case 'failed': return { ...turn, phase: 'failed', error: event.error || 'There was no answer.', isLimit: !!event.isLimit, isLogin: !!event.isLogin };
      case 'stopped': return { ...turn, phase: 'stopped' };
      default: return turn;
    }
  }

  /** The line over the answer. It has one height, so nothing moves when its words change. */
  function statusText(turn, { model = '' } = {}) {
    switch (turn.phase) {
      case 'looking': return 'Looking for notes\u2026';
      // With a reason it may be that not every note was looked at.
      case 'none': return turn.searchWhy ? `No note was found. ${turn.searchWhy}` : 'No note matches this question.';
      case 'ready': return turn.why || '';
      case 'starting': return `Reading ${turn.notes.length ? count(turn.notes.length, 'note', 'notes') : 'the notes'}\u2026`;
      case 'reading': return `Reading ${turn.count ? count(turn.count, 'note', 'notes') : 'the notes'}\u2026`;
      case 'writing': return 'Answering\u2026';
      case 'done': return model ? `Answer of ${model}` : 'Answer';
      case 'unanswered': return 'The notes do not answer this.';
      case 'failed': return turn.error;
      case 'stopped': return turn.text ? 'Stopped. This is as far as it came.' : 'Stopped.';
      default: return '';
    }
  }

  /** What is offered under a turn, the first one first. */
  function offers(turn) {
    switch (turn.phase) {
      case 'none': return turn.searchWhy ? ['again', 'full'] : ['full'];
      case 'unanswered': return ['full', 'put'];
      case 'done': return ['put', 'full'];
      case 'failed': return turn.isLimit || turn.isLogin ? ['again'] : ['again', 'full'];
      case 'stopped': return ['again', 'full'];
      default: return [];
    }
  }

  /** What a follow-up goes on from: the questions before the last one that got an answer. */
  const answeredBefore = (turns) => turns.slice(0, -1).filter((turn) => turn.phase === 'done' || turn.phase === 'unanswered');

  /** The paths main gets: the notes that were found, and for a follow-up those the answer before is from. */
  function notesFor(turn, before = null) {
    const found = turn.notes.map((note) => note.path);
    const earlier = [...new Set((before?.sources || []).map((source) => source.path))].slice(0, NOTES_BEFORE);
    return [...new Set([...found.slice(0, NOTES_MAX - earlier.length), ...earlier, ...found])].slice(0, NOTES_MAX);
  }

  /** "tide.md:18", or "tide.md:18-22". */
  function sourceLabel({ path, n, to }) {
    if (!n) return nameOfPath(path);
    return `${nameOfPath(path)}:${n}${to && to !== n ? `-${to}` : ''}`;
  }

  /** The first line of a note that matches: where a click on its title goes. */
  const lineOf = (note) => note.lines?.[0]?.n || 0;

  /** For the prompt of a session: whose words these are, and where they are from. */
  function promptText(turn) {
    const sources = turn.sources.map((source) => `- ${source.path}${source.n ? `:${source.n}` : ''}${source.to && source.to !== source.n ? `-${source.to}` : ''}`);
    return [
      'From the notes of my knowledge folder. A model wrote the answer, not I.', '',
      `Question: ${turn.question.trim()}`, '',
      `Answer: ${turn.text.trim() || 'The notes do not answer it.'}`,
      ...(sources.length ? ['', 'Sources:', ...sources] : []), '', '',
    ].join('\n');
  }

  /** A follow-up means little without what was asked before it: as much of that as a first message takes, the newest. */
  function wholeQuestion(turns) {
    let whole = turns.at(-1).question.trim();
    for (const { question } of answeredBefore(turns).reverse()) {
      const longer = `${question.trim()}\n\nThen: ${whole}`;
      if (longer.length > FULL_MAX) break;
      whole = longer;
    }
    return whole;
  }

  const api = { QUESTION_MAX, FULL_MAX, FIRST_NOTES, NOTES_MAX, UNANSWERED, newTurn, isBusy, isOver, heard, statusText, offers, answeredBefore, notesFor, sourceLabel, lineOf, promptText, wholeQuestion, nameOfPath };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AskPageModel = api;
})(typeof window !== 'undefined' ? window : globalThis);
