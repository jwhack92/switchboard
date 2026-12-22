'use strict';
// For tests that run public/settings-panel.js but are not about the
// notification settings (public/notify-settings.js, which has its own tests).
module.exports = { notifySettings: { values: () => ({}), html: () => '', wire() {}, read: () => ({}) } };
