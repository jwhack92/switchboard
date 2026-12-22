// The text of a saved prompt: its placeholders, what is kept out of it, how it
// is typed, and which project it belongs to. No DOM and no IPC: the page and
// main.js (saved-prompts.js) use the same rules.
//
// Loaded after worktree-groups.js.

(function () {
  'use strict';

  const paths = typeof require === 'function' ? require('./worktree-groups') : { samePathKey, WORKTREE_PATH };

  const LIMITS = Object.freeze({
    name: 200,
    text: 100000,
    // A first message is an argument of the program, and Windows takes 32767
    // characters for all of them together.
    firstMessage: 30000,
  });

  const PLACEHOLDER = /\{(project|folder|branch|date|clipboard|\?[^{}\n]*[^{}\s][^{}\n]*)\}/g;
  const questionOf = (inner) => inner.slice(1).trim();

  /**
   * Line ends as \n, and no control character but tab and line end. An escape
   * sequence in the text could end the paste early, and what follows it would
   * be keys: an Enter, or the answer to a question.
   */
  function cleanPromptText(text) {
    return String(text ?? '')
      .replace(/\r\n?/g, '\n')
      .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');
  }

  /** What a list keeps: cleaned, without the line ends after the last line. */
  const storedPromptText = (text) => cleanPromptText(text).replace(/\n+$/, '');

  /** The text as a terminal sends a paste: line ends as Enter, between the two marks. */
  const bracketedPaste = (text) => '\x1b[200~' + cleanPromptText(text).replace(/\n/g, '\r') + '\x1b[201~';

  /** { names, questions }: the placeholders the text has, each once, in its order. */
  function placeholdersIn(text) {
    const names = new Set();
    const questions = new Set();
    for (const [, inner] of String(text).matchAll(PLACEHOLDER)) {
      if (inner[0] === '?') questions.add(questionOf(inner));
      else names.add(inner);
    }
    return { names: [...names], questions: [...questions] };
  }

  /**
   * The text with its placeholders filled in, once: what comes out of the
   * clipboard is not looked at again. values: { project, folder, ... };
   * answers: Map of question -> value. One without a value stays as it is, and
   * is in `left`.
   */
  function fillPlaceholders(text, values = {}, answers = new Map()) {
    const left = new Set();
    const filled = String(text).replace(PLACEHOLDER, (whole, inner) => {
      const value = inner[0] === '?' ? answers.get(questionOf(inner)) : values[inner];
      if (typeof value === 'string' && value !== '') return value;
      left.add(whole);
      return whole;
    });
    return { text: filled, left: [...left] };
  }

  /** 2026-12-22, by the clock of this computer. */
  function dateValue(date) {
    const two = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
  }

  /** The folder whose prompts a session in `folder` is offered: a worktree has those of its project. */
  function promptProjectOf(folder) {
    let at = String(folder || '').trim();
    for (let match = paths.WORKTREE_PATH.exec(at); match; match = paths.WORKTREE_PATH.exec(at)) at = match[1];
    // Not the slash of / and of C:\.
    return /^(?:[\\/]|[a-z]:[\\/])$/i.test(at) ? at : at.replace(/[\\/]+$/, '');
  }

  /** Equal for two ways to write one project folder; '' for all projects. */
  const promptProjectKey = (folder) => (folder ? paths.samePathKey(promptProjectOf(folder)) : '');

  /** What a session in `folder` is offered: the prompts of its project, then those for all. */
  function promptsFor(prompts, folder) {
    const key = promptProjectKey(folder);
    const of = (wanted) => prompts.filter((p) => promptProjectKey(p.projectPath) === wanted);
    return key ? [...of(key), ...of('')] : of('');
  }

  /** Every word of the query is in the name or the text. Names come first. */
  function filterPrompts(prompts, query) {
    const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return prompts;
    const has = (text) => (word) => text.toLowerCase().includes(word);
    const byName = prompts.filter((p) => words.every(has(p.name)));
    return [...byName, ...prompts.filter((p) => !byName.includes(p) && words.every(has(`${p.name}\n${p.text}`)))];
  }

  /**
   * What a terminal sends by itself (focus, mouse, replies to queries): nobody
   * typed it. A string reply has more than its two first bytes; Alt and ] or P
   * are only those two.
   */
  const TERMINAL_REPLY = /^\x1b(?:[\]P_][\s\S]|\[(?:[<?>M]|[IO]$|\d+;\d+R$))/;

  const api = {
    LIMITS, TERMINAL_REPLY, cleanPromptText, storedPromptText, bracketedPaste, placeholdersIn, fillPlaceholders, dateValue,
    promptProjectOf, promptProjectKey, promptsFor, filterPrompts,
  };
  if (typeof window !== 'undefined') window.PromptText = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
