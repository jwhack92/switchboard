# claude/words-and-order: does somebody who sees it for the first time find their way
Start from origin/integ/features (newest). In one night some forty features came in from many hands. Make the app feel as if one person had made it.
1. Take pictures of every page, menu, dialog and empty state (scripts/smoke has the helpers), dark and light, 1100 and 800 wide. Look at each.
2. One word for one thing everywhere: list every visible text (titles, tooltips, menus, notices, Help, Settings, README) with a script, find two names for one thing and one name for two things, decide, and change all of them. Sentence case, no jargon ("no tracks", "spawn", "PTY"), every error says what to do next.
3. Order: the row menu, the folder menu, the "+" menu, the View menu, Settings and the status bar have grown. In each: what is used most comes first, groups with a line between, at most about ten entries before "More", the same entry at the same place in every menu, dangerous ones last.
4. Settings: are the new ones on the page where one would look, with one plain sentence each, and does search find them by the words a user would type?
5. What one can do only with a key or only by hovering: give it a visible way.
6. Buttons of one kind have one size, distance and look; focus rings are the same; nothing jumps when it appears.
Keep test/docs-words.test.js, the help news and the README in step. No new features, no new settings. Small commits by theme. In the report: the list of words that were decided.
