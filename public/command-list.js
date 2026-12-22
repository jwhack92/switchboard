// command-list.js: the commands, skills and agents in the list of the saved prompts
// (saved-prompts.js): which of them a typed text finds, and under which heading they stand.
// Main reads them (session-commands.js). No page in here, so node can test it.
(function () {
  'use strict';

  const HEADINGS = { command: 'Commands and skills', skill: 'Commands and skills', agent: 'Agents' };

  /** "/" and "@" at the start ask for one kind only, and saved prompts are not looked through then. */
  const asksFor = (query) => ({ '/': 'command', '@': 'agent' }[String(query).trim()[0]] || '');

  /**
   * The entries the query finds: every word is in the name or the description. By the name
   * first, and there those that begin with it.
   */
  function findCommands(commands, query) {
    const kind = asksFor(query);
    const words = String(query).toLowerCase().replace(/^\s*(?:\/|@(?:agent-)?)/, '').split(/\s+/).filter(Boolean);
    const offered = kind ? commands.filter((one) => (one.kind === 'agent') === (kind === 'agent')) : commands;
    if (!words.length) return offered;
    const nameOf = (one) => one.text.replace(/^(?:\/|@(?:agent-)?)/, '').toLowerCase();
    const rank = (one) => {
      const name = nameOf(one);
      if (words.length === 1 && name === words[0]) return 0;
      if (name.startsWith(words[0]) && words.every((word) => name.includes(word))) return 1;
      if (words.every((word) => name.includes(word))) return 2;
      return words.every((word) => `${name}\n${one.what}\n${one.from}`.toLowerCase().includes(word)) ? 3 : null;
    };
    return offered.map((one) => ({ one, at: rank(one) })).filter(({ at }) => at !== null).sort((a, b) => a.at - b.at).map(({ one }) => one);
  }

  /** The agents behind the others, each in the order it was found. */
  const inGroups = (found) => [...found.filter((one) => one.kind !== 'agent'), ...found.filter((one) => one.kind === 'agent')];

  const api = { HEADINGS, asksFor, findCommands, inGroups };
  if (typeof window !== 'undefined') window.CommandList = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
