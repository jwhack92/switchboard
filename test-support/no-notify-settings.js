'use strict';
// For tests that run public/settings-panel.js but are not about the
// notification settings or the key that works everywhere (public/notify-settings.js,
// public/from-anywhere.js, which have their own tests).
const none = { values: () => ({}), html: () => '', wire() {}, read: () => ({}) };
module.exports = { notifySettings: none, anywhereSettings: none };
