# calm-settings: Settings that one understands at a glance

Start from `origin/integ/features-after`. The lists, projects, menus, dialogs and the status bar were made calmer by others; the settings (of the app, of a folder, of a project, of a schedule, of a set of sessions) were not looked at as a whole. The user is easily annoyed by clutter and by surprises, and opens Settings perhaps once a week, for one thing.
1. List every setting with its text, its help, its default, where it is and what it does. Which ones say the same, contradict each other, do nothing any more, need a restart without saying so, or are explained longer than they are worth?
2. Put them in an order in which one finds what one looks for: few headings in the words of the user, the usual ones first, the rare ones behind one "More" per heading. The search of Settings finds each by its old and its new words. No setting goes away and no default changes; what somebody chose stays as it is. A setting that differs from its default can be seen, and put back alone.
3. One line of help at most for each, only where the name does not say it. A number says its unit. What takes effect at once does so; what does not says when.
4. Nothing jumps: not when a list loads, not when something is saved, not when a program is looked for. Saving is one way everywhere, and what was typed is not lost by Escape, by another tab or by a reload.
5. Keyboard and screen reader through all of it, 640 to 1920 wide, 100 to 200 percent, light and dark.
Pictures before and after in the report (words suffice for what they show). Each change with tests and a smoke check with real clicks, one line in HELP_NEWS for the whole, docs corrected. The whole suite and `npm run smoke -- --all` at the end.
