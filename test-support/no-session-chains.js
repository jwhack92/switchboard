'use strict';
// What a page has as SessionChains (public/session-chains.js) in a test where no
// work goes on in a second session.
module.exports = {
  titleOf: (session) => session.name || session.aiTitle || session.summary,
  partText: () => '',
  setOn() {},
  fold: (projects, _all, hits) => ({ projects, hits, rowOf: (id) => id }),
};
