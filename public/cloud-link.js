// The addresses of Claude Code's cloud sessions: https://claude.ai/code/session_...
// Pure, for main, the index (harnesses/claude.js) and the page.
//
// A session of Remote Control has an address of the same form (remote-link.js), and
// it runs on this computer. So an address alone does not say "cloud": it counts only
// where a program reports a cloud session, never in what somebody wrote.

(function () {
  'use strict';

  const { addressOf } = typeof window !== 'undefined' ? window.RemoteLink : require('./remote-link');
  const KEPT = 20; // of one transcript, the newest
  const ID = /^session_[A-Za-z0-9]{6,100}$/;
  const PLACE = 'https://claude.ai/code/';

  const isId = (value) => typeof value === 'string' && ID.test(value);
  const addressFor = (id) => (isId(id) ? PLACE + id : null);

  /** The id in an address, or null for any other text. */
  function idIn(address) {
    const id = addressOf(address)?.slice(PLACE.length);
    return isId(id) ? id : null;
  }

  /** The id in what somebody typed or pasted: an address, one without https://, or the id itself. */
  function idTyped(text) {
    const typed = typeof text === 'string' ? text.trim() : '';
    return isId(typed) ? typed : idIn(/^claude\.ai\//i.test(typed) ? `https://${typed}` : typed);
  }

  /** Text of a terminal without its control sequences. A cursor that moves right leaves a gap, as a space does. */
  const plain = (text) => text.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '').replace(/\x1b\[\d*C/g, ' ').replace(/\x1b(?:\[[0-?]*[ -/]*[@-~]|[@-Z\\-_()][A-Z0-9]?)/g, '');

  // An address, "Session ID: session_..." or "claude --teleport session_...". What comes behind has to be there: else a half one is taken.
  const PRINTED = /(?:https:\/\/claude\.ai\/code\/|Session ID:\s*|--teleport\s+)(session_[A-Za-z0-9]{6,100})(?=[^\w-])/g;

  /** The first id that `claude --cloud` has printed, or null. asked: the text it was started with, which it may repeat. */
  function idPrinted(output, asked = '') {
    for (const text of [output, plain(output)]) {
      for (const [, id] of text.matchAll(PRINTED)) if (!asked.includes(id)) return id;
    }
    return null;
  }

  /**
   * The id of a cloud session that a line of a transcript reports, or null:
   *   - a tool of Claude Code that started one: the result has its address as sessionUrl
   *   - a command that ran `claude --cloud`: its lines, or its JSON, as the documentation has them
   * https://code.claude.com/docs/en/claude-code-on-the-web#send-follow-ups-from-the-cli
   */
  function idReported(entry) {
    const result = entry?.type === 'user' ? entry.toolUseResult : null;
    if (!result || typeof result !== 'object') return null;
    if (result.sessionUrl) return idIn(result.sessionUrl);
    const said = typeof result.stdout === 'string' && result.stdout.length < 20000 ? result.stdout : '';
    if (!said.includes('session_')) return null;
    if (/^(?:Created|Sent to) cloud session\b/m.test(said)) return idPrinted(`${said}\n`);
    try {
      const { ok, session_id: id, url } = JSON.parse(said);
      return ok === true && isId(id) && idIn(url) === id ? id : null;
    } catch { return null; }
  }

  /** What is kept of a transcript, as text, with the id in this line as the newest. Unchanged for any other line. */
  function withLine(kept, entry, ownId) {
    // A fork begins with the lines of its source, which name that session.
    if (ownId && typeof entry?.sessionId === 'string' && entry.sessionId !== ownId) return kept;
    const id = idReported(entry);
    return id ? JSON.stringify([...idsOf(kept).filter((one) => one !== id), id].slice(-KEPT)) : kept;
  }

  /** The ids of a kept text, the oldest first. */
  function idsOf(kept) {
    try {
      const list = JSON.parse(kept || '[]');
      return Array.isArray(list) ? list.filter(isId) : [];
    } catch { return []; }
  }

  const TEXT_MAX = 20000;

  /** Why a new one cannot be started with this text, or null. The dialog asks it before it closes, and main again. */
  function whyNotStart(text) {
    if (!text) return 'Write what the cloud session is to do.';
    if (text.length > TEXT_MAX) return `The text is too long: ${text.length} characters, and ${TEXT_MAX} at most.`;
    // Claude Code would attach to it, or send it a message.
    if (/^(?:(?:https?:\/\/)?claude\.ai\/|session_|cse_)\S*$/i.test(text)) return 'This is the link of a session. Add it on the page Cloud sessions instead.';
    return null;
  }

  const NAME_MAX = 120;
  const TURNS = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g; // the text after it too

  /** The first line of a text from outside, as a name: short, and it changes nothing beside it. */
  function nameOf(text) {
    if (typeof text !== 'string') return '';
    const line = text.trim().split(/[\r\n]/)[0].replace(TURNS, '').replace(/[\s\p{Cc}]+/gu, ' ').trim();
    return line.slice(0, NAME_MAX).replace(/[\ud800-\udbff]$/, ''); // no half of a character
  }

  /** What the terminal of one is called in the lists. cloud: { start: text } or { attach: id, name } */
  const titleOf = ({ start, name }) => {
    const words = nameOf(start || name);
    return words ? `Cloud: ${words}` : 'Cloud session';
  };

  const api = { whyNotStart, nameOf, titleOf, isId, addressFor, idIn, idTyped, idPrinted, idReported, withLine, idsOf };
  if (typeof window !== 'undefined') window.CloudLink = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
