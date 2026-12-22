'use strict';
const { wordsOf } = require('./search-text');

/**
 * The search over sessions, for the sidebar and for the page of a project.
 * main.js loads this file after its reloader line: a change here needs an app restart.
 */

// The sidebar lays out every row it gets while a search is on. More than this are counted, not drawn.
const SHOWN = 200;

const timeOf = (s) => new Date(s.modified || 0).getTime() || 0;

/**
 * sessions()                         every session: [{ sessionId, folder, modified, listed }];
 *                                    listed: the sidebar can show it
 * searchStart(words, { titleOnly })  the session ids db.js finds: title and the start of the text
 */
function createConversationSearch({ sessions, searchStart }) {
  async function find(list, words) {
    const found = new Set(searchStart(words));
    return { ids: list.map((s) => s.sessionId).filter((id) => found.has(id)) };
  }

  return {
    /** The answer for the search box: { ids, shown, words, ... }, the newest session first. */
    async search(query, titleOnly = false) {
      const words = wordsOf(query);
      if (!words.length) return { ids: [], shown: SHOWN, words };
      const list = sessions().filter((s) => s.listed).sort((a, b) => timeOf(b) - timeOf(a));
      if (titleOnly) {
        const found = new Set(searchStart(words, { titleOnly: true }));
        return { ids: list.map((s) => s.sessionId).filter((id) => found.has(id)), shown: SHOWN, words };
      }
      return { ...(await find(list, words)), shown: SHOWN, words };
    },
    /** Which of these sessions match. */
    async within(query, sessionIds) {
      const words = wordsOf(query);
      if (!words.length) return [];
      const wanted = new Set(sessionIds);
      return (await find(sessions().filter((s) => wanted.has(s.sessionId)), words)).ids;
    },
  };
}

module.exports = { createConversationSearch };
