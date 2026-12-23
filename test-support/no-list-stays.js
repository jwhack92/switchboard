'use strict';
// What a page has as ListStays (public/list-stays.js) in a test where every row
// goes where it belongs.
module.exports = { isOlder: (_session, belongs) => belongs, usedAt: (session) => new Date(session.modified).getTime() || 0, isLow: () => false, fold() {}, forget() {} };
