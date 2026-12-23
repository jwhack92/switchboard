'use strict';
// What a page has as SessionChains (public/session-chains.js) in a test where no
// work goes on in a second session.
const titleOf = (session) => session.name || session.aiTitle || session.summary;
module.exports = {
  titleOf, nameOf: titleOf,
  partText: () => '',
  setOn() {},
  fold: (projects, _all, hits) => ({ projects, hits, rowOf: (id) => id }),
};
