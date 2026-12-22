// session-lookup.js: what a search means that is no words but the id of a
// session, or a pull request. For the search in main (conversation-search.js)
// and for the quick switcher.

(function (root) {
  const SHAPE = 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx';
  const ID_FROM = 6; // fewer characters are a word more often than an id

  /** The beginning of a session id, small letters, or null. */
  function idQuery(query) {
    const text = String(query || '').trim().toLowerCase();
    if (text.length < ID_FROM || text.length > SHAPE.length) return null;
    for (let i = 0; i < text.length; i++) {
      if (SHAPE[i] === '-' ? text[i] !== '-' : !/[0-9a-f]/.test(text[i])) return null;
    }
    return text;
  }

  const isWholeId = (id) => id.length === SHAPE.length;

  /**
   * The texts that name a pull request, in small letters, or null.
   *   any       one of these is enough
   *   orElse    for an address that no transcript has: the number alone
   */
  function pullRequestQuery(query) {
    const text = String(query || '').trim().toLowerCase();
    const short = /^#(\d{1,9})$/.exec(text);
    if (short) return { any: [`#${short[1]}`, `/pull/${short[1]}`], orElse: null };
    const address = /^(?:https?:\/\/)?[^\s/]+\/([\w.-]+\/[\w.-]+)\/pull\/(\d{1,9})(?:[/?#]\S*)?$/.exec(text);
    if (!address) return null;
    const [, repo, number] = address;
    return { any: [`/${repo}/pull/${number}`, `${repo}#${number}`], orElse: [`#${number}`] };
  }

  const exported = { idQuery, isWholeId, pullRequestQuery };
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
  else root.SessionLookup = exported;
})(typeof window !== 'undefined' ? window : globalThis);
