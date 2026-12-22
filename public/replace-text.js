// replace-text.js: what a match becomes. One file for both sides, like text-base.js:
// the page shows it beside the old text, workers/replace-in-files.js writes it.
// Pure: no DOM, no fs.

(function (root) {
  const TOKEN = /\$(?:(\$)|(&)|(\d{1,2})|<([^>]*)>)/g;

  /**
   * The text for one match. Of plain words it is `by` as it stands. Of an expression
   * $1 to $99, $& (all of it), $<name> and $$ (a "$") are filled in, as JavaScript does.
   * groups: [the match, group 1, group 2...], named: { name: text }.
   */
  function replacementFor(by, regex, groups, named) {
    if (!regex) return by;
    return by.replace(TOKEN, (token, dollar, all, digits, name) => {
      if (dollar) return '$';
      if (all) return groups[0];
      if (digits !== undefined) {
        const count = groups.length - 1;
        // "$12" with fewer than twelve groups is group 1 and a "2".
        if (Number(digits) >= 1 && Number(digits) <= count) return groups[Number(digits)] ?? '';
        const first = Number(digits[0]);
        return digits.length === 2 && first >= 1 && first <= count ? (groups[first] ?? '') + digits[1] : token;
      }
      return named ? named[name] ?? '' : token;
    });
  }

  const api = { replacementFor };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ReplaceText = api;
})(typeof window !== 'undefined' ? window : globalThis);
