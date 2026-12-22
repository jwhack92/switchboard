// Turning a Claude turn into something worth listening to.
//
// Pure functions, no DOM and no Electron, so they can be unit-tested under plain
// node. Loaded as a classic script in the renderer and required directly by the
// tests; the export shim at the bottom serves both.
//
// What a transcript actually looks like, measured over a real 623-entry session:
// every assistant entry carries exactly ONE content block — 262 tool_use, 195
// thinking, 166 text. So "the reply" is the run of text blocks in a turn, and
// thinking and tool calls are not part of it.

(function (root) {
  'use strict';

  const WORDS_PER_SECOND = 2.5;   // ~150 wpm, a normal speaking pace

  /** How many words fit in a spoken window of `seconds`. */
  function wordsForSeconds(seconds) {
    const n = Math.floor((Number(seconds) || 0) * WORDS_PER_SECOND);
    return n > 0 ? n : 0;
  }

  /**
   * The speakable text of one assistant entry, or '' if it has none.
   * Only `text` blocks count: `thinking` is internal reasoning and `tool_use` is
   * machinery, and reading either aloud is noise.
   */
  function speakableFromEntry(entry) {
    if (!entry || entry.type !== 'assistant') return '';
    const content = entry.message && entry.message.content;
    if (!Array.isArray(content)) return '';
    const parts = [];
    for (const block of content) {
      if (block && block.type === 'text' && typeof block.text === 'string') {
        parts.push(block.text);
      }
    }
    return parts.join('\n');
  }

  /** Speakable text across a run of entries (one turn). */
  function extractSpeakable(entries) {
    if (!Array.isArray(entries)) return '';
    const parts = [];
    for (const e of entries) {
      const t = speakableFromEntry(e);
      if (t) parts.push(t);
    }
    return parts.join('\n\n');
  }

  const UNSPACED = /[\u3000-\u30ff\u3400-\u9fff\uf900-\ufaff\uff01-\uff0f\uff1a-\uff1f]/g;

  const withStop = (line) => (/[\p{L}\p{N})\]"'`*]\s*$/u.test(line) ? line.trimEnd() + '.' : line);

  /**
   * Keys and passwords: others may be in the room, and the text also goes to the
   * summarizer. A link goes too, it can hold one and is unbearable to hear.
   */
  function stripSecrets(text) {
    return text
      .replace(/-----BEGIN [A-Z ]*KEY-----[\s\S]*?(-----END [A-Z ]*KEY-----|$)/g, ' that key ')
      .replace(/<?\b[a-z][a-z\d+.-]{0,30}:\/\/\S*[^\s.,;:!?()[\]{}"'*<>]>?/gi, 'that link')
      // NAME=value and "name": "value". With a digit in it, for "the token: a word" is prose.
      .replace(/([\w-]{0,40}(?:password|passwd|secret|token|api[_-]?key))["']?\s*[:=]\s*["']?(?=\S*\d)[^\s"',;]{6,}["']?/gi, '$1')
      .replace(/\b(?:sk|pk|rk|ghp|gho|ghu|ghs|ghr|github_pat|glpat|npm|xox[a-z])[-_][\w-]{16,}/g, ' that key ')
      .replace(/\bAKIA[A-Z\d]{16}\b/g, ' that key ')
      .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]*/g, ' that key ')
      // Anything long and mixed: a hash, an id, a key of a kind not named above. With an ending it is a file.
      .replace(/([\w+/-]{24,})={0,2}((?:\.[\w-]+)*)(?::\d+)*/g, (all, word, ending) => (
        !/[A-Za-z]/.test(word) || word.replace(/\D/g, '').length < 3 ? all
          : /\.[a-z]\w{0,5}$/i.test(ending) ? 'that file' : ' that code '));
  }

  /**
   * Strip what should not be read aloud.
   *
   * Fenced code goes entirely — a spoken code block is unintelligible and long.
   * Inline code and bare paths are replaced rather than dropped, because they
   * usually sit mid-sentence and removing them outright mangles the grammar.
   */
  function stripForSpeech(text) {
    if (typeof text !== 'string' || !text) return '';
    let out = text;

    // Fenced blocks. The end has the marks of the beginning: a longer fence
    // holds shorter ones, and tildes make one too.
    out = out.replace(/^[ \t>]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^[ \t>]*\1[`~]*\s*?$|$(?![\s\S]))/gm, ' ');
    out = out.replace(/```[\s\S]*?```/g, ' ');       // one that begins inside a line
    out = out.replace(/```[\s\S]*$/g, ' ');          // unterminated fence (streaming)
    out = out.replace(/`([^`\n]*)`/g, ' $1 ');       // inline code keeps its words
    // Indented code blocks. [ \t] and not \s: \s matches newlines, so `\s{4,}`
    // spans the blank lines around a paragraph and eats the paragraph with it.
    // An item of a list inside a list is indented as far, and is no code.
    out = out.replace(/^[ \t]{4,}(?![-*+][ \t]|\d+[.)][ \t])\S.*$/gm, ' ');

    // A table: its lines go, the cells of a row are read with a pause between them.
    out = out.replace(/^[ \t]*\|?[ \t]*:?-{2,}:?[ \t]*(\|[ \t]*:?-{2,}:?[ \t]*)*\|?[ \t]*$/gm, ' ');
    out = out.replace(/^[ \t]*\|(.*)\|[ \t]*$/gm, (_row, cells) =>
      withStop(cells.split('|').map((cell) => cell.trim()).filter(Boolean).join(', ')));

    // A heading or an item is a sentence, with a full stop or without.
    out = out.replace(/^[ \t]*(#{1,6}|[-*+]|\d+[.)])[ \t]+\S.*$/gm, withStop);

    // Markdown furniture that reads badly.
    out = out.replace(/^#{1,6}\s+/gm, '');           // heading markers
    out = out.replace(/^\s*[-*+]\s+/gm, '');         // bullet markers
    out = out.replace(/\*\*([^*]+)\*\*/g, '$1');     // bold
    out = out.replace(/(^|\W)\*([^*\n]+)\*/g, '$1$2'); // italic
    out = out.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1'); // links keep their label

    out = stripSecrets(out);

    // A path or a file:line reference read character by character is unbearable.
    out = out.replace(/(^|[\s("'])(?:[\w.@-]+\/)+[\w.-]*\.[a-z]\w{0,5}\b(:\d+)*/gim, '$1that file');
    out = out.replace(/\b[A-Za-z]:\\[^\s]+/g, 'that path');       // C:\...
    out = out.replace(/(^|\s)[.~]?\/[^\s]{2,}/g, '$1that path');   // /a/b, ./a
    out = out.replace(/(?<![\w.-])(?!(?:node|next|vue|nuxt|nest|express|three|d3|chart|electron)\.js\b(?!:))[\w.-]{1,120}\.(js|ts|json|md|css|html|ps1|py|java|rpgle)\b(:\d+)?/gi, 'that file');

    out = out.replace(/\s+/g, ' ').trim();
    return out;
  }

  /** Split into sentences, keeping terminators. The point in "1.2" or after the number of an item ends none; 。 needs no space after it. */
  function sentences(text) {
    if (!text) return [];
    return text.split(/(?<=[.!?]["')\]]*)(?<!(?:^|\s)\d{1,2}\.)\s+|(?<=[。！？])\s*/).map(s => s.trim()).filter(Boolean);
  }

  function wordCount(text) {
    if (!text) return 0;
    // Chinese and Japanese have no spaces: there, two signs take about as long as a word.
    const signs = (text.match(UNSPACED) || []).length;
    return text.replace(UNSPACED, ' ').split(/\s+/).filter(Boolean).length + Math.ceil(signs / 2);
  }

  /**
   * Fallback summary: whole sentences from the front, up to `maxWords`.
   *
   * Never cuts mid-sentence — a spoken fragment that stops dead is worse than a
   * shorter complete one. If even the first sentence is over budget it is
   * returned whole, because half a sentence communicates nothing.
   */
  function extractiveSummary(text, maxWords) {
    const clean = stripForSpeech(text);
    if (!clean) return '';
    const budget = Number(maxWords) || 0;
    if (budget <= 0) return '';
    if (wordCount(clean) <= budget) return clean;

    const out = [];
    let used = 0;
    for (const s of sentences(clean)) {
      const n = wordCount(s);
      if (out.length && used + n > budget) break;
      out.push(s);
      used += n;
      if (used >= budget) break;
    }
    return out.join(' ').trim();
  }

  /**
   * What to actually speak for a turn: the prose if it already fits the window,
   * otherwise null to signal that a real summary is needed. Returning null
   * rather than a truncation keeps the "summarize vs speak in full" decision in
   * one place.
   */
  function fitOrSummarize(text, maxWords) {
    const clean = stripForSpeech(text);
    if (!clean) return { speak: '', needsSummary: false };
    if (wordCount(clean) <= (Number(maxWords) || 0)) {
      return { speak: clean, needsSummary: false };
    }
    return { speak: null, needsSummary: true, clean };
  }

  const api = {
    WORDS_PER_SECOND,
    wordsForSeconds,
    speakableFromEntry,
    extractSpeakable,
    stripForSpeech,
    extractiveSummary,
    fitOrSummarize,
    sentences,
    wordCount,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.speechText = api;
})(typeof window !== 'undefined' ? window : null);
