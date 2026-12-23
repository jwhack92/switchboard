'use strict';
// Stand-in for what dialog-keys.js says about layers, for a test of something else:
// the one layer there is lies on top. The rule itself: test/layers.test.js.

const layerKeys = (isTopLayer = () => true) => ({
  topLayer: () => null, isTopLayer, mayTakeKeyboard: isTopLayer, noteLayer() {}, placeBefore: (el) => el, keyboardToTopLayer: () => false,
});

module.exports = { layerKeys };
