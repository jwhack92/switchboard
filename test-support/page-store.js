'use strict';
// localStorage or sessionStorage of a page. isFull(key, value): that one is refused.

function pageStore({ isFull = () => false } = {}) {
  const kept = new Map();
  return {
    kept,
    get length() { return kept.size; },
    key: (i) => [...kept.keys()][i] ?? null,
    getItem: (key) => kept.get(key) ?? null,
    setItem(key, value) { if (isFull(key, value)) throw new Error('QuotaExceededError'); kept.set(key, String(value)); },
    removeItem(key) { kept.delete(key); },
  };
}

module.exports = { pageStore };
