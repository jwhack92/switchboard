# moved-things: who knew the app a week ago finds everything

Start from `origin/integ/features-after`. The user still works with commit 4184f0d5 and gets some thousand commits at once: menus were put in one order, buttons went into menus, settings lost their Save button, words were changed. Calm screens are only calm for somebody who finds what was there.
1. Run both versions in the real app (the old one in a worktree of its own, with its own data folder). List for each page, menu, dialog, key and command of the old one where it is now: same place, other place, other name, gone. By going through the running apps and their sources, not by reading commit messages.
2. Gone without a replacement and not on purpose: bring it back where it belongs now. A key that does something else now: say it, and give the old one back unless it had to go.
3. The old name finds it: the quick switcher, the search of Help and "Find a setting" know the old words, and say where it is now.
4. One page in Help, "Where is it now?", short, for the things that moved, the most used first, in words of the old version; it opens from What is new, not by itself. Test: every line of it is true.
5. The first start with the data of the old version: nothing it kept is lost or asked again, nothing opens by itself that covers work.
Each repair or change with a test that fails without it and, where it can break by wiring, a smoke check with real clicks. One line in HELP_NEWS for what the user can do now, docs corrected. Before you push: the WHOLE suite (`npm test`), `npm run smoke` and `npm run smoke -- --second`, and `git fetch` with a merge of the newest origin/integ/features-after if it moved.
