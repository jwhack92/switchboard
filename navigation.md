# claude/navigation: everything from one key

The quick switcher (public/quick-switcher.js) finds a running or past session. Extend it, without making the first thing slower or noisier:
1. **Start a session anywhere.** Typing a project or folder name also offers "New session in <project>", after the sessions that match; Enter starts it with that project's settings, exactly as the button in the sidebar does, a second key opens the dialog with the options first.
2. **App actions.** The things the app can do are offered by name: open Settings, Stats, the process view, the grid, History (Git) of this session's project, message history of this session, new window, move this session to a new window, stop this session (asks as the button does), hand off, rename, star, mute. Only those that make sense now, each with its shortcut shown. Take the existing functions; do not copy what they do.
3. **Ranking.** A session that needs the user first, then recent ones, then projects, then actions; what was picked before rises. An empty box shows what it shows today.
4. **Back and forward.** The side buttons of the mouse, and Alt+Left / Alt+Right outside a terminal or a text field, go back to the session or page looked at before, and forward again, in this window. A session that has gone or has moved to another window is skipped. On Windows the side buttons arrive as the window's app-command event in the main process.
Read how view-return.js and the "last session" keys work first, so that there is one history and not two.
