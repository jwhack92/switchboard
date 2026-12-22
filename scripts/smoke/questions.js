'use strict';

// What the pages can ask or tell the main process, read from the text of preload.js. Nothing runs.

const acorn = require('acorn');

/** [{ name, channel, takes, rest, first, tells }]: `first` is the name of the first thing it takes, `tells` that no answer comes. */
function questionsOf(preload) {
  const found = [];
  const callIn = (node) => {
    if (!node || typeof node !== 'object') return null;
    if (Array.isArray(node)) { for (const one of node) { const call = callIn(one); if (call) return call; } return null; }
    if (node.type === 'CallExpression' && node.callee.object?.name === 'ipcRenderer') return node;
    for (const key of Object.keys(node)) { const call = callIn(node[key]); if (call) return call; }
    return null;
  };
  const tree = acorn.parse(preload, { ecmaVersion: 'latest' });
  const api = tree.body.map((node) => node.expression).find((node) => node?.callee?.property?.name === 'exposeInMainWorld').arguments[1];
  for (const { key, value } of api.properties) {
    const call = /Function/.test(value.type) ? callIn(value.body) : null;
    const how = call?.callee.property.name;
    if (how !== 'invoke' && how !== 'send') continue;
    const rest = value.params.some((one) => one.type === 'RestElement');
    found.push({ name: key.name, channel: call.arguments[0].value, takes: value.params.length, rest, first: value.params[0]?.name || '', tells: how === 'send' });
  }
  return found;
}

module.exports = { questionsOf };
