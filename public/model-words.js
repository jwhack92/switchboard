// The names and words of /model and /effort: which can be chosen, the line that is
// typed, and what Claude Code answers to it. Loaded by the page (model-choice.js) and
// by main (message-all.js, session-model.js), so both check a name by the same rule.
//
// The short names are the ones Claude Code resolves itself
// (https://code.claude.com/docs/en/model-config, read 2026-12-22): they stay right
// when a new model comes out. Exact names come from the user's own transcripts.
(function (root) {
  'use strict';

  /** value, name, what it is. */
  const MODELS = [
    ['fable', 'Fable', 'uses the most'],
    ['opus', 'Opus', 'for hard work'],
    ['sonnet', 'Sonnet', 'for everyday work'],
    ['haiku', 'Haiku', 'quick, uses the least'],
    ['default', 'Default', 'what your account starts with'],
    ['opusplan', 'Opus plan', 'Opus to plan, Sonnet to do it'],
  ];
  const EFFORTS = [
    ['low', 'Low', ''], ['medium', 'Medium', ''], ['high', 'High', ''], ['xhigh', 'Extra high', ''],
    ['max', 'Max', 'this session only'],
    ['auto', 'Auto', 'what the model starts with'],
  ];

  // It becomes a part of a line that is typed into a terminal. It cannot begin with a dash, as an option does.
  const NAME = /^[A-Za-z0-9[\]][A-Za-z0-9.[\]-]{0,99}$/;
  const isModelName = (value) => typeof value === 'string' && NAME.test(value);

  /** The line to type for { what: 'model' | 'effort' | 'ide', value }, or '' when it is none that may be typed. */
  function lineOf(choice) {
    const { what, value } = choice || {};
    if (what === 'model' && isModelName(value)) return `/model ${value}`;
    if (what === 'effort' && EFFORTS.some(([level]) => level === value)) return `/effort ${value}`;
    if (what === 'ide' && value === 'connect') return '/mcp reconnect ide'; // link-again.js
    return '';
  }

  const VERSION = /^claude-([a-z]+)-(\d{1,2})(?:-(\d{1,2}))?(?:-\d{8})?(\[1m\])?$/;
  /** 'claude-opus-5-5' → 'Opus 5.5', with "[1m]" kept and a date left out. A short name by its own; any other as it is. */
  function modelLabel(id) {
    const text = typeof id === 'string' ? id : '';
    const short = MODELS.find(([value]) => value === text);
    if (short) return short[1];
    const m = VERSION.exec(text);
    return m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ''}${m[4] ? ' [1m]' : ''}` : text;
  }

  /**
   * The versions behind the short names, out of exact names: { newest: { opus: 'claude-opus-5-6' }, older }.
   * older: all other names, by the order of MODELS and the newest first. Each version once: the first name of it.
   */
  function versionsOf(names) {
    const found = new Map(); // what it is called -> the rest
    for (const name of names.filter(isModelName)) {
      const label = modelLabel(name);
      if (found.has(label) || MODELS.some(([value]) => value === name)) continue;
      const [, family = '', major = 0, minor = 0] = VERSION.exec(name) || [];
      const place = MODELS.findIndex(([value]) => value === family);
      found.set(label, { name, family, place: place < 0 ? MODELS.length : place, version: major * 100 + Number(minor) });
    }
    const all = [...found.values()].sort((a, b) => a.place - b.place || b.version - a.version);
    const newest = {};
    for (const { name, family, place } of all) if (place < MODELS.length && !name.endsWith(']')) newest[family] ||= name;
    const taken = new Set(Object.values(newest));
    return { newest, older: all.map(({ name }) => name).filter((name) => !taken.has(name)) };
  }
  const effortLabel = (level) => EFFORTS.find(([value]) => value === level)?.[1] || level;
  const labelOf = ({ what, value }) => (what === 'model' ? modelLabel(value) : `${effortLabel(value)} effort`);

  /** An answer as one short line: no colors, nothing that cannot be seen. */
  const plain = (text) => String(text ?? '').replace(/\x1b\[[0-9;:]*m/g, '').replace(/[\s\p{C}]+/gu, ' ').trim().slice(0, 300);

  /**
   * What an answer of Claude Code to one of the two lines says:
   *   took    true, false, or null when the words are not known
   *   now     the model by its name, or the level, that is set after it; '' when it does not say
   */
  function readAnswer(what, text) {
    if (what === 'ide') return { took: null, now: '' }; // the connection says it, not the words
    const said = plain(text);
    const set = what === 'model' ? /^set model to (.+)$/i.exec(said) : /^(?:set effort level to|effort level set to|effort level:) ([a-z]+)/i.exec(said);
    if (set) {
      const now = what === 'model' ? set[1].replace(/ (?:and saved|with |for this session|\(|\u00b7|\u2014|- ).*$/i, '').replace(/[.,;:]$/, '').slice(0, 60) : set[1].toLowerCase();
      // "…, but CLAUDE_CODE_EFFORT_LEVEL overrides it": said beside the same words.
      return /\boverrid|\bnot applied|\bno effect/i.test(said) ? { took: false, now: '' } : { took: true, now };
    }
    if (/\bnot\b|n[\u2019']t\b|\binvalid|\bunknown|\brestricted|\bunavailable|\berror|\bfailed|\boverrid|^kept\b/i.test(said)) return { took: false, now: '' };
    return { took: null, now: '' };
  }

  /** The level an answer to /model names beside the model, or ''. */
  const effortWith = (text) => /^set model to .*?\bwith ([a-z]+) effort\b/i.exec(plain(text))?.[1].toLowerCase() || '';

  const bare = (row) => row.replace(/\u00a0/g, ' ').trimEnd();
  /** Whether this row repeats the line. The input box begins like that too: under its upper line. */
  const isEcho = (rows, y, line) => /^[\u276f>] (.*)$/.exec(bare(rows[y]))?.[1].trim() === line && !/^\u2500{10,}/.test(rows[y - 1] || '');
  const echoesOn = (rows, line) => rows.filter((_row, y) => isEcho(rows, y, line)).length;

  /**
   * The answer to a line on the screen, '' when it is not there (yet). rows: the screen as
   * text. Claude Code repeats the line it got, and puts what it says about it under that.
   * before: how often the line stood there before it was typed; an answer to one of those is an old one.
   */
  function answerOn(rows, line, before = 0) {
    if (before && echoesOn(rows, line) <= before) return '';
    for (let y = rows.length - 1; y >= 0; y--) {
      if (!isEcho(rows, y, line)) continue;
      const first = /^\s*\u23bf\s*(\S.*)$/.exec(bare(rows[y + 1] || ''));
      if (!first) return '';
      const said = [first[1]];
      for (let z = y + 2; z < rows.length && /^\s{3,}\S/.test(rows[z]); z++) said.push(rows[z].trim());
      return plain(said.join(' '));
    }
    return '';
  }

  const api = { MODELS, EFFORTS, isModelName, lineOf, modelLabel, versionsOf, effortLabel, labelOf, plain, readAnswer, effortWith, answerOn, echoesOn };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ModelWords = api;
})(typeof window !== 'undefined' ? window : globalThis);
