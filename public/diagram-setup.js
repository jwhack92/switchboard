// diagram-setup.js: the entry of diagram-bundle.js, which markdown-diagrams.js
// loads when the first diagram is shown. Built by `npm run bundle:diagrams`.

import mermaid from 'mermaid';
import createDOMPurify from 'dompurify';

// An instance of its own: mermaid adds hooks to the shared one, and those set
// link targets again after the cleaning.
window.SwitchboardDiagrams = { mermaid, DOMPurify: createDOMPurify(window) };
