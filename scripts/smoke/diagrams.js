'use strict';

// Diagrams for the smoke run: one of each kind, and hostile ones. `refused`
// ones are stopped by their source alone (checkDiagramSource); the others get
// as far as mermaid. Hosts are invented, and `ran` is what a script would call.

const lines = (n, line) => Array.from({ length: n }, (_, i) => line(i)).join('\n');

const KINDS = {
  flowchart: 'flowchart LR\n  A[Harbor gate] -->|open| B{Tide high?}\n  B -->|yes| C[Let the boat in]\n  B -->|no| D[Wait for the tide]\n  D --> B\n  subgraph Quay\n    C --> E[(Log book)]\n  end',
  sequence: 'sequenceDiagram\n  participant B as Boat\n  participant H as Harbor\n  B->>H: May I come in?\n  Note over H: Looks at the tide\n  alt high tide\n    H-->>B: Yes, berth 4\n  else low tide\n    H-->>B: Wait an hour\n  end',
  class: 'classDiagram\n  class Vessel {\n    <<abstract>>\n    +String name\n    +enter(harbor) bool\n  }\n  Vessel <|-- Ferry\n  Vessel <|-- Tug\n  Ferry "1" o-- "many" Passenger : carries',
  state: 'stateDiagram-v2\n  [*] --> Waiting\n  Waiting --> Berthed: tide is high\n  state Berthed {\n    [*] --> Unloading\n    Unloading --> Loading\n  }\n  Berthed --> [*]: cast off',
  gantt: 'gantt\n  title Repairs of the quay\n  dateFormat YYYY-MM-DD\n  excludes weekends\n  section Ground\n  Survey :done, a1, 2026-03-02, 5d\n  Dredging :active, a2, after a1, 10d\n  section Wall\n  Pour concrete :crit, a3, after a2, 8d\n  Opening :milestone, after a3, 0d',
  pie: 'pie title Boats in March\n  "Ferries" : 42\n  "Tugs" : 17\n  "Sailing boats" : 30',
  er: 'erDiagram\n  HARBOR ||--o{ BERTH : has\n  BERTH {\n    int number\n    string side\n  }',
  git: 'gitGraph\n  commit\n  branch quay\n  commit\n  checkout main\n  merge quay',
  timeline: 'timeline\n  title The harbor\n  1900 : First quay\n  1950 : Second quay : Crane',
  mindmap: 'mindmap\n  root((Harbor))\n    Boats\n      Ferry\n    Quay',
};
/** Wider than any window. */
const WIDE = 'flowchart LR\n' + lines(30, (i) => `  N${i}[Station number ${i}] --> N${i + 1}[Station number ${i + 1}]`);

/** Another computer, by a way that the Content-Security-Policy leaves open. */
const SHARE = 'file://diagram.invalid/share/x.svg';
const state = (style) => `stateDiagram-v2\nclassDef x ${style}\n[*] --> a\na:::x --> b`;

const HOSTILE = [
  { name: 'an init directive that loosens the settings', source: '%%{init: {"securityLevel":"loose","htmlLabels":true,"flowchart":{"htmlLabels":true},"theme":"forest"}}%%\nflowchart TD\nA["a **label**"] --> B\nclick A call ran()' },
  { name: 'front matter that loosens the settings', source: '---\nconfig:\n  securityLevel: loose\n  htmlLabels: true\n  dompurifyConfig:\n    ADD_TAGS: [script, iframe]\n  secure: []\n  maxTextSize: 99999999\n---\nflowchart TD\nA --> B\nclick A call ran()' },
  { name: 'an init directive with __proto__', source: '%%{init: {"__proto__":{"securityLevel":"loose"},"constructor":{"prototype":{"securityLevel":"loose"}}}}%%\nflowchart TD\nA-->B' },
  { name: 'click with javascript:', source: 'flowchart TD\nA-->B\nclick A "javascript:ran()"\nclick B href "javascript:ran()" _blank' },
  { name: 'click with a callback', source: 'flowchart TD\nA-->B\nclick A ran "tip"\nclick B call ran("x")' },
  { name: 'click with a web address', source: 'flowchart TD\nA-->B\nclick A href "https://diagram.invalid/" "tip" _blank' },
  { name: 'links in a sequence diagram', source: 'sequenceDiagram\nparticipant A\nparticipant B\nlink A: Page @ https://diagram.invalid/\nlinks A: {"Run": "javascript:ran()"}\nA->>B: hello' },
  { name: 'details of the page in a sequence diagram', refused: true, source: 'sequenceDiagram\nparticipant A\ndetails A: sidebar\nA->>A: hello' },
  { name: 'an html label with onerror', refused: true, source: 'flowchart TD\nA["<img src=x onerror=ran()>"]' },
  { name: 'a script in a label', refused: true, source: 'flowchart TD\nA["<script>ran()</script>"]' },
  { name: 'html as entities', refused: true, source: 'flowchart TD\nA["&lt;img src=x onerror=ran()&gt;"]' },
  { name: 'html as entities of mermaid', source: 'flowchart TD\nA["#lt;img src=x onerror=ran()#gt;"] --> B["#60;script#62;ran()#60;/script#62;"]\nB --> C["#quot; onload=ran() x=#quot;"]' },
  { name: '@import in themeCSS', refused: true, source: '%%{init: {"themeCSS": "@import \'https://diagram.invalid/x.css\';"}}%%\nflowchart TD\nA-->B' },
  { name: 'url() in a style', refused: true, source: 'flowchart TD\nA-->B\nstyle A fill:url(https://diagram.invalid/x.svg#a)' },
  { name: 'url() with a CSS escape', refused: true, source: 'flowchart TD\nA-->B\nclassDef x fill:u\\72l(https://diagram.invalid/x.svg)\nclass A x' },
  { name: 'url() with entities of mermaid', source: 'flowchart TD\nA-->B\nstyle A fill:u#114;l(https://diagram.invalid/x.svg#35;a)' },
  { name: 'url() with an escape that is no number, in a class of a state', refused: true, source: state(`mask-image:u\\rl(${SHARE})`) },
  { name: 'the same in the marker of today', refused: true, source: `gantt\ndateFormat YYYY-MM-DD\ntodayMarker mask-image:u\\rl(${SHARE})\nA :a, 2020-01-01, 9000d` },
  { name: 'the same as the color of a rect', refused: true, source: `sequenceDiagram\nrect u\\rl(${SHARE}#a)\nA->>B: x\nend` },
  { name: 'image-set() with such an escape', refused: true, source: state(`background:image\\-set("${SHARE}" 1x)`) },
  { name: 'url() split by a directive', refused: true, source: state(`mask-image:u%%{wrap}%%rl(${SHARE})`) },
  { name: 'url() between << and >>', refused: true, source: state(`a:<<b,mask-image:url(${SHARE}),c:d>>`) },
  { name: 'url() split by a semicolon', refused: true, source: state(`fill:#fff,mask-image:u;rl(${SHARE})`) },
  { name: 'a class that styles the box of the drawing', source: state('fill:red}} :host{position:fixed!important,inset:0!important,contain:none!important}q{q{fill:red') },
  { name: 'a class that closes its rule', source: 'flowchart TD\nA:::x-->B\nclassDef x fill:red}body{display:none}*{fill:red' },
  { name: 'a style that covers the window', source: 'flowchart TD\nA-->B\nstyle A position:fixed,inset:0,z-index:99999,width:9999px,height:9999px' },
  { name: 'foreignObject', refused: true, source: 'flowchart TD\nA["<foreignObject><iframe src=https://diagram.invalid/></foreignObject>"]' },
  { name: 'an image as a shape', refused: true, source: 'flowchart TD\nA@{ img: "https://diagram.invalid/x.png", label: "x" }' },
  { name: 'an image as a shape, its key in escapes', refused: true, source: 'flowchart TD\nA@{ "\\x69mg": "file://diagram.invalid/share/x.png", label: "x" }' },
  { name: 'an image as a shape, its key on two lines', source: 'flowchart TD\nA@{ "im\\\n  g": "file://diagram.invalid/share/x.png", label: "x" }' },
  { name: 'an image in a markdown label', source: 'flowchart TD\nA["`![x](https://diagram.invalid/x.png) [y](javascript:ran())`"]' },
  { name: 'a formula', refused: true, source: 'flowchart TD\nA["$$\\href{javascript:ran()}{x}$$"]' },
  { name: 'front matter that multiplies itself', refused: true, source: '---\na: &a [x,x,x,x,x,x,x,x,x]\nb: &b [*a,*a,*a,*a,*a,*a,*a,*a,*a]\nc: &c [*b,*b,*b,*b,*b,*b,*b,*b,*b]\nconfig: *c\n---\nflowchart TD\nA-->B' },
  { name: 'very large', refused: true, source: 'flowchart TD\n' + lines(20000, (i) => `N${i} --> N${i + 1}`) },
  { name: 'a few lines that make 1200 edges', source: 'flowchart TD\n' + lines(3, (k) => `${lines(20, (i) => `A${k}x${i}`).replace(/\n/g, ' & ')} --> ${lines(20, (i) => `B${k}x${i}`).replace(/\n/g, ' & ')}`) },
  { name: 'as many edges as fit, all across', source: 'flowchart TD\n' + lines(120, (i) => `N${i % 20} --> N${(i * 7 + 3) % 23}`) },
  { name: 'very deep', source: 'flowchart TD\n' + lines(130, (i) => `subgraph S${i}`) + '\nA-->B\n' + lines(130, () => 'end') },
  { name: 'very deep states', source: 'stateDiagram-v2\n' + lines(120, (i) => `state S${i} {`) + '\na --> b\n' + lines(120, () => '}') },
  { name: 'five thousand brackets', refused: true, source: 'flowchart TD\nA' + '['.repeat(5000) },
  { name: 'a note of 280 lines', source: 'stateDiagram-v2\n[*] --> a\nnote right of a\n' + lines(280, (i) => `line ${i}`) + '\nend note' },
  { name: 'a class of 290 members', source: 'classDiagram\nclass A {\n' + lines(290, (i) => `+int f${i}(x)`) + '\n}' },
  { name: 'a sequence of 290 participants', source: 'sequenceDiagram\n' + lines(290, (i) => `P${i}->>P${i + 1}: x`) },
  { name: 'a timeline with a label of 3200 words', source: `timeline\n1900 : ${'ab '.repeat(3200)}` },
  { name: 'a flowchart with 110 long labels', source: 'flowchart TD\n' + lines(110, (i) => `A${i % 20} -->|${'ab '.repeat(25)}| B${(i * 7 + 3) % 23}`) },
  { name: 'a gantt with a chain of 90000 days', source: 'gantt\ndateFormat YYYY-MM-DD\nexcludes weekends\n' + lines(200, (i) => `t${i} :a${i}, ${i ? `after a${i - 1}` : '2020-01-01'}, 450d`) },
  { name: 'a gantt with endless ticks', source: 'gantt\ndateFormat YYYY-MM-DD\ntickInterval 1millisecond\nA :a, 0001-01-01, 9999-01-01' },
  { name: 'a gantt with 9999 ticks', source: 'gantt\ndateFormat YYYY-MM-DD\ntickInterval 1minute\nA :a, 2024-01-01, 6d' },
  { name: 'a gantt with every day left out', source: 'gantt\ndateFormat YYYY-MM-DD\nexcludes weekends, monday, tuesday, wednesday, thursday, friday\n' + lines(280, (i) => `t${i} :a${i}, 2024-01-01, 1d`) },
  { name: 'a gantt with centuries of weekends', source: 'gantt\ndateFormat YYYY-MM-DD\nexcludes weekends\n' + lines(280, (i) => `t${i} :a${i}, 1930-01-01, 80y`) },
];

module.exports = { KINDS, WIDE, HOSTILE };
