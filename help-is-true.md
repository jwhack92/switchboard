# Job: everything the app does, said once and said truly

Start from `origin/integ/features-next`. Your branch: claude/help-is-true.

In one day about forty branches came into this line: pull requests from the app, a small window that answers waiting sessions, how far a branch is behind with "Bring in main…", sessions that keep running over a quit, notes in the Memory tab, seven repairs of everyday work, new keys and menu entries. Nobody has read the Help and the docs since. Its user is about to meet all of it at once, and sends the app to other people.

**Go the other way round from a normal review: from the app to the words.**
1. List what the app can do now, from the code, not from the docs: every menu entry, every button with a name, every dialog, every key (`app-keys.js`), every setting, every notice. A script that gathers them is a good start; keep it as a test if it is useful.
2. For each: is it in `public/help-news.js` (with an id, a group, `also:` words) and in the right `docs/*.md`? Is what is written still TRUE after today, or does it describe how it was yesterday? Is it said in one place only, or twice in two ways?
3. Repair: missing entries added in the voice of the others (short, plain, US spelling, saying what happens and where it is); entries that have become false corrected; entries that say the same thing merged; entries for things that no longer exist deleted. `README.md` stays short and links to the docs. Each `docs/*.md` keeps its subject: when today's features belong nowhere, make at most one new file and link it.
4. Check the keys against the code, one by one: a key written in Help that the app does not have, or has under another name, is a fault. `node scripts/readme-keys.js` and the key tests must pass.
5. Search in Help: type the five words a user would try for each new feature ("pull request", "stays running", "behind", "answer", "notes") and see that the right entry comes first.

Report: a table of what was missing, what was false, what was said twice, and the five searches with what they found. Do not invent features, and change no behavior: this job touches text, and only code where a text comes out of the code.
