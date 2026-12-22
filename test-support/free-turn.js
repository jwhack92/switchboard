'use strict';
// For the page tests of one part alone: nobody else types (public/typing-turn.js).
module.exports = { TypingTurn: { take: async () => ({ ok: true, why: '', give() {}, isOld: () => false }) } };
