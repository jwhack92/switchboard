// shown-log.js: tells main that this window shows a question or a notice, for
// one line in main.log (shown-log.js in the root, which has the list of kinds).
// Only the kind goes there and the place in the code. Never what it says.

/** Where in the code it was asked for: the first place in the stack that is not in `own` or in here. */
function shownPlace(own = '', stack = new Error().stack) {
  for (const [, file, line] of String(stack).matchAll(/([\w-]+\.js):(\d+):\d+/g)) {
    if (file !== own && file !== 'shown-log.js') return `${file}:${line}`;
  }
  return '';
}

/** place: when it is shown later than it was asked for, shownPlace() of that time. */
function logShown(kind, place = '') {
  try { window.api.logShown(kind, place); } catch {} // a log line is no reason for a question not to come
}
