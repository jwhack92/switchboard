# many-orders: what main and the pages tell each other, in every order

Base: origin/integ/features-later (`git checkout -b <your branch> origin/integ/features-later`). Merge it again before you finish.
Faults of the last days had one shape: two messages in an order nobody thought of (a page that goes while main answers; a size that is told after the next one; a press before the page is ready). test-support/windows-console.js shows what helps: a small model, random orders, thousands a minute, each fault made as short as it can be.
Do the same for these, one after the other, each a model of its own on the real modules, without Electron:
1. A session that moves between windows, while it is renamed, ends, is archived, restarted or gets a message.
2. Messages that wait: next messages, "message to all", "have it reviewed by", take-back, the send key, with a question of Claude that opens, a turn that ends, a stop, a reload, /clear, and a second window.
3. Settings and lists that two windows change at the same time, with Undo in both.
What has to hold at the end: nothing sent twice, nothing lost without a word, both windows say the same, no session without a window that shows it as there.
Repair what you find, smallest change, the shortened order as its test. The models go into the suite with fixed seeds, together at most 15 s. Whole suite before each push.
